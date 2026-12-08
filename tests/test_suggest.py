"""test_suggest.py -- the order proposal (db/MM_SUGGEST.sql, Suggest.java, the page #/order-suggest) in a live
database and a mm-api of the tests.

    MM_DSN=mm/<password>@localhost:1521/FREEPDB1 python3 -m pytest tests/test_suggest.py

The items, the customer and the supplier of test_core (removed by its cleanup, with their documents).
"""
import pytest

oracledb = pytest.importorskip('oracledb')
import test_api  # noqa: E402
import test_core  # noqa: E402
from test_api import api, get, post, users  # noqa: E402,F401  (its fixtures: the jar, a manager and a cashier)
from test_core import DSN  # noqa: E402

pytestmark = pytest.mark.skipif(not DSN, reason='MM_DSN not set (user/password@host:port/service)')
env = test_core.env


def sg(db, name, rtype, *args):
    return db.cur.callfunc('mm_suggest.' + name, rtype, list(args))


def fails(db, code, name, *args, rtype=int):
    db.cur.execute('savepoint before_fail')
    with pytest.raises(oracledb.DatabaseError) as e:
        if rtype is None:
            db.cur.callproc('mm_suggest.' + name, list(args))
        else:
            sg(db, name, rtype, *args)
    db.cur.execute('rollback to savepoint before_fail')
    assert f'MM-{code}' in str(e.value), str(e.value)


def row(db, sup, item, days=28, cover=7, every='Y'):
    db.cur.execute('select sold, per_day, stock, min_stock, on_order, lead_days, need, suggest '
                   'from table(mm_suggest.proposal(:s, :d, :c, :a)) where item_id = :i',
                   s=sup, d=days, c=cover, a=every, i=item)
    r = db.cur.fetchone()
    return r and tuple(float(x) for x in r)


@pytest.fixture(scope='module')
def shop(env):
    """item a: 30 bought from the supplier, 28 sold in the last days (1 a day), its minimum 3"""
    db, ids = env
    d = db.fn('new_doc', int, 'TAD', p_supplier_id=ids['supplier'], p_payment='CREDIT')
    db.fn('add_line', int, d, ids['a'], 30, 5)
    db.fn('post_doc', int, d)
    d = db.fn('new_doc', int, 'TDA', p_customer_id=ids['customer'], p_payment='CREDIT')
    db.fn('add_line', int, d, ids['a'], 28)
    db.fn('post_doc', int, d)
    db.cur.execute('update mm_item set min_stock = 3 where id = :i', i=ids['a'])
    db.cur.execute("delete from mm_setting where name in ('ORDER_SALES_DAYS', 'ORDER_COVER_DAYS', 'ORDER_LEAD_DAYS')")
    db.commit()
    return db, ids


def test_the_proposal(shop):
    db, ids = shop
    sup, a, b = ids['supplier'], ids['a'], ids['b']
    # 1 a day × (2 days until it comes + 7) + 3 minimum = 12; less the stock 2: 10
    assert row(db, sup, a) == (28, 1, 2, 3, 0, 2, 12, 10)
    # the days of its supplier: 5 → 15, 13; the days of the sales: 14 → 2 a day
    db.cur.callproc('mm_suggest.set_lead_days', [sup, 5])
    assert row(db, sup, a)[-3:] == (5, 15, 13)
    assert row(db, sup, a, days=14)[1] == 2
    fails(db, 524, 'set_lead_days', sup, 400, rtype=None)
    fails(db, 525, 'set_lead_days', -1, 3, rtype=None)
    # item b: no supplier (never bought); one set on it, then in the proposal (its minimum only)
    assert sg(db, 'supplier_of', int, b) is None and row(db, sup, b) is None
    db.cur.execute('update mm_item set order_supplier_id = :s, min_stock = 4 where id = :i', s=sup, i=b)
    assert sg(db, 'supplier_of', int, b) == sup and row(db, sup, b)[-1] == 4
    db.commit()


def test_order_items(shop):
    db, ids = shop
    sup, a = ids['supplier'], ids['a']
    db.cur.execute("delete from mm_doc where doc_type = 'DPA' and status = 'D' and supplier_id = :s", s=sup)
    d = sg(db, 'order_item', int, sup, a, 13, 'Y')
    assert db.one("select doc_type, status, supplier_id from mm_doc where id = :d", d=d) == ('DPA', 'D', sup)
    # ordered: out of the proposal, unless all
    assert row(db, sup, a)[4] == 13 and row(db, sup, a)[-1] == 0 and row(db, sup, a, every='N') is None
    assert sg(db, 'order_item', int, sup, a, 2, 'Y') == d                 # more: into the same line
    assert db.one('select count(*), sum(qty) from mm_doc_line where doc_id = :d', d=d) == (1, 15)
    sg(db, 'order_item', int, sup, a, 6)                                  # set
    assert db.one('select sum(qty) from mm_doc_line where doc_id = :d', d=d) == (6,)
    sg(db, 'order_item', int, sup, a, 0)                                  # out
    assert db.one('select count(*) from mm_doc_line where doc_id = :d', d=d) == (0,)
    fails(db, 522, 'order_item', sup, a, -1)
    fails(db, 523, 'order_item', sup, -5, 1)
    db.cur.execute('delete from mm_doc where id = :d', d=d)
    db.commit()


def test_api_suggest(shop, api, users):
    db, ids = shop
    sup, a, b = ids['supplier'], ids['a'], ids['b']
    get(api, '/api/order-suggest', token='CASHIER', status=403)
    post(api, '/api/order-suggest', {'supplier_id': sup, 'lines': [{'item_id': a, 'qty': 1}]}, token='CASHIER', status=403)
    r = get(api, f'/api/order-suggest?supplier={sup}&days=28&cover=7')
    assert (r['days'], r['cover']) == (28, 7) and len(r['suppliers']) == 1
    s = r['suppliers'][0]
    got = {x['item_id']: x for x in s['rows']}
    assert s['id'] == sup and s['lead_days'] == 5 and got[a]['suggest'] == 13 and got[b]['suggest'] == 4
    assert s['value'] == round(13 * 5 + 4 * 1.0, 2)                       # at the cost (a: 5 by the purchase)
    assert get(api, '/api/order-suggest?days=0', status=400)
    o = post(api, '/api/order-suggest', {'supplier_id': sup, 'lines': [{'item_id': a, 'qty': 13}, {'item_id': b, 'qty': 0}]})
    assert o['lines'] == 1 and o['doc_id'] > 0
    assert get(api, f'/api/order-suggest?supplier={sup}&days=28&cover=7')['suppliers'][0]['draft_id'] == o['doc_id']
    assert post(api, '/api/order-suggest', {'supplier_id': sup, 'lines': []}, status=400)['error'] == 'bad_lines'
    post(api, '/api/order-suggest/lead', {'supplier_id': sup, 'lead_days': None})
    assert db.one('select lead_days from mm_supplier where id = :s', s=sup) == (None,)
    db.cur.execute('delete from mm_doc where id = :d', d=o['doc_id'])
    db.commit()


def test_web_suggest(shop, api, users):
    """the page in a browser (suggest_check.js): the items of the supplier, an order of them"""
    import os
    import shutil
    import subprocess
    if not shutil.which('node') or subprocess.run(['node', '-e', "require('playwright')"], capture_output=True).returncode:
        pytest.skip('no Playwright for node')
    db, ids = shop
    db.cur.callproc('mm_suggest.set_lead_days', [ids['supplier'], 5])
    db.commit()
    e = dict(os.environ, BASE=api, MGR=users['MANAGER'], PW=test_api.PW, SUP=str(ids['supplier']),
             CODE=f'TST{ids["tag"]}A', SHOTS=os.environ.get('MM_WEB_SHOTS', ''))
    r = subprocess.run(['node', os.path.join(os.path.dirname(__file__), 'suggest_check.js')], env=e,
                       capture_output=True, text=True, timeout=120)
    print(r.stdout, r.stderr)
    assert r.returncode == 0 and '== suggest OK' in r.stdout, r.stdout + r.stderr
