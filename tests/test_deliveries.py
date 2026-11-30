"""test_deliveries.py -- the deliveries: MM_VEHICLE, MM_DELIVERY_RUN, MM_DELIVERY_STOP and the address of an
order (MM_RESERVATION.DELIVERY ...), the rules of mm_delivery (errors MM-201 .. MM-205), the REST of
Deliveries.java (the shop: DELIVERIES; the phone of the driver: DRIVER, only its own runs).

    MM_DSN=mm/<password>@localhost:1521/FREEPDB1 python3 -m pytest tests

It commits, on its own vehicles (TST ...) and orders (Test ...), and removes them.
"""
import datetime

import oracledb
import pytest

import test_api
from test_api import get, post

pytestmark = pytest.mark.skipif(not test_api.DSN, reason='MM_DSN not set')
api, env, users = test_api.api, test_api.env, test_api.users

TODAY = datetime.date.today()
# two points in Athens (Syntagma, Kypseli)
A = (37.975490, 23.734910)
B = (38.002180, 23.738940)


def fn(db, name, rtype, *args):
    return db.cur.callfunc('mm_delivery.' + name, rtype, list(args))


def proc(db, name, *args):
    db.cur.callproc('mm_delivery.' + name, list(args))


def fails(db, code, name, *args, rtype=None):
    with pytest.raises(oracledb.DatabaseError) as e:
        if rtype:
            fn(db, name, rtype, *args)
        else:
            proc(db, name, *args)
    db.conn.rollback()
    assert f'MM-{code}' in str(e.value), str(e.value)
    return str(e.value)


def cleanup(db):
    db.conn.rollback()
    db.cur.execute("delete from mm_delivery_run where vehicle_id in (select id from mm_vehicle where name like 'TST%')")
    db.cur.execute("delete from mm_vehicle where name like 'TST%'")
    db.cur.execute("delete from mm_reservation where name like 'Test %'")
    db.commit()


@pytest.fixture
def dv(env):
    """a vehicle (2 orders a run) and three orders of today, two of them to deliver"""
    db, ids = env
    cleanup(db)
    t = ids['tag']
    v = fn(db, 'vehicle_save', int, None, 'TST Van ' + t, 'ykx1234', None, 2, 'Y')
    orders = []
    for k in range(3):
        o = db.fn('new_reservation', int, f'Test {t} {k}', '2100000000', TODAY)
        db.proc('reserve', o, ids['b'], 1)
        orders.append(o)
    proc(db, 'set_delivery', orders[0], 'Σταδίου 1, Αθήνα', A[0], A[1], '18:00', '20:00')
    proc(db, 'set_delivery', orders[1], 'Φωκίωνος Νέγρη 10', B[0], B[1])
    db.commit()
    yield db, ids, v, orders
    cleanup(db)


def test_the_address_of_an_order(dv):
    db, ids, v, o = dv
    row = db.one('select delivery, address, lat, lon, window_from, window_to from mm_reservation where id = :i', i=o[0])
    assert row[:2] == ('Y', 'Σταδίου 1, Αθήνα') and float(row[2]) == A[0] and row[4:] == ('18:00', '20:00')
    assert 'σημείο' in fails(db, 202, 'set_delivery', o[2], 'Αγίου Μελετίου 5', None, None)
    fails(db, 202, 'set_delivery', o[2], 'Αγίου Μελετίου 5', 95, 23.7)                  # not on the earth
    fails(db, 202, 'set_delivery', o[2], 'Αγίου Μελετίου 5', A[0], A[1], '18:00', None)  # both or none
    fails(db, 202, 'set_delivery', o[2], 'Αγίου Μελετίου 5', A[0], A[1], '20:00', '18:00')
    fails(db, 202, 'set_delivery', o[2], 'Αγίου Μελετίου 5', A[0], A[1], '8:00', '10:00')
    # an empty address: picked up at the shop
    proc(db, 'set_delivery', o[1], None, None, None)
    assert db.one('select delivery, address, lat from mm_reservation where id = :i', i=o[1]) == ('N', None, None)
    db.conn.rollback()


def test_the_vehicles(dv):
    db, ids, v, o = dv
    assert db.one('select plate, capacity, active from mm_vehicle where id = :v', v=v) == ('YKX1234', 2, 'Y')
    fails(db, 201, 'vehicle_save', None, 'tst van ' + ids['tag'], None, None, 5, 'Y', rtype=int)  # its name again
    fails(db, 201, 'vehicle_save', None, ' ', None, None, 5, 'Y', rtype=int)
    fails(db, 201, 'vehicle_save', None, 'TST X', None, None, 0, 'Y', rtype=int)
    assert 'χρήστης' in fails(db, 201, 'vehicle_save', None, 'TST X', None, 'nobody-here', 5, 'Y', rtype=int)
    # inactive: no run
    fn(db, 'vehicle_save', int, v, 'TST Van ' + ids['tag'], None, None, None, 'N')
    fails(db, 203, 'new_run', v, TODAY, rtype=int)


def test_a_run_its_stops_its_order_the_road(dv):
    db, ids, v, o = dv
    fails(db, 203, 'new_run', v, TODAY - datetime.timedelta(days=1), rtype=int)         # not in the past
    r = fn(db, 'new_run', int, v, TODAY, 'tester')
    db.commit()                                     # (a failed call rolls back: what is before it, kept)
    fails(db, 204, 'add_stop', r, o[2], rtype=int)                                      # no address
    s0 = fn(db, 'add_stop', int, r, o[0])
    db.commit()
    fails(db, 204, 'add_stop', r, o[0], rtype=int)                                      # twice
    s1 = fn(db, 'add_stop', int, r, o[1])
    db.commit()
    # the vehicle takes 2
    proc(db, 'set_delivery', o[2], 'Αγίου Μελετίου 5', B[0], B[1])
    db.commit()
    assert 'ως 2' in fails(db, 204, 'add_stop', r, o[2], rtype=int)
    # an order of another day: not in this run
    o3 = db.fn('new_reservation', int, f'Test {ids["tag"]} 3', '2100000000', TODAY + datetime.timedelta(days=1))
    proc(db, 'set_delivery', o3, 'Πατησίων 100', B[0], B[1])
    r2 = fn(db, 'new_run', int, v, TODAY)
    db.commit()
    fails(db, 204, 'add_stop', r2, o3, rtype=int)
    # in a run already: not in another, its address as it is
    fails(db, 204, 'add_stop', r2, o[0], rtype=int)
    fails(db, 202, 'set_delivery', o[0], None, None, None)
    # the order of the route: all of them, once
    fails(db, 204, 'set_order', r, str(s1))
    fails(db, 204, 'set_order', r, f'{s1},{s1}')
    fails(db, 204, 'set_order', r, f'{s1},x')
    proc(db, 'set_order', r, f'{s1}, {s0}', 7.4, 23)
    eta = datetime.datetime.combine(TODAY, datetime.time(18, 25))
    proc(db, 'set_eta', s0, eta)
    db.cur.execute('select id, seq, eta from mm_delivery_stop where run_id = :r order by seq', r=r)
    assert db.cur.fetchall() == [(s1, 1, None), (s0, 2, eta)]
    assert db.one('select km, minutes, status from mm_delivery_run where id = :r', r=r) == (7.4, 23, 'P')
    db.commit()
    # not on the road yet: no stop done; a run with no stops does not start
    fails(db, 205, 'stop_done', s0, 'D')
    fails(db, 205, 'start_run', r2)
    proc(db, 'cancel_run', r2)
    # the driver of the vehicle only (the phone); the shop (no user) may
    fn(db, 'vehicle_save', int, v, 'TST Van ' + ids['tag'], None, None, None, None)
    db.commit()
    fails(db, 205, 'start_run', r, 'someone')
    proc(db, 'start_run', r)
    db.commit()
    assert db.one('select status from mm_delivery_run where id = :r', r=r) == ('S',)
    fails(db, 203, 'add_stop', r, o[2], rtype=int)                                      # started: as it is
    fails(db, 203, 'remove_stop', s0)
    fails(db, 205, 'start_run', r)
    # failed: a note why; then the order to plan again
    fails(db, 205, 'stop_done', s1, 'F')
    fails(db, 205, 'stop_done', s1, 'X', 'κάτι')
    proc(db, 'stop_done', s1, 'F', 'Δεν απαντά στο κουδούνι')
    db.commit()
    fails(db, 205, 'stop_done', s1, 'D')                                                # once
    assert db.one('select status from mm_delivery_run where id = :r', r=r) == ('S',)
    proc(db, 'stop_done', s0, 'D')
    assert db.one('select status, finished_at is not null from mm_delivery_run where id = :r', r=r)[0] == 'D'
    db.commit()
    # the failed one goes in a new run; the delivered one does not
    r3 = fn(db, 'new_run', int, v, TODAY)
    fn(db, 'add_stop', int, r3, o[1])
    fails(db, 204, 'add_stop', r3, o[0], rtype=int)
    db.conn.rollback()


def test_the_rest_of_the_shop_and_of_the_driver(api, users, dv):
    db, ids, v, o = dv
    t = ids['tag'].lower()
    # a driver: a user of the shop with only the role DRIVER
    drv = 'tstd' + t
    db.cur.callfunc('mm_auth.create_user', int, [drv, 'Test driver', 'CASHIER', test_api.PW])
    db.cur.execute("delete from mm_user_role where user_id = (select id from mm_user where username = :u)", u=drv)
    db.cur.execute("insert into mm_user_role (user_id, role_id) select u.id, r.id from mm_user u, mm_role r "
                   "where u.username = :u and r.code = 'DRIVER'", u=drv)
    db.commit()
    tok = post(api, '/api/auth/login', {'username': drv, 'password': test_api.PW}, token=None)['token']

    # the address of an order, from the pages
    o2 = post(api, f'/api/orders/{o[2]}/delivery', {'address': 'Αγίου Μελετίου 5', 'lat': B[0], 'lon': B[1],
                                                    'from': '19:00', 'to': '21:00'}, token='CASHIER')
    assert (o2['delivery'], o2['address'], o2['window_from']) == ('Y', 'Αγίου Μελετίου 5', '19:00')
    err = post(api, f'/api/orders/{o[2]}/delivery', {'address': 'Χ', 'lat': None, 'lon': 1}, status=400)
    assert err['error'] == 'MM-202'

    # the vehicles: the manager; its driver
    veh = post(api, f'/api/deliveries/vehicles/{v}', {'name': 'TST Van ' + ids['tag'], 'driver': drv,
                                                       'capacity': 3, 'active': True})
    assert veh['driver'] == drv and veh['capacity'] == 3
    assert post(api, '/api/deliveries/vehicles', {'name': 'TST X'}, token='CASHIER', status=403)['error'] == 'forbidden'
    assert post(api, '/api/deliveries/vehicles', {'name': 'TST X'}, token=tok, status=403)['error'] == 'forbidden'

    # the day: what waits, a run, its stops
    day = get(api, '/api/deliveries')
    pend = [p['id'] for p in day['pending']]
    assert o[0] in pend and o[1] in pend and o[2] in pend
    assert any(x['id'] == v for x in day['vehicles'])
    run = post(api, '/api/deliveries/runs', {'vehicle_id': v, 'date': TODAY.isoformat()})
    rid = run['id']
    assert run['status'] == 'P' and run['stops'] == [] and run['created_by'] == users['MANAGER']
    for x in o:
        run = post(api, f'/api/deliveries/runs/{rid}/stops', {'order_id': x})
    assert [s['order_id'] for s in run['stops']] == o and run['stops'][0]['window_from'] == '18:00'
    assert post(api, f'/api/deliveries/runs/{rid}/stops', {'order_id': o[0]}, status=400)['error'] == 'MM-204'
    assert get(api, '/api/deliveries')['pending'] == [] or o[0] not in [p['id'] for p in get(api, '/api/deliveries')['pending']]
    sid = [s['id'] for s in run['stops']]
    run = post(api, f'/api/deliveries/stops/{sid[2]}/delete')
    assert len(run['stops']) == 2
    eta = f'{TODAY.isoformat()}T18:40'
    run = post(api, f'/api/deliveries/runs/{rid}/order', {'stops': [sid[1], sid[0]], 'km': 9.2, 'minutes': 31,
                                                          'etas': {str(sid[0]): eta}})
    assert [s['id'] for s in run['stops']] == [sid[1], sid[0]] and run['km'] == 9.2 and run['minutes'] == 31
    assert run['stops'][1]['eta'].startswith(eta)
    assert post(api, f'/api/deliveries/runs/{rid}/order', {'stops': [sid[1]]}, status=400)['error'] == 'MM-204'

    # the phone of the driver: its run of today, the stops with what it needs
    assert get(api, '/api/deliveries', token=tok, status=403)['error'] == 'forbidden'
    mine = get(api, '/api/driver', token=tok)
    assert [r['id'] for r in mine['runs']] == [rid]
    stop = mine['runs'][0]['stops'][0]
    assert stop['address'] == 'Φωκίωνος Νέγρη 10' and stop['phone'] == '2100000000' and float(stop['lat']) == B[0]
    assert get(api, '/api/driver', token='CASHIER', status=403)['error'] == 'forbidden'
    # another driver's: no
    other = fn(db, 'vehicle_save', int, None, 'TST Other ' + ids['tag'], None, None, 5, 'Y')
    r2 = fn(db, 'new_run', int, other, TODAY)
    fn(db, 'add_stop', int, r2, o[2])
    db.commit()
    assert post(api, f'/api/driver/runs/{r2}/start', token=tok, status=400)['error'] == 'MM-205'
    # on the road
    run = post(api, f'/api/driver/runs/{rid}/start', token=tok)
    assert run['status'] == 'S'
    assert post(api, f'/api/driver/stops/{sid[1]}', {'status': 'F'}, token=tok, status=400)['error'] == 'MM-205'
    run = post(api, f'/api/driver/stops/{sid[1]}', {'status': 'f', 'note': 'Κλειστά'}, token=tok)
    assert run['stops'][0]['status'] == 'F' and run['stops'][0]['note'] == 'Κλειστά'
    run = post(api, f'/api/driver/stops/{sid[0]}', {'status': 'D'}, token=tok)
    assert run['status'] == 'D' and run['stops'][1]['done_at']
    # done: off its phone; the failed order waits again in the day of the shop, with its note
    assert get(api, '/api/driver', token=tok)['runs'] == []
    pend = {p['id']: p for p in get(api, '/api/deliveries')['pending']}
    assert o[1] in pend and pend[o[1]]['failed_note'] == 'Κλειστά' and o[0] not in pend
    assert get(api, f'/api/deliveries/runs/{rid}')['status'] == 'D'
    assert post(api, f'/api/deliveries/runs/{r2}/cancel')['ok'] is True
