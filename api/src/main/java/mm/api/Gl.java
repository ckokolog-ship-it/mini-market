package mm.api;

import java.io.IOException;
import java.io.InputStream;
import java.math.BigDecimal;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Duration;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Properties;

/**
 * The documents into the general ledger (γενική λογιστική) of the bank: each invoice and credit note, each Z of
 * retail receipts, each receipt and payment an entry there, through its REST (/api/ledger/entries of bk-api), once
 * (its source MM:TPY:15 ...: the ledger gives back the entry it has, if asked again). What goes and its lines:
 * the views of db/MM_GL.sql, from the rules MM_GL_MAP (the accounts, the journals, the VAT codes of the ledger).
 *
 * <pre>
 *   GET  /api/gl                        configured or not; what is to be done (SEND, REVERSE); the last sent
 *   GET  /api/gl/{D|Z|P}/{id}           the entry as it would go: head and lines, balanced or not, rules missing
 *   POST /api/gl/send {items: [{kind, ref_id}]}  sent (none given: all that is to be done); each its result
 *   GET  /api/gl/map   POST /api/gl/map {rule, code, value, descr}   the rules (value empty: taken away)
 * </pre>
 * The account of the ledger (never in git): the file MM_GL_CONFIG (default gl.properties in the folder of the
 * service): url (of bk-api, e.g. http://localhost:8081), user and password (a MANAGER of the bank), company (the
 * id of the company in the ledger). The password sealed, "enc:..." (Seal: its key in a file apart), as
 * api/erp_link.sh writes it; as it is: still read, with a warning. Without it nothing is sent.
 */
final class Gl {
    private static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(20))
            .proxy(java.net.ProxySelector.of(null)).build();

    private Gl() {
    }

    private static final java.util.concurrent.atomic.AtomicBoolean PLAIN_TOLD = new java.util.concurrent.atomic.AtomicBoolean();

    record Config(String url, String user, String password, long company) {
    }

    /** the account of the shop at the ledger, or null: not set */
    static Config config() {
        Path f = Path.of(Main.env("MM_GL_CONFIG", "gl.properties"));
        if (!Files.isReadable(f)) {
            return null;
        }
        Properties p = new Properties();
        try (InputStream in = Files.newInputStream(f)) {
            p.load(in);
        } catch (IOException e) {
            return null;
        }
        String url = p.getProperty("url", "").trim().replaceAll("/+$", "");
        String user = p.getProperty("user", "").trim();
        String pw = p.getProperty("password", "");
        if (pw.startsWith(Seal.PREFIX)) {           // sealed (api/erp_link.sh): opened with its key, apart
            Path kf = Seal.keyFile(f);
            try {
                pw = Seal.open(pw, Seal.key(kf));
            } catch (IOException | java.security.GeneralSecurityException | IllegalArgumentException e) {
                System.err.println("== mm-api: gl.properties, its password not opened (the key " + kf + "): " + e);
                return null;
            }
        } else if (!pw.isEmpty() && PLAIN_TOLD.compareAndSet(false, true)) {
            System.err.println("== mm-api: gl.properties has its password as it is: api/erp_link.sh seals it");
        }
        String company = p.getProperty("company", "").trim();
        if (url.isEmpty() || user.isEmpty() || pw.isEmpty() || !company.matches("\\d{1,18}")) {
            return null;
        }
        return new Config(url, user, pw, Long.parseLong(company));
    }

    private static final String TODO = """
            select kind, ref_id, source, to_char(entry_date, 'YYYY-MM-DD') entry_date, journal, descr, amount, action,
                   entry_id
            from mm_gl_todo""";

    static Object get(Connection c, String[] p) throws SQLException {
        if (p.length == 1) {
            Config cf = config();
            Map<String, Object> r = new LinkedHashMap<>();
            r.put("configured", cf != null);
            r.put("url", cf == null ? null : cf.url());
            r.put("company", cf == null ? null : cf.company());
            r.put("from", Db.rows(c, "select max(value) v from mm_setting where name = 'GL_FROM'").get(0).get("v"));
            r.put("todo", Db.rows(c, TODO + " order by entry_date desc, kind, ref_id desc fetch first 500 rows only"));
            r.put("todo_count", Db.rows(c, "select count(*) n from mm_gl_todo").get(0).get("n"));
            r.put("sent", Db.rows(c, """
                    select kind, ref_id, source, entry_id, to_char(sent_at, 'YYYY-MM-DD HH24:MI') sent_at, sent_by,
                           reversed_id, to_char(reversed_at, 'YYYY-MM-DD HH24:MI') reversed_at
                    from mm_gl_sent order by id desc fetch first 100 rows only"""));
            return r;
        }
        if (p.length == 2 && "map".equals(p[1])) {
            return Db.rows(c, "select rule, code, value, descr from mm_gl_map order by rule, code");
        }
        if (p.length == 3) {
            return entry(c, kind(p[1]), Http.id(p[2]));
        }
        throw new Http.Fail(404, "not_found", "/api/gl");
    }

    private static String kind(String k) {
        if (!"D".equals(k) && !"Z".equals(k) && !"P".equals(k)) {
            throw new Http.Fail(400, "bad_kind", "kind: D (παραστατικό), Z ή P (είσπραξη, πληρωμή)");
        }
        return k;
    }

    /** the entry of a document, a Z, a payment: its head (with what is to be done), its lines, balanced, missing */
    static Map<String, Object> entry(Connection c, String kind, long id) throws SQLException {
        List<Map<String, Object>> h = Db.rows(c, """
                select h.kind, h.ref_id, h.source, to_char(h.entry_date, 'YYYY-MM-DD') entry_date, h.journal, h.descr,
                       h.amount, h.status, t.action, g.entry_id, g.reversed_id
                from mm_gl_head h left join mm_gl_todo t on t.kind = h.kind and t.ref_id = h.ref_id
                left join mm_gl_sent g on g.kind = h.kind and g.ref_id = h.ref_id
                where h.kind = ? and h.ref_id = ?""", kind, id);
        if (h.isEmpty()) {
            throw new Http.Fail(404, "not_found", "Δεν πάει στη λογιστική: " + kind + " " + id);
        }
        Map<String, Object> r = new LinkedHashMap<>(h.get(0));
        List<Map<String, Object>> lines = Db.rows(c, """
                select line_no, account, debit, credit, vat_code, vat_amount from mm_gl_line
                where kind = ? and ref_id = ? and (debit <> 0 or credit <> 0) order by line_no""", kind, id);
        BigDecimal d = BigDecimal.ZERO;
        BigDecimal cr = BigDecimal.ZERO;
        List<String> missing = new ArrayList<>();
        for (Map<String, Object> l : lines) {
            BigDecimal vat = l.get("vat_amount") == null ? BigDecimal.ZERO : (BigDecimal) l.get("vat_amount");
            BigDecimal ld = (BigDecimal) l.get("debit");
            BigDecimal lc = (BigDecimal) l.get("credit");
            d = d.add(ld).add(ld.signum() > 0 ? vat : BigDecimal.ZERO);
            cr = cr.add(lc).add(lc.signum() > 0 ? vat : BigDecimal.ZERO);
            if (l.get("account") == null) {
                missing.add("γραμμή " + l.get("line_no"));
            }
        }
        if (r.get("journal") == null) {
            missing.add("ημερολόγιο");
        }
        r.put("lines", lines);
        r.put("debit", d);
        r.put("credit", cr);
        r.put("balanced", d.compareTo(cr) == 0);
        r.put("missing", missing);
        return r;
    }

    @SuppressWarnings("unchecked")
    static Object post(Connection c, Api.User u, String[] p, Map<String, Object> in) throws SQLException {
        if (p.length == 2 && "map".equals(p[1])) {
            Db.exec(c, "begin mm_gl.set_rule(?, ?, ?, ?); end;", Http.text(in, "rule", true),
                    Http.text(in, "code", true), Http.text(in, "value", false), Http.text(in, "descr", false));
            return Db.rows(c, "select rule, code, value, descr from mm_gl_map order by rule, code");
        }
        if (p.length != 2 || !"send".equals(p[1])) {
            throw new Http.Fail(404, "not_found", "/api/gl/send");
        }
        Config cf = config();
        if (cf == null) {
            throw new Http.Fail(409, "not_configured",
                    "Η λογιστική δεν έχει ρυθμιστεί (gl.properties: url, user, password, company)");
        }
        List<Map<String, Object>> items = new ArrayList<>();
        if (in.get("items") instanceof List<?> l && !l.isEmpty()) {
            for (Object o : l) {
                if (!(o instanceof Map<?, ?> m) || !(m.get("ref_id") instanceof Number n)) {
                    throw new Http.Fail(400, "bad_items", "items: [{kind, ref_id}]");
                }
                items.add(Map.of("kind", kind(String.valueOf(m.get("kind"))), "ref_id", n.longValue()));
            }
        } else {
            items.addAll(Db.rows(c, "select kind, ref_id from mm_gl_todo order by entry_date, kind, ref_id"
                    + " fetch first 500 rows only"));
        }
        String token = login(cf);
        List<Map<String, Object>> out = new ArrayList<>();
        int ok = 0;
        for (Map<String, Object> it : items) {
            String kind = (String) it.get("kind");
            long id = ((Number) it.get("ref_id")).longValue();
            Map<String, Object> r = new LinkedHashMap<>();
            r.put("kind", kind);
            r.put("ref_id", id);
            try {
                Map<String, Object> e = entry(c, kind, id);
                r.put("source", e.get("source"));
                if (e.get("action") == null) {
                    throw new Http.Fail(409, "nothing", "Τίποτα να γίνει (στάλθηκε ήδη ή δεν είναι καταχωρημένο)");
                }
                if ("REVERSE".equals(e.get("action"))) {
                    long was = ((Number) e.get("entry_id")).longValue();
                    Map<String, Object> rev = call(cf, token, "/api/ledger/entries/" + was + "/reverse",
                            Map.of("entry_date", LocalDate.now().toString()));
                    long rid = ((Number) rev.get("id")).longValue();
                    Db.exec(c, "begin mm_gl.reversed(?, ?, ?); end;", kind, id, rid);
                    r.put("action", "REVERSE");
                    r.put("entry_id", rid);
                } else {
                    if (!(Boolean) e.get("balanced") || !((List<?>) e.get("missing")).isEmpty()) {
                        throw new Http.Fail(400, "not_ready", "Δεν ισοσκελίζει ή λείπει κανόνας: " + e.get("missing"));
                    }
                    Map<String, Object> body = new LinkedHashMap<>();
                    body.put("company_id", cf.company());
                    body.put("journal", e.get("journal"));
                    body.put("entry_date", e.get("entry_date"));
                    body.put("descr", e.get("descr"));
                    body.put("source", e.get("source"));
                    body.put("post", true);
                    List<Map<String, Object>> lines = new ArrayList<>();
                    for (Map<String, Object> l : (List<Map<String, Object>>) e.get("lines")) {
                        Map<String, Object> x = new LinkedHashMap<>();
                        x.put("account", l.get("account"));
                        x.put("debit", l.get("debit"));
                        x.put("credit", l.get("credit"));
                        if (l.get("vat_code") != null) {
                            x.put("vat_code", l.get("vat_code"));
                            x.put("vat_amount", l.get("vat_amount"));
                        }
                        lines.add(x);
                    }
                    body.put("lines", lines);
                    Map<String, Object> got = call(cf, token, "/api/ledger/entries", body);
                    long eid = ((Number) got.get("id")).longValue();
                    if (Boolean.TRUE.equals(got.get("existing")) && !"P".equals(got.get("status"))) {
                        // a draft of before (a send cut half way): posted now
                        call(cf, token, "/api/ledger/entries/" + eid + "/post", Map.of());
                    }
                    Db.exec(c, "begin mm_gl.sent(?, ?, ?, ?, ?); end;", kind, id, e.get("source"), eid, u.username());
                    r.put("action", "SEND");
                    r.put("entry_id", eid);
                    r.put("existing", Boolean.TRUE.equals(got.get("existing")));
                }
                c.commit();                      // (each one as it went: the ledger has it)
                r.put("ok", true);
                ok++;
            } catch (Http.Fail f) {
                c.rollback();
                r.put("ok", false);
                r.put("error", f.getMessage());
            } catch (SQLException ex) {
                c.rollback();
                r.put("ok", false);
                r.put("error", Http.fromSql(ex).getMessage());
            }
            out.add(r);
        }
        Map<String, Object> res = new LinkedHashMap<>();
        res.put("sent", ok);
        res.put("failed", out.size() - ok);
        res.put("items", out);
        return res;
    }

    static String login(Config cf) {
        Map<String, Object> r = call(cf, null, "/api/auth/login", Map.of("username", cf.user(), "password", cf.password()));
        Object t = r.get("token");
        if (!(t instanceof String s)) {
            throw new Http.Fail(502, "gl_login", "Η τράπεζα δεν έδωσε token");
        }
        return s;
    }

    /** a POST to the ledger: its JSON object back, or an Http.Fail with what it said */
    @SuppressWarnings("unchecked")
    static Map<String, Object> call(Config cf, String token, String path, Object body) {
        Object o = ask(cf, token, path, body);
        return o instanceof Map<?, ?> x ? (Map<String, Object>) x : Map.of();
    }

    /** what bk-api answered: its status, its JSON (null: none), its message (of an error) */
    record Answer(int status, Object json, String message) {
    }

    /** a POST (a body) or a GET (none) to bk-api, as it answered (not reached: an Http.Fail 502) */
    @SuppressWarnings("unchecked")
    static Answer send(Config cf, String token, String path, Object body) {
        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(cf.url() + path)).timeout(Duration.ofSeconds(30))
                .header("Content-Type", "application/json");
        b = body == null ? b.GET()
                : b.POST(HttpRequest.BodyPublishers.ofString(Http.GSON.toJson(body), StandardCharsets.UTF_8));
        if (token != null) {
            b.header("Authorization", "Bearer " + token);
        }
        HttpResponse<String> res;
        try {
            res = HTTP.send(b.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        } catch (IOException e) {
            throw new Http.Fail(502, "gl_unreachable", "Η τράπεζα δεν απαντά (" + cf.url() + "): " + e.getMessage());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new Http.Fail(502, "gl_unreachable", "interrupted");
        }
        Object o;
        try {
            o = Http.GSON.fromJson(res.body(), Object.class);
        } catch (com.google.gson.JsonParseException e) {
            o = null;
        }
        Map<String, Object> m = o instanceof Map<?, ?> x ? (Map<String, Object>) x : Map.of();
        Object msg = m.get("message") != null ? m.get("message") : m.get("error");
        return new Answer(res.statusCode(), o, msg == null ? null : String.valueOf(msg));
    }

    /** a POST (a body) or a GET (none) to bk-api: its JSON back, or an Http.Fail with what it said */
    static Object ask(Config cf, String token, String path, Object body) {
        Answer a = send(cf, token, path, body);
        if (a.status() / 100 != 2) {
            throw new Http.Fail(502, "gl_refused", "Η τράπεζα: " + a.status()
                    + (a.message() == null ? "" : " " + a.message()));
        }
        return a.json();
    }
}
