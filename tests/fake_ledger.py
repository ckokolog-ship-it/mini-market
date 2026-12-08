"""fake_ledger.py -- a little general ledger of the bank (bk-api /api/ledger) for the tests of mm-api Gl.java, on a
port of this computer: the login, an entry (POST /api/ledger/entries: once for each source, as bk-api: asked again,
the one it has with existing true; after a reversal source#2), its post, its reversal. It checks what the ledger
checks: balanced (with the VAT it adds on the same side), each line one side. It keeps what it got. The user it
accepts: USER, PASSWORD; the company: COMPANY. Its other users (people: name -> password; locked: 423), for the
shared users (a login of mm-api asked of the bank), and their logouts."""
import decimal
import http.server
import json
import re
import threading

USER, PASSWORD, COMPANY = 'tst-gl', 'tst-gl-pw', 7
TOKEN = 'f' * 64


class Ledger:
    def __init__(self):
        self.entries = {}       # id: the entry as the REST gives it back
        self.employees = [{'id': 501, 'employer_id': 3, 'name': 'Υπάλληλος Ένα (lab)', 'afm': '999999990', 'salary': 900},
                          {'id': 502, 'employer_id': 3, 'name': 'Υπάλληλος Δύο (lab)', 'afm': '999999990', 'salary': 950}]
        self.times = {}         # id: the hours in and out (/api/payroll/employees/{id}/time)
        self.got = []           # (path, body)
        self.mode = 'ok'        # ok, down (500 to all but the login), gone (500 to the login of the people too)
        self.people = {}        # the users of the bank: name -> password
        self.locked = set()     # of them, locked (423)
        self.logouts = []       # the tokens of the people, ended
        self.next = 100
        led = self

        class H(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                led.got.append((self.path, None))
                if self.headers.get('Authorization') != 'Bearer ' + TOKEN:
                    return self.answer(401, {'error': 'login', 'message': 'no token'})
                if self.path.split('?')[0] == '/api/payroll/employees':
                    return self.answer(200, led.employees)
                return self.answer(404, {'error': 'not_found', 'message': self.path})

            def do_POST(self):
                n = int(self.headers.get('Content-Length') or 0)
                body = json.loads(self.rfile.read(n) or b'{}', parse_float=decimal.Decimal)
                led.got.append((self.path, body))
                if self.path == '/api/auth/login' and body.get('username') in led.people:
                    name = body['username']
                    if led.mode == 'gone':
                        return self.answer(500, {'error': 'db_error', 'message': 'BK: down'})
                    if name in led.locked:
                        return self.answer(423, {'error': 'locked', 'message': 'Ο χρήστης κλειδώθηκε'})
                    if body.get('password') != led.people[name]:
                        return self.answer(401, {'error': 'bad_login', 'message': 'Λάθος όνομα ή κωδικός'})
                    return self.answer(200, {'token': 'p-' + name, 'username': name, 'role': 'TELLER'})
                if self.path == '/api/auth/logout' and (self.headers.get('Authorization') or '').startswith('Bearer p-'):
                    led.logouts.append(self.headers['Authorization'][len('Bearer '):])
                    return self.answer(200, {'ok': True})
                if self.path == '/api/auth/login':
                    if body.get('username') != USER or body.get('password') != PASSWORD:
                        return self.answer(401, {'error': 'bad_login', 'message': 'Λάθος όνομα ή κωδικός'})
                    return self.answer(200, {'token': TOKEN, 'role': 'MANAGER'})
                if self.headers.get('Authorization') != 'Bearer ' + TOKEN:
                    return self.answer(401, {'error': 'login', 'message': 'no token'})
                if led.mode == 'down':
                    return self.answer(500, {'error': 'db_error', 'message': 'GL-499: down'})
                if self.path == '/api/ledger/entries':
                    return self.answer(*led.new(body))
                m = re.fullmatch(r'/api/payroll/employees/(\d+)/time', self.path)
                if m:
                    return self.answer(*led.time(int(m.group(1)), body))
                m = re.fullmatch(r'/api/ledger/entries/(\d+)/(post|reverse)', self.path)
                if m and int(m.group(1)) in led.entries:
                    e = led.entries[int(m.group(1))]
                    if m.group(2) == 'post':
                        e['status'] = 'P'
                        return self.answer(200, e)
                    if e['status'] != 'P' or e.get('reversed_by'):
                        return self.answer(400, {'error': 'GL-430', 'message': 'GL-430: δεν αντιλογίζεται'})
                    r = led.put(e['company_id'], e['journal'], body.get('entry_date'), 'Αντιλογισμός ' + e['descr'],
                                None, [dict(x, debit=x['credit'], credit=x['debit']) for x in e['lines']], 'P')
                    r['reverses_id'] = e['id']
                    e['reversed_by'] = r['id']
                    return self.answer(200, r)
                return self.answer(404, {'error': 'not_found', 'message': self.path})

            def answer(self, code, obj):
                b = json.dumps(obj, default=str, ensure_ascii=False).encode('utf-8')
                self.send_response(code)
                self.send_header('Content-Type', 'application/json; charset=utf-8')
                self.send_header('Content-Length', str(len(b)))
                self.end_headers()
                self.wfile.write(b)

            def log_message(self, *a):
                pass

        self.server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H)
        self.url = 'http://127.0.0.1:%d' % self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.lock = threading.Lock()

    def put(self, company, journal, day, descr, source, lines, status):
        self.next += 1
        e = {'id': self.next, 'company_id': company, 'journal': journal, 'entry_date': day, 'descr': descr,
             'source': source, 'status': status, 'lines': lines}
        self.entries[e['id']] = e
        return e

    def new(self, b):
        with self.lock:
            if b.get('company_id') != COMPANY:
                return 400, {'error': 'GL-401', 'message': 'GL-401: δεν υπάρχει εταιρεία %s' % b.get('company_id')}
            src = b.get('source')
            same = [e for e in self.entries.values() if src and (e['source'] == src or (e['source'] or '').startswith(src + '#'))]
            live = [e for e in same if not e.get('reversed_by') and 'reverses_id' not in e]
            if live:
                return 200, dict(live[-1], existing=True)
            lines = []
            debit = credit = decimal.Decimal(0)
            for x in b.get('lines') or []:
                d, c = decimal.Decimal(str(x.get('debit') or 0)), decimal.Decimal(str(x.get('credit') or 0))
                if (d > 0) == (c > 0) or d < 0 or c < 0 or not x.get('account'):
                    return 400, {'error': 'GL-420', 'message': 'GL-420: μια πλευρά σε κάθε γραμμή: %s' % x}
                vat = decimal.Decimal(str(x.get('vat_amount') or 0)) if x.get('vat_code') else 0
                debit += d + (vat if d > 0 else 0)
                credit += c + (vat if c > 0 else 0)
                lines.append(x)
            if debit != credit or debit == 0:
                return 400, {'error': 'GL-421', 'message': 'GL-421: δεν ισοσκελίζει (%s, %s)' % (debit, credit)}
            return 200, self.put(b['company_id'], b.get('journal'), b.get('entry_date'), b.get('descr'),
                                 src if not same else '%s#%d' % (src, len(same) + 1), lines,
                                 'P' if b.get('post') else 'D')

    def time(self, emp, b):
        """the hours of an employee: once for each source; in before out, at most 24 hours; not over others"""
        import datetime
        with self.lock:
            if emp not in [e['id'] for e in self.employees]:
                return 400, {'error': 'PY-332', 'message': 'PY-332: Δεν υπάρχει εργαζόμενος %d' % emp}
            src = b.get('source')
            for t in self.times.values():
                if src and t['source'] == src:
                    return 200, dict(t, existing=True)
            try:
                t_in = datetime.datetime.fromisoformat(b['time_in'])
                t_out = datetime.datetime.fromisoformat(b['time_out'])
            except (KeyError, TypeError, ValueError):
                return 400, {'error': 'bad_datetime', 'message': 'time_in, time_out'}
            if t_out <= t_in:
                return 400, {'error': 'PY-330', 'message': 'PY-330: Η έξοδος μετά την είσοδο'}
            if t_out - t_in > datetime.timedelta(days=1):
                return 400, {'error': 'PY-331', 'message': 'PY-331: Πάνω από 24 ώρες μεταξύ εισόδου και εξόδου'}
            for t in self.times.values():
                if t['employee_id'] == emp and t['in'] < t_out and t['out'] > t_in:
                    return 400, {'error': 'PY-333', 'message': 'PY-333: Ο εργαζόμενος είναι ήδη μέσα εκείνες τις ώρες'}
            self.next += 1
            t = {'id': self.next, 'employee_id': emp, 'time_in': b['time_in'], 'time_out': b['time_out'], 'source': src,
                 'in': t_in, 'out': t_out}
            self.times[t['id']] = t
            return 200, t

    def stop(self):
        self.server.shutdown()
