"""test_notify.py -- the notifications out of the pages (db/MM_NOTIFY.sql, Notify.java, #/monitor) in a live
database and a mm-api of the tests, with a small HTTP server here as the phone (ntfy) and the web hook.

    MM_DSN=mm/<password>@localhost:1521/FREEPDB1 python3 -m pytest tests/test_notify.py

The channels and the services of the test: TSTN... (removed at the end); the settings of the backup as they were.
While this module runs it holds the turn of the monitor (MONITOR_TURN): the monitor of the mm-api, every 15
seconds, skips its round -- no backup_check of its own between the steps here, no TANK of a tank left low by
another test queued to these channels; only the tests send.
"""
import http.server
import json
import threading
import time

import pytest

oracledb = pytest.importorskip('oracledb')
import test_api  # noqa: E402
import test_core  # noqa: E402
from test_api import api, get, post, users  # noqa: E402,F401  (its fixtures: the jar, a manager and a cashier)
from test_core import DSN  # noqa: E402

pytestmark = pytest.mark.skipif(not DSN, reason='MM_DSN not set (user/password@host:port/service)')
env = test_core.env


class Hook(http.server.BaseHTTPRequestHandler):
    got = []

    def do_POST(self):
        n = int(self.headers.get('Content-Length') or 0)
        Hook.got.append((self.path, json.loads(self.rfile.read(n).decode('utf-8'))))
        self.send_response(200)
        self.end_headers()

    def log_message(self, *a):
        pass


@pytest.fixture(scope='module')
def hook(env):
    """the server of the test; the channels TSTN_WH (a web hook: DOWN, UP), TSTN_NT (ntfy: all), TSTN_BAD
    (nobody there); the settings of the backup kept, back at the end"""
    db, ids = env
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Hook)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f'http://127.0.0.1:{srv.server_address[1]}'
    db.cur.execute("select name, value from mm_setting where name like 'BACKUP\\_%' escape '\\' or name = 'NOTIFY_BACKUP_STATE'")
    kept = db.cur.fetchall()
    gone()
    Hook.got.clear()
    turn = hold_the_monitor()
    yield db, ids, base
    turn.rollback()
    turn.close()
    srv.shutdown()
    db.conn.rollback()
    gone()
    db.cur.execute("delete from mm_setting where name like 'BACKUP\\_%' escape '\\' or name = 'NOTIFY_BACKUP_STATE'")
    db.cur.executemany('insert into mm_setting (name, value) values (:1, :2)', kept)
    db.commit()


def hold_the_monitor():
    """the turn of the monitor (Monitor.java: select ... for update skip locked) held by a connection of the test:
    the monitor finds it locked and skips its round, till that connection gives it back"""
    c = test_core.connect()
    cur = c.cursor()
    cur.execute("""merge into mm_setting s using (select 'MONITOR_TURN' name from dual) v on (s.name = v.name)
                   when not matched then insert (name, value) values (v.name, 'the turn of a mm-api to ask the services')""")
    c.commit()
    cur.execute("select name from mm_setting where name = 'MONITOR_TURN' for update")
    assert cur.fetchall() == [('MONITOR_TURN',)]
    return c


def gone():
    with test_core.connect() as c:
        cur = c.cursor()
        cur.execute("delete from mm_notify_channel where code like 'TSTN%'")
        cur.execute("delete from mm_monitor where code like 'TSTN%'")
        c.commit()


def fails(db, code, name, *args):
    db.cur.execute('savepoint before_fail')
    with pytest.raises(oracledb.DatabaseError) as e:
        db.cur.callproc('mm_notify.' + name, list(args))
    db.cur.execute('rollback to savepoint before_fail')
    assert f'MM-{code}' in str(e.value), str(e.value)


def outbox(db, code):
    db.cur.execute('select o.event, o.title, o.body, o.status from mm_notify_outbox o join mm_notify_channel h on h.id = o.channel_id '
                   'where h.code = :c order by o.id', c=code)
    return db.cur.fetchall()


def test_channels_and_what_is_queued(hook):
    db, ids, base = hook
    fails(db, 541, 'save', ' ', 'x', 'NTFY', base + '/t')
    fails(db, 542, 'save', 'TSTN_X', 'x', 'SMS', base + '/t')
    fails(db, 542, 'save', 'TSTN_X', 'x', 'NTFY', 'ftp://x')
    fails(db, 543, 'save', 'TSTN_X', 'x', 'NTFY', base + '/t', 'DOWN,LATER')
    db.cur.callproc('mm_notify.save', ['tstn_wh', 'Web hook (test)', 'webhook', base + '/hook', 'DOWN, UP'])
    db.cur.callproc('mm_notify.save', ['TSTN_NT', 'Κινητό (test)', 'NTFY', base + '/mm-test-topic'])
    db.cur.callproc('mm_notify.save', ['TSTN_OFF', 'Κλειστό (test)', 'NTFY', base + '/off', 'DOWN', 'N'])
    # a service down, then up: to the channels that want it (not the one closed)
    # (not active: the results here only, the monitor of the mm-api does not ask it)
    db.cur.callproc('mm_watch.save', ['TSTN_SVC', 'Υπηρεσία (test)', 'http://127.0.0.1:9/', 'HTTP', 9999, 'N'])
    db.cur.callproc('mm_watch.result', ['TSTN_SVC', 'N', None, 3, 'Δεν δέχεται σύνδεση', 'test'])
    db.cur.callproc('mm_watch.result', ['TSTN_SVC', 'N', None, 3, 'Δεν δέχεται σύνδεση', 'test'])     # (no change: nothing)
    db.cur.callproc('mm_watch.result', ['TSTN_SVC', 'Y', 200, 3, None, 'test'])
    assert outbox(db, 'TSTN_WH') == [('DOWN', '✕ Δεν απαντά: Υπηρεσία (test)', 'Δεν δέχεται σύνδεση', 'P'),
                                     ('UP', '✓ Απαντά ξανά: Υπηρεσία (test)', None, 'P')]
    assert [x[0] for x in outbox(db, 'TSTN_NT')] == ['DOWN', 'UP'] and outbox(db, 'TSTN_OFF') == []
    db.commit()


def test_the_backup(hook):
    db, ids, base = hook
    db.cur.execute("delete from mm_setting where name like 'BACKUP\\_%' escape '\\' or name = 'NOTIFY_BACKUP_STATE'")
    assert db.cur.callfunc('mm_notify.backup_check', int) == 0                 # never yet: not told
    db.cur.callproc('mm_core.backup_done', ['N', 'expdp: ORA-39002 (test)'])
    assert db.cur.callfunc('mm_notify.backup_check', int) == 1                 # failed: to TSTN_NT (BACKUP), not the hook
    assert db.cur.callfunc('mm_notify.backup_check', int) == 0                 # told once
    db.cur.callproc('mm_core.backup_done', ['Y', 'MM_test.dmp'])
    assert db.cur.callfunc('mm_notify.backup_check', int) == 1                 # good again
    assert [(e, t, b) for e, t, b, _ in outbox(db, 'TSTN_NT') if e == 'BACKUP'][0] == \
        ('BACKUP', 'Απέτυχε το backup της βάσης', 'expdp: ORA-39002 (test)')
    assert [t for e, t, _, _ in outbox(db, 'TSTN_NT') if e == 'BACKUP'][1] == 'Το backup της βάσης έγινε ξανά'
    assert [e for e, *_ in outbox(db, 'TSTN_WH')] == ['DOWN', 'UP']
    db.commit()


@pytest.fixture(scope='module')
def admin(env, api, users):
    """an ADMIN of this run (MONITOR.EDIT: the channels)"""
    db, ids = env
    name = 'tstn' + ids['tag'].lower()
    db.cur.callfunc('mm_auth.create_user', int, [name, 'Test ADMIN', 'ADMIN', test_api.PW])
    db.commit()
    r = post(api, '/api/auth/login', {'username': name, 'password': test_api.PW}, token=None)
    test_api.TOKENS['ADMIN'] = r['token']
    return name


def wait(db, codes, secs=20):
    """till all of these channels is sent (by this call, or by the monitor of the mm-api: a row locked by it
    is skipped here and sent there)"""
    t = time.time() + secs
    while time.time() < t:
        db.conn.commit()
        if all(s == 'S' for c in codes for *_, s in outbox(db, c)):
            return
        time.sleep(0.2)


def test_api_sends(hook, api, users, admin):
    db, ids, base = hook
    get(api, '/api/notify', token='CASHIER', status=403)
    get(api, '/api/notify', status=403)                                         # (the manager: no MONITOR)
    post(api, '/api/notify/send', {}, token='CASHIER', status=403)
    # (what the tests before queued may be gone already: the monitor of the mm-api sends every 15 seconds, the
    # first 5 seconds after it starts. Each row goes once, by whoever locks it first: so all that came here since
    # the start of the module counts, never cleared before this send)
    post(api, '/api/notify/send', {}, token='ADMIN')
    wait(db, ['TSTN_WH', 'TSTN_NT'])
    hooks = sorted((b for p, b in Hook.got if p == '/hook'), key=lambda b: b['event'])
    ntfy = [(p, b) for p, b in Hook.got if b.get('topic') == 'mm-test-topic']
    assert [b['event'] for b in hooks] == ['DOWN', 'UP'] and hooks[0]['text'] == '✕ Δεν απαντά: Υπηρεσία (test)\nΔεν δέχεται σύνδεση'
    assert {p for p, _ in ntfy} == {'/'} and len(ntfy) == 4                    # (to the server: the topic in the JSON)
    down = [b for _, b in ntfy if b['title'].startswith('✕')][0]
    assert (down['priority'], down['tags'], down['message']) == (4, ['rotating_light'], 'Δεν δέχεται σύνδεση')
    # a test of a channel, at once
    Hook.got.clear()
    r = post(api, '/api/notify/TSTN_NT/test', {}, token='ADMIN')
    assert Hook.got and Hook.got[0][1]['title'] == 'Δοκιμή ειδοποίησης (mini market)'
    assert r['outbox'][0]['event'] == 'TEST' and r['outbox'][0]['status'] == 'S'
    assert post(api, '/api/notify/TSTN_OFF/test', {}, status=404, token='ADMIN')
    # nobody there: tried again, then failed (5 tries)
    post(api, '/api/notify', {'code': 'TSTN_BAD', 'name': 'Κανείς (test)', 'kind': 'WEBHOOK', 'url': 'http://127.0.0.1:9/x', 'events': ['DOWN']}, token='ADMIN')
    db.cur.execute("select id from mm_notify_channel where code = 'TSTN_BAD'")
    ch = db.cur.fetchone()[0]
    db.cur.execute("insert into mm_notify_outbox (channel_id, event, title) values (:c, 'DOWN', 'test') returning id into :v",
                   c=ch, v=(v := db.cur.var(int)))
    oid = v.getvalue()[0]
    db.commit()
    for _ in range(5):
        post(api, '/api/notify/send', {}, token='ADMIN')
    db.cur.execute('select status, tries, error from mm_notify_outbox where id = :i', i=oid)
    st, tries, err = db.cur.fetchone()
    assert (st, tries) == ('F', 5) and err
    r = get(api, '/api/notify', token='ADMIN')
    assert {c['code'] for c in r['channels']} >= {'TSTN_WH', 'TSTN_NT', 'TSTN_BAD'}
    r = post(api, '/api/notify/TSTN_BAD/delete', {}, token='ADMIN')
    assert 'TSTN_BAD' not in {c['code'] for c in r['channels']}
    assert post(api, '/api/notify', {'code': 'TSTN_X', 'name': 'x', 'kind': 'NTFY', 'url': 'nope'}, status=400, token='ADMIN')['error'] == 'MM-542'


def test_web_notify(hook, api, users, admin):
    """the box of #/monitor in a browser (notify_check.js): a channel saved, tested, removed"""
    import os
    import shutil
    import subprocess
    if not shutil.which('node') or subprocess.run(['node', '-e', "require('playwright')"], capture_output=True).returncode:
        pytest.skip('no Playwright for node')
    db, ids, base = hook
    Hook.got.clear()
    e = dict(os.environ, BASE=api, ADMIN=admin, PW=test_api.PW, HOOK=base, SHOTS=os.environ.get('MM_WEB_SHOTS', ''))
    r = subprocess.run(['node', os.path.join(os.path.dirname(__file__), 'notify_check.js')], env=e,
                       capture_output=True, text=True, timeout=120)
    print(r.stdout, r.stderr)
    assert r.returncode == 0 and '== notify OK' in r.stdout, r.stdout + r.stderr
    assert [(p, b['event']) for p, b in Hook.got] == [('/web', 'TEST')]
