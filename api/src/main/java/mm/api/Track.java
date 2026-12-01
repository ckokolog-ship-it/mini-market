package mm.api;

import java.math.BigDecimal;
import java.security.SecureRandom;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Where a delivery is, for its customer (the page /track/#<token>; no login: the token, random, is the key -- given
 * with the address of the order, a link the shop sends). Only what a customer may see: the first name of the order,
 * its state, how many stops before it, its ETA, the vehicle (while on the road), the point of its own address.
 *
 * <pre>
 *   GET /api/track/{token}       {shop, name, state, before, eta, window_from, window_to, done_at, note,
 *                                 vehicle: {lat, lon, at} | null, dest: {lat, lon}}
 * </pre>
 * state: waiting (not on the road yet), on_the_way (stops before it), next (it: "coming to you now"), delivered,
 * failed, cancelled.
 */
final class Track {
    private static final SecureRandom RANDOM = new SecureRandom();

    private Track() {
    }

    /** a new token: 24 random bytes, 48 hex */
    static String newToken() {
        byte[] b = new byte[24];
        RANDOM.nextBytes(b);
        return HexFormat.of().formatHex(b);
    }

    static Object get(Connection c, String[] p) throws SQLException {
        if (p.length != 2 || !p[1].matches("[0-9a-z]{32,48}")) {
            throw new Http.Fail(404, "not_found", "no such delivery");
        }
        List<Map<String, Object>> rows = Db.rows(c, """
                select r.id, r.name, r.status, r.lat, r.lon, r.window_from, r.window_to,
                       s.id stop_id, s.seq, s.status stop_status, s.eta, s.done_at, s.note,
                       u.id run_id, u.status run_status, u.pos_lat, u.pos_lon, u.pos_at
                from mm_reservation r
                left join (select s.*, row_number() over (order by s.id desc) k from mm_delivery_stop s
                           join mm_reservation x on x.id = s.reservation_id where x.track_token = ?) s on s.k = 1
                left join mm_delivery_run u on u.id = s.run_id
                where r.track_token = ? and r.delivery = 'Y'""", p[1], p[1]);
        if (rows.isEmpty()) {
            throw new Http.Fail(404, "not_found", "no such delivery");
        }
        Map<String, Object> r = rows.get(0);
        String state;
        int before = 0;
        String stop = (String) r.get("stop_status");
        String run = (String) r.get("run_status");
        if ("C".equals(r.get("status"))) {
            state = "cancelled";
        } else if ("D".equals(stop)) {
            state = "delivered";
        } else if ("F".equals(stop)) {
            state = "failed";
        } else if ("P".equals(stop) && "S".equals(run)) {
            before = ((BigDecimal) Db.rows(c, """
                    select count(*) n from mm_delivery_stop where run_id = ? and status = 'P' and seq < ?""",
                    r.get("run_id"), r.get("seq")).get(0).get("n")).intValue();
            state = before == 0 ? "next" : "on_the_way";
        } else {
            state = "waiting";
        }
        Map<String, Object> out = new LinkedHashMap<>();
        List<Map<String, Object>> shop = Db.rows(c, "select value from mm_setting where name = 'RECEIPT_HEADER'");
        String head = shop.isEmpty() || shop.get(0).get("value") == null ? "Mini market" : (String) shop.get(0).get("value");
        out.put("shop", head.split("\\R", 2)[0]);
        out.put("name", String.valueOf(r.get("name")).trim().split("\\s+")[0]);
        out.put("state", state);
        out.put("before", before);
        out.put("eta", "delivered".equals(state) || "failed".equals(state) ? null : r.get("eta"));
        out.put("window_from", r.get("window_from"));
        out.put("window_to", r.get("window_to"));
        out.put("done_at", r.get("done_at"));
        out.put("note", "failed".equals(state) ? r.get("note") : null);
        boolean road = "on_the_way".equals(state) || "next".equals(state);
        if (road && r.get("pos_lat") != null) {
            Map<String, Object> v = new LinkedHashMap<>();
            v.put("lat", r.get("pos_lat"));
            v.put("lon", r.get("pos_lon"));
            v.put("at", r.get("pos_at"));
            out.put("vehicle", v);
        } else {
            out.put("vehicle", null);
        }
        out.put("dest", Map.of("lat", r.get("lat"), "lon", r.get("lon")));
        return out;
    }
}
