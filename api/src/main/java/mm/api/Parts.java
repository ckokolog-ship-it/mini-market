package mm.api;

import java.sql.Connection;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The parts of cars and their codes (db/MM_PARTS.sql, the page #/parts, PARTS): a group is one part, the
 * code of the maker of the car (OE) and those of the others that fit instead (AM), some of them items of the
 * shop with their stock and price.
 *
 * <pre>
 *   GET  /api/parts?q=                     the groups of a code (any brand, with or without spaces and dashes;
 *                                          the code or the barcode of an item of them; replaced codes too);
 *                                          none: the codes and the names that begin so (like); no q: the last ones
 *   GET  /api/parts/{id}                   one group
 *   POST /api/parts                        {name, note}: a new group                                (PARTS.EDIT)
 *   POST /api/parts/{id}                   {name, note}
 *   POST /api/parts/{id}/delete
 *   POST /api/parts/{id}/merge             {from}: the codes of that group into this one
 *   POST /api/parts/{id}/codes             {brand, code, kind OE|AM, item (its code or barcode), note}
 *   POST /api/parts/codes/{cid}/delete
 *   POST /api/parts/codes/{cid}/item       {item}: the item of the shop that is this code (null: none)
 *   POST /api/parts/codes/{cid}/replace    {by}: the id of the code that replaced it (null: not replaced)
 *   POST /api/parts/import                 {csv, apply}: the codes from a CSV (PartsCsv); apply false: only what it would do
 *   GET  /api/parts?car={id}               the groups that fit a car
 *   POST /api/parts/{id}/fit               {car, note}: the part fits it; /unfit {car}: not
 *   GET  /api/cars?make=&amp;model=&amp;year=     the makes, the models of a make, the cars (of a make, a model, a year)
 *   POST /api/cars                         {id, make, model, engine, engine_code, fuel, power_kw, year_from, year_to, note}
 *   POST /api/cars/{id}/delete
 * </pre>
 * Each group: {id, name, note, codes: [{id, brand, code, kind, note, matched, replaced_by, replaced_by_code,
 * item_code, item_name, price, stock, available, active, warehouses: [{warehouse, warehouse_name, stock}]}],
 * in_stock (how many of its items are there), cars: [{id, make, model, engine, engine_code, fuel, power_kw, year_from,
 * year_to, note}]}.
 */
final class Parts {
    private Parts() {
    }

    static Object get(Connection c, String[] p, Map<String, String> q) throws SQLException {
        if (p.length == 2) {
            return group(c, Http.id(p[1]), null);
        }
        String text = q.get("q") == null ? "" : q.get("q").trim();
        Map<String, Object> out = new LinkedHashMap<>();
        if (q.get("car") != null && !q.get("car").isBlank()) {
            long car = Http.id(q.get("car"));
            List<Map<String, Object>> cs = Db.rows(c, CAR + "where id = ?", car);
            if (cs.isEmpty()) {
                throw new Http.Fail(404, "not_found", "Δεν υπάρχει το όχημα " + car);
            }
            out.put("car", cs.get(0));
            List<Object> groups = new ArrayList<>();
            for (Map<String, Object> r : Db.rows(c, """
                    select g.id from mm_part_fit f join mm_part_group g on g.id = f.group_id
                    where f.car_id = ? order by g.name""", car)) {
                groups.add(group(c, ((Number) r.get("id")).longValue(), null));
            }
            out.put("found", "car");
            out.put("groups", groups);
            return out;
        }
        out.put("q", text);
        List<Object> ids = new ArrayList<>();
        String how;
        if (text.isEmpty()) {
            how = "last";
            for (Map<String, Object> r : Db.rows(c, "select id from mm_part_group order by id desc fetch first 20 rows only")) {
                ids.add(r.get("id"));
            }
        } else {
            how = "exact";
            for (Map<String, Object> r : Db.rows(c, "select column_value id from table(mm_parts.find(?))", text)) {
                ids.add(r.get("id"));
            }
            if (ids.isEmpty()) {
                how = "like";
                for (Map<String, Object> r : Db.rows(c, """
                        select id from mm_part_group g
                        where exists (select 1 from mm_part_code pc where pc.group_id = g.id and pc.norm like mm_parts.norm(?) || '%')
                           or upper(g.name) like '%' || upper(?) || '%'
                        order by name fetch first 20 rows only""", text, text)) {
                    ids.add(r.get("id"));
                }
            }
        }
        List<Object> groups = new ArrayList<>();
        for (Object id : ids) {
            groups.add(group(c, ((Number) id).longValue(), text.isEmpty() ? null : text));
        }
        out.put("found", how);
        out.put("groups", groups);
        return out;
    }

    static Map<String, Object> group(Connection c, long id, String q) throws SQLException {
        List<Map<String, Object>> g = Db.rows(c, "select id, name, note, created_at from mm_part_group where id = ?", id);
        if (g.isEmpty()) {
            throw new Http.Fail(404, "not_found", "Δεν υπάρχει η ομάδα " + id);
        }
        Map<String, Object> out = g.get(0);
        List<Map<String, Object>> codes = Db.rows(c, """
                select pc.id, pc.brand, pc.code, pc.kind, pc.note,
                       case when pc.norm = mm_parts.norm(?) or i.code = upper(trim(?)) or i.barcode = trim(?) then 'Y' else 'N' end matched,
                       pc.replaced_by, r.brand || ' ' || r.code replaced_by_code,
                       i.code item_code, i.name item_name, i.price, a.stock, a.available, i.active
                from mm_part_code pc
                left join mm_part_code r on r.id = pc.replaced_by
                left join mm_item i on i.id = pc.item_id
                left join mm_item_avail a on a.item_id = i.id
                where pc.group_id = ?
                order by case pc.kind when 'OE' then 0 else 1 end, pc.brand, pc.code""", q, q, q, id);
        List<Map<String, Object>> whs = Db.rows(c, """
                select pc.id code_id, w.warehouse, w.warehouse_name, w.stock
                from mm_part_code pc join mm_warehouse_stock w on w.item_id = pc.item_id
                where pc.group_id = ? and w.stock <> 0
                order by w.warehouse""", id);
        int inStock = 0;
        for (Map<String, Object> code : codes) {
            List<Map<String, Object>> mine = new ArrayList<>();
            for (Map<String, Object> w : whs) {
                if (w.get("code_id").equals(code.get("id"))) {
                    Map<String, Object> x = new LinkedHashMap<>(w);
                    x.remove("code_id");
                    mine.add(x);
                }
            }
            code.put("warehouses", mine);
            if (code.get("available") instanceof Number n && n.doubleValue() > 0) {
                inStock++;
            }
        }
        out.put("codes", codes);
        out.put("in_stock", inStock);
        out.put("cars", Db.rows(c, """
                select c.id, c.make, c.model, c.engine, c.engine_code, c.fuel, c.power_kw, c.year_from, c.year_to, f.note
                from mm_part_fit f join mm_car c on c.id = f.car_id
                where f.group_id = ? order by c.make, c.model, c.year_from, c.engine""", id));
        return out;
    }

    private static final String CAR = "select id, make, model, engine, engine_code, fuel, power_kw, year_from, year_to, note from mm_car\n";

    /** GET /api/cars: the makes; with make: its models; the cars of a make, a model, a year */
    static Object cars(Connection c, Map<String, String> q) throws SQLException {
        String make = blank(q.get("make"));
        String model = blank(q.get("model"));
        Integer year = null;
        if (blank(q.get("year")) != null) {
            try {
                year = Integer.valueOf(q.get("year").trim());
            } catch (NumberFormatException e) {
                throw new Http.Fail(400, "bad_year", "year: a year");
            }
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("makes", Db.rows(c, "select make, count(*) cars from mm_car group by make order by make"));
        out.put("models", make == null ? List.of() : Db.rows(c, """
                select model, min(year_from) year_from, max(nvl(year_to, 9999)) year_to, count(*) cars
                from mm_car where make = upper(trim(?)) group by model order by model""", make));
        out.put("rows", make == null ? List.of() : Db.rows(c, CAR + """
                where make = upper(trim(?)) and (? is null or upper(model) = upper(trim(?)))
                  and (? is null or (year_from <= ? and nvl(year_to, 9999) >= ?))
                order by model, year_from, engine""", make, model, model, year, year, year));
        return out;
    }

    /** POST /api/cars: a car new or changed; /api/cars/{id}/delete */
    static Object carPost(Connection c, String[] p, Map<String, Object> in) throws SQLException {
        if (p.length == 3 && "delete".equals(p[2])) {
            Docs.call(c, "begin mm_parts.remove_car(?); end;", Http.id(p[1]));
            return Map.of("ok", true);
        }
        if (p.length != 1) {
            throw new Http.Fail(404, "not_found", "no such call");
        }
        Object id = in.get("id") instanceof Number n ? n.longValue() : null;
        long v = Docs.fn(c, "begin ? := mm_parts.save_car(?, ?, ?, ?, ?, ?, ?, ?, ?, ?); end;", id, Http.text(in, "make", false),
                Http.text(in, "model", false), Http.text(in, "engine", false), whole(in, "year_from"), whole(in, "year_to"),
                Http.text(in, "fuel", false), whole(in, "power_kw"), Http.text(in, "engine_code", false), Http.text(in, "note", false));
        return Db.rows(c, CAR + "where id = ?", v).get(0);
    }

    private static Long whole(Map<String, Object> in, String name) {
        Object v = in.get(name);
        if (v == null || (v instanceof String t && t.isBlank())) {
            return null;
        }
        try {
            double d = v instanceof Number n ? n.doubleValue() : Double.parseDouble(String.valueOf(v).trim());
            if (d == Math.floor(d)) {
                return (long) d;
            }
        } catch (NumberFormatException e) {
            // below
        }
        throw new Http.Fail(400, "bad_" + name, name + ": a whole number");
    }

    private static String blank(String s) {
        return s == null || s.isBlank() ? null : s.trim();
    }

    static Object post(Connection c, String[] p, Map<String, Object> in) throws SQLException {
        if (p.length == 1) {
            long id = Docs.fn(c, "begin ? := mm_parts.new_group(?, ?); end;", Http.text(in, "name", false), Http.text(in, "note", false));
            return group(c, id, null);
        }
        if ("import".equals(p[1]) && p.length == 2) {
            return PartsCsv.importCsv(c, Http.text(in, "csv", true), Boolean.TRUE.equals(in.get("apply")));
        }
        if ("codes".equals(p[1])) {
            if (p.length != 4) {
                throw new Http.Fail(404, "not_found", "no such call");
            }
            long cid = Http.id(p[2]);
            List<Map<String, Object>> g = Db.rows(c, "select group_id from mm_part_code where id = ?", cid);
            if (g.isEmpty()) {
                throw new Http.Fail(404, "not_found", "Δεν υπάρχει ο κωδικός " + cid);
            }
            long group = ((Number) g.get(0).get("group_id")).longValue();
            switch (p[3]) {
                case "delete" -> Docs.call(c, "begin mm_parts.remove_code(?); end;", cid);
                case "item" -> Docs.call(c, "begin mm_parts.set_item(?, ?); end;", cid, item(c, Http.text(in, "item", false)));
                case "replace" -> {
                    Object by = in.get("by");
                    if (by != null && !(by instanceof Number)) {
                        throw new Http.Fail(400, "bad_by", "by: the id of a code, or null");
                    }
                    Docs.call(c, "begin mm_parts.replace_code(?, ?); end;", cid, by == null ? null : ((Number) by).longValue());
                }
                default -> throw new Http.Fail(404, "not_found", "no such call");
            }
            return group(c, group, null);
        }
        long id = Http.id(p[1]);
        if (p.length == 2) {
            Docs.call(c, "begin mm_parts.save_group(?, ?, ?); end;", id, Http.text(in, "name", false), Http.text(in, "note", false));
            return group(c, id, null);
        }
        if (p.length != 3) {
            throw new Http.Fail(404, "not_found", "no such call");
        }
        switch (p[2]) {
            case "delete" -> {
                Docs.call(c, "begin mm_parts.remove_group(?); end;", id);
                return Map.of("ok", true);
            }
            case "merge" -> {
                if (!(in.get("from") instanceof Number from)) {
                    throw new Http.Fail(400, "bad_from", "from: the id of a group");
                }
                Docs.call(c, "begin mm_parts.merge_groups(?, ?); end;", id, from.longValue());
                return group(c, id, null);
            }
            case "fit", "unfit" -> {
                Long car = whole(in, "car");
                if (car == null) {
                    throw new Http.Fail(400, "bad_car", "car: the id of a car");
                }
                if ("fit".equals(p[2])) {
                    Docs.call(c, "begin mm_parts.fit(?, ?, ?); end;", id, car, Http.text(in, "note", false));
                } else {
                    Docs.call(c, "begin mm_parts.unfit(?, ?); end;", id, car);
                }
                return group(c, id, null);
            }
            case "codes" -> {
                Object kind = in.get("kind") == null ? "AM" : in.get("kind");
                Docs.fn(c, "begin ? := mm_parts.add_code(?, ?, ?, ?, ?, ?); end;", id, Http.text(in, "brand", false),
                        Http.text(in, "code", false), String.valueOf(kind), item(c, Http.text(in, "item", false)), Http.text(in, "note", false));
                return group(c, id, Http.text(in, "code", false));
            }
            default -> throw new Http.Fail(404, "not_found", "no such call");
        }
    }

    /** an item of the shop by its code or barcode (null: none given); 400 when there is no such item */
    private static Object item(Connection c, String code) throws SQLException {
        if (code == null) {
            return null;
        }
        Object v = Db.rows(c, "select id from mm_item where code = upper(trim(?)) or barcode = trim(?)", code, code)
                .stream().findFirst().map(r -> r.get("id")).orElse(null);
        if (v == null) {
            throw new Http.Fail(400, "bad_item", "Δεν υπάρχει το είδος " + code);
        }
        return v;
    }
}
