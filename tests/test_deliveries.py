"""test_deliveries.py -- the deliveries: MM_VEHICLE, MM_DELIVERY_RUN, MM_DELIVERY_STOP and the address of an
order (MM_RESERVATION.DELIVERY ...), the rules of mm_delivery (errors MM-201 .. MM-205), the REST of
Deliveries.java (the shop: DELIVERIES; the phone of the driver: DRIVER, only its own runs), the search of an
address (Geo.java, a little Nominatim of the tests here: MM_GEOCODE_URL), and the pages in a browser
(tests/deliveries_check.js: the address of an order with its pin, a run, its stop, the driver).

    MM_DSN=mm/<password>@localhost:1521/FREEPDB1 python3 -m pytest tests

It commits, on its own vehicles (TST ...) and orders (Test ...), and removes them.
"""
import datetime
import http.server
import json
import os
import shutil
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

import oracledb
import pytest
import yaml

import test_api
from test_api import get, post

pytestmark = pytest.mark.skipif(not test_api.DSN, reason='MM_DSN not set')
api, env, users = test_api.api, test_api.env, test_api.users
HERE = os.path.dirname(os.path.abspath(__file__))


class Nominatim(http.server.BaseHTTPRequestHandler):
    """a little Nominatim: Σταδίου -> one place, Πατησίων -> two, anything else -> none; what it was asked"""
    asked = []

    def do_GET(self):
        q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        Nominatim.asked.append((q, self.headers.get('User-Agent')))
        text = q.get('q', [''])[0]
        rows = []
        if 'Σταδίου' in text:
            rows = [{'display_name': 'Σταδίου 1, Αθήνα', 'lat': '37.9754900', 'lon': '23.7349100'}]
        elif 'Πατησίων' in text:
            rows = [{'display_name': 'Πατησίων 100, Αθήνα', 'lat': '37.9990', 'lon': '23.7320'},
                    {'display_name': 'Πατησίων 100, Πειραιάς', 'lat': '37.9400', 'lon': '23.6500'}]
        b = json.dumps(rows).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def log_message(self, *a):
        pass


# a route on the roads, encoded (the example of the format: 38.5,-120.2 / 40.7,-120.95 / 43.252,-126.453)
POLYLINE = '_p~iF~ps|U_ulLnnqC_mqNvxq`@'


class Vroom(http.server.BaseHTTPRequestHandler):
    """a little VROOM: the jobs by their id from the largest, into the vehicles in their order as far as their
    capacity goes (1 a job), 10 minutes apart from the start of the vehicle, 1.5 km each; the rest unassigned"""
    asked = []

    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        Vroom.asked.append(req)
        jobs = sorted(req['jobs'], key=lambda j: -j['id'])
        routes = []
        for v in req['vehicles']:
            take, jobs = jobs[:v['capacity'][0]], jobs[v['capacity'][0]:]
            if not take:
                continue
            t0 = v['time_window'][0]
            steps = [{'type': 'start', 'location': v['start'], 'arrival': t0}]
            steps += [{'type': 'job', 'id': j['id'], 'location': j['location'], 'arrival': t0 + 600 * (k + 1)}
                      for k, j in enumerate(take)]
            steps.append({'type': 'end', 'location': v['end'], 'arrival': t0 + 600 * (len(take) + 1)})
            route = {'vehicle': v['id'], 'steps': steps, 'distance': 1500 * len(take), 'duration': 600 * len(take)}
            if req.get('options', {}).get('g'):
                route['geometry'] = POLYLINE
            routes.append(route)
        b = json.dumps({'code': 0, 'summary': {'unassigned': len(jobs)}, 'routes': routes,
                        'unassigned': [{'id': j['id'], 'type': 'job'} for j in jobs]}).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def log_message(self, *a):
        pass


# (before the service of this module starts: test_api.api reads MM_GEOCODE_URL, MM_VROOM_URL from the environment)
if test_api.DSN:
    _geo = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Nominatim)
    threading.Thread(target=_geo.serve_forever, daemon=True).start()
    os.environ['MM_GEOCODE_URL'] = 'http://127.0.0.1:%d/search' % _geo.server_address[1]
    _vroom = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Vroom)
    threading.Thread(target=_vroom.serve_forever, daemon=True).start()
    os.environ['MM_VROOM_URL'] = 'http://127.0.0.1:%d/' % _vroom.server_address[1]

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


def driver_user(db, ids):
    """a driver: a user of the shop with only the role DRIVER"""
    drv = 'tstd' + ids['tag'].lower()
    if not db.one('select count(*) from mm_user where username = :u', u=drv)[0]:
        db.cur.callfunc('mm_auth.create_user', int, [drv, 'Test driver', 'CASHIER', test_api.PW])
        db.cur.execute("delete from mm_user_role where user_id = (select id from mm_user where username = :u)", u=drv)
        db.cur.execute("insert into mm_user_role (user_id, role_id) select u.id, r.id from mm_user u, mm_role r "
                       "where u.username = :u and r.code = 'DRIVER'", u=drv)
        db.commit()
    return drv


def test_the_search_of_an_address(api, users, dv):
    db, ids, v, o = dv
    Nominatim.asked.clear()
    r = get(api, '/api/geocode?q=' + urllib.parse.quote('Σταδίου 1'), token='CASHIER')
    assert r['rows'] == [{'name': 'Σταδίου 1, Αθήνα', 'lat': 37.97549, 'lon': 23.73491}]
    q, agent = Nominatim.asked[0]
    assert q['q'] == ['Σταδίου 1'] and q['countrycodes'] == ['gr'] and q['format'] == ['jsonv2']
    assert agent.startswith('mini-market/')                     # (the policy of Nominatim: a name)
    # the same again: kept, not asked again
    assert len(get(api, '/api/geocode?q=' + urllib.parse.quote('σταδίου  1'))['rows']) == 1
    assert len(Nominatim.asked) == 1
    assert len(get(api, '/api/geocode?q=' + urllib.parse.quote('Πατησίων 100'))['rows']) == 2
    assert get(api, '/api/geocode?q=' + urllib.parse.quote('Ουδεμία οδός'))['rows'] == []
    assert get(api, '/api/geocode?q=ab', status=400)['error'] == 'bad_query'
    # a driver does not search
    tok = post(api, '/api/auth/login', {'username': driver_user(db, ids), 'password': test_api.PW}, token=None)['token']
    assert get(api, '/api/geocode?q=' + urllib.parse.quote('Σταδίου 1'), token=tok, status=403)['error'] == 'forbidden'
    # the menu: the pages of the deliveries
    routes = [s['route'] for g in get(api, '/api/auth/rights')['menu'] for s in g['screens']]
    assert '#/deliveries' in routes and '#/driver' in routes
    mine = [s['route'] for g in get(api, '/api/auth/rights', token=tok)['menu'] for s in g['screens']]
    assert mine == ['#/driver']


@pytest.mark.skipif(not shutil.which('node'), reason='no node')
def test_the_pages_in_a_browser(api, users, dv):
    """tests/deliveries_check.js: the address of an order (its pin, its hours), a run of the day, its stop, on
    the road; the driver on its phone: delivered"""
    db, ids, v, o = dv
    if subprocess.run(['node', '-e', "require('playwright')"], capture_output=True).returncode:
        pytest.skip('no Playwright for node')
    drv = driver_user(db, ids)
    fn(db, 'vehicle_save', int, v, 'TST Van ' + ids['tag'], None, drv, 5, 'Y')
    db.commit()
    e = dict(os.environ, BASE=api, MGR=users['MANAGER'], DRIVER=drv, PW=test_api.PW, ORDER=str(o[2]),
             NAME=f'Test {ids["tag"]} 2', VEHICLE='TST Van ' + ids['tag'], SHOTS=os.environ.get('MM_WEB_SHOTS', ''))
    r = subprocess.run(['node', os.path.join(HERE, 'deliveries_check.js')], env=e, capture_output=True, text=True,
                       timeout=180)
    print(r.stdout, r.stderr)
    assert r.returncode == 0, r.stdout + r.stderr
    assert '== deliveries OK' in r.stdout
    row = db.one('select r.delivery, r.address, r.window_from, s.status from mm_reservation r '
                 'join mm_delivery_stop s on s.reservation_id = r.id where r.id = :i', i=o[2])
    assert row == ('Y', 'Σταδίου 1', '18:00', 'D')
    # the simulation delivered the rest: the run done
    assert db.one("select count(*) from mm_delivery_stop s join mm_delivery_run u on u.id = s.run_id "
                  "where u.vehicle_id = :v and s.status = 'P'", v=v)[0] == 0


def test_the_best_routes_of_a_day(api, users, dv):
    """POST /api/deliveries/plan: what goes to VROOM (the shop, the capacity, the hours of the orders) and its answer
    written (the orders in the runs, their order, their ETA, the km); what does not fit waits; the settings"""
    db, ids, v, o = dv
    db.cur.execute("delete from mm_setting where name in ('DEPOT_LAT', 'DEPOT_LON', 'DELIVERY_START', 'DELIVERY_SERVICE')")
    db.commit()
    proc(db, 'set_delivery', o[2], 'Αγίου Μελετίου 5', 38.0, 23.73)
    db.commit()
    rid = post(api, '/api/deliveries/runs', {'vehicle_id': v, 'date': TODAY.isoformat()})['id']
    post(api, f'/api/deliveries/runs/{rid}/stops', {'order_id': o[0]})
    # no shop yet: no routes
    assert get(api, '/api/deliveries')['routing'] == {'lat': None, 'lon': None, 'start': '09:00', 'service': 3, 'on': True,
                                                      'track_url': None}
    assert post(api, '/api/deliveries/plan', {'date': TODAY.isoformat()}, status=400)['error'] == 'no_depot'
    # the settings: a manager (DELIVERIES.VEHICLES), not a cashier; their rules
    assert post(api, '/api/deliveries/routing', {'lat': 37.9, 'lon': 23.7}, token='CASHIER', status=403)['error'] == 'forbidden'
    assert post(api, '/api/deliveries/routing', {'lat': 37.9, 'lon': 23.7, 'start': '9'}, status=400)['error'] == 'MM-206'
    assert post(api, '/api/deliveries/routing', {'lat': 37.9, 'lon': 23.7, 'service': 90}, status=400)['error'] == 'MM-206'
    r = post(api, '/api/deliveries/routing', {'lat': 37.966, 'lon': 23.728, 'start': '00:05', 'service': 4})
    assert r == {'lat': 37.966, 'lon': 23.728, 'start': '00:05', 'service': 4, 'on': True, 'track_url': None}
    Vroom.asked.clear()
    out = post(api, '/api/deliveries/plan', {'date': TODAY.isoformat()})
    req = Vroom.asked[0]
    veh = [x for x in req['vehicles'] if x['id'] == rid][0]
    assert veh['start'] == veh['end'] == [23.728, 37.966] and veh['capacity'] == [2] and veh['profile'] == 'car'
    jobs = {j['id']: j for j in req['jobs']}
    assert set(o) <= set(jobs) and jobs[o[0]]['location'] == [A[1], A[0]] and jobs[o[0]]['service'] == 240
    assert jobs[o[0]]['time_windows'] == [[18 * 3600, 20 * 3600]] and 'time_windows' not in jobs[o[1]]
    # the answer: the two largest ids into the run of the van (2 it takes), the other waits again (out of the run)
    mine = sorted(j for j in jobs if j in o)
    want = [mine[2], mine[1]]
    run = [x for x in out['day']['runs'] if x['id'] == rid][0]
    assert [s['order_id'] for s in run['stops']] == want and run['km'] == 3 and run['minutes'] == 20
    assert req['options'] == {'g': True} and run['geometry'] == POLYLINE         # the route on the roads, kept
    t0 = veh['time_window'][0]
    eta = datetime.datetime.combine(TODAY, datetime.time()) + datetime.timedelta(seconds=t0 + 600)
    assert run['stops'][0]['eta'].startswith(eta.strftime('%Y-%m-%dT%H:%M'))
    assert mine[0] in out['unassigned'] and mine[0] in [p['id'] for p in out['day']['pending']]
    # again: the same (nothing twice)
    run2 = [x for x in post(api, '/api/deliveries/plan', {'date': TODAY.isoformat()})['day']['runs'] if x['id'] == rid][0]
    assert [s['order_id'] for s in run2['stops']] == want
    # an order by hand: the route on the roads gone (straight lines again, until the best routes again)
    ids2 = [s['id'] for s in run2['stops']]
    assert post(api, f'/api/deliveries/runs/{rid}/order', {'stops': ids2[::-1]})['geometry'] is None
    post(api, '/api/deliveries/plan', {'date': TODAY.isoformat()})
    # on the road: not planned again; a day with no run: nothing to plan
    post(api, f'/api/deliveries/runs/{rid}/start')
    assert post(api, '/api/deliveries/plan', {'date': TODAY.isoformat()}, status=400)['error'] == 'no_runs'


def test_where_the_delivery_is_for_its_customer(api, users, dv):
    """the position of a vehicle on the road (the shop: a simulation; the driver: its GPS), and the page of the
    customer (GET /api/track/{token}, no login): its state, the stops before it, the vehicle; nothing else"""
    db, ids, v, o = dv
    tok = {x: db.one('select track_token from mm_reservation where id = :i', i=x)[0] for x in o[:2]}
    assert all(t and len(t) >= 32 for t in tok.values()) and tok[o[0]] != tok[o[1]]
    assert db.one('select track_token from mm_reservation where id = :i', i=o[2])[0] is None      # (no address)
    track = lambda t, status=200: get(api, '/api/track/' + t, token=None, status=status)       # noqa: E731
    assert track('0' * 40, 404)['error'] == 'not_found' and track('x', 404)['error'] == 'not_found'
    t0 = track(tok[o[0]])
    assert t0['state'] == 'waiting' and t0['vehicle'] is None and t0['name'] == 'Test'
    assert (t0['window_from'], t0['window_to']) == ('18:00', '20:00') and float(t0['dest']['lat']) == A[0]
    assert set(t0) == {'shop', 'name', 'state', 'before', 'eta', 'window_from', 'window_to', 'done_at', 'note',
                       'vehicle', 'dest'}                                    # (no phone, no address in words)
    # a run: o[1] first, o[0] second
    rid = post(api, '/api/deliveries/runs', {'vehicle_id': v, 'date': TODAY.isoformat()})['id']
    for x in (o[1], o[0]):
        post(api, f'/api/deliveries/runs/{rid}/stops', {'order_id': x})
    assert post(api, f'/api/deliveries/runs/{rid}/position', {'lat': 37.97, 'lon': 23.72}, status=400)['error'] == 'MM-205'
    assert track(tok[o[0]])['state'] == 'waiting'                          # planned: not on the road yet
    run = post(api, f'/api/deliveries/runs/{rid}/start')
    assert run['pos_lat'] is None and track(tok[o[1]])['vehicle'] is None
    # where it is: the shop (a simulation), its rules; the driver: only its own
    assert post(api, f'/api/deliveries/runs/{rid}/position', {'lat': 95, 'lon': 23.7}, status=400)['error'] == 'MM-205'
    assert post(api, f'/api/deliveries/runs/{rid}/position', {'lat': 37.97, 'lon': 23.72}, token='CASHIER',
                status=403)['error'] == 'forbidden'
    assert post(api, f'/api/deliveries/runs/{rid}/position', {'lat': 37.97, 'lon': 23.72})['ok'] is True
    drv = post(api, '/api/auth/login', {'username': driver_user(db, ids), 'password': test_api.PW}, token=None)['token']
    assert post(api, f'/api/driver/runs/{rid}/position', {'lat': 37.98, 'lon': 23.73}, token=drv, status=400)['error'] == 'MM-205'
    fn(db, 'vehicle_save', int, v, 'TST Van ' + ids['tag'], None, driver_user(db, ids), None, None)
    db.commit()
    assert post(api, f'/api/driver/runs/{rid}/position', {'lat': 37.98, 'lon': 23.73}, token=drv)['ok'] is True
    run = get(api, f'/api/deliveries/runs/{rid}')
    assert (float(run['pos_lat']), float(run['pos_lon'])) == (37.98, 23.73) and run['pos_at']
    # the customer: next ("coming to you now"), or the stops before it; the vehicle while on the road
    t1, t0 = track(tok[o[1]]), track(tok[o[0]])
    assert (t1['state'], t1['before']) == ('next', 0) and (t0['state'], t0['before']) == ('on_the_way', 1)
    assert float(t1['vehicle']['lat']) == 37.98 and float(t0['vehicle']['lon']) == 23.73
    stops = {s['order_id']: s['id'] for s in run['stops']}
    post(api, f'/api/deliveries/stops/{stops[o[1]]}', {'status': 'D'})
    t1, t0 = track(tok[o[1]]), track(tok[o[0]])
    assert t1['state'] == 'delivered' and t1['vehicle'] is None and t1['done_at'] and t0['state'] == 'next'
    post(api, f'/api/deliveries/stops/{stops[o[0]]}', {'status': 'F', 'note': 'Κλειστά'})
    t0 = track(tok[o[0]])
    assert t0['state'] == 'failed' and t0['note'] == 'Κλειστά' and t0['vehicle'] is None
    # the page itself: no login, the same rules of security
    r = test_api.NO_PROXY.open(api + '/track/', timeout=10)
    assert r.status == 200 and b'track.js' in r.read() and "img-src 'self' data: https://tile.openstreetmap.org" in r.headers['Content-Security-Policy']


def test_the_address_on_the_internet_and_the_door(api, users, dv):
    """TRACK_URL (the links of the customers by the address on the internet), and the door of k3s (track-gw.yaml): the
    real nginx in Docker before this mm-api lets through only the page of the customer, its files and its delivery"""
    db, ids, v, o = dv
    assert post(api, '/api/deliveries/track-url', {'url': 'http://x.example'}, status=400)['error'] == 'MM-206'
    assert post(api, '/api/deliveries/track-url', {'url': 'https://x'}, token='CASHIER', status=403)['error'] == 'forbidden'
    r = post(api, '/api/deliveries/track-url', {'url': 'https://track.tail1234.ts.net/'})
    assert r['track_url'] == 'https://track.tail1234.ts.net'
    assert get(api, f'/api/orders/{o[0]}')['track_url'] == 'https://track.tail1234.ts.net'
    assert post(api, '/api/deliveries/track-url', {'url': None})['track_url'] is None
    token = db.one('select track_token from mm_reservation where id = :i', i=o[0])[0]

    if not shutil.which('docker') or subprocess.run(['docker', 'info'], capture_output=True).returncode:
        pytest.skip('no Docker: the door not tried')
    conf = yaml.safe_load(open(os.path.join(HERE, '..', 'k3s', 'track-gw.yaml'), encoding='utf-8').read().split('---')[0])
    text = conf['data']['default.conf']
    port = api.rsplit(':', 1)[1]
    text = text.replace('server mm-api.mm.svc.cluster.local:8300;', f'server 127.0.0.1:{port};')
    d = os.path.join(os.environ.get('TMPDIR', '/tmp'), 'mm-track-gw-' + ids['tag'])
    os.makedirs(d, exist_ok=True)
    with open(os.path.join(d, 'default.conf'), 'w') as f:
        f.write(text.replace('listen 8080;', 'listen 18500;'))
    image = [c for c in yaml.safe_load_all(open(os.path.join(HERE, '..', 'k3s', 'track-gw.yaml'), encoding='utf-8'))
             if c['kind'] == 'Deployment'][0]['spec']['template']['spec']['containers'][0]['image']
    run = subprocess.run(['docker', 'run', '-d', '--rm', '--network', 'host', '-v', d + ':/etc/nginx/conf.d:ro', image],
                         capture_output=True, text=True)
    if run.returncode:
        pytest.skip('the image of nginx: ' + run.stderr[-200:])
    cid = run.stdout.strip()
    try:
        gw = 'http://127.0.0.1:18500'
        for _ in range(40):
            try:
                test_api.NO_PROXY.open(gw + '/track/', timeout=2)
                break
            except Exception:  # noqa: BLE001  (still starting)
                time.sleep(0.25)

        def code(path, method='GET', headers=None):
            req = urllib.request.Request(gw + path, method=method, headers=headers or {},
                                         data=b'{}' if method == 'POST' else None)
            try:
                return test_api.NO_PROXY.open(req, timeout=5).status
            except urllib.error.HTTPError as e:
                return e.code
        # through: the page, its four files, the delivery by its token
        for p in ('/track/', '/web/app.css', '/web/leaflet.css', '/web/leaflet.js', '/web/track.js', '/api/track/' + token):
            assert code(p) == 200, p
        assert json.loads(test_api.NO_PROXY.open(gw + '/api/track/' + token, timeout=5).read())['state'] == 'waiting'
        # not through: the rest of the mini market, a login, a write, a token of a session
        for p in ('/web/', '/web/index.html', '/web/app.js', '/shop/', '/api/health', '/api/items', '/api/orders',
                  '/api/track/', '/api/track/' + token + '/x', '/api/auth/me', '/', '/track/../api/items'):
            assert code(p) == 404, p
        assert code('/api/auth/login', 'POST') == 404
        assert code('/api/track/' + token, 'POST') == 403
        mgr = test_api.TOKENS['MANAGER']
        assert code('/api/items', headers={'Authorization': 'Bearer ' + mgr}) == 404
    finally:
        subprocess.run(['docker', 'stop', cid], capture_output=True)
        shutil.rmtree(d, ignore_errors=True)
