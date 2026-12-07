"""test_monitor.py -- the services watched (db/MM_MONITOR.sql, Monitor.java, the page #/monitor) in a live
database and a mm-api of the tests.

    MM_DSN=mm/<password>@localhost:1521/FREEPDB1 python3 -m pytest tests/test_monitor.py

The targets of the tests (TST_...) answer from a little server here: an mm-api up, one whose database is
down, a page; and a port where no one listens. Removed at the end.
"""
import http.server
import json
import threading

import pytest

oracledb = pytest.importorskip('oracledb')
import test_api  # noqa: E402
import test_core  # noqa: E402
from test_api import api, get, post, users  # noqa: E402,F401  (its fixtures: the jar, a manager and a cashier)
from test_core import DSN  # noqa: E402

pytestmark = pytest.mark.skipif(not DSN, reason='MM_DSN not set (user/password@host:port/service)')
env = test_core.env


def watch(db, name, *args):
    db.cur.callproc('mm_watch.' + name, list(args))


def fails(db, code, name, *args):
    with pytest.raises(oracledb.DatabaseError) as e:
        watch(db, name, *args)
    db.conn.rollback()
    assert f'MM-{code}' in str(e.value), str(e.value)


def target(db, code):
    return db.one('select state, since, http, error, ms from mm_monitor where code = :c', c=code)


def events(db, code):
    return [r[0] for r in db.cur.execute('select e.state from mm_monitor_event e join mm_monitor m on m.id = e.monitor_id '
                                         'where m.code = :c order by e.id', c=code)]


@pytest.fixture(scope='module')
def clean(env):
    db, ids = env
    db.cur.execute("delete from mm_monitor where code like 'TST\\_%' escape '\\'")
    db.commit()
    yield db, ids
    db.conn.rollback()
    db.cur.execute("delete from mm_monitor where code like 'TST\\_%' escape '\\'")
    db.commit()


def test_a_target_and_its_changes(clean):
    db, ids = clean
    code = 'TST_' + ids['tag']
    fails(db, 401, 'save', ' ', 'x', 'http://a/')
    fails(db, 402, 'save', code, 'Test', 'ftp://a/')
    fails(db, 402, 'save', code, 'Test', 'http://a b/')
    fails(db, 404, 'save', code, 'Test', 'http://a/', 'PING')
    # not active: mm-api never asks it (only the answers of this test)
    watch(db, 'save', code.lower(), ' Test ', 'http://127.0.0.1:9/api/health', 'HEALTH', 900, 'N')
    assert db.one('select code, name, kind, active, state from mm_monitor where code = :c', c=code) == \
        (code, 'Test', 'HEALTH', 'N', None)
    # the first answer DOWN: an event (down since it was added); DOWN again: none
    watch(db, 'result', code, 'N', None, 3001, 'Δεν δέχεται σύνδεση', 'test')
    st, since, http, err, ms = target(db, code)
    assert (st, http, err, ms) == ('DOWN', None, 'Δεν δέχεται σύνδεση', 3001) and since is not None
    watch(db, 'result', code, 'N', 500, 12, 'HTTP 500', 'test')
    assert target(db, code)[:4] == ('DOWN', since, 500, 'HTTP 500')
    assert events(db, code) == ['DOWN']
    # UP: an event, since now
    watch(db, 'result', code, 'Y', 200, 8, None, 'test')
    assert target(db, code)[0] == 'UP' and target(db, code)[3] is None
    assert events(db, code) == ['DOWN', 'UP']
    assert db.one('select checked_by from mm_monitor where code = :c', c=code) == ('test',)
    # changed (another address too): its state stays until its next answer
    watch(db, 'save', code, 'Test 2', 'http://127.0.0.1:10/', 'HTTP', 900, 'N')
    assert target(db, code)[0] == 'UP'
    assert db.one('select name, url, kind from mm_monitor where code = :c', c=code) == ('Test 2', 'http://127.0.0.1:10/', 'HTTP')
    # an answer for a target removed meanwhile: nothing
    watch(db, 'result', 'TST_NONE', 'Y', 200, 1, None, 'test')
    watch(db, 'remove', code)
    assert db.one('select count(*) from mm_monitor_event e where not exists '
                  '(select 1 from mm_monitor m where m.id = e.monitor_id)') == (0,)
    fails(db, 403, 'remove', code)
    db.commit()


def test_due(clean):
    db, ids = clean
    assert db.cur.callfunc('mm_watch.due', str, [0]) == 'Y'
    assert db.cur.callfunc('mm_watch.due', str, [10 ** 7]) in ('Y', 'N')


class Fake(http.server.BaseHTTPRequestHandler):
    """an mm-api up (/ok), one whose database is down (/dbdown), a page (/page), a page that fails (/fail)"""
    def do_GET(self):
        code, body, kind = {
            '/ok/api/health': (200, json.dumps({'status': 'ok', 'db': 'ok'}), 'application/json'),
            '/dbdown/api/health': (200, json.dumps({'status': 'ok', 'db': 'down'}), 'application/json'),
            '/page': (200, '<html>Forms</html>', 'text/html'),
            '/fail': (500, 'no', 'text/plain'),
        }.get(self.path, (404, 'no', 'text/plain'))
        self.send_response(code)
        self.send_header('Content-Type', kind)
        self.end_headers()
        self.wfile.write(body.encode())

    def log_message(self, *a):
        pass


@pytest.fixture(scope='module')
def fake():
    s = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Fake)
    t = threading.Thread(target=s.serve_forever, daemon=True)
    t.start()
    yield 'http://127.0.0.1:%d' % s.server_address[1]
    s.shutdown()


@pytest.fixture(scope='module')
def admin(env, api, users):
    db, ids = env
    name = 'tsta' + ids['tag'].lower()
    db.cur.callfunc('mm_auth.create_user', int, [name, 'Test ADMIN', 'ADMIN', test_api.PW])
    db.commit()
    r = post(api, '/api/auth/login', {'username': name, 'password': test_api.PW}, token=None)
    test_api.TOKENS['ADMIN'] = r['token']
    return name


def test_api_monitor(clean, api, users, admin, fake):
    db, ids = clean
    t = ids['tag']
    get(api, '/api/monitor', token='CASHIER', status=403)
    get(api, '/api/monitor', token='MANAGER', status=403)
    post(api, '/api/monitor/check', token='MANAGER', status=403)
    r = get(api, '/api/monitor', token='ADMIN')
    assert r['every'] == 60 and 'backup' in r and isinstance(r['events'], list)
    for code, url, kind in (('UP', fake + '/ok/api/health', 'HEALTH'), ('DB', fake + '/dbdown/api/health', 'HEALTH'),
                            ('PAGE', fake + '/page', 'HTTP'), ('FAIL', fake + '/fail', 'HTTP'),
                            ('NONE', 'http://127.0.0.1:9/api/health', 'HEALTH')):
        post(api, '/api/monitor', {'code': f'TST_{code}_{t}', 'name': f'Test {code}', 'url': url, 'kind': kind,
                                   'sort_no': 990}, token='ADMIN')
    assert post(api, '/api/monitor', {'code': 'TST_X', 'name': 'x', 'url': 'file:///etc/passwd'},
                token='ADMIN', status=400)['error'] == 'MM-402'
    assert post(api, '/api/monitor', {'code': 'TST_X', 'name': 'x', 'url': 'http://a/', 'kind': 'PING'},
                token='ADMIN', status=400)['error'] == 'MM-404'
    post(api, '/api/monitor', {'code': 'TST_X', 'name': 'x', 'url': 'http://a/'}, token='MANAGER', status=403)
    r = post(api, '/api/monitor/check', token='ADMIN')
    got = {x['code']: x for x in r['targets'] if x['code'].endswith('_' + t)}
    assert {k.split('_')[1]: (v['state'], v['http'], v['error']) for k, v in got.items()} == {
        'UP': ('UP', 200, None), 'DB': ('DOWN', 200, 'Η βάση δεν απαντά'), 'PAGE': ('UP', 200, None),
        'FAIL': ('DOWN', 500, 'HTTP 500'), 'NONE': ('DOWN', None, 'Δεν δέχεται σύνδεση')}
    assert all(v['checked_by'] and v['ms'] is not None for v in got.values())
    ev = [(e['code'].split('_')[1], e['state']) for e in r['events'] if e['code'].endswith('_' + t)]
    assert sorted(ev) == [('DB', 'DOWN'), ('FAIL', 'DOWN'), ('NONE', 'DOWN')]
    down = [x['name'] for x in get(api, '/api/monitor/down', token='ADMIN')]
    assert {'Test DB', 'Test FAIL', 'Test NONE'} <= set(down) and 'Test UP' not in down
    # the page of the owner: what is down, in «Θέλει προσοχή»
    dash = get(api, '/api/dash', token='MANAGER')
    assert {'Test DB', 'Test FAIL', 'Test NONE'} <= {x['name'] for x in dash['attention']['down']}
    # back up: its event; removed
    post(api, '/api/monitor', {'code': f'TST_DB_{t}', 'name': 'Test DB', 'url': fake + '/ok/api/health', 'sort_no': 990},
         token='ADMIN')
    r = post(api, '/api/monitor/check', token='ADMIN')
    assert next(x for x in r['targets'] if x['code'] == f'TST_DB_{t}')['state'] == 'UP'
    for code in ('UP', 'DB', 'PAGE', 'FAIL', 'NONE'):
        post(api, f'/api/monitor/TST_{code}_{t}/delete', token='ADMIN')
    assert post(api, f'/api/monitor/TST_UP_{t}/delete', token='ADMIN', status=400)['error'] == 'MM-403'
    assert not [x for x in get(api, '/api/monitor', token='ADMIN')['targets'] if x['code'].endswith('_' + t)]


def test_web_monitor(clean, api, users, admin, fake):
    """the page in a browser (monitor_check.js): the red line, the one down, changed by the form, back up"""
    import os
    import shutil
    import subprocess
    if not shutil.which('node') or subprocess.run(['node', '-e', "require('playwright')"], capture_output=True).returncode:
        pytest.skip('no Playwright for node')
    db, ids = clean
    t = ids['tag']
    post(api, '/api/monitor', {'code': f'TST_UP_{t}', 'name': 'Test UP', 'url': fake + '/ok/api/health', 'sort_no': 990}, token='ADMIN')
    post(api, '/api/monitor', {'code': f'TST_DOWN_{t}', 'name': 'Test DOWN', 'url': fake + '/fail', 'kind': 'HTTP', 'sort_no': 991},
         token='ADMIN')
    post(api, '/api/monitor/check', token='ADMIN')
    e = dict(os.environ, BASE=api, ADMIN=admin, PW=test_api.PW, TAG=t, FAKE=fake, SHOTS=os.environ.get('MM_WEB_SHOTS', ''))
    try:
        r = subprocess.run(['node', os.path.join(os.path.dirname(__file__), 'monitor_check.js')], env=e,
                           capture_output=True, text=True, timeout=120)
        print(r.stdout, r.stderr)
        assert r.returncode == 0 and '== monitor OK' in r.stdout, r.stdout + r.stderr
    finally:
        for code in ('UP', 'DOWN'):
            post(api, f'/api/monitor/TST_{code}_{t}/delete', token='ADMIN')
