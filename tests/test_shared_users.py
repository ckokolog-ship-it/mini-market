"""test_shared_users.py -- the shared users of the shop and the bank (db/MM_AUTH.sql AUTH, mm-api Api.login): a user
whose password is that of the bank (the user of the same name there, a little bank: fake_ledger.py) logs in through
the bank, its session there ended at once; a wrong password, a locked one, the bank down; never through
mm_auth.login (the forms); its password not changed here; back to a password of the shop; an administrator with a
password of the shop always left.

    MM_DSN=mm/<password>@localhost:1521/FREEPDB1 python3 -m pytest tests/test_shared_users.py
"""
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
oracledb = pytest.importorskip('oracledb')
import test_api  # noqa: E402
from test_api import PW, TOKENS, api, get, post, users  # noqa: E402,F401  (its fixtures)
from test_core import DSN, env  # noqa: E402,F401

pytestmark = pytest.mark.skipif(not DSN, reason='MM_DSN not set')
BANK_PW = 'Bank-kodikos-9'


def fails(db, code, proc, *args):
    with pytest.raises(oracledb.DatabaseError) as e:
        db.cur.callproc(proc, list(args))
    assert 'MM-%d' % code in str(e.value), e.value


def test_db_a_user_of_the_bank(env):
    db, ids = env
    t = ids['tag'].lower()
    name, adm = 'tstsb' + t, 'tstsa' + t
    try:
        db.cur.callfunc('mm_auth.create_user', int, [name, 'Test bank', 'CASHIER', None, 'BANK'])
        assert db.cur.callfunc('mm_auth.auth_of', str, [name.upper()]) == 'BANK'
        assert db.cur.callfunc('mm_auth.auth_of', str, ['nobody' + t]) is None
        tok, role, exp = db.cur.var(str), db.cur.var(str), db.cur.var(oracledb.DATETIME)
        with pytest.raises(oracledb.DatabaseError) as e:              # the forms: no way to the bank
            db.cur.callproc('mm_auth.login', [name, 'anything-1', 'test', tok, role, exp])
        assert 'MM-591' in str(e.value)
        fails(db, 592, 'mm_auth.set_password', name, 'Kainourgios-1')  # (changed at the bank)
        fails(db, 591, 'mm_auth.set_auth', name, 'XX')
        fails(db, 593, 'mm_auth.set_auth', name, 'MM')                 # (a password of the shop: given)
        db.cur.callproc('mm_auth.login_bank', [name, 'test', tok, role, exp])
        assert role.getvalue() == 'CASHIER' and len(tok.getvalue()) == 64
        # an MM user is never logged in by login_bank
        db.cur.callfunc('mm_auth.create_user', int, [adm, 'Test ADMIN', 'ADMIN', PW])
        with pytest.raises(oracledb.DatabaseError) as e:
            db.cur.callproc('mm_auth.login_bank', [adm, 'test', tok, role, exp])
        assert 'MM-177' in str(e.value)
        # back to the shop: its own password, its sessions of before ended
        db.cur.callproc('mm_auth.set_auth', [name, 'MM', 'Kainourgios-1'])
        db.cur.callproc('mm_auth.login', [name, 'Kainourgios-1', 'test', tok, role, exp])
        # the last administrator with a password of the shop stays so
        db.cur.execute("update mm_user set auth = 'BANK' where role = 'ADMIN' and username <> :a", a=adm)
        fails(db, 181, 'mm_auth.set_auth', adm, 'BANK')
        db.cur.execute("update mm_user set auth = 'MM' where role = 'ADMIN' and username <> :a", a=adm)
        db.cur.callfunc('mm_auth.create_user', int, [adm + 'b', 'Test ADMIN 2', 'ADMIN', PW])   # (another one left)
        db.cur.callproc('mm_auth.set_auth', [adm, 'BANK'])
        assert db.one('select auth from mm_user where username = :u', u=adm)[0] == 'BANK'
    finally:
        db.conn.rollback()


def test_the_login_through_the_bank(api, users, env):
    db, ids = env
    t = ids['tag'].lower()
    bank = test_api.LEDGER
    admin, name = 'tstsx' + t, 'tstsy' + t
    db.cur.callfunc('mm_auth.create_user', int, [admin, 'Test ADMIN', 'ADMIN', PW])
    db.commit()
    TOKENS['ADMIN'] = post(api, '/api/auth/login', {'username': admin, 'password': PW}, token=None)['token']
    # a new user, its password that of the bank
    r = post(api, '/api/users', {'username': name, 'full_name': 'Test bank', 'role': 'CASHIER', 'auth': 'BANK'},
             token='ADMIN')
    assert [x['auth'] for x in r['rows'] if x['username'] == name] == ['BANK']
    login = lambda pw, status=200: post(api, '/api/auth/login', {'username': name, 'password': pw}, token=None,
                                        status=status)
    assert login(BANK_PW, 401)['error'] == 'MM-177'                   # no such user at the bank
    bank.people[name] = BANK_PW
    r = login(BANK_PW)
    assert r['role'] == 'CASHIER' and r['auth'] == 'BANK' and len(r['token']) == 64
    assert bank.logouts[-1] == 'p-' + name                           # its session at the bank: ended at once
    assert get(api, '/api/auth/me', token=r['token'])['username'] == name
    # a wrong one: counted here too
    assert 'Λάθος' in login('wrong-pw-1', 401)['message']
    assert db.one('select failed from mm_user where username = :u', u=name)[0] == 1
    # locked at the bank; the bank down
    bank.locked.add(name)
    assert 'bank' in login(BANK_PW, 423)['message']
    bank.locked.discard(name)
    bank.mode = 'gone'
    try:
        assert login(BANK_PW, 503)['error'] == 'bank_refused'
    finally:
        bank.mode = 'ok'
    # its password is not changed here; back to one of the shop; again to the bank
    uid = db.one('select id from mm_user where username = :u', u=name)[0]
    post(api, '/api/users/%d' % uid, {'password': 'Kainourgios-1'}, token='ADMIN', status=400)
    post(api, '/api/users/%d' % uid, {'auth': 'MM'}, token='ADMIN', status=400)
    post(api, '/api/users/%d' % uid, {'auth': 'MM', 'password': 'Kainourgios-1'}, token='ADMIN')
    login(BANK_PW, 401)
    assert login('Kainourgios-1')['role'] == 'CASHIER'
    post(api, '/api/users/%d' % uid, {'auth': 'BANK'}, token='ADMIN')
    login('Kainourgios-1', 401)
    assert login(BANK_PW)['auth'] == 'BANK'
    # who may: not a manager
    post(api, '/api/users/%d' % uid, {'auth': 'MM', 'password': 'Kainourgios-1'}, status=403)
