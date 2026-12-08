"""test_web_menu.py -- every screen of MM_RIGHTS with a page (its route, db/MM_RIGHTS.sql scr) is in the menu of the
web (MENU of app.js): the menu shows only the routes it knows, so a page left out of MENU is never in the menu
(as Λογιστικοποίηση and Ώρες στη μισθοδοσία once were). No database needed."""
import os
import re

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')


def test_every_page_of_the_database_is_in_the_menu():
    with open(os.path.join(ROOT, 'db', 'MM_RIGHTS.sql'), encoding='utf-8') as f:
        routes = set(re.findall(r"scr\('[A-Z_0-9]+',\s*'[A-Z_]+',\s*'[^']*',\s*'(#/[^']+)'", f.read()))
    with open(os.path.join(ROOT, 'api', 'src', 'main', 'resources', 'web', 'app.js'), encoding='utf-8') as f:
        js = f.read()
    menu = js[js.index('const MENU = ['):]
    menu = menu[:menu.index('];\n') + 2]
    known = set(re.findall(r"\['(#/[^']+)',", menu))
    assert len(routes) > 20, routes
    assert not routes - known, 'pages of MM_RIGHTS not in MENU of app.js: %s' % sorted(routes - known)
