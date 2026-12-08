package mm.api;

import java.sql.Connection;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The shifts of the cashiers into the payroll of the bank: each shift ended an entry of hours in and out (PY_TIME)
 * of the employee of its user, through the REST of bk-api (/api/payroll/employees/{id}/time), once (its source
 * MM:SHIFT:15: the payroll gives back the hours it has, if asked again). What goes: db/MM_PY.sql.
 *
 * <pre>
 *   GET  /api/py                         configured or not; the shifts to go (those of users with no employee too);
 *                                        who is who; the last sent
 *   GET  /api/py/employees?employer=     the employees of the payroll (to choose one for a user)
 *   POST /api/py/map {username, employee_id, name}   the employee of a user (none: taken away)
 *   POST /api/py/send {shifts: [id]}     sent (none given: all that can go); each its result
 * </pre>
 * The account of the bank: that of the general ledger (gl.properties, Gl.java); its user a MANAGER of the bank.
 */
final class Py {
    private Py() {
    }

    private static final String TODO = """
            select shift_id, source, username, full_name, employee_id, employee_name, register_code,
                   to_char(time_in, 'YYYY-MM-DD"T"HH24:MI') time_in, to_char(time_out, 'YYYY-MM-DD"T"HH24:MI') time_out,
                   hours
            from mm_py_todo""";

    static Object get(Connection c, String[] p, Map<String, String> q) throws SQLException {
        if (p.length == 1) {
            Gl.Config cf = Gl.config();
            Map<String, Object> r = new LinkedHashMap<>();
            r.put("configured", cf != null);
            r.put("url", cf == null ? null : cf.url());
            r.put("from", Db.rows(c, "select max(value) v from mm_setting where name = 'PY_FROM'").get(0).get("v"));
            r.put("todo", Db.rows(c, TODO + " order by time_in desc, shift_id desc fetch first 500 rows only"));
            r.put("users", Db.rows(c, """
                    select u.username, u.full_name, u.role, e.employee_id, e.name employee_name
                    from mm_user u left join mm_py_emp e on e.username = u.username
                    where u.active = 'Y' or e.employee_id is not null order by u.username"""));
            r.put("sent", Db.rows(c, """
                    select x.shift_id, x.source, s.username, x.employee_id, x.time_id,
                           to_char(s.started_at, 'YYYY-MM-DD"T"HH24:MI') time_in,
                           to_char(s.ended_at, 'YYYY-MM-DD"T"HH24:MI') time_out,
                           to_char(x.sent_at, 'YYYY-MM-DD"T"HH24:MI') sent_at, x.sent_by
                    from mm_py_sent x left join mm_shift s on s.id = x.shift_id
                    order by x.sent_at desc, x.shift_id desc fetch first 100 rows only"""));
            return r;
        }
        if (p.length == 2 && "employees".equals(p[1])) {
            Gl.Config cf = configured();
            String er = q.getOrDefault("employer", "").trim();
            if (!er.isEmpty() && !er.matches("\\d{1,18}")) {
                throw new Http.Fail(400, "bad_number", "employer");
            }
            Object rows = Gl.ask(cf, Gl.login(cf), "/api/payroll/employees" + (er.isEmpty() ? "" : "?employer=" + er),
                    null);
            // (only what the page shows: not the accounts, the AFM, the AMKA, the salary)
            List<Map<String, Object>> out = new ArrayList<>();
            if (rows instanceof List<?> l) {
                for (Object o : l) {
                    if (o instanceof Map<?, ?> m) {
                        Map<String, Object> x = new LinkedHashMap<>();
                        x.put("id", m.get("id") instanceof Number n ? n.longValue() : null);
                        x.put("employer_id", m.get("employer_id") instanceof Number n ? n.longValue() : null);
                        x.put("name", m.get("name"));
                        out.add(x);
                    }
                }
            }
            return out;
        }
        throw new Http.Fail(404, "not_found", "/api/py");
    }

    private static Gl.Config configured() {
        Gl.Config cf = Gl.config();
        if (cf == null) {
            throw new Http.Fail(409, "not_configured",
                    "Η τράπεζα δεν έχει ρυθμιστεί (gl.properties: url, user, password, company)");
        }
        return cf;
    }

    static Object post(Connection c, Api.User u, String[] p, Map<String, Object> in) throws SQLException {
        if (p.length == 2 && "map".equals(p[1])) {
            Object e = in.get("employee_id");
            Db.exec(c, "begin mm_py.set_emp(?, ?, ?, ?); end;", Http.text(in, "username", true),
                    e instanceof Number n ? n.longValue() : null, Http.text(in, "name", false), u.username());
            return Map.of("ok", true);
        }
        if (p.length != 2 || !"send".equals(p[1])) {
            throw new Http.Fail(404, "not_found", "/api/py/send");
        }
        Gl.Config cf = configured();
        List<Long> ids = new ArrayList<>();
        if (in.get("shifts") instanceof List<?> l && !l.isEmpty()) {
            for (Object o : l) {
                if (!(o instanceof Number n)) {
                    throw new Http.Fail(400, "bad_shifts", "shifts: [id]");
                }
                ids.add(n.longValue());
            }
        } else {
            for (Map<String, Object> r : Db.rows(c, "select shift_id from mm_py_todo where employee_id is not null"
                    + " order by time_in fetch first 500 rows only")) {
                ids.add(((Number) r.get("shift_id")).longValue());
            }
        }
        String token = ids.isEmpty() ? null : Gl.login(cf);
        List<Map<String, Object>> out = new ArrayList<>();
        int ok = 0;
        for (long id : ids) {
            Map<String, Object> r = new LinkedHashMap<>();
            r.put("shift_id", id);
            try {
                List<Map<String, Object>> t = Db.rows(c, TODO + " where shift_id = ?", id);
                if (t.isEmpty()) {
                    throw new Http.Fail(409, "nothing", "Τίποτα να γίνει (στάλθηκε ήδη ή δεν έκλεισε)");
                }
                Map<String, Object> s = t.get(0);
                r.put("source", s.get("source"));
                r.put("username", s.get("username"));
                if (s.get("employee_id") == null) {
                    throw new Http.Fail(400, "no_employee", "Ο χρήστης " + s.get("username")
                            + " δεν έχει εργαζόμενο στη μισθοδοσία");
                }
                long emp = ((Number) s.get("employee_id")).longValue();
                Map<String, Object> body = new LinkedHashMap<>();
                body.put("time_in", s.get("time_in"));
                body.put("time_out", s.get("time_out"));
                body.put("source", s.get("source"));
                Map<String, Object> got = Gl.call(cf, token, "/api/payroll/employees/" + emp + "/time", body);
                if (!(got.get("id") instanceof Number tid)) {
                    throw new Http.Fail(502, "gl_refused", "Η τράπεζα δεν έδωσε id");
                }
                Db.exec(c, "begin mm_py.sent(?, ?, ?, ?, ?); end;", id, s.get("source"), emp, tid.longValue(),
                        u.username());
                c.commit();                      // (each one as it went: the payroll has it)
                r.put("time_id", tid.longValue());
                r.put("existing", Boolean.TRUE.equals(got.get("existing")));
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
}
