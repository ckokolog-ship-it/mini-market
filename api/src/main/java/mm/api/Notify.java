package mm.api;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The notifications out of the pages (db/MM_NOTIFY.sql): what MM_NOTIFY_OUTBOX has to send, sent by the
 * mm-api of the turn of the monitor (Monitor.tick), to ntfy (a phone) or to a web hook.
 *
 * <pre>
 *   GET  /api/notify                       the channels, the last 30 notifications              (MONITOR)
 *   POST /api/notify                       {code, name, kind NTFY|WEBHOOK, url, events, active}  (MONITOR.EDIT)
 *   POST /api/notify/{code}/delete
 *   POST /api/notify/{code}/test           a notification of test to it, sent at once
 *   POST /api/notify/send                  what is to be sent, at once
 * </pre>
 *
 * ntfy: a JSON to its server ({topic, title, message, priority, tags}: the Greek in the body, not in the
 * headers); the address of the channel is its topic (https://ntfy.sh/a-topic). A web hook: a JSON POST
 * {event, title, text, at} ("text": as the hooks of Slack and Mattermost read it).
 */
final class Notify {
    private Notify() {
    }

    private static final HttpClient CLIENT = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(5))
            .followRedirects(HttpClient.Redirect.NEVER)
            .build();

    /** from Monitor.tick, with the turn: the backup checked, then what is to be sent (committed) */
    static void tick(Connection c) throws SQLException {
        Db.exec(c, "declare n number; begin n := mm_notify.backup_check; end;");
        c.commit();
        // the tanks of fuel below their minimum (or above it again)
        try {
            Db.exec(c, "declare n number; begin n := mm_fuels.low_check; end;");
            c.commit();
        } catch (SQLException e) {
            c.rollback();
            System.err.println("== notify tanks: " + e.getMessage());
        }
        send(c);
    }

    /** what is to be sent (at most 20 at a time), one by one; how many went */
    static int send(Connection c) throws SQLException {
        List<Map<String, Object>> rows = Db.rows(c, """
                select o.id, o.event, o.title, o.body, o.at, h.kind, h.url
                from mm_notify_outbox o join mm_notify_channel h on h.id = o.channel_id
                where o.status = 'P' and h.active = 'Y'
                order by o.id fetch first 20 rows only""");
        int ok = 0;
        for (Map<String, Object> r : rows) {
            // one sender per row (the tick of the monitor, "send now", another mm-api): locked till it is written
            if (Db.rows(c, "select id from mm_notify_outbox where id = ? and status = 'P' for update skip locked", r.get("id")).isEmpty()) {
                c.rollback();
                continue;
            }
            String err = post(String.valueOf(r.get("kind")), String.valueOf(r.get("url")), String.valueOf(r.get("event")),
                    String.valueOf(r.get("title")), r.get("body") == null ? "" : String.valueOf(r.get("body")), String.valueOf(r.get("at")));
            Db.exec(c, "begin mm_notify.sent(?, ?, ?); end;", r.get("id"), err == null ? "Y" : "N", err);
            c.commit();
            if (err == null) {
                ok++;
            }
        }
        return ok;
    }

    /** one notification: null when sent, else what was wrong */
    static String post(String kind, String url, String event, String title, String body, String at) {
        String json;
        String to = url;
        if ("NTFY".equals(kind)) {
            // https://ntfy.sh/topic -> POST https://ntfy.sh/ {topic, ...}
            int k = url.lastIndexOf('/');
            if (k < "https://".length() || k == url.length() - 1) {
                return "Η διεύθυνση του ntfy θέλει το θέμα: https://ntfy.sh/<θέμα>";
            }
            to = url.substring(0, k + 1);
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("topic", url.substring(k + 1));
            m.put("title", title);
            m.put("message", body.isBlank() ? title : body);
            m.put("priority", "DOWN".equals(event) || ("BACKUP".equals(event) || "TANK".equals(event)) && !title.contains("ξανά") ? 4 : 3);
            m.put("tags", List.of(switch (event) {
                case "DOWN" -> "rotating_light";
                case "UP" -> "white_check_mark";
                case "BACKUP" -> "floppy_disk";
                case "TANK" -> "fuelpump";
                default -> "bell";
            }));
            json = Http.GSON.toJson(m);
        } else {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("event", event);
            m.put("title", title);
            m.put("text", body.isBlank() ? title : title + "\n" + body);
            m.put("at", at);
            json = Http.GSON.toJson(m);
        }
        try {
            HttpRequest req = HttpRequest.newBuilder(URI.create(to)).timeout(Duration.ofSeconds(10))
                    .header("Content-Type", "application/json; charset=utf-8")
                    .POST(HttpRequest.BodyPublishers.ofString(json)).build();
            HttpResponse<String> r = CLIENT.send(req, HttpResponse.BodyHandlers.ofString());
            return r.statusCode() >= 200 && r.statusCode() < 300 ? null : "HTTP " + r.statusCode();
        } catch (IllegalArgumentException e) {
            return "Λάθος διεύθυνση";
        } catch (java.io.IOException e) {
            return e.getClass().getSimpleName() + (e.getMessage() == null ? "" : ": " + e.getMessage());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return "interrupted";
        }
    }

    static Object get(Connection c) throws SQLException {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("channels", Db.rows(c, "select code, name, kind, url, events, active from mm_notify_channel order by code"));
        out.put("outbox", Db.rows(c, """
                select o.id, h.code channel, o.at, o.event, o.title, o.body, o.status, o.tries, o.sent_at, o.error
                from mm_notify_outbox o join mm_notify_channel h on h.id = o.channel_id
                order by o.id desc fetch first 30 rows only"""));
        return out;
    }

    static Object post(Connection c, String[] p, Map<String, Object> in) throws SQLException {
        if (p.length == 1) {
            Object active = in.get("active");
            Db.exec(c, "begin mm_notify.save(?, ?, ?, ?, ?, ?); end;", Http.text(in, "code", true), Http.text(in, "name", true),
                    Http.text(in, "kind", true), Http.text(in, "url", true),
                    in.get("events") instanceof List<?> l ? String.join(",", l.stream().map(String::valueOf).toList())
                            : Http.text(in, "events", false) == null ? "DOWN,UP,BACKUP,TANK" : Http.text(in, "events", false),
                    Boolean.FALSE.equals(active) || "N".equals(active) ? "N" : "Y");
            return get(c);
        }
        if (p.length == 2 && "send".equals(p[1])) {
            c.commit();
            return Map.of("sent", send(c));
        }
        if (p.length == 3) {
            String code = java.net.URLDecoder.decode(p[1], java.nio.charset.StandardCharsets.UTF_8);
            switch (p[2]) {
                case "delete" -> {
                    Db.exec(c, "begin mm_notify.remove(?); end;", code);
                    return get(c);
                }
                case "test" -> {
                    long n = Docs.fn(c, "begin ? := mm_notify.queue('TEST', ?, ?, ?); end;",
                            "Δοκιμή ειδοποίησης (mini market)", "Από το " + Monitor.host() + ": αν το βλέπεις, το κανάλι δουλεύει.", code);
                    if (n == 0) {
                        throw new Http.Fail(404, "not_found", "Δεν υπάρχει ενεργό κανάλι " + code);
                    }
                    c.commit();
                    send(c);
                    return get(c);
                }
                default -> {
                    // below
                }
            }
        }
        throw new Http.Fail(404, "not_found", "no such call");
    }
}
