-- MM_BANK.sql -- the bank accounts of the shop and their moves: what came in and went out of each, its
-- balance on any day. No closing and no opening of a year: the balance of 1/1 is the moves before it
-- (the carry-over, «Από μεταφορά»), as in the ledgers of the customers and the suppliers.
--
-- The moves (MM_BANK_MOVE, an amount with its sign: + in, − out):
--   OPEN      the balance when the shop starts to keep the account here (once)
--   PAYMENT   a receipt from a customer (+) or a payment to a supplier (−) by bank (MM_PAYMENT method
--             BANK): by itself (the triggers below), into its account or the default one (BANK_DEFAULT of
--             MM_SETTING, else the first active); cancelled with its payment
--   DEPOSIT   cash to the bank (from the open Z of a register: an OUT of its cash too), WITHDRAW back
--   TRANSFER  from one account to another (two moves)
--   FEE, INTEREST, OTHER   the charges of the bank, its interest, anything else
-- A move cancelled (status C) counts no more (its cash back into its Z, while open).
--
-- The reconciliation with the bank (συμφωνία): the lines of a statement of the bank (a CSV of its site,
-- MM_BANK_STMT, by MM_BANK_IMPORT), each matched to one move here: by itself (the same amount, the
-- closest day within BANK_MATCH_DAYS of MM_SETTING, 3), or by hand; a line with no move here: a new
-- move of it (charges, interest), or a receipt or payment of it; or ignored. A line again in another
-- statement (the same day, amount, text, reference): not twice.
--
-- The package MM_BANK. From INSTALL.sql, after MM_CORE. Errors MM-5xx.

create table if not exists mm_bank_account (
  id          number generated always as identity constraint mm_bank_account_pk primary key,
  code        varchar2(20)        not null constraint mm_bank_account_code_uk unique,
  name        varchar2(100 char)  not null,
  bank        varchar2(100 char),
  iban        varchar2(34)        constraint mm_bank_account_iban_uk unique,
  sort_no     number(4)           default 100 not null,
  active      varchar2(1)         default 'Y' not null constraint mm_bank_account_active_ck check (active in ('Y', 'N')),
  created_at  date                default sysdate not null
);

create table if not exists mm_bank_move (
  id           number generated always as identity constraint mm_bank_move_pk primary key,
  account_id   number         not null constraint mm_bank_move_acc_fk references mm_bank_account,
  move_date    date           not null,
  kind         varchar2(8)    not null constraint mm_bank_move_kind_ck
                              check (kind in ('OPEN', 'PAYMENT', 'DEPOSIT', 'WITHDRAW', 'TRANSFER', 'FEE', 'INTEREST', 'OTHER')),
  amount       number(14, 2)  not null constraint mm_bank_move_amount_ck check (amount <> 0),
  payment_id   number         constraint mm_bank_move_pay_fk references mm_payment,
  cash_move_id number         constraint mm_bank_move_cash_fk references mm_cash_move,
  pair_id      number,        -- a transfer: the move of the other account
  note         varchar2(200 char),
  status       varchar2(1)    default 'P' not null constraint mm_bank_move_status_ck check (status in ('P', 'C')),
  created_at   date           default sysdate not null,
  created_by   varchar2(100 char)
);
create index if not exists mm_bank_move_acc_ix on mm_bank_move (account_id, move_date);
create index if not exists mm_bank_move_pay_ix on mm_bank_move (payment_id);
create index if not exists mm_bank_move_cash_ix on mm_bank_move (cash_move_id);

-- the statements of the bank (a CSV each) and their lines; a line matched to a move (one to one), or
-- ignored (I), or new (N)
create table if not exists mm_bank_import (
  id           number generated always as identity constraint mm_bank_import_pk primary key,
  account_id   number         not null constraint mm_bank_import_acc_fk references mm_bank_account,
  file_name    varchar2(200 char),
  imported_at  date           default sysdate not null,
  imported_by  varchar2(100 char)
);
create table if not exists mm_bank_stmt (
  id           number generated always as identity constraint mm_bank_stmt_pk primary key,
  account_id   number         not null constraint mm_bank_stmt_acc_fk references mm_bank_account,
  import_id    number         constraint mm_bank_stmt_imp_fk references mm_bank_import on delete set null,
  line_date    date           not null,
  amount       number(14, 2)  not null constraint mm_bank_stmt_amount_ck check (amount <> 0),
  descr        varchar2(400 char),
  ref          varchar2(100 char),
  occurrence   number(4)      default 1 not null,
  move_id      number         constraint mm_bank_stmt_move_fk references mm_bank_move
                              constraint mm_bank_stmt_move_uk unique,
  status       varchar2(1)    default 'N' not null constraint mm_bank_stmt_status_ck check (status in ('N', 'M', 'I')),
  matched_by   varchar2(100 char),
  constraint mm_bank_stmt_match_ck check (status = 'M' and move_id is not null or status <> 'M' and move_id is null)
);
create index if not exists mm_bank_stmt_acc_ix on mm_bank_stmt (account_id, line_date);

-- the account of a receipt or payment by bank
declare
  n number;
begin
  select count(*) into n from user_tab_cols where table_name = 'MM_PAYMENT' and column_name = 'BANK_ACCOUNT_ID';
  if n = 0 then
    execute immediate 'alter table mm_payment add (bank_account_id number constraint mm_payment_bank_fk references mm_bank_account)';
  end if;
end;
/

create or replace package mm_bank as
  -- an account new or changed (by its code); MM-501 a code or name empty, MM-502 an IBAN not right
  -- (2 letters, 2 digits, up to 30 letters and digits, mod 97 = 1), MM-512 the IBAN of another account
  function save_account(p_code varchar2, p_name varchar2, p_bank varchar2 default null, p_iban varchar2 default null,
                        p_active varchar2 default 'Y', p_sort_no number default 100) return number;
  -- the account of a payment by bank with none: BANK_DEFAULT (a code), else the first active (null: none)
  function default_account return number;
  -- the balance of when it starts to be kept here (once: MM-503)
  function opening(p_account_id number, p_amount number, p_date date default trunc(sysdate)) return number;
  -- FEE (out), INTEREST (in), OTHER (its sign); MM-504 a kind or amount not right
  function add_move(p_account_id number, p_kind varchar2, p_amount number, p_date date default trunc(sysdate),
                    p_note varchar2 default null) return number;
  -- cash to the bank (p_amount > 0); from a register: out of its open Z (MM-505 none open)
  function deposit(p_account_id number, p_amount number, p_register_id number default null,
                   p_date date default trunc(sysdate), p_note varchar2 default null) return number;
  -- cash from the bank; to a register: into its open Z
  function withdraw(p_account_id number, p_amount number, p_register_id number default null,
                    p_date date default trunc(sysdate), p_note varchar2 default null) return number;
  -- from one account to another (MM-506 the same); returns the move out
  function transfer(p_from_id number, p_to_id number, p_amount number, p_date date default trunc(sysdate),
                    p_note varchar2 default null) return number;
  -- cancelled (MM-507 none or already; MM-508 a payment: cancelled with the payment; MM-509 its cash
  -- in a Z already closed); a transfer: both its moves
  procedure cancel_move(p_move_id number);
  -- a payment by bank into another account (MM-510 not a payment by bank, or cancelled)
  procedure set_account(p_payment_id number, p_account_id number);
  -- the payments by bank from a day on, of no account yet, into this one; how many
  function attach_payments(p_account_id number, p_from date default date '1900-01-01') return number;
  -- the balance at the end of a day
  function balance(p_account_id number, p_date date default trunc(sysdate)) return number;
  -- the IBAN right (Y/N): its letters and digits, mod 97
  function iban_ok(p_iban varchar2) return varchar2;

  -- the reconciliation: a statement of the bank (its lines one by one: stmt_line; p_import_id the same
  -- for all of its parts); a line: its id, 0 when it was already in another statement
  function new_import(p_account_id number, p_file varchar2 default null) return number;
  -- (p_occurrence: the same line the 2nd, 3rd time in this statement, e.g. two charges of a day; none:
  -- counted from those of it already here)
  function stmt_line(p_import_id number, p_date date, p_amount number, p_descr varchar2 default null,
                     p_ref varchar2 default null, p_occurrence number default null) return number;
  -- the lines not matched to the moves not matched: the same amount, the closest day within p_days
  -- (BANK_MATCH_DAYS, 3); how many
  function auto_match(p_account_id number, p_days number default null) return number;
  -- by hand: MM-513 not the same account or amount, MM-514 the line or the move already matched
  procedure match_line(p_line_id number, p_move_id number);
  procedure unmatch(p_line_id number);
  procedure ignore_line(p_line_id number, p_ignore varchar2 default 'Y');
  -- a line with no move here: a move of it (FEE, INTEREST, OTHER) or a receipt (a customer, + ) or a
  -- payment (a supplier, −) of it, matched to it; the id of the move
  function line_move(p_line_id number, p_kind varchar2) return number;
  function line_payment(p_line_id number, p_partner_id number) return number;
end mm_bank;
/

create or replace package body mm_bank as
  procedure fail(n number, text varchar2) is
  begin
    raise_application_error(-20500 - n, 'MM-' || (500 + n) || ': ' || text);
  end;

  function who return varchar2 is
  begin
    return nvl(sys_context('userenv', 'client_identifier'), user);
  end;

  -- an account to move: there and active (MM-511)
  procedure check_account(p_id number) is
    a varchar2(1);
  begin
    select active into a from mm_bank_account where id = p_id;
    if a <> 'Y' then
      fail(11, 'Ο λογαριασμός δεν είναι ενεργός');
    end if;
  exception
    when no_data_found then fail(11, 'Δεν υπάρχει λογαριασμός ' || p_id);
  end;

  function new_move(p_account_id number, p_kind varchar2, p_amount number, p_date date, p_note varchar2,
                    p_payment_id number default null, p_cash_move_id number default null) return number is
    v number;
    by_ varchar2(100) := who;
  begin
    insert into mm_bank_move (account_id, move_date, kind, amount, payment_id, cash_move_id, note, created_by)
    values (p_account_id, nvl(trunc(p_date), trunc(sysdate)), p_kind, p_amount, p_payment_id, p_cash_move_id,
            substr(p_note, 1, 200), by_)
    returning id into v;
    return v;
  end;

  function iban_ok(p_iban varchar2) return varchar2 is
    s varchar2(40) := upper(replace(p_iban, ' '));
    t varchar2(200);
    r number := 0;
    ch varchar2(1);
  begin
    if s is null or not regexp_like(s, '^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$') then
      return 'N';
    end if;
    s := substr(s, 5) || substr(s, 1, 4);
    for k in 1 .. length(s) loop
      ch := substr(s, k, 1);
      t := case when ch between '0' and '9' then ch else to_char(ascii(ch) - 55) end;
      for j in 1 .. length(t) loop
        r := mod(r * 10 + to_number(substr(t, j, 1)), 97);
      end loop;
    end loop;
    return case when r = 1 then 'Y' else 'N' end;
  end;

  function save_account(p_code varchar2, p_name varchar2, p_bank varchar2 default null, p_iban varchar2 default null,
                        p_active varchar2 default 'Y', p_sort_no number default 100) return number is
    v_code varchar2(20) := upper(trim(p_code));
    v_iban varchar2(40) := upper(replace(trim(p_iban), ' '));
    other varchar2(20);
    v number;
  begin
    if v_code is null or trim(p_name) is null then
      fail(1, 'Ο κωδικός και το όνομα χρειάζονται');
    end if;
    if v_iban is not null and iban_ok(v_iban) = 'N' then
      fail(2, 'Το IBAN δεν είναι σωστό');
    end if;
    if nvl(p_active, 'Y') not in ('Y', 'N') then
      fail(1, 'Ενεργός: Y ή N');
    end if;
    select max(code) into other from mm_bank_account where iban = v_iban and code <> v_code;
    if other is not null then
      fail(12, 'Το IBAN υπάρχει ήδη στον λογαριασμό ' || other);
    end if;
    merge into mm_bank_account a using (select v_code c, v_iban i from dual) x on (a.code = x.c)
    when matched then update set name = trim(p_name), bank = trim(p_bank), iban = x.i,
                                 active = nvl(p_active, 'Y'), sort_no = nvl(p_sort_no, 100)
    when not matched then insert (code, name, bank, iban, active, sort_no)
                          values (x.c, trim(p_name), trim(p_bank), x.i, nvl(p_active, 'Y'), nvl(p_sort_no, 100));
    select id into v from mm_bank_account where code = v_code;
    return v;
  end;

  function default_account return number is
    v number;
  begin
    select min(a.id) keep (dense_rank first order by case when a.code = s.value then 0 else 1 end, a.sort_no, a.code)
    into v
    from mm_bank_account a left join mm_setting s on s.name = 'BANK_DEFAULT'
    where a.active = 'Y';
    return v;
  end;

  function opening(p_account_id number, p_amount number, p_date date default trunc(sysdate)) return number is
    n number;
  begin
    check_account(p_account_id);
    select count(*) into n from mm_bank_move where account_id = p_account_id and kind = 'OPEN' and status = 'P';
    if n > 0 then
      fail(3, 'Ο λογαριασμός έχει ήδη αρχικό υπόλοιπο: ακύρωσέ το πρώτα');
    end if;
    if nvl(p_amount, 0) = 0 then
      fail(4, 'Το ποσό δεν μπορεί να είναι μηδέν');
    end if;
    return new_move(p_account_id, 'OPEN', p_amount, p_date, 'Αρχικό υπόλοιπο');
  end;

  function add_move(p_account_id number, p_kind varchar2, p_amount number, p_date date default trunc(sysdate),
                    p_note varchar2 default null) return number is
    k varchar2(8) := upper(p_kind);
  begin
    check_account(p_account_id);
    if k not in ('FEE', 'INTEREST', 'OTHER') or nvl(p_amount, 0) = 0 then
      fail(4, 'Είδος: έξοδα, τόκοι ή άλλη· ποσό όχι μηδέν');
    end if;
    return new_move(p_account_id, k, case k when 'FEE' then -abs(p_amount) when 'INTEREST' then abs(p_amount) else p_amount end,
                    p_date, nvl(p_note, case k when 'FEE' then 'Έξοδα τράπεζας' when 'INTEREST' then 'Τόκοι' end));
  end;

  -- cash in or out of the open Z of a register (+ in, − out); its id
  function cash(p_register_id number, p_amount number, p_note varchar2) return number is
    z number;
    v number;
  begin
    select max(id) into z from mm_z where register_id = p_register_id and status = 'O';
    if z is null then
      fail(5, 'Το ταμείο δεν έχει ανοιχτό Ζ');
    end if;
    insert into mm_cash_move (register_id, z_id, kind, payment, amount, note)
    values (p_register_id, z, case when p_amount > 0 then 'IN' else 'OUT' end, 'CASH', p_amount, substr(p_note, 1, 200))
    returning id into v;
    return v;
  end;

  function cash_move(p_kind varchar2, p_account_id number, p_amount number, p_register_id number, p_date date,
                     p_note varchar2) return number is
    c number;
    a varchar2(20);
  begin
    check_account(p_account_id);
    if nvl(p_amount, 0) <= 0 then
      fail(4, 'Το ποσό πρέπει να είναι θετικό');
    end if;
    select code into a from mm_bank_account where id = p_account_id;
    if p_register_id is not null then
      c := cash(p_register_id, case p_kind when 'DEPOSIT' then -p_amount else p_amount end,
                case p_kind when 'DEPOSIT' then 'Κατάθεση στην τράπεζα (' else 'Ανάληψη από την τράπεζα (' end || a || ')');
    end if;
    return new_move(p_account_id, p_kind, case p_kind when 'DEPOSIT' then p_amount else -p_amount end, p_date,
                    nvl(p_note, case p_kind when 'DEPOSIT' then 'Κατάθεση μετρητών' else 'Ανάληψη μετρητών' end), null, c);
  end;

  function deposit(p_account_id number, p_amount number, p_register_id number default null,
                   p_date date default trunc(sysdate), p_note varchar2 default null) return number is
  begin
    return cash_move('DEPOSIT', p_account_id, p_amount, p_register_id, p_date, p_note);
  end;

  function withdraw(p_account_id number, p_amount number, p_register_id number default null,
                    p_date date default trunc(sysdate), p_note varchar2 default null) return number is
  begin
    return cash_move('WITHDRAW', p_account_id, p_amount, p_register_id, p_date, p_note);
  end;

  function transfer(p_from_id number, p_to_id number, p_amount number, p_date date default trunc(sysdate),
                    p_note varchar2 default null) return number is
    a number;
    b number;
    ca varchar2(20);
    cb varchar2(20);
  begin
    if p_from_id = p_to_id then
      fail(6, 'Μεταφορά: δύο διαφορετικοί λογαριασμοί');
    end if;
    check_account(p_from_id);
    check_account(p_to_id);
    if nvl(p_amount, 0) <= 0 then
      fail(4, 'Το ποσό πρέπει να είναι θετικό');
    end if;
    select code into ca from mm_bank_account where id = p_from_id;
    select code into cb from mm_bank_account where id = p_to_id;
    a := new_move(p_from_id, 'TRANSFER', -p_amount, p_date, nvl(p_note, 'Μεταφορά προς ' || cb));
    b := new_move(p_to_id, 'TRANSFER', p_amount, p_date, nvl(p_note, 'Μεταφορά από ' || ca));
    update mm_bank_move set pair_id = case id when a then b else a end where id in (a, b);
    return a;
  end;

  procedure cancel_one(m mm_bank_move%rowtype) is
    c mm_cash_move%rowtype;
    zs varchar2(1);
  begin
    if m.cash_move_id is not null then
      select * into c from mm_cash_move where id = m.cash_move_id;
      select status into zs from mm_z where id = c.z_id;
      if zs <> 'O' then
        fail(9, 'Τα μετρητά της είναι σε Ζ που έκλεισε: κάνε αντίστροφη κίνηση');
      end if;
      insert into mm_cash_move (register_id, z_id, kind, payment, amount, note)
      values (c.register_id, c.z_id, case when c.amount > 0 then 'OUT' else 'IN' end, 'CASH', -c.amount,
              substr('Ακύρωση: ' || c.note, 1, 200));
    end if;
    update mm_bank_move set status = 'C' where id = m.id;
  end;

  procedure cancel_move(p_move_id number) is
    m mm_bank_move%rowtype;
    p mm_bank_move%rowtype;
  begin
    begin
      select * into m from mm_bank_move where id = p_move_id for update;
    exception
      when no_data_found then fail(7, 'Δεν υπάρχει κίνηση ' || p_move_id);
    end;
    if m.status <> 'P' then
      fail(7, 'Η κίνηση έχει ήδη ακυρωθεί');
    end if;
    if m.payment_id is not null then
      fail(8, 'Είναι είσπραξη/πληρωμή: ακυρώνεται από τις «Εισπράξεις και πληρωμές»');
    end if;
    cancel_one(m);
    if m.pair_id is not null then
      select * into p from mm_bank_move where id = m.pair_id for update;
      if p.status = 'P' then
        cancel_one(p);
      end if;
    end if;
  end;

  procedure set_account(p_payment_id number, p_account_id number) is
    p mm_payment%rowtype;
    n_ number;
  begin
    begin
      select * into p from mm_payment where id = p_payment_id for update;
    exception
      when no_data_found then fail(10, 'Δεν υπάρχει είσπραξη/πληρωμή ' || p_payment_id);
    end;
    if p.method <> 'BANK' or p.status <> 'P' then
      fail(10, 'Μόνο είσπραξη/πληρωμή με έμβασμα, όχι ακυρωμένη');
    end if;
    check_account(p_account_id);
    update mm_payment set bank_account_id = p_account_id where id = p_payment_id;
    -- to another account: its line of the statement of the old one free again
    update mm_bank_stmt set move_id = null, status = 'N', matched_by = null
    where move_id in (select id from mm_bank_move where payment_id = p_payment_id and account_id <> p_account_id);
    update mm_bank_move set account_id = p_account_id where payment_id = p_payment_id and status = 'P';
    if sql%rowcount = 0 then
      n_ := new_move(p_account_id, 'PAYMENT', case p.kind when 'R' then p.amount else -p.amount end, p.pay_date,
                     null, p_payment_id);
    end if;
  end;

  function attach_payments(p_account_id number, p_from date default date '1900-01-01') return number is
    n number := 0;
  begin
    check_account(p_account_id);
    for p in (select id from mm_payment x where method = 'BANK' and status = 'P' and pay_date >= trunc(p_from)
                and not exists (select 1 from mm_bank_move m where m.payment_id = x.id and m.status = 'P')
              order by pay_date, id) loop
      set_account(p.id, p_account_id);
      n := n + 1;
    end loop;
    return n;
  end;

  function balance(p_account_id number, p_date date default trunc(sysdate)) return number is
    v number;
  begin
    select nvl(sum(amount), 0) into v from mm_bank_move
    where account_id = p_account_id and status = 'P' and move_date <= trunc(p_date);
    return v;
  end;

  -- -- the reconciliation --------------------------------------------------------------------------
  function new_import(p_account_id number, p_file varchar2 default null) return number is
    v number;
    by_ varchar2(100) := who;
  begin
    check_account(p_account_id);
    insert into mm_bank_import (account_id, file_name, imported_by) values (p_account_id, substr(p_file, 1, 200), by_)
    returning id into v;
    return v;
  end;

  function stmt_line(p_import_id number, p_date date, p_amount number, p_descr varchar2 default null,
                     p_ref varchar2 default null, p_occurrence number default null) return number is
    acc number;
    k number;
    seen number;
    d varchar2(400 char) := substr(trim(p_descr), 1, 400);
    r varchar2(100 char) := substr(trim(p_ref), 1, 100);
    v number;
  begin
    begin
      select account_id into acc from mm_bank_import where id = p_import_id;
    exception
      when no_data_found then fail(15, 'Δεν υπάρχει εισαγωγή ' || p_import_id);
    end;
    if p_date is null or nvl(p_amount, 0) = 0 then
      fail(15, 'Μια γραμμή θέλει ημερομηνία και ποσό');
    end if;
    -- the same line twice in this statement: the 2nd one (two charges of a day); already in another: once
    if p_occurrence is not null then
      k := p_occurrence;
    else
      select count(*) + 1 into k from mm_bank_stmt
      where import_id = p_import_id and line_date = trunc(p_date) and amount = p_amount
        and decode(descr, d, 1, 0) = 1 and decode(ref, r, 1, 0) = 1;
    end if;
    select count(*) into seen from mm_bank_stmt
    where account_id = acc and import_id <> p_import_id and line_date = trunc(p_date) and amount = p_amount
      and decode(descr, d, 1, 0) = 1 and decode(ref, r, 1, 0) = 1 and occurrence = k;
    if seen > 0 then
      return 0;
    end if;
    insert into mm_bank_stmt (account_id, import_id, line_date, amount, descr, ref, occurrence)
    values (acc, p_import_id, trunc(p_date), p_amount, d, r, k)
    returning id into v;
    return v;
  end;

  procedure do_match(p_line_id number, p_move_id number, p_by varchar2) is
  begin
    update mm_bank_stmt set move_id = p_move_id, status = 'M', matched_by = p_by where id = p_line_id;
  end;

  function auto_match(p_account_id number, p_days number default null) return number is
    days number;
    n number := 0;
    m number;
  begin
    begin
      select to_number(value) into days from mm_setting where name = 'BANK_MATCH_DAYS';
    exception
      when no_data_found or value_error or invalid_number then days := null;
    end;
    days := nvl(p_days, nvl(days, 3));
    for l in (select id, line_date, amount from mm_bank_stmt where account_id = p_account_id and status = 'N'
              order by line_date, id) loop
      -- the move of the same amount, the closest day (the older first), not matched to another line
      select min(x.id) keep (dense_rank first order by abs(x.move_date - l.line_date), x.move_date, x.id) into m
      from mm_bank_move x
      where x.account_id = p_account_id and x.status = 'P' and x.amount = l.amount
        and x.move_date between l.line_date - days and l.line_date + days
        and not exists (select 1 from mm_bank_stmt s where s.move_id = x.id);
      if m is not null then
        do_match(l.id, m, 'auto');
        n := n + 1;
      end if;
    end loop;
    return n;
  end;

  procedure match_line(p_line_id number, p_move_id number) is
    l mm_bank_stmt%rowtype;
    x mm_bank_move%rowtype;
    n number;
  begin
    begin
      select * into l from mm_bank_stmt where id = p_line_id for update;
      select * into x from mm_bank_move where id = p_move_id;
    exception
      when no_data_found then fail(13, 'Δεν υπάρχει η γραμμή ή η κίνηση');
    end;
    if l.account_id <> x.account_id or l.amount <> x.amount or x.status <> 'P' then
      fail(13, 'Η γραμμή και η κίνηση: ίδιος λογαριασμός, ίδιο ποσό');
    end if;
    select count(*) into n from mm_bank_stmt where move_id = p_move_id;
    if l.status = 'M' or n > 0 then
      fail(14, 'Η γραμμή ή η κίνηση έχει ήδη ταιριάξει');
    end if;
    do_match(p_line_id, p_move_id, who);
  end;

  procedure unmatch(p_line_id number) is
  begin
    update mm_bank_stmt set move_id = null, status = 'N', matched_by = null where id = p_line_id and status in ('M', 'I');
  end;

  procedure ignore_line(p_line_id number, p_ignore varchar2 default 'Y') is
    by_ varchar2(100) := who;
  begin
    update mm_bank_stmt set status = case when p_ignore = 'Y' then 'I' else 'N' end, move_id = null,
                            matched_by = case when p_ignore = 'Y' then by_ end
    where id = p_line_id and status <> 'M';
    if sql%rowcount = 0 then
      fail(14, 'Η γραμμή έχει ταιριάξει: ξε-ταίριασέ τη πρώτα');
    end if;
  end;

  function line_of(p_line_id number) return mm_bank_stmt%rowtype is
    l mm_bank_stmt%rowtype;
  begin
    select * into l from mm_bank_stmt where id = p_line_id for update;
    if l.status <> 'N' then
      fail(14, 'Η γραμμή έχει ήδη ταιριάξει ή αγνοηθεί');
    end if;
    return l;
  exception
    when no_data_found then fail(13, 'Δεν υπάρχει γραμμή ' || p_line_id);
  end;

  function line_move(p_line_id number, p_kind varchar2) return number is
    l mm_bank_stmt%rowtype := line_of(p_line_id);
    k varchar2(8) := upper(p_kind);
    v number;
  begin
    if k = 'FEE' and l.amount > 0 or k = 'INTEREST' and l.amount < 0 then
      fail(4, case k when 'FEE' then 'Έξοδα: η γραμμή πρέπει να είναι χρέωση' else 'Τόκοι: η γραμμή πρέπει να είναι πίστωση' end);
    end if;
    v := add_move(l.account_id, k, l.amount, l.line_date, substr(nvl(l.descr, l.ref), 1, 200));
    do_match(p_line_id, v, who);
    return v;
  end;

  function line_payment(p_line_id number, p_partner_id number) return number is
    l mm_bank_stmt%rowtype := line_of(p_line_id);
    p number;
    v number;
  begin
    if l.amount > 0 then
      p := mm_core.receive(p_partner_id, l.amount, 'BANK', l.line_date, null, substr(nvl(l.descr, l.ref), 1, 400));
    else
      p := mm_core.pay(p_partner_id, -l.amount, 'BANK', l.line_date, null, substr(nvl(l.descr, l.ref), 1, 400));
    end if;
    set_account(p, l.account_id);
    select id into v from mm_bank_move where payment_id = p and status = 'P';
    do_match(p_line_id, v, who);
    return v;
  end;
end mm_bank;
/

-- a receipt or payment by bank: into its account (or the default one), at once; cancelled with it
create or replace trigger mm_payment_bank_bi
before insert on mm_payment for each row
when (new.method = 'BANK' and new.bank_account_id is null)
begin
  :new.bank_account_id := mm_bank.default_account;
end;
/
create or replace trigger mm_payment_bank_ai
after insert on mm_payment for each row
when (new.method = 'BANK' and new.bank_account_id is not null)
begin
  insert into mm_bank_move (account_id, move_date, kind, amount, payment_id, created_by)
  values (:new.bank_account_id, :new.pay_date, 'PAYMENT', case :new.kind when 'R' then :new.amount else -:new.amount end,
          :new.id, nvl(sys_context('userenv', 'client_identifier'), user));
end;
/
create or replace trigger mm_payment_bank_au
after update of status on mm_payment for each row
when (old.status = 'P' and new.status = 'C')
begin
  update mm_bank_move set status = 'C' where payment_id = :new.id and status = 'P';
end;
/

-- the accounts with their balance today, the last move, how many moves this year
create or replace view mm_bank_balance as
select a.id, a.code, a.name, a.bank, a.iban, a.active, a.sort_no,
       nvl(sum(case when m.move_date <= trunc(sysdate) then m.amount end), 0) balance,
       max(m.move_date) last_move,
       count(case when m.move_date >= trunc(sysdate, 'YYYY') then 1 end) moves_year
from mm_bank_account a left join mm_bank_move m on m.account_id = a.id and m.status = 'P'
group by a.id, a.code, a.name, a.bank, a.iban, a.active, a.sort_no;

-- the history of what was done (MM_AUDIT): a move by hand (not of a payment: those have their own), cancelled
create or replace trigger mm_bank_move_audit
after insert or update of status on mm_bank_move
for each row
when (new.payment_id is null)
declare
  a varchar2(20);
begin
  select code into a from mm_bank_account where id = :new.account_id;
  if inserting then
    mm_audit.log('BANK_MOVE', 'BANK', :new.id, a, :new.kind || ' ' || :new.amount);
  elsif :old.status = 'P' and :new.status = 'C' then
    mm_audit.log('BANK_CANCEL', 'BANK', :new.id, a, :new.kind || ' ' || :new.amount);
  end if;
end;
/

-- a move cancelled (its payment too): its line of the statement free again
create or replace trigger mm_bank_move_unmatch
after update of status on mm_bank_move
for each row
when (old.status = 'P' and new.status = 'C')
begin
  update mm_bank_stmt set move_id = null, status = 'N', matched_by = null where move_id = :new.id;
end;
/
