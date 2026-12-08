-- MM_SHIFT.sql -- the shifts of the cashiers (βάρδιες): who is at a register, from when to when, within its Z.
--
-- (Its bounds: the ids of the cash moves and the documents of the register, not the time: two at the same
-- second are not in two shifts.)
-- A shift starts with the cash the cashier counts in the drawer, and ends with the cash counted again: what it
-- should be (the start, plus the cash of the sales and refunds, the cash in and out of the register in the
-- shift) and the difference. One shift open at a register; a Z closed: its open shift ends with it (not
-- counted). The receipts of a shift: those of its register and Z posted by its cashier while it was open.
-- The report (MM_SHIFT_REPORT): each shift with its receipts, sales, cash and card, its difference.
--
-- The package MM_SHIFTS (not MM_SHIFT: the name of the table). From INSTALL.sql, after MM_AUDIT. Errors MM-53x.

create table if not exists mm_shift (
  id            number generated always as identity constraint mm_shift_pk primary key,
  register_id   number         not null constraint mm_shift_register_fk references mm_register,
  z_id          number         not null constraint mm_shift_z_fk references mm_z,
  username      varchar2(100 char) not null,
  started_at    date           default sysdate not null,
  ended_at      date,
  start_cash    number(12, 2)  default 0 not null constraint mm_shift_start_ck check (start_cash >= 0),
  end_cash      number(12, 2)  constraint mm_shift_end_ck check (end_cash >= 0),
  expected_cash number(12, 2),
  status        varchar2(1)    default 'O' not null constraint mm_shift_status_ck check (status in ('O', 'C')),
  ended_by      varchar2(100 char),
  note          varchar2(200 char),
  -- its bounds (not by the second): the last cash move and document of the register before it, at its end
  first_move_id number         default 0 not null,
  last_move_id  number,
  first_doc_id  number         default 0 not null,
  last_doc_id   number,
  constraint mm_shift_closed_ck check (status = 'O' and ended_at is null or status = 'C' and ended_at >= started_at)
);
-- one shift open at a register
create unique index if not exists mm_shift_open_uk on mm_shift (case when status = 'O' then register_id end);
create index if not exists mm_shift_z_ix on mm_shift (z_id);
create index if not exists mm_shift_user_ix on mm_shift (username, started_at);

create or replace package mm_shifts as
  -- a shift at a register (with an open Z) for the user of the session; the cash counted in the drawer.
  -- MM-531 no open Z, MM-532 another shift open there
  function start_shift(p_register_id number, p_start_cash number default 0) return number;
  -- the open shift of a register ended: the cash counted (null: not counted); the id. MM-533 none open
  function end_shift(p_register_id number, p_end_cash number, p_note varchar2 default null) return number;
  -- what the drawer should have now (an open shift) or at its end
  function expected(p_shift_id number) return number;
  -- the open shift of a register (null: none)
  function open_shift_of(p_register_id number) return number;
end mm_shifts;
/

create or replace package body mm_shifts as
  procedure fail(n number, text varchar2) is
  begin
    raise_application_error(-20530 - n, 'MM-' || (530 + n) || ': ' || text);
  end;

  function open_shift_of(p_register_id number) return number is
    v number;
  begin
    select max(id) into v from mm_shift where register_id = p_register_id and status = 'O';
    return v;
  end;

  -- the drawer: the start, the cash moves of the register in the shift up to the move p_until (null: now)
  function drawer(p_shift_id number, p_until number) return number is
    s mm_shift%rowtype;
    v number;
  begin
    select * into s from mm_shift where id = p_shift_id;
    select s.start_cash + nvl(sum(amount), 0) into v from mm_cash_move
    where register_id = s.register_id and z_id = s.z_id and payment = 'CASH' and kind <> 'OPEN'
      and id > s.first_move_id and id <= nvl(p_until, id);
    return v;
  end;

  function expected(p_shift_id number) return number is
    t number;
  begin
    select last_move_id into t from mm_shift where id = p_shift_id;
    return drawer(p_shift_id, t);
  end;

  function last_move(p_register_id number) return number is
    v number;
  begin
    select nvl(max(id), 0) into v from mm_cash_move where register_id = p_register_id;
    return v;
  end;

  function last_doc(p_register_id number) return number is
    v number;
  begin
    select nvl(max(id), 0) into v from mm_doc where register_id = p_register_id;
    return v;
  end;

  function start_shift(p_register_id number, p_start_cash number default 0) return number is
    z number;
    o number;
    by_ varchar2(100) := mm_audit.who;
    v number;
    w varchar2(100);
    lm number;
    ld number;
  begin
    if nvl(p_start_cash, 0) < 0 then
      fail(4, 'Τα μετρητά στο συρτάρι δεν μπορεί να είναι αρνητικά');
    end if;
    -- the register locked: two starts at once wait for each other
    begin
      select id into o from mm_register where id = p_register_id for update;
    exception
      when no_data_found then fail(1, 'Δεν υπάρχει ταμείο ' || p_register_id);
    end;
    z := mm_core.open_z_of(p_register_id);
    if z is null then
      fail(1, 'Το ταμείο δεν έχει ανοιχτό Ζ: άνοιξε πρώτα Ζ');
    end if;
    o := open_shift_of(p_register_id);
    if o is not null then
      select username into w from mm_shift where id = o;
      fail(2, 'Στο ταμείο είναι ήδη ανοιχτή η βάρδια του ' || w || ': να κλείσει πρώτα');
    end if;
    lm := last_move(p_register_id);
    ld := last_doc(p_register_id);
    insert into mm_shift (register_id, z_id, username, start_cash, first_move_id, first_doc_id)
    values (p_register_id, z, by_, nvl(p_start_cash, 0), lm, ld)
    returning id into v;
    mm_audit.log('SHIFT_START', 'SHIFT', v, by_, 'start_cash=' || nvl(p_start_cash, 0));
    return v;
  end;

  function end_shift(p_register_id number, p_end_cash number, p_note varchar2 default null) return number is
    o number;
    e number;
    t date := sysdate;
    lm number;
    ld number;
    by_ varchar2(100) := mm_audit.who;
  begin
    if p_end_cash < 0 then
      fail(4, 'Τα μετρητά στο συρτάρι δεν μπορεί να είναι αρνητικά');
    end if;
    select max(id) into o from mm_shift where register_id = p_register_id and status = 'O';
    if o is null then
      fail(3, 'Το ταμείο δεν έχει ανοιχτή βάρδια');
    end if;
    lm := last_move(p_register_id);
    ld := last_doc(p_register_id);
    e := drawer(o, lm);
    update mm_shift set status = 'C', ended_at = t, end_cash = p_end_cash, expected_cash = e, ended_by = by_,
                        last_move_id = lm, last_doc_id = ld,
                        note = substr(p_note, 1, 200)
    where id = o;
    mm_audit.log('SHIFT_END', 'SHIFT', o, by_,
                 'end_cash=' || nvl(to_char(p_end_cash), '-') || ' expected=' || e
                 || case when p_end_cash is not null then ' diff=' || (p_end_cash - e) end);
    return o;
  end;
end mm_shifts;
/

-- a Z closed: its open shift ends with it (the cash not counted)
create or replace trigger mm_z_shift_end
after update of status on mm_z
for each row
when (old.status = 'O' and new.status = 'C')
begin
  update mm_shift set status = 'C', ended_at = greatest(sysdate, started_at), ended_by = 'Z', note = 'Έκλεισε με το Ζ',
                      last_move_id = (select nvl(max(id), 0) from mm_cash_move where z_id = :new.id),
                      last_doc_id = (select nvl(max(id), 0) from mm_doc where z_id = :new.id)
  where z_id = :new.id and status = 'O';
end;
/

-- each shift: its receipts (posted by its cashier while it was open), their total (credit notes off), the
-- cash and card of the register in it, the drawer
create or replace view mm_shift_report as
select s.id, s.register_id, g.code register, s.z_id, z.z_no, s.username, s.started_at, s.ended_at, s.status,
       round((nvl(s.ended_at, sysdate) - s.started_at) * 24, 2) hours,
       nvl(d.docs, 0) docs, nvl(d.credits, 0) credits, nvl(d.total, 0) total,
       case when nvl(d.docs, 0) - nvl(d.credits, 0) > 0 then round(d.sales / (d.docs - d.credits), 2) end basket,
       nvl(m.cash, 0) cash, nvl(m.card, 0) card, nvl(m.in_out, 0) in_out,
       s.start_cash, s.end_cash, nvl(s.expected_cash, mm_shifts.expected(s.id)) expected_cash,
       s.end_cash - s.expected_cash difference, s.ended_by, s.note
from mm_shift s
join mm_register g on g.id = s.register_id
join mm_z z on z.id = s.z_id
left join lateral (
  select count(*) docs, count(case when t.vat_sign < 0 then 1 end) credits,
         sum(t.vat_sign * x.total) total, sum(case when t.vat_sign > 0 then x.total end) sales
  from mm_doc x join mm_doc_type t on t.code = x.doc_type
  where x.register_id = s.register_id and x.z_id = s.z_id and x.status = 'P' and t.vat_sign <> 0
    and x.posted_by = s.username and x.id > s.first_doc_id and x.id <= nvl(s.last_doc_id, x.id)) d on 1 = 1
left join lateral (
  select sum(case when c.kind in ('SALE', 'REFUND') and c.payment = 'CASH' then c.amount end) cash,
         sum(case when c.kind in ('SALE', 'REFUND') and c.payment = 'CARD' then c.amount end) card,
         sum(case when c.kind in ('IN', 'OUT') then c.amount end) in_out
  from mm_cash_move c
  where c.register_id = s.register_id and c.z_id = s.z_id
    and c.id > s.first_move_id and c.id <= nvl(s.last_move_id, c.id)) m on 1 = 1;
