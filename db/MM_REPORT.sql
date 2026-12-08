-- MM_REPORT.sql -- what the reports of sales, VAT and minimum stock read (reports/mkreports.py), and
-- their Greek words (the XML of a report is ASCII). Run by INSTALL.sql.
--
--   MM_SALES_DAY      the sales of each day: receipts (their number and total), invoices (and TDA), credit notes
--   MM_VAT_DAY        each day and VAT rate: net and VAT of the sales and of the purchases (a credit
--                     note takes off)
--   MM_MIN_STOCK      the items under their minimum stock, with what is missing and the supplier of
--                     their last purchase
-- Only what is posted (a cancelled receipt is not a sale).

create or replace view mm_sales_day as
select d.doc_date day,
       count(case when d.doc_type = 'ALP' then 1 end) alp_docs,
       nvl(sum(case when d.doc_type = 'ALP' then d.total end), 0) alp_total,
       nvl(sum(case when d.doc_type in ('TPY', 'TDA') then d.total end), 0) tpy_total,
       nvl(sum(case when d.doc_type = 'PPY' then d.total end), 0) ppy_total,
       nvl(sum(t.vat_sign * d.total), 0) total
from mm_doc d
join mm_doc_type t on t.code = d.doc_type
where d.status = 'P' and t.side = 'S' and t.vat_sign <> 0
group by d.doc_date;

create or replace view mm_vat_day as
select d.doc_date day, l.vat_code, l.vat_rate,
       sum(case when t.side = 'S' then t.vat_sign * l.net else 0 end) s_net,
       sum(case when t.side = 'S' then t.vat_sign * l.vat else 0 end) s_vat,
       sum(case when t.side = 'P' then t.vat_sign * l.net else 0 end) p_net,
       sum(case when t.side = 'P' then t.vat_sign * l.vat else 0 end) p_vat
from mm_doc d
join mm_doc_type t on t.code = d.doc_type
join mm_doc_line l on l.doc_id = d.id
where d.status = 'P' and t.vat_sign <> 0      -- the notes: no VAT (their invoice has it)
group by d.doc_date, l.vat_code, l.vat_rate;

-- the goods with a date of expiry (MM_DOC_LINE.EXPIRES of the goods received): what is left of each
-- receipt, by FIFO: the stock of an item is of its newest receipts first (the oldest went first), so a
-- receipt has what the stock has after the receipts newer than it, up to its own quantity. Only the
-- lines with something left; DAYS_LEFT: negative, expired
-- (the layers of FIFO with an expiry and something left: in their warehouse, a transfer with its goods; the
-- document that brought each: the receipt, or the transfer; the supplier of the receipt the goods came with)
create or replace view mm_expiry as
select f.item_id, i.code, i.name, i.unit, c.name category, f.id fifo_id, f.doc_line_id line_id,
       f.warehouse_id, w.code warehouse, w.name warehouse_name, f.expires, f.expires - trunc(sysdate) days_left,
       f.lot, f.qty, f.left_, d.id doc_id, d.doc_type, d.doc_no, d.doc_date,
       (select max(s.name) keep (dense_rank last order by o.id) from mm_doc_line ol join mm_doc od on od.id = ol.doc_id
          join mm_supplier s on s.id = od.supplier_id join mm_fifo o on o.doc_line_id = ol.id
        where o.item_id = f.item_id and o.expires = f.expires and od.supplier_id is not null) supplier
from mm_fifo f
join mm_item i on i.id = f.item_id
join mm_category c on c.id = i.category_id
join mm_warehouse w on w.id = f.warehouse_id
left join mm_stock_move m on m.id = f.move_id
left join mm_doc d on d.id = m.doc_id
where f.expires is not null and f.left_ > 0;

-- the lots (παρτίδες): each layer of FIFO with a lot, what is left of it, in its warehouse, the document that
-- brought it (the receipt, or a transfer) and the supplier of the receipt; where they went: MM_LOT_OUT
create or replace view mm_lot as
select f.lot, f.item_id, i.code, i.name, i.unit, f.id fifo_id, f.warehouse_id, w.code warehouse,
       w.name warehouse_name, f.expires, f.expires - trunc(sysdate) days_left, f.qty, f.left_, f.in_at,
       d.id doc_id, d.doc_type, d.doc_no, d.doc_date, s.name supplier
from mm_fifo f
join mm_item i on i.id = f.item_id
join mm_warehouse w on w.id = f.warehouse_id
left join mm_stock_move m on m.id = f.move_id
left join mm_doc d on d.id = m.doc_id
left join mm_supplier s on s.id = d.supplier_id
where f.lot is not null and f.qty > 0;

-- where the goods of a lot went: what each document (a sale, a transfer, a consumption, ...) took of each
-- layer of it, less what came back to it (a cancellation), with the customer of a sale
create or replace view mm_lot_out as
select f.lot, f.item_id, i.code, i.name, m.warehouse_id, w.code warehouse, d.id doc_id, d.doc_type, d.doc_no,
       d.doc_date, d.status, d.customer_id, c.name customer, c.phone, sum(o.qty) qty
from mm_fifo_out o
join mm_fifo f on f.id = o.fifo_id
join mm_item i on i.id = f.item_id
join mm_stock_move m on m.id = o.move_id
join mm_warehouse w on w.id = m.warehouse_id
left join mm_doc d on d.id = m.doc_id
left join mm_customer c on c.id = d.customer_id
where f.lot is not null
group by f.lot, f.item_id, i.code, i.name, m.warehouse_id, w.code, d.id, d.doc_type, d.doc_no, d.doc_date, d.status,
         d.customer_id, c.name, c.phone
having sum(o.qty) <> 0;

-- FIFO: the value of the stock of each item (its layers left, each at its cost; a shortage below 0, at
-- the cost it was taken), the cost by piece of what is left, and the cost of the next piece out; and
-- the value by the last cost (VALUE_LAST: the stock at the cost of the last purchase)
create or replace view mm_fifo_value as
select i.id item_id, i.code, i.name, i.unit, c.name category, i.stock + 0 stock, i.cost last_cost,
       nvl(sum(f.left_ * f.unit_cost), 0) value,
       round(sum(case when f.left_ > 0 then f.left_ * f.unit_cost end)
             / nullif(sum(case when f.left_ > 0 then f.left_ end), 0), 4) unit_cost,
       min(case when f.left_ > 0 then f.unit_cost end) keep (dense_rank first order by case when f.left_ > 0 then f.id end) next_cost,
       round((i.stock + 0) * nvl(i.cost, 0), 2) value_last
from mm_item i
join mm_category c on c.id = i.category_id
left join mm_fifo f on f.item_id = i.id
group by i.id, i.code, i.name, i.unit, c.name, i.stock + 0, i.cost;

-- the cost of each move of the stock by FIFO (COST): what it took out (its layers, at their costs; given
-- back by a cancellation: below 0) less what it brought in (a return of a customer: a layer); and by the
-- last cost (COST_LAST: its quantity at the cost of the last purchase then). The cost of the sales of a
-- period: the moves of its documents of sale
create or replace view mm_move_cost as
select s.id move_id, s.item_id, s.kind, s.doc_id, s.doc_line_id, s.move_at, s.qty, s.note,
       nvl((select sum(o.cost) from mm_fifo_out o where o.move_id = s.id), 0)
       - nvl((select sum(f.qty * f.unit_cost) from mm_fifo f where f.move_id = s.id), 0) cost,
       round(-s.qty * nvl(s.unit_last, 0), 4) cost_last
from mm_stock_move s;

create or replace view mm_min_stock as
select c.name category, i.code, i.name, i.unit, i.stock + 0 stock, i.min_stock,
       i.min_stock - (i.stock + 0) missing,
       (select max(s.name) keep (dense_rank last order by d.doc_date, d.id)
        from mm_doc d join mm_doc_line l on l.doc_id = d.id join mm_supplier s on s.id = d.supplier_id
        where l.item_id = i.id and d.doc_type in ('DPA', 'TAD') and d.status = 'P') supplier,
       i.id item_id, i.serial_tracked,
       (select max(d.supplier_id) keep (dense_rank last order by d.doc_date, d.id)
        from mm_doc d join mm_doc_line l on l.doc_id = d.id
        where l.item_id = i.id and d.doc_type in ('DPA', 'TAD') and d.status = 'P') supplier_id
from mm_item i
join mm_category c on c.id = i.category_id
where i.active = 'Y' and i.is_model = 'N' and i.kit = 'N' and i.stock + 0 < i.min_stock;

-- the consumptions (DAN, posted): of each warehouse, for each reason, each item: how many, what they cost (the
-- layers they took: FIFO; the last cost of the item then)
create or replace view mm_consumption as
select d.id doc_id, d.doc_no, d.doc_date day, d.warehouse_id, w.code warehouse, w.name warehouse_name,
       nvl(d.reason, 'USE') reason, i.id item_id, i.code, i.name, i.unit, -m.qty qty, m.cost cost_fifo, m.cost_last
from mm_doc d
join mm_warehouse w on w.id = d.warehouse_id
join mm_move_cost m on m.doc_id = d.id
join mm_item i on i.id = m.item_id
where d.doc_type = 'DAN' and d.status = 'P';

-- the sales by document (receipts, invoices, less credit notes): its day, its warehouse, its register, who posted
-- it, its value, what it cost (FIFO, the last cost); the reports by store, by register, by cashier
create or replace view mm_sales_doc as
select d.id doc_id, d.doc_date day, d.doc_type,
       nvl(d.warehouse_id, (select min(id) from mm_warehouse where main = 'Y')) warehouse_id, d.register_id,
       nvl(d.posted_by, '-') posted_by, t.vat_sign docs, t.vat_sign * d.net net, t.vat_sign * d.total total,
       nvl((select sum(m.cost) from mm_move_cost m where m.doc_id = d.id), 0) cost_fifo,
       nvl((select sum(m.cost_last) from mm_move_cost m where m.doc_id = d.id), 0) cost_last
from mm_doc d
join mm_doc_type t on t.code = d.doc_type
where d.status = 'P' and t.side = 'S' and t.vat_sign <> 0;

create or replace package mm_report as
  -- the title of a report: SALES, VAT, MIN_STOCK
  function title(p_report varchar2) return varchar2;
  -- 'Διάστημα: 01/01/2026 - 31/12/2026', or with no period 'Ημερομηνία: <today>'
  function period(p_from varchar2 default null, p_to varchar2 default null) return varchar2;
  -- the heading of a column, the words of the totals
  function label(p_key varchar2) return varchar2;
  -- a quantity as text: 12, 0,215 (no zeros after the point)
  function qty(p_qty number) return varchar2;

  -- the note of a document (MM_NOTE: δελτίο αποστολής / ενδοδιακίνησης, as the notes of Report Builder): its
  -- lines with the quantities before each one (the carry-over of a page)
  type t_nrow is record (
    seq        number,
    code       varchar2(20),
    name       varchar2(100),
    unit       varchar2(10),
    qty        number,
    prior_qty  number,
    cum_qty    number);
  type t_nrows is table of t_nrow;
  function note_rows(p_doc_id number) return t_nrows pipelined;
  -- its words: TITLE, NO, DATE, the issuer (SHOP, SHOP_ADDR, SHOP_AFM), the recipient (TO_NAME, TO_ADDR, TO_AFM,
  -- TO_DOY, TO_PHONE), LOAD (the warehouse it leaves), PLACE (where it goes), PURPOSE, NOTES, the headings and
  -- the rest of the words (CODE, NAME, UNIT, QTY, ...): null when there is nothing
  function note_text(p_key varchar2, p_doc_id number) return varchar2;
end mm_report;
/

create or replace package body mm_report as
  function title(p_report varchar2) return varchar2 is
  begin
    return case upper(p_report)
      when 'SALES' then 'Πωλήσεις ανά ημέρα'
      when 'VAT' then 'ΦΠΑ πωλήσεων και αγορών'
      when 'MIN_STOCK' then 'Είδη κάτω από το ελάχιστο απόθεμα'
      when 'TRIAL_I' then 'Ισοζύγιο ειδών'
      when 'TRIAL_C' then 'Ισοζύγιο πελατών'
      when 'TRIAL_S' then 'Ισοζύγιο προμηθευτών'
      else p_report end;
  end;

  function period(p_from varchar2 default null, p_to varchar2 default null) return varchar2 is
  begin
    if p_from is null and p_to is null then
      return 'Ημερομηνία: ' || to_char(sysdate, 'DD/MM/YYYY');
    end if;
    return 'Διάστημα: ' || p_from || ' - ' || p_to;
  end;

  function label(p_key varchar2) return varchar2 is
  begin
    return case upper(p_key)
      when 'DAY' then 'Ημέρα'
      when 'ALP_DOCS' then 'Αποδείξεις'
      when 'ALP_TOTAL' then 'Λιανική'
      when 'TPY_TOTAL' then 'Τιμολόγια'
      when 'PPY_TOTAL' then 'Πιστωτικά'
      when 'TOTAL' then 'Σύνολο'
      when 'VAT_TEXT' then 'ΦΠΑ'
      when 'S_NET' then 'Καθαρά πωλ.'
      when 'S_VAT' then 'ΦΠΑ πωλ.'
      when 'P_NET' then 'Καθαρά αγορ.'
      when 'P_VAT' then 'ΦΠΑ αγορ.'
      when 'PAYABLE' then 'Προς απόδοση'
      when 'CODE' then 'Κωδικός'
      when 'NAME' then 'Περιγραφή'
      when 'UNIT' then 'Μον.'
      when 'STOCK' then 'Απόθεμα'
      when 'MIN_STOCK' then 'Ελάχιστο'
      when 'MISSING' then 'Λείπουν'
      when 'SUPPLIER' then 'Τελευταίος προμηθευτής'
      when 'SUBTOTAL' then 'Σύνολο μήνα'
      when 'SUBTOTAL_CAT' then 'Είδη κατηγορίας'
      when 'GRAND' then 'Γενικό σύνολο'
      when 'GRAND_CAT' then 'Είδη συνολικά'
      when 'PAGE' then 'Σελίδα'
      -- the trial balances (ισοζύγια: mm_ledger.trial_rows)
      when 'OPEN_Q' then 'Από μεταφορά'
      when 'IN_Q' then 'Εισαγωγές'
      when 'OUT_Q' then 'Εξαγωγές'
      when 'END_Q' then 'Απόθεμα'
      when 'AFM' then 'ΑΦΜ'
      when 'PARTNER' then 'Επωνυμία'
      when 'OPEN_BAL' then 'Από μεταφορά'
      when 'DEBIT' then 'Χρέωση'
      when 'CREDIT' then 'Πίστωση'
      when 'CLOSE_BAL' then 'Υπόλοιπο'
      when 'CUSTOMERS' then 'Πελάτες'
      when 'SUPPLIERS' then 'Προμηθευτές'
      else p_key end;
  end;

  function note_rows(p_doc_id number) return t_nrows pipelined is
    r t_nrow;
    n pls_integer := 0;
    a number;
  begin
    select count(*) into a from mm_doc where id = p_doc_id;
    if a = 0 then
      raise_application_error(-20210, 'MM-210: Δεν υπάρχει παραστατικό ' || p_doc_id);
    end if;
    r.cum_qty := 0;
    for x in (select i.code, i.name, i.unit, l.qty
              from mm_doc_line l join mm_item i on i.id = l.item_id
              where l.doc_id = p_doc_id order by l.line_no) loop
      n := n + 1;
      r.seq := n;
      r.code := x.code;
      r.name := x.name;
      r.unit := case x.unit when 'PCS' then 'ΤΕΜ' when 'KG' then 'ΚΙΛ' when 'L' then 'ΛΙΤ' else x.unit end;
      r.qty := x.qty;
      r.prior_qty := r.cum_qty;
      r.cum_qty := r.cum_qty + x.qty;
      pipe row (r);
    end loop;
    return;
  end;

  function note_text(p_key varchar2, p_doc_id number) return varchar2 is
    d mm_doc%rowtype;
    k varchar2(20) := upper(p_key);
    t varchar2(400);

    function setting(p_name varchar2) return varchar2 is
      v varchar2(400);
    begin
      select max(value) into v from mm_setting where name = p_name;
      return v;
    end;

    function wh(p_id number) return varchar2 is
      v varchar2(200);
    begin
      select max(code || ' · ' || name) into v from mm_warehouse where id = p_id;
      return v;
    end;
  begin
    case k
      when 'CODE' then return 'Κωδικός';
      when 'NAME' then return 'Περιγραφή';
      when 'UNIT' then return 'Μον.';
      when 'QTY' then return 'Ποσότητα';
      when 'L_DATE' then return 'ΗΜΕΡΟΜΗΝΙΑ';
      when 'L_TO' then return 'ΠΑΡΑΛΗΠΤΗΣ';
      when 'L_ADDR' then return 'ΔΙΕΥΘΥΝΣΗ';
      when 'L_AFM' then return 'ΑΦΜ';
      when 'L_DOY' then return 'ΔΟΥ';
      when 'L_PHONE' then return 'ΤΗΛΕΦΩΝΟ';
      when 'L_LOAD' then return 'ΤΟΠΟΣ ΦΟΡΤΩΣΗΣ';
      when 'L_PLACE' then return 'ΤΟΠΟΣ ΠΑΡΑΔΟΣΗΣ';
      when 'L_PURPOSE' then return 'ΣΚΟΠΟΣ ΔΙΑΚΙΝΗΣΗΣ';
      when 'L_START' then return 'ΩΡΑ ΕΝΑΡΞΗΣ: ________';
      when 'L_CAR' then return 'ΑΡ. ΑΥΤΟΚΙΝΗΤΟΥ: ____________';
      when 'L_BOXES' then return 'ΑΡ. ΚΙΒΩΤΙΩΝ: ________';
      when 'L_NOTES' then return 'ΠΑΡΑΤΗΡΗΣΕΙΣ:';
      when 'PAGE_TOTAL' then return 'ΣΥΝΟΛΟ ΣΕΛΙΔΑΣ:';
      when 'FROM_CARRY' then return 'ΑΠΟ ΜΕΤΑΦΟΡΑ:';
      when 'TO_CARRY' then return 'ΣΕ ΜΕΤΑΦΟΡΑ:';
      when 'GRAND' then return 'ΓΕΝΙΚΟ ΣΥΝΟΛΟ:';
      when 'SENDER' then return 'Ο ΑΠΟΣΤΕΛΛΩΝ';
      when 'RECEIVER' then return 'Ο ΠΑΡΑΛΑΒΩΝ';
      when 'PAGE' then return 'ΣΕΛΙΔΑ';
      when 'CONTINUES' then return 'ΤΟ ΠΑΡΑΣΤΑΤΙΚΟ ΣΥΝΕΧΙΖΕΤΑΙ ΣΤΗΝ ΕΠΟΜΕΝΗ ΣΕΛΙΔΑ';
      -- the issuer: the shop of the lab (MM_SETTING SHOP_NAME, SHOP_ADDRESS; its ΑΦΜ the one of myDATA)
      when 'SHOP' then return nvl(setting('SHOP_NAME'), 'MINI MARKET (εργαστήριο)');
      when 'SHOP_ADDR' then return setting('SHOP_ADDRESS');
      when 'SHOP_AFM' then
        t := setting('MYDATA_AFM');
        return case when t is not null then 'ΑΦΜ: ' || t end;
      else null;
    end case;
    select * into d from mm_doc where id = p_doc_id;
    case k
      when 'TITLE' then
        -- Greek capitals without accents (upper keeps them: ΔΕΛΤΊΟ)
        select translate(upper(name), 'ΆΈΉΊΌΎΏΪΫ', 'ΑΕΗΙΟΥΩΙΥ') into t from mm_doc_type where code = d.doc_type;
        return t;
      when 'NO' then
        return 'ΑΡ. ΠΑΡΑΣΤΑΤΙΚΟΥ: ' || d.doc_type || ' ' || nvl(to_char(d.doc_no), '(πρόχειρο)');
      when 'DATE' then
        return to_char(d.doc_date, 'DD/MM/YYYY');
      when 'TO_NAME' then
        if d.to_warehouse_id is not null then
          return wh(d.to_warehouse_id);
        end if;
        select max(name) into t from mm_customer where id = d.customer_id;
        if t is null then
          select max(name) into t from mm_supplier where id = d.supplier_id;
        end if;
        return t;
      when 'TO_ADDR' then
        select max(address) into t from mm_customer where id = d.customer_id;
        if t is null and d.supplier_id is not null then
          select max(address) into t from mm_supplier where id = d.supplier_id;
        end if;
        return t;
      when 'TO_AFM' then
        select max(afm) into t from mm_customer where id = d.customer_id;
        if t is null and d.supplier_id is not null then
          select max(afm) into t from mm_supplier where id = d.supplier_id;
        end if;
        return t;
      when 'TO_DOY' then
        select max(doy) into t from mm_customer where id = d.customer_id;
        if t is null and d.supplier_id is not null then
          select max(doy) into t from mm_supplier where id = d.supplier_id;
        end if;
        return t;
      when 'TO_PHONE' then
        select max(phone) into t from mm_customer where id = d.customer_id;
        if t is null and d.supplier_id is not null then
          select max(phone) into t from mm_supplier where id = d.supplier_id;
        end if;
        return t;
      when 'LOAD' then
        if d.warehouse_id is not null then
          return wh(d.warehouse_id);
        end if;
        select max(code || ' · ' || name) into t from mm_warehouse where main = 'Y';  -- (none: the main one)
        return t;
      when 'PLACE' then
        if d.to_warehouse_id is not null then
          return wh(d.to_warehouse_id);
        end if;
        return note_text('TO_ADDR', p_doc_id);
      when 'PURPOSE' then
        return case d.doc_type when 'DAP' then 'ΠΩΛΗΣΗ' when 'TDA' then 'ΠΩΛΗΣΗ' when 'DEN' then 'ΕΝΔΟΔΙΑΚΙΝΗΣΗ'
                               when 'DEP' then 'ΕΠΙΣΤΡΟΦΗ ΑΠΟ ΠΕΛΑΤΗ' when 'DEA' then 'ΕΠΙΣΤΡΟΦΗ ΣΕ ΠΡΟΜΗΘΕΥΤΗ'
                               when 'DPA' then 'ΑΓΟΡΑ' when 'TAD' then 'ΑΓΟΡΑ' when 'DAN' then 'ΑΝΑΛΩΣΗ'
                               else d.doc_type end;
      when 'NOTES' then
        return d.notes;
      else
        return p_key;
    end case;
  exception
    when no_data_found then
      return null;
  end;

  function qty(p_qty number) return varchar2 is
  begin
    return rtrim(rtrim(to_char(p_qty, 'FM999G999G990D999'), '0'), '.,');
  end;
end mm_report;
/
