package mm.api;

import java.math.BigDecimal;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The shifts of the cashiers (db/MM_SHIFT.sql, the page #/shifts, SHIFTS; the report #/reports/shifts,
 * REP_SHIFTS): who is at a register, the cash of the drawer at its start and its end, the difference.
 *
 * <pre>
 *   GET  /api/shifts                          the registers with an open Z: their open shift, what the drawer
 *                                             should have now; my last shifts
 *   POST /api/shifts/{register}/start         {start_cash}                                   (SHIFTS.START)
 *   POST /api/shifts/{register}/end           {end_cash, note}: mine; another's: SHIFTS.END_ANY
 *   GET  /api/reports/shifts?from=&amp;to=&amp;user=  the shifts with their receipts, sales, cash, card, difference;
 *                                             the totals by cashier                               (REP_SHIFTS)
 * </pre>
 */
final class Shift {
    private Shift() {
    }

    static Object get(Connection c, Api.User u) throws SQLException {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("registers", Db.rows(c, """
                select g.code register, g.name, z.z_no, s.id shift_id, s.username, s.started_at, s.start_cash,
                       case when s.id is not null then mm_shifts.expected(s.id) end expected_cash
                from mm_register g
                join mm_z z on z.register_id = g.id and z.status = 'O'
                left join mm_shift s on s.register_id = g.id and s.status = 'O'
                where g.active = 'Y'
                order by g.code"""));
        out.put("mine", Db.rows(c, """
                select id, register, z_no, started_at, ended_at, status, hours, docs, total, start_cash, end_cash,
                       expected_cash, difference
                from mm_shift_report where username = ? order by started_at desc fetch first 10 rows only""", u.username()));
        return out;
    }

    static Object post(Connection c, Api.User u, String[] p, Map<String, Object> in) throws SQLException {
        if (p.length != 3) {
            throw new Http.Fail(404, "not_found", "no such call");
        }
        String code = java.net.URLDecoder.decode(p[1], java.nio.charset.StandardCharsets.UTF_8);
        List<Map<String, Object>> r = Db.rows(c, "select id from mm_register where code = upper(?)", code);
        if (r.isEmpty()) {
            throw new Http.Fail(404, "not_found", "no such register: " + code);
        }
        Object reg = r.get(0).get("id");
        long id;
        switch (p[2]) {
            case "start" -> id = Docs.fn(c, "begin ? := mm_shifts.start_shift(?, ?); end;", reg,
                    Http.decimal(in, "start_cash", BigDecimal.ZERO));
            case "end" -> {
                // another's shift: only with END_ANY (the manager)
                List<Map<String, Object>> o = Db.rows(c, "select username from mm_shift where register_id = ? and status = 'O'", reg);
                if (!o.isEmpty() && !u.username().equalsIgnoreCase(String.valueOf(o.get(0).get("username")))) {
                    Rights.need(u, "SHIFTS", "END_ANY", "W");
                }
                id = Docs.fn(c, "begin ? := mm_shifts.end_shift(?, ?, ?); end;", reg,
                        in.get("end_cash") == null ? null : Http.decimal(in, "end_cash", null), Http.text(in, "note", false));
            }
            default -> throw new Http.Fail(404, "not_found", "no such call");
        }
        return Db.rows(c, "select * from mm_shift_report where id = ?", id).get(0);
    }

    static Object report(Connection c, Map<String, String> q) throws SQLException {
        LocalDate f = Http.date(q, "from", LocalDate.now().withDayOfMonth(1));
        LocalDate t = Http.date(q, "to", LocalDate.now());
        if (t.isBefore(f)) {
            throw new Http.Fail(400, "bad_period", "Το «έως» είναι πριν από το «από»");
        }
        String user = q.get("user") == null || q.get("user").isBlank() ? null : q.get("user").trim();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("from", f.toString());
        out.put("to", t.toString());
        String where = "trunc(started_at) between ? and ? and (? is null or lower(username) = lower(?))";
        out.put("rows", Db.rows(c, """
                select id, register, z_no, username, started_at, ended_at, status, hours, docs, credits, total, basket,
                       cash, card, in_out, start_cash, end_cash, expected_cash, difference, ended_by, note
                from mm_shift_report""" + " where " + where + " order by started_at, id", f, t, user, user));
        out.put("cashiers", Db.rows(c, """
                select username, count(*) shifts, sum(hours) hours, sum(docs) docs, sum(total) total,
                       case when sum(docs) - sum(credits) > 0 then round(sum(total) / (sum(docs) - sum(credits)), 2) end basket,
                       case when sum(hours) > 0 then round(sum(total) / sum(hours), 2) end per_hour,
                       sum(difference) difference, count(case when status = 'C' and end_cash is null then 1 end) not_counted
                from mm_shift_report""" + " where " + where + " group by username order by 5 desc, username", f, t, user, user));
        return out;
    }
}
