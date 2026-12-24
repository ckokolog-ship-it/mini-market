package mm.api;

import java.math.BigDecimal;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The standing orders of the customers (db/MM_STANDING.sql, the page #/standing, STANDING): what a customer takes,
 * on which days, delivered where; their orders of each day made by themselves (the worker of Main, every few
 * minutes: mm_standings.make_due), to wait in «Προς διανομή» of the deliveries. Errors MM-221 .. MM-226.
 *
 * <pre>
 *   GET  /api/standing                       all, with their lines, the next day each is due, what was left out
 *   GET  /api/standing/{id}                  one
 *   POST /api/standing {name, phone, customer_id, days "135", address, lat, lon, from, to, starts_on, ends_on,
 *                       notes, active}       a new one                                          (STANDING)
 *   POST /api/standing/{id} {...}            one changed
 *   POST /api/standing/{id}/lines {code, qty, mode ADD|SET}      an item in (ADD: more of it), 0 out
 *   POST /api/standing/{id}/delete           gone (its orders already made stay)
 *   POST /api/standing/make {date}           the orders of that day now (today or later), not only by the worker
 * </pre>
 */
final class Standing {
    private Standing() {
    }

    private static final String ROWS = """
            select s.id, s.name, s.phone, s.customer_id, cu.name customer, s.days, s.address, s.lat, s.lon,
                   s.window_from, s.window_to, s.starts_on, s.ends_on, s.notes, s.active, s.created_by,
                   s.last_date, s.last_note,
                   (select min(trunc(sysdate) + level - 1) from dual
                    where mm_standings.due(s.id, trunc(sysdate) + level - 1) = 'Y' connect by level <= 14) next_date,
                   (select max(r.id) keep (dense_rank last order by r.pickup_date) from mm_reservation r
                    where r.standing_id = s.id) last_order_id
            from mm_standing s left join mm_customer cu on cu.id = s.customer_id
            """;

    static Object get(Connection c, String[] p) throws SQLException {
        if (p.length == 1) {
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("ahead", Db.rows(c, """
                    select nvl(max(to_number(value default null on conversion error)), 1) v
                    from mm_setting where name = 'STANDING_AHEAD'""").get(0).get("v"));
            out.put("rows", withLines(c, Db.rows(c, ROWS + " order by s.active desc, s.name, s.id")));
            return out;
        }
        if (p.length == 2) {
            return one(c, Http.id(p[1]));
        }
        throw new Http.Fail(404, "not_found", "no such endpoint");
    }

    static Object post(Connection c, Api.User u, String[] p, Map<String, Object> in) throws SQLException {
        int n = p.length;
        if (n == 2 && "make".equals(p[1])) {
            LocalDate day = date(in, "date");
            long made = Docs.fn(c, "begin ? := mm_standings.make(?, ?); end;", day == null ? LocalDate.now() : day,
                    u.username());
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("date", (day == null ? LocalDate.now() : day).toString());
            out.put("made", made);
            return out;
        }
        if (n == 1 || n == 2) {
            Long id = n == 2 ? Http.id(p[1]) : null;
            long v = Docs.fn(c, "begin ? := mm_standings.save(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?); end;",
                    id, Http.text(in, "name", false), Http.text(in, "phone", false),
                    in.get("customer_id") == null ? null : Http.decimal(in, "customer_id", null),
                    days(in.get("days")), Http.text(in, "address", false),
                    Http.decimal(in, "lat", null), Http.decimal(in, "lon", null),
                    Http.text(in, "from", false), Http.text(in, "to", false),
                    date(in, "starts_on"), date(in, "ends_on"), Http.text(in, "notes", false),
                    in.get("active") == null || Boolean.TRUE.equals(in.get("active")) || "Y".equals(in.get("active")) ? "Y" : "N",
                    u.username());
            return one(c, v);
        }
        if (n == 3 && "lines".equals(p[2])) {
            long id = Http.id(p[1]);
            String code = Http.text(in, "code", true);
            Object item = Db.rows(c, "select mm_core.find_item(?) id from dual", code).get(0).get("id");
            if (item == null) {
                throw new Http.Fail(404, "not_found", "Δεν βρέθηκε είδος: " + code);
            }
            BigDecimal qty = Http.decimal(in, "qty", BigDecimal.ONE);
            if ("ADD".equalsIgnoreCase(String.valueOf(in.getOrDefault("mode", "ADD")))) {
                List<Map<String, Object>> has = Db.rows(c,
                        "select qty from mm_standing_line where standing_id = ? and item_id = ?", id, item);
                if (!has.isEmpty()) {
                    qty = qty.add((BigDecimal) has.get(0).get("qty"));
                }
            }
            Docs.call(c, "begin mm_standings.set_line(?, ?, ?); end;", id, item, qty);
            return one(c, id);
        }
        if (n == 3 && "delete".equals(p[2])) {
            Docs.call(c, "begin mm_standings.remove(?); end;", Http.id(p[1]));
            return Map.of("ok", true);
        }
        throw new Http.Fail(404, "not_found", "no such endpoint");
    }

    private static Map<String, Object> one(Connection c, long id) throws SQLException {
        List<Map<String, Object>> rows = withLines(c, Db.rows(c, ROWS + " where s.id = ?", id));
        if (rows.isEmpty()) {
            throw new Http.Fail(404, "not_found", "Δεν υπάρχει σταθερή παραγγελία " + id);
        }
        return rows.get(0);
    }

    /** the lines of each, its total at today's prices */
    private static List<Map<String, Object>> withLines(Connection c, List<Map<String, Object>> rows) throws SQLException {
        Map<Object, Map<String, Object>> by = new LinkedHashMap<>();
        for (Map<String, Object> r : rows) {
            r.put("lines", new ArrayList<Map<String, Object>>());
            r.put("total", BigDecimal.ZERO);
            by.put(r.get("id"), r);
        }
        if (by.isEmpty()) {
            return rows;
        }
        for (Map<String, Object> l : Db.rows(c, """
                select l.standing_id, l.item_id, i.code, i.name, i.unit, i.active, l.qty, i.price,
                       round(l.qty * i.price, 2) total
                from mm_standing_line l join mm_item i on i.id = l.item_id
                order by l.standing_id, i.code""")) {
            Map<String, Object> r = by.get(l.remove("standing_id"));
            if (r == null) {
                continue;
            }
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> list = (List<Map<String, Object>>) r.get("lines");
            list.add(l);
            if (l.get("total") instanceof BigDecimal t) {
                r.put("total", ((BigDecimal) r.get("total")).add(t));
            }
        }
        return rows;
    }

    /** the days: "135", or [1, 3, 5] */
    private static String days(Object v) {
        if (v == null) {
            return null;
        }
        if (v instanceof List<?> list) {
            StringBuilder b = new StringBuilder();
            for (Object o : list) {
                b.append(o instanceof Number x ? String.valueOf(x.intValue()) : String.valueOf(o));
            }
            return b.toString();
        }
        String s = String.valueOf(v);
        return s.length() > 20 ? s.substring(0, 20) : s;
    }

    private static LocalDate date(Map<String, Object> in, String name) {
        String s = Http.text(in, name, false);
        if (s == null) {
            return null;
        }
        try {
            return LocalDate.parse(s.length() > 10 ? s.substring(0, 10) : s);
        } catch (java.time.format.DateTimeParseException e) {
            throw new Http.Fail(400, "bad_date", name + ": YYYY-MM-DD");
        }
    }
}
