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


def test_the_scales(kiosk):
    """the bagging scale against the basket; an item by the kilo weighed at the kiosk"""
    db, ids, reg = kiosk
    b = ids['b']
    unit = db.one('select unit from mm_item where id = :i', i=b)[0]
    weight = lambda g: db.cur.execute('update mm_item set weight_g = :g where id = :i', g=g, i=b)  # noqa: E731
    scale = lambda: db.one('select scale_g from mm_sco_state where register_id = :r', r=reg)[0]  # noqa: E731
    try:
        weight(250)
        sco(db, 'scan', reg, code(db, b), 2, rtype=int)
        doc = state(db, reg)[1]
        assert sco(db, 'expected_g', doc, rtype=float) == 500 and sco(db, 'unknown_n', doc, rtype=float) == 0
        assert sco(db, 'weigh', reg, 505, rtype=float) == 5 and state(db, reg)[2] is None and scale() == 505
        assert sco(db, 'weigh', reg, 300, rtype=float) == -200                    # an item not in the bag
        assert state(db, reg)[2] == 'WEIGHT'
        assert '(λείπει κάτι)' in db.one('select alert_text from mm_sco_state where register_id = :r', r=reg)[0]
        db.commit()
        fails(db, 304, 'scan', reg, code(db, b), rtype=int)
        sco(db, 'clear', reg)
        assert scale() is None                                                    # it reads again
        sco(db, 'weigh', reg, 800, rtype=float)                                   # one more than scanned
        assert state(db, reg)[2] == 'WEIGHT'
        sco(db, 'clear', reg)
        weight(None)                                                              # no known weight: only less
        sco(db, 'weigh', reg, 800, rtype=float)
        assert state(db, reg)[2] is None and sco(db, 'unknown_n', doc, rtype=float) == 2
        db.commit()
        fails(db, 316, 'weigh', reg, -1, rtype=float)
        sco(db, 'cancel', reg)
        # by the kilo: its kilos from the scale of the kiosk
        db.cur.execute("update mm_item set unit = 'KG' where id = :i", i=b)
        db.commit()
        fails(db, 314, 'scan', reg, code(db, b), rtype=int)
        fails(db, 315, 'scan', reg, code(db, b), 0.001, rtype=int)
        fails(db, 315, 'scan', reg, code(db, b), 31, rtype=int)
        sco(db, 'scan', reg, code(db, b), 0.75, rtype=int)
        doc = state(db, reg)[1]
        assert state(db, reg)[2] is None                                          # weighed: no alert
        assert sco(db, 'expected_g', doc, rtype=float) == 750
        sco(db, 'weigh', reg, 760, rtype=float)
        assert state(db, reg)[2] is None
        assert db.one('select expected_g, scale_g from mm_sco_v where register_id = :r', r=reg) == (750, 760)
    finally:
        db.conn.rollback()
        db.cur.execute('update mm_item set unit = :u, weight_g = null where id = :i', u=unit, i=b)
        sco(db, 'cancel', reg)
        db.commit()


def test_the_card_of_a_customer(kiosk):
    """the card scanned as an item: the customer of the receipt; its points used, earned when paid"""
    db, ids, reg = kiosk
    cu = ids['customer']
    card = db.cur.callfunc('mm_core.new_card', str, [cu])
    db.cur.execute('update mm_customer set points = 500 where id = :c', c=cu)
    db.commit()
    try:
        assert sco(db, 'scan', reg, card, rtype=int) is None                      # not a line
        doc = state(db, reg)[1]
        assert db.one('select customer_id from mm_doc where id = :d', d=doc) == (cu,)
        assert db.one("select count(*) from mm_sco_event where register_id = :r and kind = 'CARD'", r=reg)[0] >= 1
        sco(db, 'scan', reg, code(db, ids['b']), 4, rtype=int)                     # 4 x 2,26 = 9,04
        db.commit()
        fails(db, 191, 'use_points', reg, 50)                                     # less than POINTS_MIN
        sco(db, 'use_points', reg, 100)                                           # 1,00 €
        assert db.one('select total, points_used from mm_doc where id = :d', d=doc) == (8.04, 100)
        d = sco(db, 'pay', reg, 'CARD', rtype=int)
        assert d == doc
        assert db.one('select points from mm_customer where id = :c', c=cu) == (500 - 100 + 8,)
        db.commit()
        fails(db, 317, 'card', reg, '0000000000000')
    finally:
        db.conn.rollback()
        sco(db, 'cancel', reg)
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


def test_api_scales(kiosk, api, users):
    db, ids, reg = kiosk
    c = code(db, ids['b'])
    post(api, f'/api/items/{c}/sco', {'weight_g': 250, 'age_check': 'N'}, token='CASHIER', status=403)
    post(api, f'/api/items/{c}/sco', {'weight_g': -1, 'age_check': 'N'}, token='MANAGER', status=400)
    x = post(api, f'/api/items/{c}/sco', {'weight_g': 250, 'age_check': 'N'}, token='MANAGER')
    assert x['weight_g'] == 250 and x['age_check'] == 'N'
    assert get(api, f'/api/items/{c}', token='CASHIER')['weight_g'] == 250
    try:
        s = post(api, '/api/sco/TST/scan', {'code': c, 'qty': 2}, token='CASHIER')
        assert s['expected_g'] == 500 and s['lines'][0]['weight_g'] == 250
        s = post(api, '/api/sco/TST/weigh', {'grams': 498}, token='CASHIER')
        assert s['alert'] is None and s['scale_g'] == 498
        s = post(api, '/api/sco/TST/weigh', {'grams': 250}, token='CASHIER')
        assert s['alert'] == 'WEIGHT'
        post(api, '/api/sco/TST/weigh', {}, token='CASHIER', status=400)
        k = next(x for x in get(api, '/api/sco', token='CASHIER')['kiosks'] if x['code'] == 'TST')
        assert k['expected_g'] == 500 and k['scale_g'] == 250
        post(api, '/api/sco/TST/clear', token='CASHIER')
        post(api, '/api/sco/TST/cancel', {}, token='CASHIER')
    finally:
        post(api, f'/api/items/{c}/sco', {'weight_g': None, 'age_check': 'N'}, token='MANAGER')


def test_api_card_and_points(kiosk, api, users):
    db, ids, reg = kiosk
    cu = ids['customer']
    card = db.cur.callfunc('mm_core.new_card', str, [cu])
    db.cur.execute('update mm_customer set points = 300 where id = :c', c=cu)
    db.commit()
    s = post(api, '/api/sco/TST/scan', {'code': card}, token='CASHIER')
    assert s['member']['name'] == 'Test' and s['member']['points'] == 300 and s['lines'] == []
    s = post(api, '/api/sco/TST/scan', {'code': code(db, ids['b']), 'qty': 3}, token='CASHIER')
    assert s['member']['earn'] == 6 and s['member']['min'] == 100
    s = post(api, '/api/sco/TST/points', {'points': 200}, token='CASHIER')
    assert s['points_used'] == 200 and s['total'] == 4.78
    e = post(api, '/api/sco/TST/points', {'points': 900}, token='CASHIER', status=400)
    assert e['error'] == 'MM-191'
    s = post(api, '/api/sco/TST/pay', {'payment': 'CARD'}, token='CASHIER')
    assert s['paid']['points_used'] == 200 and s['paid']['points_earned'] == 4 and s['paid']['points_now'] == 104
    assert s['member'] is None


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


def test_web_kiosk_scales(kiosk, api, users):
    """the kiosk in a browser: an item by the kilo weighed, the bagging scale, its alert"""
    import os
    import shutil
    import subprocess
    import test_api
    if not shutil.which('node') or subprocess.run(['node', '-e', "require('playwright')"], capture_output=True).returncode:
        pytest.skip('no Playwright for node')
    db, ids, reg = kiosk
    kg = 'TST%sK' % ids['tag']
    cat = db.one('select min(id) from mm_category')[0]
    db.cur.execute("insert into mm_item (code, name, category_id, vat_code, price, cost, unit) "
                   "values (:c, 'Test μήλα', :cat, 'B', 2.00, 1.00, 'KG')", c=kg, cat=cat)
    db.cur.execute('update mm_item set weight_g = 250 where id = :i', i=ids['b'])
    card = db.cur.callfunc('mm_core.new_card', str, [ids['customer']])
    db.cur.execute('update mm_customer set points = 300 where id = :c', c=ids['customer'])
    db.commit()
    e = dict(os.environ, BASE=api, CASHIER=users['CASHIER'], PW=test_api.PW, KG=kg, PCS=code(db, ids['b']), CARD=card)
    try:
        r = subprocess.run(['node', os.path.join(os.path.dirname(__file__), 'sco_check.js')], env=e,
                           capture_output=True, text=True, timeout=120)
        print(r.stdout, r.stderr)
        assert r.returncode == 0 and '== sco OK' in r.stdout, r.stdout + r.stderr
    finally:
        db.conn.rollback()
        sco(db, 'cancel', reg)
        db.cur.execute('update mm_item set weight_g = null where id = :i', i=ids['b'])
        db.cur.execute('delete from mm_item where code = :c', c=kg)
        db.commit()


def test_the_report_views(kiosk):
    """mm_sco_alert: each alert and its waiting; mm_sco_day: each kiosk each day (the tests above: today)"""
    db, ids, reg = kiosk
    a = db.one("select count(*), count(wait_secs), min(wait_secs) from mm_sco_alert where register_id = :r "
               "and at >= trunc(sysdate)", r=reg)
    assert a[0] >= 3 and a[1] >= 1 and a[2] >= 0
    assert db.one("select count(distinct alert) from mm_sco_alert where register_id = :r", r=reg)[0] >= 3
    d = db.one("select receipts, total, alerts, age, wait_n, members from mm_sco_day where register_id = :r "
               "and day = trunc(sysdate)", r=reg)
    assert d[0] >= 2 and d[1] > 0 and d[2] >= 3 and d[3] >= 1 and d[4] >= 1 and d[5] >= 1
    n = db.one("select count(*) from mm_doc where register_id = :r and doc_type = 'ALP' and status = 'P' "
               "and doc_date = trunc(sysdate)", r=reg)[0]
    assert d[0] == n


def test_api_report(kiosk, api, users):
    get(api, '/api/reports/sco', token='CASHIER', status=403)
    r = get(api, '/api/reports/sco', token='MANAGER')
    tst = next(x for x in r['rows'] if x['code'] == 'TST')
    assert tst['receipts'] >= 2 and tst['alerts'] >= 3 and tst['avg_wait'] is not None
    assert r['totals']['receipts'] >= tst['receipts'] and r['days'] and 'avg_basket' in r['tills']


def test_api_dash(kiosk, api, users):
    """the page of the owner: today, the hours, the kiosks, the channels (the receipts of the kiosk: SCO)"""
    db, ids, reg = kiosk
    get(api, '/api/dash', token='CASHIER', status=403)
    r = get(api, '/api/dash', token='MANAGER')
    assert set(r) >= {'now', 'today', 'hours', 'channels', 'kiosks', 'orders', 'top', 'attention'}
    assert len(r['hours']) == 24 and [h['hour'] for h in r['hours']] == list(range(24))
    assert abs(sum(h['today'] for h in r['hours']) - r['today']['total']) < 0.01
    sco_total = db.one("select nvl(sum(total), 0) from mm_sales_doc s join mm_register g on g.id = s.register_id "
                       "where s.day = trunc(sysdate) and g.kind = 'SCO' and s.doc_type = 'ALP'")[0]
    ch = {c['channel']: c for c in r['channels']}
    assert sco_total > 0 and abs(ch['SCO']['total'] - float(sco_total)) < 0.01
    assert abs(sum(c['total'] for c in r['channels']) - r['today']['total']) < 0.01
    assert r['kiosks']['kiosks'] >= 1 and r['today']['receipts'] >= 2
    att = r['attention']
    assert {'min_stock', 'expired', 'expiring', 'mydata_waiting', 'mydata_failed', 'old_z', 'backup'} <= set(att)
    assert all(t['qty'] > 0 for t in r['top']) and len(r['top']) <= 5
