-- MM_SUGGEST.sql -- the order proposal (πρόταση παραγγελίας): for each item, from what it sold.
--
-- For each item (not models, kits, serials; with a supplier: the one of its last purchase, or the one set
-- on it): the sales of the last days (ORDER_SALES_DAYS of MM_SETTING, 28; the receipts and invoices less
-- the credit notes), their average a day, then what it needs for the days until the goods come (the
-- lead days of its supplier, else ORDER_LEAD_DAYS, 2) and the days they must last (ORDER_COVER_DAYS,
-- 7), plus its minimum stock; less its stock and what is already ordered (the lines of the drafts DPA
-- of its supplier). What is missing, in whole pieces (an item by the kilo: to 3 decimals): the proposal.
-- The proposal of a supplier (changed by hand) into its draft DPA (that one, when there is one already),
-- as the order of the minimum stock (mm_core.order_missing): printed as an order, posted when the goods
-- come.
--
-- The package MM_SUGGEST. From INSTALL.sql, after MM_CORE. Errors MM-52x.

-- the days until the goods of a supplier come; the supplier of an item for its orders (none: of its last purchase)
declare
  n number;
begin
  select count(*) into n from user_tab_cols where table_name = 'MM_SUPPLIER' and column_name = 'LEAD_DAYS';
  if n = 0 then
    execute immediate 'alter table mm_supplier add (lead_days number(3) constraint mm_supplier_lead_ck check (lead_days between 0 and 365))';
  end if;
  select count(*) into n from user_tab_cols where table_name = 'MM_ITEM' and column_name = 'ORDER_SUPPLIER_ID';
  if n = 0 then
    execute immediate 'alter table mm_item add (order_supplier_id number constraint mm_item_order_sup_fk references mm_supplier)';
  end if;
end;
/

create or replace package mm_suggest as
  type t_row is record (
    supplier_id   number,
    item_id       number,
    sold          number,       -- in the days
    per_day       number,
    stock         number,
    min_stock     number,
    on_order      number,       -- in the drafts DPA of its supplier
    lead_days     number,
    cover_days    number,
    need          number,       -- per_day * (lead + cover) + min_stock
    suggest       number);      -- need − stock − on_order, up (> 0 only)
  type t_rows is table of t_row;
  -- the proposal: all the items that need some (p_all 'Y': all that sold, even with nothing to order);
  -- null: the settings
  function proposal(p_supplier_id number default null, p_days number default null, p_cover number default null,
                p_all varchar2 default 'N') return t_rows pipelined;
  -- the supplier of an item for its orders: the one set on it, else of its last purchase
  function supplier_of(p_item_id number) return number;
  -- an item into the draft DPA of the supplier (a new one when there is none), its quantity: p_qty (0: out
  -- of it; p_add 'Y': p_qty more than it had); the id of the document
  function order_item(p_supplier_id number, p_item_id number, p_qty number, p_add varchar2 default 'N') return number;
  -- the days until the goods of a supplier come (null: ORDER_LEAD_DAYS)
  procedure set_lead_days(p_supplier_id number, p_days number);
  function setting(p_name varchar2, p_default number) return number;
end mm_suggest;
/

create or replace package body mm_suggest as
  procedure fail(n number, text varchar2) is
  begin
    raise_application_error(-20520 - n, 'MM-' || (520 + n) || ': ' || text);
  end;

  function setting(p_name varchar2, p_default number) return number is
    v number;
  begin
    select to_number(value) into v from mm_setting where name = p_name;
    return nvl(v, p_default);
  exception
    when no_data_found or value_error or invalid_number then return p_default;
  end;

  function supplier_of(p_item_id number) return number is
    v number;
  begin
    select nvl(i.order_supplier_id,
               (select max(d.supplier_id) keep (dense_rank last order by d.doc_date, d.id)
                from mm_doc d join mm_doc_line l on l.doc_id = d.id
                where l.item_id = i.id and d.doc_type in ('DPA', 'TAD') and d.status = 'P'))
    into v from mm_item i where i.id = p_item_id;
    return v;
  exception
    when no_data_found then return null;
  end;

  function proposal(p_supplier_id number default null, p_days number default null, p_cover number default null,
                p_all varchar2 default 'N') return t_rows pipelined is
    days number := nvl(p_days, setting('ORDER_SALES_DAYS', 28));
    cover number := nvl(p_cover, setting('ORDER_COVER_DAYS', 7));
    lead number := setting('ORDER_LEAD_DAYS', 2);
    since date := trunc(sysdate) - days;
    r t_row;
  begin
    if days < 1 or days > 366 or cover < 0 or cover > 366 then
      fail(1, 'Ημέρες πωλήσεων 1 έως 366, ημέρες κάλυψης 0 έως 366');
    end if;
    for x in (
      with sold as (
        select l.item_id, sum(l.qty * t.vat_sign) qty
        from mm_doc d
        join mm_doc_type t on t.code = d.doc_type
        join mm_doc_line l on l.doc_id = d.id
        where d.status = 'P' and t.side = 'S' and t.vat_sign <> 0 and d.doc_date >= since and l.item_id is not null
        group by l.item_id),
      items as (
        select i.id item_id, i.unit, i.stock + 0 stock, i.min_stock, nvl(s.qty, 0) sold,
               nvl(i.order_supplier_id,
                   (select max(d.supplier_id) keep (dense_rank last order by d.doc_date, d.id)
                    from mm_doc d join mm_doc_line l on l.doc_id = d.id
                    where l.item_id = i.id and d.doc_type in ('DPA', 'TAD') and d.status = 'P')) supplier_id
        from mm_item i
        left join sold s on s.item_id = i.id
        where i.active = 'Y' and i.is_model = 'N' and i.kit = 'N' and i.serial_tracked = 'N'
          and (s.qty > 0 or i.min_stock > 0))
      select x.*, nvl(su.lead_days, lead) lead_days,
             nvl((select sum(l.qty) from mm_doc d join mm_doc_line l on l.doc_id = d.id
                  where d.doc_type = 'DPA' and d.status = 'D' and d.supplier_id = x.supplier_id and l.item_id = x.item_id), 0) on_order
      from items x join mm_supplier su on su.id = x.supplier_id
      where p_supplier_id is null or x.supplier_id = p_supplier_id
      order by x.supplier_id, x.item_id) loop
      r.supplier_id := x.supplier_id;
      r.item_id := x.item_id;
      r.sold := greatest(x.sold, 0);
      r.per_day := round(r.sold / days, 3);
      r.stock := x.stock;
      r.min_stock := x.min_stock;
      r.on_order := x.on_order;
      r.lead_days := x.lead_days;
      r.cover_days := cover;
      r.need := round(r.sold / days * (x.lead_days + cover) + x.min_stock, 3);
      r.suggest := r.need - greatest(x.stock, 0) - x.on_order;
      r.suggest := case when r.suggest <= 0 then 0 when x.unit = 'PCS' then ceil(r.suggest) else round(r.suggest, 3) end;
      if r.suggest > 0 or p_all = 'Y' then
        pipe row (r);
      end if;
    end loop;
    return;
  end;

  procedure set_lead_days(p_supplier_id number, p_days number) is
  begin
    if p_days < 0 or p_days > 365 then
      fail(4, 'Οι ημέρες παράδοσης: 0 έως 365');
    end if;
    update mm_supplier set lead_days = p_days where id = p_supplier_id;
    if sql%rowcount = 0 then
      fail(5, 'Δεν υπάρχει προμηθευτής ' || p_supplier_id);
    end if;
  end;

  function order_item(p_supplier_id number, p_item_id number, p_qty number, p_add varchar2 default 'N') return number is
    d number;
    l number;
    q number;
    n number;
    want number := p_qty;
  begin
    if p_qty is null or p_qty < 0 then
      fail(2, 'Η ποσότητα: 0 ή περισσότερο');
    end if;
    select count(*) into n from mm_item where id = p_item_id and serial_tracked = 'N' and kit = 'N' and is_model = 'N';
    if n = 0 then
      fail(3, 'Δεν παραγγέλνεται το είδος ' || p_item_id || ' (δεν υπάρχει, ή είναι με σειριακούς, σετ ή μοντέλο)');
    end if;
    select max(id) into d from mm_doc where doc_type = 'DPA' and status = 'D' and supplier_id = p_supplier_id;
    if d is null then
      if p_qty = 0 then
        return null;
      end if;
      d := mm_core.new_doc('DPA', null, p_supplier_id, null, 'CREDIT');
    end if;
    select min(id), sum(qty) into l, q from mm_doc_line where doc_id = d and item_id = p_item_id;
    if p_add = 'Y' then
      want := nvl(q, 0) + p_qty;
    end if;
    if l is null and want > 0 then
      l := mm_core.add_line(d, p_item_id, want);
    elsif l is not null and want = 0 then
      for x in (select id from mm_doc_line where doc_id = d and item_id = p_item_id) loop
        mm_core.delete_line(x.id);
      end loop;
    elsif l is not null then
      for x in (select price, discount from mm_doc_line where id = l) loop
        mm_core.update_line(l, want, x.price, x.discount);
      end loop;
      for x in (select id from mm_doc_line where doc_id = d and item_id = p_item_id and id <> l) loop
        mm_core.delete_line(x.id);
      end loop;
    end if;
    return d;
  end;
end mm_suggest;
/
