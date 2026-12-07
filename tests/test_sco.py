"""test_sco.py -- the self-checkouts (db/MM_SCO.sql) in a live database.

    MM_DSN=mm/<password>@localhost:1521/FREEPDB1 python3 -m pytest tests/test_sco.py

The register TST of test_core.py made a self-checkout; its items (TST..), one of them asking for the
age. The simulation moves only TST (sim_tick of one kiosk) and is stopped before it pays: its receipts
would take items of the shop. All of it removed at the end (test_core.cleanup).
"""
import pytest

oracledb = pytest.importorskip('oracledb')
import test_core  # noqa: E402
from test_core import DSN  # noqa: E402

pytestmark = pytest.mark.skipif(not DSN, reason='MM_DSN not set (user/password@host:port/service)')
env = test_core.env


def sco(db, name, *args, rtype=None):
    if rtype:
        return db.cur.callfunc('mm_sco.' + name, rtype, list(args))
    db.cur.callproc('mm_sco.' + name, list(args))
    return None


def fails(db, code, name, *args, rtype=None):
    with pytest.raises(oracledb.DatabaseError) as e:
        sco(db, name, *args, rtype=rtype)
    db.conn.rollback()
    assert f'MM-{code}' in str(e.value), str(e.value)


def state(db, reg):
    return db.one('select status, doc_id, alert, age_ok, sim from mm_sco_state where register_id = :r', r=reg)


def code(db, item):
    return db.one('select code from mm_item where id = :i', i=item)[0]


@pytest.fixture(scope='module')
def kiosk(env):
    db, ids = env
    reg = ids['reg']
    db.cur.execute("update mm_register set kind = 'SCO' where id = :r", r=reg)
    db.cur.execute("update mm_item set age_check = 'Y' where id = :i", i=ids['a'])
    db.commit()
    yield db, ids, reg
    db.conn.rollback()
    sco(db, 'set_sim', reg, 'N')
    sco(db, 'cancel', reg)
    db.commit()
    test_core.close_open_z(db, reg)


def test_a_till_is_not_a_kiosk(env):
    db, ids = env
    db.cur.execute("insert into mm_register (code, name) values ('TSTP', 'Test till') returning id into :v",
                   v=(v := db.cur.var(int)))
    reg = v.getvalue()[0]
    try:
        fails(db, 302, 'start_', reg, rtype=int)
    finally:
        db.conn.rollback()


def test_scan_pay_receipt(kiosk):
    db, ids, reg = kiosk
    fails(db, 309, 'pay', reg, 'CARD', rtype=int)                  # an empty basket
    sco(db, 'scan', reg, code(db, ids['b']), 2, rtype=int)
    db.commit()                                                   # (a failed call rolls back)
    st = state(db, reg)
    assert st[0] == 'BUSY' and st[1] and st[2] is None
    doc = st[1]
    # its Z opened by itself, with no cash
    z = db.fn('open_z_of', int, reg)
    assert z
    fails(db, 305, 'scan', reg, code(db, ids['b']), 0, rtype=int)
    fails(db, 305, 'scan', reg, code(db, ids['b']), 1.5, rtype=int)
    fails(db, 306, 'scan', reg, 'NO-SUCH-CODE', rtype=int)
    fails(db, 310, 'pay', reg, 'CREDIT', rtype=int)
    paid = sco(db, 'pay', reg, 'CARD', rtype=int)
    db.commit()
    assert paid == doc
    d = db.one('select doc_type, status, payment, total, z_id, doc_no from mm_doc where id = :d', d=doc)
    assert d[:5] == ('ALP', 'P', 'CARD', 4.52, z) and d[5]
    assert state(db, reg)[:3] == ('IDLE', None, None)
    kinds = [r[0] for r in db.cur.execute(
        'select kind from mm_sco_event where register_id = :r and doc_id = :d order by id', r=reg, d=doc)]
    assert kinds == ['START', 'SCAN', 'PAY']


def test_age_alert_blocks_until_cleared(kiosk):
    db, ids, reg = kiosk
    sco(db, 'scan', reg, code(db, ids['a']), rtype=int)
    db.commit()
    st = state(db, reg)
    assert st[2] == 'AGE' and st[3] == 'N'
    fails(db, 304, 'scan', reg, code(db, ids['b']), rtype=int)    # waits for the attendant
    fails(db, 304, 'pay', reg, 'CASH', rtype=int)
    sco(db, 'clear', reg, 'ταυτότητα')
    db.commit()
    assert state(db, reg)[2:4] == (None, 'Y')
    fails(db, 311, 'clear', reg)                                  # nothing to clear
    sco(db, 'scan', reg, code(db, ids['a']), rtype=int)           # the age once for the basket
    assert state(db, reg)[2] is None
    sco(db, 'pay', reg, 'CASH', rtype=int)
    db.commit()
    assert state(db, reg)[3] == 'N'                               # the next customer: asked again


def test_remove_help_cancel(kiosk):
    db, ids, reg = kiosk
    line = sco(db, 'scan', reg, code(db, ids['b']), rtype=int)
    db.commit()
    fails(db, 308, 'remove_line', reg, -1)
    sco(db, 'remove_line', reg, line)
    assert state(db, reg)[2] == 'REMOVE'
    assert db.one('select count(*) from mm_doc_line where id = :l', l=line) == (0,)
    sco(db, 'clear', reg)
    db.commit()
    sco(db, 'help', reg)
    assert state(db, reg)[2] == 'HELP'
    sco(db, 'clear', reg)
    doc = state(db, reg)[1]
    sco(db, 'cancel', reg)
    db.commit()
    assert state(db, reg)[:2] == ('IDLE', None)
    assert db.one('select count(*) from mm_doc where id = :d', d=doc) == (0,)


def test_off_and_on(kiosk):
    db, ids, reg = kiosk
    sco(db, 'scan', reg, code(db, ids['b']), rtype=int)
    db.commit()
    fails(db, 312, 'set_on', reg, 'N')                            # a customer at it
    sco(db, 'cancel', reg)
    sco(db, 'set_on', reg, 'N')
    db.commit()
    assert state(db, reg)[0] == 'OFF'
    fails(db, 303, 'scan', reg, code(db, ids['b']), rtype=int)
    fails(db, 313, 'set_on', reg, 'X')
    sco(db, 'set_on', reg, 'Y')
    db.commit()
    assert state(db, reg)[0] == 'IDLE'


def test_a_draft_paid_elsewhere_frees_the_kiosk(kiosk):
    db, ids, reg = kiosk
    sco(db, 'scan', reg, code(db, ids['b']), rtype=int)
    doc = state(db, reg)[1]
    db.proc('delete_doc', doc)
    sco(db, 'help', reg)                                          # (any call: the state again)
    st = state(db, reg)
    assert st[0] == 'IDLE' and st[1] is None
    sco(db, 'clear', reg)
    db.commit()


def test_simulation_steps(kiosk):
    db, ids, reg = kiosk
    fails(db, 313, 'set_sim', reg, 'X')
    sco(db, 'set_sim', reg, 'Y')
    # a customer comes (60% a step): at most 30 steps
    for _ in range(30):
        sco(db, 'sim_tick', reg, rtype=int)
        if state(db, reg)[0] == 'BUSY':
            break
    assert state(db, reg)[0] == 'BUSY'
    cust = db.one('select customer from mm_sco_state where register_id = :r', r=reg)[0]
    assert cust.endswith('(lab)')
    # it scans, never pays here (its receipt would take items of the shop)
    db.cur.execute('update mm_sco_state set sim_items = 99 where register_id = :r', r=reg)
    for _ in range(4):
        db.cur.execute("update mm_sco_state set alert_at = sysdate - 1 where register_id = :r and alert is not null", r=reg)
        sco(db, 'sim_tick', reg, rtype=int)
    doc = state(db, reg)[1]
    assert doc and db.one('select count(*) from mm_doc_line where doc_id = :d', d=doc)[0] >= 1
    assert db.one("select count(*) from mm_sco_event where register_id = :r and kind = 'SCAN' and by_user = 'sim'",
                  r=reg)[0] >= 1
    assert db.one("select count(*) from mm_sco_event where register_id = :r and kind = 'ERROR'", r=reg) == (0,)
    sco(db, 'set_sim', reg, 'N')
    sco(db, 'cancel', reg)
    db.commit()


def test_the_monitor_view(kiosk):
    db, ids, reg = kiosk
    r = db.one('select status, today_receipts, today_total from mm_sco_v where register_id = :r', r=reg)
    assert r[0] == 'IDLE' and r[1] >= 2 and r[2] > 0


# -- the REST service (mm-api: /api/sco) -----------------------------------------------------------------
from test_api import api, get, post, users  # noqa: E402,F401  (its fixtures: the jar, a manager and a cashier)


def test_api_kiosk_and_monitor(kiosk, api, users):
    db, ids, reg = kiosk
    # the till of the pages: not on a self-checkout
    assert all(r['code'] != 'TST' for r in get(api, '/api/pos', token='CASHIER')['rows'])
    get(api, '/api/pos/TST', status=404, token='CASHIER')
    get(api, '/api/sco/T1', status=404, token='CASHIER')          # a till is not a kiosk
    s = get(api, '/api/sco/TST', token='CASHIER')
    assert s['code'] == 'TST' and s['status'] == 'IDLE' and s['lines'] == []
    s = post(api, '/api/sco/TST/scan', {'code': code(db, ids['b']), 'qty': 3}, token='CASHIER')
    assert s['status'] == 'BUSY' and s['lines'][0]['qty'] == 3 and s['total'] == 6.78
    s = post(api, '/api/sco/TST/scan', {'code': code(db, ids['a'])}, token='CASHIER')
    assert s['alert'] == 'AGE'
    e = post(api, '/api/sco/TST/pay', {'payment': 'CARD'}, token='CASHIER', status=400)
    assert e['error'] == 'MM-304'
    # the attendant: the kiosk on the monitor, its alert cleared
    m = get(api, '/api/sco', token='CASHIER')
    k = next(x for x in m['kiosks'] if x['code'] == 'TST')
    assert k['alert'] == 'AGE' and k['basket_lines'] == 2 and k['lines']
    assert {'receipts', 'total', 'avg_basket', 'card', 'cash', 'alerts'} <= set(m['day'])
    m = post(api, '/api/sco/TST/clear', {'note': 'ταυτότητα'}, token='CASHIER')
    assert next(x for x in m['kiosks'] if x['code'] == 'TST')['alert'] is None
    line = s['lines'][0]['id']
    s = post(api, '/api/sco/TST/remove', {'line_id': line}, token='CASHIER')
    assert s['alert'] == 'REMOVE' and len(s['lines']) == 1
    post(api, '/api/sco/TST/clear', token='CASHIER')
    s = post(api, '/api/sco/TST/pay', {'payment': 'CASH'}, token='CASHIER')
    assert s['status'] == 'IDLE' and s['paid']['payment'] == 'CASH' and s['paid']['total'] == 12.40
    r = get(api, '/api/sco/TST/receipt/%d' % s['paid']['id'], token='CASHIER')
    assert r['register'] == 'TST' and r['doc_no'] == s['paid']['doc_no'] and len(r['lines']) == 1
    m = get(api, '/api/sco', token='MANAGER')
    pay = next(x for x in m['events'] if x['code'] == 'TST' and x['kind'] == 'PAY')
    assert pay['doc_id'] == s['paid']['id'] and pay['by_user'] == users['CASHIER']


def test_api_rights(kiosk, api, users):
    # a cashier: no simulation; a manager: on and off (the setting kept as it was)
    post(api, '/api/sco/sim', {'on': 'Y'}, token='CASHIER', status=403)
    post(api, '/api/sco/TST/sim', {'sim': 'Y'}, token='CASHIER', status=403)
    was = get(api, '/api/sco')['sim']
    try:
        assert post(api, '/api/sco/sim', {'on': 'N'})['sim'] == 'N'
        post(api, '/api/sco/sim', {'on': 'maybe'}, status=400)
        # a kiosk of the simulation: not by people (the simulation off meanwhile: mm-api does not move it)
        post(api, '/api/sco/TST/sim', {'sim': 'Y'})
        try:
            e = post(api, '/api/sco/TST/scan', {'code': 'X'}, token='CASHIER', status=409)
            assert e['error'] == 'simulated'
        finally:
            post(api, '/api/sco/TST/sim', {'sim': 'N'})
    finally:
        post(api, '/api/sco/sim', {'on': was})
    # closed and open again
    post(api, '/api/sco/TST/power', {'on': 'N'}, token='CASHIER')
    assert get(api, '/api/sco/TST', token='CASHIER')['status'] == 'OFF'
    post(api, '/api/sco/TST/power', {'on': 'Y'}, token='CASHIER')
    # no login: none of it
    get(api, '/api/sco', status=401, token=None)
