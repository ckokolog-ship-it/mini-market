"""test_shift.py -- the shifts of the cashiers (db/MM_SHIFT.sql, Shift.java, the pages #/shifts and
#/reports/shifts) in a live database and a mm-api of the tests.

    MM_DSN=mm/<password>@localhost:1521/FREEPDB1 python3 -m pytest tests/test_shift.py

On the register TST of test_core (its shifts removed by its cleanup).
"""
import pytest

oracledb = pytest.importorskip('oracledb')
import test_api  # noqa: E402
import test_core  # noqa: E402
from test_api import api, get, post, users  # noqa: E402,F401  (its fixtures: the jar, a manager and a cashier)
from test_core import DSN, close_open_z, retail  # noqa: E402

pytestmark = pytest.mark.skipif(not DSN, reason='MM_DSN not set (user/password@host:port/service)')
env = test_core.env


def sh(db, name, rtype, *args):
    return db.cur.callfunc('mm_shifts.' + name, rtype, list(args))


def fails(db, code, name, *args, rtype=int):
    db.cur.execute('savepoint before_fail')
    with pytest.raises(oracledb.DatabaseError) as e:
        sh(db, name, rtype, *args)
    db.cur.execute('rollback to savepoint before_fail')
    assert f'MM-{code}' in str(e.value), str(e.value)


def report(db, sid):
    db.cur.execute('select username, docs, credits, total, cash, card, in_out, start_cash, end_cash, expected_cash, '
                   'difference, status, ended_by from mm_shift_report where id = :i', i=sid)
    r = db.cur.fetchone()
    return tuple(float(x) if isinstance(x, (int, float)) else x for x in r)


def test_a_shift(env):
    db, ids = env
    reg = ids['reg']
    me = f'tsts{ids["tag"].lower()}'
    db.cur.callproc('dbms_session.set_identifier', [me])
    try:
        close_open_z(db, reg)
        fails(db, 531, 'start_shift', reg, 50)                                  # no open Z
        db.fn('open_z', int, reg, 50)
        fails(db, 534, 'start_shift', reg, -1)
        s = sh(db, 'start_shift', int, reg, 50)
        assert sh(db, 'open_shift_of', int, reg) == s
        fails(db, 532, 'start_shift', reg, 0)                                   # one at a register
        db.commit()
        retail(db, ids, [('b', 2)])                                             # 4,52 cash
        retail(db, ids, [('a', 1)], payment='CARD')                             # 12,40 card: not in the drawer
        db.proc('cash_in_out', reg, -3, 'Ψιλά (test)')
        assert float(sh(db, 'expected', float, s)) == 51.52
        assert sh(db, 'end_shift', int, reg, 50, 'λείπουν ψιλά') == s
        assert report(db, s) == (me, 2, 0, 16.92, 4.52, 12.4, -3, 50, 50, 51.52, -1.52, 'C', me)
        fails(db, 533, 'end_shift', reg, 1)                                     # none open
        # another one, left open: the Z closed, it ends with it (not counted)
        s2 = sh(db, 'start_shift', int, reg, 51.52)
        db.commit()
        close_open_z(db, reg)
        assert report(db, s2)[-5:] == (None, 51.52, None, 'C', 'Z')
        # in the history
        assert db.one("select count(*) from mm_audit_log where action in ('SHIFT_START', 'SHIFT_END') and ref_type = 'SHIFT' "
                      "and ref_id in (:a, :b) and ref_text = :u", a=s, b=s2, u=me) == (3,)
    finally:
        db.cur.callproc('dbms_session.clear_identifier')


def test_api_shifts(env, api, users):
    db, ids = env
    reg = ids['reg']
    close_open_z(db, reg)
    db.fn('open_z', int, reg, 0)
    db.commit()
    cashier = users['CASHIER']
    get(api, '/api/reports/shifts', token='CASHIER', status=403)
    r = get(api, '/api/shifts', token='CASHIER')
    tst = next(x for x in r['registers'] if x['register'] == 'TST')
    assert tst['shift_id'] is None
    s = post(api, '/api/shifts/TST/start', {'start_cash': 20}, token='CASHIER')
    assert s['username'] == cashier and s['status'] == 'O' and s['start_cash'] == 20
    assert post(api, '/api/shifts/TST/start', {'start_cash': 0}, status=400)['error'] == 'MM-532'
    tst = next(x for x in get(api, '/api/shifts')['registers'] if x['register'] == 'TST')
    assert (tst['username'], tst['expected_cash']) == (cashier, 20)
    # the shift of another: only the manager (END_ANY)
    db.cur.execute("update mm_shift set username = 'tstother' where id = :i", i=s['id'])
    db.commit()
    assert post(api, '/api/shifts/TST/end', {'end_cash': 20}, token='CASHIER', status=403)['error'] == 'forbidden'
    db.cur.execute('update mm_shift set username = :u where id = :i', u=cashier, i=s['id'])
    db.commit()
    e = post(api, '/api/shifts/TST/end', {'end_cash': 21, 'note': 'ένα ευρώ πάνω'}, token='CASHIER')
    assert (e['status'], e['end_cash'], e['expected_cash'], e['difference']) == ('C', 21, 20, 1)
    assert get(api, '/api/shifts', token='CASHIER')['mine'][0]['id'] == s['id']
    assert post(api, '/api/shifts/NOSUCH/start', {}, status=404)
    rep = get(api, f'/api/reports/shifts?user={cashier}')
    assert [x['id'] for x in rep['rows']] == [s['id']] and rep['cashiers'][0]['difference'] == 1
    assert rep['cashiers'][0]['username'] == cashier and rep['cashiers'][0]['shifts'] == 1
    assert get(api, '/api/reports/shifts?from=2026-02-01&to=2026-01-01', status=400)['error'] == 'bad_period'
    close_open_z(db, reg)


def test_web_shifts(env, api, users):
    """the pages in a browser (shift_check.js): a shift started and ended; the report"""
    import os
    import shutil
    import subprocess
    if not shutil.which('node') or subprocess.run(['node', '-e', "require('playwright')"], capture_output=True).returncode:
        pytest.skip('no Playwright for node')
    db, ids = env
    close_open_z(db, ids['reg'])
    db.fn('open_z', int, ids['reg'], 0)
    db.commit()
    e = dict(os.environ, BASE=api, CASHIER=users['CASHIER'], MGR=users['MANAGER'], PW=test_api.PW,
             SHOTS=os.environ.get('MM_WEB_SHOTS', ''))
    r = subprocess.run(['node', os.path.join(os.path.dirname(__file__), 'shift_check.js')], env=e,
                       capture_output=True, text=True, timeout=120)
    print(r.stdout, r.stderr)
    close_open_z(db, ids['reg'])
    assert r.returncode == 0 and '== shifts OK' in r.stdout, r.stdout + r.stderr
