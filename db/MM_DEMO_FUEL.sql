-- MM_DEMO_FUEL.sql -- the fuels of the shop, to try them: five fuels in litres (Αμόλυβδη 95 and 100, Diesel κίνησης,
-- Υγραέριο κίνησης, Πετρέλαιο θέρμανσης) with their prices per litre, five tanks, four pumps with their nozzles
-- (1 and 2: 95, 100, Diesel; 3: 95, Diesel; 4: LPG), a goods-in note of the supplier «Εταιρεία καυσίμων
-- (επίδειξη)» posted a week ago, its litres into the tanks, and two measurements of each tank (a week ago,
-- before the delivery, and today): the first lines of the reconciliation, a few litres lost.
--
-- Run by INSTALL.sql demo. On its own, on a database that works already (no receipts are made), as the owner,
-- from this folder (NLS_LANG=GREEK_GREECE.AL32UTF8, as for INSTALL.sql):
--
--   sqlplus mm/<password>@FREEPDB1 @MM_DEMO_FUEL.sql
--
-- Only what is missing is added: the items by code, the tanks by code, the pumps by number, the nozzles; the
-- delivery and the measurements once (when the tanks have none).
set define off
whenever sqlerror exit failure rollback

insert into mm_category (name)
select 'Καύσιμα' from dual where not exists (select 1 from mm_category where name = 'Καύσιμα');
insert into mm_item (code, barcode, name, category_id, vat_code, unit, price, cost, min_stock)
select v.code, null, v.name, c.id, 'A', 'L', round(v.price, 2), v.cost, v.min_stock
from (values
  ('FUEL95',  'Αμόλυβδη 95',               1.789, 1.2150, 3000),
  ('FUEL100', 'Αμόλυβδη 100',              1.989, 1.3720, 1000),
  ('FUELDSL', 'Diesel κίνησης',            1.559, 1.0480, 3000),
  ('FUELLPG', 'Υγραέριο κίνησης (LPG)',    0.949, 0.5630,  500),
  ('FUELHTG', 'Πετρέλαιο θέρμανσης',       1.239, 0.8100, 2000)
) v (code, name, price, cost, min_stock)
join mm_category c on c.name = 'Καύσιμα'
where not exists (select 1 from mm_item i where i.code = v.code);

declare
  s number;
  d number;
  n number;
  l number;
  function id_of(p_code varchar2) return number is
    v number;
  begin
    select id into v from mm_item where code = p_code;
    return v;
  end;
  function tank(p_code varchar2) return number is
    v number;
  begin
    select id into v from mm_fuel_tank where code = p_code;
    return v;
  end;
  function pump(p_no number, p_name varchar2) return number is
    v number;
  begin
    select min(id) into v from mm_fuel_pump where pump_no = p_no;
    if v is null then                      -- (not nvl: it calls both)
      v := mm_fuels.save_pump(null, p_no, p_name);
    end if;
    return v;
  end;
begin
  for f in (select 'FUEL95' c, 1.789 p, '#2e7d32' k, 10 o from dual union all select 'FUEL100', 1.989, '#1565c0', 20 from dual
            union all select 'FUELDSL', 1.559, '#212121', 30 from dual union all select 'FUELLPG', 0.949, '#ef6c00', 40 from dual
            union all select 'FUELHTG', 1.239, '#c62828', 50 from dual) loop
    select count(*) into n from mm_fuel x join mm_item i on i.id = x.item_id where i.code = f.c;
    if n = 0 then
      mm_fuels.set_fuel(id_of(f.c), f.p, f.k, f.o);
    end if;
  end loop;
  for t in (select 'T1' c, 'Δεξαμενή 1 · Αμόλυβδη 95' nm, 'FUEL95' f, 30000 cap, 3000 mn from dual
            union all select 'T2', 'Δεξαμενή 2 · Αμόλυβδη 100', 'FUEL100', 10000, 1000 from dual
            union all select 'T3', 'Δεξαμενή 3 · Diesel', 'FUELDSL', 30000, 3000 from dual
            union all select 'T4', 'Δεξαμενή 4 · Υγραέριο', 'FUELLPG', 5000, 500 from dual
            union all select 'T5', 'Δεξαμενή 5 · Θέρμανση', 'FUELHTG', 20000, 2000 from dual) loop
    select count(*) into n from mm_fuel_tank where code = t.c;
    if n = 0 then
      n := mm_fuels.save_tank(null, t.c, t.nm, id_of(t.f), t.cap, t.mn);
    end if;
  end loop;
  for z in (select 1 p, 1 z, 'T1' t from dual union all select 1, 2, 'T2' from dual union all select 1, 3, 'T3' from dual
            union all select 2, 1, 'T1' from dual union all select 2, 2, 'T2' from dual union all select 2, 3, 'T3' from dual
            union all select 3, 1, 'T1' from dual union all select 3, 2, 'T3' from dual
            union all select 4, 1, 'T4' from dual) loop
    s := pump(z.p, case z.p when 4 then 'LPG' when 3 then 'Νησίδα 2' else 'Νησίδα 1' end);
    select count(*) into n from mm_fuel_nozzle where pump_id = s and nozzle_no = z.z;
    if n = 0 then
      l := mm_fuels.set_nozzle(s, z.z, tank(z.t));
    end if;
  end loop;
  -- the first delivery: a goods-in note a week ago (the stock and the cost), its litres into the tanks, measured
  -- before it (what was left) and today (less a little: what evaporates, a pump that gives a bit more)
  select count(*) into n from mm_fuel_dip;
  if n = 0 then
    select min(id) into s from mm_supplier where name = 'Εταιρεία καυσίμων (επίδειξη)';
    if s is null then
      insert into mm_supplier (name) values ('Εταιρεία καυσίμων (επίδειξη)') returning id into s;
    end if;
    d := mm_core.new_doc('DPA', p_supplier_id => s, p_payment => 'CREDIT', p_doc_date => trunc(sysdate) - 7);
    for x in (select 'FUEL95' c, 18000 q from dual union all select 'FUEL100', 6000 from dual
              union all select 'FUELDSL', 20000 from dual union all select 'FUELLPG', 3500 from dual
              union all select 'FUELHTG', 12000 from dual) loop
      l := mm_core.add_line(d, id_of(x.c), x.q);
    end loop;
    n := mm_core.post_doc(d);
    for t in (select 'T1' c, 2100 before_, 18000 q, 20063 after_ from dual
              union all select 'T2', 850, 6000, 6838 from dual
              union all select 'T3', 3400, 20000, 23371 from dual
              union all select 'T4', 600, 3500, 4091 from dual
              union all select 'T5', 1500, 12000, 13492 from dual) loop
      n := mm_fuels.dip(tank(t.c), t.before_, 0, 'Πριν από την παραλαβή (επίδειξη)', trunc(sysdate) - 7 + 8 / 24);
      n := mm_fuels.deliver(tank(t.c), t.q, d, 'Βυτίο (επίδειξη)', trunc(sysdate) - 7 + 9 / 24);
      n := mm_fuels.dip(tank(t.c), t.after_, 2, 'Πρωινή μέτρηση (επίδειξη)', trunc(sysdate) + 7 / 24);
    end loop;
  end if;
  commit;
end;
/
