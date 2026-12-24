package mm.api;

import java.math.BigDecimal;
import java.sql.CallableStatement;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Types;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The deliveries: the vehicles, the address of an order, the runs of a day with their stops in the order of
 * the route, and the phone of the driver on the road. Every rule is in mm_delivery; errors MM-201 .. MM-205.
 *
 * <pre>
 *   GET  /api/deliveries?date=                  a day: its runs with their stops, the orders to deliver not in
 *                                               a run yet, the vehicles                       (DELIVERIES)
 *   GET  /api/deliveries/runs/{id}              a run, its stops in their order
 *   GET  /api/deliveries/vehicles               the vehicles
 *   POST /api/deliveries/vehicles {name, plate, driver, capacity, active}        a new one   (DELIVERIES.VEHICLES)
 *   POST /api/deliveries/vehicles/{id} {...}    one changed
 *   POST /api/deliveries/runs {vehicle_id, date}            a run of a vehicle on a day
 *   POST /api/deliveries/runs/{id}/stops {order_id}         an order into it, its last stop
 *   POST /api/deliveries/runs/{id}/order {stops: [ids], km, minutes, etas: {id: "YYYY-MM-DDTHH:MI"}}
 *                                               the order of its stops (the route), its length and time
 *   POST /api/deliveries/runs/{id}/start        on the road
 *   POST /api/deliveries/runs/{id}/position {lat, lon}      where it is (the shop: a simulation)
 *   POST /api/deliveries/runs/{id}/cancel       out (only planned)
 *   POST /api/deliveries/stops/{id}/delete      a stop out of a planned run
 *   POST /api/deliveries/stops/{id} {status D|F, note}      delivered, or not (the shop for the driver)
 *   POST /api/orders/{id}/delivery {address, lat, lon, from, to}   the address of an order (empty: none)
 *   POST /api/deliveries/plan {date}, POST /api/deliveries/routing {...}   the best routes: see Route
 *
 *   GET  /api/driver                            the phone of the driver: its runs of today (planned, on the
 *                                               road), their stops with the address, the phone, the window
 *   POST /api/driver/runs/{id}/start            its run on the road
 *   POST /api/driver/runs/{id}/position {lat, lon}          where it is (the GPS of the phone)
 *   POST /api/driver/stops/{id} {status D|F, note}          a stop delivered, or not       (DRIVER)
 * </pre>
 * The driver: a user of the shop with the role DRIVER, the driver of a vehicle (MM_VEHICLE.DRIVER); only the
 * runs of its vehicles.
 */
final class Deliveries {
    private Deliveries() {
    }

    private static final String STOPS = """
            select s.id, s.seq, s.status, s.eta, s.done_at, s.note, r.id order_id, r.name, r.phone, r.address,
                   r.lat, r.lon, r.window_from, r.window_to, r.status order_status, r.ready_at, r.notes,
                   (select count(*) from mm_reservation_line l where l.reservation_id = r.id) lines,
                   (select nvl(sum(round(l.qty * l.price, 2)), 0) from mm_reservation_line l
                    where l.reservation_id = r.id) total
            from mm_delivery_stop s join mm_reservation r on r.id = s.reservation_id
            where s.run_id = ? order by s.seq""";

    private static final String RUNS = """
            select u.id, u.vehicle_id, v.name vehicle, v.plate, v.driver, u.run_date, u.status, u.km, u.minutes, u.geometry,
                   u.pos_lat, u.pos_lon, u.pos_at,
                   u.created_by, u.started_at, u.finished_at
            from mm_delivery_run u join mm_vehicle v on v.id = u.vehicle_id
            """;

    static Object get(Connection c, String[] p, Map<String, String> q) throws SQLException {
        if (p.length == 1) {
            LocalDate day = Http.date(q, "date", LocalDate.now());
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("date", day.toString());
            out.put("runs", runs(c, Db.rows(c, RUNS + " where u.run_date = ? order by v.name, u.id", day)));
            out.put("pending", Db.rows(c, """
                    select r.id, r.name, r.phone, r.address, r.lat, r.lon, r.window_from, r.window_to, r.status,
                           r.ready_at, r.standing_id,
                           (select nvl(sum(round(l.qty * l.price, 2)), 0) from mm_reservation_line l
                            where l.reservation_id = r.id) total,
                           (select max(s.note) keep (dense_rank last order by s.done_at) from mm_delivery_stop s
                            where s.reservation_id = r.id and s.status = 'F') failed_note
                    from mm_reservation r
                    where r.delivery = 'Y' and r.status <> 'C' and r.pickup_date = ?
                      and not exists (select 1 from mm_delivery_stop s join mm_delivery_run u on u.id = s.run_id
                                      where s.reservation_id = r.id
                                        and (s.status = 'D' or (s.status = 'P' and u.status in ('P', 'S'))))
                    order by r.window_from nulls last, r.id""", day));
            out.put("vehicles", vehicles(c));
            out.put("routing", Route.settings(c));
            return out;
        }
        if (p.length == 2 && "vehicles".equals(p[1])) {
            return Map.of("rows", vehicles(c));
        }
        if (p.length == 3 && "runs".equals(p[1])) {
            return run(c, Http.id(p[2]));
        }
        throw new Http.Fail(404, "not_found", "no such endpoint");
    }

    static Object post(Connection c, Api.User u, String[] p, Map<String, Object> in) throws SQLException {
        int n = p.length;
        if (n == 2 && "plan".equals(p[1])) {                    // the best routes of a day (Route)
            return Route.plan(c, in);
        }
        if (n == 2 && "routing".equals(p[1])) {
            return Route.setRouting(c, in);
        }
        if (n == 2 && "track-url".equals(p[1])) {
            return Route.setTrackUrl(c, in);
        }
        if (n >= 2 && "vehicles".equals(p[1]) && n <= 3) {
            try (CallableStatement cs = c.prepareCall("begin ? := mm_delivery.vehicle_save(?, ?, ?, ?, ?, ?); end;")) {
                cs.registerOutParameter(1, Types.NUMERIC);
                if (n == 3) {
                    cs.setLong(2, Http.id(p[2]));
                } else {
                    cs.setNull(2, Types.NUMERIC);
                }
                cs.setString(3, Http.text(in, "name", true));
                cs.setString(4, Http.text(in, "plate", false));
                cs.setString(5, Http.text(in, "driver", false));
                cs.setBigDecimal(6, Http.decimal(in, "capacity", null));
                cs.setString(7, yn(in.get("active")));
                cs.execute();
                long id = cs.getLong(1);
                return Db.rows(c, "select * from mm_vehicle where id = ?", id).get(0);
            }
        }
        if (n == 2 && "runs".equals(p[1])) {
            String date = Http.text(in, "date", false);
            LocalDate day;
            try {
                day = date == null ? LocalDate.now() : LocalDate.parse(date);
            } catch (java.time.format.DateTimeParseException e) {
                throw new Http.Fail(400, "bad_date", "date: YYYY-MM-DD");
            }
            try (CallableStatement cs = c.prepareCall("begin ? := mm_delivery.new_run(?, ?, ?); end;")) {
                cs.registerOutParameter(1, Types.NUMERIC);
                cs.setLong(2, number(in, "vehicle_id"));
                cs.setDate(3, java.sql.Date.valueOf(day));
                cs.setString(4, u.username());
                cs.execute();
                return run(c, cs.getLong(1));
            }
        }
        if (n == 4 && "runs".equals(p[1])) {
            long id = Http.id(p[2]);
            switch (p[3]) {
                case "stops" -> {
                    try (CallableStatement cs = c.prepareCall("begin ? := mm_delivery.add_stop(?, ?); end;")) {
                        cs.registerOutParameter(1, Types.NUMERIC);
                        cs.setLong(2, id);
                        cs.setLong(3, number(in, "order_id"));
                        cs.execute();
                    }
                    return run(c, id);
                }
                case "order" -> {
                    order(c, id, in);
                    return run(c, id);
                }
                case "start" -> {
                    Db.exec(c, "begin mm_delivery.start_run(?); end;", id);
                    return run(c, id);
                }
                case "position" -> {                    // (the shop: a simulation of the drive)
                    position(c, id, in, null);
                    return Map.of("ok", true);
                }
                case "cancel" -> {
                    Db.exec(c, "begin mm_delivery.cancel_run(?); end;", id);
                    return Map.of("ok", true, "id", id);
                }
                default -> {
                }
            }
        }
        if (n == 4 && "stops".equals(p[1]) && "delete".equals(p[3])) {
            long run = runOf(c, Http.id(p[2]));
            Db.exec(c, "begin mm_delivery.remove_stop(?); end;", Http.id(p[2]));
            return run(c, run);
        }
        if (n == 3 && "stops".equals(p[1])) {
            return done(c, Http.id(p[2]), in, null);
        }
        throw new Http.Fail(404, "not_found", "no such endpoint");
    }

    /** POST /api/orders/{id}/delivery: the address of an order */
    static void setDelivery(Connection c, long order, Map<String, Object> in) throws SQLException {
        try (CallableStatement cs = c.prepareCall("begin mm_delivery.set_delivery(?, ?, ?, ?, ?, ?, ?); end;")) {
            cs.setLong(1, order);
            cs.setString(2, Http.text(in, "address", false));
            cs.setBigDecimal(3, Http.decimal(in, "lat", null));
            cs.setBigDecimal(4, Http.decimal(in, "lon", null));
            cs.setString(5, Http.text(in, "from", false));
            cs.setString(6, Http.text(in, "to", false));
            cs.setString(7, Track.newToken());          // (its link for the customer: kept if it has one)
            cs.execute();
        }
    }

    /** GET /api/driver: the runs of today of the vehicles of this driver, not done */
    static Object driver(Connection c, Api.User u) throws SQLException {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("date", LocalDate.now().toString());
        out.put("runs", runs(c, Db.rows(c, RUNS + """
                 where v.driver = ? and u.run_date = trunc(sysdate) and u.status in ('P', 'S')
                order by case u.status when 'S' then 0 else 1 end, u.id""", u.username())));
        return out;
    }

    /** POST /api/driver/...: its run on the road, a stop done */
    static Object driverPost(Connection c, Api.User u, String[] p, Map<String, Object> in) throws SQLException {
        if (p.length == 4 && "runs".equals(p[1]) && "start".equals(p[3])) {
            long id = Http.id(p[2]);
            Db.exec(c, "begin mm_delivery.start_run(?, ?); end;", id, u.username());
            return run(c, id);
        }
        if (p.length == 3 && "stops".equals(p[1])) {
            return done(c, Http.id(p[2]), in, u.username());
        }
        if (p.length == 4 && "runs".equals(p[1]) && "position".equals(p[3])) {     // its GPS
            position(c, Http.id(p[2]), in, u.username());
            return Map.of("ok", true);
        }
        throw new Http.Fail(404, "not_found", "no such endpoint");
    }

    private static void position(Connection c, long run, Map<String, Object> in, String user) throws SQLException {
        try (CallableStatement cs = c.prepareCall("begin mm_delivery.set_position(?, ?, ?, ?); end;")) {
            cs.setLong(1, run);
            cs.setBigDecimal(2, Http.decimal(in, "lat", null));
            cs.setBigDecimal(3, Http.decimal(in, "lon", null));
            cs.setString(4, user);
            cs.execute();
        }
    }

    private static Object done(Connection c, long stop, Map<String, Object> in, String user) throws SQLException {
        long run = runOf(c, stop);
        String st = Http.text(in, "status", true).toUpperCase(java.util.Locale.ROOT);
        Db.exec(c, "begin mm_delivery.stop_done(?, ?, ?, ?); end;", stop, st, Http.text(in, "note", false), user);
        return run(c, run);
    }

    private static void order(Connection c, long id, Map<String, Object> in) throws SQLException {
        Object s = in.get("stops");
        if (!(s instanceof List<?> l)) {
            throw new Http.Fail(400, "bad_stops", "stops: [the ids of the stops, in their order]");
        }
        List<String> ids = new ArrayList<>();
        for (Object o : l) {
            ids.add(String.valueOf(Http.id(String.valueOf(o).replaceAll("\\.0$", ""))));
        }
        try (CallableStatement cs = c.prepareCall("begin mm_delivery.set_order(?, ?, ?, ?); end;")) {
            cs.setLong(1, id);
            cs.setString(2, String.join(",", ids));
            cs.setBigDecimal(3, Http.decimal(in, "km", null));
            cs.setBigDecimal(4, Http.decimal(in, "minutes", null));
            cs.execute();
        }
        if (in.get("etas") instanceof Map<?, ?> etas) {
            for (Map.Entry<?, ?> e : etas.entrySet()) {
                long stop = Http.id(String.valueOf(e.getKey()));
                if (runOf(c, stop) != id) {
                    throw new Http.Fail(400, "bad_stops", "the stop " + stop + " is not of the run " + id);
                }
                LocalDateTime at;
                try {
                    at = e.getValue() == null ? null : LocalDateTime.parse(String.valueOf(e.getValue()));
                } catch (java.time.format.DateTimeParseException x) {
                    throw new Http.Fail(400, "bad_date", "etas: YYYY-MM-DDTHH:MI");
                }
                try (CallableStatement cs = c.prepareCall("begin mm_delivery.set_eta(?, ?); end;")) {
                    cs.setLong(1, stop);
                    if (at == null) {
                        cs.setNull(2, Types.TIMESTAMP);
                    } else {
                        cs.setTimestamp(2, java.sql.Timestamp.valueOf(at));
                    }
                    cs.execute();
                }
            }
        }
    }

    private static long runOf(Connection c, long stop) throws SQLException {
        List<Map<String, Object>> r = Db.rows(c, "select run_id from mm_delivery_stop where id = ?", stop);
        if (r.isEmpty()) {
            throw new Http.Fail(404, "not_found", "no such stop: " + stop);
        }
        return ((BigDecimal) r.get(0).get("run_id")).longValue();
    }

    static Map<String, Object> run(Connection c, long id) throws SQLException {
        List<Map<String, Object>> r = runs(c, Db.rows(c, RUNS + " where u.id = ?", id));
        if (r.isEmpty()) {
            throw new Http.Fail(404, "not_found", "no such run: " + id);
        }
        return r.get(0);
    }

    private static List<Map<String, Object>> runs(Connection c, List<Map<String, Object>> rows) throws SQLException {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> r : rows) {
            Map<String, Object> m = new LinkedHashMap<>(r);
            m.put("stops", Db.rows(c, STOPS, r.get("id")));
            out.add(m);
        }
        return out;
    }

    private static List<Map<String, Object>> vehicles(Connection c) throws SQLException {
        return Db.rows(c, "select id, name, plate, driver, capacity, active from mm_vehicle order by active desc, name");
    }

    private static long number(Map<String, Object> in, String name) {
        Object v = in.get(name);
        if (v == null) {
            throw new Http.Fail(400, "missing_" + name, name + " is required");
        }
        return Http.id(String.valueOf(v).replaceAll("\\.0$", ""));
    }

    private static String yn(Object v) {
        if (v == null) {
            return null;
        }
        return Boolean.TRUE.equals(v) || "Y".equals(v) ? "Y" : "N";
    }
}
