package mm.api;

import java.sql.Connection;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The shelf labels to print again (db/MM_SHELF.sql, the page #/labels, LABELS): the items whose price
 * changed, or whose promotion began or ended, since their label was printed.
 *
 * <pre>
 *   GET  /api/labels                  the items to print again (reason: NEW, PRICE, PROMO_START, PROMO_END, PROMO)
 *   GET  /api/labels?codes=A,B        these items as they are now (their price, their promotion), to print
 *   POST /api/labels/printed          {codes: [...]}: their labels say what they are now        (LABELS, W)
 * </pre>
 */
final class Labels {
    private Labels() {
    }

    private static final String COLS = """
            select item_id, code, barcode, name, unit, price, promo_id, promo_text, promo_price, promo_to,
                   label_price, label_promo_text, printed_at, printed_by, reason
            from mm_shelf_due
            """;

    static Object get(Connection c, Map<String, String> q) throws SQLException {
        Map<String, Object> out = new LinkedHashMap<>();
        String codes = q.get("codes");
        if (codes != null) {
            List<String> list = list(List.of(codes.split(",")));
            List<Map<String, Object>> rows = new ArrayList<>();
            for (String code : list) {
                rows.addAll(Db.rows(c, COLS + "where code = ?", code));
            }
            out.put("rows", rows);
            return out;
        }
        out.put("rows", Db.rows(c, COLS + "where reason is not null order by case reason when 'NEW' then 9 else 0 end, name"));
        return out;
    }

    static Object post(Connection c, String[] p, Map<String, Object> in) throws SQLException {
        if (p.length != 2 || !"printed".equals(p[1])) {
            throw new Http.Fail(404, "not_found", "no such call");
        }
        if (!(in.get("codes") instanceof List<?> raw) || raw.isEmpty()) {
            throw new Http.Fail(400, "bad_codes", "codes: [κωδικοί ειδών]");
        }
        int n = 0;
        for (String code : list(raw)) {
            List<Map<String, Object>> id = Db.rows(c, "select id from mm_item where code = ?", code);
            if (id.isEmpty()) {
                continue;
            }
            Docs.call(c, "begin mm_shelf.printed(?); end;", id.get(0).get("id"));
            n++;
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("printed", n);
        out.put("due", Db.rows(c, "select count(*) n from mm_shelf_due where reason is not null").get(0).get("n"));
        return out;
    }

    /** the codes given: trimmed, without the empty ones and the same twice; at most 1000 */
    private static List<String> list(List<?> raw) {
        List<String> out = new ArrayList<>();
        for (Object o : raw) {
            String s = o == null ? "" : String.valueOf(o).trim();
            if (!s.isEmpty() && !out.contains(s)) {
                out.add(s);
            }
        }
        if (out.size() > 1000) {
            throw new Http.Fail(400, "bad_codes", "at most 1000 codes");
        }
        return out;
    }
}
