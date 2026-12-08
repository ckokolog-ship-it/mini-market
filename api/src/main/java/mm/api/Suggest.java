package mm.api;

import java.math.BigDecimal;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The order proposal (db/MM_SUGGEST.sql, the page #/order-suggest, ORDER_SUGGEST): for each supplier, its
 * items with what they sold, their stock, what is already ordered, and what to order.
 *
 * <pre>
 *   GET  /api/order-suggest?supplier=&amp;days=&amp;cover=&amp;all=Y   the suppliers and their items (all=Y: all that sold)
 *   POST /api/order-suggest                 {supplier_id, lines: [{item_id, qty}]}: more into its draft DPA
 *                                           (a new one when there is none)                     (ORDER_SUGGEST.ORDER)
 *   POST /api/order-suggest/lead            {supplier_id, lead_days}: the days until its goods come (ORDER_SUGGEST.ORDER)
 * </pre>
 */
final class Suggest {
    private Suggest() {
    }

    static Object get(Connection c, Map<String, String> q) throws SQLException {
        Object sup = q.get("supplier") == null || q.get("supplier").isBlank() ? null : Http.id(q.get("supplier"));
        Object days = whole(q, "days", 1);
        Object cover = whole(q, "cover", 0);
        String all = "Y".equalsIgnoreCase(q.get("all")) ? "Y" : "N";
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("days", days == null ? Db.rows(c, "select mm_suggest.setting('ORDER_SALES_DAYS', 28) v from dual").get(0).get("v") : days);
        out.put("cover", cover == null ? Db.rows(c, "select mm_suggest.setting('ORDER_COVER_DAYS', 7) v from dual").get(0).get("v") : cover);
        out.put("lead", Db.rows(c, "select mm_suggest.setting('ORDER_LEAD_DAYS', 2) v from dual").get(0).get("v"));
        List<Map<String, Object>> rows = Db.rows(c, """
                select r.supplier_id, s.name supplier, s.lead_days supplier_lead,
                       (select max(d.id) from mm_doc d where d.doc_type = 'DPA' and d.status = 'D' and d.supplier_id = r.supplier_id) draft_id,
                       r.item_id, i.code, i.name, i.unit, i.cost, r.sold, r.per_day, r.stock, r.min_stock, r.on_order,
                       r.lead_days, r.need, r.suggest
                from table(mm_suggest.proposal(?, ?, ?, ?)) r
                join mm_item i on i.id = r.item_id
                join mm_supplier s on s.id = r.supplier_id
                order by s.name, r.supplier_id, i.code""", sup, days, cover, all);
        List<Map<String, Object>> sups = new ArrayList<>();
        Map<Object, Map<String, Object>> by = new LinkedHashMap<>();
        for (Map<String, Object> r : rows) {
            Map<String, Object> s = by.get(r.get("supplier_id"));
            if (s == null) {
                s = new LinkedHashMap<>();
                s.put("id", r.get("supplier_id"));
                s.put("name", r.get("supplier"));
                s.put("lead_days", r.get("supplier_lead"));
                s.put("draft_id", r.get("draft_id"));
                s.put("rows", new ArrayList<Map<String, Object>>());
                s.put("value", BigDecimal.ZERO);
                by.put(r.get("supplier_id"), s);
                sups.add(s);
            }
            for (String k : new String[] {"supplier_id", "supplier", "supplier_lead", "draft_id"}) {
                r.remove(k);
            }
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> list = (List<Map<String, Object>>) s.get("rows");
            list.add(r);
            if (r.get("cost") instanceof BigDecimal cost && r.get("suggest") instanceof BigDecimal n) {
                s.put("value", ((BigDecimal) s.get("value")).add(cost.multiply(n)).setScale(2, java.math.RoundingMode.HALF_UP));
            }
        }
        out.put("suppliers", sups);
        return out;
    }

    static Object post(Connection c, String[] p, Map<String, Object> in) throws SQLException {
        long sup = idOf(in.get("supplier_id"), "supplier_id");
        if (p.length == 2 && "lead".equals(p[1])) {
            Object d = in.get("lead_days");
            Docs.call(c, "begin mm_suggest.set_lead_days(?, ?); end;", sup, d == null ? null : Http.decimal(in, "lead_days", null));
            return Map.of("ok", true);
        }
        if (p.length != 1) {
            throw new Http.Fail(404, "not_found", "no such call");
        }
        if (!(in.get("lines") instanceof List<?> lines) || lines.isEmpty()) {
            throw new Http.Fail(400, "bad_lines", "lines: [{item_id, qty}]");
        }
        if (lines.size() > 1000) {
            throw new Http.Fail(400, "bad_lines", "at most 1000 lines");
        }
        long doc = 0;
        int n = 0;
        for (Object o : lines) {
            if (!(o instanceof Map<?, ?> m)) {
                throw new Http.Fail(400, "bad_lines", "lines: [{item_id, qty}]");
            }
            long item = idOf(m.get("item_id"), "item_id");
            BigDecimal qty = m.get("qty") instanceof Number x ? new BigDecimal(x.toString()) : null;
            if (qty == null || qty.signum() <= 0) {
                continue;
            }
            doc = Docs.fn(c, "begin ? := mm_suggest.order_item(?, ?, ?, 'Y'); end;", sup, item, qty);
            n++;
        }
        if (n == 0) {
            throw new Http.Fail(400, "bad_lines", "Καμία ποσότητα πάνω από 0");
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("doc_id", doc);
        out.put("lines", n);
        return out;
    }

    /** a number of days from the query (min..366), null when not given; else 400 */
    private static Integer whole(Map<String, String> q, String name, int min) {
        String v = q.get(name);
        if (v == null || v.isBlank()) {
            return null;
        }
        try {
            int n = Integer.parseInt(v.trim());
            if (n >= min && n <= 366) {
                return n;
            }
        } catch (NumberFormatException e) {
            // below
        }
        throw new Http.Fail(400, "bad_" + name, name + ": " + min + " έως 366 ημέρες");
    }

    private static long idOf(Object v, String name) {
        if (v instanceof Number x && x.doubleValue() == Math.floor(x.doubleValue()) && x.longValue() > 0) {
            return x.longValue();
        }
        throw new Http.Fail(400, "bad_" + name, name + ": a number");
    }
}
