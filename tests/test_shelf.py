"""test_shelf.py -- the shelf labels to print again (db/MM_SHELF.sql, Labels.java, the page #/labels) in a live
database and a mm-api of the tests.

    MM_DSN=mm/<password>@localhost:1521/FREEPDB1 python3 -m pytest tests/test_shelf.py

The items of test_core (removed by its cleanup, their labels with them); the promotions 'Test shelf ...'.
"""
import datetime
import os
import shutil
import subprocess

import pytest

oracledb = pytest.importorskip('oracledb')
import test_api  # noqa: E402
import test_core  # noqa: E402
from test_api import api, get, post, users  # noqa: E402,F401  (its fixtures: the jar, a manager and a cashier)
from test_core import DSN  # noqa: E402

pytestmark = pytest.mark.skipif(not DSN, reason='MM_DSN not set (user/password@host:port/service)')
env = test_core.env
TODAY = datetime.date.today()


def due(db, item):
    db.cur.execute('select reason, price, promo_text, promo_price, label_price, label_promo_text '
                   'from mm_shelf_due where item_id = :i', i=item)
    r = db.cur.fetchone()
    return r and (r[0], float(r[1]), r[2], r[3] and float(r[3]), r[4] and float(r[4]), r[5])


def printed(db, item):
    db.cur.callproc('mm_shelf.printed', [item])


def promo(db, name, kind, item, frm=TODAY, to=TODAY + datetime.timedelta(days=6), **kw):
    p = db.fn('new_promo', int, 'Test shelf ' + name, kind, frm, to, **kw)
    db.cur.callproc('mm_core.promo_item', [p, item])
    return p


@pytest.fixture(scope='module')
def shelf(env):
    db, ids = env
    db.cur.execute("delete from mm_promo where name like 'Test shelf %'")
    db.commit()
    yield db, ids
    db.conn.rollback()
    db.cur.execute("delete from mm_promo where name like 'Test shelf %'")
    db.commit()


def test_what_is_due(shelf):
    db, ids = shelf
    a, b = ids['a'], ids['b']
    assert due(db, a) == ('NEW', 12.40, None, None, None, None)        # (made after the install: never printed)
    printed(db, a)
    printed(db, b)
    assert due(db, a)[0] is None and due(db, a)[4] == 12.40
    db.cur.execute('update mm_item set price = 12.90 where id = :i', i=a)
    assert due(db, a) == ('PRICE', 12.90, None, None, 12.40, None)
    printed(db, a)
    # a promotion that begins tomorrow: not yet; one of today: on the label
    promo(db, 'later', 'PCT', a, frm=TODAY + datetime.timedelta(days=1), p_pct=50)
    assert due(db, a)[0] is None
    p = promo(db, 'pct', 'PCT', a, p_pct=20)
    assert due(db, a) == ('PROMO_START', 12.90, '-20%', 10.32, 12.90, None)
    printed(db, a)
    assert due(db, a)[0] is None and due(db, a)[5] == '-20%'
    # a bigger % on another: the biggest; an N+M before any %
    promo(db, 'pct2', 'PCT', a, p_pct=12.5)
    assert due(db, a)[0] is None
    promo(db, 'nm', 'NM', a, p_buy=2, p_free=1)
    assert due(db, a)[:4] == ('PROMO', 12.90, '2+1 δώρο', None)
    printed(db, a)
    # it ends (closed): the label of the % again; all closed: the end of the promotion
    db.cur.execute("update mm_promo set active = 'N' where name = 'Test shelf nm'")
    assert due(db, a)[:3] == ('PROMO', 12.90, '-20%')
    db.cur.callproc('mm_core.promo_active', [p, 'N'])
    assert due(db, a)[:3] == ('PROMO', 12.90, '-12,5%')
    db.cur.execute("update mm_promo set active = 'N' where name like 'Test shelf %'")
    assert due(db, a) == ('PROMO_END', 12.90, None, None, 12.90, '2+1 δώρο')
    printed(db, a)
    assert due(db, a)[0] is None
    # not on the list: a model, an item not active
    db.cur.execute("update mm_item set active = 'N' where id = :i", i=b)
    assert due(db, b) is None
    db.cur.execute("update mm_item set active = 'Y' where id = :i", i=b)
    db.cur.execute('savepoint before_fail')
    with pytest.raises(oracledb.DatabaseError) as e:
        printed(db, -1)
    db.cur.execute('rollback to savepoint before_fail')
    assert 'MM-551' in str(e.value)
    db.commit()


def test_api_labels(shelf, api, users):
    db, ids = shelf
    code = db.one('select code from mm_item where id = :i', i=ids['a'])[0]
    db.cur.execute('update mm_item set price = 13.50 where id = :i', i=ids['a'])
    promo(db, 'api', 'PCT', ids['a'], p_pct=10)
    db.commit()
    r = get(api, '/api/labels', token='CASHIER')                          # (the cashier: LABELS W)
    row = [x for x in r['rows'] if x['code'] == code][0]
    assert (row['reason'], row['price'], row['promo_text'], row['promo_price'], row['label_price']) == ('PRICE', 13.5, '-10%', 12.15, 12.9)
    r = get(api, '/api/labels?codes=' + code + ',NOSUCH,' + code)
    assert [x['code'] for x in r['rows']] == [code] and r['rows'][0]['promo_price'] == 12.15
    assert post(api, '/api/labels/printed', {}, status=400)['error'] == 'bad_codes'
    assert post(api, '/api/labels/nope', {'codes': [code]}, status=404)
    r = post(api, '/api/labels/printed', {'codes': [code, 'NOSUCH']}, token='CASHIER')
    assert r['printed'] == 1
    assert code not in [x['code'] for x in get(api, '/api/labels')['rows']]
    db.cur.execute("update mm_promo set active = 'N' where name = 'Test shelf api'")
    db.commit()


def test_web_labels(shelf, api, users):
    """the page in a browser (shelf_check.js): the item due, its label with the promotion, printed"""
    if not shutil.which('node') or subprocess.run(['node', '-e', "require('playwright')"], capture_output=True).returncode:
        pytest.skip('no Playwright for node')
    db, ids = shelf
    code = db.one('select code from mm_item where id = :i', i=ids['b'])[0]
    printed(db, ids['b'])
    promo(db, 'web', 'PCT', ids['b'], p_pct=25)
    db.commit()
    e = dict(os.environ, BASE=api, USER=users['CASHIER'], PW=test_api.PW, CODE=code, SHOTS=os.environ.get('MM_WEB_SHOTS', ''))
    r = subprocess.run(['node', os.path.join(os.path.dirname(__file__), 'shelf_check.js')], env=e,
                       capture_output=True, text=True, timeout=120)
    print(r.stdout, r.stderr)
    assert r.returncode == 0 and '== shelf OK' in r.stdout, r.stdout + r.stderr
    assert due(db, ids['b'])[0] is None and due(db, ids['b'])[5] == '-25%'
