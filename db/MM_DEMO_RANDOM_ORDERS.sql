-- MM_DEMO_RANDOM_ORDERS.sql -- random orders to deliver, to try the deliveries with many (also on its own, on a database
-- that works already): 10 to 100 orders of a day, each of a random customer of the shop with 1 to 30 random items, at
-- a random point of Athens (some with hours). They wait in «Προς διανομή» of «Διανομές», for the runs (by hand or
-- «Βέλτιστη διαδρομή»). As the owner, from this folder:
--
--   sqlplus mm/<password>@FREEPDB1 @MM_DEMO_RANDOM_ORDERS.sql              (a random number, 10 .. 100, of today)
--   sqlplus mm/<password>@FREEPDB1 @MM_DEMO_RANDOM_ORDERS.sql 40           (40 orders of today)
--   sqlplus mm/<password>@FREEPDB1 @MM_DEMO_RANDOM_ORDERS.sql 40 1         (40 orders of tomorrow: the days from today)
--   sqlplus mm/<password>@FREEPDB1 @MM_DEMO_RANDOM_ORDERS.sql remove       (all of them out, of every day)
--
-- Again: more of them (the others stay). The orders are named «Demo <customer>» (created by 'demo-random'; without
-- customers in the shop: made-up names) and reserve their items: the stock does not change, only what is available,
-- until they are removed: remove takes out those still open (not delivered, not cancelled), with their stops in runs.
-- The addresses are made up («(επίδειξη)»): streets of Athens with a random number, the point random near them.
-- Windows: set NLS_LANG=GREEK_GREECE.AL32UTF8 first.
set define on
set verify off
set feedback off
set serveroutput on
whenever sqlerror exit failure rollback
set termout off
column 1 new_value 1
column 2 new_value 2
select '' "1", '' "2" from dual where rownum = 0;
column mode_ new_value mode_ noprint
column n_ new_value n_ noprint
column days_ new_value days_ noprint
select case when lower('&1') = 'remove' then 'REMOVE' else 'ADD' end mode_,
       nvl(to_char(to_number(regexp_substr('&1', '^[0-9]+$'))), 'null') n_,
       nvl(to_char(to_number(regexp_substr('&2', '^[0-9]+$'))), '0') days_
from dual;
set termout on
declare
  mode_ constant varchar2(10) := '&mode_';
  n pls_integer := &n_;
  d date := trunc(sysdate) + &days_;
  o number;
  lines pls_integer;
  items_n pls_integer;
  made pls_integer := 0;
  total_lines pls_integer := 0;
  w pls_integer;
  type num_t is table of number;
  type txt_t is table of varchar2(100);
  items num_t;
  units txt_t;
  custs num_t;
  cnames txt_t;
  cphones txt_t;
  idx num_t;
  -- streets of Athens and a point of each (the number random, the point a little away from it)
  type street_t is record (name varchar2(60), lat number, lon number);
  type streets_t is table of street_t;
  streets streets_t := streets_t(
    street_t('Ερμού', 37.976000, 23.729000), street_t('Πανεπιστημίου', 37.980500, 23.733500),
    street_t('Ακαδημίας', 37.980000, 23.736500), street_t('Σταδίου', 37.979000, 23.732000),
    street_t('Πατησίων', 37.993000, 23.731500), street_t('Αχαρνών', 37.998000, 23.727000),
    street_t('Φωκίωνος Νέγρη', 38.001000, 23.739500), street_t('Λεωφ. Αλεξάνδρας', 37.992000, 23.748000),
    street_t('Ιπποκράτους', 37.987500, 23.741500), street_t('Σκουφά', 37.980500, 23.739500),
    street_t('Μιχαλακοπούλου', 37.979000, 23.756000), street_t('Βασ. Σοφίας', 37.976500, 23.744000),
    street_t('Λεωφ. Συγγρού', 37.960000, 23.725000), street_t('Βουλιαγμένης', 37.958000, 23.730000),
    street_t('Θησέως', 37.955000, 23.702000), street_t('Ελευθερίου Βενιζέλου', 37.951000, 23.703500),
    street_t('Αγίου Μελετίου', 38.002000, 23.733000), street_t('Δροσοπούλου', 38.004500, 23.738000),
    street_t('Ευελπίδων', 37.996500, 23.736000), street_t('Τρώων', 37.970500, 23.714500),
    street_t('Ηρακλειδών', 37.973500, 23.713500), street_t('Υμηττού', 37.965500, 23.752000),
    street_t('Φορμίωνος', 37.966000, 23.756500), street_t('Κηφισίας', 37.995000, 23.770000));
  wins txt_t := txt_t('09:00-11:00', '10:00-12:00', '12:00-14:00', '17:00-19:00', '18:00-20:00', '19:00-21:00');
  procedure out_all is
  begin
    delete from mm_delivery_stop where reservation_id in (
      select id from mm_reservation where created_by = 'demo-random' and status = 'O' and doc_id is null);
    delete from mm_reservation where created_by = 'demo-random' and status = 'O' and doc_id is null;
  end;
  function rnd(lo number, hi number) return pls_integer is      -- lo .. hi, each as likely
  begin
    return trunc(dbms_random.value(lo, hi + 1));
  end;
begin
  if mode_ = 'REMOVE' then
    out_all;
    dbms_output.put_line('== the random demo orders out: ' || sql%rowcount);
    commit;
    return;
  end if;
  if d < trunc(sysdate) then
    raise_application_error(-20001, 'the day: today or later');
  end if;
  n := least(greatest(nvl(n, rnd(10, 100)), 1), 500);
  -- the items that can be ordered: active, with a price, not a kit, a model or with serials
  select id, unit bulk collect into items, units from mm_item
  where active = 'Y' and price > 0 and kit = 'N' and serial_tracked = 'N' and is_model = 'N';
  if items.count = 0 then
    raise_application_error(-20001, 'no items to order (active, with a price)');
  end if;
  -- the customers of the shop (the active ones; none: made-up names)
  select id, name, phone bulk collect into custs, cnames, cphones from mm_customer where active = 'Y';
  for k in 1 .. n loop
    declare
      c pls_integer;
      s pls_integer := rnd(1, streets.count);
      name_ varchar2(100);
      phone_ varchar2(20);
      cid number;
    begin
      if custs.count > 0 then
        c := rnd(1, custs.count);
        cid := custs(c);
        name_ := substr('Demo ' || cnames(c), 1, 100);
        phone_ := case when regexp_like(cphones(c), '^[0-9+ ]{5,20}$') then cphones(c) else '2100000000' end;
      else
        name_ := 'Demo Πελάτης ' || k;
        phone_ := '2100000000';
      end if;
      o := mm_core.new_reservation(name_, phone_, d, cid, 'Τυχαία παραγγελία (επίδειξη)', 'demo-random');
      -- 1 .. 30 items, each once (as many as there are)
      items_n := least(rnd(1, 30), items.count);
      idx := num_t();                                            -- (the first items_n of a shuffle)
      idx.extend(items.count);
      for j in 1 .. items.count loop
        idx(j) := j;
      end loop;
      lines := 0;
      for i in 1 .. items_n loop
        declare
          r pls_integer := rnd(i, items.count);
          t number := idx(i);
          j pls_integer;
        begin
          idx(i) := idx(r);
          idx(r) := t;
          j := idx(i);
          mm_core.reserve(o, items(j), case when units(j) = 'PCS' then rnd(1, 3) else round(dbms_random.value(0.2, 2), 3) end);
          lines := lines + 1;
        end;
      end loop;
      w := rnd(1, wins.count * 3);                               -- a third with hours
      mm_delivery.set_delivery(o, streets(s).name || ' ' || rnd(1, 150) || ', Αθήνα (επίδειξη)',
                               round(streets(s).lat + dbms_random.value(-0.003, 0.003), 6),
                               round(streets(s).lon + dbms_random.value(-0.003, 0.003), 6),
                               case when w <= wins.count then substr(wins(w), 1, 5) end,
                               case when w <= wins.count then substr(wins(w), 7, 5) end);
      made := made + 1;
      total_lines := total_lines + lines;
    end;
  end loop;
  commit;
  dbms_output.put_line('== the random demo orders: ' || made || ' of ' || to_char(d, 'DD/MM/YYYY') || ', '
                       || total_lines || ' lines (' || custs.count || ' customers, ' || items.count
                       || ' items): «Διανομές», «Προς διανομή»');
end;
/
set serveroutput off
