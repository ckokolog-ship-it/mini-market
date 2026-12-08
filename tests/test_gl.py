"""test_gl.py -- the documents into the general ledger of the bank (db/MM_GL.sql, mm-api Gl.java): the rules
(MM_GL_MAP), the entry of each kind (an invoice on credit, a purchase paid by cash, the receipts of a Z, a receipt
of money), balanced with the VAT the ledger adds; sent through the REST to a little ledger (fake_ledger.py): once,
again with the one it has, the reversal of what was cancelled after; who may.

    MM_DSN=mm/<password>@localhost:1521/FREEPDB1 python3 -m pytest tests/test_gl.py
"""
import decimal
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
oracledb = pytest.importorskip('oracledb')
import fake_ledger  # noqa: E402
import test_api  # noqa: E402
from test_api import api, get, post, users  # noqa: E402,F401  (its fixtures: the jar, a manager and a cashier)
from test_core import DSN, env  # noqa: E402,F401

pytestmark = pytest.mark.skipif(not DSN, reason='MM_DSN not set')
D = decimal.Decimal


def lines(db, kind, ref):
    db.cur.execute('select line_no, account, debit, credit, vat_code, vat_amount from mm_gl_line '
                   'where kind = :k and ref_id = :r and (debit <> 0 or credit <> 0) order by line_no', k=kind, r=ref)
    return db.cur.fetchall()


def sides(rows):
    """debit and credit with the VAT the ledger adds on the side of its line"""
    d = sum(D(str(r[2])) + (D(str(r[5] or 0)) if r[2] else 0) for r in rows)
    c = sum(D(str(r[3])) + (D(str(r[5] or 0)) if r[3] else 0) for r in rows)
    return d, c


def doc(db, kind, ids, payment='CREDIT', partner=None, register=None, qty=(2, 1)):
    cust = ids['customer'] if partner == 'C' else None
    supp = ids['supplier'] if partner == 'S' else None
    d = db.cur.callfunc('mm_core.new_doc', int, [kind, cust, supp, register, payment])
    db.cur.callfunc('mm_core.add_line', int, [d, ids['a'], qty[0]])
    db.cur.callfunc('mm_core.add_line', int, [d, ids['b'], qty[1]])
    db.cur.callfunc('mm_core.post_doc', int, [d])
    return d


def test_the_rules(env):
    db, ids = env
    f = 'mm_gl.rule'
    assert db.cur.callfunc(f, str, ['NET', 'S']) == '70.00.00'
    assert db.cur.callfunc(f, str, ['NET', 'TPY', 'S']) == '70.00.00'           # (no rule of the kind: of its side)
    assert db.cur.callfunc(f, str, ['VAT', 'SA']) == 'S24' and db.cur.callfunc(f, str, ['VAT', 'PB']) == 'P13'
    assert db.cur.callfunc(f, str, ['PAY', 'NOPE']) is None
    try:
        db.cur.callproc('mm_gl.set_rule', ['NET', 'TPY', '70.00.01', 'Τιμολόγια'])
        assert db.cur.callfunc(f, str, ['NET', 'TPY', 'S']) == '70.00.01'
        db.cur.callproc('mm_gl.set_rule', ['NET', 'TPY', None])
        assert db.cur.callfunc(f, str, ['NET', 'TPY', 'S']) == '70.00.00'
        for args, code in ((['OTHER', 'X', '70'], 'MM-571'), (['NET', 'S', 'SEVENTY'], 'MM-572'),
                           (['JOURNAL', 'S', 'sales-book'], 'MM-572')):
            with pytest.raises(oracledb.DatabaseError) as e:
                db.cur.callproc('mm_gl.set_rule', args)
            assert code in str(e.value)
    finally:
        db.conn.rollback()


def test_the_entries(env):
    """each kind balanced; its accounts from the rules"""
    db, ids = env
    try:
        tpy = doc(db, 'TDA', ids, 'CREDIT', 'C')
        r = lines(db, 'D', tpy)
        assert sides(r)[0] == sides(r)[1] > 0
        assert r[0][1] == '30.00.00' and r[0][2] > 0                              # the customer on the debit
        assert {(x[1], x[4]) for x in r[1:]} == {('70.00.00', 'S24'), ('70.00.00', 'S13')}
        assert all(x[3] > 0 for x in r[1:])
        # a purchase paid by cash: the supplier credited, then debited against the cash
        tag = doc(db, 'TAD', ids, 'CASH', 'S')
        r = lines(db, 'D', tag)
        assert sides(r)[0] == sides(r)[1]
        acc = [(x[1], x[2] > 0) for x in r]
        assert acc[0] == ('50.00.00', False) and ('20.01', True) in acc
        assert ('38.00.00', False) in acc and ('50.00.00', True) in acc
        assert {x[4] for x in r if x[4]} == {'P24', 'P13'}
        # the receipts of a Z: cash and card against the sales
        if db.cur.callfunc('mm_core.open_z_of', int, [ids['reg']]) is None:
            db.cur.callfunc('mm_core.open_z', int, [ids['reg'], 0])
        doc(db, 'ALP', ids, 'CASH', register=ids['reg'])
        doc(db, 'ALP', ids, 'CARD', register=ids['reg'], qty=(1, 3))
        z = db.cur.callfunc('mm_core.close_z', int, [ids['reg']])
        r = lines(db, 'Z', z)
        assert sides(r)[0] == sides(r)[1]
        db.cur.execute("select payment, sum(total) from mm_doc where z_id = :z and doc_type = 'ALP' and status = 'P' "
                       "group by payment order by payment", z=z)
        paid = dict(db.cur.fetchall())
        assert [(x[1], float(x[2])) for x in r if x[2]] == [('38.00.00', float(paid['CASH'])),
                                                            ('38.03.00', float(paid['CARD']))]
        # a receipt of money by bank: the bank against the customer
        pay = db.cur.callfunc('mm_core.receive', int, [ids['customer'], 15.5, 'BANK'])
        assert [(x[1], float(x[2]), float(x[3])) for x in lines(db, 'P', pay)] == \
            [('38.03.00', 15.5, 0.0), ('30.00.00', 0.0, 15.5)]
        db.cur.execute("select kind, action from mm_gl_todo where (kind = 'D' and ref_id in (:a, :b)) "
                       "or (kind = 'Z' and ref_id = :z) or (kind = 'P' and ref_id = :p) order by kind",
                       a=tpy, b=tag, z=z, p=pay)
        assert db.cur.fetchall() == [('D', 'SEND'), ('D', 'SEND'), ('P', 'SEND'), ('Z', 'SEND')]
    finally:
        db.conn.rollback()


def test_sent_once_and_reversed(api, users, env):
    db, ids = env
    led = test_api.LEDGER
    tpy = doc(db, 'TDA', ids, 'CREDIT', 'C')
    pay = db.cur.callfunc('mm_core.pay', int, [ids['supplier'], 20, 'BANK'])
    db.commit()
    r = get(api, '/api/gl')
    assert r['configured'] and r['company'] == fake_ledger.COMPANY
    mine = {(x['kind'], x['ref_id']): x for x in r['todo']}
    assert mine[('D', tpy)]['action'] == 'SEND' and mine[('D', tpy)]['source'].startswith('MM:TDA:')
    e = get(api, '/api/gl/D/%d' % tpy)
    assert e['balanced'] and not e['missing'] and e['journal'] == 'SAL' and e['action'] == 'SEND'
    # sent: an entry of the ledger, posted, with the source of the document
    s = post(api, '/api/gl/send', {'items': [{'kind': 'D', 'ref_id': tpy}, {'kind': 'P', 'ref_id': pay}]})
    assert s['sent'] == 2 and s['failed'] == 0, s
    got = led.entries[s['items'][0]['entry_id']]
    assert got['source'] == e['source'] and got['status'] == 'P' and got['company_id'] == fake_ledger.COMPANY
    assert {x.get('vat_code') for x in got['lines']} == {None, 'S24', 'S13'}
    assert get(api, '/api/gl/D/%d' % tpy)['action'] is None
    # again: nothing to do
    s2 = post(api, '/api/gl/send', {'items': [{'kind': 'D', 'ref_id': tpy}]})
    assert s2['sent'] == 0 and 'Τίποτα' in s2['items'][0]['error']
    # what went lost here (a send cut half way): the ledger gives the one it has, no second entry
    n = len(led.entries)
    db.cur.execute("delete from mm_gl_sent where kind = 'D' and ref_id = :d", d=tpy)
    db.commit()
    s3 = post(api, '/api/gl/send', {'items': [{'kind': 'D', 'ref_id': tpy}]})
    assert s3['items'][0]['existing'] and s3['items'][0]['entry_id'] == got['id'] and len(led.entries) == n
    # cancelled after: its entry reversed there, once
    db.cur.callproc('mm_core.cancel_payment', [pay])
    db.commit()
    assert get(api, '/api/gl/P/%d' % pay)['action'] == 'REVERSE'
    s4 = post(api, '/api/gl/send', {'items': [{'kind': 'P', 'ref_id': pay}]})
    assert s4['sent'] == 1 and s4['items'][0]['action'] == 'REVERSE', s4
    rev = led.entries[s4['items'][0]['entry_id']]
    assert rev['reverses_id'] == s['items'][1]['entry_id']
    db.cur.execute("select reversed_id from mm_gl_sent where kind = 'P' and ref_id = :p", p=pay)
    assert db.cur.fetchone()[0] == rev['id']
    assert get(api, '/api/gl/P/%d' % pay)['action'] is None


def test_what_does_not_go(api, users, env):
    db, ids = env
    led = test_api.LEDGER
    tpy = doc(db, 'TDA', ids, 'CREDIT', 'C')
    db.commit()
    # a rule missing: the line without an account, nothing sent
    db.cur.execute("delete from mm_gl_map where rule = 'PARTNER' and code = 'S'")
    db.commit()
    try:
        e = get(api, '/api/gl/D/%d' % tpy)
        assert e['missing'] and e['lines'][0]['account'] is None
        s = post(api, '/api/gl/send', {'items': [{'kind': 'D', 'ref_id': tpy}]})
        assert s['failed'] == 1 and 'λείπει κανόνας' in s['items'][0]['error']
    finally:
        db.cur.execute("insert into mm_gl_map (rule, code, value, descr) values ('PARTNER', 'S', '30.00.00', 'Πελάτες')")
        db.commit()
    # the ledger down: an error of the item, nothing written here
    led.mode = 'down'
    try:
        s = post(api, '/api/gl/send', {'items': [{'kind': 'D', 'ref_id': tpy}]})
        assert s['failed'] == 1 and 'GL-499' in s['items'][0]['error']
    finally:
        led.mode = 'ok'
    assert get(api, '/api/gl/D/%d' % tpy)['action'] == 'SEND'
    # the rules through the REST; who may
    r = post(api, '/api/gl/map', {'rule': 'NET', 'code': 'PPY', 'value': '70.05.00', 'descr': 'Επιστροφές'})
    try:
        assert ['NET', 'PPY', '70.05.00', 'Επιστροφές'] in [[x['rule'], x['code'], x['value'], x['descr']] for x in r]
        post(api, '/api/gl/map', {'rule': 'NET', 'code': 'S', 'value': 'seventy'}, status=400)
    finally:
        post(api, '/api/gl/map', {'rule': 'NET', 'code': 'PPY', 'value': ''})
    get(api, '/api/gl', token='CASHIER', status=403)
    post(api, '/api/gl/send', {}, token='CASHIER', status=403)
    get(api, '/api/gl/X/1', status=400)
    get(api, '/api/gl/D/0', status=404)
