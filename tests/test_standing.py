"""test_standing.py -- the standing orders of the customers (db/MM_STANDING.sql, Standing.java, the page #/standing)
in a live database and a mm-api of the tests: their rules (MM-221 .. MM-226), the orders of a day made once, with
their lines and their address, what is left out, and the orders waiting in «Προς διανομή» of the deliveries.

    MM_DSN=mm/<password>@localhost:1521/FREEPDB1 python3 -m pytest tests/test_standing.py

The items and the customer of test_core; the standing orders 'Test ...' (removed by its cleanup, their orders with
them). The worker of the mm-api of the tests does not run (MM_STANDING_FIRST: a day): the orders are made here.
"""
import datetime

import pytest

oracledb = pytest.importorskip('oracledb')
import test_core  # noqa: E402
from test_api import api, get, post, users  # noqa: E402,F401  (its fixtures: the jar, a manager and a cashier)
from test_core import DSN  # noqa: E402

pytestmark = pytest.mark.skipif(not DSN, reason='MM_DSN not set (user/password@host:port/service)')
env = test_core.env

TODAY = datetime.date.today()
A = (37.975490, 23.734910)          # Syntagma


def iso_day(d):
    return d.isoweekday()           # 1 Monday .. 7 Sunday, as MM_STANDING


def ahead(days, weekday=None):
    """a day at least <days> from today; on that day of the week, when given"""
    d = TODAY + datetime.timedelta(days=days)
    while weekday and iso_day(d) != weekday:
        d += datetime.timedelta(days=1)
    return d


def st(db, name, rtype, *args, **kw):
    return db.cur.callfunc('mm_standings.' + name, rtype, list(args), kw)


def stp(db, name, *args):
    db.cur.callproc('mm_standings.' + name, list(args))


def fails(db, code, name, *args, rtype=int, **kw):
    db.cur.execute('savepoint before_fail')
    with pytest.raises(oracledb.DatabaseError) as e:
        if rtype is None:
            stp(db, name, *args)
        else:
            st(db, name, rtype, *args, **kw)
    db.cur.execute('rollback to savepoint before_fail')
    assert f'MM-{code}' in str(e.value), str(e.value)
    return str(e.value)


def save(db, ids, days, starts, name=None, ends=None, frm=None, to=None, active='Y', sid=None,
         address='Σταδίου 1, Αθήνα', lat=A[0], lon=A[1]):
    return st(db, 'save', int, sid, name or f"Test {ids['tag']} πελάτης", '2100000001', ids['customer'], days,
              address, lat, lon, frm, to, starts, ends, 'στο κουδούνι 2', active, 'tester')


def orders(db, sid):
    db.cur.execute('select id, pickup_date, status, delivery, address, window_from, window_to, notes, created_by '
                   'from mm_reservation where standing_id = :s order by pickup_date', s=sid)
    return db.cur.fetchall()


def test_its_rules(env):
    db, ids = env
    d = ahead(3)
    fails(db, 221, 'save', None, ' ', '2100000001', None, '1', 'Χ', A[0], A[1], None, None, d, None, None)
    fails(db, 221, 'save', None, 'Test x', 'abc', None, '1', 'Χ', A[0], A[1], None, None, d, None, None)
    fails(db, 221, 'save', None, 'Test x', '2100000001', 10 ** 9, '1', 'Χ', A[0], A[1], None, None, d, None, None)
    for bad in ('', '0', '8', '1a'):
        fails(db, 222, 'save', None, 'Test x', '2100000001', None, bad, 'Χ', A[0], A[1], None, None, d, None, None)
    fails(db, 223, 'save', None, 'Test x', '2100000001', None, '1', None, A[0], A[1], None, None, d, None, None)
    assert 'σημείο' in fails(db, 223, 'save', None, 'Test x', '2100000001', None, '1', 'Χ', None, None, None, None, d, None, None)
    fails(db, 223, 'save', None, 'Test x', '2100000001', None, '1', 'Χ', A[0], A[1], '18:00', None, d, None, None)
    fails(db, 223, 'save', None, 'Test x', '2100000001', None, '1', 'Χ', A[0], A[1], '20:00', '18:00', d, None, None)
    fails(db, 223, 'save', None, 'Test x', '2100000001', None, '1', 'Χ', A[0], A[1], '8:00', '10:00', d, None, None)
    fails(db, 224, 'save', None, 'Test x', '2100000001', None, '1', 'Χ', A[0], A[1], None, None, d,
          d - datetime.timedelta(days=1), None)
    fails(db, 226, 'save', 10 ** 9, 'Test x', '2100000001', None, '1', 'Χ', A[0], A[1], None, None, d, None, None)
    # the days: each once, in their order
    s = save(db, ids, '5311', d)
    assert db.one('select days, starts_on, created_by from mm_standing where id = :s', s=s) == \
        ('135', datetime.datetime.combine(d, datetime.time()), 'tester')
    # its lines: an item active, without serials; 0 out
    fails(db, 226, 'set_line', 10 ** 9, ids['a'], 1, rtype=None)
    fails(db, 225, 'set_line', s, ids['a'], -1, rtype=None)
    fails(db, 225, 'set_line', s, 10 ** 9, 1, rtype=None)
    stp(db, 'set_line', s, ids['a'], 2)
    stp(db, 'set_line', s, ids['a'], 3)                 # (again: its quantity changed)
    stp(db, 'set_line', s, ids['b'], 1)
    assert db.one('select count(*), sum(qty) from mm_standing_line where standing_id = :s', s=s) == (2, 4)
    stp(db, 'set_line', s, ids['b'], 0)
    assert db.one('select count(*) from mm_standing_line where standing_id = :s', s=s) == (1,)
    db.conn.rollback()


def test_the_day_of_the_week_whatever_the_nls(env):
    db, ids = env
    monday = datetime.date(2026, 12, 21)
    for territory in ('GREECE', 'AMERICA'):
        db.cur.execute(f"alter session set nls_territory = '{territory}'")
        assert [st(db, 'weekday', int, monday + datetime.timedelta(days=k)) for k in range(7)] == [1, 2, 3, 4, 5, 6, 7]
    db.cur.execute("alter session set nls_territory = 'GREECE'")


def test_due(env):
    db, ids = env
    d = ahead(7, weekday=3)                             # a Wednesday, a week or more from now
    s = save(db, ids, '3', d, ends=d + datetime.timedelta(days=7))
    assert st(db, 'due', str, s, d) == 'Y'
    assert st(db, 'due', str, s, d + datetime.timedelta(days=1)) == 'N'      # Thursday
    assert st(db, 'due', str, s, d - datetime.timedelta(days=7)) == 'N'      # before its start
    assert st(db, 'due', str, s, d + datetime.timedelta(days=7)) == 'Y'      # its last day
    assert st(db, 'due', str, s, d + datetime.timedelta(days=14)) == 'N'     # after its end
    save(db, ids, '3', d, sid=s, active='N')
    assert st(db, 'due', str, s, d) == 'N'
    db.conn.rollback()


def test_the_orders_of_a_day_once(env):
    db, ids = env
    d = ahead(3)
    s = save(db, ids, str(iso_day(d)), d, frm='18:00', to='20:00')
    stp(db, 'set_line', s, ids['a'], 2)
    stp(db, 'set_line', s, ids['b'], 1.5)
    db.commit()
    fails(db, 226, 'make', TODAY - datetime.timedelta(days=1))               # not in the past
    st(db, 'make', int, d - datetime.timedelta(days=1))                      # (not its day, nor started)
    assert orders(db, s) == []
    assert st(db, 'make', int, d, 'tester') >= 1
    db.commit()
    (o, day, status, delivery, address, wf, wt, notes, by), = orders(db, s)
    assert (day.date(), status, delivery, address, wf, wt, by) == (d, 'O', 'Y', 'Σταδίου 1, Αθήνα', '18:00', '20:00', 'tester')
    assert notes == f'Σταθερή παραγγελία #{s}: στο κουδούνι 2'
    assert db.one('select customer_id, phone, lat, nvl2(track_token, 1, 0) from mm_reservation where id = :o', o=o) == \
        (ids['customer'], '2100000001', A[0], 1)
    db.cur.execute('select l.item_id, l.qty, l.price, i.price from mm_reservation_line l join mm_item i on i.id = l.item_id '
                   'where l.reservation_id = :o order by l.item_id', o=o)
    lines = {r[0]: r[1:] for r in db.cur.fetchall()}
    assert {k: float(v[0]) for k, v in lines.items()} == {ids['a']: 2.0, ids['b']: 1.5}
    assert all(v[1] == v[2] for v in lines.values())                         # the price of the item that day
    assert db.one('select last_date, last_note from mm_standing where id = :s', s=s) == \
        (datetime.datetime.combine(d, datetime.time()), None)
    # once: again nothing; cancelled, not made again
    st(db, 'make', int, d)
    assert len(orders(db, s)) == 1
    db.proc('cancel_reservation', o, None, 'N')
    db.commit()
    st(db, 'make', int, d)
    assert [r[2] for r in orders(db, s)] == ['C']
    # a second order of it the same day (two mm-api at the same time): the unique index
    o2 = db.fn('new_reservation', int, f"Test {ids['tag']} twice", '2100000001', d)
    with pytest.raises(oracledb.IntegrityError):
        db.cur.execute('update mm_reservation set standing_id = :s where id = :o', s=s, o=o2)
    db.conn.rollback()
    # gone: its orders stay, without it
    stp(db, 'remove', s)
    db.commit()
    assert db.one('select standing_id, status from mm_reservation where id = :o', o=o) == (None, 'C')
    fails(db, 226, 'remove', s, rtype=None)


def test_what_cannot_go_in_is_left_out(env):
    db, ids = env
    d = ahead(4)
    s = save(db, ids, str(iso_day(d)), d)
    stp(db, 'set_line', s, ids['a'], 1)
    stp(db, 'set_line', s, ids['b'], 1)
    db.cur.execute('update mm_item set active = :n where id = :i', n='N', i=ids['b'])
    try:
        st(db, 'make', int, d)
        (o, *_), = orders(db, s)
        db.cur.execute('select item_id from mm_reservation_line where reservation_id = :o', o=o)
        assert [r[0] for r in db.cur.fetchall()] == [ids['a']]
        code_b = db.one('select code from mm_item where id = :i', i=ids['b'])[0]
        note = db.one('select last_note from mm_standing where id = :s', s=s)[0]
        assert code_b in note and 'ενεργό' in note
        # none of its items: no order that day, and why
        d2 = d + datetime.timedelta(days=7)
        db.cur.execute('update mm_item set active = :n where id = :i', n='N', i=ids['a'])
        st(db, 'make', int, d2)
        assert len(orders(db, s)) == 1
        assert 'καμία παραγγελία' in db.one('select last_note from mm_standing where id = :s', s=s)[0]
    finally:
        db.conn.rollback()


def test_today_and_the_next_days(env):
    db, ids = env
    db.cur.execute("delete from mm_setting where name = 'STANDING_AHEAD'")
    s = save(db, ids, '1234567', TODAY)
    stp(db, 'set_line', s, ids['a'], 1)
    st(db, 'make_due', int, 'tester')
    assert [r[1].date() for r in orders(db, s)] == [TODAY, TODAY + datetime.timedelta(days=1)]   # (1: today and tomorrow)
    db.cur.execute("insert into mm_setting (name, value) values ('STANDING_AHEAD', '3')")
    st(db, 'make_due', int, 'tester')
    assert len(orders(db, s)) == 4
    db.conn.rollback()


def test_the_rest_and_the_deliveries(api, env, users):
    db, ids = env
    d = ahead(5)
    get(api, '/api/standing', token='CASHIER', status=403)
    post(api, '/api/standing', {'name': 'Test x'}, token='CASHIER', status=403)
    body = {'name': f"Test {ids['tag']} REST", 'phone': '2100000002', 'days': [iso_day(d)], 'address': 'Σταδίου 1, Αθήνα',
            'lat': A[0], 'lon': A[1], 'from': None, 'to': None, 'starts_on': d.isoformat(), 'notes': None}
    assert post(api, '/api/standing', dict(body, days=[]), status=400)['error'] == 'MM-222'
    assert post(api, '/api/standing', dict(body, starts_on='24/12'), status=400)['error'] == 'bad_date'
    r = post(api, '/api/standing', body)
    sid = r['id']
    assert r['days'] == str(iso_day(d)) and r['active'] == 'Y' and r['next_date'][:10] == d.isoformat() and r['lines'] == []
    code_a = db.one('select code from mm_item where id = :i', i=ids['a'])[0]
    post(api, f'/api/standing/{sid}/lines', {'code': code_a, 'qty': 1})
    r = post(api, f'/api/standing/{sid}/lines', {'code': code_a, 'qty': 2})               # ADD: 3
    assert [(x['item_id'], x['qty']) for x in r['lines']] == [(ids['a'], 3)] and r['total'] == round(3 * 12.40, 2)
    assert post(api, f'/api/standing/{sid}/lines', {'code': 'NO-SUCH-ITEM'}, status=404)['error'] == 'not_found'
    r = post(api, f'/api/standing/{sid}', dict(body, days='1234567', starts_on=TODAY.isoformat(), active=False))
    assert r['active'] == 'N' and r['next_date'] is None
    r = post(api, f'/api/standing/{sid}', dict(body, days=[iso_day(d)]))
    assert any(x['id'] == sid for x in get(api, '/api/standing')['rows'])
    # the orders of that day: made, waiting to be delivered
    assert post(api, '/api/standing/make', {'date': (TODAY - datetime.timedelta(days=1)).isoformat()},
                status=400)['error'] == 'MM-226'
    m = post(api, '/api/standing/make', {'date': d.isoformat()})
    assert m['date'] == d.isoformat() and m['made'] >= 1
    assert post(api, '/api/standing/make', {'date': d.isoformat()})['made'] == 0
    pending = get(api, f'/api/deliveries?date={d.isoformat()}')['pending']
    mine = [x for x in pending if x['standing_id'] == sid]
    assert len(mine) == 1 and mine[0]['address'] == 'Σταδίου 1, Αθήνα' and float(mine[0]['total']) == round(3 * 12.40, 2)
    assert get(api, f'/api/standing/{sid}')['last_order_id'] == mine[0]['id']
    post(api, f'/api/standing/{sid}/lines', {'code': code_a, 'qty': 0, 'mode': 'SET'})
    assert get(api, f'/api/standing/{sid}')['lines'] == []
    assert post(api, f'/api/standing/{sid}/delete', {}) == {'ok': True}
    assert get(api, f'/api/standing/{sid}', status=404)['error'] == 'not_found'
