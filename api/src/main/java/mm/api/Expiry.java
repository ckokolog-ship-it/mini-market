package mm.api;

import java.math.BigDecimal;
import java.sql.CallableStatement;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The expiry of the goods (λήξεις): the date of each line of goods received (Docs: {expires}), what is
 * left of it by FIFO (MM_EXPIRY of db/MM_REPORT.sql); those expiring in the next days or expired; what
 * is left of one taken out of the stock (a move of the stock by hand). MANAGER.
 *
 * <pre>
 *   GET  /api/expiry?days=N&warehouse=CODE      expired, and expiring in N days (default MM_SETTING
 *                                               EXPIRY_DAYS, else 7): rows (each with its warehouse), days;
 *                                               of one warehouse (none: all)
 *   POST /api/expiry/withdraw {fifo_id, qty}    out of the stock of its warehouse (qty: default what is
 *                                               left of it); {line_id}: the first of that receipt; a layer
 *                                               of a lot with no expiry as well (a recall)
 *   GET  /api/lots?q=                           the lots (παρτίδες) that begin so: lot, item, left (50)
 *   GET  /api/lots?lot=                         a lot: where it is (rows: each layer, its warehouse, what is
 *                                               left, the receipt and the supplier) and where it went (out:
 *                                               each document, its customer, how many)
 * </pre>
 */
final class Expiry {
    private Expiry() {
    }

    /** the days ahead the shop wants to see (MM_SETTING EXPIRY_DAYS, else 7) */
    static int days(Connection c) throws SQLException {
        Object v = Db.rows(c, """
                select to_number(max(value) default null on conversion error) n
                from mm_setting where name = 'EXPIRY_DAYS'""").get(0).get("n");
        return v == null ? 7 : Math.max(0, Math.min(365, ((BigDecimal) v).intValue()));
    }

    static Map<String, Object> get(Connection c, Map<String, String> q) throws SQLException {
        int n = Http.number(q, "days", days(c), 0, 365);
        String wh = q.get("warehouse") == null || q.get("warehouse").isBlank() ? null : q.get("warehouse").trim();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("days", n);
        out.put("warehouse", wh);
        out.put("rows", Db.rows(c, """
                select item_id, code, name, unit, category, fifo_id, line_id, warehouse_id, warehouse, warehouse_name,
                       expires, days_left, lot, qty, left_, doc_id, doc_type, doc_no, doc_date, supplier
                from mm_expiry where days_left <= ? and (? is null or warehouse = upper(?))
                order by expires, code, warehouse""", n, wh, wh));
        return out;
    }

    static Object post(Connection c, String[] p, Map<String, Object> in) throws SQLException {
        if (p.length == 2 && "withdraw".equals(p[1])) {
            Object fifo = in.get("fifo_id");
            Object line = in.get("line_id");
            if (!(fifo instanceof Number) && !(line instanceof Number)) {
                throw new Http.Fail(400, "missing", "fifo_id");
            }
            List<Map<String, Object>> r = fifo instanceof Number f ? Db.rows(c, """
                    select f.item_id, i.code, f.left_, to_char(f.expires, 'DD/MM/YYYY') expires, d.doc_type, d.doc_no,
                           f.warehouse_id, f.lot, f.id fifo_id
                    from mm_fifo f join mm_item i on i.id = f.item_id left join mm_stock_move m on m.id = f.move_id
                    left join mm_doc d on d.id = m.doc_id
                    where f.id = ? and f.left_ > 0 and (f.expires is not null or f.lot is not null)""", f.longValue())
                    : Db.rows(c, """
                    select item_id, code, left_, to_char(expires, 'DD/MM/YYYY') expires, doc_type, doc_no, warehouse_id,
                           lot, fifo_id
                    from mm_expiry where line_id = ? order by fifo_id fetch first 1 row only""", ((Number) line).longValue());
            if (r.isEmpty()) {
                throw new Http.Fail(404, "not_found", "Δεν μένει τίποτα από αυτή την παραλαβή");
            }
            Map<String, Object> x = r.get(0);
            BigDecimal left = (BigDecimal) x.get("left_");
            BigDecimal qty = Http.decimal(in, "qty", left);
            if (qty.signum() <= 0 || qty.compareTo(left) > 0) {
                throw new Http.Fail(400, "bad_number", "qty: πάνω από 0, έως " + left.toPlainString());
            }
            // (out of this layer, not the oldest: mm_core.withdraw_layer)
            try (CallableStatement cs = c.prepareCall("begin mm_core.withdraw_layer(?, ?, ?); end;")) {
                cs.setObject(1, x.get("fifo_id"));
                cs.setBigDecimal(2, qty);
                cs.setString(3, (x.get("expires") == null ? "Ανάκληση:" : "Απόσυρση: λήξη " + x.get("expires"))
                        + (x.get("lot") == null ? "" : " παρτίδα " + x.get("lot"))
                        + " (" + x.get("doc_type") + " " + x.get("doc_no") + ")");
                cs.execute();
            }
            // the stock is reservable: this transaction reads it without its own change, so the move is
            // committed before the list is read again (the move is all of this call)
            c.commit();
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("withdrawn", qty);
            out.put("code", x.get("code"));
            out.putAll(get(c, Map.of()));
            return out;
        }
        throw new Http.Fail(404, "not_found", "no such endpoint");
    }

    /** GET /api/lots: the lots that begin so; one lot, where it is and where it went (a recall) */
    static Map<String, Object> lots(Connection c, Map<String, String> q) throws SQLException {
        String lot = q.get("lot") == null || q.get("lot").isBlank() ? null : q.get("lot").trim();
        Map<String, Object> out = new LinkedHashMap<>();
        if (lot == null) {
            String text = q.get("q") == null ? "" : q.get("q").trim();
            out.put("q", text);
            out.put("lots", Db.rows(c, """
                    select lot, code, name, sum(left_) left_, min(expires) expires, max(in_at) last_in
                    from mm_lot where lot like upper(?) || '%'
                    group by lot, code, name order by max(in_at) desc, lot fetch first 50 rows only""", text));
            return out;
        }
        out.put("lot", lot.toUpperCase(java.util.Locale.ROOT));
        out.put("rows", Db.rows(c, """
                select item_id, code, name, unit, fifo_id, warehouse_id, warehouse, warehouse_name, expires, days_left,
                       qty, left_, doc_id, doc_type, doc_no, doc_date, supplier
                from mm_lot where lot = upper(?) order by code, in_at, fifo_id""", lot));
        out.put("out", Db.rows(c, """
                select item_id, code, name, warehouse, doc_id, doc_type, doc_no, doc_date, status, customer_id, customer, qty
                from mm_lot_out where lot = upper(?) order by doc_date, doc_id""", lot));
        return out;
    }
}
