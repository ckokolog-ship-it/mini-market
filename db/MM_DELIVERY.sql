-- MM_DELIVERY.sql -- the deliveries: the vehicles, the address of an order, the runs of a day, their stops in
-- the order of the route, the driver on the road. Every rule is here: the web pages, the phone of the driver
-- (through the REST layer) and any form call the same procedures.
--
-- No COMMIT inside: the caller commits. Errors: raise_application_error -20201 .. -20209, the text in Greek,
-- the code first ("MM-203: ..."), as MM_CORE:
--   MM-201 a vehicle            MM-202 the address of an order     MM-203 a run
--   MM-204 a stop of a run      MM-205 the driver on the road     MM-206 the settings of the routes
-- (P_USER: who calls, its username; given, it must be the driver of the vehicle: the phone of the driver.
-- Null: the shop, its rights checked before, by the REST layer.)

create or replace package mm_delivery as

  -- a vehicle new (p_id null) or changed: its name, plate, driver (a user of the shop), how many orders a
  -- run takes at most, active
  function vehicle_save(p_id number, p_name varchar2, p_plate varchar2, p_driver varchar2,
                        p_capacity number, p_active varchar2) return number;

  -- an order to deliver: its address, its point on the map, its window (HH:MI, both or none); an empty
  -- address: no delivery (picked up at the shop) -- not while it is in a run that waits for it
  procedure set_delivery(p_res_id number, p_address varchar2, p_lat number, p_lon number,
                         p_from varchar2 default null, p_to varchar2 default null, p_token varchar2 default null);

  -- a run of a vehicle on a day (today or later); out again while planned (its stops with it)
  function new_run(p_vehicle_id number, p_date date, p_created_by varchar2 default null) return number;
  procedure cancel_run(p_run_id number);

  -- an order into a planned run (its last stop): an order of that day, to deliver, not cancelled, not in
  -- another run that waits for it or delivered it, as many as the vehicle takes; a stop out of it
  function add_stop(p_run_id number, p_res_id number) return number;
  procedure remove_stop(p_stop_id number);

  -- the order of the stops (the route): their ids in that order, all of them, separated by commas; the
  -- length of the route (km) and its time (minutes), when known; the ETA of a stop
  procedure set_order(p_run_id number, p_stops varchar2, p_km number default null, p_minutes number default null);
  procedure set_eta(p_stop_id number, p_eta date);

  -- on the road: the run started (a vehicle one at a time), a stop delivered (D) or failed (F) with a
  -- note; the last one done: the run done
  procedure start_run(p_run_id number, p_user varchar2 default null);
  procedure stop_done(p_stop_id number, p_status varchar2, p_note varchar2 default null,
                      p_user varchar2 default null);

  -- the settings of the routes (MM_SETTING): where the vehicles start and end (the shop: DEPOT_LAT, DEPOT_LON), the
  -- time a run starts (DELIVERY_START, HH:MI; today: not before now) and the minutes at each stop (DELIVERY_SERVICE)
  procedure set_routing(p_lat number, p_lon number, p_start varchar2, p_service number);

  -- the route of a run on the roads (an encoded polyline: the best routes), after its order (set_order: gone)
  procedure set_geometry(p_run_id number, p_geometry clob);

  -- where the vehicle of a run on the road is now (the phone of its driver; the shop: a simulation)
  procedure set_position(p_run_id number, p_lat number, p_lon number, p_user varchar2 default null);

  -- the address of the page of the customers on the internet (TRACK_URL: https://..., e.g. Tailscale Funnel); null:
  -- the links of the orders by the address of this server
  procedure set_track_url(p_url varchar2);

end mm_delivery;
/

create or replace package body mm_delivery as

  procedure fail(p_no pls_integer, p_text varchar2) is
  begin
    raise_application_error(-20200 - p_no, 'MM-' || to_char(200 + p_no) || ': ' || p_text);
  end;

  function hhmi_ok(p varchar2) return boolean is
  begin
    return regexp_like(p, '^([01][0-9]|2[0-3]):[0-5][0-9]$');
  end;

  -- the run locked, for a change
  function run_(p_run_id number) return mm_delivery_run%rowtype is
    r mm_delivery_run%rowtype;
  begin
    select * into r from mm_delivery_run where id = p_run_id for update;
    return r;
  exception
    when no_data_found then
      fail(3, 'Δεν υπάρχει δρομολόγιο ' || p_run_id);
  end;

  function planned_(p_run_id number) return mm_delivery_run%rowtype is
    r mm_delivery_run%rowtype := run_(p_run_id);
  begin
    if r.status <> 'P' then
      fail(3, 'Το δρομολόγιο ' || p_run_id || ' έχει ξεκινήσει: δεν αλλάζει');
    end if;
    return r;
  end;

  -- the driver of the run, when the phone calls
  procedure driver_(r mm_delivery_run%rowtype, p_user varchar2) is
    d mm_vehicle.driver%type;
  begin
    if p_user is null then
      return;
    end if;
    select driver into d from mm_vehicle where id = r.vehicle_id;
    if d is null or lower(d) <> lower(p_user) then
      fail(5, 'Το δρομολόγιο ' || r.id || ' δεν είναι δικό σας');
    end if;
  end;

  function vehicle_save(p_id number, p_name varchar2, p_plate varchar2, p_driver varchar2,
                        p_capacity number, p_active varchar2) return number is
    v number := p_id;
    n number;
  begin
    if trim(p_name) is null then
      fail(1, 'Το αυτοκίνητο θέλει όνομα');
    elsif length(trim(p_name)) > 40 then
      fail(1, 'Το όνομα του αυτοκινήτου: ως 40 χαρακτήρες');
    elsif length(trim(p_plate)) > 10 then
      fail(1, 'Η πινακίδα: ως 10 χαρακτήρες');
    elsif p_capacity is not null and (p_capacity <> trunc(p_capacity) or p_capacity not between 1 and 200) then
      fail(1, 'Παραγγελίες ανά δρομολόγιο: 1 ως 200');
    elsif nvl(p_active, 'Y') not in ('Y', 'N') then
      fail(1, 'Ενεργό: Y ή N');
    end if;
    if p_driver is not null then
      select count(*) into n from mm_user where username = lower(trim(p_driver)) and active = 'Y';
      if n = 0 then
        fail(1, 'Δεν υπάρχει ενεργός χρήστης ' || p_driver);
      end if;
    end if;
    select count(*) into n from mm_vehicle where upper(name) = upper(trim(p_name)) and id <> nvl(p_id, -1);
    if n > 0 then
      fail(1, 'Υπάρχει ήδη αυτοκίνητο ' || trim(p_name));
    end if;
    if v is null then
      insert into mm_vehicle (name, plate, driver, capacity, active)
      values (trim(p_name), upper(trim(p_plate)), lower(trim(p_driver)), nvl(p_capacity, 20), nvl(p_active, 'Y'))
      returning id into v;
    else
      update mm_vehicle set name = trim(p_name), plate = upper(trim(p_plate)), driver = lower(trim(p_driver)),
                            capacity = nvl(p_capacity, capacity), active = nvl(p_active, active)
      where id = v;
      if sql%rowcount = 0 then
        fail(1, 'Δεν υπάρχει αυτοκίνητο ' || v);
      end if;
    end if;
    return v;
  end;

  procedure set_delivery(p_res_id number, p_address varchar2, p_lat number, p_lon number,
                         p_from varchar2 default null, p_to varchar2 default null, p_token varchar2 default null) is
    r mm_reservation%rowtype;
    n number;
  begin
    begin
      select * into r from mm_reservation where id = p_res_id for update;
    exception
      when no_data_found then
        fail(2, 'Δεν υπάρχει παραγγελία ' || p_res_id);
    end;
    if r.status = 'C' then
      fail(2, 'Η παραγγελία ' || p_res_id || ' έχει ακυρωθεί');
    end if;
    -- in a run that waits for it, or delivered: as it is
    select count(*) into n from mm_delivery_stop s join mm_delivery_run u on u.id = s.run_id
    where s.reservation_id = p_res_id and (s.status = 'D' or (s.status = 'P' and u.status in ('P', 'S')));
    if n > 0 then
      fail(2, 'Η παραγγελία ' || p_res_id || ' είναι σε δρομολόγιο: πρώτα έξω από αυτό');
    end if;
    if trim(p_address) is null then
      update mm_reservation set delivery = 'N', address = null, lat = null, lon = null,
                                window_from = null, window_to = null
      where id = p_res_id;
      return;
    end if;
    if length(trim(p_address)) > 200 then
      fail(2, 'Η διεύθυνση: ως 200 χαρακτήρες');
    elsif p_lat is null or p_lon is null then
      fail(2, 'Η διεύθυνση θέλει το σημείο της στον χάρτη');
    elsif p_lat not between -90 and 90 or p_lon not between -180 and 180 then
      fail(2, 'Το σημείο: πλάτος -90 ως 90, μήκος -180 ως 180');
    elsif (p_from is null) <> (p_to is null) then
      fail(2, 'Το διάστημα της παράδοσης: και τα δύο (από, ως) ή κανένα');
    elsif p_from is not null and not (hhmi_ok(p_from) and hhmi_ok(p_to)) then
      fail(2, 'Οι ώρες της παράδοσης: ΩΩ:ΛΛ, π.χ. 18:00');
    elsif p_from >= p_to then
      fail(2, 'Το διάστημα της παράδοσης: το «από» πριν από το «ως»');
    end if;
    -- its link for the customer, once (the REST layer gives a random one; else, e.g. a demo: dbms_random)
    update mm_reservation set delivery = 'Y', address = trim(p_address), lat = round(p_lat, 6), lon = round(p_lon, 6),
                              window_from = p_from, window_to = p_to,
                              track_token = nvl(track_token, nvl(p_token, lower(dbms_random.string('X', 40))))
    where id = p_res_id;
  end;

  function new_run(p_vehicle_id number, p_date date, p_created_by varchar2 default null) return number is
    a varchar2(1);
    v number;
  begin
    begin
      select active into a from mm_vehicle where id = p_vehicle_id;
    exception
      when no_data_found then
        fail(3, 'Δεν υπάρχει αυτοκίνητο ' || p_vehicle_id);
    end;
    if a <> 'Y' then
      fail(3, 'Το αυτοκίνητο ' || p_vehicle_id || ' δεν είναι ενεργό');
    elsif p_date is null or trunc(p_date) < trunc(sysdate) then
      fail(3, 'Το δρομολόγιο: για σήμερα ή αργότερα');
    end if;
    insert into mm_delivery_run (vehicle_id, run_date, created_by)
    values (p_vehicle_id, trunc(p_date), p_created_by) returning id into v;
    return v;
  end;

  procedure cancel_run(p_run_id number) is
    r mm_delivery_run%rowtype := planned_(p_run_id);
  begin
    delete from mm_delivery_run where id = r.id;
  end;

  function add_stop(p_run_id number, p_res_id number) return number is
    r mm_delivery_run%rowtype := planned_(p_run_id);
    o mm_reservation%rowtype;
    n number;
    cap number;
    v number;
  begin
    begin
      select * into o from mm_reservation where id = p_res_id for update;
    exception
      when no_data_found then
        fail(4, 'Δεν υπάρχει παραγγελία ' || p_res_id);
    end;
    if o.status = 'C' then
      fail(4, 'Η παραγγελία ' || p_res_id || ' έχει ακυρωθεί');
    elsif o.delivery <> 'Y' or o.lat is null then
      fail(4, 'Η παραγγελία ' || p_res_id || ' δεν έχει διεύθυνση για παράδοση');
    elsif o.pickup_date <> r.run_date then
      fail(4, 'Η παραγγελία ' || p_res_id || ' είναι για ' || to_char(o.pickup_date, 'DD/MM/YYYY')
              || ', το δρομολόγιο για ' || to_char(r.run_date, 'DD/MM/YYYY'));
    end if;
    select count(*) into n from mm_delivery_stop s join mm_delivery_run u on u.id = s.run_id
    where s.reservation_id = p_res_id and (s.status = 'D' or (s.status = 'P' and u.status in ('P', 'S')));
    if n > 0 then
      fail(4, 'Η παραγγελία ' || p_res_id || ' είναι ήδη σε δρομολόγιο');
    end if;
    select capacity into cap from mm_vehicle where id = r.vehicle_id;
    select count(*), nvl(max(seq), 0) into n, v from mm_delivery_stop where run_id = r.id;
    if n >= cap then
      fail(4, 'Το αυτοκίνητο παίρνει ως ' || cap || ' παραγγελίες ανά δρομολόγιο');
    end if;
    -- (a stop failed before, in this run: again)
    delete from mm_delivery_stop where run_id = r.id and reservation_id = p_res_id;
    insert into mm_delivery_stop (run_id, reservation_id, seq) values (r.id, p_res_id, v + 1) returning id into v;
    update mm_delivery_run set km = null, minutes = null, geometry = null where id = r.id;     -- the route: to find again
    return v;
  end;

  procedure remove_stop(p_stop_id number) is
    rid number;
    r mm_delivery_run%rowtype;
  begin
    select run_id into rid from mm_delivery_stop where id = p_stop_id;
    r := planned_(rid);
    delete from mm_delivery_stop where id = p_stop_id;
    update mm_delivery_run set km = null, minutes = null, geometry = null where id = r.id;
  exception
    when no_data_found then
      fail(4, 'Δεν υπάρχει στάση ' || p_stop_id);
  end;

  procedure set_order(p_run_id number, p_stops varchar2, p_km number default null, p_minutes number default null) is
    r mm_delivery_run%rowtype := planned_(p_run_id);
    type ids_t is table of number;
    type seen_t is table of boolean index by pls_integer;
    ids ids_t := ids_t();
    seen seen_t;
    n number;
    s varchar2(40);
  begin
    for k in 1 .. nvl(regexp_count(p_stops, '[^,]+'), 0) loop
      s := trim(regexp_substr(p_stops, '[^,]+', 1, k));
      if not regexp_like(s, '^[0-9]{1,9}$') then
        fail(4, 'Η σειρά των στάσεων: οι αριθμοί τους, χωρισμένοι με κόμμα');
      end if;
      ids.extend;
      ids(ids.count) := to_number(s);
      seen(to_number(s)) := true;
    end loop;
    select count(*) into n from mm_delivery_stop where run_id = r.id;
    if ids.count <> n or seen.count <> n then
      fail(4, 'Η σειρά των στάσεων: όλες οι στάσεις του δρομολογίου, από μία φορά');
    end if;
    for k in 1 .. ids.count loop
      update mm_delivery_stop set seq = k where id = ids(k) and run_id = r.id;
      if sql%rowcount = 0 then
        fail(4, 'Η στάση ' || ids(k) || ' δεν είναι του δρομολογίου ' || r.id);
      end if;
    end loop;
    if p_km < 0 or p_minutes < 0 then
      fail(4, 'Το μήκος και ο χρόνος της διαδρομής: όχι αρνητικά');
    end if;
    update mm_delivery_run set km = round(p_km, 1), minutes = round(p_minutes), geometry = null where id = r.id;
  end;

  procedure set_eta(p_stop_id number, p_eta date) is
    rid number;
    r mm_delivery_run%rowtype;
  begin
    select run_id into rid from mm_delivery_stop where id = p_stop_id;
    r := run_(rid);
    if r.status = 'D' then
      fail(4, 'Το δρομολόγιο ' || r.id || ' έχει τελειώσει');
    end if;
    update mm_delivery_stop set eta = p_eta where id = p_stop_id;
  exception
    when no_data_found then
      fail(4, 'Δεν υπάρχει στάση ' || p_stop_id);
  end;

  procedure start_run(p_run_id number, p_user varchar2 default null) is
    r mm_delivery_run%rowtype := run_(p_run_id);
    n number;
  begin
    driver_(r, p_user);
    if r.status <> 'P' then
      fail(5, 'Το δρομολόγιο ' || r.id || ' έχει ήδη ξεκινήσει');
    end if;
    select count(*) into n from mm_delivery_stop where run_id = r.id;
    if n = 0 then
      fail(5, 'Το δρομολόγιο ' || r.id || ' δεν έχει στάσεις');
    end if;
    select count(*) into n from mm_delivery_run where vehicle_id = r.vehicle_id and status = 'S';
    if n > 0 then
      fail(5, 'Το αυτοκίνητο είναι ήδη στον δρόμο: πρώτα το άλλο δρομολόγιο');
    end if;
    update mm_delivery_run set status = 'S', started_at = sysdate where id = r.id;
  end;

  procedure stop_done(p_stop_id number, p_status varchar2, p_note varchar2 default null,
                      p_user varchar2 default null) is
    s mm_delivery_stop%rowtype;
    r mm_delivery_run%rowtype;
    n number;
  begin
    begin
      select * into s from mm_delivery_stop where id = p_stop_id;
    exception
      when no_data_found then
        fail(5, 'Δεν υπάρχει στάση ' || p_stop_id);
    end;
    r := run_(s.run_id);
    driver_(r, p_user);
    if r.status <> 'S' then
      fail(5, 'Το δρομολόγιο ' || r.id || ' δεν είναι στον δρόμο');
    elsif s.status <> 'P' then
      fail(5, 'Η στάση ' || p_stop_id || ' έχει ήδη σημειωθεί');
    elsif nvl(p_status, '-') not in ('D', 'F') then
      fail(5, 'Η στάση: D (παραδόθηκε) ή F (δεν παραδόθηκε)');
    elsif p_status = 'F' and trim(p_note) is null then
      fail(5, 'Γιατί δεν παραδόθηκε; Μια σημείωση');
    end if;
    update mm_delivery_stop set status = p_status, done_at = sysdate, note = substr(trim(p_note), 1, 200)
    where id = p_stop_id;
    select count(*) into n from mm_delivery_stop where run_id = r.id and status = 'P';
    if n = 0 then
      update mm_delivery_run set status = 'D', finished_at = sysdate where id = r.id;
    end if;
  end;

  procedure set_geometry(p_run_id number, p_geometry clob) is
    r mm_delivery_run%rowtype := planned_(p_run_id);
  begin
    update mm_delivery_run set geometry = p_geometry where id = r.id;
  end;

  procedure set_position(p_run_id number, p_lat number, p_lon number, p_user varchar2 default null) is
    r mm_delivery_run%rowtype := run_(p_run_id);
  begin
    driver_(r, p_user);
    if r.status <> 'S' then
      fail(5, 'Το δρομολόγιο ' || r.id || ' δεν είναι στον δρόμο');
    elsif p_lat is null or p_lon is null or p_lat not between -90 and 90 or p_lon not between -180 and 180 then
      fail(5, 'Η θέση: πλάτος -90 ως 90, μήκος -180 ως 180');
    end if;
    update mm_delivery_run set pos_lat = round(p_lat, 6), pos_lon = round(p_lon, 6), pos_at = sysdate where id = r.id;
  end;

  procedure set_track_url(p_url varchar2) is
    u varchar2(200) := rtrim(trim(p_url), '/');
  begin
    if u is not null and not regexp_like(u, '^https://[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?$') then
      fail(6, 'Η δημόσια διεύθυνση: https://όνομα, π.χ. https://track.tail1234.ts.net');
    end if;
    merge into mm_setting s using (select 'TRACK_URL' name from dual) x on (s.name = x.name)
    when matched then update set s.value = u
    when not matched then insert (name, value) values ('TRACK_URL', u);
  end;

  procedure set_routing(p_lat number, p_lon number, p_start varchar2, p_service number) is
    procedure put(n varchar2, v varchar2) is
    begin
      merge into mm_setting s using (select n name from dual) x on (s.name = x.name)
      when matched then update set s.value = v
      when not matched then insert (name, value) values (n, v);
    end;
  begin
    if p_lat is null or p_lon is null or p_lat not between -90 and 90 or p_lon not between -180 and 180 then
      fail(6, 'Η αφετηρία: το σημείο του μαγαζιού στον χάρτη');
    elsif p_start is not null and not hhmi_ok(p_start) then
      fail(6, 'Η ώρα έναρξης: ΩΩ:ΛΛ, π.χ. 09:00');
    elsif p_service is not null and (p_service <> trunc(p_service) or p_service not between 0 and 60) then
      fail(6, 'Τα λεπτά σε κάθε στάση: 0 ως 60');
    end if;
    put('DEPOT_LAT', to_char(round(p_lat, 6), 'TM9', 'NLS_NUMERIC_CHARACTERS=''.,'''));
    put('DEPOT_LON', to_char(round(p_lon, 6), 'TM9', 'NLS_NUMERIC_CHARACTERS=''.,'''));
    put('DELIVERY_START', nvl(p_start, '09:00'));
    put('DELIVERY_SERVICE', to_char(nvl(p_service, 3)));
  end;

end mm_delivery;
/
