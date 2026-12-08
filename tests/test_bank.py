"""test_bank.py -- the bank accounts (db/MM_BANK.sql, Bank.java, the pages #/bank) in a live database and a
mm-api of the tests.

    MM_DSN=mm/<password>@localhost:1521/FREEPDB1 python3 -m pytest tests/test_bank.py

The accounts of the tests: TST<tag>A, TST<tag>B (removed by test_core.cleanup, with their moves). The
default account of the shop is never changed: the payments of the tests are moved to TST<tag>A.
"""
import datetime

import pytest

oracledb = pytest.importorskip('oracledb')
import test_api  # noqa: E402
import test_core  # noqa: E402
from test_api import api, get, post, users  # noqa: E402,F401  (its fixtures: the jar, a manager and a cashier)
from test_core import DSN  # noqa: E402

pytestmark = pytest.mark.skipif(not DSN, reason='MM_DSN not set (user/password@host:port/service)')
env = test_core.env

TODAY = datetime.date.today()
Y = TODAY.year
# two IBANs of the lab, right by mod 97 (GR, 27 characters)
IBAN_A = 'GR1009900000000000000009901'
IBAN_B = 'GR8009900000000000000009902'


def fn(db, name, rtype, *args):
    return db.cur.callfunc('mm_bank.' + name, rtype, list(args))


def fails(db, code, name, *args, rtype=int):
    db.cur.execute('savepoint before_fail')          # (what the test did before it: kept)
    with pytest.raises(oracledb.DatabaseError) as e:
        if rtype is None:
            db.cur.callproc('mm_bank.' + name, list(args))
        else:
            fn(db, name, rtype, *args)
    db.cur.execute('rollback to savepoint before_fail')
    assert f'MM-{code}' in str(e.value), str(e.value)


def bal(db, acc, d=None):
    return float(fn(db, 'balance', float, acc, d or TODAY))


@pytest.fixture(scope='module')
def bank(env):
    """the two accounts of the tests"""
    db, ids = env
    t = ids['tag']
    a = fn(db, 'save_account', int, f'tst{t}a', 'Test A', 'Τράπεζα (lab)', 'GR10 0990 0000 0000 0000 0009 901', 'Y', 9990)
    b = fn(db, 'save_account', int, f'TST{t}B', 'Test B', None, None, 'Y', 9991)
    db.commit()
    return db, ids, a, b


def test_accounts_and_iban(bank):
    db, ids, a, b = bank
    t = ids['tag']
    assert fn(db, 'iban_ok', str, IBAN_A) == 'Y' and fn(db, 'iban_ok', str, 'GB82 WEST 1234 5698 7654 32') == 'Y'
    assert fn(db, 'iban_ok', str, 'GR1009900000000000000009902') == 'N'       # a digit wrong
    assert fn(db, 'iban_ok', str, 'GR55') == 'N' and fn(db, 'iban_ok', str, None) == 'N'
    fails(db, 501, 'save_account', ' ', 'x')
    fails(db, 502, 'save_account', 'TSTX', 'x', None, 'GR1009900000000000000009902')
    assert db.one('select code, name, iban, active from mm_bank_account where id = :a', a=a) == \
        (f'TST{t}A', 'Test A', IBAN_A, 'Y')
    # the same code: changed, not a new one
    assert fn(db, 'save_account', int, f'TST{t}B', 'Test B2', 'Τράπεζα Β (lab)', IBAN_B, 'Y', 9991) == b
    assert db.one('select name, iban from mm_bank_account where id = :b', b=b) == ('Test B2', IBAN_B)
    db.commit()


def test_a_payment_by_bank(bank):
    db, ids, a, b = bank
    # by bank: into the default account at once (the shop has one: the demo's, or this test's)
    r = db.cur.callfunc('mm_core.receive', int, [ids['customer'], 40, 'BANK'])
    acc, amount, kind, st = db.one('select account_id, amount, kind, status from mm_bank_move where payment_id = :p', p=r)
    assert acc == fn(db, 'default_account', int) and (float(amount), kind, st) == (40, 'PAYMENT', 'P')
    # into the account of the tests; a payment to a supplier: out
    db.cur.callproc('mm_bank.set_account', [r, a])
    p = db.cur.callfunc('mm_core.pay', int, [ids['supplier'], 15, 'BANK'])
    db.cur.callproc('mm_bank.set_account', [p, a])
    assert db.one('select count(*), sum(amount) from mm_bank_move where account_id = :a and status = :s', a=a, s='P') == (2, 25)
    assert db.one('select bank_account_id from mm_payment where id = :p', p=r) == (a,)
    assert bal(db, a) == 25
    # cancelled: its move too
    db.cur.callproc('mm_core.cancel_payment', [p])
    assert db.one('select status from mm_bank_move where payment_id = :p', p=p) == ('C',)
    assert bal(db, a) == 40
    # cash: not by bank (MM-510); its move: only with the payment (MM-508)
    c = db.cur.callfunc('mm_core.receive', int, [ids['customer'], 5, 'CASH'])
    assert db.one('select count(*) from mm_bank_move where payment_id = :p', p=c) == (0,)
    fails(db, 510, 'set_account', c, a, rtype=None)
    m = db.one('select id from mm_bank_move where payment_id = :p', p=r)[0]
    fails(db, 508, 'cancel_move', m, rtype=None)
    db.commit()


def test_moves_by_hand(bank):
    db, ids, a, b = bank
    before = bal(db, a)
    # the opening balance: once (MM-503)
    o = fn(db, 'opening', int, b, 1000, TODAY - datetime.timedelta(days=40))
    fails(db, 503, 'opening', b, 5)
    fails(db, 504, 'add_move', b, 'PAY', 5)
    fails(db, 504, 'add_move', b, 'FEE', 0)
    # charges always out, interest always in, other with its sign
    fn(db, 'add_move', int, b, 'FEE', 7.5)
    fn(db, 'add_move', int, b, 'interest', -2)
    fn(db, 'add_move', int, b, 'OTHER', -0.5, TODAY, 'Διόρθωση')
    assert [(k, float(v)) for k, v in db.cur.execute(
        "select kind, amount from mm_bank_move where account_id = :b and kind <> 'OPEN' order by id", b=b)] == \
        [('FEE', -7.5), ('INTEREST', 2), ('OTHER', -0.5)]
    assert bal(db, b) == 994
    # a transfer: two moves; cancelled: both
    t = fn(db, 'transfer', int, b, a, 100)
    assert bal(db, b) == 894 and bal(db, a) == before + 100
    fails(db, 506, 'transfer', a, a, 1)
    fails(db, 504, 'transfer', b, a, -1)
    pair = db.one('select pair_id from mm_bank_move where id = :t', t=t)[0]
    assert db.one('select account_id, amount, pair_id from mm_bank_move where id = :p', p=pair) == (a, 100, t)
    db.cur.callproc('mm_bank.cancel_move', [pair])
    assert db.one('select count(*) from mm_bank_move where id in (:t, :p) and status = :s', t=t, p=pair, s='C') == (2,)
    assert bal(db, b) == 994 and bal(db, a) == before
    fails(db, 507, 'cancel_move', t, rtype=None)
    fails(db, 507, 'cancel_move', -1, rtype=None)
    # the opening, cancelled: another may be given
    db.cur.callproc('mm_bank.cancel_move', [o])
    fn(db, 'opening', int, b, 1000, TODAY - datetime.timedelta(days=40))
    # a deposit and a withdrawal without a register (the cash of the office); with a register: its open Z
    fn(db, 'deposit', int, b, 300)
    fn(db, 'withdraw', int, b, 50)
    assert bal(db, b) == 1244
    fails(db, 505, 'deposit', b, 10, -1)
    fails(db, 504, 'deposit', b, 0)
    # an account not active: no moves (MM-511)
    fn(db, 'save_account', int, db.one('select code from mm_bank_account where id = :b', b=b)[0], 'Test B2', None, None, 'N')
    fails(db, 511, 'add_move', b, 'FEE', 1)
    fn(db, 'save_account', int, db.one('select code from mm_bank_account where id = :b', b=b)[0], 'Test B2', None, IBAN_B, 'Y', 9991)
    db.commit()


def test_a_deposit_from_the_till(bank):
    """the cash of the open Z of a register to the bank: out of the Z, into the account; cancelled: back"""
    db, ids, a, b = bank
    reg = ids['reg']
    opened = None
    if db.one("select count(*) from mm_z where register_id = :r and status = 'O'", r=reg)[0] == 0:
        opened = db.cur.callfunc('mm_core.open_z', int, [reg, 100])
    d = fn(db, 'deposit', int, b, 60, reg)
    cm = db.one('select cash_move_id from mm_bank_move where id = :d', d=d)[0]
    assert db.one('select kind, payment, amount from mm_cash_move where id = :c', c=cm) == ('OUT', 'CASH', -60)
    db.cur.callproc('mm_bank.cancel_move', [d])
    z = db.one('select z_id from mm_cash_move where id = :c', c=cm)[0]
    assert db.one("select sum(amount) from mm_cash_move where z_id = :z and note like '%τράπεζα%'", z=z) == (0,)
    w = fn(db, 'withdraw', int, b, 20, reg)
    assert db.one('select c.amount from mm_bank_move m join mm_cash_move c on c.id = m.cash_move_id where m.id = :w', w=w) == (20,)
    db.cur.callproc('mm_bank.cancel_move', [w])
    if opened:
        db.cur.callfunc('mm_core.close_z', int, [reg])
    db.commit()


def test_the_carry_over_of_a_year(bank):
    """no closing, no opening: the balance at the end of 31/12 is the one of 1/1 (the moves before it)"""
    db, ids, a, b = bank
    last = datetime.date(Y - 1, 12, 31)
    first = datetime.date(Y, 1, 1)
    x = fn(db, 'add_move', int, a, 'INTEREST', 3.21, last, 'Τόκοι του χρόνου')
    carry = db.one("select nvl(sum(amount), 0) from mm_bank_move where account_id = :a and status = 'P' "
                   "and move_date < :f", a=a, f=first)[0]
    assert bal(db, a, last) == float(carry)
    assert bal(db, a, last) - bal(db, a, last - datetime.timedelta(days=1)) == pytest.approx(3.21)
    db.cur.callproc('mm_bank.cancel_move', [x])
    db.commit()


def test_api_bank(bank, api, users):
    db, ids, a, b = bank
    t = ids['tag']
    A = f'TST{t}A'
    get(api, '/api/bank', token='CASHIER', status=403)
    post(api, f'/api/bank/{A}/moves', {'kind': 'FEE', 'amount': 1}, token='CASHIER', status=403)
    r = get(api, '/api/bank')
    acc = {x['code']: x for x in r['rows']}
    assert acc[A]['iban'] == IBAN_A and acc[A]['balance'] == bal(db, a) and r['default'] and 'n' in r['unattached']
    # an account: new, then a wrong IBAN
    post(api, '/api/bank', {'code': f'TST{t}C', 'name': 'Test C', 'iban': 'GR53 0990 0000 0000 0000 0009 903', 'sort_no': 9992})
    assert post(api, '/api/bank', {'code': f'TST{t}D', 'name': 'x', 'iban': 'GR00 1234'}, status=400)['error'] == 'MM-502'
    assert post(api, '/api/bank', {'code': f'TST{t}D', 'name': 'x', 'iban': IBAN_A}, status=400)['error'] == 'MM-512'
    C = f'TST{t}C'
    # its opening of last year, moves of last year and this one: the ledger of this year starts from the carry-over
    post(api, f'/api/bank/{C}/open', {'amount': 500, 'date': f'{Y - 1}-06-30'})
    post(api, f'/api/bank/{C}/moves', {'kind': 'FEE', 'amount': 12, 'date': f'{Y - 1}-12-31'})
    post(api, f'/api/bank/{C}/deposit', {'amount': 200, 'date': f'{Y}-01-02', 'note': 'Τα μετρητά της Πρωτοχρονιάς'})
    post(api, f'/api/bank/{C}/transfer', {'to': A, 'amount': 50, 'date': f'{Y}-01-03'})
    assert post(api, f'/api/bank/{C}/transfer', {'to': C, 'amount': 5}, status=400)['error'] == 'MM-506'
    led = get(api, f'/api/bank/{C}?from={Y}-01-01&to={Y}-12-31')
    assert (led['open'], led['in'], led['out'], led['close']) == (488, 200, 50, 638)
    assert [(m['kind'], m['amount'], m['balance']) for m in led['rows']] == [('DEPOSIT', 200, 688), ('TRANSFER', -50, 638)]
    last = get(api, f'/api/bank/{C}?from={Y - 1}-01-01&to={Y - 1}-12-31')
    assert (last['open'], last['close']) == (0, led['open'])
    assert get(api, f'/api/bank/{C}?from={Y}-02-01&to={Y}-01-01', status=400)['error'] == 'bad_period'
    get(api, '/api/bank/NOSUCH', status=404)
    # cancelled: out of the balance, still in the list
    tr = led['rows'][1]['id']
    post(api, f'/api/bank-moves/{tr}/cancel')
    led = get(api, f'/api/bank/{C}?from={Y}-01-01&to={Y}-12-31')
    assert led['close'] == 688 and led['rows'][1]['status'] == 'C' and 'balance' not in led['rows'][1]
    # a receipt by bank into an account of the tests
    p = post(api, '/api/payments', {'kind': 'R', 'partner_id': ids['customer'], 'amount': 9.99, 'method': 'BANK', 'bank_account': C})
    assert p['bank_account'] == C
    assert get(api, f'/api/bank/{C}')['close'] == 697.99
    # the change of the year: 31/12 and 1/1 the same, for each account and the customers and the suppliers
    ye = get(api, f'/api/reports/year-end?year={Y - 1}')
    c = next(x for x in ye['bank'] if x['code'] == C)
    assert (c['open_year'], c['in_year'], c['out_year'], c['close_year'], c['open_next']) == (0, 500, 12, 488, 488)
    assert all(x['close_year'] == x['open_next'] for x in ye['bank'] + ye['partners'])
    assert {x['kind'] for x in ye['partners']} <= {'C', 'S'}
    get(api, '/api/reports/year-end', token='CASHIER', status=403)


def test_web_bank(bank, api, users):
    """the pages in a browser (bank_check.js): the accounts, the ledger of one with its carry-over, a move, the year"""
    import os
    import shutil
    import subprocess
    if not shutil.which('node') or subprocess.run(['node', '-e', "require('playwright')"], capture_output=True).returncode:
        pytest.skip('no Playwright for node')
    db, ids, a, b = bank
    e = dict(os.environ, BASE=api, MGR=users['MANAGER'], PW=test_api.PW, ACC=f'TST{ids["tag"]}C', YEAR=str(Y),
             SHOTS=os.environ.get('MM_WEB_SHOTS', ''))
    r = subprocess.run(['node', os.path.join(os.path.dirname(__file__), 'bank_check.js')], env=e,
                       capture_output=True, text=True, timeout=120)
    print(r.stdout, r.stderr)
    assert r.returncode == 0 and '== bank OK' in r.stdout, r.stdout + r.stderr
