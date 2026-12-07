package mm.api;

import java.math.BigDecimal;
import java.sql.CallableStatement;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Types;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The self-checkouts (MM_SCO): the kiosk where the customer scans and pays alone (the page sco.html, its
 * user logged in once: POS, its register) and the screen of the attendant that watches them all (#/sco:
 * SCO_MONITOR). The rules are in MM_SCO; here the calls and what the screens show.
 *
 * <pre>
 *   GET  /api/sco                              the kiosks of the store of the user: each its state, its
 *                                              basket, its alert, its day; the totals of the day; the last
 *                                              events; whether the simulation runs (SCO_SIM)
 *   POST /api/sco/sim {on Y|N}                 the simulation on or off (SCO_MONITOR.SIM)
 *   POST /api/sco/{kiosk}/clear {note}         the alert cleared by the attendant (SCO_MONITOR.CLEAR)
 *   POST /api/sco/{kiosk}/void                 the basket out, by the attendant (SCO_MONITOR.CLEAR)
 *   POST /api/sco/{kiosk}/power {on Y|N}       the kiosk open or closed (SCO_MONITOR.POWER)
 *   POST /api/sco/{kiosk}/sim {sim Y|N}        the kiosk moved by the simulation or by people (SCO_MONITOR.SIM)
 *   POST /api/sco/{kiosk}/close-z              its Z closed (POS.CLOSE_Z)
 *
 *   GET  /api/sco/{kiosk}                      the kiosk: its state and its basket (POS)
 *   POST /api/sco/{kiosk}/scan {code, qty}     an item into the basket (qty: the pieces; of an item by the
 *                                              kilo the kilos of its scale, none: MM-314 «Ζυγίστε»)
 *                                              (the card of a customer, scanned: the customer of the receipt)
 *   POST /api/sco/{kiosk}/points {points}      its points as a discount (0: none)
 *   POST /api/sco/{kiosk}/weigh {grams}        what the bagging scale reads; off from the basket: the alert WEIGHT
 *   POST /api/sco/{kiosk}/remove {line_id}     a line out of the basket (the attendant checks it)
 *   POST /api/sco/{kiosk}/help                 the attendant called
 *   POST /api/sco/{kiosk}/pay {payment CARD|CASH}   paid: the receipt (its id, number, total) in "paid"
 *   POST /api/sco/{kiosk}/cancel               the basket out, by the customer
 *   GET  /api/sco/{kiosk}/receipt/{id}         a receipt of the kiosk to print (as the till)
 * </pre>
 */
final class Sco {
    private Sco() {
    }

    static Object get(Connection c, Api.User u, String[] p) throws SQLException {
        if (p.length == 1) {
            return monitor(c, u);
        }
        long reg = kiosk(c, u, p[1], false);
        if (p.length == 2) {
            return state(c, reg);
        }
        if (p.length == 4 && "receipt".equals(p[2])) {
            return Pos.receipt(c, u, reg, Http.id(p[3]));
        }
        throw new Http.Fail(404, "not_found", "no such endpoint");
    }

    static Object post(Connection c, Api.User u, String[] p, Map<String, Object> in) throws SQLException {
        if (p.length == 2 && "sim".equals(p[1])) {
            String on = yn(in, "on");
            Db.exec(c, """
                    merge into mm_setting s using (select 'SCO_SIM' name, ? value from dual) v on (s.name = v.name)
                    when matched then update set s.value = v.value
                    when not matched then insert (name, value) values (v.name, v.value)""", on);
            return monitor(c, u);
        }
        if (p.length != 3) {
            throw new Http.Fail(404, "not_found", "no such endpoint");
        }
        switch (p[2]) {
            // the attendant
            case "clear" -> {
                long reg = kiosk(c, u, p[1], true);
                Db.exec(c, "begin mm_sco.clear(?, ?); end;", reg, Http.text(in, "note", false));
                return monitor(c, u);
            }
            case "void" -> {
                long reg = kiosk(c, u, p[1], true);
                Db.exec(c, "begin mm_sco.cancel(?); end;", reg);
                return monitor(c, u);
            }
            case "power" -> {
                long reg = kiosk(c, u, p[1], true);
                Db.exec(c, "begin mm_sco.set_on(?, ?); end;", reg, yn(in, "on"));
                return monitor(c, u);
            }
            case "sim" -> {
                long reg = kiosk(c, u, p[1], true);
                Db.exec(c, "begin mm_sco.set_sim(?, ?); end;", reg, yn(in, "sim"));
                return monitor(c, u);
            }
            case "close-z" -> {
                long reg = kiosk(c, u, p[1], true);
                if (!Db.rows(c, "select 1 from mm_sco_state where register_id = ? and doc_id is not null", reg).isEmpty()) {
                    throw new Http.Fail(409, "receipt_open", "Το αυτόματο ταμείο έχει πελάτη: πρώτα πληρωμή ή ακύρωση");
                }
                try (CallableStatement cs = c.prepareCall("begin ? := mm_core.close_z(?); end;")) {
                    cs.registerOutParameter(1, Types.NUMERIC);
                    cs.setLong(2, reg);
                    cs.execute();
                }
                return monitor(c, u);
            }
            // the kiosk
            case "scan" -> {
                long reg = kiosk(c, u, p[1], false);
                notSim(c, reg);
                try (CallableStatement cs = c.prepareCall("begin ? := mm_sco.scan(?, ?, ?); end;")) {
                    cs.registerOutParameter(1, Types.NUMERIC);
                    cs.setLong(2, reg);
                    cs.setString(3, Http.text(in, "code", true));
                    cs.setBigDecimal(4, Http.decimal(in, "qty", null));
                    cs.execute();
                }
                return state(c, reg);
            }
            case "weigh" -> {
                long reg = kiosk(c, u, p[1], false);
                notSim(c, reg);
                BigDecimal g = Http.decimal(in, "grams", null);
                if (g == null) {
                    throw new Http.Fail(400, "bad_grams", "grams: what the scale reads");
                }
                Db.exec(c, "declare d number; begin d := mm_sco.weigh(?, ?); end;", reg, g);
                return state(c, reg);
            }
            case "points" -> {
                long reg = kiosk(c, u, p[1], false);
                notSim(c, reg);
                Db.exec(c, "begin mm_sco.use_points(?, ?); end;", reg, Http.decimal(in, "points", BigDecimal.ZERO));
                return state(c, reg);
            }
            case "remove" -> {
                long reg = kiosk(c, u, p[1], false);
                notSim(c, reg);
                BigDecimal line = Http.decimal(in, "line_id", null);
                if (line == null) {
                    throw new Http.Fail(400, "bad_line", "line_id: the line of the basket");
                }
                Db.exec(c, "begin mm_sco.remove_line(?, ?); end;", reg, line);
                return state(c, reg);
            }
            case "help" -> {
                long reg = kiosk(c, u, p[1], false);
                Db.exec(c, "begin mm_sco.help(?); end;", reg);
                return state(c, reg);
            }
            case "cancel" -> {
                long reg = kiosk(c, u, p[1], false);
                notSim(c, reg);
                Db.exec(c, "begin mm_sco.cancel(?); end;", reg);
                return state(c, reg);
            }
            case "pay" -> {
                long reg = kiosk(c, u, p[1], false);
                notSim(c, reg);
                String how = String.valueOf(Http.text(in, "payment", true)).toUpperCase(java.util.Locale.ROOT);
                long doc;
                try (CallableStatement cs = c.prepareCall("begin ? := mm_sco.pay(?, ?); end;")) {
                    cs.registerOutParameter(1, Types.NUMERIC);
                    cs.setLong(2, reg);
                    cs.setString(3, how);
                    cs.execute();
                    doc = cs.getLong(1);
                }
                Map<String, Object> out = new LinkedHashMap<>(state(c, reg));
                out.put("paid", Db.rows(c, """
                        select d.id, d.doc_no, d.payment, d.total, d.points_used,
                               (select nvl(sum(m.points), 0) from mm_points m where m.doc_id = d.id
                                  and m.note = 'Αγορά') points_earned,
                               cu.points points_now
                        from mm_doc d left join mm_customer cu on cu.id = d.customer_id where d.id = ?""", doc).get(0));
                return out;
            }
            default -> throw new Http.Fail(404, "not_found", "no such endpoint");
        }
    }

    private static String yn(Map<String, Object> in, String name) {
        String v = String.valueOf(Http.text(in, name, true)).toUpperCase(java.util.Locale.ROOT);
        if (!"Y".equals(v) && !"N".equals(v)) {
            throw new Http.Fail(400, "bad_value", name + ": Y or N");
        }
        return v;
    }

    /** a kiosk moved by the simulation: not by a person too */
    private static void notSim(Connection c, long reg) throws SQLException {
        if (!Db.rows(c, "select 1 from mm_sco_state where register_id = ? and sim = 'Y'", reg).isEmpty()) {
            throw new Http.Fail(409, "simulated", "Το αυτόματο ταμείο είναι σε προσομοίωση");
        }
    }

    /**
     * a self-checkout by its code: the kiosk, if the user may work on it (mm_auth.may_use, as the till);
     * the attendant: a kiosk of the store of the user
     */
    private static long kiosk(Connection c, Api.User u, String code, boolean attendant) throws SQLException {
        List<Map<String, Object>> r = Db.rows(c, """
                select id, mm_auth.may_use(?, id) may, kind from mm_register where code = upper(?) and active = 'Y'""",
                u.id(), java.net.URLDecoder.decode(code, java.nio.charset.StandardCharsets.UTF_8));
        if (r.isEmpty() || !"SCO".equals(r.get(0).get("kind"))) {
            throw new Http.Fail(404, "not_found", "no such self-checkout: " + code);
        }
        long id = ((BigDecimal) r.get(0).get("id")).longValue();
        boolean may = attendant ? !Db.rows(c, STORE + " and r.id = ?", u.id(), u.id(), id).isEmpty() : "Y".equals(r.get(0).get("may"));
        if (!may) {
            throw new Http.Fail(403, "not_your_register", "Το ταμείο " + code.toUpperCase(java.util.Locale.ROOT)
                    + " δεν είναι του καταστήματός σου");
        }
        return id;
    }

    // the kiosks of the store of the user (none: all of them)
    private static final String STORE = """
            select r.id from mm_register r
            where r.kind = 'SCO' and r.active = 'Y'
              and ((select warehouse_id from mm_user where id = ?) is null
                   or nvl(r.warehouse_id, mm_core.main_warehouse) = (select warehouse_id from mm_user where id = ?))""";

    /** the kiosk as its screen shows it: its state, its alert, its basket */
    private static Map<String, Object> state(Connection c, long reg) throws SQLException {
        Map<String, Object> out = Db.rows(c, """
                select register_id id, code, name, status, customer, alert, alert_text, sim, z_id, doc_id,
                       basket_total total, expected_g, unknown_n, scale_g, customer_id, points_used
                from mm_sco_v where register_id = ?""", reg).get(0);
        Object doc = out.remove("doc_id");
        Object cust = out.remove("customer_id");
        // the customer of the card: on the screen of the kiosk (others see it) its first name only; its points
        Map<String, Object> m = null;
        if (cust != null) {
            m = new LinkedHashMap<>(Db.rows(c, """
                    select regexp_substr(name, '^[^ ]+') name, points from mm_customer where id = ?""", cust).get(0));
            Map<String, Object> pt = Pos.points(c);
            BigDecimal total = out.get("total") == null ? BigDecimal.ZERO : (BigDecimal) out.get("total");
            m.put("earn", total.multiply(new BigDecimal(String.valueOf(pt.get("per_euro"))))
                    .setScale(0, java.math.RoundingMode.DOWN));
            m.put("value", pt.get("value"));
            m.put("min", pt.get("min"));
        }
        out.put("member", m);
        out.put("lines", doc == null ? List.of() : Db.rows(c, """
                select l.id, i.code, i.name, i.unit, i.weight_g, l.qty, l.price, l.discount, l.total
                from mm_doc_line l join mm_item i on i.id = l.item_id
                where l.doc_id = ? order by l.line_no""", doc));
        return out;
    }

    /** the screen of the attendant */
    private static Map<String, Object> monitor(Connection c, Api.User u) throws SQLException {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("sim", Db.rows(c, "select nvl(max(value), 'N') v from mm_setting where name = 'SCO_SIM'").get(0).get("v"));
        List<Map<String, Object>> kiosks = Db.rows(c, """
                select v.register_id id, v.code, v.name, v.status, v.customer, v.started_at, v.alert, v.alert_text,
                       v.alert_at, round((sysdate - v.alert_at) * 86400) alert_secs, v.sim, v.z_no,
                       v.basket_lines, v.basket_qty, v.basket_total, v.today_receipts, v.today_total, v.doc_id,
                       v.expected_g, v.scale_g
                from mm_sco_v v where v.register_id in (""" + STORE + ") order by v.code", u.id(), u.id());
        for (Map<String, Object> k : kiosks) {
            Object doc = k.remove("doc_id");
            k.put("lines", doc == null ? List.of() : Db.rows(c, """
                    select i.name, l.qty, l.total from mm_doc_line l join mm_item i on i.id = l.item_id
                    where l.doc_id = ? order by l.line_no desc fetch first 4 rows only""", doc));
        }
        out.put("kiosks", kiosks);
        Map<String, Object> day = Db.rows(c, """
                select count(*) receipts, nvl(sum(d.total), 0) total, round(avg(d.total), 2) avg_basket,
                       nvl(sum(case when d.payment = 'CARD' then d.total end), 0) card,
                       nvl(sum(case when d.payment = 'CASH' then d.total end), 0) cash
                from mm_doc d
                where d.doc_type = 'ALP' and d.status = 'P' and d.doc_date = trunc(sysdate)
                  and d.register_id in (""" + STORE + ")", u.id(), u.id()).get(0);
        day.put("alerts", Db.rows(c, """
                select count(*) n from mm_sco_event e where e.kind = 'ALERT' and e.at >= trunc(sysdate)
                  and e.register_id in (""" + STORE + ")", u.id(), u.id()).get(0).get("n"));
        out.put("day", day);
        out.put("events", Db.rows(c, """
                select e.id, e.at, r.code, e.kind, e.doc_id, e.detail, e.by_user from mm_sco_event e
                join mm_register r on r.id = e.register_id
                where e.register_id in (""" + STORE + """
                ) order by e.id desc fetch first 30 rows only""", u.id(), u.id()));
        return out;
    }
}
