"""test_fuel.py -- the fuels (db/MM_FUEL.sql, Fuel.java, the pumps on the till, the page #/fuel) in a live database
and a mm-api of the tests.

    MM_DSN=mm/<password>@localhost:1521/FREEPDB1 python3 -m pytest tests/test_fuel.py

A fuel of the tests: the item TST...F in litres (1,659 €/L), the tank TST1 (10.000 L, 500 the minimum) and the
pump 98 'Test pump' with one nozzle from it; the register TST of test_core (all removed by its cleanup).
The fills flow 50 litres a second: a second and they are done.
"""
import os
import shutil
import subprocess
import time

import pytest

oracledb = pytest.importorskip('oracledb')
import test_api  # noqa: E402
import test_core  # noqa: E402
from test_api import api, get, post, users  # noqa: E402,F401  (its fixtures: the jar, a manager and a cashier)
from test_core import DSN  # noqa: E402

pytestmark = pytest.mark.skipif(not DSN, reason='MM_DSN not set (user/password@host:port/service)')
env = test_core.env


def fu(db, name, *args, rtype=int):
    return db.cur.callfunc('mm_fuels.' + name, rtype, list(args))


def fp(db, name, *args):
    db.cur.callproc('mm_fuels.' + name, list(args))


def fails(db, code, call, *args):
    db.cur.execute('savepoint before_fail')
    with pytest.raises(oracledb.DatabaseError) as e:
        call(*args)
    db.cur.execute('rollback to savepoint before_fail')
    assert f'MM-{code}' in str(e.value), str(e.value)


def state(db, fill):
    return db.one('select state, litres, amount from mm_fuel_fill_state where id = :f', f=fill)


def wait_done(db, fill):
    for _ in range(50):
        fp(db, 'tick')
        if state(db, fill)[0] != 'F':
            return state(db, fill)
        time.sleep(0.1)
    raise AssertionError('the fill did not end')


@pytest.fixture(scope='module')
def fuel(env):
    """the item TST..F a fuel at 1,659, the tank TST1 measured empty an hour ago, 8.000 L delivered then; pump 98"""
    db, ids = env
    v = db.cur.var(int)
    cat = db.one('select min(id) from mm_category')[0]
    db.cur.execute("insert into mm_item (code, name, category_id, vat_code, unit, price, cost) values "
                   "(:c, 'Test fuel', :cat, 'A', 'L', 1.5, 1.1) returning id into :v",
                   c='TST%sF' % ids['tag'], cat=cat, v=v)
    item = v.getvalue()[0]
    fp(db, 'set_fuel', item, 1.659, '#2e7d32', 99)
    tank = fu(db, 'save_tank', None, 'tst1', 'Test tank', item, 10000, 500)
    db.cur.execute("delete from mm_fuel_pump where pump_no = 98 and name not like 'Test%'")
    pump = fu(db, 'save_pump', None, 98, 'Test pump')
    noz = fu(db, 'set_nozzle', pump, 1, tank)
    fu(db, 'dip', tank, 0, 0, 'test', db.one('select sysdate - 1/24 from dual')[0])
    fu(db, 'deliver', tank, 8000, None, 'test', db.one('select sysdate - 50/1440 from dual')[0])
    db.commit()
    return db, ids, dict(item=item, tank=tank, pump=pump, noz=noz)


def test_prices_and_setup(fuel):
    db, ids, k = fuel
    assert db.one('select price, color from mm_fuel where item_id = :i', i=k['item']) == (1.659, '#2e7d32')
    assert db.one('select price from mm_item where id = :i', i=k['item']) == (1.66,)        # (rounded for the lists)
    fp(db, 'set_price', k['item'], 1.649)
    fp(db, 'set_price', k['item'], 1.649)                                                  # (the same: no history)
    assert db.one('select count(*) from mm_fuel_price where item_id = :i', i=k['item']) == (2,)
    fp(db, 'set_price', k['item'], 1.659)
    # the price of a document: the three decimals, with the VAT on the receipt, without it on an invoice
    assert db.fn('default_price', float, 'ALP', k['item']) == 1.659
    assert db.fn('default_price', float, 'TDA', k['item']) == round(1.659 / 1.24, 4)
    # refused: four decimals, not a litre item, a tank code taken, a nozzle 0, a pump 0, another fuel for a tank that gave
    fails(db, 601, fp, db, 'set_price', k['item'], 1.6591)
    fails(db, 601, fp, db, 'set_fuel', ids['a'], 1.5)
    fails(db, 602, fu, db, 'save_tank', None, 'TST1', 'x', k['item'], 100)
    fails(db, 602, fu, db, 'save_tank', None, 'TST2', 'x', ids['a'], 100)                 # (not a fuel)
    fails(db, 602, fu, db, 'set_nozzle', k['pump'], 0, k['tank'])
    fails(db, 602, fu, db, 'save_pump', None, 0)
    assert fu(db, 'book', k['tank'], rtype=float) == 8000
    # a delivery that does not fit; a measurement above the capacity
    fails(db, 605, fu, db, 'deliver', k['tank'], 2001)
    fails(db, 605, fu, db, 'dip', k['tank'], 10001)
    db.commit()


def test_a_fill_paid_at_the_till(fuel):
    db, ids, k = fuel
    test_core.close_open_z(db, ids['reg'])
    db.fn('open_z', int, ids['reg'], 0)
    # 20 € preset: the litres of 20 € at 1,659, the amount exactly 20
    f1 = fu(db, 'start_fill', k['pump'], 1, 20, None, None, 50)
    assert state(db, f1)[0] == 'F'
    fails(db, 607, fu, db, 'start_fill', k['pump'])                                          # (it flows)
    assert wait_done(db, f1) == ('D', 12.055, 20.0)
    # a second car: 10 litres; a third waits (two to be paid)
    f2 = fu(db, 'start_fill', k['pump'], None, None, 10, None, 50)
    assert wait_done(db, f2) == ('D', 10, 16.59)
    fails(db, 607, fu, db, 'start_fill', k['pump'])
    fails(db, 609, fu, db, 'start_fill', k['pump'], 1, 10, 10)                               # (both presets)
    assert db.one('select totalizer from mm_fuel_nozzle where id = :z', z=k['noz']) == (22.055,)
    # into a receipt: its line the litres at the price per litre; its litres and price do not change
    d = db.fn('new_doc', int, 'ALP', None, None, ids['reg'], 'CASH')
    line = fu(db, 'to_receipt', f1, d)
    assert db.one('select qty, price, total from mm_doc_line where id = :l', l=line) == (12.055, 1.659, 20.0)
    assert state(db, f1)[0] == 'R'
    fails(db, 610, fu, db, 'to_receipt', f1, d)
    fails(db, 610, db.cur.callproc, 'mm_core.update_line', [line, 12, 1.659, 0])
    fails(db, 610, db.cur.callproc, 'mm_core.update_line', [line, 12.056, 1.5, 0])
    # the line out: to be paid again; in again, paid
    db.cur.callproc('mm_core.delete_line', [line])
    assert state(db, f1)[0] == 'D'
    fu(db, 'to_receipt', f1, d)
    stock = db.one('select stock from mm_item where id = :i', i=k['item'])[0]
    db.fn('post_doc', int, d)
    db.commit()
    assert state(db, f1)[0] == 'P'
    assert db.one('select stock from mm_item where id = :i', i=k['item'])[0] == stock - 12.055
    # the car of the second fill left: with a note only
    fails(db, 609, fp, db, 'drive_off', f2, ' ')
    fp(db, 'drive_off', f2, 'ΙΚΧ 0000 (test)')
    assert state(db, f2)[0] == 'O'
    fails(db, 610, fu, db, 'to_receipt', f2, d)
    # the nozzle hung up before the end: what flowed
    f3 = fu(db, 'start_fill', k['pump'], 1, None, None, 40, 2)
    time.sleep(0.6)
    fp(db, 'stop_pump', k['pump'])
    s, litres, amount = state(db, f3)
    assert s == 'D' and 0.5 < litres < 40 and amount == round(litres * 1.659 + 1e-9, 2)
    # the book of the tank: 8.000 less the three fills
    assert round(fu(db, 'book', k['tank'], rtype=float), 3) == round(8000 - 22.055 - litres, 3)
    db.commit()


def test_a_session_in_another_time_zone(fuel):
    """the times of the fuels are in the time of the server: a session in another zone (the application server's)
    sees a fill flow as it flows, not hours ahead (all of it at once) nor hours behind (nothing, for hours)"""
    db, ids, k = fuel
    zone = db.one('select sessiontimezone from dual')[0]
    try:
        for tz in ('+09:00', '-09:00'):
            db.cur.execute(f"alter session set time_zone = '{tz}'")
            f = fu(db, 'start_fill', k['pump'], 1, None, None, 40, 2)
            time.sleep(0.6)
            now = fu(db, 'litres_now', f, rtype=float)
            assert 0.5 < now < 5, (tz, now)
            fp(db, 'tick')
            assert state(db, f)[0] == 'F', tz                                              # (not ended)
            fp(db, 'stop_pump', k['pump'])
            s, litres, _ = state(db, f)
            assert s == 'D' and 0.5 < litres < 5, (tz, s, litres)
            fp(db, 'drive_off', f, 'test: another time zone')
    finally:
        db.cur.execute(f"alter session set time_zone = '{zone}'")
    db.commit()


def test_the_reconciliation(fuel):
    db, ids, k = fuel
    sold = db.one("select sum(litres) from mm_fuel_fill where nozzle_id = :z and status in ('D', 'O')", z=k['noz'])[0]
    fu(db, 'dip', k['tank'], 7950)
    db.commit()
    r = db.one('select opening, delivered, sold, measured from mm_fuel_reconcile where tank_id = :t', t=k['tank'])
    assert r == (0, 8000, sold, 7950)
    # after it, the book starts from it
    assert fu(db, 'book', k['tank'], rtype=float) == 7950


def test_the_api(fuel, api, users):
    db, ids, k = fuel
    test_core.close_open_z(db, ids['reg'])
    pos = '/api/pos/tst'
    post(api, pos + '/open', {'cash': 0}, token='CASHIER')
    # the cashier: the pumps (as the till asks), a car started, the fill into the receipt, paid
    p = [x for x in get(api, '/api/fuel/pumps', token='CASHIER')['pumps'] if x['pump_no'] == 98][0]
    assert [(z['nozzle_no'], z['tank'], z['price']) for z in p['nozzles']] == [(1, 'TST1', 1.659)]
    for d in p['due']:                                    # (what the tests before left to be paid)
        post(api, '/api/fuel/fills/%d/off' % d['id'], {'note': 'test'}, token='CASHIER')
    r = post(api, '/api/fuel/pumps/%d/start' % k['pump'], {'nozzle_no': 1, 'litres': 5, 'rate': 50}, token='CASHIER')
    fill = r['fill_id']
    time.sleep(0.4)
    p = [x for x in get(api, '/api/fuel/pumps', token='CASHIER')['pumps'] if x['pump_no'] == 98][0]
    assert p['state'] == 'due' and [(d['id'], d['litres'], d['amount'], d['state']) for d in p['due']] == [(fill, 5, 8.3, 'D')]
    s = post(api, pos + '/fuel', {'fill_id': fill}, token='CASHIER')
    ln = s['receipt']['lines'][-1]
    assert (ln['fill_id'], ln['qty'], ln['price'], ln['total'], ln['unit']) == (fill, 5, 1.659, 8.3, 'L')
    assert post(api, pos + '/lines/%d' % ln['id'], {'qty': 6}, token='CASHIER', status=400)['error'] == 'MM-610'
    assert post(api, pos + '/fuel', {'fill_id': fill}, token='CASHIER', status=400)['error'] == 'MM-610'
    s = post(api, pos + '/pay', {'payment': 'CARD'}, token='CASHIER')
    assert s['paid']['total'] == 8.3
    assert state(db, fill)[0] == 'P'
    # the page: all of it; the cashier may not change the prices or the pumps, may measure
    g = get(api, '/api/fuel', token='CASHIER')
    t = [x for x in g['tanks'] if x['code'] == 'TST1'][0]
    assert (t['capacity'], t['min_level'], t['low'], t['nozzles']) == (10000, 500, 'N', '98/1')
    assert post(api, '/api/fuel/prices', {'item_id': k['item'], 'price': 1.7}, token='CASHIER', status=403)['error'] == 'forbidden'
    assert post(api, '/api/fuel/pumps', {'pump_no': 97}, token='CASHIER', status=403)['error'] == 'forbidden'
    post(api, '/api/fuel/dips', {'tank_id': k['tank'], 'litres': 7930, 'water_mm': 3}, token='CASHIER')
    rows = get(api, '/api/fuel/reconcile?tank=tst1', token='CASHIER')['rows']
    assert [(x['opening'], x['sold'], x['measured']) for x in rows][0] == (7950, 5, 7930)
    assert rows[0]['diff'] == 7930 - (7950 - 5) and rows[0]['pct'] == -300
    # the manager: the price; refused with its words
    f = post(api, '/api/fuel/prices', {'item_id': k['item'], 'price': 1.669})['fuels']
    assert [x['price'] for x in f if x['item_id'] == k['item']] == [1.669]
    assert post(api, '/api/fuel/prices', {'item_id': k['item'], 'price': 1.6691}, status=400)['error'] == 'MM-601'
    rep = get(api, '/api/fuel/report')
    mine = [x for x in rep['fuels'] if x['code'] == 'TST%sF' % ids['tag']][0]
    assert mine['paid'] >= 8.3 + 20 and mine['off_amount'] >= 16.59
    assert any(o['pump_no'] == 98 for o in rep['offs'])
    m = get(api, '/api/fuel/moves?days=1')
    assert any(x['tank'] == 'TST1' and x['litres'] == 8000 for x in m['deliveries'])
    assert any(x['code'] == 'TST%sF' % ids['tag'] and x['price'] == 1.669 for x in m['prices'])
    test_core.close_open_z(db, ids['reg'])


def test_web_fuel(fuel, api, users):
    """the pumps on the till and the page #/fuel in a browser (fuel_check.js)"""
    if not shutil.which('node') or subprocess.run(['node', '-e', "require('playwright')"], capture_output=True).returncode:
        pytest.skip('no Playwright for node')
    db, ids, k = fuel
    test_core.close_open_z(db, ids['reg'])
    db.cur.execute("update mm_fuel_fill set status = 'O', note = 'test' where pump_id = :p and status = 'D' "
                   "and (doc_line_id is null or doc_line_id in (select l.id from mm_doc_line l join mm_doc d on d.id = l.doc_id "
                   "where d.status <> 'P'))", p=k['pump'])
    db.commit()
    e = dict(os.environ, BASE=api, MGR=users['MANAGER'], CASHIER=users['CASHIER'], PW=test_api.PW, PUMP=str(k['pump']),
             SHOTS=os.environ.get('MM_WEB_SHOTS', ''))
    r = subprocess.run(['node', os.path.join(os.path.dirname(__file__), 'fuel_check.js')], env=e,
                       capture_output=True, text=True, timeout=180)
    print(r.stdout, r.stderr)
    assert r.returncode == 0 and '== fuel OK' in r.stdout, r.stdout + r.stderr
    assert db.one("select count(*) from mm_fuel_dip d join mm_fuel_tank t on t.id = d.tank_id "
                  "where t.code = 'TST1' and d.note = 'web test'")[0] == 1
    test_core.close_open_z(db, ids['reg'])


def test_a_tank_low_told_once(fuel):
    # below its minimum by the book: one notification TANK to a channel that wants it; again only when above it
    # (the mm-api of the tests checks too, after each round of its monitor: what is in the outbox counts)
    db, ids, k = fuel
    db.cur.callproc('mm_notify.save', ['TSTF_NT', 'Δεξαμενές (test)', 'WEBHOOK', 'http://127.0.0.1:9/x', 'TANK'])
    db.cur.callproc('mm_notify.save', ['TSTF_NO', 'Μόνο backup (test)', 'WEBHOOK', 'http://127.0.0.1:9/x', 'BACKUP'])
    db.commit()

    def told(code):
        db.cur.execute("select o.title, o.body from mm_notify_outbox o join mm_notify_channel c on c.id = o.channel_id "
                       "where c.code = :c and o.event = 'TANK' and o.title like '%Test tank' order by o.id", c=code)
        return db.cur.fetchall()
    try:
        fu(db, 'low_check')
        db.commit()
        assert db.one('select low_told from mm_fuel_tank where id = :t', t=k['tank'])[0] == 'N'
        fu(db, 'dip', k['tank'], 320)
        db.commit()
        fu(db, 'low_check')
        db.commit()
        assert told('TSTF_NT') == [('⛽ Χαμηλή δεξαμενή: Test tank', 'Τώρα 320 λίτρα (ελάχιστο 500, χωράει 10.000)')]
        assert db.one('select low_told from mm_fuel_tank where id = :t', t=k['tank'])[0] == 'Y'
        fu(db, 'low_check')                                                            # (once)
        db.commit()
        assert len(told('TSTF_NT')) == 1 and told('TSTF_NO') == []
        fu(db, 'deliver', k['tank'], 4000)
        db.commit()
        fu(db, 'low_check')
        db.commit()
        assert [t for t, _ in told('TSTF_NT')] == ['⛽ Χαμηλή δεξαμενή: Test tank', '✓ Η δεξαμενή γέμισε ξανά: Test tank']
        assert told('TSTF_NT')[1][1] == 'Τώρα 4.320 λίτρα (ελάχιστο 500, χωράει 10.000)'
        assert db.one('select low_told from mm_fuel_tank where id = :t', t=k['tank'])[0] == 'N'
        # a channel cannot want what is not there
        fails(db, 543, db.cur.callproc, 'mm_notify.save', ['TSTF_NT', 'x', 'WEBHOOK', 'http://127.0.0.1:9/x', 'TANKS'])
    finally:
        db.conn.rollback()
        db.cur.execute("delete from mm_notify_channel where code in ('TSTF_NT', 'TSTF_NO')")
        db.commit()
