-- MM_UI.pls -- the package UI of the forms of the mini market (MM_ITEMS, MM_CUSTOMERS,
-- MM_SUPPLIERS, MM_CARDS, MM_RESERVATIONS, MM_KITS, MM_PROMOS, MM_VARIANTS, MM_INVOICES, MM_PAYMENTS, MM_LEDGER, MM_REPORTS, MM_POS, MM_LOGIN, MM_USERS,
-- the menu MM_MAIN):
-- mkforms.py puts it in each form. The triggers only call it:
--   WHEN-NEW-FORM-INSTANCE  ui.init
--   WHEN-NEW-RECORD-INSTANCE ui.master(:SYSTEM.TRIGGER_BLOCK)   (a master: its detail again)
--   WHEN-BUTTON-PRESSED     ui.press(:SYSTEM.TRIGGER_ITEM)   (the toolbar: ui.tool)
--   WHEN-VALIDATE-ITEM      ui.validate(:SYSTEM.TRIGGER_ITEM)
--   POST-QUERY              ui.post_query(:SYSTEM.TRIGGER_BLOCK)
--   ON-ERROR                ui.on_error(ERROR_CODE, ERROR_TYPE, ERROR_TEXT, DBMS_ERROR_TEXT)
--   ON-MESSAGE              ui.on_message(MESSAGE_CODE, MESSAGE_TYPE, MESSAGE_TEXT)
-- Items through NAME_IN and COPY (no :BLOCK.ITEM): so tests/test_forms.py compiles and runs it in
-- the database, without the Forms. Every Greek string here becomes mm_text.t('T...') (mkforms.py).
PACKAGE ui IS
  PROCEDURE init;
  PROCEDURE press(p_item VARCHAR2);
  PROCEDURE tool(p_item VARCHAR2);
  PROCEDURE dblclick(p_item VARCHAR2);
  PROCEDURE validate(p_item VARCHAR2);
  PROCEDURE post_query(p_block VARCHAR2);
  PROCEDURE master(p_block VARCHAR2);
  PROCEDURE on_error(p_code NUMBER, p_type VARCHAR2, p_text VARCHAR2, p_dbtext VARCHAR2);
  PROCEDURE on_message(p_code NUMBER, p_type VARCHAR2, p_text VARCHAR2);
  FUNCTION friendly(p_dbtext VARCHAR2) RETURN VARCHAR2;
END;
-- BODY
PACKAGE BODY ui IS
  c_block CONSTANT VARCHAR2(30) := 'BLOCK'; -- BLOCK
  c_where CONSTANT VARCHAR2(400) := ''; -- WHERE
  c_detail CONSTANT VARCHAR2(30) := ''; -- DETAIL
  c_detail2 CONSTANT VARCHAR2(30) := ''; -- DETAIL2
  c_role CONSTANT VARCHAR2(10) := ''; -- ROLE
  c_screen CONSTANT VARCHAR2(30) := ''; -- SCREEN
  g_user VARCHAR2(30);              -- who logged in (MM_LOGIN: the token in GLOBAL.MM_TOKEN), its role
  g_role VARCHAR2(10);              -- (its level) and its id (its rights: MM_RIGHTS)
  g_uid NUMBER;
  g_master NUMBER;                  -- the master whose detail is on the screen
  g_detail NUMBER;                  -- the record of the detail whose own detail is on the screen
  g_lwhat VARCHAR2(1);              -- the ledger on the screen (MM_LEDGER): I, C or S, its id, period
  g_lid NUMBER;
  g_lfrom VARCHAR2(10);
  g_lto VARCHAR2(10);

  PROCEDURE pos_refresh;            -- (the till: below)
  PROCEDURE place_defaults;         -- (where the user works: below)

  FUNCTION num(p_item VARCHAR2) RETURN NUMBER IS
  BEGIN
    RETURN to_number(name_in(p_item));
  END;

  FUNCTION tx(p_key VARCHAR2) RETURN VARCHAR2 IS
  BEGIN
    RETURN mm_text.t(p_key);
  END;

  PROCEDURE fail(p_msg VARCHAR2) IS
  BEGIN
    message(p_msg);
    RAISE form_trigger_failure;
  END;

  -- the rights of the user (MM_RIGHTS: its roles; the same as the pages): a screen, a field or an action
  -- of it, at least the level (R read, W write)
  FUNCTION may(p_screen VARCHAR2, p_item VARCHAR2 DEFAULT NULL, p_level VARCHAR2 DEFAULT 'R') RETURN BOOLEAN IS
  BEGIN
    RETURN mm_rights.can(g_uid, p_screen, p_item, p_level) = 'Y';
  END;

  -- a field of the screen on the form: not readable, not shown; read only, not changed
  PROCEDURE field(p_screen VARCHAR2, p_item VARCHAR2, p_form_item VARCHAR2) IS
    l VARCHAR2(1) := mm_rights.lvl(g_uid, p_screen, p_item);
  BEGIN
    IF l = 'N' THEN
      set_item_property(p_form_item, VISIBLE, PROPERTY_FALSE);
    ELSIF l = 'R' THEN
      set_item_property(p_form_item, UPDATE_ALLOWED, PROPERTY_FALSE);
      set_item_property(p_form_item, INSERT_ALLOWED, PROPERTY_FALSE);
    END IF;
  END;

  -- a button: off without the right (an action: W; a field to show: R)
  PROCEDURE button(p_screen VARCHAR2, p_item VARCHAR2, p_level VARCHAR2, p_form_item VARCHAR2) IS
  BEGIN
    IF NOT may(p_screen, p_item, p_level) THEN
      set_item_property(p_form_item, ENABLED, PROPERTY_FALSE);
    END IF;
  END;

  -- a screen read only: its blocks without insert, update, delete
  PROCEDURE read_only_block(p_block VARCHAR2) IS
  BEGIN
    IF p_block IS NOT NULL THEN
      set_block_property(p_block, INSERT_ALLOWED, PROPERTY_FALSE);
      set_block_property(p_block, UPDATE_ALLOWED, PROPERTY_FALSE);
      set_block_property(p_block, DELETE_ALLOWED, PROPERTY_FALSE);
    END IF;
  END;

  PROCEDURE read_only IS
  BEGIN
    IF c_screen IS NULL OR may(c_screen, NULL, 'W') THEN
      RETURN;
    END IF;
    read_only_block(c_block);
    read_only_block(c_detail);
    read_only_block(c_detail2);
  END;

  -- the name of a screen in the menu (MM_OBJECT: as the shop named it)
  PROCEDURE label_of(p_screen VARCHAR2, p_target VARCHAR2, p_menu BOOLEAN) IS
    n VARCHAR2(100);
  BEGIN
    SELECT max(name) INTO n FROM mm_object WHERE code = p_screen;
    IF n IS NOT NULL AND p_menu THEN
      set_menu_item_property(p_target, LABEL, n);
    ELSIF n IS NOT NULL THEN
      set_item_property(p_target, LABEL, n);
    END IF;
  END;

  -- the login of this form: the token of MM_LOGIN still good (the user active, the same role), and a
  -- right to its screen (MM_RIGHTS: at least read; read only: its blocks too, read_only); else to the login, or back to the first menu. The database knows who it
  -- is (CLIENT_IDENTIFIER: the PINs)
  FUNCTION session_ok RETURN BOOLEAN IS
    u NUMBER;
    t VARCHAR2(100);
  BEGIN
    IF c_role IS NULL THEN                -- MM_LOGIN itself
      RETURN TRUE;
    END IF;
    default_value('', 'GLOBAL.MM_TOKEN');
    t := name_in('GLOBAL.MM_TOKEN');
    BEGIN
      mm_auth.check_token(t, u, g_user, g_role);
      g_uid := u;
      forms_ddl('COMMIT');                -- (its last_seen)
    EXCEPTION
      WHEN OTHERS THEN
        g_user := NULL;
        g_role := NULL;
        new_form('MM_LOGIN');
        RETURN FALSE;
    END;
    dbms_session.set_identifier(g_user);
    set_window_property('WIN', TITLE, get_window_property('WIN', TITLE) || '  [' || g_user || ']');
    IF c_screen IS NOT NULL AND NOT may(c_screen) THEN
      message('Δεν έχεις δικαίωμα σε αυτή τη φόρμα: ' || g_user);
      new_form('MM_MAIN');
      RETURN FALSE;
    END IF;
    RETURN TRUE;
  END;

  PROCEDURE init IS
  BEGIN
    NULL; -- TEXTS
    IF NOT session_ok THEN
      RETURN;
    END IF;
    NULL; -- ROLES
    read_only;
    place_defaults;
    IF c_block IS NOT NULL THEN          -- (the menu has no block of a table)
      go_block(c_block);
      set_block_property(c_block, DEFAULT_WHERE, c_where);
      execute_query;
    END IF;
    IF c_block = 'PL' THEN               -- the till: its Z and an open receipt
      pos_refresh;
    END IF;
  END;

  -- the detail of the master record on the screen (once for each master record: going back to the
  -- master brings this trigger again)
  -- (three levels: the detail is the master of c_detail2, e.g. an invoice, its lines, their serials)
  -- (a master the user writes in, e.g. the items and their warehouses: back to the item the cursor was in;
  -- a new record of it: its detail empty, not that of the record before)
  PROCEDURE back_to(p_item VARCHAR2) IS
  BEGIN
    IF p_item LIKE c_block || '.%' THEN
      go_item(p_item);
    ELSE
      go_block(c_block);
    END IF;
  END;

  PROCEDURE master(p_block VARCHAR2) IS
    id_ NUMBER := num(p_block || '.ID');
    at_ VARCHAR2(80) := name_in('SYSTEM.CURSOR_ITEM');
  BEGIN
    IF id_ IS NULL THEN
      IF p_block = c_block AND c_detail IS NOT NULL AND g_master IS NOT NULL THEN
        g_master := NULL;
        g_detail := NULL;
        go_block(c_detail);
        clear_block(NO_VALIDATE);
        back_to(at_);
      END IF;
      RETURN;
    END IF;
    IF p_block = c_block AND c_detail IS NOT NULL THEN
      IF id_ = g_master THEN
        RETURN;
      END IF;
      g_master := id_;
      g_detail := NULL;
      go_block(c_detail);
      execute_query;
      back_to(at_);
    ELSIF p_block = c_detail AND c_detail2 IS NOT NULL THEN
      IF id_ = g_detail THEN
        RETURN;
      END IF;
      g_detail := id_;
      go_block(c_detail2);
      execute_query;
      go_block(c_detail);
    END IF;
  END;

  PROCEDURE again(p_block VARCHAR2) IS
  BEGIN
    g_master := NULL;
    g_detail := NULL;
    go_block(p_block);
    execute_query;
    IF p_block <> c_block THEN
      go_block(c_block);
    END IF;
  END;

  -- the register of the box CTL.REG_CODE (T1 by default): one the user may work on (its store, its
  -- register: mm_auth.may_use)
  FUNCTION register_id RETURN NUMBER IS
    c VARCHAR2(10) := upper(nvl(name_in('CTL.REG_CODE'), 'T1'));
    r NUMBER;
  BEGIN
    SELECT id INTO r FROM mm_register WHERE code = c AND kind = 'POS';   -- (not a self-checkout)
    IF g_uid IS NOT NULL AND mm_auth.may_use(g_uid, r) <> 'Y' THEN   -- (g_uid: the login of ui.init)
      message('Το ταμείο ' || c || ' δεν είναι του καταστήματός σου');
      RAISE form_trigger_failure;
    END IF;
    RETURN r;
  EXCEPTION
    WHEN no_data_found THEN
      message('Δεν υπάρχει ταμείο ' || c);
      RAISE form_trigger_failure;
  END;

  -- where the user works: its register (the till opens on it; else the first it may use), its store (a
  -- new document of it)
  PROCEDURE place_defaults IS
    r VARCHAR2(10);
    w VARCHAR2(10);
    wid NUMBER;
  BEGIN
    IF c_block = 'PL' THEN
      SELECT max(g.code) INTO r FROM mm_user u, mm_register g WHERE u.id = g_uid AND g.id = u.register_id;
      IF r IS NULL THEN
        SELECT min(g.code) INTO r FROM mm_register g WHERE g.active = 'Y' AND g.kind = 'POS'
          AND mm_auth.may_use(g_uid, g.id) = 'Y';
      END IF;
      IF r IS NOT NULL THEN
        copy(r, 'CTL.REG_CODE');
      END IF;
    ELSIF c_block = 'DOC' THEN
      SELECT max(w.code), max(w.id) INTO w, wid FROM mm_user u, mm_warehouse w WHERE u.id = g_uid AND w.id = u.warehouse_id;
      IF wid IS NOT NULL THEN
        copy(w, 'CTL.D_WH');
        copy(to_char(wid), 'CTL.D_WH_ID');
      END IF;
    END IF;
  END;

  -- the buttons of the cards and of the reservations: MM_CORE, then COMMIT (MM_CORE does not commit)
  -- a date typed in CTL (text DD/MM/YYYY: the same on every runtime)
  FUNCTION date_in(p_item VARCHAR2) RETURN DATE IS
  BEGIN
    RETURN to_date(name_in(p_item), 'DD/MM/YYYY');
  END;

  -- after a new master record made from CTL: it alone on the screen
  PROCEDURE show_only(p_id NUMBER) IS
  BEGIN
    go_block(c_block);
    set_block_property(c_block, DEFAULT_WHERE, 'id = ' || to_char(p_id));
    again(c_block);
  END;

  -- a report of the Reports Server in the browser: where and in which format from MM_SETTING
  -- (SET_REPORTS_URL.sql); the address carries the key of cgicmd.dat, not the password
  PROCEDURE open_report(p_report VARCHAR2, p_params VARCHAR2) IS
    u VARCHAR2(400);
    f VARCHAR2(400);
  BEGIN
    SELECT MAX(CASE name WHEN 'REPORTS_URL' THEN value END), MAX(CASE name WHEN 'REPORTS_FORMAT' THEN value END)
      INTO u, f FROM mm_setting WHERE name IN ('REPORTS_URL', 'REPORTS_FORMAT');
    IF u IS NULL THEN
      message('Δεν ξέρω πού είναι τα reports: SET_REPORTS_URL.sql στη βάση');
    ELSE
      web.show_document(u || '&report=' || p_report || '.rdf&destype=cache&desformat=' || nvl(f, 'PDF')
                        || p_params, '_blank');
    END IF;
  END;

  -- the period of CTL.R_FROM - R_TO for a report, checked here (else the report says less)
  FUNCTION period_params RETURN VARCHAR2 IS
    a DATE := date_in('CTL.R_FROM');
    b DATE := date_in('CTL.R_TO');
  BEGIN
    IF a IS NULL OR b IS NULL OR a > b THEN
      fail('Το διάστημα θέλει «από» και «έως», με το «από» πριν από το «έως»');
    END IF;
    RETURN '&P_FROM=' || to_char(a, 'DD/MM/YYYY') || '&P_TO=' || to_char(b, 'DD/MM/YYYY');
  END;

  -- the till (MM_POS): the draft receipt of the register (made at the first scan), its lines and
  -- total on the screen, the state of its Z
  FUNCTION pos_doc(p_new BOOLEAN) RETURN NUMBER IS
    r NUMBER := register_id;
    d NUMBER;
  BEGIN
    SELECT MAX(id) INTO d FROM mm_doc WHERE register_id = r AND doc_type = 'ALP' AND status = 'D';
    IF d IS NULL AND p_new THEN
      d := mm_core.new_doc('ALP', NULL, NULL, r, 'CASH');
    END IF;
    RETURN d;
  END;

  PROCEDURE pos_show(p_doc NUMBER) IS
    t NUMBER;
  BEGIN
    go_block('PL');
    set_block_property('PL', DEFAULT_WHERE, 'doc_id = ' || to_char(nvl(p_doc, -1)));
    execute_query;
    IF p_doc IS NOT NULL THEN
      SELECT total INTO t FROM mm_doc WHERE id = p_doc;
    END IF;
    copy(to_char(t), 'CTL.T_TOTAL');
  END;

  PROCEDURE z_show IS
    r NUMBER := register_id;
    z NUMBER := mm_core.open_z_of(r);
    n NUMBER;
    a DATE;
    w VARCHAR2(100);
  BEGIN
    SELECT max(w.code || ' ' || w.name) INTO w FROM mm_register g, mm_warehouse w
    WHERE g.id = r AND w.id = nvl(g.warehouse_id, mm_core.main_warehouse);
    copy(w, 'CTL.WH_TEXT');
    IF z IS NULL THEN
      copy('Κλειστό: «Άνοιγμα Ζ» για να ξεκινήσεις', 'CTL.Z_TEXT');
    ELSE
      SELECT z_no, opened_at INTO n, a FROM mm_z WHERE id = z;
      copy('Ζ ' || to_char(n) || ', ανοιχτό από ' || to_char(a, 'DD/MM HH24:MI'), 'CTL.Z_TEXT');
    END IF;
  END;

  PROCEDURE pos_refresh IS
  BEGIN
    z_show;
    pos_show(pos_doc(FALSE));
  END;

  PROCEDURE action(p_item VARCHAR2) IS
    s_ VARCHAR2(40);
    d_ NUMBER;
    tr_n NUMBER;
    v NUMBER;
    n NUMBER;
    s NUMBER;
    pin VARCHAR2(40);
    tr VARCHAR2(1);
    sd VARCHAR2(1);
  BEGIN
    IF p_item LIKE 'CTL.GO\_%' ESCAPE '\' THEN           -- the menu: the form of the button
      call_form(substr(p_item, 8));
      RETURN;
    -- the login: the token to GLOBAL.MM_TOKEN, then the first menu; the password never stays on the screen
    ELSIF p_item IN ('CTL.LOGIN', 'CTL.L_PW') THEN
      DECLARE
        t VARCHAR2(100);
        r VARCHAR2(10);
        e DATE;
        pw VARCHAR2(200) := name_in('CTL.L_PW');
      BEGIN
        copy('', 'CTL.L_PW');
        mm_auth.login(lower(name_in('CTL.L_USER')), pw, 'forms', t, r, e);
        forms_ddl('COMMIT');
        copy(t, 'GLOBAL.MM_TOKEN');
        new_form('MM_MAIN');
      END;
    ELSIF p_item = 'CTL.LOGOUT' THEN
      BEGIN
        mm_auth.logout(name_in('GLOBAL.MM_TOKEN'));
        forms_ddl('COMMIT');
      EXCEPTION
        WHEN OTHERS THEN NULL;            -- an old session: out all the same
      END;
      copy('', 'GLOBAL.MM_TOKEN');
      new_form('MM_LOGIN');
    -- the users (MM_USERS, ADMIN): a new one, its password, role, active, unlock, may see the PINs
    ELSIF p_item = 'CTL.NEWUSER' THEN
      IF nvl(name_in('CTL.U_PW'), '-') <> nvl(name_in('CTL.U_PW2'), '+') THEN
        copy('', 'CTL.U_PW');
        copy('', 'CTL.U_PW2');
        fail('Οι δύο κωδικοί διαφέρουν');
      END IF;
      v := mm_auth.create_user(name_in('CTL.U_NAME'), name_in('CTL.U_FULL'), upper(name_in('CTL.U_ROLE')),
                               name_in('CTL.U_PW'));
      forms_ddl('COMMIT');
      copy('', 'CTL.U_PW');
      copy('', 'CTL.U_PW2');
      copy('', 'CTL.U_NAME');
      copy('', 'CTL.U_FULL');
      again(c_block);
      message('Ο χρήστης φτιάχτηκε');
    ELSIF p_item = 'CTL.SETPW' THEN
      IF nvl(name_in('CTL.U_PW'), '-') <> nvl(name_in('CTL.U_PW2'), '+') THEN
        copy('', 'CTL.U_PW');
        copy('', 'CTL.U_PW2');
        fail('Οι δύο κωδικοί διαφέρουν');
      END IF;
      mm_auth.set_password(name_in('USR.USERNAME'), name_in('CTL.U_PW'));
      forms_ddl('COMMIT');
      copy('', 'CTL.U_PW');
      copy('', 'CTL.U_PW2');
      message('Νέος κωδικός για τον ' || name_in('USR.USERNAME') || ': οι συνδέσεις του έκλεισαν');
    ELSIF p_item = 'CTL.SETROLE' THEN
      mm_auth.set_role(name_in('USR.USERNAME'), upper(name_in('CTL.U_ROLE')));
      forms_ddl('COMMIT');
      again(c_block);
    ELSIF p_item = 'CTL.TOGGLEACT' THEN
      IF name_in('USR.ACTIVE') = 'Y' THEN
        mm_auth.set_active(name_in('USR.USERNAME'), 'N');
      ELSE
        mm_auth.set_active(name_in('USR.USERNAME'), 'Y');
      END IF;
      forms_ddl('COMMIT');
      again(c_block);
    ELSIF p_item = 'CTL.UNLOCK' THEN
      mm_auth.unlock(name_in('USR.USERNAME'));
      forms_ddl('COMMIT');
      again(c_block);
    ELSIF p_item = 'CTL.SETPLACE' THEN
      mm_auth.set_place(name_in('USR.USERNAME'), num('CTL.U_WH_ID'), num('CTL.U_REG_ID'));
      forms_ddl('COMMIT');
      message('Κατάστημα και ταμείο του ' || name_in('USR.USERNAME') || ': ' || nvl(name_in('CTL.U_WH'), '-') || ' / '
              || nvl(name_in('CTL.U_REG'), '-'));
      again(c_block);
    ELSIF p_item = 'CTL.TOGGLEPIN' THEN
      s_ := upper(name_in('USR.USERNAME'));
      SELECT COUNT(*) INTO n FROM mm_pin_user WHERE username = s_;
      IF n > 0 THEN
        DELETE FROM mm_pin_user WHERE username = s_;
      ELSE
        INSERT INTO mm_pin_user (username) VALUES (s_);
      END IF;
      forms_ddl('COMMIT');
      again(c_block);
    ELSIF p_item = 'CTL.EXIT' THEN
      exit_form;
      RETURN;
    ELSIF p_item = 'CTL.LOAD' THEN
      v := num('CARD.ID');
      n := mm_core.load_serial(v, name_in('CTL.NEW_SERIAL'), name_in('CTL.NEW_PIN'));
      forms_ddl('COMMIT');
      copy('', 'CTL.NEW_SERIAL');
      copy('', 'CTL.NEW_PIN');
      SELECT stock INTO s FROM mm_item WHERE id = v;
      copy(to_char(s), 'CARD.STOCK');
      again('SER');
      message('Η κάρτα φορτώθηκε');
    ELSIF p_item = 'CTL.PIN' THEN
      pin := mm_core.reveal_pin(num('SER.ID'), g_user);         -- who logged in, not a name typed
      forms_ddl('COMMIT');                                     -- the log of who saw it
      copy(pin, 'SER.PIN_SHOW');
    ELSIF p_item = 'CTL.NEWRES' THEN
      v := mm_core.new_reservation(name_in('CTL.R_NAME'), name_in('CTL.R_PHONE'), date_in('CTL.R_DATE'),
                                   NULL, NULL, g_user);                 -- who wrote it: who logged in
      forms_ddl('COMMIT');
      copy('', 'CTL.R_NAME');
      copy('', 'CTL.R_PHONE');
      show_only(v);
      message('Νέα κράτηση ' || to_char(v) || ': πρόσθεσε τα είδη της');
    ELSIF p_item = 'CTL.RESERVE' THEN
      mm_core.reserve(num('RES.ID'), num('CTL.ITEM_ID'), nvl(num('CTL.QTY'), 1));
      forms_ddl('COMMIT');
      again('RL');
    -- an order (a reservation, from the pages too): the line on the screen picked (all of it) or not,
    -- all of it ready or not, for a customer on credit a delivery note instead of a receipt
    ELSIF p_item = 'CTL.PICK' THEN
      v := num('RL.ID');
      SELECT qty, picked INTO n, s FROM mm_reservation_line WHERE id = v;
      IF s >= n THEN
        n := 0;
      END IF;
      mm_core.pick(num('RES.ID'), num('RL.ITEM_ID'), n);
      forms_ddl('COMMIT');
      again('RL');
    ELSIF p_item = 'CTL.READY' THEN
      v := num('RES.ID');
      SELECT CASE WHEN ready_at IS NULL THEN 'Y' ELSE 'N' END INTO tr FROM mm_reservation WHERE id = v;
      mm_core.set_ready(num('RES.ID'), tr);
      forms_ddl('COMMIT');
      again(c_block);
      IF tr = 'Y' THEN
        message('Έτοιμη: όλα μαζεύτηκαν');
      ELSE
        message('Η κράτηση δεν είναι πια έτοιμη');
      END IF;
    ELSIF p_item = 'CTL.NOTE' THEN
      v := mm_core.deliver_note(num('RES.ID'));
      n := mm_core.post_doc(v);
      forms_ddl('COMMIT');
      again(c_block);
      message('Παραδόθηκε: δελτίο αποστολής ' || to_char(n));
    ELSIF p_item = 'CTL.DEPOSIT' THEN
      mm_core.take_deposit(num('RES.ID'), register_id, num('CTL.AMOUNT'), upper(nvl(name_in('CTL.PAY'), 'CASH')));
      forms_ddl('COMMIT');
      copy('', 'CTL.AMOUNT');
      again(c_block);
      message('Η προκαταβολή μπήκε στο ταμείο');
    ELSIF p_item = 'CTL.DELIVER' THEN
      v := mm_core.deliver(num('RES.ID'), register_id, upper(nvl(name_in('CTL.PAY'), 'CASH')));
      n := mm_core.post_doc(v);
      forms_ddl('COMMIT');
      again(c_block);
      message('Παραδόθηκε: απόδειξη ' || to_char(n));
    ELSIF p_item = 'CTL.CANCELRES' THEN
      mm_core.cancel_reservation(num('RES.ID'), register_id, 'Y');
      forms_ddl('COMMIT');
      again(c_block);
      message('Η κράτηση ακυρώθηκε');
    -- the baskets: a component in or out (0), a new basket from an item, assemble (negative: apart)
    ELSIF p_item = 'CTL.ADDCOMP' THEN
      v := nvl(num('CTL.NEWKIT_ID'), num('KIT.ID'));
      mm_core.set_component(v, num('CTL.COMP_ID'), nvl(num('CTL.COMP_QTY'), 1));
      forms_ddl('COMMIT');
      copy('', 'CTL.COMP_ID');
      copy('', 'CTL.COMP_TEXT');
      IF name_in('CTL.NEWKIT_ID') IS NOT NULL THEN
        copy('', 'CTL.NEWKIT_ID');
        copy('', 'CTL.NEWKIT_TEXT');
        show_only(v);
      ELSE
        again('KC');
      END IF;
    ELSIF p_item = 'CTL.ASSEMBLE' THEN
      n := num('CTL.ASM_QTY');
      mm_core.assemble_kit(num('KIT.ID'), n);
      forms_ddl('COMMIT');
      again(c_block);
      message('Καλάθια: ' || to_char(n));
    -- the promotions: new, an item or a category in (0: out), active or not
    ELSIF p_item = 'CTL.NEWPROMO' THEN
      v := mm_core.new_promo(name_in('CTL.P_NAME'), upper(name_in('CTL.P_KIND')), date_in('CTL.P_FROM'), date_in('CTL.P_TO'),
                             num('CTL.P_PCT'), num('CTL.P_BUY'), num('CTL.P_FREE'), num('CTL.P_PRICE'));
      forms_ddl('COMMIT');
      copy('', 'CTL.P_NAME');
      show_only(v);
      message('Νέα προσφορά: βάλε τα είδη ή τις κατηγορίες της');
    ELSIF p_item = 'CTL.ADDPI' THEN
      mm_core.promo_item(num('PROMO.ID'), num('CTL.PI_ITEM_ID'), num('CTL.PI_CAT_ID'), nvl(num('CTL.PI_QTY'), 1));
      forms_ddl('COMMIT');
      copy('', 'CTL.PI_ITEM_ID');
      copy('', 'CTL.PI_ITEM_TEXT');
      copy('', 'CTL.PI_CAT_ID');
      copy('', 'CTL.PI_CAT_TEXT');
      again('PI');
    ELSIF p_item = 'CTL.TOGGLE' THEN
      mm_core.promo_active(num('PROMO.ID'), CASE name_in('PROMO.ACTIVE') WHEN 'Y' THEN 'N' ELSE 'Y' END);
      forms_ddl('COMMIT');
      again(c_block);
    -- clothes and shoes: a new variant (of the model, or of an item that becomes a model), one price
    ELSIF p_item = 'CTL.NEWVAR' THEN
      v := nvl(num('CTL.NEWMODEL_ID'), num('MODEL.ID'));
      n := mm_core.make_variant(v, num('CTL.V_COLOR_ID'), num('CTL.V_SIZE_ID'), name_in('CTL.V_BARCODE'));
      forms_ddl('COMMIT');
      copy('', 'CTL.V_BARCODE');
      IF name_in('CTL.NEWMODEL_ID') IS NOT NULL THEN
        copy('', 'CTL.NEWMODEL_ID');
        copy('', 'CTL.NEWMODEL_TEXT');
        show_only(v);
      ELSE
        again('VG');
      END IF;
    ELSIF p_item = 'CTL.MPRICE' THEN
      mm_core.model_price(num('MODEL.ID'), num('CTL.M_PRICE'));
      forms_ddl('COMMIT');
      again(c_block);
    -- invoicing: a new document (alone on the screen: its totals and lines as they change), a line
    -- (a card of mobile phones in a sale: as many cards, with their serials), post, cancel, goods back,
    -- an invoice from its notes
    ELSIF p_item = 'CTL.NEWDOC' THEN
      v := mm_core.new_doc(upper(name_in('CTL.D_TYPE')), num('CTL.CUST_ID'), num('CTL.SUPP_ID'), NULL,
                           upper(nvl(name_in('CTL.D_PAY'), 'CREDIT')), date_in('CTL.D_DATE'),
                           num('CTL.D_WH_ID'), num('CTL.D_TO_WH_ID'));
      forms_ddl('COMMIT');
      show_only(v);
      message('Νέο πρόχειρο: βάλε τις γραμμές του και καταχώρισέ το');
    ELSIF p_item = 'CTL.ADDLINE' THEN
      v := num('DOC.ID');
      s := num('CTL.L_ITEM_ID');
      SELECT i.serial_tracked, t.side, t.stock_sign INTO tr, sd, n
      FROM mm_doc d, mm_doc_type t, mm_item i
      WHERE d.id = v AND t.code = d.doc_type AND i.id = s;
      IF tr = 'Y' AND sd = 'S' AND n = -1 THEN
        n := mm_core.sell_serials(v, s, nvl(num('CTL.L_QTY'), 1));
      ELSE
        n := mm_core.add_line(v, s, nvl(num('CTL.L_QTY'), 1), num('CTL.L_PRICE'), nvl(num('CTL.L_DISC'), 0));
        IF name_in('CTL.L_EXP') IS NOT NULL THEN       -- (goods received: their date of expiry, their lot)
          mm_core.set_expiry(n, date_in('CTL.L_EXP'));
        END IF;
        IF name_in('CTL.L_LOT') IS NOT NULL THEN
          mm_core.set_lot(n, name_in('CTL.L_LOT'));
        END IF;
      END IF;
      forms_ddl('COMMIT');
      copy('', 'CTL.L_EXP');
      copy('', 'CTL.L_LOT');
      copy('', 'CTL.L_ITEM_ID');
      copy('', 'CTL.L_ITEM_TEXT');
      copy('', 'CTL.L_PRICE');
      copy('', 'CTL.L_DISC');
      show_only(v);
    -- the date of expiry and the lot of the line chosen (goods received; empty: none)
    ELSIF p_item = 'CTL.SETEXP' THEN
      v := num('DOC.ID');
      mm_core.set_expiry(num('DL.ID'), date_in('CTL.L_EXP'));
      mm_core.set_lot(num('DL.ID'), name_in('CTL.L_LOT'));
      forms_ddl('COMMIT');
      copy('', 'CTL.L_EXP');
      copy('', 'CTL.L_LOT');
      show_only(v);
    ELSIF p_item = 'CTL.DELLINE' THEN
      v := num('DOC.ID');
      mm_core.delete_line(num('DL.ID'));
      forms_ddl('COMMIT');
      show_only(v);
    ELSIF p_item = 'CTL.POSTDOC' THEN
      v := num('DOC.ID');
      n := mm_core.post_doc(v);
      forms_ddl('COMMIT');
      show_only(v);
      message('Καταχωρήθηκε με αριθμό ' || to_char(n));
    -- myDATA: queued; the mm-api (MyData) sends it within a minute, the column myDATA says how it went
    ELSIF p_item = 'CTL.MYDATA' THEN
      v := num('DOC.ID');
      mm_core.mydata_queue(v);
      forms_ddl('COMMIT');
      show_only(v);
      message('Σε αναμονή για το myDATA: το mm-api το στέλνει μέσα σε ένα λεπτό (Αναζήτηση για να δεις το MARK)');
    -- the note of the document on the screen, as the notes of Report Builder (MM_NOTE)
    ELSIF p_item = 'CTL.PRINTNOTE' THEN
      v := num('DOC.ID');
      IF v IS NULL THEN
        message('Πρώτα ένα παραστατικό από πάνω');
      ELSE
        open_report('MM_NOTE', '&P_DOC=' || to_char(v));
      END IF;
    ELSIF p_item = 'CTL.CANCELDOC' THEN
      v := num('DOC.ID');
      mm_core.cancel_doc(v);
      forms_ddl('COMMIT');
      show_only(v);
      message('Ακυρώθηκε');
    -- goods back of an invoice: a draft return note with its lines (as many as came back), then its
    -- credit note from it (Από δελτίο)
    ELSIF p_item = 'CTL.CREDIT' THEN
      v := mm_core.credit_note(num('DOC.ID'));
      forms_ddl('COMMIT');
      show_only(v);
      message('Πρόχειρο δελτίο επιστροφής: κράτησε ό,τι γύρισε, καταχώρισέ το, μετά «Από δελτίο» για το πιστωτικό');
    -- an invoice from the note of the list: into the draft invoice on the screen when it is made of
    -- that kind of note, else a new one (the date of CTL.D_DATE)
    ELSIF p_item = 'CTL.FROMNOTE' THEN
      s := num('CTL.N_NOTE_ID');
      v := num('DOC.ID');
      n := 0;
      IF v IS NOT NULL THEN
        SELECT COUNT(*) INTO n FROM mm_doc d, mm_doc_type t, mm_doc x
        WHERE d.id = v AND d.status = 'D' AND t.code = d.doc_type AND x.id = s AND x.doc_type = t.ref_type;
      END IF;
      IF n > 0 THEN
        mm_core.add_note(v, s);
      ELSE
        v := mm_core.invoice_from(s, nvl(date_in('CTL.D_DATE'), trunc(sysdate)));
      END IF;
      forms_ddl('COMMIT');
      copy('', 'CTL.N_NOTE_ID');
      copy('', 'CTL.N_NOTE_TEXT');
      show_only(v);
      message('Το δελτίο μπήκε στο πρόχειρο: βάλε κι άλλο δελτίο ή καταχώρισέ το');
    -- the serials of a line of cards: a sale takes this card (scanned) in its line, or gives one
    -- back; a purchase loads this card (and its PIN) in the line chosen
    ELSIF p_item = 'CTL.ADDSER' THEN
      v := num('DOC.ID');
      SELECT t.side, t.stock_sign INTO sd, n FROM mm_doc d, mm_doc_type t WHERE d.id = v AND t.code = d.doc_type;
      IF sd = 'S' AND n = -1 THEN
        n := mm_core.sell_serial(v, NULL, name_in('CTL.S_SERIAL'));
      ELSE
        n := mm_core.add_serial(num('DL.ID'), name_in('CTL.S_SERIAL'), name_in('CTL.S_PIN'));
      END IF;
      forms_ddl('COMMIT');
      copy('', 'CTL.S_SERIAL');
      copy('', 'CTL.S_PIN');
      show_only(v);
      message('Το serial μπήκε');
    ELSIF p_item = 'CTL.DELSER' THEN
      v := num('DOC.ID');
      mm_core.release_serial(num('DS.ID'));
      forms_ddl('COMMIT');
      show_only(v);
      message('Η κάρτα γύρισε στις διαθέσιμες');
    -- a receipt (R) or a payment (P); with a register (CTL.REG_CODE): a move of its open Z too
    ELSIF p_item = 'CTL.NEWPAY' THEN
      s := NULL;
      IF name_in('CTL.REG_CODE') IS NOT NULL THEN
        s := register_id;
      END IF;
      IF upper(name_in('CTL.P_KIND')) = 'P' THEN
        v := mm_core.pay(num('CTL.SUPP_ID'), num('CTL.P_AMOUNT'), upper(nvl(name_in('CTL.P_METHOD'), 'BANK')),
                         date_in('CTL.P_DATE'), s, name_in('CTL.P_NOTES'));
      ELSE
        v := mm_core.receive(num('CTL.CUST_ID'), num('CTL.P_AMOUNT'), upper(nvl(name_in('CTL.P_METHOD'), 'CASH')),
                             date_in('CTL.P_DATE'), s, name_in('CTL.P_NOTES'));
      END IF;
      forms_ddl('COMMIT');
      copy('', 'CTL.P_AMOUNT');
      copy('', 'CTL.P_NOTES');
      show_only(v);
      message('Καταχωρήθηκε');
    ELSIF p_item = 'CTL.CANCELPAY' THEN
      mm_core.cancel_payment(num('PAY.ID'));
      forms_ddl('COMMIT');
      again(c_block);
      message('Ακυρώθηκε');
    -- a ledger: of the item, the customer or the supplier chosen, for the period CTL.L_FROM - L_TO
    ELSIF p_item IN ('CTL.SHOWITEM', 'CTL.SHOWCUST', 'CTL.SHOWSUPP') THEN
      DECLARE
        w VARCHAR2(1);
        t VARCHAR2(200);
        o1 NUMBER;
        o2 NUMBER;
        o3 NUMBER;
        o4 NUMBER;
      BEGIN
        IF p_item = 'CTL.SHOWITEM' THEN
          w := 'I';
          v := num('CTL.ITEM_ID');
          t := name_in('CTL.ITEM_TEXT');
          set_item_property('LED.DEBIT', PROMPT_TEXT, 'Εισαγωγή');
          set_item_property('LED.CREDIT', PROMPT_TEXT, 'Εξαγωγή');
          set_item_property('LED.BALANCE', PROMPT_TEXT, 'Απόθεμα');
          set_item_property('CTL.O_CLOSE', PROMPT_TEXT, 'Τελικό απόθεμα');
          set_item_property('LED.DEBIT', FORMAT_MASK, '999G999G990D000');
          set_item_property('LED.CREDIT', FORMAT_MASK, '999G999G990D000');
          set_item_property('LED.BALANCE', FORMAT_MASK, '999G999G990D000');
        ELSE
          IF p_item = 'CTL.SHOWCUST' THEN
            w := 'C';
            v := num('CTL.CUST_ID');
            t := name_in('CTL.CUST_TEXT');
          ELSE
            w := 'S';
            v := num('CTL.SUPP_ID');
            t := name_in('CTL.SUPP_TEXT');
          END IF;
          set_item_property('LED.DEBIT', PROMPT_TEXT, 'Χρέωση');
          set_item_property('LED.CREDIT', PROMPT_TEXT, 'Πίστωση');
          set_item_property('LED.BALANCE', PROMPT_TEXT, 'Υπόλοιπο');
          set_item_property('CTL.O_CLOSE', PROMPT_TEXT, 'Γενικό υπόλοιπο');
          set_item_property('LED.DEBIT', FORMAT_MASK, '999G999G990D00');
          set_item_property('LED.CREDIT', FORMAT_MASK, '999G999G990D00');
          set_item_property('LED.BALANCE', FORMAT_MASK, '999G999G990D00');
        END IF;
        mm_ledger.fill(w, v, date_in('CTL.L_FROM'), date_in('CTL.L_TO'), o1, o2, o3, o4);
        forms_ddl('COMMIT');
        g_lwhat := w;
        g_lid := v;
        g_lfrom := name_in('CTL.L_FROM');
        g_lto := name_in('CTL.L_TO');
        copy(t || ': ' || name_in('CTL.L_FROM') || ' - ' || name_in('CTL.L_TO'), 'CTL.L_TITLE');
        copy(to_char(o1), 'CTL.O_OPEN');
        copy(to_char(o2), 'CTL.O_DEBIT');
        copy(to_char(o3), 'CTL.O_CREDIT');
        copy(to_char(o4), 'CTL.O_CLOSE');
        go_block('LED');
        execute_query;
        message('Η καρτέλα είναι έτοιμη');
      END;
    -- the ledger on the screen as a report (MM_LEDGER_I / MM_LEDGER_P), in the browser
    ELSIF p_item = 'CTL.PRINTLED' THEN
      IF g_lwhat IS NULL THEN
        fail('Δείξε πρώτα μια καρτέλα, και μετά «Εκτύπωση»');
      END IF;
      IF g_lwhat = 'I' THEN
        s_ := 'MM_LEDGER_I';
      ELSE
        s_ := 'MM_LEDGER_P';
      END IF;
      open_report(s_, '&P_KIND=' || g_lwhat || '&P_ID=' || to_char(g_lid) || '&P_FROM=' || g_lfrom || '&P_TO=' || g_lto);
    -- the till: a scan (Enter in CTL.SCAN, or "Put"): an item by barcode or code (QTY of it; a card of
    -- mobile: one, the oldest), or a card by its serial
    ELSIF p_item IN ('CTL.SCAN', 'CTL.ADDSCAN') THEN
      s_ := name_in('CTL.SCAN');
      IF s_ IS NULL THEN
        RETURN;
      END IF;
      IF mm_core.open_z_of(register_id) IS NULL THEN
        fail('Το ταμείο δεν έχει ανοιχτό Ζ: «Άνοιγμα Ζ»');
      END IF;
      v := mm_core.find_item(s_);
      IF v IS NULL THEN
        SELECT COUNT(*) INTO n FROM mm_serial WHERE serial = s_ AND status = 'A';
        IF n = 0 THEN
          fail('Δεν βρέθηκε είδος ή κάρτα: ' || s_);
        END IF;
        d_ := pos_doc(TRUE);
        n := mm_core.sell_serial(d_, NULL, s_);
      ELSE
        SELECT serial_tracked INTO tr FROM mm_item WHERE id = v;
        d_ := pos_doc(TRUE);
        IF tr = 'Y' THEN
          n := mm_core.sell_serial(d_, v);
        ELSE
          n := mm_core.add_line(d_, v, nvl(num('CTL.QTY'), 1));
        END IF;
      END IF;
      forms_ddl('COMMIT');
      copy('', 'CTL.SCAN');
      copy('1', 'CTL.QTY');
      copy('', 'CTL.CHANGE');
      pos_show(d_);
      go_item('CTL.SCAN');
    ELSIF p_item IN ('CTL.PAYCASH', 'CTL.PAYCARD') THEN
      d_ := pos_doc(FALSE);
      IF d_ IS NULL THEN
        fail('Δεν υπάρχει απόδειξη: σάρωσε πρώτα τα είδη');
      END IF;
      IF p_item = 'CTL.PAYCASH' THEN
        mm_core.set_payment(d_, 'CASH');
      ELSE
        mm_core.set_payment(d_, 'CARD');
      END IF;
      n := mm_core.post_doc(d_);
      SELECT total INTO v FROM mm_doc WHERE id = d_;
      IF p_item = 'CTL.PAYCASH' AND num('CTL.GIVEN') IS NOT NULL THEN
        IF num('CTL.GIVEN') < v THEN
          forms_ddl('ROLLBACK');
          fail('Δόθηκαν ' || to_char(num('CTL.GIVEN')) || ', η απόδειξη είναι ' || to_char(v));
        END IF;
        copy(to_char(num('CTL.GIVEN') - v), 'CTL.CHANGE');
      ELSE
        copy('', 'CTL.CHANGE');
      END IF;
      forms_ddl('COMMIT');
      copy('ΑΛΠ ' || to_char(n) || ': ' || to_char(v, 'FM999G990D00'), 'CTL.LAST_TEXT');
      copy('', 'CTL.GIVEN');
      pos_show(NULL);
      go_item('CTL.SCAN');
      message('Απόδειξη ' || to_char(n) || ' καταχωρήθηκε');
    ELSIF p_item = 'CTL.POSDEL' THEN
      d_ := pos_doc(FALSE);
      mm_core.delete_line(num('PL.ID'));
      forms_ddl('COMMIT');
      pos_show(d_);
    ELSIF p_item = 'CTL.VOIDREC' THEN
      d_ := pos_doc(FALSE);
      IF d_ IS NOT NULL THEN
        mm_core.delete_doc(d_);
        forms_ddl('COMMIT');
      END IF;
      pos_show(NULL);
      message('Η απόδειξη ακυρώθηκε');
    ELSIF p_item = 'CTL.OPENZ' THEN
      v := mm_core.open_z(register_id, nvl(num('CTL.Z_CASH'), 0));
      forms_ddl('COMMIT');
      copy('', 'CTL.Z_CASH');
      pos_refresh;
    ELSIF p_item = 'CTL.CLOSEZ' THEN
      v := mm_core.close_z(register_id);
      forms_ddl('COMMIT');
      SELECT z_no, total, cash, card INTO n, s, d_, tr_n FROM mm_z WHERE id = v;
      z_show;
      message('Ζ ' || to_char(n) || ' έκλεισε: σύνολο ' || to_char(s, 'FM999G990D00') || ', μετρητά '
              || to_char(d_, 'FM999G990D00') || ', κάρτα ' || to_char(tr_n, 'FM999G990D00'));
    -- the reports of MM_REPORTS
    ELSIF p_item = 'CTL.RPT_SALES' THEN
      open_report('MM_SALES', period_params);
    ELSIF p_item = 'CTL.RPT_VAT' THEN
      open_report('MM_VAT', period_params);
    ELSIF p_item = 'CTL.RPT_MIN' THEN
      open_report('MM_MIN_STOCK', NULL);
    -- the orders to the suppliers: drafts DPA of what is under the minimum (mm_core.order_missing)
    ELSIF p_item = 'CTL.ORDERMIN' THEN
      n := mm_core.order_missing;
      forms_ddl('COMMIT');
      message(to_char(n) || ' γραμμές σε πρόχειρα δελτία παραλαβής, ένα για κάθε προμηθευτή: φόρμα «Τιμολόγια»');
    ELSIF p_item IN ('CTL.RPT_TRIAL_I', 'CTL.RPT_TRIAL_C', 'CTL.RPT_TRIAL_S') THEN
      open_report('MM_TRIAL_' || substr(p_item, -1), period_params);
    ELSIF p_item = 'CTL.DELDOC' THEN
      mm_core.delete_doc(num('DOC.ID'));
      forms_ddl('COMMIT');
      go_block(c_block);
      set_block_property(c_block, DEFAULT_WHERE, c_where);
      again(c_block);
      message('Το πρόχειρο σβήστηκε');
    END IF;
  EXCEPTION
    WHEN form_trigger_failure THEN
      RAISE;
    WHEN OTHERS THEN
      forms_ddl('ROLLBACK');
      message(friendly(sqlerrm));
  END;

  -- the record chosen in the LOV "find", alone in the block; "all": every record again
  PROCEDURE press(p_item VARCHAR2) IS
    v VARCHAR2(40);
  BEGIN
    IF p_item = 'CTL.FIND' THEN
      copy('', 'CTL.FIND_ID');
      IF show_lov('LOV_FIND') THEN
        v := name_in('CTL.FIND_ID');
        IF v IS NOT NULL THEN
          go_block(c_block);
          set_block_property(c_block, DEFAULT_WHERE, 'id = ' || to_char(to_number(v)));
          g_master := NULL;
          execute_query;
          set_block_property(c_block, DEFAULT_WHERE, c_where);
        END IF;
      END IF;
    ELSIF p_item = 'CTL.ALL' THEN
      copy('', 'CTL.FIND_TEXT');
      go_block(c_block);
      set_block_property(c_block, DEFAULT_WHERE, c_where);
      g_master := NULL;
      execute_query;
    ELSE
      action(p_item);
    END IF;
  END;

  -- the toolbar: the keys of the Forms on the block of the cursor (the buttons do not take it)
  PROCEDURE tool(p_item VARCHAR2) IS
  BEGIN
    IF p_item = 'TB.T_SAVE' THEN
      do_key('COMMIT_FORM');
    ELSIF p_item = 'TB.T_ENTERQ' THEN
      do_key('ENTER_QUERY');
    ELSIF p_item = 'TB.T_EXECQ' THEN
      do_key('EXECUTE_QUERY');
    ELSIF p_item = 'TB.T_NEW' THEN
      do_key('CREATE_RECORD');
    ELSIF p_item = 'TB.T_DEL' THEN
      do_key('DELETE_RECORD');
    ELSIF p_item = 'TB.T_LOV' THEN
      do_key('LIST_VALUES');           -- the list of the item of the cursor
    ELSIF p_item = 'TB.T_PREV' THEN
      do_key('PREVIOUS_RECORD');
    ELSIF p_item = 'TB.T_NEXT' THEN
      do_key('NEXT_RECORD');
    ELSIF p_item = 'TB.T_MAIN' THEN
      new_form('MM_MAIN');
    ELSIF p_item = 'TB.T_EXIT' THEN
      do_key('EXIT_FORM');
    END IF;
  END;

  -- a double click on an item with a list: the list (F9 is not the key of the list on the web)
  PROCEDURE dblclick(p_item VARCHAR2) IS
  BEGIN
    IF p_item IS NOT NULL AND get_item_property(p_item, LOV_NAME) IS NOT NULL THEN
      do_key('LIST_VALUES');
    END IF;
  END;

  PROCEDURE validate(p_item VARCHAR2) IS
    v VARCHAR2(400) := name_in(p_item);
  BEGIN
    IF v IS NULL THEN
      RETURN;
    END IF;
    IF p_item = 'ITEM.BARCODE' THEN
      IF mm_core.ean_ok(v) = 'N' THEN
        fail('Το barcode δεν είναι σωστό: 8, 12, 13 ή 14 ψηφία, με σωστό ψηφίο ελέγχου');
      END IF;
    ELSIF p_item IN ('ITEM.PRICE', 'ITEM.COST', 'ITEM.MIN_STOCK') THEN
      IF to_number(v) < 0 THEN
        fail('Δεν επιτρέπεται αρνητικός αριθμός');
      END IF;
    ELSIF p_item = 'PARTNER.AFM' THEN
      IF mm_core.afm_ok(v) = 'N' THEN
        fail('Το ΑΦΜ δεν είναι σωστό: 9 ψηφία, με σωστό ψηφίο ελέγχου');
      END IF;
    ELSIF p_item = 'PARTNER.EMAIL' THEN
      IF v NOT LIKE '_%@_%._%' THEN
        fail('Το email δεν είναι σωστό');
      END IF;
    END IF;
  END;

  -- what is not a column of the block: the name of the category, the rate of the VAT, the stock
  -- (MM_ITEM.STOCK is reservable and changes all day: not a database item, so the form never
  -- writes it and never sees "record changed by another user" for it)
  PROCEDURE post_query(p_block VARCHAR2) IS
    n VARCHAR2(1000);
    st_ VARCHAR2(1);
    w2_ VARCHAR2(10);
    mark_ NUMBER;
    cmark_ NUMBER;
    z VARCHAR2(40);
    r NUMBER;
    s NUMBER;
    a NUMBER;
    id_ NUMBER;
    c_ NUMBER;
  BEGIN
    IF p_block = 'ITEM' THEN
      -- NAME_IN outside the SELECT: a built-in of the Forms "may not be used in SQL" (PL/SQL 231)
      id_ := to_number(name_in('ITEM.ID'));
      BEGIN
        SELECT c.name, v.rate, i.stock INTO n, r, s
        FROM mm_item i, mm_category c, mm_vat v
        WHERE i.id = id_ AND c.id = i.category_id AND v.code = i.vat_code;
        copy(n, 'ITEM.CAT_NAME');
        copy(to_char(r), 'ITEM.VAT_RATE');
        copy(to_char(s), 'ITEM.STOCK');
      EXCEPTION
        WHEN no_data_found THEN NULL;
      END;
    ELSIF p_block = 'CARD' THEN
      id_ := num('CARD.ID');
      SELECT stock INTO s FROM mm_item WHERE id = id_;
      copy(to_char(s), 'CARD.STOCK');
    ELSIF p_block = 'DOC' THEN
      c_ := num('DOC.CUSTOMER_ID');
      id_ := num('DOC.SUPPLIER_ID');
      n := NULL;
      IF c_ IS NOT NULL THEN
        SELECT name INTO n FROM mm_customer WHERE id = c_;
      ELSIF id_ IS NOT NULL THEN
        SELECT name INTO n FROM mm_supplier WHERE id = id_;
      END IF;
      a := num('DOC.WAREHOUSE_ID');
      s := num('DOC.TO_WAREHOUSE_ID');
      IF s IS NOT NULL THEN                 -- a transfer (DEN): from the one to the other
        SELECT max(f.code), max(t.code) INTO z, w2_ FROM mm_warehouse f, mm_warehouse t WHERE f.id = a AND t.id = s;
        n := 'Ενδοδιακίνηση ' || z || ' → ' || w2_;
      ELSIF a IS NOT NULL AND a <> mm_core.main_warehouse THEN
        SELECT max(code) INTO z FROM mm_warehouse WHERE id = a;
        n := n || ' · ' || z;
      END IF;
      copy(n, 'DOC.PARTNER_TEXT');
      -- a note: the invoice it is in
      id_ := num('DOC.INVOICE_ID');
      n := NULL;
      IF id_ IS NOT NULL THEN
        SELECT doc_type || ' ' || doc_no INTO n FROM mm_doc WHERE id = id_;
      END IF;
      copy(n, 'DOC.INVOICE_TEXT');
      -- myDATA (the mm-api sends it): where it is, its MARK, or why not
      id_ := num('DOC.ID');                 -- (num of the form: not inside a query)
      SELECT MAX(mydata_state), MAX(mydata_mark), MAX(mydata_error), MAX(mydata_cancel_mark)
      INTO st_, mark_, n, cmark_ FROM mm_doc WHERE id = id_;
      IF st_ = 'S' THEN
        n := 'MARK ' || mark_;
      ELSIF st_ = 'Q' THEN
        n := 'σε αναμονή' || CASE WHEN n IS NOT NULL THEN ': ' || n END;
      ELSIF st_ = 'E' THEN
        n := 'απέτυχε: ' || n;
      ELSIF st_ = 'X' THEN
        n := 'ακυρώθηκε ' || cmark_;
      ELSE
        n := NULL;
      END IF;
      copy(substr(n, 1, 200), 'DOC.MYDATA_TEXT');
    ELSIF p_block = 'USR' THEN
      n := upper(name_in('USR.USERNAME'));
      SELECT COUNT(*) INTO id_ FROM mm_pin_user WHERE username = n;
      IF id_ > 0 THEN
        copy('Y', 'USR.PIN_OK');
      ELSE
        copy('N', 'USR.PIN_OK');
      END IF;
      n := lower(n);
      SELECT max(w.code) || CASE WHEN max(g.code) IS NOT NULL THEN ' / ' || max(g.code) END INTO z
      FROM mm_user u, mm_warehouse w, mm_register g
      WHERE u.username = n AND w.id (+) = u.warehouse_id AND g.id (+) = u.register_id;
      copy(z, 'USR.PLACE_TEXT');
    ELSIF p_block = 'PAY' THEN
      c_ := num('PAY.CUSTOMER_ID');
      id_ := num('PAY.SUPPLIER_ID');
      n := NULL;
      IF c_ IS NOT NULL THEN
        SELECT name INTO n FROM mm_customer WHERE id = c_;
      ELSIF id_ IS NOT NULL THEN
        SELECT name INTO n FROM mm_supplier WHERE id = id_;
      END IF;
      copy(n, 'PAY.PARTNER_TEXT');
    ELSIF p_block = 'DL' THEN
      id_ := num('DL.ITEM_ID');
      SELECT code || ' ' || name INTO n FROM mm_item WHERE id = id_;
      copy(n, 'DL.ITEM_TEXT');
    ELSIF p_block = 'PL' THEN
      id_ := num('PL.ITEM_ID');
      SELECT code || ' ' || name INTO n FROM mm_item WHERE id = id_;
      copy(n, 'PL.ITEM_TEXT');
    ELSIF p_block = 'RES' THEN
      n := NULL;
      IF name_in('RES.READY_AT') IS NOT NULL THEN
        n := 'ναι';
      END IF;
      copy(n, 'RES.READY_TEXT');
    ELSIF p_block = 'RL' THEN
      id_ := num('RL.ITEM_ID');
      SELECT code || ' ' || name INTO n FROM mm_item WHERE id = id_;
      copy(n, 'RL.ITEM_TEXT');
    ELSIF p_block = 'KIT' THEN
      id_ := num('KIT.ID');
      SELECT ready, can_make INTO s, a FROM mm_kit_avail WHERE kit_id = id_;
      copy(to_char(s), 'KIT.STOCK');
      copy(to_char(a), 'KIT.CAN_MAKE');
    ELSIF p_block = 'KC' THEN
      id_ := num('KC.COMPONENT_ID');
      SELECT code || ' ' || name, stock INTO n, s FROM mm_item WHERE id = id_;
      copy(n, 'KC.COMP_TEXT');
      copy(to_char(s), 'KC.COMP_STOCK');
    ELSIF p_block = 'PI' THEN
      -- (no SELECT inside a function: the PL/SQL of the Forms does not take it, PL/SQL 103)
      id_ := num('PI.ITEM_ID');
      c_ := num('PI.CATEGORY_ID');
      IF id_ IS NOT NULL THEN
        SELECT code || ' ' || name INTO n FROM mm_item WHERE id = id_;
      ELSE
        SELECT name INTO n FROM mm_category WHERE id = c_;
      END IF;
      copy(n, 'PI.TEXT');
    ELSIF p_block = 'VG' THEN
      id_ := num('VG.ID');
      SELECT c.name, sz.code, av.stock, av.available INTO n, z, s, a
      FROM mm_item v, mm_color c, mm_size sz, mm_item_avail av
      WHERE v.id = id_ AND c.id (+) = v.color_id AND sz.id (+) = v.size_id AND av.item_id = v.id;
      copy(n, 'VG.COLOR_TEXT');
      copy(z, 'VG.SIZE_TEXT');
      copy(to_char(s), 'VG.STOCK');
      copy(to_char(a), 'VG.AVAIL');
    END IF;
    -- what this procedure put in the items of the record is not a change of the user: the record
    -- as it came from the database (else a LOV that validates from its list writes its db item
    -- again when the cursor passes, and the form asks to save what nobody changed)
    set_record_property(to_number(name_in('SYSTEM.TRIGGER_RECORD')), p_block, STATUS, QUERY_STATUS);
  END;

  -- the messages of the database in words: the constraint by its name, MM_CORE as it is
  FUNCTION friendly(p_dbtext VARCHAR2) RETURN VARCHAR2 IS
    p PLS_INTEGER := instr(p_dbtext, 'MM-1');
    c VARCHAR2(128);
  BEGIN
    IF p > 0 THEN
      RETURN rtrim(substr(p_dbtext, p, instr(p_dbtext || chr(10), chr(10), p) - p));
    END IF;
    p := instr(p_dbtext, '(MM.');
    IF p > 0 THEN
      c := substr(p_dbtext, p + 4, instr(p_dbtext, ')', p) - p - 4);
    END IF;
    RETURN CASE c
      WHEN 'MM_ITEM_CODE_UK' THEN 'Υπάρχει ήδη είδος με αυτόν τον κωδικό'
      WHEN 'MM_ITEM_BARCODE_UK' THEN 'Υπάρχει ήδη είδος με αυτό το barcode'
      WHEN 'MM_ITEM_BARCODE_CK' THEN 'Το barcode θέλει 8, 12, 13 ή 14 ψηφία'
      WHEN 'MM_ITEM_PRICE_CK' THEN 'Η τιμή δεν μπορεί να είναι αρνητική'
      WHEN 'MM_ITEM_COST_CK' THEN 'Το κόστος δεν μπορεί να είναι αρνητικό'
      WHEN 'MM_ITEM_MIN_CK' THEN 'Το ελάχιστο απόθεμα δεν μπορεί να είναι αρνητικό'
      WHEN 'MM_DOC_LINE_ITEM_FK' THEN 'Το είδος έχει παραστατικά: δεν σβήνεται, κάνε το ανενεργό'
      WHEN 'MM_STOCK_MOVE_ITEM_FK' THEN 'Το είδος έχει κινήσεις αποθήκης: δεν σβήνεται, κάνε το ανενεργό'
      WHEN 'MM_COUNT_LINE_ITEM_FK' THEN 'Το είδος είναι σε απογραφή: δεν σβήνεται, κάνε το ανενεργό'
      WHEN 'MM_CUSTOMER_AFM_UK' THEN 'Υπάρχει ήδη πελάτης με αυτό το ΑΦΜ'
      WHEN 'MM_SUPPLIER_AFM_UK' THEN 'Υπάρχει ήδη προμηθευτής με αυτό το ΑΦΜ'
      WHEN 'MM_CUSTOMER_AFM_CK' THEN 'Το ΑΦΜ θέλει 9 ψηφία'
      WHEN 'MM_SUPPLIER_AFM_CK' THEN 'Το ΑΦΜ θέλει 9 ψηφία'
      WHEN 'MM_CUSTOMER_EMAIL_CK' THEN 'Το email δεν είναι σωστό'
      WHEN 'MM_SUPPLIER_EMAIL_CK' THEN 'Το email δεν είναι σωστό'
      WHEN 'MM_DOC_CUSTOMER_FK' THEN 'Ο πελάτης έχει παραστατικά: δεν σβήνεται, κάνε τον ανενεργό'
      WHEN 'MM_DOC_SUPPLIER_FK' THEN 'Ο προμηθευτής έχει παραστατικά: δεν σβήνεται, κάνε τον ανενεργό'
      ELSE p_dbtext
    END;
  END;

  PROCEDURE on_error(p_code NUMBER, p_type VARCHAR2, p_text VARCHAR2, p_dbtext VARCHAR2) IS
  BEGIN
    -- FRM-40508/40509/40510: insert, update, delete failed; the reason is in DBMS_ERROR_TEXT
    IF p_code IN (40508, 40509, 40510) AND p_dbtext IS NOT NULL THEN
      message(friendly(p_dbtext));
    ELSE
      message(p_type || '-' || to_char(p_code) || ': ' || p_text);
    END IF;
  END;

  -- the messages of the Forms: FRM-40350 (Query caused no records to be retrieved) not shown (a list of
  -- nothing is no news: e.g. the till with no receipt being written, after each one paid); the rest as they are
  PROCEDURE on_message(p_code NUMBER, p_type VARCHAR2, p_text VARCHAR2) IS
  BEGIN
    IF p_code = 40350 THEN
      RETURN;
    END IF;
    message(p_type || '-' || to_char(p_code) || ': ' || p_text);
  END;
END;
