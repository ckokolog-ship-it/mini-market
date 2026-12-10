# Η υπηρεσία REST (`api/`, `mm-api.jar`)

Βήμα 7 του πλάνου: τα δεδομένα του mini market ως JSON, για τις σελίδες web (βήμα 8) και το Android της απογραφής (βήμα 9).

- **Τι είναι:** Java 17 ή νεότερη, με τον `HttpServer` του JDK και JDBC (ojdbc11, UCP). Είναι ένα jar, όπως το `propo-api` του PROPO.
- **Η βάση:** συνδέεται με το **wallet** των φορμών, το alias `MM_DB`, οπότε δεν υπάρχει κωδικός σε αρχείο ή σε όρισμα. Ό,τι γράφει περνά από το `MM_CORE` και το `MM_LEDGER`, άρα τα νούμερα είναι τα ίδια με των φορμών και των reports.
- **Login (βήμα 7α):** χρήστες και ρόλοι στη βάση (`MM_AUTH`). Κάθε κλήση θέλει το token του login, εκτός από το `health`.

## Εκκίνηση (Windows)

**Maven δεν χρειάζεται.** Στον φάκελο `api` υπάρχει το **Maven Wrapper** (`mvnw.cmd`), που κατεβάζει μόνο του το Maven την πρώτη φορά. Αρκεί η Java 17 (το JDK που έχεις για τις φόρμες).

1. **Μία φορά, ο πρώτος χρήστης (διαχειριστής).** Από τον φάκελο `db`, με `NLS_LANG=GREEK_GREECE.AL32UTF8`:
   ```bat
   sqlplus mm/<κωδικός>@localhost:1522/FREEPDB1 @CREATE_MM_USER.sql
   ```
   - **Τι ρωτά:** όνομα χρήστη (λατινικά, π.χ. `chris`), ονοματεπώνυμο, ρόλο (`ADMIN`) και κωδικό δύο φορές.
   - **Ο κωδικός:** δεν φαίνεται όταν τον γράφεις, και δεν γράφεται πουθενά. Στη βάση μένει μόνο το hash του. Θέλει τουλάχιστον 10 χαρακτήρες, με γράμματα και ψηφία.
2. **Εκκίνηση.** Από τον φάκελο `api`:
   ```bat
   cd C:\Users\chris\eclipse-workspace\mini-market\api
   powershell -ExecutionPolicy Bypass -File run_api.ps1
   ```
   - **Την πρώτη φορά:** χτίζει το `target\mm-api.jar` με το `mvnw.cmd`, κατεβάζοντας το Maven και τον driver της Oracle (λίγα λεπτά).
   - **Μετά από `git pull`:** `run_api.ps1 -Build` για να ξαναχτιστεί.
   - **Ρυθμίσεις:** θύρα **8300** στα Windows (`-Port` για άλλη)· σταματά με Ctrl+C.
   - **Γιατί 8300:** στο ίδιο PC τρέχουν και άλλες εφαρμογές, και κάθε μία έχει το δικό της εύρος: PROPOApplication 3000,
     8000, 8080–8097· Cafe POS 8100· WheelLab 8200· Mini market **8300**. Στο forms1 (Linux, `install_service.sh`) η θύρα
     μένει **8090**, όπως τη γνωρίζουν τα ταμεία, το Android και τα QR.
3. **Δοκιμή:** στον browser, `http://127.0.0.1:8300/api/health` → `{"status":"ok","db":"ok"}`.

**Από το δίκτυο** (π.χ. τα κινητά της απογραφής): `run_api.ps1 -Bind 0.0.0.0`.
- **Πριν:** το login είναι πια υποχρεωτικό για όλα, εκτός από το `health`.
- **Προσοχή:** είναι απλό HTTP, χωρίς κρυπτογράφηση. Μόνο σε δίκτυο που εμπιστεύεσαι, όπως το WiFi του μαγαζιού ή το Tailscale, και ποτέ ανοιχτό στο Internet.
- **Το firewall των Windows** θα ρωτήσει για τη θύρα.

**Σε άλλο PC** (όχι αυτό με τις φόρμες), χρειάζεται μόνο Java 17. Στον φάκελο του jar:
- αντιγράφεις τον φάκελο `…\forms_domain\config\fmwconfig\forms_wallet` και το `tnsnames.ora` του ίδιου φακέλου (με το `MM_DB`) σε έναν φάκελο, π.χ. `C:\mm_wallet`·
- τρέχεις `run_api.ps1 -TnsAdmin C:\mm_wallet`.

**Προσοχή στο wallet:** όποιος το έχει συνδέεται στη βάση ως `mm`, οπότε φύλαξέ το όπως έναν κωδικό. Στο `tnsnames.ora` το host πρέπει να είναι το όνομα ή η IP του PC της βάσης, όχι `localhost`.

## Χωρίς παράθυρο: Windows service ή Docker

Το `run_api.ps1` τρέχει όσο είναι ανοιχτό το παράθυρό του. Για να τρέχει μόνιμα, υπάρχουν δύο τρόποι, με την ίδια θύρα. Τρέχει **ένας από τους δύο** κάθε φορά.

### Windows service (προτείνεται για το PC του μαγαζιού)

Σε **PowerShell ως διαχειριστής** (δεξί κλικ, «Εκτέλεση ως διαχειριστής»):

```bat
cd C:\Users\chris\eclipse-workspace\mini-market\api
powershell -ExecutionPolicy Bypass -File install_service.ps1
```

- **Τι κάνει:** χτίζει το jar και το αντιγράφει στο `api\service`. Εγκαθιστά το service **«Mini market API»** (`mm-api`, φαίνεται στο `services.msc`) και το ξεκινά. Στο τέλος δείχνει την απάντηση του `/api/health`.
- **Η εκκίνηση:**
  - ξεκινά με τα Windows (λίγο μετά την εκκίνηση), **χωρίς να συνδεθεί κανείς**·
  - αν υπάρχει το service της βάσης `OracleServiceFREE`, περιμένει πρώτα εκείνο·
  - αν πέσει, ξαναξεκινά μόνο του σε 10, 30 και 60 δευτερόλεπτα.
- **Logs:** `api\service\logs\mm-api.out.log` και `mm-api.err.log`. Κρατιούνται 5 αρχεία των 10 MB.
- **Firewall:** με `-Bind 0.0.0.0` (η προεπιλογή εδώ) ανοίγει η θύρα 8300 μόνο για **ιδιωτικό** δίκτυο (κανόνας «mm-api 8300»). Με `-Bind 127.0.0.1` ακούει μόνο το ίδιο το PC.
- **Ο runner:** το service τρέχει μέσω του **WinSW 2.12.0** (MIT, github.com/winsw/winsw). Την πρώτη φορά κατεβαίνει, και αν το SHA-256 του δεν είναι το αναμενόμενο, δεν χρησιμοποιείται.
- **Μετά από `git pull`:** τρέχεις ξανά το ίδιο. Σταματά το service, χτίζει το νέο jar, και το ξεκινά.
- **Οι άλλες εντολές:**
  - `install_service.ps1 -Status`: πώς είναι, και το `/api/health`·
  - `install_service.ps1 -Uninstall`: αφαιρεί το service και τον κανόνα του firewall.
- Τρέχει ως `LocalSystem` και διαβάζει το wallet του domain, όπως το `run_api.ps1`.

### Docker

Με το **Docker Desktop** ανοιχτό:

```bat
cd C:\Users\chris\eclipse-workspace\mini-market\api
powershell -ExecutionPolicy Bypass -File run_docker.ps1
```

- **Τι κάνει:** χτίζει το jar, και το `Dockerfile` του προσθέτει μόνο ένα Java runtime. Ξεκινά το container `mm-api` (`docker-compose.yml`), που ξαναξεκινά μαζί με το Docker.
- **Η βάση:**
  - το wallet του domain μπαίνει στο container μόνο για ανάγνωση·
  - το `tnsnames.ora` του domain αντιγράφεται στο `api\docker\tns`, και ένα `localhost` γίνεται `host.docker.internal` (το PC).
- **Ασφάλεια:** το container τρέχει ως απλός χρήστης (όχι root), και το Docker ελέγχει την υγεία του με το `/api/health`.
- **Οι άλλες εντολές:** `run_docker.ps1 -Logs` (τα logs) και `run_docker.ps1 -Down` (σταμάτημα).
- **Προσοχή:** το Docker Desktop ξεκινά μόνο όταν **συνδεθεί κάποιος στα Windows** (Settings, General, «Start Docker Desktop when you sign in»). Μετά από διακοπή ρεύματος, το mm-api δεν ξεκινά μέχρι να κάνει κάποιος login. Γι' αυτό, για το PC του μαγαζιού, προτείνεται το service.
- Αν τρέχει το service, το `run_docker.ps1` σταματά με μήνυμα: πρώτα `install_service.ps1 -Uninstall`.

## Login και ρόλοι

| Ρόλος | Τι μπορεί |
|---|---|
| `CASHIER` (ταμίας) | είδη, απογραφές (λίστα, σάρωση) |
| `MANAGER` (προϊστάμενος) | και πελάτες, προμηθευτές, καρτέλες, reports, νέα απογραφή, καταχώριση ή ακύρωσή της |
| `ADMIN` (διαχειριστής) | όλα |

1. **Login:** `POST /api/auth/login` με `{"username": "...", "password": "..."}`. Απαντά με `token` (64 χαρακτήρες), `role` και `expires` (σε 12 ώρες). Ένας χρήστης με κωδικό του `bank` (κοινοί χρήστες, ODIGIES_VASI.md §15κ) μπαίνει με τον κωδικό του `bank`: το mm-api ρωτά το `bank` (το `url` του `gl.properties`), και η απάντηση έχει και `"auth": "BANK"`. Λάθος κωδικός: 401. Κλειδωμένος στο `bank`: 423. Το `bank` δεν απαντά ή δεν έχει ρυθμιστεί: 503.
2. **Μετά:** σε κάθε κλήση το header `Authorization: Bearer <token>`.
3. **Τέλος:** `POST /api/auth/logout`, ή αυτόματα μετά από 12 ώρες.
4. **Ποιος είμαι:** `GET /api/auth/me`.

Ασφάλεια:
- **Λάθος κωδικός:** 5 λάθος στη σειρά κλειδώνουν τον λογαριασμό για 15 λεπτά. Το ξεκλείδωμα, από διαχειριστή: `exec mm_auth.unlock('όνομα')` και `commit`.
- **Τέλος συνεδριών:** ένας νέος κωδικός, νέος ρόλος ή απενεργοποίηση τερματίζουν αμέσως όλες τις συνεδρίες του χρήστη.
- **Διαχειριστής:** μένει πάντα τουλάχιστον ένας ενεργός.
- **Τι κρατά η βάση:** τον κωδικό μόνο ως PBKDF2-HMAC-SHA256 (100.000 γύροι, δικό του salt), και το token μόνο ως SHA-256. Το `MM_AUTH_LOG` γράφει κάθε login, αποτυχία και αλλαγή, ποτέ κωδικό.

Από SQL (ως `mm`), μέχρι να υπάρξει φόρμα χρηστών:
```sql
exec mm_auth.set_role('maria', 'MANAGER')
exec mm_auth.set_active('maria', 'N')
exec mm_auth.unlock('maria')
commit;
```
Νέος χρήστης ή νέος κωδικός: `CREATE_MM_USER.sql`, που ρωτά τον κωδικό κρυφά.

## Τα endpoints

Επιστρέφουν JSON σε UTF-8, και όλα θέλουν token (πάνω). Οι ημερομηνίες γράφονται `ΕΕΕΕ-ΜΜ-ΗΗ`. Ένα διάστημα δίνεται με `?from=&to=`, και αν λείπει, είναι από την 1η Ιανουαρίου έως σήμερα.

| Endpoint | Τι δίνει |
|---|---|
| `/api/health` | αν ζει η υπηρεσία και η βάση |
| `/api/items?q=&limit=&offset=` | είδη: κωδικός, barcode, περιγραφή, κατηγορία, τιμές, απόθεμα, ελάχιστο. Το `q` ψάχνει σε περιγραφή, κωδικό ή barcode. Μία σελίδα, έως 500 γραμμές (προεπιλογή 50), και το `total` όλων |
| `/api/items/{barcode ή κωδικός}` | ένα είδος, όπως το βρίσκει το ταμείο, με ΦΠΑ, κόστος, δεσμευμένα, διαθέσιμα και διαθέσιμες κάρτες· `fifo` οι στρώσεις του (FIFO) με ό,τι μένει, `fifo_value`, `fifo_unit`, `fifo_next` |
| `/api/customers?q=`, `/api/customers/{id}` | πελάτες· ένας με το **υπόλοιπό** του, την κάρτα πόντων (`card`), τους πόντους (`points`) και τις τελευταίες κινήσεις τους (`point_moves`) |
| `POST /api/customers/{id}/card` | κάρτα πόντων για έναν πελάτη που δεν έχει (MANAGER) |
| `/api/suppliers?q=`, `/api/suppliers/{id}` | προμηθευτές· ένας με το υπόλοιπό του |
| `/api/ledger/item/{id}`, `/api/ledger/customer/{id}`, `/api/ledger/supplier/{id}` | η **καρτέλα**: τίτλος, «από μεταφορά» (`open`), σύνολα (`debit`, `credit`), γενικό υπόλοιπο (`close`), και οι γραμμές με το προοδευτικό υπόλοιπο. Με `&limit=&offset=`, μία σελίδα κινήσεων: `total` (όλες), `carry_in` (τα σύνολα πριν από την πρώτη γραμμή της σελίδας: «από μεταφορά») και `carry_out` (με την τελευταία: «σε μεταφορά»). Έτσι το `carry_out` μιας σελίδας είναι το `carry_in` της επόμενης |
| `/api/reports/sales` | πωλήσεις ανά ημέρα |
| `/api/reports/vat` | ΦΠΑ ανά μήνα και συντελεστή |
| `/api/reports/z` | Τα κλεισμένα Ζ με τον ΦΠΑ τους ανά συντελεστή (για τα έσοδα–έξοδα· δικαίωμα `REP_VAT`) |
| `/api/reports/min-stock` | είδη κάτω από το ελάχιστο απόθεμα |
| `GET /api/order-suggest?supplier=&days=&cover=&all=Y` | **η πρόταση παραγγελίας** (`ORDER_SUGGEST`). Επιστρέφει `days`, `cover`, `lead` (οι ρυθμίσεις) και `suppliers`. Κάθε στοιχείο του `suppliers` έχει `id`, `name`, `lead_days`, `draft_id` (το πρόχειρο δελτίο παραλαβής, αν υπάρχει), `value` (η αξία της πρότασης στο κόστος) και `rows`. Κάθε γραμμή του `rows` έχει `item_id`, `code`, `name`, `unit`, `cost`, `sold`, `per_day`, `stock`, `min_stock`, `on_order`, `lead_days`, `need`, `suggest`. Με `all=Y` εμφανίζονται και τα είδη που δεν χρειάζονται τίποτα. Λάθος αριθμός ημερών: 400 |
| `GET /api/parts?q=` · `GET /api/parts?car=` · `GET /api/parts/{id}` | **τα ανταλλακτικά και οι κωδικοί τους** (`PARTS`). Επιστρέφει `q`, `found` (`exact`: ο κωδικός, ή το είδος με αυτόν τον κωδικό ή barcode, ή ένας παλιός που αντικαταστάθηκε· `like`: οι κωδικοί που αρχίζουν έτσι και οι ομάδες με αυτό το όνομα· `last`: χωρίς `q`, οι 20 τελευταίες) και `groups`. Κάθε ομάδα έχει `id`, `name`, `note`, `in_stock` (πόσα από τα είδη της έχουν διαθέσιμα) και `codes`. Κάθε κωδικός έχει `id`, `brand`, `code`, `kind` `OE`/`AM`, `note`, `matched`, `replaced_by`, `replaced_by_code`, `item_code`, `item_name`, `price`, `stock`, `available`, `active`, και `warehouses` (`warehouse`, `warehouse_name`, `stock`). Κάθε ομάδα έχει και `cars`, τα οχήματα όπου ταιριάζει (`id`, `make`, `model`, `engine`, `engine_code`, `fuel`, `power_kw`, `year_from`, `year_to`, `note`). Με `car`: `found` `car`, `car` (το όχημα) και `groups` (τα ανταλλακτικά που του ταιριάζουν). Όχημα που δεν υπάρχει: 404 |
| `POST /api/parts/{id}/fit` `{"car", "note"}` · `/{id}/unfit` `{"car"}` | το ανταλλακτικό ταιριάζει, ή δεν ταιριάζει, σε ένα όχημα (`PARTS.EDIT`). Ξανά το ίδιο όχημα: αλλάζει μόνο η σημείωση. Επιστρέφει την ομάδα. Χωρίς `car`: 400 `bad_car` |
| `GET /api/cars?make=&model=&year=` | **τα οχήματα** (`PARTS`). Επιστρέφει `makes` (`make`, `cars`)· με `make`: `models` (`model`, `year_from`, `year_to`, `cars`, με `year_to` 9999 όταν είναι ακόμα σε παραγωγή) και `rows`, τα οχήματα της μάρκας, του μοντέλου (`model`) και του έτους (`year`: όσα το έτος είναι μέσα στα «από–έως» τους). Έτος που δεν είναι αριθμός: 400 `bad_year` |
| `POST /api/cars` `{"id", "make", "model", "engine", "engine_code", "fuel", "power_kw", "year_from", "year_to", "note"}` · `/api/cars/{id}/delete` | νέο όχημα (χωρίς `id`) ή αλλαγή, και διαγραφή (`PARTS.EDIT`). Επιστρέφει το όχημα. Το `fuel` είναι `P` βενζίνη, `D` diesel, `H` υβριδικό, `E` ηλεκτρικό ή `G` αέριο. Λάθη: MM-567 (λείπει μάρκα, μοντέλο ή «από», ή το «έως» είναι πριν από το «από»), MM-568 (υπάρχει ήδη), 400 `bad_year_from` κ.λπ. για αριθμό που δεν είναι ακέραιος |
| `POST /api/parts` `{"name", "note"}` · `/{id}` · `/{id}/delete` · `/{id}/merge` `{"from"}` | νέα ομάδα, αλλαγή, διαγραφή (μαζί με τους κωδικούς της), συγχώνευση: οι κωδικοί της `from` έρχονται σε αυτή (`PARTS.EDIT`). Επιστρέφουν την ομάδα |
| `POST /api/parts/import` `{"csv", "apply"}` | **οι κωδικοί από ένα CSV** (`PARTS.EDIT`, έως 2 MB, έως 5.000 γραμμές). Οι μορφές είναι όπως στη σελίδα· οι στήλες αναγνωρίζονται από τους τίτλους, στα ελληνικά ή στα αγγλικά. Ένα ανταλλακτικό που έχει ήδη γνωστούς κωδικούς μπαίνει στην ομάδα τους, αλλιώς σε νέα. Σε γνωστό κωδικό, το είδος, το είδος καταστήματος και η σημείωση αλλάζουν μόνο όταν δίνονται. Με `apply` `false` (ή χωρίς) δεν γράφεται τίποτα. Επιστρέφει `apply`, `lines`, `groups_new`, `added`, `changed`, `same`, `conflict`, `error` και `rows` (`line`, `group`, `brand`, `code`, `kind`, `status` `NEW_GROUP`/`ADDED`/`CHANGED`/`SAME`/`CONFLICT`/`ERROR`, `message`). Χωρίς τις στήλες: 400 `bad_csv` |
| `POST /api/parts/{id}/codes` `{"brand", "code", "kind", "item", "note"}` · `POST /api/parts/codes/{cid}/item` `{"item"}` · `/replace` `{"by"}` · `/delete` | κωδικός στην ομάδα: η ίδια μάρκα και ο ίδιος κωδικός στην ίδια ομάδα αλλάζει. `item` είναι ο κωδικός ή το barcode του είδους (400 `bad_item` αν δεν υπάρχει). `by` είναι το id του κωδικού που τον αντικατέστησε, ή `null`. Λάθη MM-561 έως MM-566 (`PARTS.EDIT`) |
| `GET /api/fuel` · `GET /api/fuel/pumps` | **τα καύσιμα** (`FUEL`· το δεύτερο και με `POS` ή `PUMPS`, για το ταμείο και τη σελίδα των αντλιών). Το πρώτο επιστρέφει `fuels`, `tanks` και `pumps`, το δεύτερο `pumps` και `tanks`. Κάθε καύσιμο έχει `item_id`, `code`, `name`, `price` (€/L με ΦΠΑ, τρία δεκαδικά), `color`, `sort_no`, `stock`, `active`, `price_from`. Κάθε δεξαμενή έχει `id`, `code`, `name`, `item_id`, `fuel_code`, `fuel`, `color`, `capacity`, `min_level`, `active`, `book` (τα λίτρα στα βιβλία), `pct`, `low` (`Y` κάτω από το ελάχιστο), `dip_at`, `dip_litres`, `water_mm`, `nozzles` (π.χ. `1/1 2/1`). Κάθε αντλία έχει `id`, `pump_no`, `name`, `active`, `state` (`idle`, `flowing`, `due`), `nozzles` (`id`, `nozzle_no`, `tank_id`, `tank`, `item_id`, `code`, `fuel`, `color`, `price`, `totalizer`), `flowing` (`id`, `nozzle_no`, `fuel`, `color`, `price`, `litres`, `amount`, `preset_amount`, `preset_litres`, `started_at`, ή `null`) και `due` (`id`, `nozzle_no`, `fuel`, `color`, `price`, `litres`, `amount`, `state` `D` για πληρωμή ή `R` σε απόδειξη, `ended_at`, `register_id`) |
| `GET /api/fuel/moves?days=30` · `GET /api/fuel/reconcile?days=60&tank=` · `GET /api/fuel/report?from=&to=` | οι παραλαβές (`deliveries`), οι μετρήσεις (`dips`) και οι αλλαγές τιμών (`prices`) των ημερών· η συμφωνία (`rows`: `tank`, `prev_at`, `at`, `opening`, `delivered`, `sold`, `expected`, `measured`, `diff`, `pct`, `water_mm`)· οι πωλήσεις των αντλιών (σήμερα, αν δεν δοθούν ημερομηνίες): `fuels` (`fills`, `litres`, `amount`, `paid`, `due`, `off_litres`, `off_amount`), `nozzles` (ανά αντλία και ακροφύσιο, με τον μετρητή τώρα) και `offs` (οι φυγές) |
| `POST /api/fuel/prices` `{"item_id", "price"}` · `/fuels` `{"item", "price", "color", "sort_no"}` · `/tanks` `{"id", "code", "name", "item_id", "capacity", "min_level", "active"}` · `/pumps` `{"id", "pump_no", "name", "active"}` · `/pumps/{id}/nozzles` `{"nozzle_no", "tank_id"}` | η τιμή ανά λίτρο από τώρα (`FUEL.PRICE`)· ένα είδος σε λίτρα (`item`: ο κωδικός ή το barcode του) γίνεται καύσιμο· δεξαμενή, αντλία (χωρίς `id`: νέα)· το ακροφύσιο μιας αντλίας από μια δεξαμενή (`tank_id` `null`: βγαίνει, αν δεν έδωσε ποτέ) (`FUEL.SETUP`). Λάθη MM-601 έως MM-603 |
| `POST /api/fuel/deliveries` `{"tank_id", "litres", "doc_id", "note"}` · `/dips` `{"tank_id", "litres", "water_mm", "note"}` | παραλαβή σε δεξαμενή (`doc_id`: το δελτίο παραλαβής, προαιρετικά), μέτρηση (`FUEL.STOCK`). Λάθη MM-605, MM-606 |
| `POST /api/fuel/pumps/{id}/start` `{"nozzle_no", "amount" ή "litres", "rate", "target"}` · `/pumps/{id}/stop` · `/fills/{id}/off` `{"note"}` | **η προσομοίωση των αντλιών** (`POS` ή `PUMPS`): ένα αυτοκίνητο στην αντλία (προεπιλογή σε ευρώ ή λίτρα, ή γέμισμα· `rate` λίτρα το δευτερόλεπτο, 0,6 αν δεν δοθεί· `target` τα λίτρα που χωρούν). Επιστρέφει `fill_id` και `pumps`. Το ακροφύσιο κρεμάστηκε τώρα· το αυτοκίνητο έφυγε χωρίς να πληρώσει. Λάθη MM-607 έως MM-610 |
| `POST /api/pos/{ταμείο}/fuel` `{"fill_id"}` | ένας ανεφοδιασμός στην απόδειξη: γραμμή με τα λίτρα του στην τιμή ανά λίτρο. Η γραμμή έχει `fill_id`, και τα λίτρα και η τιμή της δεν αλλάζουν (400 `MM-610`) |
| `GET /api/labels` · `GET /api/labels?codes=A,B` | **οι ετικέτες ραφιού για αλλαγή** (`LABELS`): `rows`, τα είδη με `reason` `NEW`/`PRICE`/`PROMO_START`/`PROMO_END`/`PROMO`. Κάθε γραμμή έχει `item_id`, `code`, `barcode`, `name`, `unit`, `price`, `promo_text`, `promo_price` (με την έκπτωση %), `promo_to`, και τι λέει η ετικέτα: `label_price`, `label_promo_text`, `printed_at`, `printed_by`. Με `codes=`: αυτά τα είδη όπως είναι τώρα, για εκτύπωση |
| `POST /api/labels/printed` `{"codes": [...]}` | οι ετικέτες τους τυπώθηκαν (`LABELS` αλλαγή). Επιστρέφει `printed` και `due` (πόσα μένουν) |
| `POST /api/order-suggest` `{"supplier_id", "lines": [{"item_id", "qty"}]}` · `POST /api/order-suggest/lead` `{"supplier_id", "lead_days"}` | οι ποσότητες προστίθενται στο πρόχειρο δελτίο παραλαβής του προμηθευτή, ή σε νέο. Επιστρέφει `doc_id` και `lines`. Το δεύτερο ορίζει τις ημέρες ως την παράδοση· με `null` ισχύει η ρύθμιση (`ORDER_SUGGEST.ORDER`) |
| `POST /api/docs/from-min-stock` `{"supplier_id"}` | οι παραγγελίες στους προμηθευτές από το ελάχιστο απόθεμα: πρόχειρα δελτία παραλαβής (`mm_core.order_missing`)· `lines` πόσες γραμμές μπήκαν, `drafts` τα πρόχειρα (MANAGER) |
| `GET /api/reports/sco?from=&to=` | τα αυτόματα ταμεία (`REP_SCO`): `rows` ανά κιόσκι (`receipts`, `total`, `avg_basket`, `card`, `cash`, `members`, `points_used`, `alerts`, `help`, `age`, `weight`, `remove_`, `avg_wait`, `max_wait` σε δευτερόλεπτα, `cancels`, `alerts_per_100`), `totals`, `days`, `tills` (τα ταμεία με υπάλληλο: `receipts`, `total`, `avg_basket`, `avg_lines`) |
| `GET /api/reports/profit?from=&to=&method=` | το μικτό κέρδος ανά είδος: `revenue` (καθαρές πωλήσεις), `cost` με τη μέθοδο (`FIFO` ή `LAST`· προεπιλογή η `COST_METHOD`), `cost_fifo`, `cost_last`, `profit`· `stock_diff` οι διαφορές αποθήκης (MANAGER) |
| `GET /api/reports/stock-value?method=` | η αξία της αποθήκης ανά είδος: `value` με τη μέθοδο, `value_fifo`, `value_last`, `unit_cost`, `next_cost`, `last_cost` |
| `POST /api/reports/cost-method` `{"method"}` | η μέθοδος κόστους του συστήματος: `FIFO` ή `LAST` (MANAGER) |
| `POST /api/docs` `{"doc_type": "DEN", "warehouse_id", "to_warehouse_id"}` | ενδοδιακίνηση από αποθήκη σε αποθήκη: οι γραμμές στο κόστος κάθε στρώσης (FIFO), χωρίς ΦΠΑ· το παραστατικό δίνει `warehouse`, `to_warehouse` (MM-194: χωρίς αποθήκη παραλαβής ή η ίδια) |
| `GET /api/warehouses` | οι αποθήκες (κεντρική πρώτη): `code`, `name`, `main`, `active`, και ό,τι έχει η καθεμιά: `items` (είδη με απόθεμα), `value` (FIFO), `registers`· ένα είδος (`/api/items/{…}`) έχει και `warehouses`, το απόθεμά του σε καθεμιά |
| `POST /api/warehouses` `{"code", "name"}`, `POST /api/warehouses/{id}` `{"name", "active"}` | νέα αποθήκη· μετονομασία, ενεργή ή όχι (η κεντρική μένει ενεργή) (MANAGER) |
| `POST /api/pos/{ταμείο}/warehouse` `{"warehouse_id"}` | η αποθήκη του ταμείου (οι πωλήσεις του από εκεί)· όχι όσο γράφεται απόδειξη (MANAGER). Το ταμείο δίνει `warehouse_id`, `warehouse` |
| `POST /api/counts` `{"name", "warehouse_id"}` | νέα απογραφή μιας αποθήκης (χωρίς: η κεντρική)· συγκρίνει και διορθώνει μόνο εκεί |
| `GET /api/reports/stock-value?warehouse=` | η αξία αποθήκης μιας αποθήκης (ο κωδικός της) |
| `GET /api/expiry?days=` | οι λήξεις: όσα έληξαν και όσα λήγουν μέσα σε `days` ημέρες (προεπιλογή `EXPIRY_DAYS`, αλλιώς 7), με όσα μένουν από κάθε παραλαβή (`left_`, FIFO) (MANAGER) |
| `POST /api/expiry/withdraw` `{"fifo_id", "qty"}` ή `{"line_id", "qty"}` | απόσυρση από το απόθεμα **αυτής της στρώσης** (όχι της παλιότερης), στην αποθήκη της (`qty`: προεπιλογή όσα μένουν). Δέχεται και στρώση παρτίδας χωρίς λήξη (ανάκληση). Η αιτιολογία της κίνησης: «Απόσυρση: λήξη … παρτίδα …» ή «Ανάκληση: παρτίδα …» |
| `GET /api/lots?q=` · `GET /api/lots?lot=` | **οι παρτίδες** (`EXPIRY`). Με `q`: οι παρτίδες που αρχίζουν έτσι (`lot`, `code`, `name`, `left_`, `expires`, `last_in`, έως 50). Με `lot`: `rows`, πού είναι (κάθε στρώση: `fifo_id`, αποθήκη, `expires`, `qty`, `left_`, η παραλαβή ή η ενδοδιακίνηση που την έφερε, `supplier`), και `out`, πού πήγε (κάθε παραστατικό: `doc_type`, `doc_no`, `doc_date`, `status`, `customer`, `qty`, η αποθήκη από την οποία βγήκε) |
| `POST /api/docs/{id}/lines` · `/lines/{line}` με `"lot"` | η παρτίδα μιας γραμμής παραλαβής (DPA, TAD, πρόχειρο)· `""` ή `null`: καμία. Γράφεται με κεφαλαία, έως 40 χαρακτήρες (MM-192) |
| `GET /api/dash` | ο πίνακας του ιδιοκτήτη (`DASH`): `now`, `today` (`total`, `receipts`, `avg_receipt`, `week` και `week_receipts` την ίδια ώρα πριν από μία εβδομάδα, `week_day` όλη εκείνη η μέρα), `hours` (0-23: `today`, `week`), `channels` (`POS`, `SCO`, `OFFICE`: `docs`, `total`), `kiosks` (`kiosks`, `busy`, `off`, `alerts`, `longest` σε δευτερόλεπτα), `orders` (`online_new`, `open_now`, `to_confirm`), `top` (5 είδη: `qty`, `total`), `attention` (`min_stock`, `expired`, `expiring`, `mydata_waiting`, `mydata_failed`, `old_z`, `backup`) |
| `GET /api/chart?days=&to=` | το γράφημα πωλήσεων (7 έως 364 ημέρες, έως μια ημέρα· προεπιλογή 30 έως σήμερα): `days` (ανά ημέρα: `total`, `receipts`, `last_year` την ίδια μέρα της εβδομάδας πέρσι), `hours` (0-23: αποδείξεις λιανικής και ποσό), `sums` (`total`, `last_year`, `receipts`, `avg_receipt`) (MANAGER) |
| `GET /api/day?date=` | η σύνοψη μιας ημέρας (προεπιλογή σήμερα): `zs` τα Ζ των ταμείων, `sales`, `vat` ανά συντελεστή, `top` τα 10 είδη, `scratch` (δελτία, κέρδη), `orders`, `mydata` (`day` ανά κατάσταση, `waiting`, `failed`), `min_stock`, `backup` (MANAGER) |
| `GET /api/scratch` | τα σκρατς: οι εκδόσεις (είδος, δελτία ανά πακέτο, διαθέσιμα), τα πακέτα (δελτία, πουλημένα, μένουν), τα κέρδη ανά ημέρα (MANAGER) |
| `POST /api/scratch/games` `{"game", "code", "pack_size"}` | μια έκδοση (4 ψηφία) και το είδος της (με serials) |
| `POST /api/scratch/packs` `{"code", "count"}` | φόρτωση πακέτου: το barcode ενός δελτίου (14 ψηφία) ή έκδοση και πακέτο (11)· `loaded`: πόσα δελτία |
| `POST /api/scratch/returns` `{"code"}` | επιστροφή των απούλητων δελτίων ενός πακέτου (άκυρα, έξω από το απόθεμα)· `returned`: πόσα |
| `POST /api/pos/{ταμείο}/prize` `{"amount", "ticket"}` | κέρδος σκρατς από το συρτάρι (CASHIER)· η σάρωση ενός πουλημένου δελτίου στο `scan`: 409 `sold`, με την απόδειξη |
| `/api/backup` | το τελευταίο backup (`db/backup.ps1`): `state` (`OK`, `OLD` πάνω από 2 μέρες, `FAILED`, `NEVER`), `days`, `ok_at`, `ok_file`, `failed_at`, `error` (MANAGER) |
| `GET /api/monitor` | οι υπηρεσίες (`MONITOR`): `every`, `targets` (`code`, `name`, `url`, `kind` `HEALTH`/`HTTP`, `active`, `state` `UP`/`DOWN`, `since`, `secs`, `checked_at`, `ms`, `http`, `error`, `checked_by`), `events` (οι 30 τελευταίες αλλαγές), `backup` |
| `GET /api/monitor/down` | μόνο όσες είναι εκτός (`code`, `name`, `since`, `error`): η κόκκινη γραμμή των σελίδων |
| `POST /api/monitor/check` | όλες ρωτιούνται τώρα· η απάντηση όπως το `GET /api/monitor` |
| `POST /api/monitor` `{"code", "name", "url", "kind", "sort_no", "active"}` | νέα ή αλλαγή (`MONITOR.EDIT`)· MM-401 έως MM-404 |
| `POST /api/monitor/{code}/delete` | αφαίρεση (`MONITOR.EDIT`) |
| `GET /api/notify` | οι ειδοποιήσεις εκτός σελίδας (`MONITOR`): `channels` (`code`, `name`, `kind` `NTFY`/`WEBHOOK`, `url`, `events`, `active`), `outbox` (οι 30 τελευταίες: `channel`, `at`, `event`, `title`, `body`, `status` `P`/`S`/`F`, `tries`, `sent_at`, `error`) |
| `POST /api/notify` `{"code", "name", "kind", "url", "events", "active"}` | νέο κανάλι ή αλλαγή (`MONITOR.EDIT`)· `events` πίνακας από `DOWN`, `UP`, `BACKUP`· MM-541 έως MM-544 |
| `POST /api/notify/send` · `/{code}/test` · `/{code}/delete` | αποστολή όσων περιμένουν τώρα· μια δοκιμή στο κανάλι, αμέσως (404 αν δεν υπάρχει ή είναι ανενεργό)· αφαίρεση (`MONITOR.EDIT`). Επιστρέφουν ό,τι το `GET` |
| `/api/reports/trial-items`, `trial-customers`, `trial-suppliers` `?from=&to=&all=1` | τα ισοζύγια: `rows` (`id`, `code`, `name`, `unit`, `open_bal`, `debit`, `credit`, `close_bal`) και `totals`· χωρίς `all=1` μόνο όσα έχουν κάτι |
| `GET /api/counts`, `GET /api/counts/{id}` | οι απογραφές (ανοιχτές και των 90 ημερών)· μία με τις γραμμές της (μετρήθηκαν, σύστημα, διαφορά, συσκευή) |
| `POST /api/counts` `{"name": "..."}` | νέα απογραφή (MANAGER) |
| `POST /api/counts/{id}/scan` `{"code", "qty", "mode", "device"}` | σάρωση από κινητό: barcode ή κωδικός, ποσότητα (1), `ADD` (προσθέτει) ή `SET` (ορίζει), συσκευή (αλλιώς ο χρήστης) |
| `POST /api/counts/{id}/post`, `.../cancel` | καταχώριση στο απόθεμα, ή ακύρωση (MANAGER) |
| `GET /api/pos` | **το ταμείο:** τα ταμεία, το καθένα με το ανοιχτό Ζ του (ή κανένα) |
| `GET /api/pos/{ταμείο}` | ένα ταμείο (π.χ. `T1`): το Ζ του (αποδείξεις, μετρητά, κάρτα, και τι έχει το συρτάρι), η απόδειξη που είναι ανοιχτή με τις γραμμές της, και οι 5 τελευταίες αποδείξεις. Όλα τα `POST` πιο κάτω επιστρέφουν το ίδιο |
| `POST /api/pos/{ταμείο}/open` `{"cash"}`, `.../close` | άνοιγμα Ζ με τα μετρητά του συρταριού· κλείσιμο Ζ, με τα σύνολά του στο `closed` |
| `POST /api/pos/{ταμείο}/cash` `{"amount", "note"}` | μετρητά που μπαίνουν (+) ή βγαίνουν (−) από το συρτάρι, με αιτιολογία |
| `POST /api/pos/{ταμείο}/scan` `{"code", "qty"}` | barcode ή κωδικός, με ποσότητα. Μια κάρτα κινητής μπαίνει μία φορά, η παλαιότερη· με serial, μπαίνει αυτή η κάρτα. Η πρώτη σάρωση ανοίγει την απόδειξη. Με κλειστό Ζ: 409 |
| `POST /api/pos/{ταμείο}/lines/{id}` `{"qty"}` | νέα ποσότητα μιας γραμμής· με 0 η γραμμή σβήνει |
| `GET /api/pos/{ταμείο}/receipt/{id}` | μια απόδειξη του ταμείου για εκτύπωση: επικεφαλίδα και υποσέλιδο, γραμμές, ΦΠΑ ανά συντελεστή, και οι κάρτες με το PIN τους, αν πουλήθηκαν σήμερα (στο `MM_PIN_LOG` με τον χρήστη της σύνδεσης) |
| `GET /api/pos/settings`, `POST /api/pos/settings` `{"header", "footer"}` | η επικεφαλίδα και το υποσέλιδο των αποδείξεων (`MM_SETTING`)· η αλλαγή: MANAGER |
| `POST /api/pos/{ταμείο}/void` | σβήνει την ανοιχτή απόδειξη (αν ήταν από παραγγελία, η παραγγελία ξαναείναι ανοιχτή) |
| `POST /api/pos/{ταμείο}/order` `{"id"}` | μια παραγγελία, όλη, στην απόδειξη. Αν υπάρχει άλλη απόδειξη με είδη: 409. Η απόδειξη δείχνει `deposit` και `due` (το πληρωτέο) |
| `POST /api/pos/{ταμείο}/customer` `{"code"}` | ο πελάτης της απόδειξης: η κάρτα του (και μια σάρωσή της στο `/scan`) ή το τηλέφωνό του· κενό: χωρίς πελάτη. Η απόδειξη δίνει `customer` (`card`, `points`, `earn`: όσους θα πάρει), `points_used`, `disc_amount` |
| `POST /api/pos/{ταμείο}/customer/new` `{"name", "phone"}` | νέος πελάτης με κάρτα πόντων, στην απόδειξη |
| `POST /api/pos/{ταμείο}/points` `{"points"}` | εξαργύρωση πόντων ως έκπτωση στην απόδειξη (0: καμία)· MM-191 κάτω από το ελάχιστο ή πάνω από όσους έχει ή από το ποσό. Το ταμείο δίνει και `points` (`per_euro`, `value`, `min`) |
| `GET /api/doc-types` | τα είδη παραστατικών, με το τι κάνει το καθένα (MANAGER, όπως και τα παρακάτω του γραφείου) |
| `GET /api/docs?type=&status=&q=&limit=&offset=`, `GET /api/docs/{id}` | τα παραστατικά εκτός από τις αποδείξεις, σε σελίδες· ένα με τις γραμμές του, και για τιμολόγιο τα δελτία του (`notes_in`), για δελτίο το τιμολόγιό του (`invoice_text`) |
| `GET /api/docs/notes?type=&customer_id=&supplier_id=` | τα καταχωρημένα δελτία χωρίς τιμολόγιο |
| `POST /api/docs` `{"doc_type", "customer_id" ή "supplier_id", "payment", "doc_date"}` ή `{"from_note", "doc_date"}` | νέο πρόχειρο· ή το πρόχειρο τιμολόγιο ενός δελτίου |
| `POST /api/docs/{id}/lines` `{"code", "qty", "price", "discount", "expires"}`, `.../lines/{line}` `{"qty", ..., "expires"}` | γραμμή (σε πώληση, κάρτες με serials: οι παλαιότερες)· αλλαγή, με `qty` 0 σβήνει· `expires` (YYYY-MM-DD, κενό: καμία): η ημερομηνία λήξης μιας γραμμής παραλαβής (DPA, TAD) |
| `POST /api/docs/{id}/notes` `{"note_id"}` | κι άλλο δελτίο στο πρόχειρο τιμολόγιο |
| `POST /api/docs/{id}/post`, `.../cancel`, `.../delete`, `.../credit` | καταχώριση, ακύρωση, σβήσιμο πρόχειρου, επιστροφή (πρόχειρο δελτίο επιστροφής) |
| `GET /api/payments?kind=R\|P&q=`, `POST /api/payments` `{"kind", "partner_id", "amount", "method", "pay_date", "notes", "register", "bank_account"}`, `POST /api/payments/{id}/cancel` | εισπράξεις (R) και πληρωμές (P): η λίστα, νέα, ακύρωση. Με έμβασμα: κίνηση στον λογαριασμό `bank_account` (αλλιώς στον προεπιλεγμένο) |
| `GET /api/bank` | οι λογαριασμοί τράπεζας (`BANK`): `rows` (`code`, `name`, `bank`, `iban`, `active`, `balance` σήμερα, `last_move`), `default` (ο προεπιλεγμένος), `unattached` (εμβάσματα χωρίς λογαριασμό: `n`, `amount`) |
| `GET /api/bank/{code}?from=&to=` | η καρτέλα ενός λογαριασμού: `open` (από μεταφορά: οι κινήσεις πριν από το `from`), `rows` (`move_date`, `kind`, `amount` με πρόσημο, `balance` μετά από κάθε μία, `status`, `partner`, `register`), `in`, `out`, `close` (σε μεταφορά) |
| `POST /api/bank` `{"code", "name", "bank", "iban", "active", "sort_no"}` | νέος λογαριασμός ή αλλαγή (`BANK.ACCOUNTS`)· MM-501, MM-502 (IBAN λάθος), MM-512 (IBAN άλλου λογαριασμού) |
| `POST /api/bank/{code}/open` `{"amount", "date"}` · `POST /api/bank/{code}/attach` `{"from"}` | το αρχικό υπόλοιπο (μία φορά, MM-503)· τα εμβάσματα χωρίς λογαριασμό από μια ημέρα και μετά σε αυτόν (`BANK.ACCOUNTS`) |
| `POST /api/bank/{code}/moves` `{"kind": "FEE\|INTEREST\|OTHER", "amount", "date", "note"}` | έξοδα τράπεζας (πάντα έξοδος), τόκοι (πάντα είσοδος), άλλη (με το πρόσημό της) (`BANK.MOVE`) |
| `POST /api/bank/{code}/deposit` · `/withdraw` `{"amount", "register", "date", "note"}` | κατάθεση ή ανάληψη μετρητών· με `register`: και κίνηση στο ανοιχτό Ζ του (MM-505 χωρίς) |
| `POST /api/bank/{code}/transfer` `{"to", "amount", "date", "note"}` · `POST /api/bank-moves/{id}/cancel` | μεταφορά σε άλλο λογαριασμό (δύο κινήσεις)· ακύρωση κίνησης (η μεταφορά και οι δύο· η είσπραξη/πληρωμή μόνο από τις εισπράξεις, MM-508) |
| `GET /api/bank/{code}/reconcile?from=&to=` | **η συμφωνία με την τράπεζα** (`BANK`). Από προεπιλογή τις τελευταίες 90 ημέρες. Επιστρέφει: `lines` (οι γραμμές του αντιγράφου: `line_date`, `amount`, `descr`, `ref`, `status` N/M/I, `matched_by` (`auto` όταν ταίριαξαν μόνες τους), και όταν ταίριαξαν η κίνηση εδώ: `move_date`, `move_kind`, `partner`), `moves` (κινήσεις εδώ που δεν είναι στο αντίγραφο, χωρίς το αρχικό υπόλοιπο), `imports` (οι τελευταίες 10 εισαγωγές), `open_lines`. Στην καρτέλα του λογαριασμού, `matched` = `Y` στις κινήσεις που είναι στο αντίγραφο |
| `POST /api/bank/{code}/import` `{"csv", "file_name"}` | ένα αντίγραφο κίνησης σε CSV, ως 2 MB (`BANK.RECONCILE`). Βρίσκει τις στήλες από τον τίτλο τους, στα ελληνικά ή στα αγγλικά: Ημερομηνία/Date, Ποσό/Amount (ή Χρέωση και Πίστωση/Debit και Credit, ή στήλη Χ/Π), Περιγραφή/Αιτιολογία/Description, Αναφορά/Reference. Δέχεται ως διαχωριστικό `;`, `,` ή tab. Προσπερνά τις γραμμές πριν από τους τίτλους και τις γραμμές χωρίς ημερομηνία. Επιστρέφει `added`, `already` (ήδη από παλιότερη εισαγωγή), `matched` (ταίριαξαν μόνες τους), `bad` (ως 20 λάθος γραμμές: `line`, `error`), `bad_count`, `from`, `to`. Χωρίς τις στήλες αυτές: 400 `bad_csv` |
| `POST /api/bank/{code}/auto-match` `{"days"}` | αυτόματο ταίριασμα (`BANK.RECONCILE`): ίδιο ποσό, η πιο κοντινή ημέρα |
| `POST /api/bank-stmt/{id}/match` `{"move"}` · `/unmatch` · `/ignore` · `/restore` | ταίριασμα με το χέρι (MM-513 άλλο ποσό, MM-514 έχει ήδη ταιριάξει)· ξεταίριασμα· αγνόηση και επαναφορά (`BANK.RECONCILE`) |
| `POST /api/bank-stmt/{id}/move` `{"kind": "FEE\|INTEREST\|OTHER"}` · `/payment` `{"partner_id"}` | η γραμμή γίνεται νέα κίνηση, ή είσπραξη από πελάτη (+) ή πληρωμή σε προμηθευτή (−) με έμβασμα (χρειάζεται και `PAYMENTS.CREATE`)· και ταιριάζει αμέσως. Επιστρέφει `move` |
| `GET /api/shifts` | οι βάρδιες (`SHIFTS`). Επιστρέφει `registers` (τα ταμεία με ανοιχτό Ζ: `register`, `z_no`, και αν έχουν βάρδια `shift_id`, `username`, `started_at`, `start_cash`, `expected_cash`) και `mine` (οι τελευταίες 10 βάρδιες του χρήστη) |
| `POST /api/shifts/{register}/start` `{"start_cash"}` · `/end` `{"end_cash", "note"}` | έναρξη (`SHIFTS.START`; MM-531 χωρίς ανοιχτό Ζ, MM-532 υπάρχει ήδη ανοιχτή βάρδια) και τέλος βάρδιας (MM-533 χωρίς ανοιχτή). Βάρδια άλλου χρήστη κλείνει μόνο με `SHIFTS.END_ANY`. Με `end_cash` `null` η βάρδια κλείνει χωρίς μέτρημα. Επιστρέφει τη γραμμή της αναφοράς, με `expected_cash` και `difference` |
| `GET /api/reports/shifts?from=&to=&user=` | οι βάρδιες ενός διαστήματος (`REP_SHIFTS`): `rows` (μία ανά βάρδια) και `cashiers` (σύνολα ανά ταμία: `shifts`, `hours`, `docs`, `total`, `basket`, `per_hour`, `difference`, `not_counted`) |
| `GET /api/reports/year-end?year=` | η αλλαγή χρόνου (`YEAR_END`): `bank` (ανά λογαριασμό `open_year`, `in_year`, `out_year`, `close_year` 31/12, `open_next` 1/1) και `partners` (`C` πελάτες, `S` προμηθευτές: τα ίδια, από τα σύνολα των μηνών)· πάντα `close_year` = `open_next` |
| `GET /api/orders?status=O\|D\|C\|all&q=`, `GET /api/orders/{id}` | **οι παραγγελίες** (από προεπιλογή οι ανοιχτές)· μία με τις γραμμές της: ποσότητα, τιμή, τι μαζεύτηκε (`picked`), διαθέσιμα |
| `POST /api/orders` `{"name", "phone", "pickup_date", "notes", "customer_id"}` | νέα παραγγελία· ποιος την έγραψε κρατιέται από το login |
| `POST /api/orders/{id}/lines` `{"code", "qty", "mode"}` | είδος με barcode ή κωδικό: `ADD` (προσθέτει, προεπιλογή) ή `SET` (ορίζει, 0 = βγαίνει) |
| `POST /api/orders/{id}/pick` `{"item_id", "qty"}`, `.../ready` `{"ready"}` | τι μαζεύτηκε από μια γραμμή· «έτοιμη» (όλα μαζεύτηκαν) ή όχι |
| `POST /api/orders/{id}/cancel` `{"register"}` | ακύρωση· αν έχει προκαταβολή, επιστρέφεται από αυτό το ταμείο |
| `POST /api/orders/{id}/note` | δελτίο αποστολής (με πίστωση) για παραγγελία πελάτη χονδρικής, καταχωρημένο (MANAGER) |
| `GET /api/orders/new` | οι online παραγγελίες που περιμένουν επιβεβαίωση: `count`, `last_id`, `last_name` (η ειδοποίηση των σελίδων) |
| `POST /api/orders/{id}/confirm` | online παραγγελία πελάτη (`source` = `O`): επιβεβαιώθηκε με τηλέφωνο (`confirmed_at`) |
| `POST /api/pos/{ταμείο}/pay` `{"payment": "CASH" ή "CARD", "given"}` | καταχώριση: ο αριθμός, το σύνολο και τα ρέστα στο `paid`. Αν τα χρήματα που δόθηκαν δεν φτάνουν, απαντά 400 και δεν καταχωρίζεται τίποτα |

**Τα αυτόματα ταμεία** (`Sco.java`, οι κανόνες στο πακέτο `MM_SCO`). Το κιόσκι (`/web/sco.html`): δικαίωμα `POS` και ταμείο του χρήστη (`mm_auth.may_use`), μόνο ταμείο με `kind = 'SCO'` (αλλιώς 404). Ο υπάλληλος: `SCO_MONITOR`, τα κιόσκια της αποθήκης του (χωρίς αποθήκη: όλα).

| Endpoint | Τι |
|---|---|
| `GET /api/sco` | η οθόνη του υπαλλήλου: `kiosks` (κατάσταση `IDLE`/`BUSY`/`OFF`, `alert` `HELP`/`AGE`/`WEIGHT`/`REMOVE` με `alert_text` και `alert_secs`, πελάτης, καλάθι με τις 4 τελευταίες γραμμές, Ζ, αποδείξεις και σύνολο της ημέρας, `sim`), `day` (αποδείξεις, σύνολο, μέσο καλάθι, κάρτα, μετρητά, ειδοποιήσεις), `events` (οι 30 τελευταίες κινήσεις, με `doc_id` στις πληρωμές), `sim` (η ρύθμιση `SCO_SIM`) |
| `POST /api/sco/sim` `{"on": "Y" ή "N"}` | η προσομοίωση πελατών για όλα (`SCO_MONITOR.SIM`) |
| `POST /api/sco/{κιόσκι}/clear` `{"note"}` | έγκριση της ειδοποίησης (`SCO_MONITOR.CLEAR`· `MM-311` χωρίς ειδοποίηση)· η ηλικία μία φορά για το καλάθι |
| `POST /api/sco/{κιόσκι}/void` | ακύρωση του καλαθιού από τον υπάλληλο (`SCO_MONITOR.CLEAR`) |
| `POST /api/sco/{κιόσκι}/power` `{"on": "Y" ή "N"}` | άνοιγμα ή κλείσιμο του κιοσκιού (`SCO_MONITOR.POWER`· `MM-312` με πελάτη) |
| `POST /api/sco/{κιόσκι}/sim` `{"sim": "Y" ή "N"}` | το κιόσκι στην προσομοίωση ή σε ανθρώπους (`SCO_MONITOR.SIM`) |
| `POST /api/sco/{κιόσκι}/close-z` | κλείσιμο του Ζ του κιοσκιού (`POS.CLOSE_Z`· 409 με πελάτη) |
| `GET /api/sco/{κιόσκι}` | το κιόσκι: κατάσταση, ειδοποίηση, `lines` (με `weight_g`), `total`, `expected_g` (τι πρέπει να ζυγίζει), `unknown_n` (τεμάχια χωρίς βάρος), `scale_g` (τι διάβασε η ζυγαριά) |
| `POST /api/sco/{κιόσκι}/scan` `{"code", "qty"}` | ένα είδος στο καλάθι (το πρώτο: νέα απόδειξη, και Ζ αν δεν έχει). `MM-304` όσο περιμένει υπάλληλο, `MM-305` ποσότητα εκτός 1-99, `MM-306` άγνωστος κωδικός, `MM-307` είδος με serial ή επιλογές, `MM-303` κλειστό. Είδος σε κιλά: `qty` τα κιλά της ζυγαριάς (`MM-314` «Ζυγίστε» χωρίς `qty`, `MM-315` εκτός 0,005-30). Είδος με `age_check`: ειδοποίηση |
| `POST /api/sco/{κιόσκι}/points` `{"points"}` | οι πόντοι του πελάτη της κάρτας ως έκπτωση (0: χωρίς)· οι κανόνες του ταμείου (`MM-191`). Η κάρτα μπαίνει με το `scan`, και το κιόσκι δίνει `member` (μικρό όνομα, πόντοι, `earn`, `value`, `min`) και `points_used`· η πληρωμή `paid.points_earned`, `paid.points_now` |
| `POST /api/sco/{κιόσκι}/weigh` `{"grams"}` | τι διαβάζει η ζυγαριά της σακούλας: πέρα από την ανοχή, ειδοποίηση `WEIGHT` (`MM-316` εκτός 0-100000) |
| `POST /api/sco/{κιόσκι}/remove` `{"line_id"}` | ένα είδος έξω από το καλάθι, με ειδοποίηση `REMOVE` (`MM-308` γραμμή άλλου) |
| `POST /api/sco/{κιόσκι}/help` | ο πελάτης καλεί τον υπάλληλο |
| `POST /api/sco/{κιόσκι}/pay` `{"payment": "CARD" ή "CASH"}` | πληρωμή: η απόδειξη καταχωρείται, στο `paid` (`id`, `doc_no`, `payment`, `total`). `MM-309` άδειο καλάθι, `MM-304` ειδοποίηση |
| `POST /api/sco/{κιόσκι}/cancel` | ο πελάτης ακυρώνει το καλάθι |
| `GET /api/sco/{κιόσκι}/receipt/{id}` | μια απόδειξη του κιοσκιού για εκτύπωση (όπως του ταμείου) |

Ένα κιόσκι με προσομοίωση δεν δέχεται σάρωση, πληρωμή ή ακύρωση από ανθρώπους (409 `simulated`). Η προσομοίωση τρέχει στο mm-api κάθε `MM_SCO_SIM_EVERY` δευτερόλεπτα όσο η ρύθμιση `SCO_SIM` είναι `Y`. Κάθε κιόσκι κλειδώνεται (`skip locked`), οπότε δύο mm-api (k3s) δεν κινούν ποτέ το ίδιο.

**Η σελίδα των πελατών, χωρίς login** (`/shop/`, [ODIGIES_WEB.md](ODIGIES_WEB.md)):

| Endpoint | Τι |
|---|---|
| `GET /api/shop/info` | το όνομα του μαγαζιού (η πρώτη γραμμή της κεφαλίδας των αποδείξεων) |
| `GET /api/shop/categories` | οι κατηγορίες που έχουν είδη |
| `GET /api/shop/items?q=&category=&limit=&offset=` | `code`, `name`, `category`, `unit`, `price`, `available` (`Y`/`N`): μόνο ενεργά είδη με τιμή, χωρίς serial· όχι κόστος, όχι απόθεμα |
| `POST /api/shop/orders` `{"name", "phone", "notes", "lines": [{"code", "qty"}]}` | νέα παραγγελία για σήμερα: απαντά με τον κωδικό της (`token`, 48 χαρακτήρες) και την κατάστασή της. Έως 40 γραμμές, ποσότητα έως 99, 3 ανοιχτές ανά τηλέφωνο (`MM-188`), `MM_SHOP_ORDERS` αποστολές ανά διεύθυνση στα 10 λεπτά (429 `too_many`) |
| `GET /api/shop/orders/{token}` | `state`: `sent`, `confirmed`, `ready`, `delivered`, `cancelled`· οι γραμμές και το σύνολο |
| `POST /api/shop/orders/{token}/cancel` | ακύρωση από τον πελάτη, μόνο πριν από την επιβεβαίωση (`MM-188`) |

**Οι διανομές** (`Deliveries.java`, [ODIGIES_DIANOMES.md](ODIGIES_DIANOMES.md)):

| Endpoint | Τι |
|---|---|
| `POST /api/orders/{id}/delivery` `{"address", "lat", "lon", "from", "to"}` | η παραγγελία για παράδοση: διεύθυνση, το σημείο της στον χάρτη, διάστημα ωρών (`"18:00"`, `"20:00"`, και τα δύο ή κανένα). Κενή διεύθυνση: παραλαβή από το μαγαζί |
| `GET /api/deliveries?date=` | μια ημέρα (προεπιλογή σήμερα): `runs` τα δρομολόγια με τις στάσεις τους με τη σειρά, `pending` οι παραγγελίες για παράδοση που δεν είναι σε δρομολόγιο (`failed_note`: γιατί δεν παραδόθηκε την προηγούμενη φορά), `vehicles` |
| `GET /api/deliveries/runs/{id}`, `GET /api/deliveries/vehicles` | ένα δρομολόγιο· τα αυτοκίνητα |
| `POST /api/deliveries/vehicles` `{"name", "plate", "driver", "capacity", "active"}`, `.../vehicles/{id}` | νέο αυτοκίνητο, ή αλλαγή: ο οδηγός (χρήστης του μαγαζιού), πόσες παραγγελίες παίρνει ένα δρομολόγιο (`DELIVERIES.VEHICLES`) |
| `POST /api/deliveries/runs` `{"vehicle_id", "date"}` | νέο δρομολόγιο ενός αυτοκινήτου, για σήμερα ή αργότερα |
| `POST /api/deliveries/runs/{id}/stops` `{"order_id"}` | μια παραγγελία της ίδιας ημέρας στο δρομολόγιο, τελευταία στάση |
| `POST /api/deliveries/runs/{id}/order` `{"stops": [ids], "km", "minutes", "etas": {"id": "YYYY-MM-DDTHH:MI"}}` | η σειρά των στάσεων (η διαδρομή), το μήκος και ο χρόνος της, η ώρα άφιξης σε κάθε στάση |
| `POST /api/deliveries/runs/{id}/start`, `.../cancel`, `POST /api/deliveries/stops/{id}/delete` | στον δρόμο· διαγραφή δρομολογίου (μόνο πριν ξεκινήσει)· μια στάση έξω |
| `POST /api/deliveries/stops/{id}` `{"status": "D" ή "F", "note"}` | παραδόθηκε, ή όχι (με σημείωση γιατί): από το μαγαζί, για τον οδηγό |
| `POST /api/deliveries/plan` `{"date"}` | **η βέλτιστη διαδρομή** μιας ημέρας (VROOM): οι παραγγελίες στα δρομολόγια που σχεδιάζονται, η σειρά, η άφιξη, τα km· `unassigned` όσες δεν χωρούν, και η ημέρα όπως το `GET /api/deliveries` |
| `POST /api/deliveries/routing` `{"lat", "lon", "start", "service"}` | η αφετηρία (το μαγαζί), η ώρα έναρξης, τα λεπτά σε κάθε στάση (`DELIVERIES.VEHICLES`, `MM-206`)· στο `GET /api/deliveries`: `routing` |
| `POST /api/deliveries/runs/{id}/position` `{"lat", "lon"}`, `POST /api/driver/runs/{id}/position` | πού είναι τώρα το αυτοκίνητο ενός δρομολογίου στον δρόμο: το μαγαζί (προσομοίωση), ο οδηγός (το GPS του κινητού, μόνο τα δικά του)· στα δρομολόγια: `pos_lat`, `pos_lon`, `pos_at` |
| `GET /api/track/{token}` | **χωρίς login:** πού είναι μια παράδοση, για τον πελάτη της (η σελίδα `/track/#<token>`): `state` (`waiting`, `on_the_way`, `next`, `delivered`, `failed`, `cancelled`), `before` (στάσεις πριν), `eta`, `vehicle` (όσο είναι στον δρόμο), `dest`, το μικρό όνομα. Το `track_token` της παραγγελίας δίνεται με τη διεύθυνσή της |
| `GET /api/geocode?q=` | μια διεύθυνση στο σημείο της: έως 5 `{name, lat, lon}` στην Ελλάδα, από το Nominatim του OpenStreetMap μέσω του server (`ORDERS` ή `DELIVERIES`) |
| `GET /api/driver` | **το κινητό του οδηγού** (ρόλος `DRIVER`): τα δρομολόγια της ημέρας των αυτοκινήτων του, οι στάσεις με διεύθυνση, σημείο, τηλέφωνο, διάστημα, σύνολο |
| `POST /api/driver/runs/{id}/start`, `POST /api/driver/stops/{id}` `{"status", "note"}` | ο οδηγός ξεκινά το δρομολόγιό του, σημειώνει μια στάση· μόνο τα δικά του (`MM-205`). Με την τελευταία στάση το δρομολόγιο τελειώνει |

Παραδείγματα, από PowerShell:
```powershell
$t = (Invoke-RestMethod -Method Post http://127.0.0.1:8300/api/auth/login -ContentType 'application/json' `
      -Body (@{ username = 'chris'; password = (Read-Host 'Κωδικός') } | ConvertTo-Json)).token
Invoke-RestMethod http://127.0.0.1:8300/api/items?q=ψωμί -Headers @{ Authorization = "Bearer $t" }
```
Ο κωδικός ζητείται με το `Read-Host`, για να μη μείνει γραμμένος σε script ή στο ιστορικό.

Οι διευθύνσεις (με το token):
```
http://127.0.0.1:8300/api/items?q=ψωμί
http://127.0.0.1:8300/api/items/2000000000015
http://127.0.0.1:8300/api/ledger/customer/2?from=2026-01-01
http://127.0.0.1:8300/api/reports/vat?from=2026-10-01&to=2026-10-31
```

## myDATA της ΑΑΔΕ

Τα **τιμολόγια πώλησης** (TPY, TDA: τύπος **1.1**) και τα **πιστωτικά πώλησης** (PPY: **5.1** όταν το τιμολόγιο που πιστώνει έχει διαβιβαστεί, με το MARK του στο `correlatedInvoices`· αλλιώς **5.2**) διαβιβάζονται στο myDATA από το mm-api (`MyData.java`), όπως η τεκμηρίωση της ΑΑΔΕ για ERP (`docs/mydata`). Οι αποδείξεις λιανικής περνούν από τον φορολογικό μηχανισμό (ΦΗΜ) ή πάροχο, όχι από εδώ· τα δελτία και οι αγορές δεν διαβιβάζονται από το μαγαζί.

| Endpoint | Τι |
|---|---|
| `GET /api/docs/{id}/mydata` | `{"xml"}`: το XML που θα σταλεί (`InvoicesDoc`), ελεγμένο με τα XSD της ΑΑΔΕ (v1.0.12, `api/src/main/resources/mydata`) |
| `POST /api/docs/{id}/mydata` | διαβίβαση τώρα (`SendInvoices`): στο παραστατικό `mydata_state` `S` με `mydata_mark`, `mydata_uid`, `mydata_qr`, ή `E` με το `mydata_error` της ΑΑΔΕ |
| `POST /api/docs/{id}/mydata/cancel` | ακύρωση στην ΑΑΔΕ (`CancelInvoice` με το MARK: `mydata_cancel_mark`), μετά ακύρωση και εδώ |

**Τι μπαίνει στο XML:** εκδότης ο ΑΦΜ του μαγαζιού (`MYDATA_AFM`) και η εγκατάσταση (`MYDATA_BRANCH`, 0 η έδρα)· λήπτης ο ΑΦΜ του πελάτη (χωρίς επωνυμία: για ελληνικό ΑΦΜ τη βάζει η ΑΑΔΕ)· σειρά ο κωδικός του είδους (`TDA`), αριθμός ο αριθμός του· πληρωμή μετρητά 3, κάρτα 7, πίστωση 5· μία γραμμή για κάθε γραμμή του παραστατικού, με ΦΠΑ 24% 1, 13% 2, 6% 3, 0% 7 (με την αιτία εξαίρεσης `MYDATA_VAT_EXEMPTION`)· χαρακτηρισμός εσόδων `category1_1` (πώληση εμπορευμάτων) / `E3_561_001` (χονδρικές σε επιτηδευματίες). **Ο λογιστής** να επιβεβαιώσει τον χαρακτηρισμό και την αιτία εξαίρεσης.

**Οι ρυθμίσεις του μαγαζιού:** `db\SET_MYDATA.sql` (ΑΦΜ, εγκατάσταση, αυτόματη αποστολή `Y`/`N`, αιτία εξαίρεσης για 0%).

**Ο λογαριασμός στην ΑΑΔΕ** (όνομα χρήστη, subscription key): **ποτέ στο git**. Στο αρχείο `mydata.properties` στον φάκελο όπου τρέχει το mm-api (το service: `api\service\mydata.properties`), ή όπου δείχνει το `MM_MYDATA_CONFIG`:
```
url=https://mydataapidev.aade.gr
user=<όνομα χρήστη>
key=<subscription key>
```
Το `url` των δοκιμών είναι το προεπιλεγμένο· για τα πραγματικά: `https://mydatapi.aade.gr/myDATA`. Χωρίς το αρχείο δεν στέλνεται τίποτα: τα παραστατικά περιμένουν (`Q`), με το μήνυμα «Χωρίς λογαριασμό myDATA».

**Αυτόματα:** με `MYDATA_AUTO` = `Y`, ένα τιμολόγιο ή πιστωτικό πώλησης μπαίνει σε αναμονή μόλις καταχωρηθεί (και από τη φόρμα), και το mm-api στέλνει όσα περιμένουν κάθε λεπτό (`MM_MYDATA_EVERY` δευτερόλεπτα).

**Ακύρωση:** ένα διαβιβασμένο παραστατικό δεν ακυρώνεται εδώ πριν ακυρωθεί στην ΑΑΔΕ (MM-189): «Ακύρωση (και στο myDATA)».

## Γενική λογιστική του `bank`

Τα τιμολόγια και τα πιστωτικά, τα Ζ των αποδείξεων λιανικής, οι εισπράξεις και οι πληρωμές γίνονται άρθρα στη γενική λογιστική του `bank`, μέσα από το REST της (`/api/ledger/entries` του bk-api), από το mm-api (`Gl.java`). Τι στέλνεται και με ποιους λογαριασμούς: [ODIGIES_VASI.md](ODIGIES_VASI.md) §15θ.

| Endpoint | Τι |
|---|---|
| `GET /api/gl` | `configured`, `url`, `company`, `from` (`GL_FROM`)· `todo`: ό,τι μένει (`SEND` ή `REVERSE`), τα νεότερα πρώτα (ως 500), και `todo_count`· `sent`: τα 100 τελευταία που στάλθηκαν |
| `GET /api/gl/{D\|Z\|P}/{id}` | το άρθρο όπως θα σταλεί: ημερολόγιο, ημερομηνία, πηγή, γραμμές, `debit`, `credit` (μαζί με το ΦΠΑ), `balanced`, `missing` (κανόνες που λείπουν), `action` |
| `POST /api/gl/send` `{"items": [{"kind", "ref_id"}]}` | αποστολή αυτών (χωρίς `items`: όλων όσα μένουν, ως 500). Το καθένα με το δικό του αποτέλεσμα: `ok`, `entry_id`, `existing` (η λογιστική το είχε ήδη), ή `error`. Ό,τι στάλθηκε γράφεται αμέσως (commit), και ένα λάθος δεν σταματά τα άλλα |
| `GET /api/gl/map` · `POST /api/gl/map` `{"rule", "code", "value", "descr"}` | οι κανόνες των λογαριασμών (`value` κενό: αφαιρείται) |

Δικαίωμα `GL` (ο προϊστάμενος)· η αποστολή θέλει `GL.SEND`, οι κανόνες `GL.RULES`.

**Ο λογαριασμός στη λογιστική:** **ποτέ στο git**. Στο αρχείο `gl.properties` στον φάκελο όπου τρέχει το mm-api, ή όπου δείχνει το `MM_GL_CONFIG` (στο k3s: το προαιρετικό Secret `mm-gl`, από το `k3s/deploy.sh`):
```
url=http://<server του bank>:<θύρα του bk-api>
user=<χρήστης MANAGER του bank>
password=<ο κωδικός του>
company=<το id της εταιρείας στη λογιστική>
```
Ο κωδικός δεν μένει σε απλό κείμενο. Το `api/erp_link.sh` τον γράφει κρυπτογραφημένο, ως `password=enc:…` (AES-256-GCM). Το κλειδί είναι σε άλλο αρχείο: `MM_GL_KEY`, αλλιώς `/etc/mm-api/gl.key`, αλλιώς `gl.key` δίπλα στο `gl.properties` (στο k3s: στο ίδιο Secret). Μόνο του το `gl.properties` δεν δίνει κωδικό. Για να κρυπτογραφήσεις με το χέρι: `java -cp mm-api.jar mm.api.Seal`, με τον κωδικό στην είσοδο (stdin). Ένας κωδικός σε απλό κείμενο ακόμα διαβάζεται, με προειδοποίηση στο log. Ούτε το `gl.key` μπαίνει ποτέ στο git. Χωρίς το αρχείο δεν στέλνεται τίποτα (409 `not_configured`). Η λογιστική πρέπει να έχει τον ανοιχτό χρόνο και τους λογαριασμούς των κανόνων. Αν αρνηθεί ένα άρθρο (π.χ. κλειστή περίοδος), το λάθος της φαίνεται στη γραμμή του (`gl_refused`), και το παραστατικό μένει για αποστολή.

## Μισθοδοσία του `bank`: οι βάρδιες

Οι κλειστές βάρδιες των ταμιών γίνονται ώρες εισόδου και εξόδου στη μισθοδοσία του `bank` (`/api/payroll/employees/{id}/time` του bk-api), από το mm-api (`Py.java`). Ο λογαριασμός είναι ο ίδιος με της λογιστικής (`gl.properties`). Τι στέλνεται: [ODIGIES_VASI.md](ODIGIES_VASI.md) §15ι.

| Endpoint | Τι |
|---|---|
| `GET /api/py` | `configured`, `url`, `from` (`PY_FROM`)· `todo`: οι βάρδιες που μένουν (και όσες είναι χρηστών χωρίς εργαζόμενο, με `employee_id` κενό)· `users`: κάθε χρήστης με τον εργαζόμενό του· `sent`: οι 100 τελευταίες |
| `GET /api/py/employees?employer=` | οι εργαζόμενοι της μισθοδοσίας, μόνο `id`, `employer_id`, `name` (όχι ΑΦΜ, ΑΜΚΑ, λογαριασμός, μισθός) |
| `POST /api/py/map` `{"username", "employee_id", "name"}` | ο εργαζόμενος ενός χρήστη (`employee_id` κενό: αφαιρείται) |
| `POST /api/py/send` `{"shifts": [id]}` | αποστολή αυτών (χωρίς `shifts`: όλων όσες έχουν εργαζόμενο, ως 500). Η καθεμία με το δικό της αποτέλεσμα: `ok`, `time_id`, `existing`, ή `error` |

Δικαίωμα `PY` (ο προϊστάμενος)· η αποστολή θέλει `PY.SEND`, η αντιστοίχιση `PY.MAP`.

## Κοινοί χρήστες με το `bank`

Στο `POST /api/users` και στο `POST /api/users/{id}`, το πεδίο `auth` λέει από πού είναι ο κωδικός του χρήστη:
- `MM`: κωδικός του μαγαζιού, όπως ως τώρα. Για να γυρίσει ένας χρήστης από `BANK` σε `MM`, δίνεται και `password`.
- `BANK`: ο κωδικός του ίδιου χρήστη στο `bank`. Ο χρήστης δεν έχει `password` εδώ, και ένα νέο `password` απορρίπτεται (MM-592).

Θέλει το δικαίωμα `USERS.PASSWORD`. Το `GET /api/users` δείχνει το `auth` κάθε χρήστη. Περισσότερα: [ODIGIES_VASI.md](ODIGIES_VASI.md) §15κ.

## Λάθη

Ένα λάθος έρχεται ως JSON, `{"error": "...", "message": "..."}`:

| Κωδικός HTTP | Πότε |
|---|---|
| 400 | λάθος ημερομηνία ή αριθμός (`bad_date`, `bad_number`)· λάθος JSON (`bad_json`) ή πεδίο που λείπει (`missing`)· λάθος της βάσης `MM-1xx`, `MM-2xx` (διανομές) ή `MM-3xx` (αυτόματα ταμεία) με το ελληνικό μήνυμά του (π.χ. `MM-172` για λάθος διάστημα)· διαδρομή με `..` (`bad_path`) |
| 401 | χωρίς login (`auth_required`)· λάθος όνομα ή κωδικός (`MM-177`)· token που έληξε ή δεν ισχύει (`MM-179`) |
| 403 | ο ρόλος δεν φτάνει (`forbidden`) |
| 404 | δεν υπάρχει το είδος, το id ή το endpoint |
| 405 | οτιδήποτε άλλο εκτός από `GET` και `POST` |
| 409 | δεν γίνεται τώρα: π.χ. κιόσκι σε προσομοίωση (`simulated`) ή με πελάτη (`receipt_open`)· η λογιστική δεν έχει ρυθμιστεί (`not_configured`) |
| 502 | η γενική λογιστική δεν απαντά (`gl_unreachable`), δεν δέχεται τον χρήστη (`gl_login`) ή αρνήθηκε (`gl_refused`, με το μήνυμά της) |
| 413 | σώμα πάνω από 64 KB |
| 429 | πολλές online παραγγελίες από την ίδια διεύθυνση (`too_many`) |
| 423 | ο λογαριασμός κλειδώθηκε (`MM-178`) |
| 500 | άλλο λάθος της βάσης· τη λεπτομέρεια τη γράφει μόνο η κονσόλα της υπηρεσίας |

## Ρυθμίσεις (μεταβλητές περιβάλλοντος)

| Μεταβλητή | Προεπιλογή | Τι |
|---|---|---|
| `MM_API_BIND` | `127.0.0.1` | η διεύθυνση όπου ακούει |
| `MM_API_PORT` | `8090` | η θύρα (τα scripts των Windows δίνουν **8300**· στο Linux, forms1, μένει 8090) |
| `MM_DB_URL` | `jdbc:oracle:thin:/@MM_DB` | η βάση (το alias του wallet) |
| `MM_TNS_ADMIN` | — | ο φάκελος του `tnsnames.ora` (το `run_api.ps1` βάζει τον φάκελο του domain) |
| `MM_WALLET` | `MM_TNS_ADMIN\forms_wallet` | ο φάκελος του wallet |
| `MM_DB_USER`, `MM_DB_PASSWORD` | — | χωρίς wallet, μόνο για βάση δοκιμών (τα tests) |
| `MM_SHOP_ORDERS` | `10` | πόσες online παραγγελίες δέχεται από μία διεύθυνση στα 10 λεπτά |
| `MM_MYDATA_CONFIG` | `mydata.properties` | το αρχείο με τον λογαριασμό myDATA (url, user, key)· ποτέ στο git |
| `MM_GL_CONFIG` | `gl.properties` | το αρχείο με τον λογαριασμό της γενικής λογιστικής του `bank` (url, user, password, company)· ποτέ στο git |
| `MM_MYDATA_EVERY` | `60` | κάθε πόσα δευτερόλεπτα στέλνονται όσα περιμένουν στο myDATA |
| `MM_SCO_SIM_EVERY` | `3` | κάθε πόσα δευτερόλεπτα κάνει ένα βήμα η προσομοίωση των αυτόματων ταμείων (μόνο με `SCO_SIM` = `Y`) |
| `MM_GEOCODE_URL` | `https://nominatim.openstreetmap.org/search` | η αναζήτηση διευθύνσεων των διανομών (`GET /api/geocode`): μία ανά δευτερόλεπτο, όπως ζητά το OpenStreetMap· `off`: καμία (η πινέζα μπαίνει με το χέρι) |
| `MM_VROOM_URL` | `off` | ο VROOM της βέλτιστης διαδρομής (στο k3s: `http://vroom.routing.svc.cluster.local:8400`· από τα Windows: `http://192.168.178.211:8400`)· `off`: κανένας (503) |
| `MM_API_CORS` | `http://localhost` | τα origins άλλων σελίδων που μπορούν να το καλούν (η εφαρμογή Android), με κόμματα· `none`: κανένα |

## Tests

Το `tests/test_api.py` ξεκινά το jar σε μια ελεύθερη θύρα, πάνω στη βάση του `MM_DSN`, και το ρωτά όπως ένας client. Ελέγχει:
- τα είδη, και ότι βρίσκονται με barcode ή κωδικό·
- ότι η καρτέλα κλείνει στο υπόλοιπο του πελάτη και στο απόθεμα του είδους·
- ότι τα reports συμφωνούν με τη βάση·
- τα λάθη, και ότι δέχεται μόνο `GET` και `POST`·
- το login, τους ρόλους (403), το logout·
- μια απογραφή από δύο «κινητά» ταμιών, που την καταχωρίζει ο προϊστάμενος.

Το `tests/test_auth.py` ελέγχει το `MM_AUTH` στη βάση:
- ότι ο κωδικός μένει μόνο ως PBKDF2, ίδιο με το `hashlib` της Python·
- τους κανόνες, και το κλείδωμα μετά από 5 λάθη·
- το τέλος των συνεδριών, και ότι μένει πάντα ένας διαχειριστής.

Αν δεν υπάρχει το jar, το χτίζει με `mvn`, αν υπάρχει.
