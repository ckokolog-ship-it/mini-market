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
 * The fuels (db/MM_FUEL.sql, the page #/fuel, FUEL; the pumps on the till, POS): the prices per litre, the
 * tanks with their litres by the book, the pumps and what flows from them (simulated), the deliveries into the
 * tanks, their measurements and the reconciliation, the sales of the pumps.
 *
 * <pre>
 *   GET  /api/fuel                          {fuels, tanks, pumps}: all of it, as the page shows it
 *   GET  /api/fuel/pumps                    {pumps, tanks}: now (the till and #/pumps ask every second or so; FUEL, POS or PUMPS)
 *   GET  /api/fuel/moves?days=30            {deliveries, dips, prices}: of the last days
 *   GET  /api/fuel/reconcile?days=60&amp;tank=  {rows}: each measurement against the one before it
 *   GET  /api/fuel/report?from=&amp;to=         {fuels, nozzles, offs}: the fills of the days (today: none given)
 *   POST /api/fuel/prices                   {item_id, price}: the price per litre from now        (FUEL.PRICE)
 *   POST /api/fuel/fuels                    {item (its code), price, color, sort_no}: an item in litres a fuel (FUEL.SETUP)
 *   POST /api/fuel/tanks                    {id, code, name, item_id, capacity, min_level, active}  (FUEL.SETUP)
 *   POST /api/fuel/pumps                    {id, pump_no, name, active}                            (FUEL.SETUP)
 *   POST /api/fuel/pumps/{id}/nozzles       {nozzle_no, tank_id}: its tank (null: out)              (FUEL.SETUP)
 *   POST /api/fuel/deliveries               {tank_id, litres, doc_id, note}                        (FUEL.STOCK)
 *   POST /api/fuel/dips                     {tank_id, litres, water_mm, note}                      (FUEL.STOCK)
 *   POST /api/fuel/pumps/{id}/start         {nozzle_no, amount | litres, rate, target}: a car (simulated)  (POS)
 *   POST /api/fuel/pumps/{id}/stop          the nozzle hung up now                                  (POS)
 *   POST /api/fuel/fills/{id}/off           {note}: the car left without paying                     (POS)
 *   POST /api/pos/{register}/fuel           {fill_id}: a fill into the receipt (Pos)
 * </pre>
 * A pump: {id, pump_no, name, active, state idle|flowing|due, nozzles: [{id, nozzle_no, tank_id, tank, item_id,
 * code, fuel, color, price, totalizer}], flowing: {id, nozzle_no, fuel, color, price, litres, amount,
 * preset_amount, preset_litres, started_at} or null, due: [{id, nozzle_no, fuel, color, price, litres, amount,
 * state D (to be paid) | R (in a receipt), ended_at, register_id}]}.
 */
final class Fuel {
    private Fuel() {
    }

    static Object get(Connection c, String[] p, Map<String, String> q) throws SQLException {
        Db.exec(c, "begin mm_fuels.tick; end;");
        if (p.length == 1) {
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("fuels", fuels(c));
            out.put("tanks", tanks(c));
            out.put("pumps", pumps(c));
            return out;
        }
        if (p.length == 2) {
            switch (p[1]) {
                case "pumps" -> {                   // (and the tanks: their litres fall as the pumps flow)
                    return Map.of("pumps", pumps(c), "tanks", tanks(c));
                }
                case "moves" -> {
                    int days = Http.number(q, "days", 30, 1, 3660);
                    Map<String, Object> out = new LinkedHashMap<>();
                    out.put("days", days);
                    out.put("deliveries", Db.rows(c, """
                            select v.id, v.at, t.code tank, t.name tank_name, i.name fuel, v.litres, v.doc_id,
                                   d.doc_type, d.doc_no, s.name supplier, v.note, v.by_user
                            from mm_fuel_delivery v join mm_fuel_tank t on t.id = v.tank_id join mm_item i on i.id = t.item_id
                            left join mm_doc d on d.id = v.doc_id left join mm_supplier s on s.id = d.supplier_id
                            where v.at >= trunc(sysdate) - ? order by v.at desc, v.id desc""", days));
                    out.put("dips", Db.rows(c, """
                            select p.id, p.at, t.code tank, t.name tank_name, i.name fuel, p.litres, p.water_mm, p.note, p.by_user
                            from mm_fuel_dip p join mm_fuel_tank t on t.id = p.tank_id join mm_item i on i.id = t.item_id
                            where p.at >= trunc(sysdate) - ? order by p.at desc, p.id desc""", days));
                    out.put("prices", Db.rows(c, """
                            select h.from_at, i.code, i.name fuel, h.price, h.by_user
                            from mm_fuel_price h join mm_item i on i.id = h.item_id
                            where h.from_at >= trunc(sysdate) - ? order by h.from_at desc, h.id desc""", days));
                    return out;
                }
                case "reconcile" -> {
                    int days = Http.number(q, "days", 60, 1, 3660);
                    String tank = q.get("tank") == null || q.get("tank").isBlank() ? null : q.get("tank").trim();
                    List<Map<String, Object>> rows = Db.rows(c, """
                            select r.dip_id, r.code tank, r.name tank_name, i.name fuel, r.prev_at, r.at, r.opening,
                                   r.delivered, r.sold, r.opening + r.delivered - r.sold expected, r.measured,
                                   r.measured - (r.opening + r.delivered - r.sold) diff,
                                   case when r.sold > 0 then round((r.measured - (r.opening + r.delivered - r.sold)) * 100 / r.sold, 2) end pct,
                                   r.water_mm
                            from mm_fuel_reconcile r join mm_item i on i.id = r.item_id
                            where r.at >= trunc(sysdate) - ? and (? is null or r.code = upper(?))
                            order by r.at desc, r.code""", days, tank, tank);
                    return Map.of("days", days, "rows", rows);
                }
                case "report" -> {
                    return report(c, Http.date(q, "from", LocalDate.now()), Http.date(q, "to", null));
                }
                default -> {
                }
            }
        }
        throw new Http.Fail(404, "not_found", "no such endpoint");
    }

    static Object post(Connection c, String[] p, Map<String, Object> in) throws SQLException {
        String what = p.length > 1 ? p[1] : "";
        if (p.length == 2) {
            switch (what) {
                case "prices" -> {
                    Docs.call(c, "begin mm_fuels.set_price(?, ?); end;", need(in, "item_id"), Http.decimal(in, "price", null));
                    return Map.of("fuels", fuels(c));
                }
                case "fuels" -> {
                    String code = Http.text(in, "item", true);
                    Object id = Db.rows(c, "select max(id) id from mm_item where code = upper(?) or barcode = ?", code, code).get(0).get("id");
                    if (id == null) {
                        throw new Http.Fail(400, "bad_item", "Δεν υπάρχει είδος " + code);
                    }
                    Docs.call(c, "begin mm_fuels.set_fuel(?, ?, ?, ?); end;", id, Http.decimal(in, "price", null),
                            Http.text(in, "color", false), Http.decimal(in, "sort_no", null));
                    return Map.of("fuels", fuels(c));
                }
                case "tanks" -> {
                    long id = Docs.fn(c, "begin ? := mm_fuels.save_tank(?, ?, ?, ?, ?, ?, ?); end;", Http.decimal(in, "id", null),
                            Http.text(in, "code", false), Http.text(in, "name", false), need(in, "item_id"),
                            Http.decimal(in, "capacity", null), Http.decimal(in, "min_level", BigDecimal.ZERO),
                            yn(in, "active"));
                    return Map.of("id", id, "tanks", tanks(c));
                }
                case "pumps" -> {
                    long id = Docs.fn(c, "begin ? := mm_fuels.save_pump(?, ?, ?, ?); end;", Http.decimal(in, "id", null),
                            Http.decimal(in, "pump_no", null), Http.text(in, "name", false), yn(in, "active"));
                    return Map.of("id", id, "pumps", pumps(c));
                }
                case "deliveries" -> {
                    long id = Docs.fn(c, "begin ? := mm_fuels.deliver(?, ?, ?, ?); end;", need(in, "tank_id"),
                            Http.decimal(in, "litres", null), Http.decimal(in, "doc_id", null), Http.text(in, "note", false));
                    return Map.of("id", id, "tanks", tanks(c));
                }
                case "dips" -> {
                    long id = Docs.fn(c, "begin ? := mm_fuels.dip(?, ?, ?, ?); end;", need(in, "tank_id"),
                            Http.decimal(in, "litres", null), Http.decimal(in, "water_mm", BigDecimal.ZERO), Http.text(in, "note", false));
                    return Map.of("id", id, "tanks", tanks(c));
                }
                default -> {
                }
            }
        }
        if (p.length == 4 && "pumps".equals(what)) {
            long pump = Http.id(p[2]);
            switch (p[3]) {
                case "nozzles" -> {
                    Docs.fn(c, "begin ? := mm_fuels.set_nozzle(?, ?, ?); end;", pump, Http.decimal(in, "nozzle_no", null),
                            Http.decimal(in, "tank_id", null));
                    return Map.of("pumps", pumps(c));
                }
                case "start" -> {
                    long id = Docs.fn(c, "begin ? := mm_fuels.start_fill(?, ?, ?, ?, ?, ?); end;", pump,
                            Http.decimal(in, "nozzle_no", null), Http.decimal(in, "amount", null), Http.decimal(in, "litres", null),
                            Http.decimal(in, "target", null), Http.decimal(in, "rate", new BigDecimal("0.6")));
                    return Map.of("fill_id", id, "pumps", pumps(c));
                }
                case "stop" -> {
                    Docs.call(c, "begin mm_fuels.stop_pump(?); end;", pump);
                    return Map.of("pumps", pumps(c));
                }
                default -> {
                }
            }
        }
        if (p.length == 4 && "fills".equals(what) && "off".equals(p[3])) {
            Docs.call(c, "begin mm_fuels.drive_off(?, ?); end;", Http.id(p[2]), Http.text(in, "note", false));
            return Map.of("pumps", pumps(c));
        }
        throw new Http.Fail(404, "not_found", "no such endpoint");
    }

    private static BigDecimal need(Map<String, Object> in, String name) {
        BigDecimal v = Http.decimal(in, name, null);
        if (v == null) {
            throw new Http.Fail(400, "bad_" + name, name + ": a number");
        }
        return v;
    }

    private static String yn(Map<String, Object> in, String name) {
        Object v = in.get(name);
        if (v == null) {
            return "Y";
        }
        return Boolean.FALSE.equals(v) || "N".equals(v) ? "N" : "Y";
    }

    static List<Map<String, Object>> fuels(Connection c) throws SQLException {
        return Db.rows(c, """
                select f.item_id, i.code, i.name, f.price, f.color, f.sort_no, i.stock, i.active,
                       (select max(h.from_at) from mm_fuel_price h where h.item_id = f.item_id) price_from
                from mm_fuel f join mm_item i on i.id = f.item_id order by f.sort_no, i.name""");
    }

    static List<Map<String, Object>> tanks(Connection c) throws SQLException {
        return Db.rows(c, """
                select t.id, t.code, t.name, t.item_id, i.code fuel_code, i.name fuel, f.color, t.capacity, t.min_level,
                       t.active, round(b.book) book, round(b.book * 100 / t.capacity, 1) pct,
                       case when b.book < t.min_level then 'Y' else 'N' end low,
                       d.at dip_at, d.litres dip_litres, d.water_mm,
                       (select listagg(p.pump_no || '/' || z.nozzle_no, ' ') within group (order by p.pump_no, z.nozzle_no)
                        from mm_fuel_nozzle z join mm_fuel_pump p on p.id = z.pump_id where z.tank_id = t.id) nozzles
                from mm_fuel_tank t join mm_fuel f on f.item_id = t.item_id join mm_item i on i.id = t.item_id
                cross apply (select mm_fuels.book(t.id) book from dual) b
                outer apply (select at, litres, water_mm from mm_fuel_dip x where x.tank_id = t.id
                             order by at desc, id desc fetch first 1 row only) d
                order by t.code""");
    }

    static List<Map<String, Object>> pumps(Connection c) throws SQLException {
        List<Map<String, Object>> pumps = Db.rows(c, "select id, pump_no, name, active from mm_fuel_pump order by pump_no");
        List<Map<String, Object>> noz = Db.rows(c, """
                select z.pump_id, z.id, z.nozzle_no, z.tank_id, t.code tank, t.item_id, i.code, i.name fuel, f.color, f.price,
                       z.totalizer
                from mm_fuel_nozzle z join mm_fuel_tank t on t.id = z.tank_id join mm_fuel f on f.item_id = t.item_id
                join mm_item i on i.id = t.item_id order by z.pump_id, z.nozzle_no""");
        List<Map<String, Object>> fills = Db.rows(c, """
                select s.pump_id, s.id, z.nozzle_no, i.name fuel, f.color, s.price, s.state,
                       case when s.state = 'F' then mm_fuels.litres_now(s.id) else s.litres end litres,
                       case when s.state = 'F' then round(mm_fuels.litres_now(s.id) * s.price, 2) else s.amount end amount,
                       s.preset_amount, s.preset_litres, s.started_at, s.ended_at, s.register_id
                from mm_fuel_fill_state s join mm_fuel_nozzle z on z.id = s.nozzle_id join mm_fuel f on f.item_id = s.item_id
                join mm_item i on i.id = s.item_id
                where s.state in ('F', 'D', 'R') order by s.pump_id, s.id""");
        for (Map<String, Object> pm : pumps) {
            Object id = pm.get("id");
            List<Map<String, Object>> mine = new ArrayList<>();
            for (Map<String, Object> z : noz) {
                if (id.equals(z.get("pump_id"))) {
                    z.remove("pump_id");
                    mine.add(z);
                }
            }
            Map<String, Object> flowing = null;
            List<Map<String, Object>> due = new ArrayList<>();
            for (Map<String, Object> f : fills) {
                if (!id.equals(f.get("pump_id"))) {
                    continue;
                }
                if ("F".equals(f.get("state"))) {
                    Map<String, Object> x = new LinkedHashMap<>(f);
                    x.remove("pump_id");
                    x.remove("state");
                    x.remove("ended_at");
                    x.remove("register_id");
                    flowing = x;
                } else {
                    Map<String, Object> x = new LinkedHashMap<>(f);
                    x.remove("pump_id");
                    x.remove("preset_amount");
                    x.remove("preset_litres");
                    x.remove("started_at");
                    due.add(x);
                }
            }
            pm.put("state", flowing != null ? "flowing" : due.isEmpty() ? "idle" : "due");
            pm.put("nozzles", mine);
            pm.put("flowing", flowing);
            pm.put("due", due);
        }
        return pumps;
    }

    private static Object report(Connection c, LocalDate from, LocalDate to) throws SQLException {
        LocalDate t = to == null ? from : to;
        if (t.isBefore(from) || t.isAfter(from.plusDays(366))) {
            throw new Http.Fail(400, "bad_dates", "from .. to: up to a year");
        }
        java.sql.Date a = java.sql.Date.valueOf(from);
        java.sql.Date b = java.sql.Date.valueOf(t.plusDays(1));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("from", from.toString());
        out.put("to", t.toString());
        out.put("fuels", Db.rows(c, """
                select i.code, i.name fuel, f.color, count(s.id) fills, nvl(sum(s.litres), 0) litres, nvl(sum(s.amount), 0) amount,
                       nvl(sum(case when s.state = 'P' then s.amount end), 0) paid,
                       nvl(sum(case when s.state in ('D', 'R') then s.amount end), 0) due,
                       nvl(sum(case when s.state = 'O' then s.litres end), 0) off_litres,
                       nvl(sum(case when s.state = 'O' then s.amount end), 0) off_amount
                from mm_fuel f join mm_item i on i.id = f.item_id
                left join mm_fuel_fill_state s on s.item_id = f.item_id and s.state <> 'F'
                     and s.ended_at >= cast(? as timestamp) and s.ended_at < cast(? as timestamp)
                group by i.code, i.name, f.color, f.sort_no order by f.sort_no, i.name""", a, b));
        out.put("nozzles", Db.rows(c, """
                select p.pump_no, z.nozzle_no, i.name fuel, count(s.id) fills, nvl(sum(s.litres), 0) litres,
                       nvl(sum(s.amount), 0) amount, z.totalizer
                from mm_fuel_nozzle z join mm_fuel_pump p on p.id = z.pump_id join mm_fuel_tank t on t.id = z.tank_id
                join mm_item i on i.id = t.item_id
                left join mm_fuel_fill s on s.nozzle_id = z.id and s.status <> 'F'
                     and s.ended_at >= cast(? as timestamp) and s.ended_at < cast(? as timestamp)
                group by p.pump_no, z.nozzle_no, i.name, z.totalizer order by p.pump_no, z.nozzle_no""", a, b));
        out.put("offs", Db.rows(c, """
                select s.id, s.ended_at, p.pump_no, i.name fuel, s.litres, s.amount, s.note
                from mm_fuel_fill s join mm_fuel_pump p on p.id = s.pump_id join mm_item i on i.id = s.item_id
                where s.status = 'O' and s.ended_at >= cast(? as timestamp) and s.ended_at < cast(? as timestamp)
                order by s.ended_at""", a, b));
        return out;
    }
}
