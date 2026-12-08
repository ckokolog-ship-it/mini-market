"""test_py.py -- the shifts of the cashiers into the payroll of the bank (db/MM_PY.sql, mm-api Py.java): who is who
(a user, its employee there), the shifts ended to go, sent through the REST to a little bank (fake_ledger.py): once,
again with the hours it has; what does not go (no employee, over 24 hours); who may.

    MM_DSN=mm/<password>@localhost:1521/FREEPDB1 python3 -m pytest tests/test_py.py
"""
import datetime
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
oracledb = pytest.importorskip('oracledb')
import test_api  # noqa: E402
from test_api import api, get, post, users  # noqa: E402,F401  (its fixtures: the jar, a manager and a cashier)
from test_core import DSN, env  # noqa: E402,F401

pytestmark = pytest.mark.skipif(not DSN, reason='MM_DSN not set')


def z_of(db, ids):
    z = db.cur.callfunc('mm_core.open_z_of', int, [ids['reg']])
    return z if z is not None else db.cur.callfunc('mm_core.open_z', int, [ids['reg'], 0])


def shift(db, ids, user, start, hours):
    """a shift ended at the register TST: from start, so many hours"""
    v = db.cur.var(int)
    db.cur.execute("insert into mm_shift (register_id, z_id, username, started_at, ended_at, status) "
                   "values (:r, :z, :u, :a, :b, 'C') returning id into :v",
                   r=ids['reg'], z=z_of(db, ids), u=user, a=start, b=start + datetime.timedelta(hours=hours), v=v)
    return v.getvalue()[0]


def fails(db, code, proc, *args):
    with pytest.raises(oracledb.DatabaseError) as e:
        db.cur.callproc(proc, list(args))
    assert 'MM-%d' % code in str(e.value)


def test_who_is_who(env):
    db, ids = env
    t = ids['tag'].lower()
    try:
        for name in ('tstpa' + t, 'tstpb' + t):
            db.cur.callfunc('mm_auth.create_user', int, [name, 'Test ' + name, 'CASHIER', 'Kodikos-2026'])
        fails(db, 581, 'mm_py.set_emp', 'nobody' + t, 7)
        db.cur.callproc('mm_py.set_emp', ['TSTPA' + t, 9001, 'Υπάλληλος (lab)'])          # (its name: lower case)
        fails(db, 582, 'mm_py.set_emp', 'tstpb' + t, 9001)                               # one employee, one user
        s1 = shift(db, ids, 'tstpa' + t, datetime.datetime(2026, 11, 2, 9), 8)
        s2 = shift(db, ids, 'tstpb' + t, datetime.datetime(2026, 11, 2, 9), 8)
        db.cur.execute('select shift_id, source, employee_id, hours from mm_py_todo where shift_id in (:a, :b) '
                       'order by shift_id', a=s1, b=s2)
        assert db.cur.fetchall() == [(s1, 'MM:SHIFT:%d' % s1, 9001, 8), (s2, 'MM:SHIFT:%d' % s2, None, 8)]
        db.cur.callproc('mm_py.sent', [s1, 'MM:SHIFT:%d' % s1, 9001, 77])
        fails(db, 583, 'mm_py.sent', s1, 'MM:SHIFT:%d' % s1, 9001, 77)
        assert db.cur.execute('select count(*) from mm_py_todo where shift_id = :a', a=s1).fetchone()[0] == 0
        db.cur.callproc('mm_py.set_emp', ['tstpa' + t, None])
        assert db.cur.execute("select count(*) from mm_py_emp where username = :u", u='tstpa' + t).fetchone()[0] == 0
    finally:
        db.conn.rollback()


def test_the_shifts_sent_once(api, users, env):
    db, ids = env
    bank = test_api.LEDGER
    cashier, manager = users['CASHIER'], users['MANAGER']
    r = get(api, '/api/py/employees')
    assert [x['id'] for x in r] == [501, 502] and set(r[0]) == {'id', 'employer_id', 'name'}   # (no AFM, no salary)
    post(api, '/api/py/map', {'username': cashier, 'employee_id': 501, 'name': r[0]['name']})
    day = datetime.datetime.now().replace(hour=0, minute=0, second=0, microsecond=0) - datetime.timedelta(days=3)
    s1 = shift(db, ids, cashier, day + datetime.timedelta(hours=22), 8)                  # a night: 22:00 to 06:00
    s2 = shift(db, ids, manager, day + datetime.timedelta(hours=9), 4)                   # no employee
    s3 = shift(db, ids, cashier, day + datetime.timedelta(days=1, hours=9), 25)          # over 24 hours
    db.commit()
    g = get(api, '/api/py')
    mine = {x['shift_id']: x for x in g['todo']}
    assert g['configured'] and mine[s1]['employee_id'] == 501 and mine[s1]['hours'] == 8
    assert mine[s2]['employee_id'] is None
    assert [u['employee_id'] for u in g['users'] if u['username'] == cashier] == [501]
    s = post(api, '/api/py/send', {'shifts': [s1, s2, s3]})
    res = {x['shift_id']: x for x in s['items']}
    assert s['sent'] == 1 and res[s1]['ok'], s
    assert 'δεν έχει εργαζόμενο' in res[s2]['error'] and 'PY-331' in res[s3]['error']
    t = bank.times[res[s1]['time_id']]
    assert (t['employee_id'], t['source']) == (501, 'MM:SHIFT:%d' % s1)
    assert t['time_in'].endswith('T22:00') and t['time_out'].endswith('T06:00')
    # again: nothing; what went lost here: the bank gives back the hours it has, no second
    assert 'Τίποτα' in post(api, '/api/py/send', {'shifts': [s1]})['items'][0]['error']
    n = len(bank.times)
    db.cur.execute('delete from mm_py_sent where shift_id = :s', s=s1)
    db.commit()
    again = post(api, '/api/py/send', {'shifts': [s1]})['items'][0]
    assert again['existing'] and again['time_id'] == res[s1]['time_id'] and len(bank.times) == n
    assert s1 in [x['shift_id'] for x in get(api, '/api/py')['sent']]
    # all that can go (with an employee): the shift of 25 hours fails again, nothing else of these
    s = post(api, '/api/py/send', {})
    assert all(x['shift_id'] != s2 for x in s['items'])
    assert [x['ok'] for x in s['items'] if x['shift_id'] == s3] == [False]
    # who may
    get(api, '/api/py', token='CASHIER', status=403)
    post(api, '/api/py/send', {}, token='CASHIER', status=403)
    post(api, '/api/py/map', {'username': 'nobody-here', 'employee_id': 5}, status=400)
    post(api, '/api/py/map', {'username': cashier, 'employee_id': None})
    assert get(api, '/api/py/X', status=404)
