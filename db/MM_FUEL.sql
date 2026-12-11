-- MM_FUEL.sql -- the fuels (καύσιμα): the prices per litre, the tanks, the pumps and their nozzles, what each car
-- takes (a fill), the deliveries into the tanks and their measurements (the wet stock).
--
-- A fuel is an item of the shop in litres (MM_ITEM UNIT L) with its price per litre to three decimals (MM_FUEL,
-- in MM_TABLES.sql): 1,789 €/L with the VAT. A fill is sold at the till as a line of the receipt: its litres the
-- quantity, its price per litre the price (MM_DOC_LINE.PRICE has four decimals), its amount the total; the
-- receipt moves the stock of the item as any other (its warehouse, FIFO). MM_CORE.DEFAULT_PRICE takes the price
-- of the fuel too (a fuel typed at the till or on an invoice: heating oil to a house).
--
-- The forecourt is simulated here (no pump of a real controller): START_FILL is a car at a pump, its nozzle lifted
-- (with a preset of euros or litres, or none: it fills up); it flows RATE litres a second up to its TARGET
-- (TICK ends the fills whose time came; STOP_PUMP: the nozzle hung up now); then it is to be paid (TO_RECEIPT: a
-- line of a draft receipt), or the car left (DRIVE_OFF, with a note). A pump flows one fill at a time, and
-- has two to be paid at most (the second car waits).
--
-- The tanks: the litres by the book (BOOK) are those of the last measurement (DIP), plus the deliveries after it
-- (DELIVER), less the fills after it; at the next measurement, the difference of what was measured from the
-- book (MM_FUEL_RECONCILE): a loss, a leak, a pump that gives more or less than it shows. The stock of the
-- item comes from the documents (the goods-in note of the delivery, the receipts): a delivery here only says
-- into which tank it went.
--
-- A tank below its minimum (MIN_LEVEL) by the book: a notification (TANK, MM_NOTIFY.sql) once, and once more when it
-- is above it again (LOW_CHECK, from mm-api after each round of the monitor; LOW_TOLD: what was told last).
--
-- The package MM_FUELS (not MM_FUEL, the name of the table). From INSTALL.sql, after MM_CORE and MM_NOTIFY.
-- Errors MM-601 .. MM-610.

-- what was told of each tank: Y below its minimum (on a database of before it: added)
declare
  n number;
begin
  select count(*) into n from user_tab_columns where table_name = 'MM_FUEL_TANK' and column_name = 'LOW_TOLD';
  if n = 0 then
    execute immediate q'[alter table mm_fuel_tank add (low_told varchar2(1) default 'N' not null
      constraint mm_fuel_tank_low_ck check (low_told in ('Y', 'N')))]';
  end if;
end;
/

create or replace view mm_fuel_fill_state as
select f.*,
       case when f.status = 'F' then 'F'                 -- flowing
            when f.status = 'O' then 'O'                 -- the car left without paying
            when d.status = 'P' then 'P'                 -- paid
            when d.status = 'D' then 'R'                 -- in a receipt being written
            else 'D' end state,                         -- to be paid (none, or its receipt was cancelled)
       d.id doc_id, d.doc_no, d.register_id
from mm_fuel_fill f
left join mm_doc_line l on l.id = f.doc_line_id
left join mm_doc d on d.id = l.doc_id;

-- each measurement of a tank against the one before it: what was in it then, what came in, what the pumps
-- gave (the fills that ended between them), what the book says now and what was measured
create or replace view mm_fuel_reconcile as
select x.tank_id, x.code, x.name, x.item_id, x.dip_id, x.prev_at, x.at, x.opening, x.water_mm,
       (select nvl(sum(v.litres), 0) from mm_fuel_delivery v
        where v.tank_id = x.tank_id and v.at > x.prev_at and v.at <= x.at) delivered,
       (select nvl(sum(f.litres), 0) from mm_fuel_fill f join mm_fuel_nozzle n on n.id = f.nozzle_id
        where n.tank_id = x.tank_id and f.status in ('D', 'O')
          and f.ended_at > x.prev_at and f.ended_at <= x.at) sold,
       x.measured
from (select t.id tank_id, t.code, t.name, t.item_id, p.id dip_id, p.at, p.litres measured, p.water_mm,
             lag(p.at) over (partition by p.tank_id order by p.at, p.id) prev_at,
             lag(p.litres) over (partition by p.tank_id order by p.at, p.id) opening
      from mm_fuel_dip p join mm_fuel_tank t on t.id = p.tank_id) x
where x.prev_at is not null;

create or replace package mm_fuels as
  -- an item of the shop as a fuel (again: its price, colour, order changed). MM-601 not an item in litres, a
  -- price not above 0, a colour not #rrggbb
  procedure set_fuel(p_item_id number, p_price number, p_color varchar2 default null, p_sort_no number default null);
  -- the price per litre with the VAT, from now (its history; the item: rounded to cents). MM-601
  procedure set_price(p_item_id number, p_price number);

  -- a tank (p_id null: a new one); the id. MM-602 no code or name, not a fuel, a capacity not above 0, the code
  -- of another; MM-603 another fuel for a tank that gave fuel already
  function save_tank(p_id number, p_code varchar2, p_name varchar2, p_item_id number, p_capacity number,
                     p_min_level number default 0, p_active varchar2 default 'Y') return number;
  -- a pump (p_id null: a new one); the id. MM-602 a number not 1 .. 99, or of another pump
  function save_pump(p_id number, p_pump_no number, p_name varchar2 default null, p_active varchar2 default 'Y') return number;
  -- the nozzle p_nozzle_no of a pump from a tank (null: the nozzle out, if it never gave); the id (null: out).
  -- MM-602 a number not 1 .. 9, no such pump or tank, the fuel of a nozzle that gave changed; MM-603 it gave already
  function set_nozzle(p_pump_id number, p_nozzle_no number, p_tank_id number) return number;

  -- the litres in a tank by the book: the last measurement, the deliveries after it, less the fills after it
  -- (those flowing: as far as they came)
  function book(p_tank_id number) return number;
  -- a delivery into a tank; its goods-in note, if typed (posted, with the fuel of the tank). MM-605 it does not
  -- fit (above the capacity, by the book); MM-606 the note not a posted goods-in of this fuel, or less in it
  function deliver(p_tank_id number, p_litres number, p_doc_id number default null, p_note varchar2 default null,
                   p_at timestamp default systimestamp) return number;
  -- the litres measured in a tank (and the water at its bottom). MM-605 above the capacity
  function dip(p_tank_id number, p_litres number, p_water_mm number default 0, p_note varchar2 default null,
               p_at timestamp default systimestamp) return number;

  -- START_FILL: a car at a pump, its nozzle lifted (null: the first; a pump of one fuel). A preset in euros or in litres
  -- (one of them), else it fills up (p_target: the litres it takes; null: 12 .. 55, by chance). RATE: litres
  -- a second. The id of the fill. MM-607 the pump is not active, flows already, or has two to be paid;
  -- MM-608 no such nozzle, or its tank is empty; MM-609 both presets, or one not above 0
  function start_fill(p_pump_id number, p_nozzle_no number default null, p_amount number default null,
                 p_litres number default null, p_target number default null, p_rate number default 0.6) return number;
  -- the litres of a fill so far
  function litres_now(p_fill_id number) return number;
  -- the fills that came to their target: ended, to be paid
  procedure tick;
  -- the nozzle of a pump hung up now: what flowed is to be paid (none: no fill)
  procedure stop_pump(p_pump_id number);
  -- a fill into a draft receipt (its line: the litres at its price per litre); the id of the line.
  -- MM-610 not to be paid (it flows, is in a receipt, paid, or the car left)
  function to_receipt(p_fill_id number, p_doc_id number) return number;
  -- the car left without paying: the fill written off (with what happened). MM-610; MM-609 no note
  procedure drive_off(p_fill_id number, p_note varchar2);
  -- the active tanks with a minimum: below it by the book, a notification TANK (once); above it again, one more.
  -- A tank another session has locked now waits for the next round. How many notifications
  function low_check return number;
end mm_fuels;
/

create or replace package body mm_fuels as
  procedure fail(n number, text varchar2) is
  begin
    raise_application_error(-20600 - n, 'MM-' || (600 + n) || ': ' || text);
  end;

  function fuel_row(p_item_id number) return mm_fuel%rowtype is
    f mm_fuel%rowtype;
  begin
    select * into f from mm_fuel where item_id = p_item_id;
    return f;
  exception
    when no_data_found then fail(2, 'Το είδος ' || p_item_id || ' δεν είναι καύσιμο');
  end;

  procedure check_price(p_price number) is
  begin
    if p_price is null or p_price <= 0 or p_price >= 100 or p_price <> round(p_price, 3) then
      fail(1, 'Η τιμή ανά λίτρο: πάνω από 0, ως τρία δεκαδικά (π.χ. 1,789)');
    end if;
  end;

  procedure set_fuel(p_item_id number, p_price number, p_color varchar2 default null, p_sort_no number default null) is
    u varchar2(3);
    n number;
  begin
    begin
      select unit into u from mm_item where id = p_item_id;
    exception
      when no_data_found then fail(1, 'Δεν υπάρχει είδος ' || p_item_id);
    end;
    if u <> 'L' then
      fail(1, 'Καύσιμο γίνεται μόνο ένα είδος σε λίτρα (L)');
    end if;
    check_price(p_price);
    if p_color is not null and not regexp_like(p_color, '^#[0-9a-fA-F]{6}$') then
      fail(1, 'Το χρώμα: #rrggbb');
    end if;
    select count(*) into n from mm_fuel where item_id = p_item_id;
    if n = 0 then
      insert into mm_fuel (item_id, price, color, sort_no)
      values (p_item_id, p_price, nvl(p_color, '#2e7d32'), nvl(p_sort_no, 10));
      insert into mm_fuel_price (item_id, price, by_user) values (p_item_id, p_price, nvl(sys_context('userenv', 'client_identifier'), user));
      update mm_item set price = round(p_price, 2) where id = p_item_id;
    else
      update mm_fuel set color = nvl(p_color, color), sort_no = nvl(p_sort_no, sort_no) where item_id = p_item_id;
      set_price(p_item_id, p_price);
    end if;
  end;

  procedure set_price(p_item_id number, p_price number) is
    f mm_fuel%rowtype;
  begin
    check_price(p_price);
    select * into f from mm_fuel where item_id = p_item_id for update;
    if f.price <> p_price then
      update mm_fuel set price = p_price where item_id = p_item_id;
      insert into mm_fuel_price (item_id, price, by_user) values (p_item_id, p_price, nvl(sys_context('userenv', 'client_identifier'), user));
      update mm_item set price = round(p_price, 2) where id = p_item_id;
    end if;
  exception
    when no_data_found then fail(1, 'Το είδος ' || p_item_id || ' δεν είναι καύσιμο');
  end;

  -- ---------------------------------------------------------------------------------------------
  function save_tank(p_id number, p_code varchar2, p_name varchar2, p_item_id number, p_capacity number,
                     p_min_level number default 0, p_active varchar2 default 'Y') return number is
    f mm_fuel%rowtype;
    old_item number;
    n number;
    v number := p_id;
  begin
    if trim(p_code) is null or trim(p_name) is null then
      fail(2, 'Η δεξαμενή θέλει κωδικό και όνομα');
    end if;
    if p_capacity is null or p_capacity <= 0 or nvl(p_min_level, 0) < 0 or nvl(p_min_level, 0) > p_capacity then
      fail(2, 'Η χωρητικότητα: λίτρα πάνω από 0· το ελάχιστο ως τη χωρητικότητα');
    end if;
    if nvl(p_active, 'Y') not in ('Y', 'N') then
      fail(2, 'Ενεργή: Y ή N');
    end if;
    f := fuel_row(p_item_id);
    select count(*) into n from mm_fuel_tank where upper(code) = upper(trim(p_code)) and id <> nvl(p_id, -1);
    if n > 0 then
      fail(2, 'Υπάρχει ήδη δεξαμενή ' || upper(trim(p_code)));
    end if;
    if p_id is null then
      insert into mm_fuel_tank (code, name, item_id, capacity, min_level, active)
      values (upper(trim(p_code)), trim(p_name), p_item_id, p_capacity, nvl(p_min_level, 0), nvl(p_active, 'Y'))
      returning id into v;
    else
      begin
        select item_id into old_item from mm_fuel_tank where id = p_id for update;
      exception
        when no_data_found then fail(2, 'Δεν υπάρχει δεξαμενή ' || p_id);
      end;
      if old_item <> p_item_id then
        select count(*) into n from mm_fuel_fill f join mm_fuel_nozzle z on z.id = f.nozzle_id where z.tank_id = p_id;
        if n > 0 then
          fail(3, 'Η δεξαμενή έχει δώσει ήδη καύσιμο: δεν αλλάζει καύσιμο (νέα δεξαμενή)');
        end if;
      end if;
      update mm_fuel_tank set code = upper(trim(p_code)), name = trim(p_name), item_id = p_item_id,
                              capacity = p_capacity, min_level = nvl(p_min_level, 0), active = nvl(p_active, 'Y')
      where id = p_id;
    end if;
    return v;
  end;

  function save_pump(p_id number, p_pump_no number, p_name varchar2 default null, p_active varchar2 default 'Y') return number is
    n number;
    v number := p_id;
  begin
    if p_pump_no is null or p_pump_no <> trunc(p_pump_no) or p_pump_no not between 1 and 99 then
      fail(2, 'Ο αριθμός της αντλίας: 1 ως 99');
    end if;
    if nvl(p_active, 'Y') not in ('Y', 'N') then
      fail(2, 'Ενεργή: Y ή N');
    end if;
    select count(*) into n from mm_fuel_pump where pump_no = p_pump_no and id <> nvl(p_id, -1);
    if n > 0 then
      fail(2, 'Υπάρχει ήδη αντλία ' || p_pump_no);
    end if;
    if p_id is null then
      insert into mm_fuel_pump (pump_no, name, active) values (p_pump_no, trim(p_name), nvl(p_active, 'Y'))
      returning id into v;
    else
      update mm_fuel_pump set pump_no = p_pump_no, name = trim(p_name), active = nvl(p_active, 'Y') where id = p_id;
      if sql%rowcount = 0 then
        fail(2, 'Δεν υπάρχει αντλία ' || p_id);
      end if;
    end if;
    return v;
  end;

  function set_nozzle(p_pump_id number, p_nozzle_no number, p_tank_id number) return number is
    z mm_fuel_nozzle%rowtype;
    n number;
    old_item number;
    new_item number;
  begin
    if p_nozzle_no is null or p_nozzle_no <> trunc(p_nozzle_no) or p_nozzle_no not between 1 and 9 then
      fail(2, 'Ο αριθμός του ακροφυσίου: 1 ως 9');
    end if;
    select count(*) into n from mm_fuel_pump where id = p_pump_id;
    if n = 0 then
      fail(2, 'Δεν υπάρχει αντλία ' || p_pump_id);
    end if;
    if p_tank_id is not null then
      begin
        select item_id into new_item from mm_fuel_tank where id = p_tank_id;
      exception
        when no_data_found then fail(2, 'Δεν υπάρχει δεξαμενή ' || p_tank_id);
      end;
    end if;
    begin
      select * into z from mm_fuel_nozzle where pump_id = p_pump_id and nozzle_no = p_nozzle_no for update;
    exception
      when no_data_found then z.id := null;
    end;
    if z.id is null then
      if p_tank_id is null then
        return null;
      end if;
      insert into mm_fuel_nozzle (pump_id, nozzle_no, tank_id) values (p_pump_id, p_nozzle_no, p_tank_id)
      returning id into z.id;
      return z.id;
    end if;
    select count(*) into n from mm_fuel_fill where nozzle_id = z.id;
    if p_tank_id is null then
      if n > 0 then
        fail(3, 'Το ακροφύσιο ' || p_nozzle_no || ' έχει δώσει ήδη καύσιμο: μένει (η αντλία γίνεται ανενεργή)');
      end if;
      delete from mm_fuel_nozzle where id = z.id;
      return null;
    end if;
    select item_id into old_item from mm_fuel_tank where id = z.tank_id;
    if n > 0 and old_item <> new_item then
      fail(2, 'Το ακροφύσιο ' || p_nozzle_no || ' έχει δώσει άλλο καύσιμο: μόνο δεξαμενή του ίδιου');
    end if;
    update mm_fuel_nozzle set tank_id = p_tank_id where id = z.id;
    return z.id;
  end;

  -- ---------------------------------------------------------------------------------------------
  -- the seconds since a time of the fuels. The times are timestamps without a zone, in the time of the server
  -- (systimestamp stored); compared with systimestamp as it is, Oracle would read them in the time zone of the
  -- session, and a session in another zone (the application server's) would see a fill hours away: cast first
  function secs(p_from timestamp) return number is
    d interval day(9) to second(6) := cast(systimestamp as timestamp) - p_from;
  begin
    return extract(day from d) * 86400 + extract(hour from d) * 3600 + extract(minute from d) * 60
           + extract(second from d);
  end;

  function flowed(f mm_fuel_fill%rowtype) return number is
  begin
    if f.status <> 'F' then
      return f.litres;
    end if;
    return least(f.target, greatest(trunc(f.rate * secs(f.started_at), 3), 0));
  end;

  function litres_now(p_fill_id number) return number is
    f mm_fuel_fill%rowtype;
  begin
    select * into f from mm_fuel_fill where id = p_fill_id;
    return flowed(f);
  exception
    when no_data_found then return null;
  end;

  function book(p_tank_id number) return number is
    since timestamp;
    v number;
    d number;
    s number;
  begin
    select max(at) keep (dense_rank last order by at, id), max(litres) keep (dense_rank last order by at, id)
    into since, v from mm_fuel_dip where tank_id = p_tank_id;
    v := nvl(v, 0);
    since := nvl(since, timestamp '1900-01-01 00:00:00');
    select nvl(sum(litres), 0) into d from mm_fuel_delivery where tank_id = p_tank_id and at > since;
    select nvl(sum(case when f.status = 'F' then 0 else f.litres end), 0) into s
    from mm_fuel_fill f join mm_fuel_nozzle n on n.id = f.nozzle_id
    where n.tank_id = p_tank_id and (f.status = 'F' or f.ended_at > since);
    for f in (select f.* from mm_fuel_fill f join mm_fuel_nozzle n on n.id = f.nozzle_id
              where n.tank_id = p_tank_id and f.status = 'F') loop
      s := s + flowed(f);
    end loop;
    return v + d - s;
  end;

  function tank_row(p_tank_id number) return mm_fuel_tank%rowtype is
    t mm_fuel_tank%rowtype;
  begin
    select * into t from mm_fuel_tank where id = p_tank_id for update;
    return t;
  exception
    when no_data_found then fail(2, 'Δεν υπάρχει δεξαμενή ' || p_tank_id);
  end;

  function deliver(p_tank_id number, p_litres number, p_doc_id number default null, p_note varchar2 default null,
                   p_at timestamp default systimestamp) return number is
    t mm_fuel_tank%rowtype := tank_row(p_tank_id);
    b number;
    n number;
    q number;
    v number;
  begin
    if p_litres is null or p_litres <= 0 or p_litres <> trunc(p_litres) then
      fail(5, 'Τα λίτρα της παραλαβής: ακέραιος πάνω από 0');
    end if;
    b := book(p_tank_id);
    if b + p_litres > t.capacity then
      fail(5, 'Δεν χωρούν ' || p_litres || ' L στη ' || t.code || ': έχει ' || round(b) || ' από ' || t.capacity || ' L');
    end if;
    if p_doc_id is not null then
      select count(*), nvl(max((select nvl(sum(l.qty), 0) from mm_doc_line l where l.doc_id = d.id and l.item_id = t.item_id)), 0)
      into n, q from mm_doc d join mm_doc_type k on k.code = d.doc_type
      where d.id = p_doc_id and d.status = 'P' and k.side = 'P' and k.stock_sign = 1;
      if n = 0 or q = 0 then
        fail(6, 'Το παραστατικό ' || p_doc_id || ' δεν είναι καταχωρημένη παραλαβή αυτού του καυσίμου');
      end if;
      select nvl(sum(v.litres), 0) into n from mm_fuel_delivery v join mm_fuel_tank k on k.id = v.tank_id
      where v.doc_id = p_doc_id and k.item_id = t.item_id;
      if n + p_litres > q then
        fail(6, 'Το παραστατικό έχει ' || q || ' L αυτού του καυσίμου· σε δεξαμενές ήδη ' || n || ' L');
      end if;
    end if;
    insert into mm_fuel_delivery (tank_id, at, litres, doc_id, note, by_user)
    values (p_tank_id, nvl(p_at, systimestamp), p_litres, p_doc_id, p_note, nvl(sys_context('userenv', 'client_identifier'), user))
    returning id into v;
    return v;
  end;

  function dip(p_tank_id number, p_litres number, p_water_mm number default 0, p_note varchar2 default null,
               p_at timestamp default systimestamp) return number is
    t mm_fuel_tank%rowtype := tank_row(p_tank_id);
    v number;
  begin
    if p_litres is null or p_litres < 0 or p_litres <> trunc(p_litres) or nvl(p_water_mm, 0) < 0 then
      fail(5, 'Η μέτρηση: λίτρα (ακέραιος, 0 και πάνω) και νερό σε mm');
    end if;
    if p_litres > t.capacity then
      fail(5, 'Η ' || t.code || ' χωράει ' || t.capacity || ' L');
    end if;
    insert into mm_fuel_dip (tank_id, at, litres, water_mm, note, by_user)
    values (p_tank_id, nvl(p_at, systimestamp), p_litres, nvl(p_water_mm, 0), p_note, nvl(sys_context('userenv', 'client_identifier'), user))
    returning id into v;
    return v;
  end;

  -- ---------------------------------------------------------------------------------------------
  -- a fill ended with these litres: its amount, the meter of its nozzle; none: no fill
  procedure finish(f mm_fuel_fill%rowtype, p_litres number) is
    tot number;
  begin
    if p_litres <= 0 then
      delete from mm_fuel_fill where id = f.id;
      return;
    end if;
    update mm_fuel_nozzle set totalizer = totalizer + p_litres where id = f.nozzle_id returning totalizer into tot;
    update mm_fuel_fill
    set status = 'D', litres = p_litres, amount = round(p_litres * price, 2), totalizer_end = tot,
        ended_at = started_at + numtodsinterval(p_litres / rate, 'SECOND')
    where id = f.id;
  end;

  procedure tick is
  begin
    for f in (select * from mm_fuel_fill
              where status = 'F' and started_at + numtodsinterval(target / rate, 'SECOND') <= cast(systimestamp as timestamp)
              order by id for update skip locked) loop
      finish(f, f.target);
    end loop;
  end;

  procedure stop_pump(p_pump_id number) is
  begin
    for f in (select * from mm_fuel_fill where pump_id = p_pump_id and status = 'F' for update) loop
      finish(f, flowed(f));
    end loop;
  end;

  function start_fill(p_pump_id number, p_nozzle_no number default null, p_amount number default null,
                 p_litres number default null, p_target number default null, p_rate number default 0.6) return number is
    p mm_fuel_pump%rowtype;
    z mm_fuel_nozzle%rowtype;
    f mm_fuel%rowtype;
    n number;
    tgt number;
    b number;
    v number;
  begin
    tick;
    begin
      select * into p from mm_fuel_pump where id = p_pump_id for update;
    exception
      when no_data_found then fail(8, 'Δεν υπάρχει αντλία ' || p_pump_id);
    end;
    if p.active <> 'Y' then
      fail(7, 'Η αντλία ' || p.pump_no || ' δεν είναι ενεργή');
    end if;
    if p_amount is not null and p_litres is not null or p_amount <= 0 or p_litres <= 0 then
      fail(9, 'Προεπιλογή: ή ευρώ ή λίτρα, πάνω από 0');
    end if;
    if nvl(p_rate, 0.6) <= 0 or nvl(p_rate, 0.6) > 50 or p_target <= 0 then
      fail(9, 'Η ροή: λίτρα το δευτερόλεπτο, πάνω από 0 ως 50· τα λίτρα του ανεφοδιασμού πάνω από 0');
    end if;
    select count(*) into n from mm_fuel_fill where pump_id = p_pump_id and status = 'F';
    if n > 0 then
      fail(7, 'Η αντλία ' || p.pump_no || ' γεμίζει ήδη');
    end if;
    select count(*) into n from mm_fuel_fill_state where pump_id = p_pump_id and state in ('D', 'R');
    if n >= 2 then
      fail(7, 'Η αντλία ' || p.pump_no || ' έχει δύο ανεφοδιασμούς για πληρωμή: πρώτα στο ταμείο');
    end if;
    begin
      select * into z from mm_fuel_nozzle
      where pump_id = p_pump_id and (nozzle_no = p_nozzle_no or p_nozzle_no is null)
      order by nozzle_no fetch first 1 row only;
    exception
      when no_data_found then fail(8, 'Η αντλία ' || p.pump_no || ' δεν έχει ακροφύσιο ' || p_nozzle_no);
    end;
    select f.* into f from mm_fuel f join mm_fuel_tank t on t.item_id = f.item_id where t.id = z.tank_id;
    b := book(z.tank_id);
    if b < 1 then
      fail(8, 'Η δεξαμενή του ακροφυσίου είναι άδεια (στα βιβλία)');
    end if;
    tgt := case when p_amount is not null then round(p_amount / f.price, 3)
                when p_litres is not null then round(p_litres, 3)
                else nvl(round(p_target, 3), round(dbms_random.value(12, 55), 2)) end;
    if p_target is not null and (p_amount is not null or p_litres is not null) then
      tgt := least(tgt, round(p_target, 3));               -- (the car is full before the preset)
    end if;
    tgt := least(tgt, trunc(b, 3));                         -- (the tank runs dry)
    insert into mm_fuel_fill (pump_id, nozzle_id, item_id, price, preset_amount, preset_litres, target, rate)
    values (p_pump_id, z.id, f.item_id, f.price, p_amount, p_litres, tgt, nvl(p_rate, 0.6))
    returning id into v;
    return v;
  end;

  -- ---------------------------------------------------------------------------------------------
  function due(p_fill_id number) return mm_fuel_fill_state%rowtype is
    s mm_fuel_fill_state%rowtype;
    n number;
  begin
    tick;
    select id into n from mm_fuel_fill where id = p_fill_id for update;     -- (locked: one till at a time)
    select * into s from mm_fuel_fill_state where id = p_fill_id;
    if s.state <> 'D' then
      fail(10, 'Ο ανεφοδιασμός ' || p_fill_id || ' ' || case s.state when 'F' then 'γίνεται ακόμα'
           when 'R' then 'είναι ήδη σε απόδειξη' when 'P' then 'έχει πληρωθεί' else 'έχει γραφτεί ως φυγή' end);
    end if;
    return s;
  exception
    when no_data_found then fail(10, 'Δεν υπάρχει ανεφοδιασμός ' || p_fill_id);
  end;

  function to_receipt(p_fill_id number, p_doc_id number) return number is
    s mm_fuel_fill_state%rowtype := due(p_fill_id);
    l number;
  begin
    l := mm_core.add_line(p_doc_id, s.item_id, s.litres, s.price);
    update mm_fuel_fill set doc_line_id = l where id = p_fill_id;
    return l;
  end;

  procedure drive_off(p_fill_id number, p_note varchar2) is
    s mm_fuel_fill_state%rowtype;
  begin
    if trim(p_note) is null then
      fail(9, 'Η φυγή θέλει σημείωση (π.χ. ο αριθμός κυκλοφορίας)');
    end if;
    s := due(p_fill_id);
    update mm_fuel_fill set status = 'O', doc_line_id = null, note = substr(trim(p_note) || ' (' || nvl(sys_context('userenv', 'client_identifier'), user) || ')', 1, 200)
    where id = p_fill_id;
  end;
  function low_check return number is
    told varchar2(1);
    b number;
    n number := 0;
    function l(x number) return varchar2 is
    begin
      return to_char(round(x), 'FM999G999G990', 'nls_numeric_characters='',.''');
    end;
  begin
    for t in (select id, name, min_level, capacity, low_told from mm_fuel_tank where active = 'Y' and min_level > 0) loop
      b := book(t.id);
      if (b < t.min_level) <> (t.low_told = 'Y') then
        begin
          select low_told into told from mm_fuel_tank where id = t.id for update skip locked;
        exception
          when no_data_found then told := null;        -- (locked: the next round)
        end;
        if told = t.low_told then
          n := n + mm_notify.queue('TANK',
                 case when b < t.min_level then '⛽ Χαμηλή δεξαμενή: ' else '✓ Η δεξαμενή γέμισε ξανά: ' end || t.name,
                 'Τώρα ' || l(b) || ' λίτρα (ελάχιστο ' || l(t.min_level) || ', χωράει ' || l(t.capacity) || ')');
          update mm_fuel_tank set low_told = case when b < t.min_level then 'Y' else 'N' end where id = t.id;
        end if;
      end if;
    end loop;
    return n;
  end;
end mm_fuels;
/
