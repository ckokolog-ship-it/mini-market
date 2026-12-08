-- MM_PY.sql -- the shifts of the cashiers (MM_SHIFT) as hours in and out in the payroll of the bank (PY_TIME, through
-- its REST: /api/payroll/employees/{id}/time of bk-api), once each (its SOURCE: MM:SHIFT:<id>): the payroll of the
-- month takes them (WORKED_HOURS, NIGHT_HOURS, SUNDAY_HOURS: the night and the Sunday on the salary).
--
-- Who is who (MM_PY_EMP): a user of the shop, its employee in the payroll (its id there). What goes (MM_PY_TODO): a
-- shift ended (C), of a user with an employee, not sent yet; from MM_SETTING PY_FROM (YYYY-MM-DD) on, if set. A shift
-- of a user without one: in the view too, EMPLOYEE_ID null (to be given first). What went: MM_PY_SENT.
-- The account of the bank: that of the general ledger (gl.properties of mm-api, Gl.java).
--
-- The package MM_PY. From INSTALL.sql, after MM_SHIFT. Errors MM-58x.

create table if not exists mm_py_emp (
  username    varchar2(30)  constraint mm_py_emp_pk primary key,
  employee_id number        not null constraint mm_py_emp_emp_uk unique,
  name        varchar2(100 char),               -- (its name in the payroll, as it was when given)
  set_at      date          default sysdate not null,
  set_by      varchar2(64)
);

create table if not exists mm_py_sent (
  shift_id    number        constraint mm_py_sent_pk primary key,
  source      varchar2(60)  not null,
  employee_id number        not null,
  time_id     number        not null,
  sent_at     date          default sysdate not null,
  sent_by     varchar2(64)
);

create or replace package mm_py as
  -- the employee in the payroll of a user (null: none). MM-581 no such user, MM-582 the employee of another user
  procedure set_emp(p_username varchar2, p_employee_id number, p_name varchar2 default null,
                    p_user varchar2 default null);
  -- a shift sent: its hours in the payroll. MM-583 sent already
  procedure sent(p_shift_id number, p_source varchar2, p_employee_id number, p_time_id number,
                 p_user varchar2 default null);
end mm_py;
/

create or replace package body mm_py as
  procedure fail(n number, text varchar2) is
  begin
    raise_application_error(-20580 - n, 'MM-' || (580 + n) || ': ' || text);
  end;

  procedure set_emp(p_username varchar2, p_employee_id number, p_name varchar2 default null,
                    p_user varchar2 default null) is
    n number;
    u varchar2(30) := lower(trim(p_username));
  begin
    select count(*) into n from mm_user where username = u;
    if n = 0 then
      fail(1, 'Δεν υπάρχει χρήστης ' || p_username);
    end if;
    if p_employee_id is null then
      delete from mm_py_emp where username = u;
      return;
    end if;
    select count(*) into n from mm_py_emp where employee_id = p_employee_id and username <> u;
    if n > 0 then
      fail(2, 'Ο εργαζόμενος ' || p_employee_id || ' είναι ήδη άλλου χρήστη');
    end if;
    merge into mm_py_emp m using dual on (m.username = u)
    when matched then update set employee_id = p_employee_id, name = trim(p_name), set_at = sysdate,
                                 set_by = nvl(p_user, sys_context('userenv', 'session_user'))
    when not matched then insert (username, employee_id, name, set_by)
                          values (u, p_employee_id, trim(p_name), nvl(p_user, sys_context('userenv', 'session_user')));
  end;

  procedure sent(p_shift_id number, p_source varchar2, p_employee_id number, p_time_id number,
                 p_user varchar2 default null) is
  begin
    insert into mm_py_sent (shift_id, source, employee_id, time_id, sent_by)
    values (p_shift_id, p_source, p_employee_id, p_time_id, nvl(p_user, sys_context('userenv', 'session_user')));
  exception
    when dup_val_on_index then fail(3, 'Στάλθηκε ήδη: ' || p_source);
  end;
end mm_py;
/

-- the shifts ended, not sent: of a user with an employee (EMPLOYEE_ID) or not yet (null)
create or replace view mm_py_todo as
select s.id shift_id, 'MM:SHIFT:' || s.id source, s.username, u.full_name, e.employee_id, e.name employee_name,
       r.code register_code, s.started_at time_in, s.ended_at time_out,
       round((s.ended_at - s.started_at) * 24, 2) hours
from mm_shift s join mm_register r on r.id = s.register_id
left join mm_user u on u.username = s.username
left join mm_py_emp e on e.username = s.username
where s.status = 'C' and s.ended_at > s.started_at
  and not exists (select 1 from mm_py_sent x where x.shift_id = s.id)
  and s.started_at >= nvl((select to_date(max(value), 'YYYY-MM-DD') from mm_setting where name = 'PY_FROM'),
                          date '1900-01-01');
