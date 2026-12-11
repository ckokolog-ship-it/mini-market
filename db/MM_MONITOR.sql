-- MM_MONITOR.sql -- the services of the shop watched from one page (#/monitor of the pages): each mm-api
-- (its /api/health: the service and its database), the Forms, the Reports, anything with an address.
-- mm-api asks them every MONITOR_EVERY seconds (MM_SETTING, 60; 0: not at all), one mm-api at a time (the
-- turn: the row MONITOR_TURN of MM_SETTING, skip locked), and writes here what each answered; a change
-- (UP to DOWN, DOWN to UP) is an event. The pages show a manager on every page what is down.
--
-- The kinds of a target: HEALTH (an mm-api: HTTP 200 and "db":"ok" in its answer), HTTP (any answer
-- 200-399). The targets of the lab come at the first install (none there yet); the page changes them.
--
-- The package MM_WATCH (MM_MONITOR is the table). From INSTALL.sql. Errors MM-4xx.

create table if not exists mm_monitor (
  id          number generated always as identity constraint mm_monitor_pk primary key,
  code        varchar2(30)        not null constraint mm_monitor_code_uk unique,
  name        varchar2(100 char)  not null,
  url         varchar2(400)       not null constraint mm_monitor_url_ck check (regexp_like(url, '^https?://[^ ]+$')),
  kind        varchar2(6)         default 'HEALTH' not null constraint mm_monitor_kind_ck check (kind in ('HEALTH', 'HTTP')),
  sort_no     number(4)           default 100 not null,
  active      varchar2(1)         default 'Y' not null constraint mm_monitor_active_ck check (active in ('Y', 'N')),
  -- the last answer: UP, DOWN (null: not asked yet), since when so, when asked, how long (ms), the HTTP
  -- code, what was wrong, which mm-api asked
  state       varchar2(4)         constraint mm_monitor_state_ck check (state in ('UP', 'DOWN')),
  since       date,
  checked_at  date,
  ms          number(6),
  http        number(3),
  error       varchar2(400 char),
  checked_by  varchar2(100 char)
);

-- each change of a target (DOWN, UP), with what was wrong
create table if not exists mm_monitor_event (
  id          number generated always as identity constraint mm_monitor_event_pk primary key,
  monitor_id  number       not null constraint mm_monitor_event_mon_fk references mm_monitor on delete cascade,
  at          date         default sysdate not null,
  state       varchar2(4)  not null constraint mm_monitor_event_state_ck check (state in ('UP', 'DOWN')),
  error       varchar2(400 char)
);
create index if not exists mm_monitor_event_mon_ix on mm_monitor_event (monitor_id, at);

create or replace package mm_watch as
  -- a target new or changed (by its code); MM-401 a code or name empty, MM-402 an address not http(s),
  -- MM-404 a kind not HEALTH or HTTP, active not Y or N
  procedure save(p_code varchar2, p_name varchar2, p_url varchar2, p_kind varchar2 default 'HEALTH',
                 p_sort_no number default 100, p_active varchar2 default 'Y');
  -- a target removed (its events too); MM-403 no such target
  procedure remove(p_code varchar2);
  -- what a target answered (by mm-api): p_ok Y or N; a change of its state is an event
  procedure result(p_code varchar2, p_ok varchar2, p_http number, p_ms number, p_error varchar2, p_by varchar2);
  -- Y when the targets are to be asked again (the last ask older than p_every seconds, a little less:
  -- a turn of a minute is not missed by a second)
  function due(p_every number) return varchar2;
end mm_watch;
/

create or replace package body mm_watch as
  procedure fail(n number, text varchar2) is
  begin
    raise_application_error(-20400 - n, 'MM-' || (400 + n) || ': ' || text);
  end;

  procedure save(p_code varchar2, p_name varchar2, p_url varchar2, p_kind varchar2 default 'HEALTH',
                 p_sort_no number default 100, p_active varchar2 default 'Y') is
    code varchar2(30) := upper(trim(p_code));
  begin
    if code is null or trim(p_name) is null then
      fail(1, 'Ο κωδικός και το όνομα χρειάζονται');
    end if;
    if not regexp_like(trim(p_url), '^https?://[^ ]+$') then
      fail(2, 'Η διεύθυνση: http:// ή https://');
    end if;
    if nvl(p_kind, 'HEALTH') not in ('HEALTH', 'HTTP') or nvl(p_active, 'Y') not in ('Y', 'N') then
      fail(4, 'Είδος HEALTH ή HTTP, ενεργός Y ή N');
    end if;
    merge into mm_monitor m using (select code c from dual) v on (m.code = v.c)
    when matched then update set name = trim(p_name), url = trim(p_url), kind = nvl(p_kind, 'HEALTH'),
                                 sort_no = nvl(p_sort_no, 100), active = nvl(p_active, 'Y')
                                 -- (a new address: its state stays until its next answer, so a DOWN
                                 -- fixed by a right address is an UP in the events)
    when not matched then insert (code, name, url, kind, sort_no, active)
                          values (v.c, trim(p_name), trim(p_url), nvl(p_kind, 'HEALTH'), nvl(p_sort_no, 100), nvl(p_active, 'Y'));
  end;

  procedure remove(p_code varchar2) is
  begin
    delete from mm_monitor where code = upper(trim(p_code));
    if sql%rowcount = 0 then
      fail(3, 'Δεν υπάρχει: ' || p_code);
    end if;
  end;

  procedure result(p_code varchar2, p_ok varchar2, p_http number, p_ms number, p_error varchar2, p_by varchar2) is
    st  varchar2(4) := case when p_ok = 'Y' then 'UP' else 'DOWN' end;
    was varchar2(4);
    id_ number;
  begin
    select id, state into id_, was from mm_monitor where code = p_code for update;
    update mm_monitor set state = st, since = case when was = st then since else sysdate end, checked_at = sysdate,
                          ms = p_ms, http = p_http, error = substr(p_error, 1, 400), checked_by = substr(p_by, 1, 100)
    where id = id_;
    -- an event when it changes (and the first answer, when DOWN: down since it was added)
    if was <> st or (was is null and st = 'DOWN') then
      insert into mm_monitor_event (monitor_id, state, error) values (id_, st, substr(p_error, 1, 400));
    end if;
  exception
    when no_data_found then
      null;                                   -- removed meanwhile
  end;

  function due(p_every number) return varchar2 is
    last date;
  begin
    select max(checked_at) into last from mm_monitor where active = 'Y';
    return case when last is null or last <= sysdate - (p_every - 5) / 86400 then 'Y' else 'N' end;
  end;
end mm_watch;
/

-- the targets of the lab, at the first install (docs/ODIGIES_NEA_EGKATASTASI.md §11); the page changes them
declare
  n number;
begin
  select count(*) into n from mm_monitor;
  if n = 0 then
    mm_watch.save('FORMS1_API', 'mm-api στο forms1', 'http://192.168.178.200:8090/api/health', 'HEALTH', 10);
    mm_watch.save('K3S1_API', 'mm-api στο k3s (k3s1)', 'http://192.168.178.211:8300/api/health', 'HEALTH', 20);
    mm_watch.save('K3S2_API', 'mm-api στο k3s (k3s2)', 'http://192.168.178.212:8300/api/health', 'HEALTH', 21);
    mm_watch.save('K3S3_API', 'mm-api στο k3s (k3s3)', 'http://192.168.178.213:8300/api/health', 'HEALTH', 22);
    mm_watch.save('FORMS1_FORMS', 'Φόρμες στο forms1', 'http://forms1.home.lan:9001/forms/frmservlet?config=mm', 'HTTP', 30);
    mm_watch.save('FORMS1_REPORTS', 'Reports στο forms1', 'http://forms1.home.lan:9012/reports/rwservlet/showjobs', 'HTTP', 40);
    mm_watch.save('WIN_API', 'mm-api στα Windows', 'http://192.168.178.165:8300/api/health', 'HEALTH', 50, 'N');
    commit;
  end if;
end;
/

-- the services added later, there once (on an install of before too), never over what the page changed:
-- esoda-exoda (ee-api, 8600) and ranteuou (rv-api, 8700) in the k3s. Their /api/health asks their database
-- ({"ok":true}, HTTP 200; without it HTTP 500): HTTP
begin
  for t in (select 'EE_API' code, 'Έσοδα-έξοδα (ee-api) στο k3s' name,
                   'http://192.168.178.211:8600/api/health' url, 60 sort_no from dual
            union all
            select 'RV_API', 'Ραντεβού (rv-api) στο k3s', 'http://192.168.178.211:8700/api/health', 61 from dual) loop
    merge into mm_monitor m using (select t.code c from dual) v on (m.code = v.c)
    when not matched then insert (code, name, url, kind, sort_no, active) values (v.c, t.name, t.url, 'HTTP', t.sort_no, 'Y');
  end loop;
  commit;
end;
/
