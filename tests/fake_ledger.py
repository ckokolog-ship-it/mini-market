"""fake_ledger.py -- a little general ledger of the bank (bk-api /api/ledger) for the tests of mm-api Gl.java, on a
port of this computer: the login, an entry (POST /api/ledger/entries: once for each source, as bk-api: asked again,
the one it has with existing true; after a reversal source#2), its post, its reversal. It checks what the ledger
checks: balanced (with the VAT it adds on the same side), each line one side. It keeps what it got. The user it
accepts: USER, PASSWORD; the company: COMPANY."""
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
        self.got = []           # (path, body)
        self.mode = 'ok'        # ok, down (500 to all but the login)
        self.next = 100
        led = self

        class H(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                n = int(self.headers.get('Content-Length') or 0)
                body = json.loads(self.rfile.read(n) or b'{}', parse_float=decimal.Decimal)
                led.got.append((self.path, body))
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

    def stop(self):
        self.server.shutdown()
