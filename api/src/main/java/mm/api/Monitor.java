package mm.api;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;

/**
 * The services of the shop watched (db/MM_MONITOR.sql, the page #/monitor, MONITOR): each target asked by
 * its address, all of them at once, every MONITOR_EVERY seconds (MM_SETTING, 60; 0: never), by one mm-api
 * at a time (the turn: the row MONITOR_TURN, skip locked; the others see that it was asked).
 *
 * <pre>
 *   GET  /api/monitor              the targets (their state, since when, how long, what was wrong), the last
 *                                  changes, the backup, every (seconds)
 *   GET  /api/monitor/down         only the targets down (the line on every page)
 *   POST /api/monitor/check        all of them asked now (MONITOR: read)
 *   POST /api/monitor              {code, name, url, kind HEALTH|HTTP, sort_no, active Y|N}  (MONITOR.EDIT)
 *   POST /api/monitor/{code}/delete                                                        (MONITOR.EDIT)
 * </pre>
 *
 * HEALTH: an mm-api, up when its /api/health says HTTP 200 and "db":"ok"; HTTP: up with any answer 200-399.
 */
final class Monitor {
    private Monitor() {
    }

    private static final HttpClient CLIENT = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(3))
            .followRedirects(HttpClient.Redirect.NEVER)
            .build();

    /** the name of this mm-api (its pod in k3s, its computer elsewhere) */
    static String host() {
        String h = System.getenv("HOSTNAME");
        if (h == null || h.isBlank()) {
            try {
                h = java.net.InetAddress.getLocalHost().getHostName();
            } catch (java.io.IOException e) {
                h = "mm-api";
            }
        }
        return h;
    }

    /** from Main every 15 seconds: the turn, then the targets when they are due */
    static void tick(Db db) {
        try (Connection turn = db.connection(); Connection c = db.connection()) {
            try {
                Db.exec(turn, """
                        begin
                          merge into mm_setting s using (select 'MONITOR_TURN' name from dual) v on (s.name = v.name)
                          when not matched then insert (name, value) values (v.name, 'the turn of a mm-api to ask the services');
                        end;""");
                turn.commit();
                if (Db.rows(turn, "select name from mm_setting where name = 'MONITOR_TURN' for update skip locked").isEmpty()) {
                    return;
                }
                int every = every(c);
                if (every > 0 && "Y".equals(Db.rows(c, "select mm_watch.due(?) d from dual", every).get(0).get("d"))) {
                    check(c);
                }
                // the notifications out of the pages: the backup, then what is to be sent (Notify.java)
                try {
                    Notify.tick(c);
                } catch (SQLException e) {
                    c.rollback();
                    System.err.println("== notify: " + e.getMessage());
                }
            } finally {
                turn.rollback();
            }
        } catch (Exception e) {
            System.err.println("== monitor: " + e.getMessage());
        }
    }

    static int every(Connection c) throws SQLException {
        List<Map<String, Object>> r = Db.rows(c, "select value from mm_setting where name = 'MONITOR_EVERY'");
        try {
            return r.isEmpty() || r.get(0).get("value") == null ? 60 : Math.max(0, Integer.parseInt(String.valueOf(r.get(0).get("value")).trim()));
        } catch (NumberFormatException e) {
            return 60;
        }
    }

    /** all the active targets asked at once; what each answered, into the database (committed) */
    static void check(Connection c) throws SQLException {
        List<Map<String, Object>> targets = Db.rows(c, "select code, url, kind from mm_monitor where active = 'Y' order by sort_no, code");
        List<CompletableFuture<Object[]>> asked = new ArrayList<>();
        for (Map<String, Object> t : targets) {
            asked.add(ask(String.valueOf(t.get("url")), "HEALTH".equals(t.get("kind"))));
        }
        String by = host();
        for (int k = 0; k < targets.size(); k++) {
            Object[] a = asked.get(k).join();
            Db.exec(c, "begin mm_watch.result(?, ?, ?, ?, ?, ?); end;", targets.get(k).get("code"), a[0], a[1], a[2], a[3], by);
        }
        c.commit();
    }

    /** one target: {ok Y|N, http, ms, error} */
    private static CompletableFuture<Object[]> ask(String url, boolean health) {
        long t0 = System.nanoTime();
        HttpRequest req;
        try {
            req = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(5)).GET().build();
        } catch (IllegalArgumentException e) {
            return CompletableFuture.completedFuture(new Object[] {"N", null, 0, "Λάθος διεύθυνση"});
        }
        return CLIENT.sendAsync(req, HttpResponse.BodyHandlers.ofString()).handle((r, e) -> {
            long ms = (System.nanoTime() - t0) / 1_000_000;
            if (e != null) {
                Throwable x = e.getCause() != null ? e.getCause() : e;
                String why = x instanceof java.net.http.HttpTimeoutException ? "Δεν απάντησε σε 5″"
                        : x instanceof java.net.ConnectException ? "Δεν δέχεται σύνδεση"
                        : x.getClass().getSimpleName() + (x.getMessage() == null ? "" : ": " + x.getMessage());
                return new Object[] {"N", null, ms, why};
            }
            int s = r.statusCode();
            String body = r.body() == null ? "" : r.body().replace(" ", "");
            if (health) {
                if (s == 200 && body.contains("\"db\":\"ok\"")) {
                    return new Object[] {"Y", s, ms, null};
                }
                return new Object[] {"N", s, ms, s == 200 ? "Η βάση δεν απαντά" : "HTTP " + s};
            }
            return s >= 200 && s < 400 ? new Object[] {"Y", s, ms, null} : new Object[] {"N", s, ms, "HTTP " + s};
        });
    }

    static Object get(Connection c, String[] p) throws SQLException {
        if (p.length == 2 && "down".equals(p[1])) {
            return Db.rows(c, "select code, name, since, error from mm_monitor where active = 'Y' and state = 'DOWN' order by sort_no, code");
        }
        if (p.length != 1) {
            throw new Http.Fail(404, "not_found", "no such call");
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("every", every(c));
        out.put("now", Db.rows(c, "select to_char(sysdate, 'YYYY-MM-DD\"T\"HH24:MI:SS') now from dual").get(0).get("now"));
        out.put("targets", Db.rows(c, """
                select code, name, url, kind, sort_no, active, state, since, checked_at, ms, http, error, checked_by,
                       round((sysdate - since) * 86400) secs
                from mm_monitor order by sort_no, code"""));
        out.put("events", Db.rows(c, """
                select e.at, e.state, e.error, m.code, m.name from mm_monitor_event e join mm_monitor m on m.id = e.monitor_id
                order by e.at desc, e.id desc fetch first 30 rows only"""));
        out.put("backup", Db.rows(c, "select state, days, ok_at, ok_file, failed_at, error from mm_backup_state").get(0));
        return out;
    }

    static Object post(Connection c, String[] p, Map<String, Object> in) throws SQLException {
        int n = p.length;
        if (n == 2 && "check".equals(p[1])) {
            check(c);
            return get(c, new String[] {"monitor"});
        }
        if (n == 1) {
            java.math.BigDecimal sort = Http.decimal(in, "sort_no", new java.math.BigDecimal(100));
            Db.exec(c, "begin mm_watch.save(?, ?, ?, ?, ?, ?); end;", Http.text(in, "code", true), Http.text(in, "name", true),
                    Http.text(in, "url", true), upper(Http.text(in, "kind", false), "HEALTH"), sort, upper(Http.text(in, "active", false), "Y"));
            return get(c, new String[] {"monitor"});
        }
        if (n == 3 && "delete".equals(p[2])) {
            String code = java.net.URLDecoder.decode(p[1], java.nio.charset.StandardCharsets.UTF_8);
            Db.exec(c, "begin mm_watch.remove(?); end;", code);
            return get(c, new String[] {"monitor"});
        }
        throw new Http.Fail(404, "not_found", "no such call");
    }

    private static String upper(String v, String fallback) {
        return v == null || v.isBlank() ? fallback : v.trim().toUpperCase(java.util.Locale.ROOT);
    }
}
