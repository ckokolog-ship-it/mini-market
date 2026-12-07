package mm.api;

import java.sql.Connection;
import java.sql.SQLException;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * The page of the owner (#/dash, DASH): today, now, at a glance; the page asks again every 30 seconds.
 *
 * <pre>
 *   GET /api/dash
 *     now       the time of the server
 *     today     the sales so far (all of them: receipts, invoices, less credit notes), the receipts, the
 *               average receipt; week: the same weekday a week before up to the same time, week_day: all of it
 *     hours     hour 0-23: the sales of today and of the same weekday a week before
 *     channels  today by: POS (the tills), SCO (the self-checkouts), OFFICE (invoices, delivery notes)
 *     kiosks    the self-checkouts now: how many, with a customer, waiting for the attendant, the longest wait
 *     orders    the orders of the customers: new today (of the pages), open, to confirm
 *     top       the 5 items of today with the most sales
 *     attention what waits: items under their minimum, expired or soon, myDATA waiting or failed, the backup,
 *               a Z left open from a day before, the services down (MM_MONITOR)
 * </pre>
 */
final class Dash {
    private Dash() {
    }

    static Object get(Connection c) throws SQLException {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("now", Db.rows(c, "select to_char(sysdate, 'YYYY-MM-DD\"T\"HH24:MI:SS') now from dual").get(0).get("now"));
        out.put("today", Db.rows(c, """
                select nvl(sum(case when s.day = trunc(sysdate) then s.total end), 0) total,
                       nvl(sum(case when s.day = trunc(sysdate) and s.doc_type = 'ALP' then s.docs end), 0) receipts,
                       round(sum(case when s.day = trunc(sysdate) and s.doc_type = 'ALP' then s.total end)
                             / nullif(sum(case when s.day = trunc(sysdate) and s.doc_type = 'ALP' then s.docs end), 0), 2) avg_receipt,
                       nvl(sum(case when s.day = trunc(sysdate) - 7 and d.created_at <= sysdate - 7 then s.total end), 0) week,
                       nvl(sum(case when s.day = trunc(sysdate) - 7 and d.created_at <= sysdate - 7 and s.doc_type = 'ALP'
                                    then s.docs end), 0) week_receipts,
                       nvl(sum(case when s.day = trunc(sysdate) - 7 then s.total end), 0) week_day
                from mm_sales_doc s join mm_doc d on d.id = s.doc_id
                where s.day in (trunc(sysdate), trunc(sysdate) - 7)""").get(0));
        out.put("hours", Db.rows(c, """
                select h.hour, nvl(sum(case when s.day = trunc(sysdate) then s.total end), 0) today,
                       nvl(sum(case when s.day = trunc(sysdate) - 7 then s.total end), 0) week
                from (select level - 1 hour from dual connect by level <= 24) h
                left join (select s.day, s.total, to_number(to_char(d.created_at, 'HH24')) hour
                           from mm_sales_doc s join mm_doc d on d.id = s.doc_id
                           where s.day in (trunc(sysdate), trunc(sysdate) - 7)) s on s.hour = h.hour
                group by h.hour order by h.hour"""));
        out.put("channels", Db.rows(c, """
                select case when s.doc_type <> 'ALP' then 'OFFICE' when r.kind = 'SCO' then 'SCO' else 'POS' end channel,
                       sum(s.docs) docs, sum(s.total) total
                from mm_sales_doc s left join mm_register r on r.id = s.register_id
                where s.day = trunc(sysdate)
                group by case when s.doc_type <> 'ALP' then 'OFFICE' when r.kind = 'SCO' then 'SCO' else 'POS' end
                order by 1"""));
        out.put("kiosks", Db.rows(c, """
                select count(*) kiosks, count(case when status = 'BUSY' then 1 end) busy,
                       count(case when status = 'OFF' then 1 end) off, count(alert) alerts,
                       max(round((sysdate - alert_at) * 86400)) longest
                from mm_sco_v""").get(0));
        out.put("orders", Db.rows(c, """
                select (select count(*) from mm_reservation where source = 'O' and created_at >= trunc(sysdate)) online_new,
                       (select count(*) from mm_reservation where status = 'O') open_now,
                       (select count(*) from mm_reservation where status = 'O' and source = 'O' and confirmed_at is null) to_confirm
                from dual""").get(0));
        out.put("top", Db.rows(c, """
                select i.code, i.name, i.unit, sum(-t.stock_sign * l.qty) qty, sum(-t.stock_sign * l.total) total
                from mm_doc_line l join mm_doc x on x.id = l.doc_id join mm_doc_type t on t.code = x.doc_type
                join mm_item i on i.id = l.item_id
                where x.status = 'P' and x.doc_date = trunc(sysdate) and t.side = 'S' and t.stock_sign <> 0
                group by i.code, i.name, i.unit having sum(-t.stock_sign * l.qty) > 0
                order by sum(-t.stock_sign * l.total) desc, i.code fetch first 5 rows only"""));
        Map<String, Object> att = new LinkedHashMap<>();
        att.put("min_stock", Db.rows(c, "select count(*) n from mm_min_stock").get(0).get("n"));
        att.putAll(Db.rows(c, """
                select count(case when days_left < 0 then 1 end) expired,
                       count(case when days_left between 0 and ? then 1 end) expiring
                from mm_expiry""", Expiry.days(c)).get(0));
        att.putAll(Db.rows(c, """
                select count(case when mydata_state = 'Q' then 1 end) mydata_waiting,
                       count(case when mydata_state = 'E' then 1 end) mydata_failed
                from mm_doc""").get(0));
        att.put("old_z", Db.rows(c, """
                select r.code, z.z_no, z.opened_at from mm_z z join mm_register r on r.id = z.register_id
                where z.status = 'O' and z.opened_at < trunc(sysdate) order by z.opened_at"""));
        att.put("backup", Db.rows(c, "select state, days, ok_at from mm_backup_state").get(0));
        att.put("down", Db.rows(c, "select name, since from mm_monitor where active = 'Y' and state = 'DOWN' order by sort_no, code"));
        out.put("attention", att);
        return out;
    }
}
