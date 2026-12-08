"""test_parts.py -- the parts of cars and their codes (db/MM_PARTS.sql, Parts.java, the page #/parts) in a live
database and a mm-api of the tests.

    MM_DSN=mm/<password>@localhost:1521/FREEPDB1 python3 -m pytest tests/test_parts.py

The items of test_core (a: the OE part on the shelf, b: one that fits); the groups 'Test ...' and the brands
TST... (removed by the cleanup of test_core).
"""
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


def pa(db, name, *args, rtype=int):
    return db.cur.callfunc('mm_parts.' + name, rtype, list(args))


def pp(db, name, *args):
    db.cur.callproc('mm_parts.' + name, list(args))


def fails(db, code, name, *args, rtype=int):
    db.cur.execute('savepoint before_fail')
    with pytest.raises(oracledb.DatabaseError) as e:
        if rtype is None:
            pp(db, name, *args)
        else:
            pa(db, name, *args, rtype=rtype)
    db.cur.execute('rollback to savepoint before_fail')
    assert f'MM-{code}' in str(e.value), str(e.value)


def find(db, code):
    db.cur.execute('select column_value from table(mm_parts.find(:c))', c=code)
    return [r[0] for r in db.cur.fetchall()]


@pytest.fixture(scope='module')
def parts(env):
    """the group 'Test pads': TSTOE 1K0-698-151 (the item a), TSTAM GDB 1550 (the item b), TSTX 0 986 (known only);
    the group 'Test pads old': TSTOE 1K0 698 151 A, replaced by the code of the first"""
    db, ids = env
    g = pa(db, 'new_group', 'Test pads', 'εμπρός (test)')
    oe = pa(db, 'add_code', g, 'tstoe', '1k0-698-151', 'OE', ids['a'])
    am = pa(db, 'add_code', g, 'TSTAM', 'GDB 1550', 'AM', ids['b'])
    x = pa(db, 'add_code', g, 'TSTX', '0 986.494', 'AM')
    old = pa(db, 'new_group', 'Test pads old')
    o = pa(db, 'add_code', old, 'TSTOE', '1K0 698 151 A', 'OE')
    pp(db, 'replace_code', o, oe)
    db.commit()
    return db, ids, dict(g=g, oe=oe, am=am, x=x, old=old, o=o)


def test_codes_and_find(parts):
    db, ids, k = parts
    assert db.one('select brand, code, norm from mm_part_code where id = :i', i=k['oe']) == ('TSTOE', '1K0-698-151', '1K0698151')
    # any way it is written; an item of the group by its code or barcode
    assert find(db, '1K0698151') == [k['g']] and find(db, ' 1k0 698 151 ') == [k['g']] and find(db, '1K0.698.151') == [k['g']]
    assert find(db, 'gdb1550') == [k['g']]
    item_b = db.one('select code from mm_item where id = :i', i=ids['b'])[0]
    assert find(db, item_b) == [k['g']]
    # a code replaced: its group, then the one of the code that replaced it
    assert find(db, '1K0698151A') == [k['old'], k['g']]
    assert find(db, 'NOSUCH999') == [] and find(db, '--') == []
    # the same brand and code again: in the same group, changed; in another: MM-563
    assert pa(db, 'add_code', k['g'], 'TSTX', '0986494', 'AM', None, 'σημείωση') == k['x']
    fails(db, 563, 'add_code', k['old'], 'tstx', '0-986-494', 'AM')
    assert pa(db, 'add_code', k['old'], 'TSTY', '0986494', 'AM') > 0          # (another brand: another code)
    fails(db, 562, 'add_code', k['g'], ' ', 'X1', 'AM')
    fails(db, 562, 'add_code', k['g'], 'TSTZ', '-.-', 'AM')
    fails(db, 562, 'add_code', k['g'], 'TSTZ', 'Z1', 'XX')
    fails(db, 561, 'new_group', ' ')
    fails(db, 564, 'add_code', k['old'], 'TSTZ', 'Z1', 'AM', ids['a'])        # (the item is TSTOE 1K0-698-151)
    fails(db, 564, 'set_item', k['x'], ids['b'], rtype=None)
    fails(db, 566, 'add_code', -1, 'TSTZ', 'Z1', 'AM')
    fails(db, 565, 'replace_code', k['oe'], k['oe'], rtype=None)
    fails(db, 565, 'replace_code', k['oe'], k['o'], rtype=None)               # (a circle: it replaced that one)
    db.conn.rollback()


def test_find_item(parts):
    """the till, the documents: an item by a code of its part, of one brand only"""
    db, ids, k = parts
    fi = lambda c: db.cur.callfunc('mm_core.find_item', int, [c])  # noqa: E731
    assert fi('1k0 698 151') == ids['a'] and fi('GDB-1550') == ids['b']
    assert fi('0986494') is None                                              # (no item)
    # the same code of two brands, both items: which one? none
    t = pa(db, 'new_group', 'Test twin')
    pa(db, 'add_code', t, 'TSTQ', 'GDB1550', 'AM')
    assert fi('GDB1550') == ids['b']                                          # (the other is not an item)
    db.conn.rollback()


def test_merge_and_remove(parts):
    db, ids, k = parts
    t = pa(db, 'new_group', 'Test other')
    c = pa(db, 'add_code', t, 'TSTW', 'W 77', 'AM')
    pp(db, 'merge_groups', k['g'], t)
    assert find(db, 'W77') == [k['g']] and db.one('select count(*) from mm_part_group where id = :i', i=t)[0] == 0
    pp(db, 'remove_code', c)
    assert find(db, 'W77') == []
    db.commit()


def test_api_parts(parts, api, users):
    db, ids, k = parts
    r = get(api, '/api/parts?q=1K0-698-151', token='CASHIER')
    assert r['found'] == 'exact' and [g['id'] for g in r['groups']] == [k['g']]
    g = r['groups'][0]
    assert g['name'] == 'Test pads' and g['in_stock'] == 0
    codes = {c['brand']: c for c in g['codes']}
    assert [c['brand'] for c in g['codes']][0] == 'TSTOE'                     # (OE first)
    assert codes['TSTOE']['matched'] == 'Y' and codes['TSTAM']['matched'] == 'N'
    assert codes['TSTOE']['item_name'] == 'Test a' and codes['TSTOE']['price'] == 12.4 and codes['TSTX']['item_code'] is None
    # the old code: its group, with "replaced by", then the group of the new one
    r = get(api, '/api/parts?q=1K0698151A')
    assert [g['id'] for g in r['groups']] == [k['old'], k['g']]
    assert r['groups'][0]['codes'][0]['replaced_by_code'] == 'TSTOE 1K0-698-151'
    # like: the codes that begin so, the names
    r = get(api, '/api/parts?q=1K0698')
    assert r['found'] == 'like' and {g['id'] for g in r['groups']} == {k['g'], k['old']}
    assert {g['id'] for g in get(api, '/api/parts?q=test%20pads')['groups']} >= {k['g'], k['old']}
    assert get(api, '/api/parts/%d' % k['g'])['id'] == k['g']
    get(api, '/api/parts/999999999', status=404)
    # the cashier reads only
    post(api, '/api/parts', {'name': 'Test x'}, token='CASHIER', status=403)
    # the manager: a group, a code with an item, its item off, replaced, removed, the group removed
    g = post(api, '/api/parts', {'name': 'Test api', 'note': 'n'})
    gid = g['id']
    g = post(api, f'/api/parts/{gid}/codes', {'brand': 'TSTV', 'code': 'v-1', 'kind': 'OE'})
    item_a = db.one('select code from mm_item where id = :i', i=ids['a'])[0]
    assert post(api, f'/api/parts/{gid}/codes', {'brand': 'TSTV2', 'code': 'v2', 'item': item_a}, status=400)['error'] == 'MM-564'
    assert post(api, f'/api/parts/{gid}/codes', {'brand': 'TSTV2', 'code': 'v2', 'item': 'NOSUCH'}, status=400)['error'] == 'bad_item'
    g = post(api, f'/api/parts/{gid}/codes', {'brand': 'TSTV2', 'code': 'v2'})
    v1, v2 = [c['id'] for c in g['codes']]
    g = post(api, f'/api/parts/codes/{v1}/replace', {'by': v2})
    assert g['codes'][0]['replaced_by_code'] == 'TSTV2 V2'
    assert post(api, f'/api/parts/codes/{v1}/replace', {'by': 'x'}, status=400)['error'] == 'bad_by'
    g = post(api, f'/api/parts/codes/{v1}/replace', {'by': None})
    assert g['codes'][0]['replaced_by'] is None
    g = post(api, f'/api/parts/{gid}', {'name': 'Test api 2'})
    assert g['name'] == 'Test api 2'
    g = post(api, f'/api/parts/codes/{v2}/delete', {})
    assert len(g['codes']) == 1
    assert post(api, f'/api/parts/{gid}/delete', {}) == {'ok': True}
    assert post(api, '/api/parts', {'name': ''}, status=400)['error'] == 'MM-561'


def test_web_parts(parts, api, users):
    """the page in a browser (parts_check.js): found by a code, a code added, its item set"""
    if not shutil.which('node') or subprocess.run(['node', '-e', "require('playwright')"], capture_output=True).returncode:
        pytest.skip('no Playwright for node')
    db, ids, k = parts
    item_b = db.one('select code from mm_item where id = :i', i=ids['b'])[0]
    e = dict(os.environ, BASE=api, MGR=users['MANAGER'], CASHIER=users['CASHIER'], PW=test_api.PW, ITEM=item_b,
             SHOTS=os.environ.get('MM_WEB_SHOTS', ''))
    r = subprocess.run(['node', os.path.join(os.path.dirname(__file__), 'parts_check.js')], env=e,
                       capture_output=True, text=True, timeout=120)
    print(r.stdout, r.stderr)
    assert r.returncode == 0 and '== parts OK' in r.stdout, r.stdout + r.stderr
    assert db.one("select count(*) from mm_part_group where name = 'Test web pads'")[0] == 1


CSV = '''Λίστα αντιστοιχιών (test)
Ομάδα;Μάρκα;Κωδικός;Είδος κωδικού;Όνομα;Είδος καταστήματος;Σημείωση
P1;TSTOE;1K0-698-151;OE;;;
P1;TSTNEW;"N 100";;;;νέος
P2;TSTOE2;7L0 111;Γνήσιο;Test filter;;
P2;TSTAM2;F 9;AM;;{b};
P3;TSTAM;GDB1550;;;;
P3;TSTOE;1K0698151A;;;;
P4;;X;;;;

'''


def test_import_csv(parts, api, users):
    db, ids, k = parts
    b = db.one('select code from mm_item where id = :i', i=ids['b'])[0]
    csv = CSV.replace('{b}', b)
    post(api, '/api/parts/import', {'csv': csv}, token='CASHIER', status=403)
    assert post(api, '/api/parts/import', {'csv': 'a;b\n1;2\n'}, status=400)['error'] == 'bad_csv'
    # what it would do: nothing done
    r = post(api, '/api/parts/import', {'csv': csv})
    st = [(x['line'], x['brand'], x['status']) for x in r['rows']]
    assert st == [(3, 'TSTOE', 'SAME'), (4, 'TSTNEW', 'ADDED'), (5, 'TSTOE2', 'NEW_GROUP'), (6, 'TSTAM2', 'ERROR'),
                  (7, 'TSTAM', 'CONFLICT'), (8, 'TSTOE', 'CONFLICT'), (9, None, 'ERROR')], st
    assert (r['apply'], r['lines'], r['groups_new'], r['added'], r['same'], r['conflict'], r['error']) == (False, 7, 1, 2, 1, 2, 2)
    assert 'TSTAM GDB 1550' in r['rows'][3]['message'] and 'Test pads' in r['rows'][4]['message']
    assert r['rows'][1]['group'] == 'Test pads' and r['rows'][2]['group'] == 'Test filter'
    assert db.one("select count(*) from mm_part_group where name = 'Test filter'")[0] == 0
    assert db.one("select count(*) from mm_part_code where brand = 'TSTNEW'")[0] == 0
    # done
    r = post(api, '/api/parts/import', {'csv': csv, 'apply': True})
    assert (r['apply'], r['groups_new'], r['added']) == (True, 1, 2)
    assert find_ids(db, 'N100') == [k['g']] and db.one("select note from mm_part_code where brand = 'TSTNEW'")[0] == 'νέος'
    f = db.one("select id from mm_part_group where name = 'Test filter'")[0]
    assert db.one("select kind from mm_part_code where brand = 'TSTOE2'")[0] == 'OE' and find_ids(db, '7L0111') == [f]
    # the item of a known code: kept when not given
    assert db.one("select item_id from mm_part_code where id = :i", i=k['oe'])[0] == ids['a']
    # again: all the same
    r = post(api, '/api/parts/import', {'csv': csv, 'apply': True})
    assert (r['groups_new'], r['added'], r['changed'], r['same']) == (0, 0, 0, 3)
    # pairs, with commas and English titles; the same OE written twice: one
    pairs = 'OE brand,OE code,Brand,Part number,Name\nTSTPOE,9Z9-001,TSTPA,"PA,1",Test pair\nTSTPOE,9Z9 001,TSTPB,PB-2,\n'
    r = post(api, '/api/parts/import', {'csv': pairs, 'apply': True})
    assert [(x['brand'], x['status']) for x in r['rows']] == [('TSTPOE', 'NEW_GROUP'), ('TSTPA', 'ADDED'), ('TSTPB', 'ADDED')]
    g = get(api, '/api/parts?q=PA1')['groups']
    assert len(g) == 1 and g[0]['name'] == 'Test pair' and {c['code'] for c in g[0]['codes']} == {'9Z9-001', 'PA,1', 'PB-2'}


def find_ids(db, code):
    db.cur.execute('select column_value from table(mm_parts.find(:c))', c=code)
    return [r[0] for r in db.cur.fetchall()]


def test_cars(parts, api, users):
    """the cars (mm_car) and the parts that fit them (mm_part_fit): in the database and by the api"""
    db, ids, k = parts
    c1 = pa(db, 'save_car', None, ' tstcar ', 'Golf V', '1.9 TDI', 2004, 2008, 'd', 77, 'bkc')
    assert db.one('select make, fuel, engine_code from mm_car where id = :i', i=c1) == ('TSTCAR', 'D', 'BKC')
    fails(db, 568, 'save_car', None, 'TSTCAR', 'Golf V', '1.9 TDI', 2004)
    fails(db, 567, 'save_car', None, 'TSTCAR', 'Golf V', 'x', 2009, 2008)
    fails(db, 567, 'save_car', None, 'TSTCAR', 'Golf V', 'x', 2009, None, 'Q')
    fails(db, 566, 'save_car', -1, 'TSTCAR', 'Golf V', 'x', 2009)
    fails(db, 566, 'fit', k['g'], -1, rtype=None)
    pp(db, 'fit', k['g'], c1, 'εμπρός')
    pp(db, 'fit', k['g'], c1, 'εμπρός 2')                                      # (again: its note)
    assert db.one('select note from mm_part_fit where car_id = :i', i=c1) == ('εμπρός 2',)
    db.commit()
    # the api: the cashier reads, the manager writes
    post(api, '/api/cars', {'make': 'TSTCAR', 'model': 'Polo', 'year_from': 2010}, token='CASHIER', status=403)
    c2 = post(api, '/api/cars', {'make': 'tstcar', 'model': 'Polo', 'engine': '1.2', 'year_from': '2010', 'fuel': 'P'})
    assert c2['make'] == 'TSTCAR' and c2['year_from'] == 2010 and c2['year_to'] is None
    c2 = post(api, '/api/cars', dict(c2, year_to=2014))
    assert c2['year_to'] == 2014
    assert post(api, '/api/cars', {'make': 'TSTCAR', 'model': 'X', 'year_from': 'abc'}, status=400)['error'] == 'bad_year_from'
    assert post(api, '/api/cars', {'make': 'TSTCAR', 'model': 'X'}, status=400)['error'] == 'MM-567'
    r = get(api, '/api/cars?make=tstcar', token='CASHIER')
    assert {'make': 'TSTCAR', 'cars': 2} in r['makes'] and [m['model'] for m in r['models']] == ['Golf V', 'Polo']
    assert [c['id'] for c in r['rows']] == [c1, c2['id']]
    assert [c['id'] for c in get(api, '/api/cars?make=TSTCAR&model=polo')['rows']] == [c2['id']]
    assert [c['id'] for c in get(api, '/api/cars?make=TSTCAR&year=2006')['rows']] == [c1]
    assert get(api, '/api/cars?make=TSTCAR&year=2020')['rows'] == []
    assert get(api, '/api/cars?make=TSTCAR&year=x', status=400)['error'] == 'bad_year'
    # a part fits it: by the group and by the car
    g = post(api, '/api/parts/%d/fit' % k['g'], {'car': c2['id'], 'note': 'πίσω'})
    assert [c['id'] for c in g['cars']] == [c1, c2['id']] and g['cars'][1]['note'] == 'πίσω'
    assert post(api, '/api/parts/%d/fit' % k['g'], {}, status=400)['error'] == 'bad_car'
    post(api, '/api/parts/%d/fit' % k['g'], {'car': c2['id']}, token='CASHIER', status=403)
    r = get(api, '/api/parts?car=%d' % c2['id'], token='CASHIER')
    assert r['found'] == 'car' and r['car']['model'] == 'Polo' and [x['id'] for x in r['groups']] == [k['g']]
    get(api, '/api/parts?car=999999999', status=404)
    g = post(api, '/api/parts/%d/unfit' % k['g'], {'car': c2['id']})
    assert [c['id'] for c in g['cars']] == [c1]
    # a car removed: its fits with it
    post(api, '/api/parts/%d/fit' % k['g'], {'car': c2['id']})
    assert post(api, '/api/cars/%d/delete' % c2['id'], {}) == {'ok': True}
    assert [c['id'] for c in get(api, '/api/parts/%d' % k['g'])['cars']] == [c1]
    # merged: the fits go with the codes
    t = pa(db, 'new_group', 'Test fits')
    c3 = pa(db, 'save_car', None, 'TSTCAR', 'Golf V', '2.0 FSI', 2004, 2008, 'P')
    pp(db, 'fit', t, c3)
    pp(db, 'fit', t, c1)
    pp(db, 'merge_groups', k['g'], t)
    assert db.one('select count(*) from mm_part_fit where group_id = :g', g=k['g'])[0] == 2
    db.commit()
