# Νέα εγκατάσταση από το μηδέν: όλες οι εντολές και όλες οι διευθύνσεις

Ένα μηχάνημα χωρίς τίποτα από το mini market, μέχρι να ανοίξουν οι σελίδες, οι φόρμες και τα reports. Κάθε βήμα έχει
τις εντολές για **Windows** (το PC του μαγαζιού) και για **Linux** (το forms1, Oracle Linux 9). Οι λεπτομέρειες κάθε
βήματος είναι στον οδηγό του, στο τέλος κάθε ενότητας.

> **Κωδικοί:** κανένας δεν γράφεται εδώ ούτε σε άλλο αρχείο του repo. Όπου χρειάζεται, η εντολή τον ζητά στην οθόνη.
> Μετά το wallet (βήμα 4) όλα συνδέονται ως `/@MM_DB`, χωρίς κωδικό.
>
> **Ποτέ στο git:** `.env`, `secrets/`, backups (`*.dmp`), wallets, `mydata.properties`, `gl.properties`, `gl.key`, κωδικοί, tokens.

## Με μια ματιά

| | Windows | Linux (forms1) |
|---|---|---|
| Φάκελος του repo | `C:\Users\chris\eclipse-workspace\mini-market` | `/u01/app/oracle/mini-market` (του χρήστη `oracle`) |
| Βάση | Oracle 26ai Free, `localhost:1522/FREEPDB1` (`mm@FREEPDB1`) | Oracle 26ai Free, `forms1.home.lan:1521/FREEPDB1` |
| `sqlplus` της βάσης | `C:\app\chris\product\26ai\dbhomeFree\bin\sqlplus.exe` | `/opt/oracle/product/26ai/dbhomeFree/bin/sqlplus` |
| Wallet (`MM_DB`) | `forms_wallet.cmd` του PROPO | `tools/linux/mm_wallet.sh` |
| mm-api | υπηρεσία Windows, θύρα **8300** | υπηρεσία systemd `mm-api`, θύρα **8090** |
| Φόρμες (`.fmx`) | `C:\forms_dev` | ο φάκελος του `FORMS_PATH` του domain |
| Reports (`.rdf`) | `C:\reports_dev` | `/u01/app/oracle/reports` |
| Backup | `C:\mm_backup` | `/u01/app/oracle/mm_backup` |

**Στο forms1:** σύνδεση με MobaXterm (SSH στο `192.168.178.200`) ως `chris`. «Ως oracle» σημαίνει
`sudo su - oracle` (με την παύλα, για να φορτώσει το `~/.bash_profile`). Όσα γράφουν `sudo` τρέχουν ως `chris`.

## 0. Τι χρειάζεται πριν

| | Windows | Linux (forms1) |
|---|---|---|
| Βάση | Oracle Database 23ai/26ai Free | Oracle Database 26ai Free (υπηρεσία `oracle-free-26ai`) |
| Forms και Reports | Oracle Forms/Reports 14 (WebLogic) του PROPO | WebLogic `forms_domain` του PROPO (`weblogic-forms`) |
| Java | JDK 21 (για το mm-api), Java 17+ για το FSAL | JDK 21 (`sudo dnf -y install java-21-openjdk-devel`) |
| git | Git for Windows | `sudo dnf -y install git` |
| Το PROPOApplication | κλωνοποιημένο (για τα `retro\oracle\windows\*.cmd` και το `fsal.ps1`) | όχι απαραίτητο |

Το Forms και το Reports στήνονται από τον οδηγό του PROPO (`docs/FORMS_REPORTS_ODIGOS.md` στα Windows,
`docs/ORACLE_FORMS.md` στο Linux). Όλες οι εντολές του δικτύου (μηχανήματα, IP, k3s, βάσεις) είναι στο
`docs/ODIGOS_ENTOLWN.md` του PROPOApplication.

## 1. Το git

### Η πρώτη φορά

Το repo είναι **ιδιωτικό**. Το `git clone` ζητά:
- **όνομα:** `ckokolog-ship-it`·
- **κωδικό:** ένα **token** του GitHub, όχι τον κωδικό του λογαριασμού.

Το token: GitHub → *Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token*:
- **Repository access:** μόνο το `mini-market`·
- **Permissions:** *Contents: Read-only* (για `clone` και `pull`· για `push` χρειάζεται *Read and write*)·
- **Expiration:** μία ημερομηνία που θα θυμάσαι· όταν λήξει, το `git pull` λέει `Authentication failed` (βλ. παρακάτω).

**Windows** (PowerShell ή cmd):

```bat
cd C:\Users\chris\eclipse-workspace
git clone https://github.com/ckokolog-ship-it/mini-market.git
cd mini-market
git config user.name "chris"
git config core.autocrlf true
```

Το Git for Windows κρατά το token στο *Credential Manager* των Windows· δεν το ξαναζητά.

**Linux, ως oracle:**

```bash
cd /u01/app/oracle
git clone https://github.com/ckokolog-ship-it/mini-market.git
cd mini-market
git config credential.helper store       # το token μένει στο ~/.git-credentials (μόνο ο oracle το διαβάζει)
git config core.autocrlf input
chmod +x db/*.sh api/*.sh forms/*.sh reports/*.sh tools/linux/*.sh k3s/*.sh 2>/dev/null
```

### Κάθε μέρα

| Θέλω να ... | Εντολή |
|---|---|
| φέρω τα νέα (μετά από merge) | `git checkout main` · `git pull` |
| δω ποια αρχεία άλλαξαν με το τελευταίο `pull` | `git diff --stat ORIG_HEAD HEAD` |
| δω τα τελευταία commits | `git log --oneline -15` |
| δω αν άλλαξα κάτι τοπικά | `git status` · `git diff` |
| κρατήσω στην άκρη τοπικές αλλαγές για να γίνει το `pull` | `git stash` · `git pull` · `git stash pop` |
| πετάξω μια τοπική αλλαγή σε ένα αρχείο | `git checkout -- <αρχείο>` (`git restore <αρχείο>`) |
| δω σε ποιο branch είμαι | `git branch --show-current` |
| δοκιμάσω ένα PR πριν το merge | `git fetch origin <branch>` · `git checkout <branch>` · (μετά) `git checkout main` |
| γυρίσω στην έκδοση του GitHub, χωρίς τοπικές αλλαγές | `git fetch origin` · `git reset --hard origin/main` (**σβήνει** τις τοπικές αλλαγές) |
| αλλάξω το token όταν λήξει (Linux) | `rm ~/.git-credentials` · `git pull` (ζητά όνομα και νέο token) |
| αλλάξω το token όταν λήξει (Windows) | *Credential Manager → Windows Credentials → git:https://github.com* → Remove· `git pull` |

Τα `.sql`, `.ps1`, `.sh` τα αλλάζουμε μόνο με PR στο GitHub, ποτέ απευθείας στο μηχάνημα: έτσι το `git pull` δεν
σκοντάφτει ποτέ.

## 2. Ο χρήστης MM στη βάση (μία φορά)

**Windows** (cmd, από τον φάκελο `db`):

```bat
cd C:\Users\chris\eclipse-workspace\mini-market\db
set NLS_LANG=GREEK_GREECE.AL32UTF8
set SQLP=C:\app\chris\product\26ai\dbhomeFree\bin\sqlplus.exe
%SQLP% system@localhost:1522/FREEPDB1 @CREATE_USER.sql
%SQLP% sys@localhost:1522/FREEPDB1 as sysdba @GRANT_CRYPTO.sql
%SQLP% sys@localhost:1522/FREEPDB1 as sysdba @GRANT_BACKUP.sql
```

**Linux, ως oracle:**

```bash
cd /u01/app/oracle/mini-market/db
export ORACLE_HOME=/opt/oracle/product/26ai/dbhomeFree PATH=/opt/oracle/product/26ai/dbhomeFree/bin:$PATH
export NLS_LANG=GREEK_GREECE.AL32UTF8
sqlplus system@forms1.home.lan/FREEPDB1 @CREATE_USER.sql
sqlplus sys@forms1.home.lan/FREEPDB1 as sysdba @GRANT_CRYPTO.sql
sqlplus sys@forms1.home.lan/FREEPDB1 as sysdba @GRANT_BACKUP.sql
```

- `CREATE_USER.sql`: ο χρήστης `MM` (ο κωδικός του: τον διαλέγεις τώρα).
- `GRANT_CRYPTO.sql`: η κρυπτογράφηση των PIN των καρτών.
- `GRANT_BACKUP.sql`: το `expdp`/`impdp` του backup.

Οδηγός: [ODIGIES_VASI.md](ODIGIES_VASI.md) §1, [ODIGIES_LINUX.md](ODIGIES_LINUX.md) §2.

## 3. Οι πίνακες, τα πακέτα και ο πρώτος χρήστης

**Windows** (cmd, `db`):

```bat
%SQLP% mm@FREEPDB1 @INSTALL.sql
%SQLP% mm@FREEPDB1 @CREATE_MM_USER.sql
%SQLP% mm@FREEPDB1 @MM_CHECK.sql
```

**Linux, ως oracle** (`db`, μετά το wallet του βήματος 4, ή με `mm@forms1.home.lan/FREEPDB1` πριν από αυτό):

```bash
export TNS_ADMIN=/u01/app/oracle/config/domains/forms_domain/config/fmwconfig
sqlplus /@MM_DB @INSTALL.sql
sqlplus /@MM_DB @CREATE_MM_USER.sql
echo "select count(*) from mm_check;" | sqlplus -s /@MM_DB      # 0: όλα συμφωνούν
```

- **`INSTALL.sql`** γράφει στο τέλος `== MM INSTALL OK`. Φτιάχνει όλους τους πίνακες, τα πακέτα, τα δικαιώματα, και τα
  4 αυτόματα ταμεία `SCO1`–`SCO4`. Τρέχει ξανά όσες φορές θέλεις χωρίς να χαθεί τίποτα.
- **`INSTALL.sql demo`**: μόνο σε βάση δοκιμών. Βάζει είδη, πελάτες, ένα έτος κινήσεων και χρήστες επίδειξης.
- **`CREATE_MM_USER.sql`**: ο πρώτος χρήστης του μαγαζιού (`ADMIN`). Ρωτά όνομα, ρόλο και κωδικό (κρυφά, δύο φορές·
  τουλάχιστον 10 χαρακτήρες με γράμματα και αριθμούς). Με αυτόν κάνεις login σε σελίδες και φόρμες, και από εκεί
  φτιάχνεις τους υπόλοιπους.
- **Τα στοιχεία του μαγαζιού** (μία φορά): `SET_MYDATA.sql` (ΑΦΜ, αποστολή στο myDATA)· η επικεφαλίδα της απόδειξης
  από τη σελίδα «Ρυθμίσεις».
- **Τα δεδομένα από άλλο μηχάνημα** (π.χ. από τα Windows στο forms1): `backup` εκεί, `--restore` εδώ, και ξανά
  `INSTALL.sql` ([ODIGIES_LINUX.md](ODIGIES_LINUX.md) §5).

## 4. Το wallet: το `MM_DB` χωρίς κωδικό (μία φορά)

**Windows** (cmd **ως διαχειριστής**, από το `retro\oracle\windows` του PROPOApplication):

```bat
forms_wallet.cmd -DbUser mm -Alias MM_DB -Section mm
reports_server.cmd -Alias MM_DB -Key mm -EnvId lottoEnv
create_reptools.cmd
```

**Linux, ως oracle και μετά ως chris:**

```bash
/u01/app/oracle/mini-market/tools/linux/mm_wallet.sh        # ως oracle
sudo systemctl restart weblogic-forms                       # ως chris (5–10 λεπτά)
```

Το `mkstore` ζητά τον κωδικό του wallet (ο ίδιος με τα παιχνίδια του PROPO) και τον κωδικό του `MM`. Φτιάχνει το
`MM_DB` στο `tnsnames.ora`, το `[mm]` στο `formsweb.cfg` και το κλειδί `mm` στο `cgicmd.dat` των Reports.

Οδηγός: [ODIGIES_FORMS.md](ODIGIES_FORMS.md), [ODIGIES_REPORTS.md](ODIGIES_REPORTS.md), [ODIGIES_LINUX.md](ODIGIES_LINUX.md) §3.

## 5. Το mm-api και οι σελίδες web

**Windows** (PowerShell **ως διαχειριστής**):

```powershell
cd C:\Users\chris\eclipse-workspace\mini-market\api
powershell -ExecutionPolicy Bypass -File install_service.ps1           # χτίζει, εγκαθιστά, ξεκινά (θύρα 8300)
powershell -ExecutionPolicy Bypass -File install_service.ps1 -Status   # {"status":"ok","db":"ok"}
```

Άλλα: `-Port 8301` (άλλη θύρα), `-Bind 127.0.0.1` (μόνο αυτό το PC· η προεπιλογή `0.0.0.0` το δείχνει και στα ταμεία
και στα κινητά), `-Uninstall`. Με Docker αντί για service: `powershell -ExecutionPolicy Bypass -File run_docker.ps1`.

**Linux, ως chris:**

```bash
sudo /u01/app/oracle/mini-market/api/install_service.sh                # χτίζει ως oracle, υπηρεσία mm-api (θύρα 8090)
systemctl status mm-api
journalctl -u mm-api -n 100
```

**Μόνο για δοκιμή, χωρίς service** (Windows): `powershell -ExecutionPolicy Bypass -File run_api.ps1 -Build` (Ctrl+C
σταματά). Μόνο το jar: `./mvnw -q package -DskipTests` (Windows: `mvnw.cmd`) → `api/target/mm-api.jar`.

**Στο k3s** (2 αντίγραφα, θύρα 8300 σε κάθε κόμβο):

```bash
sudo ~oracle/mini-market/k3s/ship.sh [--mydata]       # forms1, ως chris: jar, image, στους κόμβους
sudo ~/mm-k3s/deploy.sh <tag>                         # k3s1, ως chris: ζητά τον κωδικό του MM
sudo ~/mm-k3s/deploy.sh --status
```

Οδηγοί: [ODIGIES_REST.md](ODIGIES_REST.md), [ODIGIES_LINUX.md](ODIGIES_LINUX.md) §6, [ODIGIES_K3S.md](ODIGIES_K3S.md).

## 6. Οι φόρμες: build

**Windows** (PowerShell):

```powershell
cd C:\Users\chris\eclipse-workspace\mini-market\forms
powershell -ExecutionPolicy Bypass -File build_forms.ps1                    # όλες → C:\forms_dev
powershell -ExecutionPolicy Bypass -File build_forms.ps1 -Forms MM_POS      # μόνο μία
```

**Linux, ως oracle:**

```bash
cd /u01/app/oracle/mini-market/forms
./build_forms.sh                     # όλες, ως /@MM_DB
./build_forms.sh /@MM_DB MM_POS      # μόνο μία
```

Πρώτα περνά το `db/MM_TEXT.sql` (τα ελληνικά των φορμών), μετά το μενού `MM_MENU`, και μετά κάθε φόρμα: XML → `.fmb` →
`.fmx`. Στο τέλος: `== done: MM_MENU MM_LOGIN ...`. **Οι ανοιχτές φόρμες κλείνουν πρώτα**, αλλιώς το `.fmx` δεν
αντικαθίσταται.

## 7. Οι φόρμες: άνοιγμα (από Windows και από Linux)

Η φόρμα που ανοίγεις είναι πάντα το **`MM_MAIN`** (το μενού), με `config=mm`. Από εκεί ανοίγουν όλες οι άλλες.

| Server | Η διεύθυνση της φόρμας |
|---|---|
| Windows | `http://192.168.178.165:9001/forms/frmservlet?config=mm&form=MM_MAIN` |
| forms1 | `http://forms1.home.lan:9001/forms/frmservlet?config=mm&form=MM_MAIN` |

**Από Windows, με το `fsal.ps1` του PROPO** (`retro\oracle` του PROPOApplication· Java 17+):

```powershell
powershell -ExecutionPolicy Bypass -File fsal.ps1 -Form MM_MAIN -Config mm                                   # Windows server
powershell -ExecutionPolicy Bypass -File fsal.ps1 -Form MM_MAIN -Config mm -Server http://forms1.home.lan:9001   # forms1
```

**Από Windows, με το `frmsal.jar` απευθείας:**

```bat
mkdir C:\forms
curl -o C:\forms\frmsal.jar http://forms1.home.lan:9001/forms/java/frmsal.jar
java -jar C:\forms\frmsal.jar -url "http://forms1.home.lan:9001/forms/frmservlet?config=mm&form=MM_MAIN" -t 10000
```

**Από Linux** (οποιοδήποτε μηχάνημα με Java 17+ και γραφικό περιβάλλον, ή MobaXterm με X11):

```bash
mkdir -p ~/forms && cd ~/forms
curl -O http://forms1.home.lan:9001/forms/java/frmsal.jar
java -jar frmsal.jar -url "http://forms1.home.lan:9001/forms/frmservlet?config=mm&form=MM_MAIN" -t 10000
```

- Το `frmsal.jar` το δίνει ο ίδιος ο server (`/forms/java/frmsal.jar`)· η σελίδα `/forms/html/fsal.htm` εξηγεί το ίδιο.
  Ξανακατεβαίνει όταν αναβαθμιστεί το Forms.
- Το `-t 10000` είναι ο χρόνος αναμονής (ms) για την πρώτη σύνδεση.
- Μια φόρμα απευθείας, χωρίς μενού: `form=MM_POS` (ή `MM_ITEMS`, `MM_INVOICES` ...). Ο κατάλογος: [ODIGIES_FORMS.md](ODIGIES_FORMS.md).

## 8. Τα reports

**Windows** (PowerShell, `reports`):

```powershell
cd C:\Users\chris\eclipse-workspace\mini-market\reports
powershell -ExecutionPolicy Bypass -File build_reports.ps1                                  # όλα → C:\reports_dev
powershell -ExecutionPolicy Bypass -File build_reports.ps1 -Reports MM_SALES -Interactive   # ένα, με τα μηνύματα σε παράθυρα
cd ..\db
%SQLP% mm@FREEPDB1 @SET_REPORTS_URL.sql http://192.168.178.165:9012 PDF                    # (cmd) μία φορά
```

**Linux, ως oracle** (από το MobaXterm με X11, γιατί το `rwconverter` θέλει οθόνη):

```bash
cd /u01/app/oracle/mini-market/reports
./build_reports.sh                       # όλα → /u01/app/oracle/reports
./build_reports.sh MM_SALES MM_NOTE      # μερικά
sqlplus /@MM_DB @../db/SET_REPORTS_URL.sql http://forms1.home.lan:9012 PDF                 # μία φορά
```

Το `SET_REPORTS_URL.sql` λέει στις φόρμες και στις σελίδες πού είναι ο Reports Server. Ο κατάλογος των reports:
[ODIGIES_REPORTS.md](ODIGIES_REPORTS.md).

## 9. Το backup κάθε βράδυ

| | Windows (PowerShell ως διαχειριστής, `db`) | Linux |
|---|---|---|
| χρονοδιάγραμμα (μία φορά) | `powershell -ExecutionPolicy Bypass -File backup.ps1 -Install` | `sudo /u01/app/oracle/mini-market/db/backup.sh --install` |
| ένα backup τώρα | `powershell -ExecutionPolicy Bypass -File backup.ps1` | ως oracle: `/u01/app/oracle/mini-market/db/backup.sh` |
| τα τελευταία | — | `/u01/app/oracle/mini-market/db/backup.sh --status` |
| επαναφορά | `backup.ps1 -Restore C:\mm_backup\<αρχείο>.dmp` | `sudo .../db/backup.sh --restore /u01/app/oracle/mm_backup/<αρχείο>.dmp` |

## 10. Το κινητό (Android)

```powershell
cd C:\Users\chris\eclipse-workspace\mini-market\mobile
powershell -ExecutionPolicy Bypass -File build_apk.ps1     # Windows
```

```bash
cd /u01/app/oracle/mini-market/mobile && sh build_apk.sh   # Linux (node, JDK 21, Android SDK)
```

Στην εφαρμογή, «Η διεύθυνση του μαγαζιού»: `192.168.178.200:8090` (forms1) ή `192.168.178.211:8300` (k3s).
Οδηγός: [ODIGIES_ANDROID.md](ODIGIES_ANDROID.md).

## 11. Όλες οι διευθύνσεις

Η «βάση» είναι ένα από:
- **Windows:** `http://localhost:8300` στο ίδιο PC· από άλλο μηχάνημα, `http://192.168.178.165:8300`.
- **forms1:** `http://192.168.178.200:8090`.
- **k3s:** `http://192.168.178.211:8300` (ή `.212`, `.213`).

| Τι | Διεύθυνση | Ποιος |
|---|---|---|
| Οι σελίδες του μαγαζιού (login) | `<βάση>/web/` | υπάλληλοι |
| Το ταμείο λιανικής | `<βάση>/web/#/pos` | ταμίας |
| Η οθόνη των αυτόματων ταμείων | `<βάση>/web/#/sco` | ταμίας, προϊστάμενος |
| Ένα αυτόματο ταμείο (κιόσκι) | `<βάση>/web/sco.html?r=SCO1` (`SCO1`–`SCO4`) | πελάτης· login μία φορά από υπάλληλο |
| Οι παραγγελίες των πελατών | `<βάση>/shop/` | πελάτες (και το QR της αφίσας) |
| Η παράδοση, για τον πελάτη | `<βάση>/track/` · από το internet: `https://track.<tailnet>.ts.net` | πελάτες |
| Έλεγχος ότι ζει | `<βάση>/api/health` → `{"status":"ok","db":"ok"}` | — |
| Όλες οι υπηρεσίες και το backup | `<βάση>/web/#/monitor` | διαχειριστής |
| Φόρμες (Windows) | `http://192.168.178.165:9001/forms/frmservlet?config=mm&form=MM_MAIN` | γραφείο |
| Φόρμες (forms1) | `http://forms1.home.lan:9001/forms/frmservlet?config=mm&form=MM_MAIN` | γραφείο |
| Το FSAL (jar) | `http://forms1.home.lan:9001/forms/java/frmsal.jar` · οδηγίες: `/forms/html/fsal.htm` | — |
| Reports (Windows) | `http://192.168.178.165:9012/reports/rwservlet?mm&report=MM_SALES.rdf&destype=cache&desformat=PDF` | — |
| Reports (forms1) | `http://forms1.home.lan:9012/reports/rwservlet?mm&report=MM_SALES.rdf&destype=cache&desformat=PDF` | — |
| Βάση (sqlplus, Windows) | `mm@FREEPDB1` = `localhost:1522/FREEPDB1` | — |
| Βάση (sqlplus, forms1) | `/@MM_DB` = `forms1.home.lan:1521/FREEPDB1` | — |

Οι σελίδες μία προς μία: [ODIGIES_WEB.md](ODIGIES_WEB.md). Οι κλήσεις REST: [ODIGIES_REST.md](ODIGIES_REST.md).

## 12. Μετά, σε κάθε merge

```bat
:: Windows
cd C:\Users\chris\eclipse-workspace\mini-market
git checkout main && git pull && git diff --stat ORIG_HEAD HEAD
```

```bash
# forms1, ως oracle
cd /u01/app/oracle/mini-market
./db/backup.sh && git pull && git diff --stat ORIG_HEAD HEAD
```

Και από τη λίστα των αρχείων που άλλαξαν: `db/` → βήμα 3 (`INSTALL.sql`), `api/` → βήμα 5, `forms/` → βήμα 6,
`reports/` → βήμα 8. Όλα αναλυτικά: [ODIGIES_ENIMEROSI.md](ODIGIES_ENIMEROSI.md) (Windows), το τέλος του
[ODIGIES_LINUX.md](ODIGIES_LINUX.md) (forms1), [ODIGIES_K3S.md](ODIGIES_K3S.md) (k3s).

## 13. Όταν κάτι στραβώνει

| Βλέπεις | Τι κάνεις |
|---|---|
| `git pull`: `Authentication failed` | το token έληξε: §1, «αλλάξω το token» |
| `git pull`: `Your local changes ... would be overwritten` | `git stash` · `git pull` · `git stash pop` (ή `git checkout -- <αρχείο>`) |
| `ORA-12154` / `ORA-01017` με `/@MM_DB` | το wallet ή το `TNS_ADMIN`: βήμα 4 ξανά (Linux: `export TNS_ADMIN=...`) |
| ελληνικά ως `???` στο sqlplus | `NLS_LANG=GREEK_GREECE.AL32UTF8` πριν από το `sqlplus` |
| `/api/health` → `"db":"down"` | η βάση ή το wallet· Linux: `journalctl -u mm-api -n 100` |
| η σελίδα δείχνει το παλιό | Ctrl+F5 (στο κινητό: ανανέωση) |
| `FRM-40010` (δεν βρίσκει τη φόρμα) | το `build_forms` δεν έτρεξε, ή γράφει σε άλλον φάκελο από το `FORMS_PATH` |
| report: `REP-...` | `build_reports.ps1 -Interactive` ([ODIGIES_REPORTS.md](ODIGIES_REPORTS.md)) |
| κιόσκι: «no such self-checkout» | ξανά `INSTALL.sql`: φτιάχνει τα `SCO1`–`SCO4` όταν δεν υπάρχει κανένα |

Περισσότερα: «Όταν κάτι στραβώνει» στο [ODIGIES_LINUX.md](ODIGIES_LINUX.md).

## 14. Το mini-market και το bank ως ένα (ERP)

Με αυτό το βήμα, το μαγαζί στέλνει τα παραστατικά του στη γενική λογιστική του `bank` και τις βάρδιες στη μισθοδοσία του. Οι χρήστες του μπαίνουν με τον κωδικό του `bank`. Γίνεται μία φορά, στο forms1, χωρίς να γράψεις κωδικό πουθενά:

```bash
# forms1, ως chris (με sudo)
sudo /u01/app/oracle/mini-market/api/erp_link.sh --company 1     # η εταιρεία της λογιστικής (χωρίς --company: η λίστα)
lab_update --force mm                                            # το ίδιο και στο k3s και στο DR site
```

Τι κάνει το `erp_link.sh`:
1. Στη βάση του `bank` (`/@BK_DB` του wallet, χωρίς κωδικό) φτιάχνει τον χρήστη `mm_link`, MANAGER. Του δίνει τυχαίο κωδικό, που δεν τον βλέπει και δεν τον γράφει κανείς. Αν ο χρήστης υπάρχει ήδη, του δίνει νέο κωδικό.
2. Γράφει το `/u01/app/oracle/mm-api/gl.properties` (url, user, password, company). Ο κωδικός μπαίνει κρυπτογραφημένος (`enc:…`, AES-256-GCM). Το κλειδί είναι χωριστά, στο `/etc/mm-api/gl.key` (root:oracle, 640), και φτιάχνεται την πρώτη φορά. Το αρχείο το διαβάζει μόνο ο oracle (600). Ούτε το ένα ούτε το άλλο **μπαίνει ποτέ στο git**.
3. Ρωτά το `bank` (`http://192.168.178.211`, ή `--url`) αν δέχεται τον `mm_link`.
4. Κάνει restart το mm-api.

Ξανατρέχει όποτε θέλεις, π.χ. για να αλλάξει ο κωδικός του `mm_link`. Μετά, στις σελίδες του μαγαζιού:
- **«Λογιστικοποίηση»** και **«Ώρες στη μισθοδοσία»:** λειτουργούν. Για να μη σταλούν παλιά παραστατικά και βάρδιες, όρισε πρώτα τις ρυθμίσεις `GL_FROM` και `PY_FROM`.
- **«Χρήστες»:** για όποιον υπάρχει και στο `bank` με το ίδιο όνομα, όρισε «Κωδικός από: Του bank». Από τότε μπαίνει με τον κωδικό του `bank` (ODIGIES_VASI.md §15κ). Ένας διαχειριστής κρατά πάντα κωδικό του μαγαζιού.

Στο PC με Windows, ή χωρίς wallet: ένας ADMIN του `bank` φτιάχνει τον MANAGER από τη σελίδα «Χρήστες» του `bank`. Το `gl.properties` γράφεται με το χέρι, δίπλα στο mm-api (ODIGIES_REST.md).
