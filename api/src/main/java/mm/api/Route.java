package mm.api;

import java.io.IOException;
import java.math.BigDecimal;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.sql.CallableStatement;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Types;
import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The best routes of a day (the deliveries, step 3): the planned runs of the day (a vehicle each) and every order of
 * that day to deliver -- in a run or waiting -- to VROOM (on OSRM: the roads of Attica, k3s/routing.yaml); its answer
 * written back: which order in which run, their order, the arrival at each (ETA), the km and the minutes of each run.
 * What does not fit (the capacity of the vehicles, the hours of the orders) waits again.
 *
 * <pre>
 *   POST /api/deliveries/plan {date}             the routes of the day                         (DELIVERIES)
 *   POST /api/deliveries/routing {lat, lon, start, service}   the shop (where they start and end), the hour a
 *                                                run starts, the minutes at a stop     (DELIVERIES.VEHICLES)
 * </pre>
 * MM_VROOM_URL: the VROOM (in k3s: http://vroom.routing.svc.cluster.local:8400; Windows: http://192.168.178.211:8400);
 * "off" (the default): none, 503.
 */
final class Route {
    private static final String URL = Main.env("MM_VROOM_URL", "off");
    private static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();

    private Route() {
    }

    /** the settings of the routes: the depot (null if not set), the start, the minutes at a stop */
    static Map<String, Object> settings(Connection c) throws SQLException {
        Map<String, String> v = new HashMap<>();
        for (Map<String, Object> r : Db.rows(c, """
                select name, value from mm_setting
                where name in ('DEPOT_LAT', 'DEPOT_LON', 'DELIVERY_START', 'DELIVERY_SERVICE', 'TRACK_URL')""")) {
            v.put((String) r.get("name"), (String) r.get("value"));
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("lat", v.get("DEPOT_LAT") == null ? null : Double.valueOf(v.get("DEPOT_LAT")));
        out.put("lon", v.get("DEPOT_LON") == null ? null : Double.valueOf(v.get("DEPOT_LON")));
        out.put("start", v.getOrDefault("DELIVERY_START", "09:00"));
        out.put("service", Integer.valueOf(v.getOrDefault("DELIVERY_SERVICE", "3")));
        out.put("on", !"off".equalsIgnoreCase(URL));
        out.put("track_url", v.get("TRACK_URL"));
        return out;
    }

    static Object setRouting(Connection c, Map<String, Object> in) throws SQLException {
        try (CallableStatement cs = c.prepareCall("begin mm_delivery.set_routing(?, ?, ?, ?); end;")) {
            cs.setBigDecimal(1, Http.decimal(in, "lat", null));
            cs.setBigDecimal(2, Http.decimal(in, "lon", null));
            cs.setString(3, Http.text(in, "start", false));
            cs.setBigDecimal(4, Http.decimal(in, "service", null));
            cs.execute();
        }
        return settings(c);
    }

    /** POST /api/deliveries/track-url {url}: the address of the page of the customers on the internet (null: none) */
    static Object setTrackUrl(Connection c, Map<String, Object> in) throws SQLException {
        Db.exec(c, "begin mm_delivery.set_track_url(?); end;", Http.text(in, "url", false));
        return settings(c);
    }

    static Object plan(Connection c, Map<String, Object> in) throws SQLException {
        if ("off".equalsIgnoreCase(URL)) {
            throw new Http.Fail(503, "routing_off", "Ο υπολογισμός διαδρομών δεν είναι ρυθμισμένος (MM_VROOM_URL)");
        }
        LocalDate day;
        try {
            String d = Http.text(in, "date", false);
            day = d == null ? LocalDate.now() : LocalDate.parse(d);
        } catch (java.time.format.DateTimeParseException e) {
            throw new Http.Fail(400, "bad_date", "date: YYYY-MM-DD");
        }
        Map<String, Object> set = settings(c);
        if (set.get("lat") == null) {
            throw new Http.Fail(400, "no_depot", "Πρώτα η αφετηρία: το σημείο του μαγαζιού (Διανομές, Ρυθμίσεις)");
        }
        List<Map<String, Object>> runs = Db.rows(c, """
                select u.id, v.capacity from mm_delivery_run u join mm_vehicle v on v.id = u.vehicle_id
                where u.run_date = ? and u.status = 'P' order by u.id""", day);
        if (runs.isEmpty()) {
            throw new Http.Fail(400, "no_runs", "Πρώτα ένα δρομολόγιο για την ημέρα (ένα για κάθε αυτοκίνητο που βγαίνει)");
        }
        // the orders: in a planned run of the day (status P), or waiting (as GET /api/deliveries: pending)
        List<Map<String, Object>> orders = Db.rows(c, """
                select r.id, r.lat, r.lon, r.window_from, r.window_to,
                       (select s.id from mm_delivery_stop s join mm_delivery_run u on u.id = s.run_id
                        where s.reservation_id = r.id and s.status = 'P' and u.status = 'P') stop_id
                from mm_reservation r
                where r.delivery = 'Y' and r.status <> 'C' and r.pickup_date = ? and r.lat is not null
                  and not exists (select 1 from mm_delivery_stop s join mm_delivery_run u on u.id = s.run_id
                                  where s.reservation_id = r.id
                                    and (s.status = 'D' or (s.status = 'P' and u.status = 'S')))
                order by r.id""", day);
        if (orders.isEmpty()) {
            throw new Http.Fail(400, "no_orders", "Καμία παραγγελία για παράδοση αυτή την ημέρα");
        }
        // the hours: seconds from the midnight of the day; today: from now at the earliest
        int start = LocalTime.parse((String) set.get("start")).toSecondOfDay();
        if (day.equals(LocalDate.now())) {
            start = Math.max(start, LocalTime.now().toSecondOfDay() + 300);
        }
        int end = 24 * 3600 - 1;
        if (start >= end) {
            throw new Http.Fail(400, "too_late", "Η ημέρα τελείωσε: τα δρομολόγια για αύριο");
        }
        List<Double> depot = List.of(((Number) set.get("lon")).doubleValue(), ((Number) set.get("lat")).doubleValue());
        List<Object> vehicles = new ArrayList<>();
        for (Map<String, Object> r : runs) {
            Map<String, Object> v = new LinkedHashMap<>();
            v.put("id", ((BigDecimal) r.get("id")).longValue());
            v.put("profile", "car");
            v.put("start", depot);
            v.put("end", depot);
            v.put("capacity", List.of(((BigDecimal) r.get("capacity")).intValue()));
            v.put("time_window", List.of(start, end));
            vehicles.add(v);
        }
        int service = ((Number) set.get("service")).intValue() * 60;
        List<Object> jobs = new ArrayList<>();
        for (Map<String, Object> o : orders) {
            Map<String, Object> j = new LinkedHashMap<>();
            j.put("id", ((BigDecimal) o.get("id")).longValue());
            j.put("location", List.of(((BigDecimal) o.get("lon")).doubleValue(), ((BigDecimal) o.get("lat")).doubleValue()));
            j.put("service", service);
            j.put("delivery", List.of(1));
            if (o.get("window_from") != null) {
                j.put("time_windows", List.of(List.of(LocalTime.parse((String) o.get("window_from")).toSecondOfDay(),
                        LocalTime.parse((String) o.get("window_to")).toSecondOfDay())));
            }
            jobs.add(j);
        }
        Map<String, Object> req = new LinkedHashMap<>();
        req.put("vehicles", vehicles);
        req.put("jobs", jobs);
        req.put("options", Map.of("g", true));            // (the route on the roads too: for the maps)
        Map<?, ?> res = ask(req);

        // the answer: for each run its orders in their order, with their arrival
        Map<Long, List<long[]>> plan = new LinkedHashMap<>();
        Map<Long, double[]> totals = new HashMap<>();
        Map<Long, String> geometry = new HashMap<>();
        if (res.get("routes") instanceof List<?> routes) {
            for (Object x : routes) {
                Map<?, ?> route = (Map<?, ?>) x;
                long run = ((Number) route.get("vehicle")).longValue();
                List<long[]> steps = new ArrayList<>();
                for (Object y : (List<?>) route.get("steps")) {
                    Map<?, ?> st = (Map<?, ?>) y;
                    if ("job".equals(st.get("type"))) {
                        steps.add(new long[] {((Number) st.get("id")).longValue(), ((Number) st.get("arrival")).longValue()});
                    }
                }
                plan.put(run, steps);
                totals.put(run, new double[] {num(route.get("distance")), num(route.get("duration"))});
                if (route.get("geometry") instanceof String g && !g.isEmpty()) {
                    geometry.put(run, g);
                }
            }
        }
        // written: first every stop that moves out of its run, then into the runs, in their order
        Map<Long, Long> runOfOrder = new HashMap<>();
        plan.forEach((run, steps) -> steps.forEach(s -> runOfOrder.put(s[0], run)));
        for (Map<String, Object> o : orders) {
            Object stop = o.get("stop_id");
            if (stop == null) {
                continue;
            }
            long id = ((BigDecimal) o.get("id")).longValue();
            long now = runOf(c, ((BigDecimal) stop).longValue());
            Long to = runOfOrder.get(id);
            if (to == null || to != now) {
                Db.exec(c, "begin mm_delivery.remove_stop(?); end;", ((BigDecimal) stop).longValue());
            }
        }
        List<Object> unassigned = new ArrayList<>();
        for (Map<String, Object> o : orders) {
            long id = ((BigDecimal) o.get("id")).longValue();
            if (!runOfOrder.containsKey(id)) {
                unassigned.add(id);
            }
        }
        for (Map.Entry<Long, List<long[]>> e : plan.entrySet()) {
            long run = e.getKey();
            List<String> stops = new ArrayList<>();
            for (long[] s : e.getValue()) {
                List<Map<String, Object>> has = Db.rows(c,
                        "select id from mm_delivery_stop where run_id = ? and reservation_id = ?", run, s[0]);
                long stop;
                if (has.isEmpty()) {
                    try (CallableStatement cs = c.prepareCall("begin ? := mm_delivery.add_stop(?, ?); end;")) {
                        cs.registerOutParameter(1, Types.NUMERIC);
                        cs.setLong(2, run);
                        cs.setLong(3, s[0]);
                        cs.execute();
                        stop = cs.getLong(1);
                    }
                } else {
                    stop = ((BigDecimal) has.get(0).get("id")).longValue();
                }
                stops.add(String.valueOf(stop));
                s[0] = stop;            // (now: the stop, for its ETA)
            }
            double[] t = totals.get(run);
            try (CallableStatement cs = c.prepareCall("begin mm_delivery.set_order(?, ?, ?, ?); end;")) {
                cs.setLong(1, run);
                cs.setString(2, String.join(",", stops));
                cs.setBigDecimal(3, BigDecimal.valueOf(t[0] / 1000.0));
                cs.setBigDecimal(4, BigDecimal.valueOf(t[1] / 60.0));
                cs.execute();
            }
            if (geometry.containsKey(run)) {
                java.sql.Clob g = c.createClob();
                g.setString(1, geometry.get(run));
                try (CallableStatement cs = c.prepareCall("begin mm_delivery.set_geometry(?, ?); end;")) {
                    cs.setLong(1, run);
                    cs.setClob(2, g);
                    cs.execute();
                }
            }
            for (long[] s : e.getValue()) {
                LocalDateTime at = day.atStartOfDay().plusSeconds(s[1]);
                try (CallableStatement cs = c.prepareCall("begin mm_delivery.set_eta(?, ?); end;")) {
                    cs.setLong(1, s[0]);
                    cs.setTimestamp(2, java.sql.Timestamp.valueOf(at));
                    cs.execute();
                }
            }
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("unassigned", unassigned);
        out.put("day", Deliveries.get(c, new String[] {"deliveries"}, Map.of("date", day.toString())));
        return out;
    }

    private static double num(Object o) {
        return o instanceof Number n ? n.doubleValue() : 0;
    }

    private static long runOf(Connection c, long stop) throws SQLException {
        return ((BigDecimal) Db.rows(c, "select run_id from mm_delivery_stop where id = ?", stop).get(0).get("run_id")).longValue();
    }

    private static Map<?, ?> ask(Map<String, Object> req) {
        HttpRequest r = HttpRequest.newBuilder(URI.create(URL)).timeout(Duration.ofSeconds(60))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(Http.GSON.toJson(req), StandardCharsets.UTF_8)).build();
        HttpResponse<String> res;
        try {
            res = HTTP.send(r, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        } catch (IOException e) {
            throw new Http.Fail(502, "routing_failed", "Ο υπολογισμός διαδρομών (VROOM) δεν απάντησε: " + URL);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new Http.Fail(502, "routing_failed", "interrupted");
        }
        Object o;
        try {
            o = Http.GSON.fromJson(res.body(), Object.class);
        } catch (com.google.gson.JsonParseException e) {
            o = null;
        }
        if (res.statusCode() != 200 || !(o instanceof Map<?, ?> m) || !Double.valueOf(0).equals(m.get("code"))) {
            String why = o instanceof Map<?, ?> m2 && m2.get("error") != null ? String.valueOf(m2.get("error")) : "HTTP " + res.statusCode();
            throw new Http.Fail(502, "routing_failed", "Ο υπολογισμός διαδρομών απέτυχε: " + why);
        }
        return m;
    }
}
