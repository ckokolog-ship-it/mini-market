-- MM_DEMO_DELIVERIES.sql -- deliveries to show (also on its own, on a database that works already): a vehicle
-- «Βαν demo», ten orders of today in Athens to deliver (their address, their point, some with hours), and a run of
-- the van with four of them; the rest wait in «Διανομές». As the owner, from this folder:
--
--   sqlplus mm/<password>@FREEPDB1 @MM_DEMO_DELIVERIES.sql            (again: the orders of today again)
--   sqlplus mm/<password>@FREEPDB1 @MM_DEMO_DELIVERIES.sql remove     (all of them out: the van, its runs, the orders)
--
-- The orders are named «Demo ...» and reserve two items of the shop each (one piece): the stock does not change,
-- only what is available until they are removed. Windows: set NLS_LANG=GREEK_GREECE.AL32UTF8 first.
set define on
set verify off
set feedback off
set serveroutput on
whenever sqlerror exit failure rollback
set termout off
column 1 new_value 1
select '' "1" from dual where rownum = 0;
column mode_ new_value mode_ noprint
select case when lower('&1') = 'remove' then 'REMOVE' else 'ADD' end mode_ from dual;
set termout on
declare
  mode_ constant varchar2(10) := '&mode_';
  v number;
  r number;
  o number;
  s number;
  k pls_integer := 0;
  type item_t is table of number;
  items item_t;
  procedure out_all is
  begin
    delete from mm_delivery_run where vehicle_id in (select id from mm_vehicle where name = 'Βαν demo');
    delete from mm_vehicle where name = 'Βαν demo';
    delete from mm_reservation where name like 'Demo %' and status = 'O' and doc_id is null;
  end;
begin
  out_all;
  if mode_ = 'REMOVE' then
    commit;
    dbms_output.put_line('== the demo deliveries out');
    return;
  end if;
  select id bulk collect into items from (
    select id from mm_item
    where active = 'Y' and price > 0 and kit = 'N' and serial_tracked = 'N' and is_model = 'N'
    order by id fetch first 2 rows only);
  v := mm_delivery.vehicle_save(null, 'Βαν demo', 'ΔΕΜ1234', null, 8, 'Y');
  r := mm_delivery.new_run(v, trunc(sysdate), 'demo');
  for a in (select * from (values
      ('Demo Παπαδόπουλος', 'Ερμού 10, Σύνταγμα',             37.975700, 23.732000, '10:00', '12:00'),
      ('Demo Γεωργίου',     'Πανεπιστημίου 30, Αθήνα',        37.981000, 23.733000, null,    null),
      ('Demo Νικολάου',     'Δεινοκράτους 40, Κολωνάκι',      37.980000, 23.747000, '11:00', '13:00'),
      ('Demo Ιωάννου',      'Μιχαλακοπούλου 50, Ιλίσια',      37.979000, 23.756000, null,    null),
      ('Demo Δημητρίου',    'Φωκίωνος Νέγρη 20, Κυψέλη',      38.001000, 23.739500, '18:00', '20:00'),
      ('Demo Αθανασίου',    'Πατησίων 76, Αθήνα',             37.992500, 23.731500, null,    null),
      ('Demo Κωνσταντίνου', 'Λεωφ. Αλεξάνδρας 100, Αθήνα',    37.992000, 23.748000, '17:00', '19:00'),
      ('Demo Βασιλείου',    'Ιπποκράτους 120, Νεάπολη',       37.989500, 23.744000, null,    null),
      ('Demo Μιχαηλίδης',   'Βουλιαγμένης 20, Νέος Κόσμος',   37.958000, 23.730000, null,    null),
      ('Demo Αλεξίου',      'Θησέως 5, Καλλιθέα',             37.955000, 23.702000, '19:00', '21:00')
    ) t (name, address, lat, lon, w_from, w_to)) loop
    k := k + 1;
    o := mm_core.new_reservation(a.name, '2100000000', trunc(sysdate), null, 'Παράδοση demo', 'demo');
    for i in 1 .. items.count loop
      mm_core.reserve(o, items(i), 1);
    end loop;
    mm_delivery.set_delivery(o, a.address, a.lat, a.lon, a.w_from, a.w_to);
    if k <= 4 then
      s := mm_delivery.add_stop(r, o);
      mm_delivery.set_eta(s, trunc(sysdate) + (10 + k * 0.5) / 24);
    end if;
  end loop;
  commit;
  dbms_output.put_line('== the demo deliveries: the van «Βαν demo», 10 orders of today (4 in its run): «Διανομές»');
end;
/
set serveroutput off
