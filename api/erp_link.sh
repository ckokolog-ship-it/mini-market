#!/bin/bash
# erp_link.sh -- the mini market and the bank as one: on forms1, as root (sudo), once (and again whenever wanted:
# a new password each time). It makes, in the database of the bank (the alias BK_DB of the wallet: no password),
# its user of the link, mm_link, a MANAGER with a random password that no one sees or types; writes the account of
# the mini market at the bank, gl.properties (url, user, password, company: the ledger, the payroll and the shared
# users), beside the service mm-api, readable only by oracle; asks the bank whether it lets that user in; and
# restarts mm-api. Then, for k3s and the DR site: lab_update --force mm (it takes gl.properties when it changed).
#
#   sudo ./erp_link.sh                         the company of the ledger: the only one there
#   sudo ./erp_link.sh --company 1             (more than one: which; the list is shown)
#   sudo ./erp_link.sh --url http://192.168.178.211 --alias BK_DB --user mm_link
#   sudo ./erp_link.sh --no-restart            mm-api not restarted
#
# The password: in gl.properties only sealed ("enc:...", AES-256-GCM; its key apart, /etc/mm-api/gl.key, root:oracle
# 640) and, as a hash, in the bank; never on a command line, never printed. gl.properties and gl.key never in git. docs/NEA_EGKATASTASI.md (ERP).
set -uo pipefail
URL=${MM_BANK_URL:-http://192.168.178.211}
ALIAS=BK_DB
LINK=mm_link
COMPANY=
RESTART=1
OWNER=${MM_OWNER:-oracle}
HOME_DIR=${MM_API_HOME:-/u01/app/oracle/mm-api}
PORT=${MM_API_PORT:-8090}
while [ $# -gt 0 ]; do
  case $1 in
    --url) URL=${2:?--url <the bank>}; shift ;;
    --alias) ALIAS=${2:?--alias <of the wallet>}; shift ;;
    --user) LINK=${2:?--user <name>}; shift ;;
    --company) COMPANY=${2:?--company <id>}; shift ;;
    --no-restart) RESTART= ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    *) echo "== unknown: $1 (--help)"; exit 2 ;;
  esac
  shift
done
die() { echo "== $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || die "as root: sudo $0 $*"
[[ $LINK =~ ^[a-z0-9._-]{2,30}$ ]] || die "--user: 2 to 30 small letters, digits, . _ -"
[[ -z $COMPANY || $COMPANY =~ ^[0-9]{1,18}$ ]] || die "--company: a number"
URL=${URL%/}
[ -d "$HOME_DIR" ] || die "no $HOME_DIR: first mm-api (sudo ./install_service.sh)"

# the password: letters and digits (no quote to escape), 26 of them
PW=$(head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 24)k7
[ ${#PW} -eq 26 ] || die "no random password"

# the password sealed (mm.api.Seal: AES-256-GCM) with a key of its own, apart: /etc/mm-api/gl.key (root, read by
# oracle; made once): gl.properties alone gives no password. Before the bank: if this fails, nothing changed there
KEY=${MM_GL_KEY:-/etc/mm-api/gl.key}
if [ ! -s "$KEY" ]; then
  echo "== the key of the passwords: $KEY (new)"
  install -d -m 750 -o root -g "$(id -gn "$OWNER")" "$(dirname "$KEY")" || die "no $(dirname "$KEY")"
  ( umask 027; head -c 32 /dev/urandom | base64 > "$KEY" ) || die "the key not written"
  chown root:"$(id -gn "$OWNER")" "$KEY" && chmod 640 "$KEY"
  restorecon -R "$(dirname "$KEY")" 2>/dev/null || true
fi
JAVA=$(sed -n 's/^exec "\([^"]*\/bin\/java\)".*/\1/p' "${MM_SCRIPTS:-/u01/app/oracle/scripts}/mm-api.sh" 2>/dev/null)
[ -x "${JAVA:-}" ] || JAVA=$(command -v java) || die "no java (mm-api: sudo ./install_service.sh)"
[ -r "$HOME_DIR/mm-api.jar" ] || die "no $HOME_DIR/mm-api.jar: first sudo ./install_service.sh"
SEALED=$(printf '%s' "$PW" | runuser -u "$OWNER" -- env MM_GL_KEY="$KEY" "$JAVA" -cp "$HOME_DIR/mm-api.jar" mm.api.Seal)
[[ $SEALED == enc:* ]] || die "the password not sealed (an mm-api of before? sudo ./install_service.sh first)"

echo "== the bank (/@$ALIAS): its user $LINK, MANAGER, a new password"
out=$(sudo -iu "$OWNER" bash -c "NLS_LANG=AMERICAN_AMERICA.AL32UTF8 sqlplus -s -L /@$ALIAS" 2>&1 <<EOF
whenever sqlerror exit failure
set feedback off heading off pagesize 0 verify off linesize 200
declare
  v number;
begin
  begin
    select id into v from bk_user where username = '$LINK';
    bk_auth.set_password(v, '$PW');
    bk_auth.set_role(v, 'MANAGER');
    bk_auth.set_active(v, 'Y');
  exception
    when no_data_found then
      v := bk_auth.create_user('$LINK', 'Σύνδεση του mini-market', 'MANAGER', '$PW');
  end;
  commit;
end;
/
select 'CO|' || id || '|' || name from gl_company order by id;
exit
EOF
)
rc=$?
if [ $rc -ne 0 ]; then
  echo "$out" | grep -E 'ORA-|BK-|SP2-|PLS-' | grep -v "$PW" | head -5 | sed 's/^/   /'
  die "the bank: not done (the alias $ALIAS in the wallet of the domain? DBMS_CRYPTO for the bank: db/GRANT_CRYPTO.sql)"
fi
mapfile -t COS < <(echo "$out" | sed -n 's/^CO|//p')
[ ${#COS[@]} -gt 0 ] || die "the ledger of the bank has no company (gl_company)"
if [ -z "$COMPANY" ]; then
  if [ ${#COS[@]} -eq 1 ]; then
    COMPANY=${COS[0]%%|*}
  else
    echo "== the companies of the ledger:"; printf '   %s\n' "${COS[@]/|/  }"
    die "which one: --company <id>"
  fi
fi
printf '%s\n' "${COS[@]}" | grep -q "^$COMPANY|" || die "no company $COMPANY in the ledger (${COS[*]%%|*})"
echo "   company $COMPANY: $(printf '%s\n' "${COS[@]}" | sed -n "s/^$COMPANY|//p")"

echo "== $HOME_DIR/gl.properties (only $OWNER reads it; its password sealed)"
TMP=$(mktemp "$HOME_DIR/.gl.XXXXXX") || die "mktemp in $HOME_DIR"
trap 'rm -f "$TMP"' EXIT
printf '# the mini market at the bank (api/erp_link.sh, %s): the ledger, the payroll, the shared users\nurl=%s\nuser=%s\npassword=%s\ncompany=%s\n' \
  "$(date '+%F %T')" "$URL" "$LINK" "$SEALED" "$COMPANY" > "$TMP"
chown "$OWNER": "$TMP" && chmod 600 "$TMP" && mv -f "$TMP" "$HOME_DIR/gl.properties" || die "gl.properties not written"
restorecon "$HOME_DIR/gl.properties" 2>/dev/null || true

echo "== does the bank let $LINK in ($URL)"
code=$(printf '{"username":"%s","password":"%s"}' "$LINK" "$PW" | curl -s -o "$TMP" -w '%{http_code}' --max-time 20 \
  -H 'Content-Type: application/json' --data-binary @- "$URL/api/auth/login")
if [ "$code" = 200 ]; then
  tok=$(sed -n 's/.*"token" *: *"\([^"]*\)".*/\1/p' "$TMP")
  [ -n "$tok" ] && curl -s -o /dev/null --max-time 10 -X POST -H "Authorization: Bearer $tok" "$URL/api/auth/logout"
  echo "   yes"
else
  echo "   [!] no ($code): is bk-api at $URL, on the same database as /@$ALIAS? (gl.properties is written; again later)"
fi
rm -f "$TMP"

if [ -n "$RESTART" ] && systemctl list-unit-files mm-api.service >/dev/null 2>&1; then
  echo "== mm-api restarted"
  systemctl restart mm-api
  for _ in $(seq 30); do
    r=$(curl -fs --max-time 3 "http://127.0.0.1:$PORT/api/health") && { echo "   $r"; break; }
    sleep 2
  done
fi
echo "== done. In the pages of the mini market: Λογιστικοποίηση, Μισθοδοσία; Χρήστες: «Κωδικός από: Του bank"
echo "   for those who log in as at the bank. k3s and the DR site: lab_update --force mm"
