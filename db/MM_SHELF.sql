-- MM_SHELF.sql -- the shelf labels to print again (ετικέτες ραφιού): what the label of each item on the
-- shelf says (MM_SHELF_LABEL: its price, its promotion, when printed), against what it should say now.
--
-- An item whose label is out of date (the view MM_SHELF_DUE): its price changed, a promotion began or
-- ended for it, or it was never printed (a new item). The promotion of an item on its label: the one
-- that applies today (active, DATE_FROM..DATE_TO) to it, its model or its category; N+M before % (as
-- MM_CORE.REPRICE, without the bundles, which are not of one item), the biggest % first. Printed
-- (the page #/labels: "Τυπώθηκαν"): the label says what the item is now.
-- At the first install every item is taken as printed (the labels on the shelves are as the prices now):
-- from then on, only what changes.
--
-- The package MM_SHELF. From INSTALL.sql, after MM_CORE. Errors MM-55x.

create table if not exists mm_shelf_label (
  item_id    number        not null constraint mm_shelf_label_pk primary key
                           constraint mm_shelf_label_item_fk references mm_item on delete cascade,
  price      number(12,2)  not null,
  promo_id   number,       -- (no foreign key: a promotion deleted is a promotion ended)
  promo_text varchar2(60),
  printed_at date          default sysdate not null,
  printed_by varchar2(64)
);

create or replace package mm_shelf as
  -- the promotion of an item today (null: none)
  function promo_of(p_item_id number) return number;
  -- what its label says of it: '-20%', '2+1 δώρο'
  function promo_text(p_promo_id number) return varchar2;
  -- the price with it (a %; else null)
  function promo_price(p_promo_id number, p_price number) return number;
  -- the label of an item printed: it says what the item is now. MM-551 no such item
  procedure printed(p_item_id number);
end mm_shelf;
/

create or replace package body mm_shelf as
  procedure fail(n number, text varchar2) is
  begin
    raise_application_error(-20550 - n, 'MM-' || (550 + n) || ': ' || text);
  end;

  function promo_of(p_item_id number) return number is
    v number;
  begin
    select max(id) keep (dense_rank first order by case kind when 'NM' then 0 else 1 end, pct desc nulls last, id desc)
    into v
    from mm_promo p
    where p.active = 'Y' and p.kind in ('PCT', 'NM') and trunc(sysdate) between p.date_from and p.date_to
      and exists (select 1 from mm_promo_item pi join mm_item i on i.id = p_item_id
                  where pi.promo_id = p.id
                    and (pi.item_id in (i.id, i.parent_id) or pi.category_id = i.category_id));
    return v;
  end;

  function promo_text(p_promo_id number) return varchar2 is
    v varchar2(60);
  begin
    if p_promo_id is null then
      return null;
    end if;
    select max(case kind when 'PCT' then '-' || rtrim(to_char(pct, 'fm990D99', 'nls_numeric_characters='',.'''), ',') || '%'
                         when 'NM' then buy_qty || '+' || free_qty || ' δώρο' end)
    into v from mm_promo where id = p_promo_id;
    return v;
  end;

  function promo_price(p_promo_id number, p_price number) return number is
    v number;
  begin
    if p_promo_id is null then
      return null;
    end if;
    select max(case when kind = 'PCT' then round(p_price * (100 - pct) / 100, 2) end) into v
    from mm_promo where id = p_promo_id;
    return v;
  end;

  procedure printed(p_item_id number) is
    price_ number;
    pid number;
    by_ varchar2(64) := nvl(sys_context('userenv', 'client_identifier'), user);
  begin
    begin
      select price into price_ from mm_item where id = p_item_id;
    exception
      when no_data_found then fail(1, 'Δεν υπάρχει το είδος ' || p_item_id);
    end;
    pid := promo_of(p_item_id);
    merge into mm_shelf_label l using (select p_item_id item_id from dual) v on (l.item_id = v.item_id)
    when matched then update set price = price_, promo_id = pid, promo_text = promo_text(pid), printed_at = sysdate, printed_by = by_
    when not matched then insert (item_id, price, promo_id, promo_text, printed_by)
      values (p_item_id, price_, pid, promo_text(pid), by_);
  end;
end mm_shelf;
/

-- the first install: the labels on the shelves are as the items now
declare
  n number;
begin
  select count(*) into n from mm_shelf_label;
  if n = 0 then
    insert into mm_shelf_label (item_id, price, promo_id, promo_text, printed_by)
    select id, price, p, mm_shelf.promo_text(p), 'INSTALL'
    from (select id, price, mm_shelf.promo_of(id) p from mm_item where is_model = 'N');
    commit;
  end if;
end;
/

-- every item sold (active, not a model) with what it is now and what its label says; REASON: why it is
-- to be printed again (NEW never printed, PRICE, PROMO_START, PROMO_END, PROMO another one), null: not
create or replace view mm_shelf_due as
select x.*,
       case when x.label_price is null then 'NEW'
            when x.price <> x.label_price then 'PRICE'
            when x.promo_id is not null and x.label_promo_id is null then 'PROMO_START'
            when x.promo_id is null and x.label_promo_id is not null then 'PROMO_END'
            when x.promo_id <> x.label_promo_id or nvl(x.promo_text, '-') <> nvl(x.label_promo_text, '-') then 'PROMO'
       end reason
from (select i.id item_id, i.code, i.barcode, i.name, i.unit, i.price, p.promo_id,
             mm_shelf.promo_text(p.promo_id) promo_text, mm_shelf.promo_price(p.promo_id, i.price) promo_price,
             (select date_to from mm_promo where id = p.promo_id) promo_to,
             l.price label_price, l.promo_id label_promo_id, l.promo_text label_promo_text, l.printed_at, l.printed_by
      from mm_item i
      cross apply (select mm_shelf.promo_of(i.id) promo_id from dual) p
      left join mm_shelf_label l on l.item_id = i.id
      where i.active = 'Y' and i.is_model = 'N') x;
