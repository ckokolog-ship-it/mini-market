package mm.api;

import java.math.BigDecimal;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The bank accounts (db/MM_BANK.sql, the pages #/bank, BANK): their balances, the ledger of one with its
 * carry-over (no closing or opening of a year: the balance before a day is the moves before it), the
 * moves by hand; and the change of the year (GET /api/reports/year-end, YEAR_END).
 *
 * <pre>
 *   GET  /api/bank                              the accounts, their balance today, the default one
 *   GET  /api/bank/{code}?from=&amp;to=             its ledger: open (from the carry-over), the moves with the
 *                                               balance after each, in, out, close (to the carry-over)
 *   POST /api/bank                              {code, name, bank, iban, active, sort_no}     (BANK.ACCOUNTS)
 *   POST /api/bank/{code}/open                  {amount, date}: its balance when kept here    (BANK.ACCOUNTS)
 *   POST /api/bank/{code}/attach                {from}: the payments by bank of no account     (BANK.ACCOUNTS)
 *   POST /api/bank/{code}/moves                 {kind FEE|INTEREST|OTHER, amount, date, note}  (BANK.MOVE)
 *   POST /api/bank/{code}/deposit|withdraw      {amount, register, date, note}: cash to or from (BANK.MOVE)
 *   POST /api/bank/{code}/transfer              {to, amount, date, note}                       (BANK.MOVE)
 *   POST /api/bank-moves/{id}/cancel                                                           (BANK.MOVE)
 * </pre>
 */
final class Bank {
    private Bank() {
    }

    static long account(Connection c, String code) throws SQLException {
        String k = java.net.URLDecoder.decode(code, java.nio.charset.StandardCharsets.UTF_8);
        List<Map<String, Object>> r = Db.rows(c, "select id from mm_bank_account where code = upper(?)", k);
        if (r.isEmpty()) {
            throw new Http.Fail(404, "not_found", "Δεν υπάρχει λογαριασμός " + k);
        }
        return ((BigDecimal) r.get(0).get("id")).longValue();
    }

    private static Object register(Connection c, Map<String, Object> in) throws SQLException {
        String code = Http.text(in, "register", false);
        if (code == null) {
            return null;
        }
        List<Map<String, Object>> r = Db.rows(c, "select id from mm_register where code = upper(?)", code);
        if (r.isEmpty()) {
            throw new Http.Fail(404, "not_found", "no such register: " + code);
        }
        return r.get(0).get("id");
    }

    static Object get(Connection c, String[] p, Map<String, String> q) throws SQLException {
        if (p.length == 1) {
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("rows", Db.rows(c, """
                    select code, name, bank, iban, active, sort_no, balance, last_move, moves_year
                    from mm_bank_balance order by active desc, sort_no, code"""));
            out.put("default", Db.rows(c, "select (select code from mm_bank_account where id = mm_bank.default_account) code from dual")
                    .get(0).get("code"));
            out.put("unattached", Db.rows(c, """
                    select count(*) n, nvl(sum(case kind when 'R' then amount else -amount end), 0) amount from mm_payment x
                    where method = 'BANK' and status = 'P'
                      and not exists (select 1 from mm_bank_move m where m.payment_id = x.id and m.status = 'P')""").get(0));
            return out;
        }
        if (p.length != 2) {
            throw new Http.Fail(404, "not_found", "no such call");
        }
        long id = account(c, p[1]);
        LocalDate f = Http.date(q, "from", LocalDate.now().withDayOfYear(1));
        LocalDate t = Http.date(q, "to", LocalDate.now());
        if (t.isBefore(f)) {
            throw new Http.Fail(400, "bad_period", "Το «έως» είναι πριν από το «από»");
        }
        Map<String, Object> out = new LinkedHashMap<>(Db.rows(c, """
                select code, name, bank, iban, active from mm_bank_account where id = ?""", id).get(0));
        out.put("from", f.toString());
        out.put("to", t.toString());
        BigDecimal open = (BigDecimal) Db.rows(c, """
                select nvl(sum(amount), 0) v from mm_bank_move where account_id = ? and status = 'P' and move_date < ?""", id, f)
                .get(0).get("v");
        out.put("open", open);
        List<Map<String, Object>> rows = Db.rows(c, """
                select m.id, m.move_date, m.kind, m.amount, m.note, m.status, m.payment_id, m.created_by,
                       case when m.payment_id is not null then case p.kind when 'R' then 'Είσπραξη: ' else 'Πληρωμή: ' end
                            || nvl(cu.name, s.name) end partner,
                       p.notes payment_notes, g.code register
                from mm_bank_move m
                left join mm_payment p on p.id = m.payment_id
                left join mm_customer cu on cu.id = p.customer_id
                left join mm_supplier s on s.id = p.supplier_id
                left join mm_cash_move x on x.id = m.cash_move_id
                left join mm_register g on g.id = x.register_id
                where m.account_id = ? and m.move_date between ? and ?
                order by m.move_date, m.id""", id, f, t);
        BigDecimal bal = open;
        BigDecimal in = BigDecimal.ZERO;
        BigDecimal outs = BigDecimal.ZERO;
        for (Map<String, Object> r : rows) {
            if ("P".equals(r.get("status"))) {
                BigDecimal a = (BigDecimal) r.get("amount");
                bal = bal.add(a);
                if (a.signum() > 0) {
                    in = in.add(a);
                } else {
                    outs = outs.add(a.negate());
                }
                r.put("balance", bal);
            }
        }
        out.put("rows", rows);
        out.put("in", in);
        out.put("out", outs);
        out.put("close", bal);
        return out;
    }

    static Object post(Connection c, String[] p, Map<String, Object> in) throws SQLException {
        int n = p.length;
        if ("bank-moves".equals(p[0])) {
            if (n == 3 && "cancel".equals(p[2])) {
                Docs.call(c, "begin mm_bank.cancel_move(?); end;", Http.id(p[1]));
                return Map.of("ok", true);
            }
            throw new Http.Fail(404, "not_found", "no such call");
        }
        if (n == 1) {
            Docs.fn(c, "begin ? := mm_bank.save_account(?, ?, ?, ?, ?, ?); end;", Http.text(in, "code", true),
                    Http.text(in, "name", true), Http.text(in, "bank", false), Http.text(in, "iban", false),
                    upper(Http.text(in, "active", false), "Y"), Http.decimal(in, "sort_no", new BigDecimal(100)));
            return get(c, new String[] {"bank"}, Map.of());
        }
        if (n != 3) {
            throw new Http.Fail(404, "not_found", "no such call");
        }
        long id = account(c, p[1]);
        BigDecimal amount = Http.decimal(in, "amount", null);
        LocalDate d = Docs.dateOf(in, "date");
        String note = Http.text(in, "note", false);
        switch (p[2]) {
            case "open" -> Docs.fn(c, "begin ? := mm_bank.opening(?, ?, ?); end;", id, amount, d);
            case "moves" -> Docs.fn(c, "begin ? := mm_bank.add_move(?, ?, ?, ?, ?); end;", id,
                    upper(Http.text(in, "kind", true), null), amount, d, note);
            case "deposit", "withdraw" -> Docs.fn(c, "begin ? := mm_bank." + p[2] + "(?, ?, ?, ?, ?); end;", id, amount,
                    register(c, in), d, note);
            case "transfer" -> Docs.fn(c, "begin ? := mm_bank.transfer(?, ?, ?, ?, ?); end;", id,
                    account(c, Http.text(in, "to", true)), amount, d, note);
            case "attach" -> {
                String from = Http.text(in, "from", false);
                long k = Docs.fn(c, "begin ? := mm_bank.attach_payments(?, ?); end;", id,
                        from == null ? LocalDate.of(1900, 1, 1) : Docs.dateOf(in, "from"));
                Map<String, Object> out = new LinkedHashMap<>();
                out.put("attached", k);
                return out;
            }
            default -> throw new Http.Fail(404, "not_found", "no such call");
        }
        return get(c, new String[] {"bank", p[1]}, Map.of());
    }

    /** the change of a year: each balance at 31/12 and at 1/1 of the next, side by side (they must be equal) */
    static Object yearEnd(Connection c, Map<String, String> q) throws SQLException {
        int y = Http.number(q, "year", LocalDate.now().getYear() - (LocalDate.now().getMonthValue() == 1 ? 1 : 0), 1900, 9999);
        LocalDate end = LocalDate.of(y, 12, 31);
        LocalDate next = end.plusDays(1);
        LocalDate start = LocalDate.of(y, 1, 1);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("year", y);
        // the bank: the balance at the end of 31/12 (the moves up to it), the carry-over of 1/1 (the moves before it)
        out.put("bank", Db.rows(c, """
                select a.code, a.name,
                       nvl(sum(case when m.move_date < ? then m.amount end), 0) open_year,
                       nvl(sum(case when m.move_date between ? and ? and m.amount > 0 then m.amount end), 0) in_year,
                       nvl(sum(case when m.move_date between ? and ? and m.amount < 0 then -m.amount end), 0) out_year,
                       mm_bank.balance(a.id, ?) close_year,
                       nvl(sum(case when m.move_date < ? then m.amount end), 0) open_next
                from mm_bank_account a left join mm_bank_move m on m.account_id = a.id and m.status = 'P'
                group by a.id, a.code, a.name, a.sort_no order by a.sort_no, a.code""",
                start, start, end, start, end, end, next));
        // the customers and the suppliers: from the totals of the months (as their ledgers)
        out.put("partners", Db.rows(c, """
                select kind, count(distinct case when month <= ? then partner_id end) partners,
                       nvl(sum(case when month < ? then (debit - credit) * case kind when 'S' then -1 else 1 end end), 0) open_year,
                       nvl(sum(case when month between ? and ? then debit end), 0) debit_year,
                       nvl(sum(case when month between ? and ? then credit end), 0) credit_year,
                       -- (a customer: what he owes, debit − credit; a supplier: what we owe him, credit − debit)
                       nvl(sum(case when month <= ? then (debit - credit) * case kind when 'S' then -1 else 1 end end), 0) close_year,
                       nvl(sum(case when month < ? then (debit - credit) * case kind when 'S' then -1 else 1 end end), 0) open_next
                from mm_partner_month group by kind order by kind""",
                end, start, start, end, start, end, end, next));
        return out;
    }

    private static String upper(String v, String fallback) {
        return v == null || v.isBlank() ? fallback : v.trim().toUpperCase(java.util.Locale.ROOT);
    }
}
