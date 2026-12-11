-- MM_NOTIFY.sql -- the notifications out of the pages (ειδοποιήσεις): a service down or up again (the events
-- of MM_MONITOR_EVENT), the backup failed or too old (MM_BACKUP_STATE), a tank of fuel below its minimum
-- or above it again (TANK: mm_fuels.low_check, MM_FUEL.sql), sent to a phone (ntfy: its topic,
-- e.g. https://ntfy.sh/<a topic of the shop>, or a server of ntfy of the shop) or to any web hook (a JSON
-- POST). The pages show the same only to whoever is looking at them; these find the manager anywhere.
--
-- The channels (MM_NOTIFY_CHANNEL): each with its address and what it wants (DOWN: services down, UP: up
-- again, BACKUP: the backup, TANK: the tanks of fuel). What is to be sent (MM_NOTIFY_OUTBOX): a row for each channel, written here
-- (a trigger on MM_MONITOR_EVENT; mm_notify.backup_check), sent by mm-api (Notify.java: the mm-api of the
-- turn of the monitor, after each round), up to 5 tries.
--
-- The package MM_NOTIFY. From INSTALL.sql, after MM_MONITOR. Errors MM-54x.

create table if not exists mm_notify_channel (
  id          number generated always as identity constraint mm_notify_channel_pk primary key,
  code        varchar2(30)        not null constraint mm_notify_channel_code_uk unique,
  name        varchar2(100 char)  not null,
  kind        varchar2(7)         default 'NTFY' not null constraint mm_notify_channel_kind_ck check (kind in ('NTFY', 'WEBHOOK')),
  url         varchar2(400)       not null constraint mm_notify_channel_url_ck check (regexp_like(url, '^https?://[^ ]+$')),
  events      varchar2(30)        default 'DOWN,UP,BACKUP,TANK' not null,
  active      varchar2(1)         default 'Y' not null constraint mm_notify_channel_active_ck check (active in ('Y', 'N'))
);

create table if not exists mm_notify_outbox (
  id          number generated always as identity constraint mm_notify_outbox_pk primary key,
  channel_id  number              not null constraint mm_notify_outbox_ch_fk references mm_notify_channel on delete cascade,
  at          date                default sysdate not null,
  event       varchar2(10)        not null constraint mm_notify_outbox_event_ck check (event in ('DOWN', 'UP', 'BACKUP', 'TANK', 'TEST')),
  title       varchar2(200 char)  not null,
  body        varchar2(1000 char),
  -- P: to be sent, S: sent, F: failed (5 tries)
  status      varchar2(1)         default 'P' not null constraint mm_notify_outbox_status_ck check (status in ('P', 'S', 'F')),
  tries       number(2)           default 0 not null,
  sent_at     date,
  error       varchar2(400 char)
);
create index if not exists mm_notify_outbox_st_ix on mm_notify_outbox (status, id);

-- the event TANK (a tank of fuel low, full enough again) on a database of before it
declare
  n number;
begin
  select count(*) into n from user_constraints
  where table_name = 'MM_NOTIFY_OUTBOX' and constraint_name = 'MM_NOTIFY_OUTBOX_EVENT_CK' and search_condition_vc like '%TANK%';
  if n = 0 then
    execute immediate 'alter table mm_notify_outbox drop constraint mm_notify_outbox_event_ck';
    execute immediate q'[alter table mm_notify_outbox add constraint mm_notify_outbox_event_ck
      check (event in ('DOWN', 'UP', 'BACKUP', 'TANK', 'TEST'))]';
    -- (the channels that wanted all there was then: the tanks too)
    execute immediate q'[update mm_notify_channel set events = 'DOWN,UP,BACKUP,TANK' where events = 'DOWN,UP,BACKUP']';
    commit;
  end if;
  execute immediate q'[alter table mm_notify_channel modify (events default 'DOWN,UP,BACKUP,TANK')]';
end;
/

create or replace package mm_notify as
  -- a channel: new or changed (by its code). MM-541 no code or name, MM-542 a wrong kind or address,
  -- MM-543 events: DOWN, UP, BACKUP, TANK
  procedure save(p_code varchar2, p_name varchar2, p_kind varchar2, p_url varchar2,
                 p_events varchar2 default 'DOWN,UP,BACKUP,TANK', p_active varchar2 default 'Y');
  procedure remove(p_code varchar2);
  -- a notification to each active channel that wants the event (TEST: only to p_code); how many
  function queue(p_event varchar2, p_title varchar2, p_body varchar2 default null, p_code varchar2 default null) return number;
  -- the backup: a notification when its state changes to FAILED, OLD or NEVER, and when OK again (the last
  -- state told: the setting NOTIFY_BACKUP_STATE); how many
  function backup_check return number;
  -- what mm-api sent: ok (Y/N), what was wrong
  procedure sent(p_id number, p_ok varchar2, p_error varchar2 default null);
end mm_notify;
/

create or replace package body mm_notify as
  procedure fail(n number, text varchar2) is
  begin
    raise_application_error(-20540 - n, 'MM-' || (540 + n) || ': ' || text);
  end;

  procedure save(p_code varchar2, p_name varchar2, p_kind varchar2, p_url varchar2,
                 p_events varchar2 default 'DOWN,UP,BACKUP,TANK', p_active varchar2 default 'Y') is
    c varchar2(30) := upper(trim(p_code));
    k varchar2(7) := upper(trim(p_kind));
    e varchar2(30) := upper(replace(p_events, ' '));
  begin
    if c is null or trim(p_name) is null then
      fail(1, 'Το κανάλι θέλει κωδικό και όνομα');
    end if;
    if k not in ('NTFY', 'WEBHOOK') or not regexp_like(trim(p_url), '^https?://[^ ]+$') then
      fail(2, 'Είδος NTFY ή WEBHOOK, διεύθυνση http(s)://…');
    end if;
    if e is null or not regexp_like(e, '^(DOWN|UP|BACKUP|TANK)(,(DOWN|UP|BACKUP|TANK))*$') then
      fail(3, 'Τι θα στέλνει: DOWN, UP, BACKUP, TANK (με κόμματα)');
    end if;
    merge into mm_notify_channel x using (select c code from dual) v on (x.code = v.code)
    when matched then update set name = trim(p_name), kind = k, url = trim(p_url), events = e, active = nvl(p_active, 'Y')
    when not matched then insert (code, name, kind, url, events, active) values (c, trim(p_name), k, trim(p_url), e, nvl(p_active, 'Y'));
  end;

  procedure remove(p_code varchar2) is
  begin
    delete from mm_notify_channel where code = upper(trim(p_code));
    if sql%rowcount = 0 then
      fail(4, 'Δεν υπάρχει κανάλι ' || p_code);
    end if;
  end;

  function queue(p_event varchar2, p_title varchar2, p_body varchar2 default null, p_code varchar2 default null) return number is
    n number := 0;
  begin
    for c in (select id from mm_notify_channel
              where active = 'Y'
                and (p_event = 'TEST' and code = upper(p_code)
                     or p_event <> 'TEST' and instr(',' || events || ',', ',' || p_event || ',') > 0)) loop
      insert into mm_notify_outbox (channel_id, event, title, body)
      values (c.id, p_event, substr(p_title, 1, 200), substr(p_body, 1, 1000));
      n := n + 1;
    end loop;
    return n;
  end;

  function backup_check return number is
    st varchar2(10);
    err varchar2(400);
    ok_at date;
    told varchar2(10);
    n number := 0;
  begin
    begin
      select state, error, ok_at into st, err, ok_at from mm_backup_state;
    exception
      when no_data_found then return 0;
    end;
    select max(value) into told from mm_setting where name = 'NOTIFY_BACKUP_STATE';
    -- (NEVER at the first install of a shop: not told until a backup was made once, or it failed)
    if st = nvl(told, case when st = 'NEVER' then 'NEVER' else 'OK' end) then
      return 0;
    end if;
    if st <> 'OK' or told is not null then
      n := queue('BACKUP',
                 case st when 'OK' then 'Το backup της βάσης έγινε ξανά'
                         when 'FAILED' then 'Απέτυχε το backup της βάσης'
                         when 'OLD' then 'Το backup της βάσης είναι παλιό'
                         else 'Δεν έχει γίνει backup της βάσης' end,
                 case st when 'FAILED' then err
                         when 'OLD' then 'Το τελευταίο: ' || to_char(ok_at, 'DD/MM/YYYY HH24:MI')
                         when 'OK' then 'Στις ' || to_char(ok_at, 'DD/MM/YYYY HH24:MI') end);
    end if;
    merge into mm_setting s using (select 'NOTIFY_BACKUP_STATE' name from dual) v on (s.name = v.name)
    when matched then update set value = st
    when not matched then insert (name, value) values (v.name, st);
    return n;
  end;

  procedure sent(p_id number, p_ok varchar2, p_error varchar2 default null) is
  begin
    update mm_notify_outbox
    set tries = tries + 1,
        status = case when p_ok = 'Y' then 'S' when tries + 1 >= 5 then 'F' else 'P' end,
        sent_at = case when p_ok = 'Y' then sysdate end,
        error = case when p_ok = 'Y' then null else substr(p_error, 1, 400) end
    where id = p_id;
  end;
end mm_notify;
/

-- a service down, up again: to the channels that want it
create or replace trigger mm_monitor_event_notify
after insert on mm_monitor_event
for each row
declare
  nm varchar2(100 char);
  n number;
begin
  select name into nm from mm_monitor where id = :new.monitor_id;
  n := mm_notify.queue(:new.state,
                       case :new.state when 'DOWN' then '✕ Δεν απαντά: ' else '✓ Απαντά ξανά: ' end || nm,
                       :new.error);
end;
/
