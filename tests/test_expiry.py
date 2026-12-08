"""test_expiry.py -- the expiry of the goods (MM_DOC_LINE.EXPIRES, mm_core.set_expiry, the view MM_EXPIRY;
the REST of Expiry.java and the lines of Docs.java): an item received three times with dates, what is
left of each by FIFO as it is sold, taken out, received again without a date; expired and expiring in
N days; one taken out of the stock; what is refused.

    MM_DSN=mm/<password>@localhost:1521/FREEPDB1 python3 -m pytest tests
"""
import datetime
import itertools

import pytest

import test_api
import test_core
from test_api import get, post

pytestmark = pytest.mark.skipif(not test_api.DSN, reason='MM_DSN not set')
api, env, users = test_api.api, test_api.env, test_api.users
TODAY = datetime.date.today()
SEQ = itertools.count()


def iso(days):
    return (TODAY + datetime.timedelta(days=days)).isoformat()


@pytest.fixture
def milk(env):
    """an item of its own (its stock 0): every receipt of it is of this test"""
    db, ids = env
    cat = db.one('select min(id) from mm_category')[0]
    v = db.cur.var(int)
    code = 'TST%sM%s' % (ids['tag'], next(SEQ) or '')
    db.cur.execute("insert into mm_item (code, name, category_id, vat_code, price, cost) "
                   "values (:c, 'Test γάλα', :cat, 'B', 1.50, 0.90) returning id into :v",
                   c=code, cat=cat, v=v)
    db.commit()
    return db, ids, v.getvalue()[0], code


def left(db, item):
    db.cur.execute('select to_char(expires, \'YYYY-MM-DD\'), left_ from mm_expiry where item_id = :i order by expires', i=item)
    return [(e, float(n)) for e, n in db.cur]


def test_expiry_by_fifo(api, milk, users):
    db, ids, item, code = milk
    # three receipts with dates (DPA, the web of the office): 10 expired yesterday, 5 in 3 days, 8 in 30
    docs = []
    for qty, days in ((10, -1), (5, 3), (8, 30)):
        d = post(api, '/api/docs', {'doc_type': 'DPA', 'supplier_id': ids['supplier']})['id']
        r = post(api, '/api/docs/%d/lines' % d, {'code': code, 'qty': qty, 'expires': iso(days)})
        assert r['lines'][0]['expires'][:10] == iso(days)
        post(api, '/api/docs/%d/post' % d)
        docs.append(d)
    assert left(db, item) == [(iso(-1), 10), (iso(3), 5), (iso(30), 8)]
    # 12 sold: the oldest went first
    test_core.close_open_z(db, ids['reg'])
    db.fn('open_z', int, ids['reg'], 0)
    db.commit()
    s = db.fn('new_doc', int, 'ALP', p_register_id=ids['reg'], p_payment='CASH')
    db.fn('add_line', int, s, item, 12)
    db.fn('post_doc', int, s)
    db.commit()
    assert left(db, item) == [(iso(3), 3), (iso(30), 8)]
    # the next 7 days (by default): the one in 3 days; 60 days: both; one taken out (2 of its 3)
    r = get(api, '/api/expiry')
    mine = [x for x in r['rows'] if x['item_id'] == item]
    assert r['days'] == 7 and [(x['days_left'], x['left_'], x['doc_id']) for x in mine] == [(3, 3, docs[1])]
    assert len([x for x in get(api, '/api/expiry?days=60')['rows'] if x['item_id'] == item]) == 2
    w = post(api, '/api/expiry/withdraw', {'line_id': mine[0]['line_id'], 'qty': 2})
    assert [x['left_'] for x in w['rows'] if x['item_id'] == item] == [1]                  # the list after it
    assert w['withdrawn'] == 2 and float(db.one('select stock from mm_item where id = :i', i=item)[0]) == 9
    assert db.one("select note from mm_stock_move where item_id = :i order by id desc fetch first 1 rows only",
                  i=item)[0] == 'Απόσυρση: λήξη %s (DPA %s)' % (
                      (TODAY + datetime.timedelta(days=3)).strftime('%d/%m/%Y'),
                      db.one('select doc_no from mm_doc where id = :d', d=docs[1])[0])
    assert left(db, item) == [(iso(3), 1), (iso(30), 8)]
    assert post(api, '/api/expiry/withdraw', {'line_id': mine[0]['line_id'], 'qty': 5}, status=400)['error'] == 'bad_number'
    # received again, no date: the newest stock is that one first
    d = post(api, '/api/docs', {'doc_type': 'DPA', 'supplier_id': ids['supplier']})['id']
    line = post(api, '/api/docs/%d/lines' % d, {'code': code, 'qty': 4})['lines'][0]['id']
    assert post(api, '/api/docs/%d/lines/%d' % (d, line), {'expires': iso(10)})['lines'][0]['expires'][:10] == iso(10)
    assert post(api, '/api/docs/%d/lines/%d' % (d, line), {'expires': ''})['lines'][0]['expires'] is None
    assert post(api, '/api/docs/%d/lines/%d' % (d, line), {'expires': '2026-13-01'}, status=400)['error'] == 'bad_date'
    post(api, '/api/docs/%d/post' % d)
    assert left(db, item) == [(iso(3), 1), (iso(30), 8)]
    # the summary of the day: expired none left, one in the next days
    e = get(api, '/api/day')['expiry']
    assert e['days'] == 7 and e['soon'] >= 1
    # refused: a date on a sale, on a posted one; the date of the shop: EXPIRY_DAYS
    t = post(api, '/api/docs', {'doc_type': 'DAP', 'customer_id': ids['customer']})['id']
    assert post(api, '/api/docs/%d/lines' % t, {'code': code, 'qty': 1, 'expires': iso(5)}, status=400)['error'] == 'MM-192'
    db.fails(102, 'set_expiry', db.one('select id from mm_doc_line where doc_id = :d', d=d)[0], TODAY)
    db.cur.execute("insert into mm_setting (name, value) values ('EXPIRY_DAYS', '40')")
    db.commit()
    try:
        assert get(api, '/api/expiry')['days'] == 40
    finally:
        db.cur.execute("delete from mm_setting where name = 'EXPIRY_DAYS'")
        db.commit()
    assert get(api, '/api/expiry', 403, token='CASHIER')['error'] == 'forbidden'
    test_core.close_open_z(db, ids['reg'])


def test_expiry_by_warehouse(api, milk, users):
    """the expiry goes with the goods: received with a date in the main store, sent to a branch (DEN): its
    layer there with the same date; the list of one warehouse; one taken out of the branch only"""
    db, ids, item, code = milk
    w = db.cur.var(int)
    db.cur.execute("insert into mm_warehouse (code, name) values (:c, 'Test λήξεις') returning id into :v",
                   c='TSTE' + ids['tag'][:4], v=w)
    w, wcode = w.getvalue()[0], 'TSTE' + ids['tag'][:4]
    main = db.fn('main_warehouse', int)
    d = post(api, '/api/docs', {'doc_type': 'DPA', 'supplier_id': ids['supplier']})['id']
    post(api, '/api/docs/%d/lines' % d, {'code': code, 'qty': 10, 'expires': iso(5)})
    post(api, '/api/docs/%d/post' % d)
    t = db.fn('new_doc', int, 'DEN', p_warehouse_id=main, p_to_warehouse_id=w)
    db.fn('add_line', int, t, item, 4)
    db.fn('post_doc', int, t)
    db.commit()
    db.cur.execute('select warehouse, to_char(expires, \'YYYY-MM-DD\'), left_, doc_type, supplier from mm_expiry '
                   'where item_id = :i order by warehouse', i=item)
    rows = sorted(db.cur.fetchall())
    assert rows == sorted([('K', iso(5), 6, 'DPA', 'Test %s' % ids['tag']), (wcode, iso(5), 4, 'DEN', 'Test %s' % ids['tag'])])
    # the list of the branch; one taken out there: its stock there, not the main one's
    r = get(api, '/api/expiry?warehouse=%s' % wcode.lower())
    mine = [x for x in r['rows'] if x['item_id'] == item]
    assert r['warehouse'] == wcode.lower() and [(x['warehouse'], x['left_']) for x in mine] == [(wcode, 4)]
    post(api, '/api/expiry/withdraw', {'fifo_id': mine[0]['fifo_id'], 'qty': 3})
    db.cur.execute('select warehouse_id, stock from mm_warehouse_stock where item_id = :i order by warehouse_id', i=item)
    assert dict((a, float(b)) for a, b in db.cur) == {main: 6, w: 1}
    # FIFO built again: the same expiries
    db.proc('fifo_rebuild', item)
    db.commit()
    db.cur.execute('select warehouse, to_char(expires, \'YYYY-MM-DD\'), left_ from mm_expiry where item_id = :i', i=item)
    assert sorted(db.cur.fetchall()) == sorted([('K', iso(5), 6), (wcode, iso(5), 1)])
    assert db.one("select count(*) from mm_check where what in ('FIFO', 'FIFO_WH')")[0] == 0


def test_expired_sale(api, milk, users):
    """a sale of an item with expired goods left (FIFO would take them first): shown by its line (WARN, the
    default); refused with EXPIRED_SALE BLOCK, its line and its posting (MM-196), until they are taken out"""
    db, ids, item, code = milk
    d = post(api, '/api/docs', {'doc_type': 'DPA', 'supplier_id': ids['supplier']})['id']
    post(api, '/api/docs/%d/lines' % d, {'code': code, 'qty': 3, 'expires': iso(-2)})
    post(api, '/api/docs/%d/lines' % d, {'code': code, 'qty': 5, 'expires': iso(40)})
    post(api, '/api/docs/%d/post' % d)
    main = db.fn('main_warehouse', int)
    assert db.fn('expired_qty', float, item) == 3 and db.fn('expired_qty', float, item, main) == 3
    # WARN: the line goes in, with what is expired; not on a purchase
    s = post(api, '/api/docs', {'doc_type': 'DAP', 'customer_id': ids['customer']})['id']
    r = post(api, '/api/docs/%d/lines' % s, {'code': code, 'qty': 1})
    assert r['lines'][0]['expired'] == 3
    p = post(api, '/api/docs', {'doc_type': 'DPA', 'supplier_id': ids['supplier']})['id']
    assert post(api, '/api/docs/%d/lines' % p, {'code': code, 'qty': 1})['lines'][0]['expired'] is None
    post(api, '/api/docs/%d/delete' % p)
    # the till: by its line too
    test_core.close_open_z(db, ids['reg'])
    post(api, '/api/pos/tst/open', {'cash': 0}, token='CASHIER')
    r = post(api, '/api/pos/tst/scan', {'code': code}, token='CASHIER')
    assert [x['expired'] for x in r['receipt']['lines']] == [3]
    # BLOCK: no line, no posting
    db.cur.execute("insert into mm_setting (name, value) values ('EXPIRED_SALE', 'block')")
    db.commit()
    try:
        e = post(api, '/api/docs/%d/lines' % s, {'code': code, 'qty': 1}, status=400)
        assert e['error'] == 'MM-196' and 'ληγμένα' in e['message'], e
        assert post(api, '/api/docs/%d/post' % s, status=400)['error'] == 'MM-196'
        assert post(api, '/api/pos/tst/scan', {'code': code}, token='CASHIER', status=400)['error'] == 'MM-196'
        # a purchase, a transfer: as before
        p = db.fn('new_doc', int, 'DPA', p_supplier_id=ids['supplier'])
        db.fn('add_line', int, p, item, 1)
        db.conn.rollback()
        # taken out: sold
        f = [x for x in get(api, '/api/expiry')['rows'] if x['item_id'] == item and x['days_left'] < 0][0]
        post(api, '/api/expiry/withdraw', {'fifo_id': f['fifo_id'], 'qty': 3})
        assert db.fn('expired_qty', float, item) == 0
        r = post(api, '/api/docs/%d/post' % s)
        assert r['status'] == 'P' and r['lines'][0]['expired'] is None
    finally:
        db.cur.execute("delete from mm_setting where name = 'EXPIRED_SALE'")
        db.commit()
    test_core.close_open_z(db, ids['reg'])


def test_lots(api, milk, users):
    """the lots (παρτίδες): of each line of goods received, into its layer of FIFO, with the goods when they
    are transferred; a lot: where it is, where it went (MM_LOT, MM_LOT_OUT, /api/lots); taken out (a
    recall); what is refused"""
    db, ids, item, code = milk
    tag = ids['tag'][:6].upper()
    la, lb = 'TSTA' + tag, 'TSTB' + tag
    d = post(api, '/api/docs', {'doc_type': 'DPA', 'supplier_id': ids['supplier']})['id']
    r = post(api, '/api/docs/%d/lines' % d, {'code': code, 'qty': 5, 'expires': iso(90), 'lot': ' ' + la.lower() + ' '})
    assert r['lines'][0]['lot'] == la
    line = post(api, '/api/docs/%d/lines' % d, {'code': code, 'qty': 4})['lines'][1]['id']
    assert post(api, '/api/docs/%d/lines/%d' % (d, line), {'lot': lb})['lines'][1]['lot'] == lb   # (no expiry: a lot only)
    post(api, '/api/docs/%d/post' % d)
    # 6 sold (a delivery note to a customer): 5 of the lot A, 1 of B
    s = post(api, '/api/docs', {'doc_type': 'DAP', 'customer_id': ids['customer']})['id']
    post(api, '/api/docs/%d/lines' % s, {'code': code, 'qty': 6})
    assert post(api, '/api/docs/%d/lines/%d' % (s, db.one('select id from mm_doc_line where doc_id = :d', d=s)[0]),
                {'lot': 'X'}, status=400)['error'] == 'MM-192'                           # (not on a sale)
    s_no = post(api, '/api/docs/%d/post' % s)['doc_no']
    # 2 of B to a branch: the lot goes with them
    w = db.cur.var(int)
    db.cur.execute("insert into mm_warehouse (code, name) values (:c, 'Test παρτίδες') returning id into :v",
                   c='TSTL' + ids['tag'][:4], v=w)
    w, wcode = w.getvalue()[0], 'TSTL' + ids['tag'][:4]
    t = db.fn('new_doc', int, 'DEN', p_warehouse_id=db.fn('main_warehouse', int), p_to_warehouse_id=w)
    db.fn('add_line', int, t, item, 2)
    db.fn('post_doc', int, t)
    db.commit()
    r = get(api, '/api/lots?lot=' + lb.lower())
    assert r['lot'] == lb
    assert sorted((x['warehouse'], x['qty'], x['left_'], x['doc_type']) for x in r['rows']) == sorted(
        [('K', 4, 1, 'DPA'), (wcode, 2, 2, 'DEN')])
    assert sorted((x['doc_type'], x['qty'], x['customer']) for x in r['out']) == sorted(
        [('DAP', 1, db.one('select name from mm_customer where id = :c', c=ids['customer'])[0]), ('DEN', 2, None)])
    r = get(api, '/api/lots?lot=' + la)
    assert [(x['left_'], x['expires'][:10]) for x in r['rows']] == [(0, iso(90))]
    assert [(x['doc_type'], x['doc_no'], x['qty']) for x in r['out']] == [('DAP', s_no, 5)]
    # the lots that begin so; the lot in the list of the expiries
    assert {x['lot'] for x in get(api, '/api/lots?q=tst')['lots']} >= {lb}
    assert [x['lot'] for x in get(api, '/api/expiry?days=120')['rows'] if x['item_id'] == item] == []   # (A: nothing left)
    # a recall: what is left of B in the branch out of its stock
    f = [x for x in get(api, '/api/lots?lot=' + lb)['rows'] if x['warehouse'] == wcode][0]
    assert post(api, '/api/expiry/withdraw', {'fifo_id': f['fifo_id'], 'qty': 2})['withdrawn'] == 2
    assert db.one("select note from mm_stock_move where item_id = :i order by id desc fetch first 1 rows only",
                  i=item)[0] == 'Ανάκληση: παρτίδα %s (DEN %s)' % (lb, db.one('select doc_no from mm_doc where id = :d', d=t)[0])
    assert [x['left_'] for x in get(api, '/api/lots?lot=' + lb)['rows'] if x['warehouse'] == wcode] == [0]
    # FIFO built again: the same lots
    db.proc('fifo_rebuild', item)
    db.commit()
    db.cur.execute('select lot, warehouse_id, sum(left_) from mm_fifo where item_id = :i and lot is not null '
                   'group by lot, warehouse_id order by lot, warehouse_id', i=item)
    assert [(a, b, float(c)) for a, b, c in db.cur] == [(la, db.fn('main_warehouse', int), 0), (lb, db.fn('main_warehouse', int), 1), (lb, w, 0)]
    # refused: too long; the cashier
    p = post(api, '/api/docs', {'doc_type': 'DPA', 'supplier_id': ids['supplier']})['id']
    assert post(api, '/api/docs/%d/lines' % p, {'code': code, 'qty': 1, 'lot': 'L' * 41}, status=400)['error'] == 'MM-192'
    post(api, '/api/docs/%d/delete' % p)
    assert get(api, '/api/lots?lot=' + lb, 403, token='CASHIER')['error'] == 'forbidden'


def test_withdraw_the_layer(api, milk, users):
    """taken out of one layer (an expired one, a lot recalled), not the oldest: that layer goes down, the
    others stay, and so they are when FIFO is built again"""
    db, ids, item, code = milk
    tag = ids['tag'][:6].upper()
    d = post(api, '/api/docs', {'doc_type': 'DPA', 'supplier_id': ids['supplier']})['id']
    post(api, '/api/docs/%d/lines' % d, {'code': code, 'qty': 5, 'expires': iso(60), 'lot': 'TSTO' + tag})
    post(api, '/api/docs/%d/lines' % d, {'code': code, 'qty': 4, 'expires': iso(-1), 'lot': 'TSTN' + tag})
    post(api, '/api/docs/%d/post' % d)
    newer = [x for x in get(api, '/api/lots?lot=TSTN' + tag)['rows']][0]
    post(api, '/api/expiry/withdraw', {'fifo_id': newer['fifo_id'], 'qty': 3})
    want = [('TSTN' + tag, 1), ('TSTO' + tag, 5)]
    lots = lambda: [(x['lot'], x['left_']) for x in sorted(  # noqa: E731
        get(api, '/api/lots?q=TST')['lots'], key=lambda x: x['lot']) if x['lot'] in ('TSTN' + tag, 'TSTO' + tag)]
    assert lots() == want
    assert db.fn('expired_qty', float, item) == 1
    db.proc('fifo_rebuild', item)
    db.commit()
    assert lots() == want
    newer = get(api, '/api/lots?lot=TSTN' + tag)['rows'][0]                          # (built again: new layers)
    assert post(api, '/api/expiry/withdraw', {'fifo_id': newer['fifo_id'], 'qty': 2}, status=400)['error'] == 'bad_number'
    db.fails(197, 'withdraw_layer', newer['fifo_id'], 2, 'x')
