-- MM_CORE.sql -- the rules of the mini market, in one package. Everything that writes goes through
-- here: the forms (Oracle Forms), the web pages and the phones (through a REST layer) call the same
-- procedures, so the three behave the same.
--
-- No COMMIT inside: the caller commits (a form at its save, the REST layer at the end of a call).
-- Errors: raise_application_error -20100 .. -20199, the text in Greek, the code first
-- ("MM-104: ..."), so that a form or a web page can show it as it is.
--
-- MM_ITEM.STOCK is reservable: only "stock = stock +/- n where id = :id", and a SELECT in the
-- same transaction still sees the stock before the change (the change is applied at COMMIT).

create or replace package mm_core as

  -- the check digits: 'Y' or 'N' (not boolean: Forms and SQL read them alike)
  function afm_ok(p_afm varchar2) return varchar2;
  function ean_ok(p_code varchar2) return varchar2;

  -- an item by barcode or by code, else by its short number (PLU, the buttons of the till), else by a code
  -- of a part of a car that is it (MM_PART_CODE); null if there is none (or it is inactive and p_active = 'Y')
  function find_item(p_code varchar2, p_active varchar2 default 'Y') return number;

  -- net, VAT and total of a line: the price with VAT (p_incl = 'Y') or without
  procedure amounts(p_price number, p_qty number, p_discount number, p_rate number, p_incl varchar2,
                    o_net out number, o_vat out number, o_total out number);

  -- the price a new line takes when none is given: retail with VAT (receipt), the wholesale price
  -- (invoice of sale; empty: the retail without its VAT), or the cost (purchase)
  function default_price(p_doc_type varchar2, p_item_id number) return number;

  -- the documents: a draft, its lines, then post (number, stock, cash) or cancel
  -- the warehouse of a document: the one given, else that of its register, else the main one
  function new_doc(p_doc_type varchar2, p_customer_id number default null, p_supplier_id number default null,
                   p_register_id number default null, p_payment varchar2 default 'CASH',
                   p_doc_date date default trunc(sysdate), p_warehouse_id number default null,
                   p_to_warehouse_id number default null) return number;
  function main_warehouse return number;              -- MM_WAREHOUSE MAIN Y
  -- a consumption (Δελτίο ανάλωσης, DAN): new_doc('DAN', p_warehouse_id => its warehouse), its lines as a
  -- transfer (at the cost of the layers), its reason (a draft): USE, DAMAGE, SAMPLE, EXPIRED (none: USE when
  -- posted); posted: out of its warehouse, no sale, no VAT, no profit; cancelled: back
  procedure set_reason(p_doc_id number, p_reason varchar2);
  -- a transfer (Δελτίο ενδοδιακίνησης, DEN): new_doc('DEN', p_warehouse_id => from, p_to_warehouse_id => to);
  -- its lines at the cost of each layer of FIFO they take in the warehouse it goes from (a line for each
  -- cost; no VAT; a price given is not taken); posted: its lines once more by the layers, out of the one,
  -- into the other with the same layers and costs; cancelled: back in both
  function add_line(p_doc_id number, p_item_id number, p_qty number,
                    p_price number default null, p_discount number default 0) return number;
  procedure update_line(p_line_id number, p_qty number, p_price number, p_discount number default 0);
  -- the date a line of goods received expires (a draft that brings stock from a supplier: DPA, TAD);
  -- null: none. What is left of them: MM_EXPIRY
  procedure set_expiry(p_line_id number, p_expires date);
  -- the lot (παρτίδα) of a line of goods received (the same drafts; upper case; null: none); into the layer
  -- of FIFO it brings, with the goods when they are transferred: MM_LOT
  procedure set_lot(p_line_id number, p_lot varchar2);
  -- what is left of an item, expired (layers of FIFO with a date before today), in a warehouse (null: all).
  -- A sale of an item with some (DAP, TDA, ALP, ...: out of the stock): MM_SETTING EXPIRED_SALE BLOCK
  -- refuses its line and its posting (MM-196: to be taken out first, on the page Λήξεις); else (WARN, the
  -- default) the pages show it by the line
  function expired_qty(p_item_id number, p_warehouse_id number default null) return number;
  procedure delete_line(p_line_id number);
  procedure recalc(p_doc_id number);                     -- a draft sale: reprice first
  procedure reprice(p_doc_id number);                    -- the promotions and the discount of the document
  procedure set_doc_discount(p_doc_id number, p_pct number default 0, p_amount number default 0,
                             p_reason varchar2 default null);   -- on the whole document, with a reason
  procedure delete_doc(p_doc_id number);                 -- a draft only
  procedure set_payment(p_doc_id number, p_payment varchar2);  -- a draft: CASH, CARD (CREDIT not retail)
  function post_doc(p_doc_id number) return number;     -- returns the number of the document
  procedure cancel_doc(p_doc_id number);                 -- a posted one, while its Z is open
  -- the return of an invoice: a draft delivery note of return (DEP of a sale, DEA of a purchase) with its
  -- lines; posted, its credit note is made from it (invoice_from). Not an invoice with cards (MM-129)
  function credit_note(p_doc_id number) return number;
  -- an invoice (or a credit note) from posted delivery notes of one customer or supplier: its kind is
  -- the one whose REF_TYPE is the kind of the note; their lines into it; a note into one invoice only
  function invoice_from(p_note_id number, p_doc_date date default trunc(sysdate)) return number;  -- a new draft
  procedure add_note(p_invoice_id number, p_note_id number);            -- one more note into a draft

  -- the stock by hand
  procedure adjust_stock(p_item_id number, p_qty number, p_note varchar2, p_warehouse_id number default null);
  -- out of the stock of its warehouse, from one layer of FIFO (an expired one, a lot recalled), not the
  -- oldest: p_qty up to what is left of it (MM-197)
  procedure withdraw_layer(p_fifo_id number, p_qty number, p_note varchar2);

  -- the cash register: one open Z at a time
  function open_z(p_register_id number, p_cash number default 0) return number;
  procedure cash_in_out(p_register_id number, p_amount number, p_note varchar2); -- + in, - out
  function open_z_of(p_register_id number) return number;  -- null when closed
  function close_z(p_register_id number) return number;    -- returns the id of the Z

  -- the cards with serial numbers (items with SERIAL_TRACKED = 'Y'); the PIN is kept encrypted
  function load_serial(p_item_id number, p_serial varchar2, p_pin varchar2 default null,
                       p_note varchar2 default null) return number;     -- straight to the stock (+1)
  function add_serial(p_line_id number, p_serial varchar2, p_pin varchar2 default null) return number;
                                                                         -- to a line of a draft purchase
  function sell_serial(p_doc_id number, p_item_id number default null,
                       p_serial varchar2 default null) return number;   -- the oldest available, or this one
  function sell_serials(p_doc_id number, p_item_id number, p_qty number) return number;
                                                                         -- p_qty of the oldest: how many
  procedure release_serial(p_serial_id number);                         -- back from a draft sale
  function reveal_pin(p_serial_id number, p_user varchar2 default null) return varchar2;
  function receipt_pin(p_serial_id number) return varchar2;             -- a card sold today

  -- baskets and sets (kits): what one has (p_qty 0: out), made before (assemble_kit; a negative
  -- quantity takes them apart), or sold before they are made (post_doc: the ready ones first)
  procedure set_component(p_kit_id number, p_component_id number, p_qty number);
  procedure assemble_kit(p_kit_id number, p_qty number, p_note varchar2 default null);
  function kit_cost(p_kit_id number) return number;

  -- promotions: PCT (% off), NM (buy N get M free), BUNDLE (items together for a price); their items
  -- or categories (promo_item: p_qty 0 out; a bundle: items only, with the quantity each)
  function new_promo(p_name varchar2, p_kind varchar2, p_from date, p_to date, p_pct number default null,
                     p_buy number default null, p_free number default null,
                     p_price number default null) return number;
  procedure promo_item(p_promo_id number, p_item_id number default null, p_category_id number default null,
                       p_qty number default 1);
  procedure promo_active(p_promo_id number, p_active varchar2);         -- 'Y' or 'N'

  -- clothes and shoes: a variant of a model (a colour and/or a size), an item of its own; the first one
  -- makes the item a model (not sold, no stock); model_price: the price to the model and its variants
  function make_variant(p_model_id number, p_color_id number default null, p_size_id number default null,
                        p_barcode varchar2 default null) return number;
  procedure model_price(p_model_id number, p_price number);

  -- receipts from customers and payments to suppliers (what settles the invoices on credit): CASH,
  -- CARD or BANK; with a register (CASH, CARD): a move of its open Z too
  function receive(p_customer_id number, p_amount number, p_method varchar2 default 'CASH',
                   p_date date default trunc(sysdate), p_register_id number default null,
                   p_notes varchar2 default null) return number;
  function pay(p_supplier_id number, p_amount number, p_method varchar2 default 'BANK',
               p_date date default trunc(sysdate), p_register_id number default null,
               p_notes varchar2 default null) return number;
  procedure cancel_payment(p_payment_id number);

  -- reservations (e.g. New Year cakes): a name, a phone, the day of the pickup; their quantities are
  -- reserved (MM_ITEM_AVAIL) until the delivery, a receipt that counts the deposit
  function new_reservation(p_name varchar2, p_phone varchar2, p_pickup_date date,
                           p_customer_id number default null, p_notes varchar2 default null,
                           p_created_by varchar2 default null) return number;
  -- an order (a reservation from the pages, of today or later): what of a line was picked (0 .. its
  -- quantity), the order ready or not; for a customer on credit, a delivery note instead of a receipt
  procedure pick(p_res_id number, p_item_id number, p_qty number);
  procedure set_ready(p_res_id number, p_ready varchar2 default 'Y');
  -- an order of a customer from the page of the shop: for today, its token (the page of its status), at
  -- most 3 open ones a phone (MM-188); confirmed by the shop (a call), or cancelled by the customer
  -- while not confirmed
  function online_order(p_name varchar2, p_phone varchar2, p_notes varchar2, p_token varchar2) return number;
  procedure confirm_order(p_res_id number);
  procedure cancel_online(p_token varchar2);
  function deliver_note(p_res_id number) return number;                -- a draft DAP of its lines
  procedure reserve(p_res_id number, p_item_id number, p_qty number, p_price number default null);  -- 0: out
  procedure take_deposit(p_res_id number, p_register_id number, p_amount number,
                         p_payment varchar2 default 'CASH');
  function deliver(p_res_id number, p_register_id number, p_payment varchar2 default 'CASH') return number;
  procedure cancel_reservation(p_res_id number, p_register_id number default null,
                               p_refund varchar2 default 'Y');

  -- the count of the stock: start, scan (from the phones), post
  function start_count(p_name varchar2, p_warehouse_id number default null) return number;   -- (none: the main one)
  function scan(p_count_id number, p_code varchar2, p_qty number default 1,
                p_mode varchar2 default 'ADD', p_device varchar2 default null) return number;
  procedure post_count(p_count_id number);
  procedure cancel_count(p_count_id number);

  -- myDATA of AADE (mm-api MyData.java sends them): a posted invoice or credit note of a sale to be
  -- sent (state Q); what AADE answered: sent (its MARK, UID, QR), failed (the error), its
  -- cancellation sent (X). MYDATA_AUTO Y in MM_SETTING: post_doc queues them by itself
  procedure mydata_queue(p_doc_id number);
  procedure mydata_sent(p_doc_id number, p_mark number, p_uid varchar2, p_qr varchar2);
  procedure mydata_failed(p_doc_id number, p_error varchar2);
  procedure mydata_cancelled(p_doc_id number, p_cancel_mark number);

  -- the scratch tickets (MM_SCRATCH_GAME): a game (έκδοση) and the item it is sold as, the tickets of a
  -- pack; a pack loaded from the barcode of one of its tickets (14 digits) or its game and pack (11):
  -- its tickets 000.. as serials (the barcode of each), into the stock; how many. A prize paid from the
  -- drawer of the till (a move out, «Κέρδος σκρατς»)
  procedure scratch_game(p_game varchar2, p_item_id number, p_pack_size number default 300);
  function load_pack(p_code varchar2, p_count number default null) return number;
  procedure scratch_prize(p_register_id number, p_amount number, p_ticket varchar2 default null);
  -- the tickets of a pack not sold, back to the supplier (the barcode of one of them, or game and pack):
  -- void (X), out of the stock in one move; how many. Not while one of them is in a receipt being written
  function return_pack(p_code varchar2) return number;

  -- an order to the suppliers from the minimum stock (MM_MIN_STOCK): for each supplier (the last one
  -- an item was bought from) a draft delivery note of purchase (DPA: that one, when there is a draft
  -- already) with what is missing (whole pieces), at the cost of the item; printed as an order, its
  -- quantities set when the goods come, then posted. Not the items with serials (loaded one by one), nor
  -- those without a supplier yet. How many lines went in
  function order_missing(p_supplier_id number default null) return number;

  -- the minimum stock of an item in a warehouse: the main one, MM_ITEM.MIN_STOCK; a branch,
  -- MM_WAREHOUSE_MIN (0: none). Below it in a branch (MM_WAREHOUSE_MIN_STOCK): goods from the central
  -- store, a draft DEN to the branch (that one, when there is a draft already) with what is missing
  -- (whole pieces), not more than the central store has; checked, posted when they leave. Not the items
  -- with serials, nor the sets. How many lines went in
  procedure set_min(p_warehouse_id number, p_item_id number, p_min number);
  function transfer_missing(p_warehouse_id number) return number;

  -- the points of the retail customers (MM_POINTS): a card for a customer (EAN-13 2990 + its id), the
  -- customer of a card; the customer of a draft receipt (null: none, its points not used); points used
  -- on it (0: none): at least POINTS_MIN, not more than it has, as the discount of the receipt
  -- (POINT_VALUE euros each). Posted: its points used taken, POINTS_PER_EURO for each euro given
  function new_card(p_customer_id number) return varchar2;
  function card_customer(p_card varchar2) return number;
  procedure set_doc_customer(p_doc_id number, p_customer_id number);
  procedure use_points(p_doc_id number, p_points number);

  -- FIFO (MM_FIFO, MM_FIFO_OUT): built by every move of the stock (stock_move); all of it again from
  -- the moves, of one item or of all (INSTALL.sql does it, after the demo rows)
  procedure fifo_rebuild(p_item_id number default null);

  -- the backup of the database (db/backup.ps1) says how it went: p_ok Y (p_text its file) or N (p_text
  -- the error); MM_BACKUP_STATE tells the pages when the last good one is too old
  procedure backup_done(p_ok varchar2, p_text varchar2);

  -- the buttons of the till (MM_TILE_GROUP, MM_TILE; errors MM-132): a group new (p_id null: at the end) or
  -- changed, out with its tiles; an item into a group (at its end; not a model, not inactive), a tile out;
  -- a group (p_kind G) or a tile (T) one place before (p_dir -1) or after (+1); the short number of an item
  -- (PLU, null: none): not the PLU, the code or the barcode of another item
  function tile_group_save(p_id number, p_name varchar2, p_color varchar2, p_active varchar2) return number;
  procedure tile_group_delete(p_id number);
  function tile_add(p_group_id number, p_item_id number) return number;
  procedure tile_delete(p_id number);
  procedure tile_move(p_kind varchar2, p_id number, p_dir number);
  procedure set_plu(p_item_id number, p_plu number);

  -- the options at the till (MM_OPTION_GROUP, MM_OPTION, MM_ITEM_OPTION; errors MM-132): a group new (p_id
  -- null) or changed (pick O one, M any; required: of a pick O), out with its options; an option new or
  -- changed (its price with VAT, >= 0; is_default: the one of its group, the others not), out (used on a
  -- receipt already: not, made inactive instead); a group (p_kind G) or an option (O) one place before or
  -- after; the groups of an item (p_on Y: in, N: out)
  function option_group_save(p_id number, p_name varchar2, p_pick varchar2, p_required varchar2,
                             p_active varchar2) return number;
  procedure option_group_delete(p_id number);
  function option_save(p_id number, p_group_id number, p_name varchar2, p_price number, p_default varchar2,
                       p_active varchar2) return number;
  procedure option_delete(p_id number);
  procedure option_move(p_kind varchar2, p_id number, p_dir number);
  procedure item_option(p_item_id number, p_group_id number, p_on varchar2);
  -- the options by category (MM_CATEGORY_OPTION, MM_OPTION_CATEGORY): a group on a category (Y) or off (N);
  -- an option only for a category too (Y) or not (N; none left: for all). item_option is of one item: Y it
  -- has the group (of its category: its exception N out), N it does not (of its category: an exception N)
  -- a line with its options (p_options: their ids, comma separated; null: none chosen): only the active
  -- options of the groups of the item, one of a group O; a required group without one: its default, else
  -- refused; the price of the line its price (default_price) and the extras; the options with the line
  -- (MM_DOC_LINE_OPTION) and their text (MM_DOC_LINE.OPTIONS: "Μέτριος, Βρώμης +0,30")
  function add_line_options(p_doc_id number, p_item_id number, p_qty number, p_options varchar2) return number;
  -- the number at the counter of a posted retail receipt with an item of the buttons of the till (MM_TILE):
  -- the next of the day (all the registers), once; null: none of them
  function counter_ticket(p_doc_id number) return number;
  -- the materials of an option (MM_OPTION_COMPONENT): more of a material (qty > 0) or less of one of the
  -- recipe (< 0); 0: out; per recipe (p_per_recipe Y): its qty times what the recipe of the item has of it
  -- (Διπλός: 1, a dose more). A material: not a kit, not with serials, not a model (errors MM-132)
  procedure option_component(p_option_id number, p_component_id number, p_qty number,
                             p_per_recipe varchar2 default 'N');
  procedure category_option(p_category_id number, p_group_id number, p_on varchar2);
  procedure option_category(p_option_id number, p_category_id number, p_on varchar2);

end mm_core;
/

create or replace package body mm_core as

  g_by_cost boolean := false;               -- a line of a transfer at a cost of its own (add_by_cost)

  procedure fail(p_no pls_integer, p_text varchar2) is
  begin
    raise_application_error(-20100 - p_no, 'MM-' || to_char(100 + p_no) || ': ' || p_text);
  end;

  procedure points_of(p_doc_id number);     -- (below: the points of a receipt posted)
  function fifo_unit(p_item_id number) return number;   -- (below: the cost of the newest layer)

  function tracked(p_item_id number) return boolean is
    v varchar2(1);
  begin
    select serial_tracked into v from mm_item where id = p_item_id;
    return v = 'Y';
  exception
    when no_data_found then return false;
  end;

  -- the cards of a line of a draft: a sale gives them back, a purchase forgets them
  procedure release_line(p_line_id number) is
  begin
    update mm_serial set status = 'A', out_line_id = null, out_doc_id = null
    where out_line_id = p_line_id and status = 'R';
    delete from mm_serial where in_line_id = p_line_id and status = 'N';
  end;

  -- a model is not sold, counted, reserved or put in a basket: its variants are
  procedure not_model(p_item_id number) is
    m varchar2(1);
    c varchar2(20);
  begin
    select is_model, code into m, c from mm_item where id = p_item_id;
    if m = 'Y' then
      fail(61, 'Το ' || c || ' είναι μοντέλο: διάλεξε χρώμα και μέγεθος');
    end if;
  exception
    when no_data_found then null;
  end;

  -- a retail receipt: at most MAX_PER_SALE of an item (p_extra: what is about to be added); an
  -- invoice of sale has no limit (a reseller takes 50 cards: 50 serials on one line)
  procedure check_max(p_doc_id number, p_item_id number, p_extra number) is
    m number;
    c varchar2(20);
    q number;
    n number;
  begin
    select count(*) into n from mm_doc d where d.id = p_doc_id and d.doc_type = 'ALP';
    if n = 0 then
      return;
    end if;
    select max_per_sale, code into m, c from mm_item where id = p_item_id;
    if m is null then
      return;
    end if;
    select nvl(sum(qty), 0) into q from mm_doc_line where doc_id = p_doc_id and item_id = p_item_id;
    if q + p_extra > m then
      fail(57, 'Το ' || c || ' πουλιέται το πολύ ' || m || ' ανά απόδειξη λιανικής');
    end if;
  end;

  -- ---------------------------------------------------------------------------------------------
  function afm_ok(p_afm varchar2) return varchar2 is
    s pls_integer := 0;
  begin
    if p_afm is null or not regexp_like(p_afm, '^[0-9]{9}$') or p_afm = '000000000' then
      return 'N';
    end if;
    for i in 1 .. 8 loop
      s := s + to_number(substr(p_afm, i, 1)) * power(2, 9 - i);
    end loop;
    return case when mod(mod(s, 11), 10) = to_number(substr(p_afm, 9, 1)) then 'Y' else 'N' end;
  end;

  function ean_ok(p_code varchar2) return varchar2 is
    s pls_integer := 0;
    n pls_integer;
  begin
    if p_code is null or not regexp_like(p_code, '^([0-9]{8}|[0-9]{12,14})$') then
      return 'N';
    end if;
    n := length(p_code);
    -- from the right, without the check digit: 3, 1, 3, ...
    for i in 1 .. n - 1 loop
      s := s + to_number(substr(p_code, n - i, 1)) * case when mod(i, 2) = 1 then 3 else 1 end;
    end loop;
    return case when mod(10 - mod(s, 10), 10) = to_number(substr(p_code, n, 1)) then 'Y' else 'N' end;
  end;

  function find_item(p_code varchar2, p_active varchar2 default 'Y') return number is
    v number;
  begin
    select min(id) into v from mm_item
    where (barcode = trim(p_code) or code = upper(trim(p_code)))
      and (p_active = 'N' or active = 'Y');
    if v is null and regexp_like(trim(p_code), '^[0-9]{1,5}$') then
      select min(id) into v from mm_item where plu = to_number(trim(p_code)) and (p_active = 'N' or active = 'Y');
    end if;
    -- a part of a car by one of its codes (MM_PART_CODE: an item of the shop, of one brand only)
    if v is null and length(regexp_replace(upper(p_code), '[^0-9A-Z]', '')) >= 3 then
      select case when count(*) = 1 then min(i.id) end into v
      from mm_part_code pc join mm_item i on i.id = pc.item_id
      where pc.norm = regexp_replace(upper(p_code), '[^0-9A-Z]', '') and (p_active = 'N' or i.active = 'Y');
    end if;
    return v;
  end;

  -- ---------------------------------------------------------------------------------------------
  procedure amounts(p_price number, p_qty number, p_discount number, p_rate number, p_incl varchar2,
                    o_net out number, o_vat out number, o_total out number) is
    g number := round(p_price * p_qty * (1 - nvl(p_discount, 0) / 100), 2);
  begin
    if p_incl = 'Y' then
      o_total := g;
      o_net := round(g / (1 + p_rate / 100), 2);
      o_vat := o_total - o_net;
    else
      o_net := g;
      o_vat := round(g * p_rate / 100, 2);
      o_total := o_net + o_vat;
    end if;
  end;

  function doc_type_row(p_code varchar2) return mm_doc_type%rowtype is
    t mm_doc_type%rowtype;
  begin
    select * into t from mm_doc_type where code = p_code;
    return t;
  exception
    when no_data_found then fail(1, 'Άγνωστο είδος παραστατικού ' || p_code);
  end;

  function default_price(p_doc_type varchar2, p_item_id number) return number is
    t mm_doc_type%rowtype := doc_type_row(p_doc_type);
    i mm_item%rowtype;
    r number;
    fuel number;
  begin
    select * into i from mm_item where id = p_item_id;
    -- a fuel (MM_FUEL): its price per litre, to three decimals (not into I.PRICE: two decimals)
    select nvl(max(price), i.price) into fuel from mm_fuel where item_id = p_item_id;
    if t.side = 'P' then
      return i.cost;
    elsif t.prices_incl_vat = 'Y' then
      return fuel;
    elsif i.wholesale_price is not null then
      return i.wholesale_price;
    end if;
    select rate into r from mm_vat where code = i.vat_code;
    return round(fuel / (1 + r / 100), 4);
  end;

  -- the document locked, for a change: it must be a draft
  function draft(p_doc_id number) return mm_doc%rowtype is
    d mm_doc%rowtype;
  begin
    select * into d from mm_doc where id = p_doc_id for update;
    if d.status <> 'D' then
      fail(2, 'Το παραστατικό ' || d.doc_type || ' ' || d.doc_no || ' δεν είναι πρόχειρο');
    end if;
    return d;
  exception
    when no_data_found then fail(3, 'Δεν υπάρχει παραστατικό ' || p_doc_id);
  end;

  -- ---------------------------------------------------------------------------------------------
  function main_warehouse return number is
    v number;
  begin
    select min(id) into v from mm_warehouse where main = 'Y';
    return v;
  end;

  procedure set_reason(p_doc_id number, p_reason varchar2) is
    d mm_doc%rowtype := draft(p_doc_id);
  begin
    if d.doc_type <> 'DAN' then
      fail(94, 'Αιτία έχει μόνο το δελτίο ανάλωσης');
    end if;
    if p_reason is not null and upper(p_reason) not in ('USE', 'DAMAGE', 'SAMPLE', 'EXPIRED') then
      fail(94, 'Αιτία ανάλωσης: USE (ανάλωση), DAMAGE (φθορά), SAMPLE (δείγμα), EXPIRED (λήξη)');
    end if;
    update mm_doc set reason = upper(p_reason) where id = p_doc_id;
  end;

  function new_doc(p_doc_type varchar2, p_customer_id number default null, p_supplier_id number default null,
                   p_register_id number default null, p_payment varchar2 default 'CASH',
                   p_doc_date date default trunc(sysdate), p_warehouse_id number default null,
                   p_to_warehouse_id number default null) return number is
    t mm_doc_type%rowtype := doc_type_row(p_doc_type);
    v number;
    wh number := p_warehouse_id;
  begin
    if t.side = 'T' then                  -- a transfer: two warehouses, no partner, no register
      if p_customer_id is not null or p_supplier_id is not null or p_register_id is not null then
        fail(94, 'Η ενδοδιακίνηση και η ανάλωση δεν έχουν πελάτη, προμηθευτή ή ταμείο');
      end if;
      if t.code = 'DAN' then              -- a consumption: one warehouse, out of it
        if p_to_warehouse_id is not null then
          fail(94, 'Η ανάλωση δεν έχει αποθήκη παραλαβής');
        end if;
      else
        select count(*) into v from mm_warehouse where id = p_to_warehouse_id and active = 'Y';
        if v = 0 or p_to_warehouse_id = nvl(wh, main_warehouse) then
          fail(94, 'Η ενδοδιακίνηση θέλει άλλη ενεργή αποθήκη παραλαβής');
        end if;
      end if;
    elsif p_to_warehouse_id is not null then
      fail(94, 'Αποθήκη παραλαβής έχει μόνο η ενδοδιακίνηση');
    end if;
    if wh is null and p_register_id is not null then
      select max(warehouse_id) into wh from mm_register where id = p_register_id;
    end if;
    wh := nvl(wh, main_warehouse);
    select count(*) into v from mm_warehouse where id = wh and active = 'Y';
    if v = 0 then
      fail(93, 'Δεν υπάρχει ενεργή αποθήκη ' || wh);
    end if;
    if t.side = 'S' and p_supplier_id is not null or t.side = 'P' and p_customer_id is not null then
      fail(4, 'Το ' || t.name || ' θέλει ' || case t.side when 'S' then 'πελάτη' else 'προμηθευτή' end);
    end if;
    if t.side = 'P' and p_register_id is not null then
      fail(5, 'Οι αγορές δεν περνούν από ταμείο');
    end if;
    insert into mm_doc (doc_type, customer_id, supplier_id, register_id, payment, doc_date, warehouse_id, to_warehouse_id)
    values (p_doc_type, p_customer_id, p_supplier_id, p_register_id,
            case when t.side = 'T' then 'CREDIT' else p_payment end, p_doc_date, wh, p_to_warehouse_id)
    returning id into v;
    return v;
  end;

  -- the promotions of the day of a draft sale on its lines, then the discount of the document spread
  -- over them (by value: the VAT of each rate stays right); every line once more: net, VAT, total
  procedure reprice(p_doc_id number) is
    type t_line is record (id number, item_id number, parent_id number, cat_id number, qty number, base number,
                           rate number, pdisc number, ddisc number, promo number, used boolean);
    type t_lines is table of t_line index by pls_integer;
    l t_lines;
    n pls_integer := 0;
    d mm_doc%rowtype;
    t mm_doc_type%rowtype;

    function in_promo(i pls_integer, p_promo number) return boolean is
      c number;
    begin
      select count(*) into c from mm_promo_item
      where promo_id = p_promo and (item_id in (l(i).item_id, l(i).parent_id) or category_id = l(i).cat_id);
      return c > 0;
    end;
  begin
    select * into d from mm_doc where id = p_doc_id;
    t := doc_type_row(d.doc_type);
    -- (the sales whose lines are keyed in: a receipt, a note, a TDA; an invoice of notes keeps their lines)
    if not (d.status = 'D' and t.side = 'S' and t.stock_sign = -1) then
      return;
    end if;
    for x in (select dl.id, dl.item_id, i.parent_id, i.category_id, dl.qty, dl.price, dl.discount, dl.vat_rate
              from mm_doc_line dl join mm_item i on i.id = dl.item_id
              where dl.doc_id = p_doc_id order by dl.line_no) loop
      n := n + 1;
      l(n).id := x.id; l(n).item_id := x.item_id; l(n).parent_id := x.parent_id;
      l(n).cat_id := x.category_id; l(n).qty := x.qty;
      l(n).base := round(x.price * x.qty * (1 - x.discount / 100), 2);
      l(n).rate := x.vat_rate; l(n).pdisc := 0; l(n).ddisc := 0; l(n).promo := null; l(n).used := false;
    end loop;

    -- the promotions are of the till: a retail receipt only (an invoice of sale has its wholesale
    -- price); the discount of the document (step 4) is for every sale
    -- 1. bundles: as many times as all their items are there
    for p in (select * from mm_promo where kind = 'BUNDLE' and active = 'Y' and d.doc_type = 'ALP'
              and d.doc_date between date_from and date_to order by id) loop
      declare
        type t_num is table of number index by pls_integer;
        first_line t_num;     -- by component: the line that takes its part
        part t_num;           -- by component: its value in one bundle
        times number;
        value_ number := 0;
        k pls_integer := 0;
        ok boolean := true;
        q number;
        f pls_integer;
        disc number;
        given number := 0;
      begin
        for c in (select item_id, qty from mm_promo_item where promo_id = p.id and item_id is not null order by id) loop
          k := k + 1;
          q := 0; f := null;
          for i in 1 .. n loop
            if not l(i).used and l(i).item_id = c.item_id and l(i).qty > 0 then
              q := q + l(i).qty;
              f := nvl(f, i);
            end if;
          end loop;
          if f is null then
            ok := false;
            exit;
          end if;
          times := least(nvl(times, q), floor(q / c.qty));
          first_line(k) := f;
          part(k) := c.qty * l(f).base / l(f).qty;
          value_ := value_ + part(k);
        end loop;
        if ok and k > 0 and times >= 1 and value_ > p.bundle_price then
          disc := round(times * (value_ - p.bundle_price), 2);
          for j in 1 .. k loop
            declare
              x number := case when j = k then disc - given else round(disc * part(j) / value_, 2) end;
            begin
              l(first_line(j)).pdisc := l(first_line(j)).pdisc + x;
              l(first_line(j)).promo := p.id;
              given := given + x;
            end;
          end loop;
          for i in 1 .. n loop          -- the lines of its items: no other promotion
            for c in (select 1 from mm_promo_item where promo_id = p.id and item_id = l(i).item_id) loop
              l(i).used := true;
              l(i).promo := p.id;
            end loop;
          end loop;
        end if;
      end;
    end loop;

    -- 2. buy N get M free: the cheapest pieces of the pool free
    for p in (select * from mm_promo where kind = 'NM' and active = 'Y' and d.doc_type = 'ALP'
              and d.doc_date between date_from and date_to order by id) loop
      declare
        units number := 0;
        free_ number;
        best pls_integer;
        taken boolean;
        type t_flag is table of boolean index by pls_integer;
        done t_flag;
        take number;
      begin
        for i in 1 .. n loop
          if not l(i).used and in_promo(i, p.id) then
            units := units + floor(l(i).qty);
          end if;
        end loop;
        free_ := floor(units / (p.buy_qty + p.free_qty)) * p.free_qty;
        if free_ > 0 then
          loop
            exit when free_ = 0;
            best := null;
            for i in 1 .. n loop
              if not l(i).used and not done.exists(i) and floor(l(i).qty) > 0 and in_promo(i, p.id) then
                if best is null or l(i).base / l(i).qty < l(best).base / l(best).qty then
                  best := i;
                end if;
              end if;
            end loop;
            exit when best is null;
            take := least(free_, floor(l(best).qty));
            l(best).pdisc := l(best).pdisc + round(take * l(best).base / l(best).qty, 2);
            l(best).promo := p.id;
            free_ := free_ - take;
            done(best) := true;
          end loop;
          for i in 1 .. n loop
            if not l(i).used and in_promo(i, p.id) then
              l(i).used := true;
            end if;
          end loop;
        end if;
      end;
    end loop;

    -- 3. % off: the best one for each line still free
    for i in 1 .. n loop
      if not l(i).used then
        for p in (select pr.id, pr.pct from mm_promo pr
                  where pr.kind = 'PCT' and pr.active = 'Y' and d.doc_type = 'ALP'
                    and d.doc_date between pr.date_from and pr.date_to
                    and exists (select 1 from mm_promo_item x where x.promo_id = pr.id
                                and (x.item_id in (l(i).item_id, l(i).parent_id) or x.category_id = l(i).cat_id))
                  order by pr.pct desc, pr.id fetch first 1 row only) loop
          l(i).pdisc := round(l(i).base * p.pct / 100, 2);
          l(i).promo := p.id;
        end loop;
      end if;
    end loop;

    -- 4. the discount of the document, spread by the value of each line after its promotion
    declare
      tot number := 0;
      dd number;
      given number := 0;
      big pls_integer;
    begin
      for i in 1 .. n loop
        tot := tot + (l(i).base - l(i).pdisc);
        if big is null or l(i).base - l(i).pdisc > l(big).base - l(big).pdisc then
          big := i;
        end if;
      end loop;
      dd := least(tot, d.disc_amount + round(tot * d.disc_pct / 100, 2));
      if dd > 0 and tot > 0 then
        for i in 1 .. n loop
          l(i).ddisc := round(dd * (l(i).base - l(i).pdisc) / tot, 2);
          given := given + l(i).ddisc;
        end loop;
        l(big).ddisc := l(big).ddisc + (dd - given);
      end if;
    end;

    -- 5. the lines again
    for i in 1 .. n loop
      declare
        g number := greatest(l(i).base - l(i).pdisc - l(i).ddisc, 0);
        ne number; va number; tt number;
      begin
        if t.prices_incl_vat = 'Y' then
          tt := g; ne := round(g / (1 + l(i).rate / 100), 2); va := tt - ne;
        else
          ne := g; va := round(g * l(i).rate / 100, 2); tt := ne + va;
        end if;
        update mm_doc_line
        set promo_id = case when l(i).pdisc > 0 then l(i).promo end,
            promo_disc = l(i).pdisc, doc_disc = l(i).ddisc, net = ne, vat = va, total = tt
        where id = l(i).id;
      end;
    end loop;
  end;

  procedure recalc(p_doc_id number) is
  begin
    reprice(p_doc_id);
    update mm_doc d
    set (net, vat, total) = (select nvl(sum(l.net), 0), nvl(sum(l.vat), 0), nvl(sum(l.total), 0)
                             from mm_doc_line l where l.doc_id = d.id)
    where d.id = p_doc_id;
  end;

  -- the lines of a transfer (add_line): a line for each cost of the layers it will take in the warehouse
  -- it goes from (FIFO, after what this document has of it already); beyond them, the cost of the item
  function add_by_cost(p_doc_id number, p_wh number, p_item_id number, p_qty number) return number is
    skip number;
    r number := p_qty;
    q number;
    prev number;
    acc number := 0;
    id_ number;
  begin
    select nvl(sum(qty), 0) into skip from mm_doc_line where doc_id = p_doc_id and item_id = p_item_id;
    for f in (select left_, unit_cost from mm_fifo where item_id = p_item_id and warehouse_id = p_wh
              and left_ > 0 order by id) loop
      exit when r <= 0;
      if skip >= f.left_ then
        skip := skip - f.left_;                 -- taken by the lines before
      else
        q := least(r, f.left_ - skip);
        skip := 0;
        if prev is not null and f.unit_cost <> prev then
          g_by_cost := true;
          id_ := add_line(p_doc_id, p_item_id, acc, prev);
          acc := 0;
        end if;
        prev := f.unit_cost;
        acc := acc + q;
        r := r - q;
      end if;
    end loop;
    if r > 0 then                               -- beyond the stock there: the cost of its newest layer
      if prev is not null and fifo_unit(p_item_id) <> prev then
        g_by_cost := true;
        id_ := add_line(p_doc_id, p_item_id, acc, prev);
        acc := 0;
      end if;
      prev := fifo_unit(p_item_id);
      acc := acc + r;
    end if;
    g_by_cost := true;
    id_ := add_line(p_doc_id, p_item_id, acc, prev);
    g_by_cost := false;
    return id_;
  exception
    when others then
      g_by_cost := false;
      raise;
  end;

  -- a sale out of the stock of an item with expired goods left: refused when the shop says so (EXPIRED_SALE)
  procedure check_expired(d mm_doc%rowtype, t mm_doc_type%rowtype, p_item_id number) is
    v varchar2(400);
    n number;
    c varchar2(40);
  begin
    if not (t.side = 'S' and t.stock_sign = -1) then
      return;
    end if;
    select max(upper(trim(value))) into v from mm_setting where name = 'EXPIRED_SALE';
    if nvl(v, 'WARN') <> 'BLOCK' then
      return;
    end if;
    n := expired_qty(p_item_id, d.warehouse_id);
    if n > 0 then
      select code into c from mm_item where id = p_item_id;
      fail(96, 'Το ' || c || ' έχει ' || n || ' ληγμένα στην αποθήκη: πρώτα η απόσυρσή τους (Λήξεις)');
    end if;
  end;

  function add_line(p_doc_id number, p_item_id number, p_qty number,
                    p_price number default null, p_discount number default 0) return number is
    d mm_doc%rowtype := draft(p_doc_id);
    t mm_doc_type%rowtype := doc_type_row(d.doc_type);
    i mm_item%rowtype;
    r number;
    p number;
    n number; v number; tot number;
    ln number;
    id_ number;
  begin
    begin
      select * into i from mm_item where id = p_item_id;
    exception
      when no_data_found then fail(6, 'Δεν υπάρχει είδος ' || p_item_id);
    end;
    if i.active = 'N' then
      fail(7, 'Το είδος ' || i.code || ' δεν είναι ενεργό');
    end if;
    if i.serial_tracked = 'Y' and not (t.side = 'P' and t.stock_sign = 1) then
      fail(27, 'Το ' || i.code || ' έχει serials: πώληση με sell_serial, φόρτωση με δελτίο παραλαβής');
    end if;
    not_model(p_item_id);
    check_max(p_doc_id, p_item_id, p_qty);
    check_expired(d, t, p_item_id);
    if t.side = 'T' then                        -- a transfer: at cost, by the layers; no VAT
      if i.kit = 'Y' then
        fail(94, 'Το σετ ' || i.code || ' δεν μεταφέρεται: μεταφέρονται τα είδη του');
      end if;
      if not g_by_cost then                   -- (a price given: not taken, the cost)
        return add_by_cost(p_doc_id, d.warehouse_id, p_item_id, p_qty);
      end if;
      g_by_cost := false;
    end if;
    select rate into r from mm_vat where code = i.vat_code;
    if t.side = 'T' then
      r := 0;
    end if;
    p := nvl(p_price, default_price(d.doc_type, p_item_id));
    amounts(p, p_qty, p_discount, r, t.prices_incl_vat, n, v, tot);
    select nvl(max(line_no), 0) + 1 into ln from mm_doc_line where doc_id = p_doc_id;
    insert into mm_doc_line (doc_id, line_no, item_id, qty, price, discount, vat_code, vat_rate, net, vat, total)
    values (p_doc_id, ln, p_item_id, p_qty, p, nvl(p_discount, 0), i.vat_code, r, n, v, tot)
    returning id into id_;
    recalc(p_doc_id);
    return id_;
  end;

  function expired_qty(p_item_id number, p_warehouse_id number default null) return number is
    n number;
  begin
    select nvl(sum(left_), 0) into n from mm_fifo
    where item_id = p_item_id and (p_warehouse_id is null or warehouse_id = p_warehouse_id)
      and left_ > 0 and expires < trunc(sysdate);
    return n;
  end;

  procedure set_expiry(p_line_id number, p_expires date) is
    l mm_doc_line%rowtype;
    d mm_doc%rowtype;
    t mm_doc_type%rowtype;
  begin
    begin
      select * into l from mm_doc_line where id = p_line_id;
    exception
      when no_data_found then fail(92, 'Δεν υπάρχει γραμμή ' || p_line_id);
    end;
    d := draft(l.doc_id);
    t := doc_type_row(d.doc_type);
    if not (t.side = 'P' and t.stock_sign = 1) then
      fail(92, 'Ημερομηνία λήξης μπαίνει στην παραλαβή από προμηθευτή (δελτίο παραλαβής, τιμολόγιο - δελτίο παραλαβής)');
    end if;
    update mm_doc_line set expires = trunc(p_expires) where id = p_line_id;
  end;

  procedure set_lot(p_line_id number, p_lot varchar2) is
    l mm_doc_line%rowtype;
    d mm_doc%rowtype;
    t mm_doc_type%rowtype;
    v varchar2(400) := upper(trim(p_lot));
  begin
    begin
      select * into l from mm_doc_line where id = p_line_id;
    exception
      when no_data_found then fail(92, 'Δεν υπάρχει γραμμή ' || p_line_id);
    end;
    d := draft(l.doc_id);
    t := doc_type_row(d.doc_type);
    if not (t.side = 'P' and t.stock_sign = 1) then
      fail(92, 'Παρτίδα μπαίνει στην παραλαβή από προμηθευτή (δελτίο παραλαβής, τιμολόγιο - δελτίο παραλαβής)');
    end if;
    if length(v) > 40 then
      fail(92, 'Η παρτίδα έχει έως 40 χαρακτήρες');
    end if;
    update mm_doc_line set lot = v where id = p_line_id;
  end;

  procedure update_line(p_line_id number, p_qty number, p_price number, p_discount number default 0) is
    l mm_doc_line%rowtype;
    d mm_doc%rowtype;
    n number; v number; tot number;
  begin
    select * into l from mm_doc_line where id = p_line_id;
    d := draft(l.doc_id);
    -- a fill of a pump (MM_FUEL): its litres and price are those of the pump
    select count(*) into n from mm_fuel_fill where doc_line_id = p_line_id;
    if n > 0 and (p_qty <> l.qty or p_price <> l.price) then
      raise_application_error(-20610, 'MM-610: Τα λίτρα και η τιμή ενός ανεφοδιασμού είναι της αντλίας');
    end if;
    if tracked(l.item_id) and p_qty <> l.qty then
      fail(26, 'Η ποσότητα ενός είδους με serials αλλάζει με τα serials');
    end if;
    check_max(l.doc_id, l.item_id, p_qty - l.qty);
    amounts(p_price, p_qty, p_discount, l.vat_rate, doc_type_row(d.doc_type).prices_incl_vat, n, v, tot);
    update mm_doc_line
    set qty = p_qty, price = p_price, discount = nvl(p_discount, 0), net = n, vat = v, total = tot
    where id = p_line_id;
    recalc(l.doc_id);
  exception
    when no_data_found then fail(8, 'Δεν υπάρχει γραμμή ' || p_line_id);
  end;

  procedure delete_line(p_line_id number) is
    l mm_doc_line%rowtype;
    d mm_doc%rowtype;
  begin
    select * into l from mm_doc_line where id = p_line_id;
    d := draft(l.doc_id);
    release_line(p_line_id);
    delete from mm_doc_line where id = p_line_id;
    recalc(l.doc_id);
  exception
    when no_data_found then fail(8, 'Δεν υπάρχει γραμμή ' || p_line_id);
  end;

  -- the till: the receipt is scanned first, its payment chosen at the end
  procedure set_payment(p_doc_id number, p_payment varchar2) is
    d mm_doc%rowtype := draft(p_doc_id);
  begin
    if p_payment is null or p_payment not in ('CASH', 'CARD', 'CREDIT')
       or d.doc_type = 'ALP' and p_payment = 'CREDIT' then
      fail(11, 'Η απόδειξη λιανικής πληρώνεται με μετρητά ή κάρτα');
    end if;
    update mm_doc set payment = p_payment where id = p_doc_id;
  end;

  procedure delete_doc(p_doc_id number) is
    d mm_doc%rowtype := draft(p_doc_id);
  begin
    for l in (select id from mm_doc_line where doc_id = p_doc_id) loop
      release_line(l.id);
    end loop;
    update mm_reservation set doc_id = null where doc_id = p_doc_id;   -- its delivery again later
    update mm_doc set invoice_id = null where invoice_id = p_doc_id;    -- its notes free again
    delete from mm_doc where id = p_doc_id;
  end;

  -- ---------------------------------------------------------------------------------------------
  -- ---------------------------------------------------------------------------------------------
  -- FIFO: a move of the stock into the layers (MM_TABLES.sql, MM_FIFO)
  procedure fifo_take(p_fifo_id number, p_unit number, p_qty number, m mm_stock_move%rowtype) is
  begin
    update mm_fifo set left_ = left_ - p_qty where id = p_fifo_id;
    insert into mm_fifo_out (fifo_id, move_id, doc_line_id, qty, cost)
    values (p_fifo_id, m.id, m.doc_line_id, p_qty, round(p_qty * p_unit, 4));
  end;

  -- the cost of a piece that comes in without a cost of its own (a return, a count, a shortage): that of
  -- the newest layer of the item (so built again from the moves, the same); none yet: the cost of the item
  function fifo_unit(p_item_id number) return number is
    v number;
  begin
    select /*+ index(mm_fifo mm_fifo_item_ix) */ max(unit_cost) keep (dense_rank last order by id) into v
    from mm_fifo where item_id = p_item_id and qty > 0;
    if v is null then
      select nvl(cost, 0) into v from mm_item where id = p_item_id;
    end if;
    return v;
  end;

  procedure fifo_apply(m mm_stock_move%rowtype) is
    r number := abs(m.qty);
    q number;
    unit number;
    neg number;
    cancel boolean := m.kind = 'DOC' and nvl(m.note, '-') = 'Ακύρωση';   -- (nvl: a null note, false, not null)
    side_ varchar2(1);                        -- of its document: T a transfer
    exp_ date;
    lot_ varchar2(40);
  begin
    -- the cost of the last purchase now (the other way of counting the costs: COST_METHOD LAST)
    unit := fifo_unit(m.item_id);
    update mm_stock_move set unit_last = unit where id = m.id;
    if m.qty > 0 then
      if cancel then
        -- a sale cancelled: what its line took, back to its layers (the newest first)
        for o in (select /*+ leading(s o) use_nl(o) index(s mm_stock_move_doc_ix) index(o mm_fifo_out_move_ix) */
                         o.fifo_id, sum(o.qty) q, sum(o.cost) c
                  from mm_fifo_out o join mm_stock_move s on s.id = o.move_id
                  where s.doc_id = m.doc_id and s.item_id = m.item_id and s.warehouse_id = m.warehouse_id
                    and nvl(s.doc_line_id, -1) = nvl(m.doc_line_id, -1)
                  group by o.fifo_id having sum(o.qty) > 0 order by o.fifo_id desc) loop
          exit when r <= 0;
          q := least(r, o.q);
          update mm_fifo set left_ = left_ + q where id = o.fifo_id;
          insert into mm_fifo_out (fifo_id, move_id, doc_line_id, qty, cost)
          values (o.fifo_id, m.id, m.doc_line_id, -q, -round(o.c * q / o.q, 4));
          r := r - q;
        end loop;
      end if;
      -- a transfer in: the layers of what its line took out of the other warehouse, at their costs (a
      -- shortage here filled first)
      if not cancel and m.doc_line_id is not null then
        select max(t.side) into side_ from mm_doc d join mm_doc_type t on t.code = d.doc_type where d.id = m.doc_id;
      end if;
      if side_ = 'T' then
        for o in (select /*+ leading(s o f) use_nl(o f) index(s mm_stock_move_doc_ix) index(o mm_fifo_out_move_ix) */
                         f.unit_cost, f.expires, f.lot, sum(o.qty) q   -- (the expiry, the lot go with them)
                  from mm_fifo_out o join mm_fifo f on f.id = o.fifo_id join mm_stock_move s on s.id = o.move_id
                  where s.doc_id = m.doc_id and s.doc_line_id = m.doc_line_id
                    and s.item_id = m.item_id and s.warehouse_id <> m.warehouse_id and s.qty < 0
                  group by f.unit_cost, f.expires, f.lot order by min(o.id)) loop
          exit when r <= 0;
          q := least(r, o.q);
          r := r - q;
          for f in (select /*+ index(mm_fifo mm_fifo_wh_ix) */ id, left_ from mm_fifo
                    where item_id = m.item_id and warehouse_id = m.warehouse_id and left_ < 0 order by id) loop
            exit when q <= 0;
            unit := least(q, -f.left_);
            update mm_fifo set left_ = left_ + unit where id = f.id;
            q := q - unit;
          end loop;
          if q > 0 then
            insert into mm_fifo (item_id, move_id, doc_line_id, in_at, qty, unit_cost, left_, warehouse_id, expires, lot)
            values (m.item_id, m.id, m.doc_line_id, m.move_at, q, o.unit_cost, q, m.warehouse_id, o.expires, o.lot);
          end if;
        end loop;
      end if;
      -- a shortage first (sold before it came)
      for f in (select /*+ index(mm_fifo mm_fifo_wh_ix) */ id, left_ from mm_fifo
                where item_id = m.item_id and warehouse_id = m.warehouse_id and left_ < 0 order by id) loop
        exit when r <= 0;
        q := least(r, -f.left_);
        update mm_fifo set left_ = left_ + q where id = f.id;
        r := r - q;
      end loop;
      if r > 0 then
        -- its cost: a receipt from a supplier, the net of its line by piece; else that of the newest layer
        -- (and its expiry: of the line, a receipt of goods)
        select max(case when t.side = 'P' and l.qty <> 0 then round(l.net / l.qty, 4) end), max(l.expires),
               max(l.lot)
        into unit, exp_, lot_
        from mm_doc_line l join mm_doc d on d.id = l.doc_id join mm_doc_type t on t.code = d.doc_type
        where l.id = m.doc_line_id and l.item_id = m.item_id;
        if unit is null then
          unit := fifo_unit(m.item_id);
        end if;
        insert into mm_fifo (item_id, move_id, doc_line_id, in_at, qty, unit_cost, left_, warehouse_id, expires, lot)
        values (m.item_id, m.id, m.doc_line_id, m.move_at, r, unit, r, m.warehouse_id, exp_, lot_);
      end if;
    else
      if cancel then
        -- a receipt cancelled: what is left of the layer it brought
        for f in (select /*+ leading(s f) use_nl(f) index(s mm_stock_move_doc_ix) index(f mm_fifo_move_ix) */
                         f.id, f.left_, f.unit_cost from mm_fifo f join mm_stock_move s on s.id = f.move_id
                  where s.doc_id = m.doc_id and f.item_id = m.item_id and f.warehouse_id = m.warehouse_id
                    and nvl(f.doc_line_id, -1) = nvl(m.doc_line_id, -1) and f.left_ > 0 order by f.id) loop
          exit when r <= 0;
          q := least(r, f.left_);
          fifo_take(f.id, f.unit_cost, q, m);
          r := r - q;
        end loop;
      end if;
      -- out of one layer (withdraw_layer): that one first, known by the move that brought it, its lot, its expiry
      if m.from_move_id is not null then
        for f in (select /*+ index(mm_fifo mm_fifo_move_ix) */ id, left_, unit_cost from mm_fifo
                  where move_id = m.from_move_id and item_id = m.item_id and warehouse_id = m.warehouse_id
                    and decode(lot, m.from_lot, 1, 0) = 1 and decode(expires, m.from_expires, 1, 0) = 1
                    and left_ > 0 order by id) loop
          exit when r <= 0;
          q := least(r, f.left_);
          fifo_take(f.id, f.unit_cost, q, m);
          r := r - q;
        end loop;
      end if;
      for f in (select /*+ index(mm_fifo mm_fifo_wh_ix) */ id, left_, unit_cost from mm_fifo
                where item_id = m.item_id and warehouse_id = m.warehouse_id and left_ > 0 order by id) loop
        exit when r <= 0;
        q := least(r, f.left_);
        fifo_take(f.id, f.unit_cost, q, m);
        r := r - q;
      end loop;
      if r > 0 then
        -- none left: a shortage, at the cost of the newest layer, until goods come
        select /*+ index(mm_fifo mm_fifo_wh_ix) */ max(id) into neg from mm_fifo
        where item_id = m.item_id and warehouse_id = m.warehouse_id and qty = 0;
        if neg is null then
          unit := fifo_unit(m.item_id);
          insert into mm_fifo (item_id, move_id, doc_line_id, in_at, qty, unit_cost, left_, warehouse_id)
          values (m.item_id, m.id, m.doc_line_id, m.move_at, 0, unit, 0, m.warehouse_id)
          returning id into neg;
        end if;
        select unit_cost into unit from mm_fifo where id = neg;
        fifo_take(neg, unit, r, m);
      end if;
    end if;
  end;

  procedure fifo_rebuild(p_item_id number default null) is
  begin
    -- a move written without a warehouse (MM_DEMO.sql: the first count): of the main one
    update mm_stock_move set warehouse_id = main_warehouse
    where warehouse_id is null and (p_item_id is null or item_id = p_item_id);
    delete from mm_fifo_out where fifo_id in (select id from mm_fifo where p_item_id is null or item_id = p_item_id);
    delete from mm_fifo where p_item_id is null or item_id = p_item_id;
    for m in (select * from mm_stock_move where p_item_id is null or item_id = p_item_id order by id) loop
      fifo_apply(m);
    end loop;
  end;

  procedure stock_move(p_item_id number, p_kind varchar2, p_qty number, p_doc_id number default null,
                       p_line_id number default null, p_note varchar2 default null,
                       p_count_id number default null, p_warehouse_id number default null,
                       p_from_move_id number default null, p_from_lot varchar2 default null,
                       p_from_expires date default null) is
    m mm_stock_move%rowtype;
  begin
    if p_qty = 0 then
      return;
    end if;
    -- its warehouse: the one given, else that of its document, else the main one
    m.warehouse_id := p_warehouse_id;
    if m.warehouse_id is null and p_doc_id is not null then
      select warehouse_id into m.warehouse_id from mm_doc where id = p_doc_id;
    end if;
    m.warehouse_id := nvl(m.warehouse_id, main_warehouse);
    insert into mm_stock_move (item_id, kind, qty, doc_id, doc_line_id, note, count_id, warehouse_id,
                               from_move_id, from_lot, from_expires)
    values (p_item_id, p_kind, p_qty, p_doc_id, p_line_id, p_note, p_count_id, m.warehouse_id,
            p_from_move_id, p_from_lot, p_from_expires)
    returning id, move_at into m.id, m.move_at;
    m.from_move_id := p_from_move_id; m.from_lot := p_from_lot; m.from_expires := p_from_expires;
    update mm_item set stock = stock + p_qty where id = p_item_id;   -- reservable: no row lock
    m.item_id := p_item_id; m.kind := p_kind; m.qty := p_qty; m.doc_id := p_doc_id;
    m.doc_line_id := p_line_id; m.note := p_note;
    fifo_apply(m);                            -- its layers (FIFO)
  end;

  function open_z_of(p_register_id number) return number is
    v number;
  begin
    select min(id) into v from mm_z where register_id = p_register_id and status = 'O';
    return v;
  end;

  function post_doc(p_doc_id number) return number is
    d mm_doc%rowtype := draft(p_doc_id);
    t mm_doc_type%rowtype;
    auto_ varchar2(400);
    no_ number;
    z number;
    lines number;
  begin
    -- the number: the row of the kind locked until the commit, so the numbers have no gaps
    select * into t from mm_doc_type where code = d.doc_type for update;
    if t.side = 'T' then
      -- a transfer: its lines once more by the layers as they are now (what it takes is what it says)
      declare
        type t_q is table of number index by pls_integer;
        its t_q; qs t_q;
        k pls_integer := 0;
        v number;
      begin
        for l in (select item_id, sum(qty) q from mm_doc_line where doc_id = p_doc_id
                  group by item_id order by min(line_no)) loop
          k := k + 1;
          its(k) := l.item_id;
          qs(k) := l.q;
        end loop;
        delete from mm_doc_line where doc_id = p_doc_id;
        for j in 1 .. k loop
          if qs(j) > 0 then
            v := add_line(p_doc_id, its(j), qs(j));
          end if;
        end loop;
      end;
    end if;
    select count(*) into lines from mm_doc_line where doc_id = p_doc_id;
    if lines = 0 then
      fail(9, 'Το παραστατικό δεν έχει γραμμές');
    end if;
    if t.partner_needed = 'Y' and d.customer_id is null and d.supplier_id is null then
      fail(4, 'Το ' || t.name || ' θέλει ' || case t.side when 'S' then 'πελάτη' else 'προμηθευτή' end);
    end if;
    if t.code = 'ALP' and d.register_id is null then
      fail(10, 'Η απόδειξη λιανικής θέλει ταμείο');
    end if;
    if t.code = 'ALP' and d.payment = 'CREDIT' then
      fail(11, 'Η απόδειξη λιανικής πληρώνεται με μετρητά ή κάρτα');
    end if;
    if d.register_id is not null then
      z := open_z_of(d.register_id);
      if z is null then
        fail(12, 'Το ταμείο δεν έχει ανοιχτό Ζ');
      end if;
    end if;
    -- an invoice or a credit note of notes: at least one (INVOICE_FROM, ADD_NOTE)
    if t.ref_type is not null then
      select count(*) into lines from mm_doc where invoice_id = p_doc_id;
      if lines = 0 then
        fail(83, 'Το ' || t.name || ' βγαίνει από δελτίο (' || t.ref_type || '): «Από δελτίο»');
      end if;
    end if;
    for x in (select distinct item_id from mm_doc_line where doc_id = p_doc_id) loop
      check_max(p_doc_id, x.item_id, 0);
      check_expired(d, t, x.item_id);
    end loop;
    -- a line of cards: as many serials as its quantity (a kind that moves the stock)
    for l in (select l.id, l.qty, i.code from mm_doc_line l join mm_item i on i.id = l.item_id
              where l.doc_id = p_doc_id and i.serial_tracked = 'Y' and t.stock_sign <> 0) loop
      select count(*) into lines from mm_serial where in_line_id = l.id or out_line_id = l.id;
      if lines <> l.qty then
        fail(28, 'Το ' || l.code || ': ' || l.qty || ' τεμάχια, ' || lines || ' serials');
      end if;
    end loop;
    recalc(p_doc_id);
    select total into d.total from mm_doc where id = p_doc_id;
    if d.deposit > d.total then
      fail(47, 'Η προκαταβολή (' || d.deposit || ') είναι πάνω από το σύνολο (' || d.total || ')');
    end if;
    no_ := t.next_no;
    update mm_doc_type set next_no = next_no + 1 where code = t.code;
    update mm_doc set doc_no = no_, status = 'P', z_id = z where id = p_doc_id
    returning total into d.total;

    for l in (select l.*, i.kit from mm_doc_line l join mm_item i on i.id = l.item_id
              where l.doc_id = p_doc_id order by l.line_no) loop     -- (in order: FIFO as its lines say)
      if t.stock_sign = 0 then
        null;                                   -- an invoice of notes: the notes moved the stock
      elsif l.kit = 'Y' and t.stock_sign = -1 then
        -- a kit out: the ready ones first, the rest from its components. The stock is reservable:
        -- this transaction reads it without its own changes, so what the lines before took of
        -- the same kit is taken off here (two lines of one basket: one ready, not two)
        declare
          ready number;
          take number;
        begin
          select stock + 0 into ready from mm_item where id = l.item_id;
          select ready + nvl(sum(qty), 0) into ready from mm_stock_move
          where doc_id = p_doc_id and item_id = l.item_id;
          ready := greatest(ready, 0);
          take := least(ready, l.qty);
          stock_move(l.item_id, 'DOC', -take, p_doc_id, l.id);
          -- the rest from its components (a recipe of a cafe: all of it), and the materials of the options
          -- of the line (more or less of them: of this line, never below 0)
          for c in (select component_id, greatest(sum(q), 0) q from (
                      select component_id, (l.qty - take) * qty q from mm_kit_component where kit_id = l.item_id
                      union all
                      select oc.component_id, l.qty * oc.qty from mm_doc_line_option x
                      join mm_option_component oc on oc.option_id = x.option_id
                      where x.line_id = l.id and oc.per_recipe = 'N'
                      union all
                      select oc.component_id, (l.qty - take) * oc.qty * kc.qty from mm_doc_line_option x
                      join mm_option_component oc on oc.option_id = x.option_id and oc.per_recipe = 'Y'
                      join mm_kit_component kc on kc.kit_id = l.item_id and kc.component_id = oc.component_id
                      where x.line_id = l.id)
                    group by component_id order by component_id) loop
            stock_move(c.component_id, 'DOC', -c.q, p_doc_id, l.id);
          end loop;
        end;
      else
        stock_move(l.item_id, 'DOC', t.stock_sign * l.qty, p_doc_id, l.id);
        if t.stock_sign = -1 then               -- the materials of its options (a sale: more of them only)
          for c in (select oc.component_id, sum(l.qty * oc.qty) q from mm_doc_line_option x
                    join mm_option_component oc on oc.option_id = x.option_id and oc.per_recipe = 'N'
                    where x.line_id = l.id group by oc.component_id having sum(oc.qty) > 0 order by 1) loop
            stock_move(c.component_id, 'DOC', -c.q, p_doc_id, l.id);
          end loop;
        end if;
      end if;
      if t.side = 'P' and (t.stock_sign = 1 or t.partner_sign = 1) and l.qty > 0 and l.net > 0 then
        update mm_item set cost = round(l.net / l.qty, 4) where id = l.item_id;   -- the last cost
      end if;
    end loop;
    -- a transfer: into the warehouse it goes to, with the layers its lines took (fifo_apply); a
    -- consumption: nowhere (its reason: USE, none given)
    if t.code = 'DAN' then
      update mm_doc set reason = nvl(reason, 'USE') where id = p_doc_id;
    end if;
    if t.side = 'T' and d.to_warehouse_id is not null then
      for l in (select id, item_id, qty from mm_doc_line where doc_id = p_doc_id order by line_no) loop
        stock_move(l.item_id, 'DOC', l.qty, p_doc_id, l.id, p_warehouse_id => d.to_warehouse_id);
      end loop;
    end if;
    update mm_serial set status = 'A' where in_doc_id = p_doc_id and status = 'N';
    update mm_serial set status = 'S', sold_at = sysdate where out_doc_id = p_doc_id and status = 'R';

    -- the money of now: the total less a deposit paid before (a reservation)
    if z is not null and d.payment in ('CASH', 'CARD') and d.total - d.deposit <> 0 then
      insert into mm_cash_move (register_id, z_id, kind, payment, amount, doc_id)
      values (d.register_id, z, case when t.stock_sign > 0 then 'REFUND' else 'SALE' end, d.payment,
              case when t.stock_sign > 0 then -(d.total - d.deposit) else d.total - d.deposit end, p_doc_id);
    end if;
    update mm_reservation set status = 'D' where doc_id = p_doc_id;
    points_of(p_doc_id);                  -- a receipt of a customer with a card: its points
    -- myDATA: an invoice of a sale to be sent at once, when the shop wants it so (MM_SETTING MYDATA_AUTO Y)
    if t.mydata_type is not null then
      select max(value) into auto_ from mm_setting where name = 'MYDATA_AUTO';
    end if;
    if t.mydata_type is not null and auto_ = 'Y' then
      update mm_doc set mydata_state = 'Q', mydata_error = null where id = p_doc_id;
    end if;
    return no_;
  end;

  procedure cancel_doc(p_doc_id number) is
    d mm_doc%rowtype;
    t mm_doc_type%rowtype;
    zs varchar2(60);
    lines number;
  begin
    begin
      select * into d from mm_doc where id = p_doc_id for update;
    exception
      when no_data_found then fail(3, 'Δεν υπάρχει παραστατικό ' || p_doc_id);
    end;
    if d.status <> 'P' then
      fail(13, 'Ακυρώνεται μόνο καταχωρημένο παραστατικό');
    end if;
    if d.z_id is not null then
      select status into zs from mm_z where id = d.z_id;
      if zs = 'C' then
        fail(14, 'Το Ζ του παραστατικού έχει κλείσει: κάνε πιστωτικό');
      end if;
    end if;
    t := doc_type_row(d.doc_type);
    if d.invoice_id is not null then
      select doc_type || ' ' || doc_no into zs from mm_doc where id = d.invoice_id;
      fail(85, 'Το δελτίο είναι στο ' || zs || ': ακύρωσε πρώτα εκείνο');
    end if;
    -- myDATA: one sent is cancelled there first (its MARK); one waiting to be sent: not any more
    if d.mydata_state = 'S' then
      fail(89, 'Το παραστατικό έχει διαβιβαστεί στο myDATA (MARK ' || d.mydata_mark || '): πρώτα η ακύρωσή του εκεί');
    end if;
    update mm_doc set mydata_state = null where id = p_doc_id and mydata_state in ('Q', 'E');
    update mm_doc set invoice_id = null where invoice_id = p_doc_id;   -- its notes free again
    select count(*) into lines from mm_serial where in_doc_id = p_doc_id and status <> 'A';
    if lines > 0 then
      fail(30, 'Από τις κάρτες αυτής της αγοράς έχουν πουληθεί ή δεσμευτεί ' || lines);
    end if;
    -- back exactly what went (a kit: its ready ones and its components)
    for m in (select item_id, doc_line_id, warehouse_id, sum(qty) qty from mm_stock_move
              where doc_id = p_doc_id and kind = 'DOC'
              group by item_id, doc_line_id, warehouse_id
              order by 4 desc) loop                       -- (a transfer: what came in, out first)
      stock_move(m.item_id, 'DOC', -m.qty, p_doc_id, m.doc_line_id, 'Ακύρωση', p_warehouse_id => m.warehouse_id);
    end loop;
    update mm_serial set status = 'X' where in_doc_id = p_doc_id;
    update mm_serial set status = 'A', sold_at = null, out_line_id = null, out_doc_id = null
    where out_doc_id = p_doc_id and status = 'S';
    insert into mm_cash_move (register_id, z_id, kind, payment, amount, doc_id, note)
    select register_id, z_id, case kind when 'SALE' then 'REFUND' else 'SALE' end, payment, -amount, doc_id, 'Ακύρωση'
    from mm_cash_move where doc_id = p_doc_id and kind in ('SALE', 'REFUND');
    update mm_reservation set status = 'O', doc_id = null where doc_id = p_doc_id;
    -- its points back (what it took, what it gave)
    for m in (select customer_id, sum(points) points from mm_points where doc_id = p_doc_id group by customer_id) loop
      insert into mm_points (customer_id, doc_id, points, note) values (m.customer_id, p_doc_id, -m.points, 'Ακύρωση');
      update mm_customer set points = points - m.points where id = m.customer_id;
    end loop;
    update mm_doc set status = 'C' where id = p_doc_id;
  end;

  function credit_note(p_doc_id number) return number is
    d mm_doc%rowtype;
    t mm_doc_type%rowtype;
    c varchar2(3);
    v number;
  begin
    begin
      select * into d from mm_doc where id = p_doc_id;
    exception
      when no_data_found then fail(3, 'Δεν υπάρχει παραστατικό ' || p_doc_id);
    end;
    t := doc_type_row(d.doc_type);
    -- a retail receipt is cancelled (cancel_doc) while its Z is open; an invoice gets its goods back with a
    -- delivery note of return, then its credit note from that note
    c := case when t.partner_sign = 1 and t.side = 'S' then 'DEP' when t.partner_sign = 1 and t.side = 'P' then 'DEA' end;
    if c is null or d.status <> 'P' then
      fail(15, 'Πιστωτικό γίνεται μόνο για καταχωρημένο τιμολόγιο');
    end if;
    select count(*) into v from mm_doc_line l join mm_item i on i.id = l.item_id
    where l.doc_id = p_doc_id and i.serial_tracked = 'Y';
    if v > 0 then
      fail(29, 'Το παραστατικό έχει κάρτες με serials: ακύρωσέ το (όσο το Ζ είναι ανοιχτό)');
    end if;
    v := new_doc(c, d.customer_id, d.supplier_id, null, 'CREDIT');
    update mm_doc set ref_doc_id = p_doc_id where id = v;
    insert into mm_doc_line (doc_id, line_no, item_id, qty, price, discount, vat_code, vat_rate, net, vat, total)
    select v, line_no, item_id, qty, price, discount, vat_code, vat_rate, net, vat, total
    from mm_doc_line where doc_id = p_doc_id;
    recalc(v);
    return v;
  end;

  procedure add_note(p_invoice_id number, p_note_id number) is
    inv mm_doc%rowtype := draft(p_invoice_id);
    ti mm_doc_type%rowtype := doc_type_row(inv.doc_type);
    n mm_doc%rowtype;
    no_ number;
  begin
    begin
      select * into n from mm_doc where id = p_note_id for update;
    exception
      when no_data_found then fail(3, 'Δεν υπάρχει παραστατικό ' || p_note_id);
    end;
    if ti.ref_type is null or n.doc_type <> ti.ref_type then
      fail(84, 'Το ' || ti.name || ' βγαίνει από δελτίο ' || nvl(ti.ref_type, '-') || ', όχι από ' || n.doc_type);
    end if;
    if n.status <> 'P' then
      fail(84, 'Το δελτίο ' || n.doc_type || ' πρέπει να είναι καταχωρημένο');
    end if;
    if n.invoice_id is not null then
      fail(84, 'Το δελτίο ' || n.doc_type || ' ' || n.doc_no || ' είναι ήδη σε τιμολόγιο');
    end if;
    if nvl(n.customer_id, -1) <> nvl(inv.customer_id, -1) or nvl(n.supplier_id, -1) <> nvl(inv.supplier_id, -1) then
      fail(84, 'Το δελτίο είναι άλλου πελάτη ή προμηθευτή');
    end if;
    select nvl(max(line_no), 0) into no_ from mm_doc_line where doc_id = p_invoice_id;
    insert into mm_doc_line (doc_id, line_no, item_id, qty, price, discount, vat_code, vat_rate, net, vat, total)
    select p_invoice_id, no_ + line_no, item_id, qty, price, discount, vat_code, vat_rate, net, vat, total
    from mm_doc_line where doc_id = p_note_id;
    update mm_doc set invoice_id = p_invoice_id where id = p_note_id;
    recalc(p_invoice_id);
  end;

  function invoice_from(p_note_id number, p_doc_date date default trunc(sysdate)) return number is
    n mm_doc%rowtype;
    k varchar2(3);
    v number;
  begin
    begin
      select * into n from mm_doc where id = p_note_id;
    exception
      when no_data_found then fail(3, 'Δεν υπάρχει παραστατικό ' || p_note_id);
    end;
    select min(code) into k from mm_doc_type where ref_type = n.doc_type;
    if k is null then
      fail(84, 'Από το ' || n.doc_type || ' δεν βγαίνει τιμολόγιο');
    end if;
    v := new_doc(k, n.customer_id, n.supplier_id, null, 'CREDIT', p_doc_date);
    add_note(v, p_note_id);
    return v;
  end;

  procedure adjust_stock(p_item_id number, p_qty number, p_note varchar2, p_warehouse_id number default null) is
  begin
    if p_note is null then
      fail(16, 'Η διόρθωση αποθέματος θέλει αιτιολογία');
    end if;
    not_model(p_item_id);
    if tracked(p_item_id) then
      fail(33, 'Το απόθεμα ενός είδους με serials αλλάζει με τα serials (load_serial)');
    end if;
    stock_move(p_item_id, 'ADJ', p_qty, p_note => p_note, p_warehouse_id => p_warehouse_id);
  end;

  procedure withdraw_layer(p_fifo_id number, p_qty number, p_note varchar2) is
    f mm_fifo%rowtype;
  begin
    begin
      select * into f from mm_fifo where id = p_fifo_id;
    exception
      when no_data_found then fail(97, 'Δεν υπάρχει η στρώση ' || p_fifo_id);
    end;
    if p_qty is null or p_qty <= 0 or p_qty > f.left_ then
      fail(97, 'Από αυτή την παραλαβή μένουν ' || f.left_ || ': πάνω από 0, έως τόσα');
    end if;
    if p_note is null then
      fail(16, 'Η διόρθωση αποθέματος θέλει αιτιολογία');
    end if;
    if tracked(f.item_id) then
      fail(33, 'Το απόθεμα ενός είδους με serials αλλάζει με τα serials (load_serial)');
    end if;
    stock_move(f.item_id, 'ADJ', -p_qty, p_note => p_note, p_warehouse_id => f.warehouse_id,
               p_from_move_id => f.move_id, p_from_lot => f.lot, p_from_expires => f.expires);
  end;

  -- ---------------------------------------------------------------------------------------------
  function open_z(p_register_id number, p_cash number default 0) return number is
    n number;
    v number;
  begin
    -- the register locked: two opens at once wait for each other
    begin
      select id into n from mm_register where id = p_register_id and active = 'Y' for update;
    exception
      when no_data_found then fail(17, 'Δεν υπάρχει ενεργό ταμείο ' || p_register_id);
    end;
    if open_z_of(p_register_id) is not null then
      fail(18, 'Το ταμείο έχει ήδη ανοιχτό Ζ');
    end if;
    select nvl(max(z_no), 0) + 1 into n from mm_z where register_id = p_register_id;
    insert into mm_z (register_id, z_no) values (p_register_id, n) returning id into v;
    if nvl(p_cash, 0) <> 0 then
      insert into mm_cash_move (register_id, z_id, kind, amount, note)
      values (p_register_id, v, 'OPEN', p_cash, 'Αρχικό ταμείο');
    end if;
    return v;
  end;

  procedure cash_in_out(p_register_id number, p_amount number, p_note varchar2) is
    z number := open_z_of(p_register_id);
  begin
    if z is null then
      fail(12, 'Το ταμείο δεν έχει ανοιχτό Ζ');
    end if;
    if nvl(p_amount, 0) = 0 or p_note is null then
      fail(19, 'Η κίνηση ταμείου θέλει ποσό και αιτιολογία');
    end if;
    insert into mm_cash_move (register_id, z_id, kind, amount, note)
    values (p_register_id, z, case when p_amount > 0 then 'IN' else 'OUT' end, p_amount, p_note);
  end;

  function close_z(p_register_id number) return number is
    z number;
    n number;
  begin
    begin
      select id into z from mm_z where register_id = p_register_id and status = 'O' for update;
    exception
      when no_data_found then fail(12, 'Το ταμείο δεν έχει ανοιχτό Ζ');
    end;
    select count(*) into n from mm_doc where register_id = p_register_id and status = 'D';
    if n > 0 then
      fail(20, 'Υπάρχουν πρόχειρα παραστατικά στο ταμείο: καταχώρισέ τα ή σβήσε τα');
    end if;
    -- the sales with sign: a credit note takes off
    delete from mm_z_vat where z_id = z;
    insert into mm_z_vat (z_id, vat_code, net, vat, total)
    select z, l.vat_code, sum(-t.stock_sign * l.net), sum(-t.stock_sign * l.vat), sum(-t.stock_sign * l.total)
    from mm_doc d join mm_doc_type t on t.code = d.doc_type join mm_doc_line l on l.doc_id = d.id
    where d.z_id = z and d.status = 'P'
    group by l.vat_code;
    update mm_z m
    set (docs, net, vat, total) =
          (select count(*), nvl(sum(-t.stock_sign * d.net), 0), nvl(sum(-t.stock_sign * d.vat), 0),
                  nvl(sum(-t.stock_sign * d.total), 0)
           from mm_doc d join mm_doc_type t on t.code = d.doc_type
           where d.z_id = m.id and d.status = 'P'),
        -- the money of the sales and of the deposits, as it came in (a deposit on its day)
        (cash, card, deposits) =
          (select nvl(sum(case when payment = 'CASH' then amount end), 0),
                  nvl(sum(case when payment = 'CARD' then amount end), 0),
                  nvl(sum(case when kind = 'DEPOSIT' then amount end), 0)
           from mm_cash_move where z_id = m.id and kind in ('SALE', 'REFUND', 'DEPOSIT')),
        status = 'C', closed_at = greatest(sysdate, opened_at)
    where m.id = z;
    return z;
  end;

  -- ---------------------------------------------------------------------------------------------
  procedure check_serial(p_item_id number, p_serial varchar2, p_pin varchar2) is
  begin
    if not tracked(p_item_id) then
      fail(25, 'Το είδος ' || p_item_id || ' δεν έχει serials');
    end if;
    if p_serial is null or not regexp_like(p_serial, '^[0-9A-Za-z-]{4,40}$') then
      fail(34, 'Λάθος serial: 4 έως 40 γράμματα, ψηφία ή -');
    end if;
    if p_pin is not null and not regexp_like(p_pin, '^[0-9]{4,20}$') then
      fail(35, 'Λάθος PIN: 4 έως 20 ψηφία');
    end if;
  end;

  function new_serial(p_item_id number, p_serial varchar2, p_pin varchar2, p_status varchar2,
                      p_doc_id number, p_line_id number) return number is
    v number;
  begin
    check_serial(p_item_id, p_serial, p_pin);
    insert into mm_serial (item_id, serial, pin_enc, status, in_doc_id, in_line_id)
    values (p_item_id, p_serial, mm_pin.enc(p_pin), p_status, p_doc_id, p_line_id)
    returning id into v;
    return v;
  exception
    when dup_val_on_index then fail(36, 'Το serial ' || p_serial || ' υπάρχει ήδη');
  end;

  function load_serial(p_item_id number, p_serial varchar2, p_pin varchar2 default null,
                       p_note varchar2 default null) return number is
    v number := new_serial(p_item_id, p_serial, p_pin, 'A', null, null);
  begin
    stock_move(p_item_id, 'ADJ', 1, p_note => nvl(p_note, 'Serial ' || p_serial));
    return v;
  end;

  function add_serial(p_line_id number, p_serial varchar2, p_pin varchar2 default null) return number is
    l mm_doc_line%rowtype;
    d mm_doc%rowtype;
    t mm_doc_type%rowtype;
  begin
    begin
      select * into l from mm_doc_line where id = p_line_id;
    exception
      when no_data_found then fail(8, 'Δεν υπάρχει γραμμή ' || p_line_id);
    end;
    d := draft(l.doc_id);
    t := doc_type_row(d.doc_type);
    if not (t.side = 'P' and t.stock_sign = 1) then
      fail(37, 'Τα serials φορτώνονται σε τιμολόγιο αγοράς');
    end if;
    return new_serial(l.item_id, p_serial, p_pin, 'N', l.doc_id, p_line_id);
  end;

  function sell_serial(p_doc_id number, p_item_id number default null,
                       p_serial varchar2 default null) return number is
    d mm_doc%rowtype := draft(p_doc_id);
    t mm_doc_type%rowtype := doc_type_row(d.doc_type);
    sid number;
    it number;
    ln mm_doc_line%rowtype;
    found boolean := false;
    n number; v number; tot number;
    cursor c is
      select id, item_id from mm_serial
      where status = 'A'
        and (p_item_id is null or item_id = p_item_id)
        and (p_serial is null or serial = p_serial)
      order by id
      for update skip locked;     -- two tills never take the same card
  begin
    if not (t.side = 'S' and t.stock_sign = -1) then
      fail(38, 'Οι κάρτες πουλιούνται με απόδειξη ή τιμολόγιο πώλησης');
    end if;
    if p_item_id is null and p_serial is null then
      fail(39, 'Δώσε είδος ή serial');
    end if;
    open c;
    fetch c into sid, it;
    close c;
    if sid is null then
      fail(40, 'Δεν υπάρχει διαθέσιμη κάρτα' || case when p_serial is not null then ' με serial ' || p_serial end);
    end if;
    check_max(p_doc_id, it, 1);
    -- the line of this item in the document: one more, or a new one
    for r in (select * from mm_doc_line where doc_id = p_doc_id and item_id = it order by line_no) loop
      ln := r;
      found := true;
      exit;
    end loop;
    if found then
      amounts(ln.price, ln.qty + 1, ln.discount, ln.vat_rate, t.prices_incl_vat, n, v, tot);
      update mm_doc_line set qty = qty + 1, net = n, vat = v, total = tot where id = ln.id;
      recalc(p_doc_id);
    else
      -- add_line refuses an item with serials in a sale: the line is made here
      declare
        i mm_item%rowtype;
        r number;
        p number;
        no_ number;
      begin
        select * into i from mm_item where id = it;
        if i.active = 'N' then
          fail(7, 'Το είδος ' || i.code || ' δεν είναι ενεργό');
        end if;
        select rate into r from mm_vat where code = i.vat_code;
        p := default_price(d.doc_type, it);
        amounts(p, 1, 0, r, t.prices_incl_vat, n, v, tot);
        select nvl(max(line_no), 0) + 1 into no_ from mm_doc_line where doc_id = p_doc_id;
        insert into mm_doc_line (doc_id, line_no, item_id, qty, price, discount, vat_code, vat_rate, net, vat, total)
        values (p_doc_id, no_, it, 1, p, 0, i.vat_code, r, n, v, tot)
        returning id into ln.id;
        recalc(p_doc_id);
      end;
    end if;
    update mm_serial set status = 'R', out_line_id = ln.id, out_doc_id = p_doc_id where id = sid;
    return sid;
  end;

  -- many cards at once (an invoice to a reseller): the p_qty oldest available, all or none
  function sell_serials(p_doc_id number, p_item_id number, p_qty number) return number is
    sid number;
  begin
    if nvl(p_qty, 0) < 1 or p_qty <> trunc(p_qty) then
      fail(24, 'Λάθος ποσότητα');
    end if;
    savepoint mm_sell_serials;
    for k in 1 .. p_qty loop
      sid := sell_serial(p_doc_id, p_item_id);
    end loop;
    return p_qty;
  exception
    when others then
      rollback to mm_sell_serials;
      raise;
  end;

  procedure release_serial(p_serial_id number) is
    s mm_serial%rowtype;
    l mm_doc_line%rowtype;
    d mm_doc%rowtype;
    n number; v number; tot number;
  begin
    begin
      select * into s from mm_serial where id = p_serial_id;
    exception
      when no_data_found then fail(41, 'Δεν υπάρχει κάρτα ' || p_serial_id);
    end;
    if s.status <> 'R' then
      fail(42, 'Η κάρτα δεν είναι δεσμευμένη σε πρόχειρο');
    end if;
    select * into l from mm_doc_line where id = s.out_line_id;
    d := draft(l.doc_id);
    update mm_serial set status = 'A', out_line_id = null, out_doc_id = null where id = p_serial_id;
    if l.qty <= 1 then
      delete from mm_doc_line where id = l.id;
    else
      amounts(l.price, l.qty - 1, l.discount, l.vat_rate, doc_type_row(d.doc_type).prices_incl_vat, n, v, tot);
      update mm_doc_line set qty = qty - 1, net = n, vat = v, total = tot where id = l.id;
    end if;
    recalc(l.doc_id);
  end;

  function pin_of(p_serial_id number, p_user varchar2, p_reason varchar2) return varchar2 is
    e raw(64);
  begin
    select pin_enc into e from mm_serial where id = p_serial_id;
    insert into mm_pin_log (serial_id, username, reason) values (p_serial_id, p_user, p_reason);
    return mm_pin.dec(e);
  exception
    when no_data_found then fail(41, 'Δεν υπάρχει κάρτα ' || p_serial_id);
  end;

  -- the PIN for a user who may see it; every time in MM_PIN_LOG. The user: the name given, or the
  -- CLIENT_IDENTIFIER of the session (the login of step 7a sets it)
  function reveal_pin(p_serial_id number, p_user varchar2 default null) return varchar2 is
    u varchar2(60) := upper(nvl(p_user, sys_context('USERENV', 'CLIENT_IDENTIFIER')));
    n number;
  begin
    select count(*) into n from mm_pin_user where username = u;
    if u is null or n = 0 then
      fail(43, 'Δεν έχεις δικαίωμα να δεις το PIN');
    end if;
    return pin_of(p_serial_id, u, 'REVEAL');
  end;

  -- the PIN on the receipt: only of a card sold today, by a posted document
  function receipt_pin(p_serial_id number) return varchar2 is
    n number;
  begin
    select count(*) into n from mm_serial s join mm_doc d on d.id = s.out_doc_id
    where s.id = p_serial_id and s.status = 'S' and d.status = 'P' and s.sold_at >= trunc(sysdate);
    if n = 0 then
      fail(44, 'Το PIN τυπώνεται μόνο για κάρτα που πουλήθηκε σήμερα');
    end if;
    return pin_of(p_serial_id, nvl(upper(sys_context('USERENV', 'CLIENT_IDENTIFIER')), 'RECEIPT'), 'RECEIPT');
  end;

  -- ---------------------------------------------------------------------------------------------
  function make_variant(p_model_id number, p_color_id number default null, p_size_id number default null,
                        p_barcode varchar2 default null) return number is
    m mm_item%rowtype;
    cc varchar2(10); cn varchar2(40);
    sc varchar2(10);
    n number;
    v number;
  begin
    begin
      select * into m from mm_item where id = p_model_id;
    exception
      when no_data_found then fail(6, 'Δεν υπάρχει είδος ' || p_model_id);
    end;
    if m.parent_id is not null then
      fail(63, 'Το ' || m.code || ' είναι ήδη παραλλαγή: δεν γίνεται μοντέλο');
    end if;
    if m.serial_tracked = 'Y' or m.kit = 'Y' then
      fail(63, 'Το ' || m.code || ' έχει serials ή είναι καλάθι: δεν γίνεται μοντέλο');
    end if;
    if p_color_id is null and p_size_id is null then
      fail(64, 'Η παραλλαγή θέλει χρώμα ή μέγεθος');
    end if;
    if m.is_model = 'N' then
      -- an item becomes a model only while nothing has happened to it
      select count(*) into n from mm_stock_move where item_id = p_model_id;
      select n + count(*) into n from mm_doc_line where item_id = p_model_id;
      select n + count(*) into n from mm_kit_component where component_id = p_model_id;
      if n > 0 then
        fail(62, 'Το ' || m.code || ' έχει ήδη κινήσεις: φτιάξε νέο μοντέλο');
      end if;
      update mm_item set is_model = 'Y', barcode = null where id = p_model_id;
    end if;
    if p_color_id is not null then
      begin
        select code, name into cc, cn from mm_color where id = p_color_id;
      exception
        when no_data_found then fail(64, 'Δεν υπάρχει χρώμα ' || p_color_id);
      end;
    end if;
    if p_size_id is not null then
      begin
        select code into sc from mm_size where id = p_size_id;
      exception
        when no_data_found then fail(64, 'Δεν υπάρχει μέγεθος ' || p_size_id);
      end;
    end if;
    insert into mm_item (code, barcode, name, category_id, vat_code, unit, price, wholesale_price, cost, min_stock,
                         max_per_sale, parent_id, color_id, size_id, active)
    values (substr(m.code || case when cc is not null then '-' || cc end || case when sc is not null then '-' || sc end, 1, 20),
            p_barcode,
            substr(m.name || case when cn is not null then ' ' || cn end || case when sc is not null then ' ' || sc end, 1, 100),
            m.category_id, m.vat_code, m.unit, m.price, m.wholesale_price, m.cost, 0, m.max_per_sale,
            p_model_id, p_color_id, p_size_id, m.active)
    returning id into v;
    return v;
  exception
    when dup_val_on_index then fail(65, 'Η παραλλαγή (ή ο κωδικός/barcode της) υπάρχει ήδη');
  end;

  procedure model_price(p_model_id number, p_price number) is
    n number;
  begin
    if p_price is null or p_price < 0 then
      fail(24, 'Λάθος τιμή');
    end if;
    select count(*) into n from mm_item where id = p_model_id and is_model = 'Y';
    if n = 0 then
      fail(66, 'Το είδος ' || p_model_id || ' δεν είναι μοντέλο');
    end if;
    update mm_item set price = p_price where id = p_model_id or parent_id = p_model_id;
    -- (the wholesale price of the variants: as each one has it)
  end;

  -- ---------------------------------------------------------------------------------------------
  procedure set_doc_discount(p_doc_id number, p_pct number default 0, p_amount number default 0,
                             p_reason varchar2 default null) is
    d mm_doc%rowtype := draft(p_doc_id);
    t mm_doc_type%rowtype := doc_type_row(d.doc_type);
  begin
    if not (t.side = 'S' and t.stock_sign = -1) then
      fail(59, 'Έκπτωση στο σύνολο γίνεται μόνο σε πώληση');
    end if;
    if nvl(p_pct, 0) < 0 or nvl(p_pct, 0) > 100 or nvl(p_amount, 0) < 0 then
      fail(59, 'Λάθος έκπτωση: 0 έως 100% ή θετικό ποσό');
    end if;
    if (nvl(p_pct, 0) > 0 or nvl(p_amount, 0) > 0) and trim(p_reason) is null then
      fail(59, 'Η έκπτωση στο σύνολο θέλει αιτιολογία');
    end if;
    update mm_doc set disc_pct = nvl(p_pct, 0), disc_amount = nvl(p_amount, 0), disc_reason = trim(p_reason),
                      points_used = 0      -- (use_points sets its own after)
    where id = p_doc_id;
    recalc(p_doc_id);
  end;

  function new_promo(p_name varchar2, p_kind varchar2, p_from date, p_to date, p_pct number default null,
                     p_buy number default null, p_free number default null,
                     p_price number default null) return number is
    v number;
  begin
    if trim(p_name) is null or p_from is null or p_to is null or p_to < p_from then
      fail(58, 'Η προσφορά θέλει όνομα και διάστημα ημερομηνιών');
    end if;
    -- (nvl: a NULL would make the test unknown, and the IF would let it pass)
    if not ((p_kind = 'PCT' and nvl(p_pct, 0) > 0 and nvl(p_pct, 0) <= 100) or
            (p_kind = 'NM' and nvl(p_buy, 0) >= 1 and nvl(p_free, 0) >= 1) or
            (p_kind = 'BUNDLE' and nvl(p_price, -1) >= 0)) then
      fail(58, 'Λάθος προσφορά: PCT με 0-100%, NM με N και M, BUNDLE με τιμή');
    end if;
    insert into mm_promo (name, kind, date_from, date_to, pct, buy_qty, free_qty, bundle_price)
    values (trim(p_name), p_kind, trunc(p_from), trunc(p_to),
            case when p_kind = 'PCT' then p_pct end,
            case when p_kind = 'NM' then p_buy end, case when p_kind = 'NM' then p_free end,
            case when p_kind = 'BUNDLE' then p_price end)
    returning id into v;
    return v;
  exception
    when dup_val_on_index then fail(58, 'Υπάρχει ήδη προσφορά με όνομα ' || p_name);
  end;

  procedure promo_active(p_promo_id number, p_active varchar2) is
  begin
    if p_active not in ('Y', 'N') then
      fail(58, 'Ενεργή: Y ή N');
    end if;
    update mm_promo set active = p_active where id = p_promo_id;
    if sql%rowcount = 0 then
      fail(58, 'Δεν υπάρχει προσφορά ' || p_promo_id);
    end if;
  end;

  procedure promo_item(p_promo_id number, p_item_id number default null, p_category_id number default null,
                       p_qty number default 1) is
    k varchar2(6);
  begin
    begin
      select kind into k from mm_promo where id = p_promo_id;
    exception
      when no_data_found then fail(58, 'Δεν υπάρχει προσφορά ' || p_promo_id);
    end;
    if (p_item_id is null) = (p_category_id is null) then
      fail(60, 'Η προσφορά αφορά είδος ή κατηγορία (ένα από τα δύο)');
    end if;
    if k = 'BUNDLE' and p_item_id is null then
      fail(60, 'Ένα πακέτο σε τιμή έχει είδη, όχι κατηγορίες');
    end if;
    delete from mm_promo_item
    where promo_id = p_promo_id and (item_id = p_item_id or category_id = p_category_id);
    if nvl(p_qty, 0) > 0 then
      insert into mm_promo_item (promo_id, item_id, category_id, qty)
      values (p_promo_id, p_item_id, p_category_id, p_qty);
    end if;
  end;

  -- ---------------------------------------------------------------------------------------------
  function kit_cost(p_kit_id number) return number is
    v number;
  begin
    select nvl(sum(kc.qty * c.cost), 0) into v
    from mm_kit_component kc join mm_item c on c.id = kc.component_id
    where kc.kit_id = p_kit_id;
    return round(v, 4);
  end;

  procedure set_component(p_kit_id number, p_component_id number, p_qty number) is
    k mm_item%rowtype;
    c mm_item%rowtype;
    n number;
  begin
    begin
      select * into k from mm_item where id = p_kit_id;
      select * into c from mm_item where id = p_component_id;
    exception
      when no_data_found then fail(6, 'Δεν υπάρχει είδος');
    end;
    if p_qty is null or p_qty < 0 then
      fail(24, 'Λάθος ποσότητα');
    end if;
    if p_qty = 0 then
      delete from mm_kit_component where kit_id = p_kit_id and component_id = p_component_id;
      select count(*) into n from mm_kit_component where kit_id = p_kit_id;
      if n = 0 then
        update mm_item set kit = 'N' where id = p_kit_id;
      end if;
      return;
    end if;
    if k.serial_tracked = 'Y' or c.serial_tracked = 'Y' then
      fail(53, 'Καλάθι και είδη με serials δεν συνδυάζονται');
    end if;
    not_model(p_kit_id);
    not_model(p_component_id);
    if p_kit_id = p_component_id then
      fail(55, 'Το καλάθι δεν μπαίνει στον εαυτό του');
    end if;
    if c.kit = 'Y' then
      fail(54, 'Το ' || c.code || ' είναι καλάθι: ένα καλάθι δεν μπαίνει σε άλλο');
    end if;
    select count(*) into n from mm_kit_component where component_id = p_kit_id;
    if n > 0 then
      fail(54, 'Το ' || k.code || ' είναι μέρος άλλου καλαθιού: δεν γίνεται καλάθι');
    end if;
    merge into mm_kit_component x
    using (select p_kit_id kit_id, p_component_id component_id from dual) s
    on (x.kit_id = s.kit_id and x.component_id = s.component_id)
    when matched then update set qty = p_qty
    when not matched then insert (kit_id, component_id, qty) values (p_kit_id, p_component_id, p_qty);
    update mm_item set kit = 'Y' where id = p_kit_id and kit = 'N';
  end;

  procedure assemble_kit(p_kit_id number, p_qty number, p_note varchar2 default null) is
    n number;
    note varchar2(200) := nvl(p_note, case when p_qty > 0 then 'Συναρμολόγηση' else 'Αποσυναρμολόγηση' end);
  begin
    select count(*) into n from mm_kit_component where kit_id = p_kit_id;
    if n = 0 then
      fail(56, 'Το είδος ' || p_kit_id || ' δεν είναι καλάθι (δεν έχει σύνθεση)');
    end if;
    if nvl(p_qty, 0) = 0 then
      fail(24, 'Λάθος ποσότητα');
    end if;
    for c in (select component_id, qty from mm_kit_component where kit_id = p_kit_id) loop
      stock_move(c.component_id, 'ASM', -p_qty * c.qty, p_note => note);
    end loop;
    stock_move(p_kit_id, 'ASM', p_qty, p_note => note);
    if p_qty > 0 then
      n := kit_cost(p_kit_id);     -- first: a function on MM_ITEM inside its own UPDATE is ORA-04091
      update mm_item set cost = n where id = p_kit_id;
    end if;
  end;

  -- ---------------------------------------------------------------------------------------------
  function new_payment(p_kind varchar2, p_customer_id number, p_supplier_id number, p_amount number,
                       p_method varchar2, p_date date, p_register_id number, p_notes varchar2) return number is
    v number;
    z number;
  begin
    if nvl(p_amount, 0) <= 0 then
      fail(67, 'Το ποσό πρέπει να είναι θετικό');
    end if;
    if p_method not in ('CASH', 'CARD', 'BANK') then
      fail(68, 'Τρόπος: μετρητά, κάρτα ή έμβασμα');
    end if;
    if p_kind = 'R' and p_customer_id is null or p_kind = 'P' and p_supplier_id is null then
      fail(69, case p_kind when 'R' then 'Η είσπραξη θέλει πελάτη' else 'Η πληρωμή θέλει προμηθευτή' end);
    end if;
    if p_register_id is not null and p_method <> 'BANK' then
      z := open_z_of(p_register_id);
      if z is null then
        fail(12, 'Το ταμείο δεν έχει ανοιχτό Ζ');
      end if;
    end if;
    insert into mm_payment (kind, customer_id, supplier_id, pay_date, amount, method, register_id, notes)
    values (p_kind, p_customer_id, p_supplier_id, nvl(trunc(p_date), trunc(sysdate)), p_amount, p_method,
            case when z is not null then p_register_id end, p_notes)
    returning id into v;
    if z is not null then
      insert into mm_cash_move (register_id, z_id, kind, payment, amount, payment_id, note)
      values (p_register_id, z, case p_kind when 'R' then 'IN' else 'OUT' end, p_method,
              case p_kind when 'R' then p_amount else -p_amount end, v,
              case p_kind when 'R' then 'Είσπραξη ' else 'Πληρωμή ' end || v);
    end if;
    return v;
  end;

  function receive(p_customer_id number, p_amount number, p_method varchar2 default 'CASH',
                   p_date date default trunc(sysdate), p_register_id number default null,
                   p_notes varchar2 default null) return number is
  begin
    return new_payment('R', p_customer_id, null, p_amount, p_method, p_date, p_register_id, p_notes);
  end;

  function pay(p_supplier_id number, p_amount number, p_method varchar2 default 'BANK',
               p_date date default trunc(sysdate), p_register_id number default null,
               p_notes varchar2 default null) return number is
  begin
    return new_payment('P', null, p_supplier_id, p_amount, p_method, p_date, p_register_id, p_notes);
  end;

  -- cancelled: its move of the register back, while that Z is open
  procedure cancel_payment(p_payment_id number) is
    p mm_payment%rowtype;
    zs varchar2(1);
  begin
    begin
      select * into p from mm_payment where id = p_payment_id for update;
    exception
      when no_data_found then fail(70, 'Δεν υπάρχει είσπραξη/πληρωμή ' || p_payment_id);
    end;
    if p.status <> 'P' then
      fail(70, 'Η είσπραξη/πληρωμή έχει ήδη ακυρωθεί');
    end if;
    for m in (select * from mm_cash_move where payment_id = p_payment_id) loop
      select status into zs from mm_z where id = m.z_id;
      if zs = 'C' then
        fail(14, 'Το Ζ της έχει κλείσει: κάνε αντίστροφη κίνηση');
      end if;
      insert into mm_cash_move (register_id, z_id, kind, payment, amount, payment_id, note)
      values (m.register_id, m.z_id, case m.kind when 'IN' then 'OUT' else 'IN' end, m.payment, -m.amount,
              p_payment_id, 'Ακύρωση');
    end loop;
    update mm_payment set status = 'C' where id = p_payment_id;
  end;

  -- ---------------------------------------------------------------------------------------------
  -- the reservation locked, for a change: open, and no receipt of its delivery waiting
  function open_res(p_res_id number) return mm_reservation%rowtype is
    r mm_reservation%rowtype;
  begin
    select * into r from mm_reservation where id = p_res_id for update;
    if r.status <> 'O' or r.doc_id is not null then
      fail(46, 'Η κράτηση ' || p_res_id || ' δεν είναι ανοιχτή' ||
               case when r.doc_id is not null then ' (έχει απόδειξη παράδοσης)' end);
    end if;
    return r;
  exception
    when no_data_found then fail(50, 'Δεν υπάρχει κράτηση ' || p_res_id);
  end;

  function new_reservation(p_name varchar2, p_phone varchar2, p_pickup_date date,
                           p_customer_id number default null, p_notes varchar2 default null,
                           p_created_by varchar2 default null) return number is
    v number;
  begin
    if trim(p_name) is null or p_phone is null or not regexp_like(p_phone, '^[0-9+ ]{5,20}$') then
      fail(45, 'Η κράτηση θέλει όνομα και τηλέφωνο');
    end if;
    if p_pickup_date is null or trunc(p_pickup_date) < trunc(sysdate) then
      fail(49, 'Η ημερομηνία παραλαβής δεν μπορεί να είναι στο παρελθόν');
    end if;
    insert into mm_reservation (name, phone, customer_id, pickup_date, notes, created_by)
    values (trim(p_name), p_phone, p_customer_id, trunc(p_pickup_date), p_notes, lower(p_created_by))
    returning id into v;
    return v;
  end;

  procedure reserve(p_res_id number, p_item_id number, p_qty number, p_price number default null) is
    r mm_reservation%rowtype := open_res(p_res_id);
    i mm_item%rowtype;
  begin
    begin
      select * into i from mm_item where id = p_item_id;
    exception
      when no_data_found then fail(6, 'Δεν υπάρχει είδος ' || p_item_id);
    end;
    if i.active = 'N' then
      fail(7, 'Το είδος ' || i.code || ' δεν είναι ενεργό');
    end if;
    if i.serial_tracked = 'Y' then
      fail(52, 'Τα είδη με serials δεν μπαίνουν σε κράτηση');
    end if;
    not_model(p_item_id);
    if p_qty is null or p_qty < 0 then
      fail(24, 'Λάθος ποσότητα');
    end if;
    if p_qty = 0 then
      delete from mm_reservation_line where reservation_id = p_res_id and item_id = p_item_id;
    else
      merge into mm_reservation_line l
      using (select p_res_id reservation_id, p_item_id item_id from dual) s
      on (l.reservation_id = s.reservation_id and l.item_id = s.item_id)
      when matched then update set qty = p_qty, price = nvl(p_price, l.price), picked = least(picked, p_qty)
      when not matched then insert (reservation_id, item_id, qty, price)
        values (p_res_id, p_item_id, p_qty, nvl(p_price, i.price));
    end if;
  end;

  procedure pick(p_res_id number, p_item_id number, p_qty number) is
    r mm_reservation%rowtype := open_res(p_res_id);
    q number;
  begin
    begin
      select qty into q from mm_reservation_line where reservation_id = p_res_id and item_id = p_item_id;
    exception
      when no_data_found then fail(86, 'Το είδος δεν είναι στην παραγγελία ' || p_res_id);
    end;
    if p_qty is null or p_qty < 0 or p_qty > q then
      fail(86, 'Μαζεύτηκαν από 0 έως ' || q);
    end if;
    update mm_reservation_line set picked = p_qty where reservation_id = p_res_id and item_id = p_item_id;
  end;

  function online_order(p_name varchar2, p_phone varchar2, p_notes varchar2, p_token varchar2) return number is
    n number;
    v number;
  begin
    if p_token is null or length(p_token) < 32 then
      fail(88, 'Λάθος token παραγγελίας');
    end if;
    select count(*) into n from mm_reservation where source = 'O' and status = 'O' and phone = p_phone;
    if n >= 3 then
      fail(88, 'Υπάρχουν ήδη 3 ανοιχτές παραγγελίες με αυτό το τηλέφωνο');
    end if;
    v := new_reservation(p_name, p_phone, trunc(sysdate), null, substr(p_notes, 1, 400), 'online');
    update mm_reservation set source = 'O', public_token = p_token where id = v;
    return v;
  end;

  procedure confirm_order(p_res_id number) is
    r mm_reservation%rowtype := open_res(p_res_id);
  begin
    update mm_reservation set confirmed_at = nvl(confirmed_at, sysdate) where id = p_res_id;
  end;

  procedure cancel_online(p_token varchar2) is
    r mm_reservation%rowtype;
  begin
    begin
      select * into r from mm_reservation where public_token = p_token and source = 'O';
    exception
      when no_data_found then fail(50, 'Δεν υπάρχει αυτή η παραγγελία');
    end;
    if r.confirmed_at is not null then
      fail(88, 'Η παραγγελία επιβεβαιώθηκε από το μαγαζί: για ακύρωση, τηλεφώνησε στο μαγαζί');
    end if;
    cancel_reservation(r.id, null, 'N');               -- (no deposit: online)
  end;

  procedure set_ready(p_res_id number, p_ready varchar2 default 'Y') is
    r mm_reservation%rowtype := open_res(p_res_id);
    n number;
  begin
    if p_ready = 'Y' then
      select count(*) into n from mm_reservation_line where reservation_id = p_res_id;
      if n = 0 then
        fail(51, 'Η κράτηση δεν έχει είδη');
      end if;
      -- ready: all of it picked (what was not picked is picked now: ready is "all here")
      update mm_reservation_line set picked = qty where reservation_id = p_res_id;
      update mm_reservation set ready_at = sysdate where id = p_res_id;
    else
      update mm_reservation set ready_at = null where id = p_res_id;
    end if;
  end;

  -- a customer on credit: a delivery note of the lines (at its own prices: wholesale, without VAT), not
  -- a receipt; a deposit is for a receipt (MM-187)
  function deliver_note(p_res_id number) return number is
    r mm_reservation%rowtype := open_res(p_res_id);
    d number;
    l number;
    n number;
  begin
    if r.customer_id is null then
      fail(87, 'Δελτίο αποστολής μόνο για παραγγελία πελάτη (με ΑΦΜ)');
    end if;
    if r.deposit > 0 then
      fail(87, 'Η παραγγελία έχει προκαταβολή: παράδοση με απόδειξη');
    end if;
    select count(*) into n from mm_reservation_line where reservation_id = p_res_id;
    if n = 0 then
      fail(51, 'Η κράτηση δεν έχει είδη');
    end if;
    d := new_doc('DAP', r.customer_id, null, null, 'CREDIT');
    for x in (select * from mm_reservation_line where reservation_id = p_res_id order by id) loop
      l := add_line(d, x.item_id, x.qty);
    end loop;
    update mm_doc set notes = 'Παραγγελία ' || p_res_id || ': ' || r.name where id = d;
    update mm_reservation set doc_id = d where id = p_res_id;
    return d;
  end;

  procedure take_deposit(p_res_id number, p_register_id number, p_amount number,
                         p_payment varchar2 default 'CASH') is
    r mm_reservation%rowtype := open_res(p_res_id);
    z number := open_z_of(p_register_id);
  begin
    if z is null then
      fail(12, 'Το ταμείο δεν έχει ανοιχτό Ζ');
    end if;
    if nvl(p_amount, 0) <= 0 or p_payment not in ('CASH', 'CARD') then
      fail(48, 'Η προκαταβολή θέλει θετικό ποσό, με μετρητά ή κάρτα');
    end if;
    insert into mm_cash_move (register_id, z_id, kind, payment, amount, reservation_id, note)
    values (p_register_id, z, 'DEPOSIT', p_payment, p_amount, p_res_id, 'Κράτηση ' || p_res_id);
    update mm_reservation set deposit = deposit + p_amount where id = p_res_id;
  end;

  -- the receipt of the delivery: a draft on the register, the lines at the prices of the
  -- reservation, the deposit on it (post_doc takes only the rest); post_doc makes it delivered
  function deliver(p_res_id number, p_register_id number, p_payment varchar2 default 'CASH') return number is
    r mm_reservation%rowtype := open_res(p_res_id);
    d number;
    l number;
    n number;
  begin
    select count(*) into n from mm_reservation_line where reservation_id = p_res_id;
    if n = 0 then
      fail(51, 'Η κράτηση δεν έχει είδη');
    end if;
    d := new_doc('ALP', r.customer_id, null, p_register_id, p_payment);
    for x in (select * from mm_reservation_line where reservation_id = p_res_id order by id) loop
      l := add_line(d, x.item_id, x.qty, x.price);
    end loop;
    update mm_doc set deposit = r.deposit,
                      notes = 'Κράτηση ' || p_res_id || ': ' || r.name || ', ' || r.phone where id = d;
    update mm_reservation set doc_id = d where id = p_res_id;
    return d;
  end;

  -- cancelled: the deposit back (the same ways it came), or kept (p_refund = 'N')
  procedure cancel_reservation(p_res_id number, p_register_id number default null,
                               p_refund varchar2 default 'Y') is
    r mm_reservation%rowtype := open_res(p_res_id);
    z number;
  begin
    if p_refund = 'Y' and r.deposit > 0 then
      z := open_z_of(p_register_id);
      if z is null then
        fail(12, 'Το ταμείο δεν έχει ανοιχτό Ζ');
      end if;
      insert into mm_cash_move (register_id, z_id, kind, payment, amount, reservation_id, note)
      select p_register_id, z, 'DEPOSIT', payment, -sum(amount), p_res_id, 'Επιστροφή προκαταβολής'
      from mm_cash_move where reservation_id = p_res_id and kind = 'DEPOSIT'
      group by payment having sum(amount) <> 0;
    end if;
    update mm_reservation set status = 'C' where id = p_res_id;
  end;

  -- ---------------------------------------------------------------------------------------------
  function open_count(p_count_id number) return mm_count%rowtype is
    c mm_count%rowtype;
  begin
    select * into c from mm_count where id = p_count_id;
    if c.status <> 'O' then
      fail(21, 'Η απογραφή ' || c.name || ' δεν είναι ανοιχτή');
    end if;
    return c;
  exception
    when no_data_found then fail(22, 'Δεν υπάρχει απογραφή ' || p_count_id);
  end;

  function start_count(p_name varchar2, p_warehouse_id number default null) return number is
    v number;
    wh number := nvl(p_warehouse_id, main_warehouse);
  begin
    select count(*) into v from mm_warehouse where id = wh and active = 'Y';
    if v = 0 then
      fail(93, 'Δεν υπάρχει ενεργή αποθήκη ' || wh);
    end if;
    insert into mm_count (name, warehouse_id) values (nvl(p_name, 'Απογραφή ' || to_char(sysdate, 'dd/mm/yyyy')), wh)
    returning id into v;
    return v;
  end;

  function scan(p_count_id number, p_code varchar2, p_qty number default 1,
                p_mode varchar2 default 'ADD', p_device varchar2 default null) return number is
    c mm_count%rowtype := open_count(p_count_id);
    it number := find_item(p_code, 'N');
    st number;
  begin
    if it is null then
      fail(23, 'Δεν βρέθηκε είδος με κωδικό ' || p_code);
    end if;
    not_model(it);
    if tracked(it) then
      fail(31, 'Τα είδη με serials δεν μετριούνται στην απογραφή: το απόθεμά τους είναι οι κάρτες τους');
    end if;
    if p_mode not in ('ADD', 'SET') or p_qty is null or p_qty < 0 then
      fail(24, 'Λάθος ποσότητα ή τρόπος (ADD/SET)');
    end if;
    -- what the system has of it in the warehouse of the count (its moves there)
    select nvl(sum(qty), 0) into st from mm_stock_move
    where item_id = it and warehouse_id = nvl(c.warehouse_id, main_warehouse);
    -- a second phone on the same item waits only for this row, not for the item
    merge into mm_count_line l
    using (select p_count_id count_id, it item_id from dual) s
    on (l.count_id = s.count_id and l.item_id = s.item_id)
    when matched then update set
      counted_qty = case p_mode when 'ADD' then l.counted_qty + p_qty else p_qty end,
      scanned_at = sysdate, device = nvl(p_device, l.device)
    when not matched then insert (count_id, item_id, counted_qty, system_qty, device)
      values (p_count_id, it, p_qty, st, p_device);
    return it;
  end;

  procedure post_count(p_count_id number) is
    c mm_count%rowtype;
  begin
    select * into c from mm_count where id = p_count_id for update;
    c := open_count(p_count_id);
    for l in (select * from mm_count_line where count_id = p_count_id) loop
      stock_move(l.item_id, 'ADJ', l.counted_qty - l.system_qty, p_note => c.name, p_count_id => p_count_id,
                 p_warehouse_id => c.warehouse_id);
    end loop;
    update mm_count set status = 'P', posted_at = sysdate where id = p_count_id;
  exception
    when no_data_found then fail(22, 'Δεν υπάρχει απογραφή ' || p_count_id);
  end;

  procedure cancel_count(p_count_id number) is
    c mm_count%rowtype := open_count(p_count_id);
  begin
    update mm_count set status = 'C' where id = p_count_id;
  end;

  procedure mydata_queue(p_doc_id number) is
    d mm_doc%rowtype;
    t mm_doc_type%rowtype;
    afm varchar2(20);
  begin
    begin
      select * into d from mm_doc where id = p_doc_id for update;
    exception
      when no_data_found then fail(3, 'Δεν υπάρχει παραστατικό ' || p_doc_id);
    end;
    t := doc_type_row(d.doc_type);
    if t.mydata_type is null then
      fail(89, 'Το ' || t.name || ' δεν διαβιβάζεται από το μαγαζί στο myDATA');
    end if;
    if d.status <> 'P' then
      fail(89, 'Διαβιβάζεται μόνο καταχωρημένο παραστατικό');
    end if;
    if d.mydata_state in ('S', 'X') then
      fail(89, 'Έχει ήδη διαβιβαστεί στο myDATA (MARK ' || d.mydata_mark || ')');
    end if;
    select max(afm) into afm from mm_customer where id = d.customer_id;
    if afm is null then
      fail(89, 'Ο πελάτης του παραστατικού δεν έχει ΑΦΜ: το myDATA τον θέλει');
    end if;
    update mm_doc set mydata_state = 'Q', mydata_error = null where id = p_doc_id;
  end;

  procedure mydata_sent(p_doc_id number, p_mark number, p_uid varchar2, p_qr varchar2) is
  begin
    update mm_doc set mydata_state = 'S', mydata_mark = p_mark, mydata_uid = p_uid, mydata_qr = p_qr,
                      mydata_error = null, mydata_at = sysdate
    where id = p_doc_id;
  end;

  procedure mydata_failed(p_doc_id number, p_error varchar2) is
  begin
    update mm_doc set mydata_state = 'E', mydata_error = substr(p_error, 1, 1000), mydata_at = sysdate
    where id = p_doc_id and nvl(mydata_state, 'Q') <> 'S';
  end;

  procedure mydata_cancelled(p_doc_id number, p_cancel_mark number) is
  begin
    update mm_doc set mydata_state = 'X', mydata_cancel_mark = p_cancel_mark, mydata_error = null,
                      mydata_at = sysdate
    where id = p_doc_id and mydata_state = 'S';
  end;

  procedure scratch_game(p_game varchar2, p_item_id number, p_pack_size number default 300) is
    tracked varchar2(1);
  begin
    if p_game is null or not regexp_like(p_game, '^[0-9]{4}$') then
      fail(90, 'Η έκδοση του σκρατς: 4 ψηφία (τα πρώτα του barcode)');
    end if;
    select max(serial_tracked) into tracked from mm_item where id = p_item_id;
    if nvl(tracked, 'N') <> 'Y' then
      fail(90, 'Το είδος ενός σκρατς είναι είδος με serials (π.χ. «Σκρατς 1 €»)');
    end if;
    if p_pack_size is null or p_pack_size not between 1 and 999 then
      fail(90, 'Δελτία ανά πακέτο: από 1 έως 999');
    end if;
    merge into mm_scratch_game g using (select p_game game from dual) v on (g.game = v.game)
    when matched then update set g.item_id = p_item_id, g.pack_size = p_pack_size
    when not matched then insert (game, item_id, pack_size) values (p_game, p_item_id, p_pack_size);
  end;

  function load_pack(p_code varchar2, p_count number default null) return number is
    code_ varchar2(40) := regexp_replace(p_code, '[^0-9]', '');
    g mm_scratch_game%rowtype;
    n number;
    had number;
  begin
    if length(code_) not in (11, 14) then
      fail(90, 'Το πακέτο: το barcode ενός δελτίου του (14 ψηφία) ή έκδοση και πακέτο (11 ψηφία)');
    end if;
    begin
      select * into g from mm_scratch_game where game = substr(code_, 1, 4);
    exception
      when no_data_found then fail(90, 'Η έκδοση ' || substr(code_, 1, 4) || ' δεν έχει δηλωθεί: «Σκρατς» → έκδοση και είδος');
    end;
    n := nvl(p_count, g.pack_size);
    if n not between 1 and 999 then
      fail(90, 'Δελτία ανά πακέτο: από 1 έως 999');
    end if;
    select count(*) into had from mm_serial where item_id = g.item_id and serial like substr(code_, 1, 11) || '___';
    if had > 0 then
      fail(90, 'Το πακέτο ' || substr(code_, 5, 7) || ' της έκδοσης ' || g.game || ' έχει ήδη φορτωθεί');
    end if;
    for k in 0 .. n - 1 loop
      insert into mm_serial (item_id, serial, status) values (g.item_id, substr(code_, 1, 11) || lpad(k, 3, '0'), 'A');
    end loop;
    stock_move(g.item_id, 'ADJ', n, p_note => 'Σκρατς: πακέτο ' || substr(code_, 5, 7) || ' της έκδοσης ' || g.game);
    return n;
  end;

  function return_pack(p_code varchar2) return number is
    code_ varchar2(40) := regexp_replace(p_code, '[^0-9]', '');
    g mm_scratch_game%rowtype;
    n number;
    busy number;
  begin
    if length(code_) not in (11, 14) then
      fail(90, 'Το πακέτο: το barcode ενός δελτίου του (14 ψηφία) ή έκδοση και πακέτο (11 ψηφία)');
    end if;
    begin
      select * into g from mm_scratch_game where game = substr(code_, 1, 4);
    exception
      when no_data_found then fail(90, 'Η έκδοση ' || substr(code_, 1, 4) || ' δεν έχει δηλωθεί');
    end;
    select count(*) into busy from mm_serial
    where item_id = g.item_id and serial like substr(code_, 1, 11) || '___' and status = 'R';
    if busy > 0 then
      fail(90, 'Ένα δελτίο του πακέτου είναι σε απόδειξη που γράφεται: πρώτα εκείνη');
    end if;
    update mm_serial set status = 'X'
    where item_id = g.item_id and serial like substr(code_, 1, 11) || '___' and status = 'A';
    n := sql%rowcount;
    if n = 0 then
      fail(90, 'Το πακέτο ' || substr(code_, 5, 7) || ' της έκδοσης ' || g.game || ' δεν έχει απούλητα δελτία');
    end if;
    stock_move(g.item_id, 'ADJ', -n, p_note => 'Σκρατς: επιστροφή του πακέτου ' || substr(code_, 5, 7) || ' της έκδοσης ' || g.game);
    return n;
  end;

  procedure scratch_prize(p_register_id number, p_amount number, p_ticket varchar2 default null) is
  begin
    if p_amount is null or p_amount <= 0 then
      fail(90, 'Το κέρδος του σκρατς: ένα ποσό πάνω από 0');
    end if;
    cash_in_out(p_register_id, -p_amount, 'Κέρδος σκρατς' || case when p_ticket is not null then ' ' || p_ticket end);
  end;

  function order_missing(p_supplier_id number default null) return number is
    d number;
    had number;
    n number := 0;
    v number;
  begin
    -- (as MM_MIN_STOCK of MM_REPORT.sql, made after this package: under the minimum, the last supplier)
    for r in (select * from (
                select i.id item_id, i.code, i.unit, i.min_stock - (i.stock + 0) missing,
                       (select max(d.supplier_id) keep (dense_rank last order by d.doc_date, d.id)
                        from mm_doc d join mm_doc_line l on l.doc_id = d.id
                        where l.item_id = i.id and d.doc_type in ('DPA', 'TAD') and d.status = 'P') supplier_id
                from mm_item i
                where i.active = 'Y' and i.is_model = 'N' and i.kit = 'N' and i.serial_tracked = 'N'
                  and i.stock + 0 < i.min_stock)
              where supplier_id is not null and (p_supplier_id is null or supplier_id = p_supplier_id)
              order by supplier_id, code) loop
      select max(id) into d from mm_doc where doc_type = 'DPA' and status = 'D' and supplier_id = r.supplier_id;
      if d is null then
        d := new_doc('DPA', null, r.supplier_id, null, 'CREDIT');
      end if;
      select count(*) into had from mm_doc_line where doc_id = d and item_id = r.item_id;
      if had = 0 then
        v := add_line(d, r.item_id, case r.unit when 'PCS' then ceil(r.missing) else r.missing end);
        n := n + 1;
      end if;
    end loop;
    return n;
  end;

  procedure set_min(p_warehouse_id number, p_item_id number, p_min number) is
    m varchar2(1);
    v number;
  begin
    if p_min is null or p_min < 0 then
      fail(95, 'Το ελάχιστο απόθεμα δεν μπορεί να είναι αρνητικό');
    end if;
    begin
      select main into m from mm_warehouse where id = p_warehouse_id;
    exception
      when no_data_found then fail(93, 'Δεν υπάρχει αποθήκη ' || p_warehouse_id);
    end;
    select count(*) into v from mm_item where id = p_item_id;
    if v = 0 then
      fail(6, 'Δεν υπάρχει είδος ' || p_item_id);
    end if;
    if m = 'Y' then
      update mm_item set min_stock = p_min where id = p_item_id;
    elsif p_min = 0 then
      delete from mm_warehouse_min where warehouse_id = p_warehouse_id and item_id = p_item_id;
    else
      merge into mm_warehouse_min w
      using (select p_warehouse_id warehouse_id, p_item_id item_id from dual) x
      on (w.warehouse_id = x.warehouse_id and w.item_id = x.item_id)
      when matched then update set w.min_stock = p_min
      when not matched then insert (warehouse_id, item_id, min_stock) values (x.warehouse_id, x.item_id, p_min);
    end if;
  end;

  function transfer_missing(p_warehouse_id number) return number is
    main number := main_warehouse;
    d number;
    had number;
    q number;
    n number := 0;
    v number;
  begin
    select count(*) into v from mm_warehouse where id = p_warehouse_id and main = 'N' and active = 'Y';
    if v = 0 then
      fail(95, 'Το ελάχιστο από το κεντρικό: ένα ενεργό υποκατάστημα');
    end if;
    for r in (select m.item_id, m.unit, m.missing, m.central
              from mm_warehouse_min_stock m join mm_item i on i.id = m.item_id
              where m.warehouse_id = p_warehouse_id and i.serial_tracked = 'N' and i.kit = 'N' and i.is_model = 'N'
              order by m.code) loop
      q := least(case r.unit when 'PCS' then ceil(r.missing) else r.missing end, r.central);
      if r.unit = 'PCS' then
        q := floor(q);
      end if;
      continue when q <= 0;
      if d is null then
        select max(id) into d from mm_doc
        where doc_type = 'DEN' and status = 'D' and warehouse_id = main and to_warehouse_id = p_warehouse_id;
        if d is null then
          d := new_doc('DEN', p_warehouse_id => main, p_to_warehouse_id => p_warehouse_id);
        end if;
      end if;
      select count(*) into had from mm_doc_line where doc_id = d and item_id = r.item_id;
      if had = 0 then
        v := add_line(d, r.item_id, q);
        n := n + 1;
      end if;
    end loop;
    return n;
  end;

  -- ---------------------------------------------------------------------------------------------
  -- the points of the retail customers
  function setting_num(p_name varchar2, p_default number) return number is
    v varchar2(400);
  begin
    select max(value) into v from mm_setting where name = p_name;
    return nvl(to_number(v default null on conversion error, '9999999990D9999', 'NLS_NUMERIC_CHARACTERS=''.,'''), p_default);
  end;

  function new_card(p_customer_id number) return varchar2 is
    c mm_customer%rowtype;
    v varchar2(13);
    s number := 0;
  begin
    begin
      select * into c from mm_customer where id = p_customer_id for update;
    exception
      when no_data_found then fail(91, 'Δεν υπάρχει πελάτης ' || p_customer_id);
    end;
    if c.card is not null then
      return c.card;
    end if;
    v := '2990' || lpad(p_customer_id, 8, '0');
    for i in 1 .. 12 loop
      s := s + to_number(substr(v, i, 1)) * case mod(i, 2) when 1 then 1 else 3 end;
    end loop;
    v := v || mod(10 - mod(s, 10), 10);
    update mm_customer set card = v where id = p_customer_id;
    return v;
  end;

  function card_customer(p_card varchar2) return number is
    v number;
  begin
    select min(id) into v from mm_customer where card = trim(p_card) and active = 'Y';
    return v;
  end;

  procedure set_doc_customer(p_doc_id number, p_customer_id number) is
    d mm_doc%rowtype := draft(p_doc_id);
  begin
    if d.doc_type <> 'ALP' then
      fail(91, 'Πελάτης με κάρτα μπαίνει μόνο σε απόδειξη λιανικής');
    end if;
    if d.points_used > 0 then
      set_doc_discount(p_doc_id);           -- its points: not used any more
    end if;
    update mm_doc set customer_id = p_customer_id, points_used = 0 where id = p_doc_id;
  end;

  procedure use_points(p_doc_id number, p_points number) is
    d mm_doc%rowtype := draft(p_doc_id);
    has number;
    gross number;
    n number := nvl(p_points, 0);
  begin
    if d.customer_id is null then
      fail(91, 'Η απόδειξη δεν έχει πελάτη: σάρωσε την κάρτα του');
    end if;
    if n <> trunc(n) or n < 0 then
      fail(91, 'Πόντοι: ακέραιος, 0 ή περισσότεροι');
    end if;
    if n = 0 then
      if d.points_used > 0 then
        set_doc_discount(p_doc_id);
      end if;
      return;
    end if;
    select points into has from mm_customer where id = d.customer_id;
    if n < setting_num('POINTS_MIN', 100) then
      fail(91, 'Εξαργύρωση από ' || setting_num('POINTS_MIN', 100) || ' πόντους και πάνω');
    end if;
    if n > has then
      fail(91, 'Ο πελάτης έχει ' || has || ' πόντους');
    end if;
    -- not more than the receipt (its lines with their promotions, before any discount of its own)
    update mm_doc set disc_pct = 0, disc_amount = 0, disc_reason = null where id = p_doc_id;
    recalc(p_doc_id);
    select total into gross from mm_doc where id = p_doc_id;
    if round(n * setting_num('POINT_VALUE', 0.01), 2) > gross then
      fail(91, 'Οι πόντοι (' || to_char(round(n * setting_num('POINT_VALUE', 0.01), 2), 'FM9999990D00') ||
               ' €) είναι πάνω από το ποσό της απόδειξης');
    end if;
    set_doc_discount(p_doc_id, 0, round(n * setting_num('POINT_VALUE', 0.01), 2), 'Πόντοι ' || n);
    update mm_doc set points_used = n where id = p_doc_id;
  end;

  -- a receipt posted: its points used out of the customer, its points in
  procedure points_of(p_doc_id number) is
    d mm_doc%rowtype;
    has number;
    gave number;
    earned number;
  begin
    select * into d from mm_doc where id = p_doc_id;
    if d.doc_type <> 'ALP' or d.customer_id is null then
      return;
    end if;
    select points into has from mm_customer where id = d.customer_id for update;
    if d.points_used > 0 then
      select nvl(sum(doc_disc), 0) into gave from mm_doc_line where doc_id = p_doc_id;
      if d.points_used > has then
        fail(91, 'Ο πελάτης έχει ' || has || ' πόντους, όχι ' || d.points_used);
      end if;
      if gave <> round(d.points_used * setting_num('POINT_VALUE', 0.01), 2) then
        fail(91, 'Οι πόντοι είναι πάνω από το ποσό της απόδειξης: λιγότεροι πόντοι');
      end if;
      insert into mm_points (customer_id, doc_id, points, note) values (d.customer_id, p_doc_id, -d.points_used, 'Εξαργύρωση');
    end if;
    earned := trunc(d.total * setting_num('POINTS_PER_EURO', 1));
    if earned <> 0 then
      insert into mm_points (customer_id, doc_id, points, note) values (d.customer_id, p_doc_id, earned, 'Αγορά');
    end if;
    update mm_customer set points = points - d.points_used + earned where id = d.customer_id;
  end;

  procedure backup_done(p_ok varchar2, p_text varchar2) is
    procedure put(p_name varchar2, p_value varchar2) is
    begin
      merge into mm_setting s using (select p_name name, substr(p_value, 1, 400) value from dual) v
      on (s.name = v.name)
      when matched then update set s.value = v.value
      when not matched then insert (name, value) values (v.name, v.value);
    end;
  begin
    if p_ok = 'Y' then
      put('BACKUP_OK_AT', to_char(sysdate, 'YYYY-MM-DD HH24:MI:SS'));
      put('BACKUP_OK_FILE', p_text);
    else
      put('BACKUP_FAILED_AT', to_char(sysdate, 'YYYY-MM-DD HH24:MI:SS'));
      put('BACKUP_ERROR', p_text);
    end if;
  end;

  -- ---------------------------------------------------------------------------------------------
  -- the buttons of the till
  function tile_group_save(p_id number, p_name varchar2, p_color varchar2, p_active varchar2) return number is
    v number := p_id;
    n number;
  begin
    if trim(p_name) is null then
      fail(32, 'Η ομάδα κουμπιών θέλει όνομα');
    end if;
    if length(trim(p_name)) > 40 then
      fail(32, 'Το όνομα της ομάδας: ως 40 χαρακτήρες');
    end if;
    if p_color is not null and not regexp_like(p_color, '^#[0-9a-fA-F]{6}$') then
      fail(32, 'Το χρώμα της ομάδας: #RRGGBB, π.χ. #8b5a2b');
    end if;
    if nvl(p_active, 'Y') not in ('Y', 'N') then
      fail(32, 'Ενεργή: Y ή N');
    end if;
    if v is null then
      select nvl(max(sort_no), 0) + 10 into n from mm_tile_group;
      insert into mm_tile_group (name, color, sort_no, active)
      values (trim(p_name), nvl(p_color, '#6b7280'), n, nvl(p_active, 'Y')) returning id into v;
    else
      update mm_tile_group set name = trim(p_name), color = nvl(p_color, color), active = nvl(p_active, active)
      where id = v;
      if sql%rowcount = 0 then
        fail(32, 'Δεν υπάρχει ομάδα κουμπιών ' || v);
      end if;
    end if;
    return v;
  end;

  procedure tile_group_delete(p_id number) is
  begin
    delete from mm_tile_group where id = p_id;
    if sql%rowcount = 0 then
      fail(32, 'Δεν υπάρχει ομάδα κουμπιών ' || p_id);
    end if;
  end;

  function tile_add(p_group_id number, p_item_id number) return number is
    v number;
    n number;
    m varchar2(1);
    a varchar2(1);
  begin
    select count(*) into n from mm_tile_group where id = p_group_id;
    if n = 0 then
      fail(32, 'Δεν υπάρχει ομάδα κουμπιών ' || p_group_id);
    end if;
    begin
      select is_model, active into m, a from mm_item where id = p_item_id;
    exception
      when no_data_found then fail(6, 'Δεν υπάρχει είδος ' || p_item_id);
    end;
    if m = 'Y' then
      fail(32, 'Ένα μοντέλο δεν πουλιέται: βάλε μια παραλλαγή του');
    end if;
    if a = 'N' then
      fail(32, 'Το είδος δεν είναι ενεργό');
    end if;
    select count(*) into n from mm_tile where group_id = p_group_id and item_id = p_item_id;
    if n > 0 then
      fail(32, 'Το είδος είναι ήδη σε αυτή την ομάδα');
    end if;
    select nvl(max(sort_no), 0) + 10 into n from mm_tile where group_id = p_group_id;
    insert into mm_tile (group_id, item_id, sort_no) values (p_group_id, p_item_id, n) returning id into v;
    return v;
  end;

  procedure tile_delete(p_id number) is
  begin
    delete from mm_tile where id = p_id;
    if sql%rowcount = 0 then
      fail(32, 'Δεν υπάρχει κουμπί ' || p_id);
    end if;
  end;

  procedure tile_move(p_kind varchar2, p_id number, p_dir number) is
    type t_ids is table of number;
    ids t_ids;
    g number;
    k pls_integer;
    j pls_integer;
    x number;
  begin
    if p_kind = 'G' then
      select id bulk collect into ids from mm_tile_group order by sort_no, id;
    elsif p_kind = 'T' then
      select max(group_id) into g from mm_tile where id = p_id;
      select id bulk collect into ids from mm_tile where group_id = g order by sort_no, id;
    else
      fail(32, 'Μετακίνηση: G (ομάδα) ή T (κουμπί)');
    end if;
    for i in 1 .. ids.count loop
      if ids(i) = p_id then
        k := i;
      end if;
    end loop;
    if k is null then
      fail(32, case p_kind when 'G' then 'Δεν υπάρχει ομάδα κουμπιών ' else 'Δεν υπάρχει κουμπί ' end || p_id);
    end if;
    j := k + sign(nvl(p_dir, 0));
    if j between 1 and ids.count then
      x := ids(k);
      ids(k) := ids(j);
      ids(j) := x;
    end if;
    for i in 1 .. ids.count loop
      if p_kind = 'G' then
        update mm_tile_group set sort_no = i * 10 where id = ids(i);
      else
        update mm_tile set sort_no = i * 10 where id = ids(i);
      end if;
    end loop;
  end;

  procedure set_plu(p_item_id number, p_plu number) is
    n number;
  begin
    if p_plu is not null and (p_plu <> trunc(p_plu) or p_plu not between 1 and 99999) then
      fail(32, 'Ο σύντομος κωδικός (PLU): ένας αριθμός από 1 ως 99999');
    end if;
    if p_plu is not null then
      select count(*) into n from mm_item
      where id <> p_item_id and (plu = p_plu or code = to_char(p_plu) or barcode = to_char(p_plu));
      if n > 0 then
        fail(32, 'Ο σύντομος κωδικός ' || p_plu || ' είναι ήδη άλλου είδους (PLU, κωδικός ή barcode)');
      end if;
    end if;
    update mm_item set plu = p_plu where id = p_item_id;
    if sql%rowcount = 0 then
      fail(6, 'Δεν υπάρχει είδος ' || p_item_id);
    end if;
  end;

  -- ---------------------------------------------------------------------------------------------
  -- the options at the till
  function option_group_save(p_id number, p_name varchar2, p_pick varchar2, p_required varchar2,
                             p_active varchar2) return number is
    v number := p_id;
    n number;
  begin
    if trim(p_name) is null or length(trim(p_name)) > 40 then
      fail(32, 'Η ομάδα επιλογών θέλει όνομα, ως 40 χαρακτήρες');
    end if;
    if nvl(p_pick, 'O') not in ('O', 'M') then
      fail(32, 'Η ομάδα επιλογών: O (μία από αυτές) ή M (όσες θέλεις)');
    end if;
    if nvl(p_required, 'N') not in ('Y', 'N') or nvl(p_active, 'Y') not in ('Y', 'N') then
      fail(32, 'Υποχρεωτική, ενεργή: Y ή N');
    end if;
    if nvl(p_pick, 'O') = 'M' and p_required = 'Y' then
      fail(32, 'Υποχρεωτική είναι μόνο μια ομάδα «μία από αυτές» (O)');
    end if;
    if v is null then
      select nvl(max(sort_no), 0) + 10 into n from mm_option_group;
      insert into mm_option_group (name, pick, required, sort_no, active)
      values (trim(p_name), nvl(p_pick, 'O'), nvl(p_required, 'N'), n, nvl(p_active, 'Y')) returning id into v;
    else
      update mm_option_group set name = trim(p_name), pick = nvl(p_pick, pick),
             required = case when nvl(p_pick, pick) = 'M' then 'N' else nvl(p_required, required) end,
             active = nvl(p_active, active)
      where id = v;
      if sql%rowcount = 0 then
        fail(32, 'Δεν υπάρχει ομάδα επιλογών ' || v);
      end if;
      -- (one of them now: one default at most)
      for x in (select id from mm_option where group_id = v and is_default = 'Y'
                and (select pick from mm_option_group where id = v) = 'O' order by sort_no, id offset 1 rows) loop
        update mm_option set is_default = 'N' where id = x.id;
      end loop;
    end if;
    return v;
  end;

  procedure option_group_delete(p_id number) is
    n number;
  begin
    select count(*) into n from mm_doc_line_option x join mm_option o on o.id = x.option_id where o.group_id = p_id;
    if n > 0 then
      fail(32, 'Οι επιλογές της ομάδας έχουν μπει σε αποδείξεις: κάνε την ανενεργή');
    end if;
    delete from mm_option_group where id = p_id;
    if sql%rowcount = 0 then
      fail(32, 'Δεν υπάρχει ομάδα επιλογών ' || p_id);
    end if;
  end;

  function option_save(p_id number, p_group_id number, p_name varchar2, p_price number, p_default varchar2,
                       p_active varchar2) return number is
    v number := p_id;
    g number := p_group_id;
    pk varchar2(1);
    n number;
  begin
    if trim(p_name) is null or length(trim(p_name)) > 40 then
      fail(32, 'Η επιλογή θέλει όνομα, ως 40 χαρακτήρες');
    end if;
    if p_price < 0 or p_price <> round(p_price, 2) then
      fail(32, 'Η τιμή της επιλογής: 0 ή περισσότερο, με δύο δεκαδικά');
    end if;
    if nvl(p_default, 'N') not in ('Y', 'N') or nvl(p_active, 'Y') not in ('Y', 'N') then
      fail(32, 'Προεπιλογή, ενεργή: Y ή N');
    end if;
    if v is not null then
      select max(group_id) into g from mm_option where id = v;
      if g is null then
        fail(32, 'Δεν υπάρχει επιλογή ' || v);
      end if;
    end if;
    begin
      select pick into pk from mm_option_group where id = g;
    exception
      when no_data_found then fail(32, 'Δεν υπάρχει ομάδα επιλογών ' || g);
    end;
    if v is null then
      select nvl(max(sort_no), 0) + 10 into n from mm_option where group_id = g;
      insert into mm_option (group_id, name, price, is_default, sort_no, active)
      values (g, trim(p_name), nvl(p_price, 0), nvl(p_default, 'N'), n, nvl(p_active, 'Y')) returning id into v;
    else
      update mm_option set name = trim(p_name), price = nvl(p_price, price), is_default = nvl(p_default, is_default),
             active = nvl(p_active, active)
      where id = v;
    end if;
    if pk = 'O' and p_default = 'Y' then              -- one default in a group of one
      update mm_option set is_default = 'N' where group_id = g and id <> v and is_default = 'Y';
    end if;
    return v;
  end;

  procedure option_delete(p_id number) is
    n number;
  begin
    select count(*) into n from mm_doc_line_option where option_id = p_id;
    if n > 0 then
      fail(32, 'Η επιλογή έχει μπει σε αποδείξεις: κάνε την ανενεργή');
    end if;
    delete from mm_option where id = p_id;
    if sql%rowcount = 0 then
      fail(32, 'Δεν υπάρχει επιλογή ' || p_id);
    end if;
  end;

  procedure option_move(p_kind varchar2, p_id number, p_dir number) is
    type t_ids is table of number;
    ids t_ids;
    g number;
    k pls_integer;
    j pls_integer;
    x number;
  begin
    if p_kind = 'G' then
      select id bulk collect into ids from mm_option_group order by sort_no, id;
    elsif p_kind = 'O' then
      select max(group_id) into g from mm_option where id = p_id;
      select id bulk collect into ids from mm_option where group_id = g order by sort_no, id;
    else
      fail(32, 'Μετακίνηση: G (ομάδα) ή O (επιλογή)');
    end if;
    for i in 1 .. ids.count loop
      if ids(i) = p_id then
        k := i;
      end if;
    end loop;
    if k is null then
      fail(32, case p_kind when 'G' then 'Δεν υπάρχει ομάδα επιλογών ' else 'Δεν υπάρχει επιλογή ' end || p_id);
    end if;
    j := k + sign(nvl(p_dir, 0));
    if j between 1 and ids.count then
      x := ids(k);
      ids(k) := ids(j);
      ids(j) := x;
    end if;
    for i in 1 .. ids.count loop
      if p_kind = 'G' then
        update mm_option_group set sort_no = i * 10 where id = ids(i);
      else
        update mm_option set sort_no = i * 10 where id = ids(i);
      end if;
    end loop;
  end;

  procedure item_option(p_item_id number, p_group_id number, p_on varchar2) is
    n number;
  begin
    select count(*) into n from mm_item where id = p_item_id;
    if n = 0 then
      fail(6, 'Δεν υπάρχει είδος ' || p_item_id);
    end if;
    select count(*) into n from mm_option_group where id = p_group_id;
    if n = 0 then
      fail(32, 'Δεν υπάρχει ομάδα επιλογών ' || p_group_id);
    end if;
    if nvl(p_on, 'X') not in ('Y', 'N') then
      fail(32, 'Η ομάδα στο είδος: Y (ναι) ή N (όχι)');
    end if;
    -- the group of its category: an exception of the item (N), or none (Y); else a group of its own
    select count(*) into n from mm_item i join mm_category_option co on co.category_id = i.category_id
    where i.id = p_item_id and co.group_id = p_group_id;
    if (n > 0 and p_on = 'Y') or (n = 0 and p_on = 'N') then
      delete from mm_item_option where item_id = p_item_id and group_id = p_group_id;
    else
      merge into mm_item_option x using (select p_item_id item_id, p_group_id group_id from dual) y
      on (x.item_id = y.item_id and x.group_id = y.group_id)
      when matched then update set included = p_on
      when not matched then insert (item_id, group_id, included) values (y.item_id, y.group_id, p_on);
    end if;
  end;

  procedure category_option(p_category_id number, p_group_id number, p_on varchar2) is
    n number;
  begin
    select count(*) into n from mm_category where id = p_category_id;
    if n = 0 then
      fail(32, 'Δεν υπάρχει κατηγορία ' || p_category_id);
    end if;
    select count(*) into n from mm_option_group where id = p_group_id;
    if n = 0 then
      fail(32, 'Δεν υπάρχει ομάδα επιλογών ' || p_group_id);
    end if;
    if p_on = 'Y' then
      merge into mm_category_option x using (select p_category_id category_id, p_group_id group_id from dual) y
      on (x.category_id = y.category_id and x.group_id = y.group_id)
      when not matched then insert (category_id, group_id) values (y.category_id, y.group_id);
      -- (an item of it with the group of its own: now of the category)
      delete from mm_item_option where group_id = p_group_id and included = 'Y'
      and item_id in (select id from mm_item where category_id = p_category_id);
    elsif p_on = 'N' then
      delete from mm_category_option where category_id = p_category_id and group_id = p_group_id;
      delete from mm_item_option where group_id = p_group_id and included = 'N'
      and item_id in (select id from mm_item where category_id = p_category_id);
    else
      fail(32, 'Η ομάδα στην κατηγορία: Y (ναι) ή N (όχι)');
    end if;
  end;

  procedure option_category(p_option_id number, p_category_id number, p_on varchar2) is
    n number;
  begin
    select count(*) into n from mm_option where id = p_option_id;
    if n = 0 then
      fail(32, 'Δεν υπάρχει επιλογή ' || p_option_id);
    end if;
    select count(*) into n from mm_category where id = p_category_id;
    if n = 0 then
      fail(32, 'Δεν υπάρχει κατηγορία ' || p_category_id);
    end if;
    if p_on = 'Y' then
      merge into mm_option_category x using (select p_option_id option_id, p_category_id category_id from dual) y
      on (x.option_id = y.option_id and x.category_id = y.category_id)
      when not matched then insert (option_id, category_id) values (y.option_id, y.category_id);
    elsif p_on = 'N' then
      delete from mm_option_category where option_id = p_option_id and category_id = p_category_id;
    else
      fail(32, 'Η επιλογή στην κατηγορία: Y (ναι) ή N (όχι)');
    end if;
  end;

  function add_line_options(p_doc_id number, p_item_id number, p_qty number, p_options varchar2) return number is
    type t_ids is table of number index by pls_integer;
    chosen t_ids;
    k pls_integer := 0;
    extra number := 0;
    txt varchar2(4000);
    v number;
    o mm_option%rowtype;
    g mm_option_group%rowtype;
    n number;
    d mm_doc%rowtype;
    function has(p_id number) return boolean is
    begin
      for i in 1 .. k loop
        if chosen(i) = p_id then
          return true;
        end if;
      end loop;
      return false;
    end;
  begin
    -- the options given: each an active option of a group of the item, once; one of a group O
    for i in 1 .. nvl(regexp_count(p_options, '[^,]+'), 0) loop
      begin
        v := to_number(trim(regexp_substr(p_options, '[^,]+', 1, i)));
      exception
        when value_error then fail(32, 'Επιλογές: οι κωδικοί τους, χωρισμένοι με κόμμα');
      end;
      begin
        select * into o from mm_option where id = v;
      exception
        when no_data_found then fail(32, 'Δεν υπάρχει επιλογή ' || v);
      end;
      select * into g from mm_option_group where id = o.group_id;
      select count(*) into n from mm_item_option_allowed where item_id = p_item_id and option_id = v;
      if n = 0 or o.active = 'N' or g.active = 'N' then
        fail(32, 'Η επιλογή «' || o.name || '» δεν είναι για αυτό το είδος');
      end if;
      if not has(v) then
        if g.pick = 'O' then
          for i2 in 1 .. k loop
            select count(*) into n from mm_option where id = chosen(i2) and group_id = g.id;
            if n > 0 then
              fail(32, 'Από την ομάδα «' || g.name || '» μία επιλογή μόνο');
            end if;
          end loop;
        end if;
        k := k + 1;
        chosen(k) := v;
      end if;
    end loop;
    -- a required group without a choice: its default, else refused
    for r in (select og.id, og.name from mm_item_option_group io join mm_option_group og on og.id = io.group_id
              where io.item_id = p_item_id and og.active = 'Y' and og.required = 'Y' order by og.sort_no, og.id) loop
      select count(*) into n from mm_item_option_allowed a join mm_option o3 on o3.id = a.option_id
      where a.item_id = p_item_id and a.group_id = r.id and o3.active = 'Y';
      if n > 0 then
        n := 0;
        for i in 1 .. k loop
          select n + count(*) into n from mm_option where id = chosen(i) and group_id = r.id;
        end loop;
        if n = 0 then
          select min(o3.id) into v from mm_item_option_allowed a join mm_option o3 on o3.id = a.option_id
          where a.item_id = p_item_id and a.group_id = r.id and o3.active = 'Y' and o3.is_default = 'Y';
          if v is null then
            fail(32, 'Διάλεξε από την ομάδα «' || r.name || '»');
          end if;
          k := k + 1;
          chosen(k) := v;
        end if;
      end if;
    end loop;
    -- in the order of the groups and of their options: the extras, the text
    for x in (select o2.id, o2.name, o2.price from mm_option o2 join mm_option_group g2 on g2.id = o2.group_id
              order by g2.sort_no, g2.id, o2.sort_no, o2.id) loop
      if has(x.id) then
        extra := extra + x.price;
        txt := txt || case when txt is not null then ', ' end || x.name
               || case when x.price > 0 then ' +' || to_char(x.price, 'FM990D00', q'[NLS_NUMERIC_CHARACTERS=',.]') end;
      end if;
    end loop;
    select * into d from mm_doc where id = p_doc_id;
    v := add_line(p_doc_id, p_item_id, p_qty, default_price(d.doc_type, p_item_id) + extra);
    if k > 0 then
      for x in (select o2.id, o2.name, o2.price from mm_option o2) loop
        if has(x.id) then
          insert into mm_doc_line_option (line_id, option_id, name, price) values (v, x.id, x.name, x.price);
        end if;
      end loop;
      update mm_doc_line set options = substr(txt, 1, 400) where id = v;
    end if;
    return v;
  end;

  function counter_ticket(p_doc_id number) return number is
    d mm_doc%rowtype;
    n number;
    s varchar2(400);
    today varchar2(8) := to_char(sysdate, 'YYYYMMDD');
  begin
    select * into d from mm_doc where id = p_doc_id;
    if d.ticket_no is not null then
      return d.ticket_no;
    end if;
    if d.doc_type <> 'ALP' or d.status <> 'P' then
      return null;
    end if;
    select count(*) into n from mm_doc_line l where l.doc_id = p_doc_id
      and exists (select 1 from mm_tile t where t.item_id = l.item_id);
    if n = 0 then
      return null;
    end if;
    -- the counter of the day (MM_SETTING COUNTER_TICKET "YYYYMMDD:n"), locked: two registers never the same
    merge into mm_setting x using (select 'COUNTER_TICKET' name from dual) y on (x.name = y.name)
    when not matched then insert (name, value) values ('COUNTER_TICKET', today || ':0');
    select value into s from mm_setting where name = 'COUNTER_TICKET' for update;
    n := case when substr(s, 1, 8) = today then to_number(substr(s, 10)) else 0 end + 1;
    update mm_setting set value = today || ':' || n where name = 'COUNTER_TICKET';
    update mm_doc set ticket_no = n where id = p_doc_id;
    return n;
  end;

  procedure option_component(p_option_id number, p_component_id number, p_qty number,
                             p_per_recipe varchar2 default 'N') is
    c mm_item%rowtype;
    n number;
  begin
    select count(*) into n from mm_option where id = p_option_id;
    if n = 0 then
      fail(32, 'Δεν υπάρχει επιλογή ' || p_option_id);
    end if;
    begin
      select * into c from mm_item where id = p_component_id;
    exception
      when no_data_found then fail(6, 'Δεν υπάρχει είδος ' || p_component_id);
    end;
    if p_qty is null or p_qty <> round(p_qty, 3) then
      fail(32, 'Η ποσότητα του υλικού: με ως 3 δεκαδικά (λιγότερο: με μείον)');
    end if;
    if p_qty = 0 then
      delete from mm_option_component where option_id = p_option_id and component_id = p_component_id;
      return;
    end if;
    if nvl(p_per_recipe, 'N') not in ('Y', 'N') then
      fail(32, 'Ανά συνταγή: Y ή N');
    end if;
    if c.kit = 'Y' or c.serial_tracked = 'Y' or c.is_model = 'Y' then
      fail(32, 'Το ' || c.code || ' δεν γίνεται υλικό (είναι σετ, έχει serials ή είναι μοντέλο)');
    end if;
    merge into mm_option_component x
    using (select p_option_id option_id, p_component_id component_id from dual) s
    on (x.option_id = s.option_id and x.component_id = s.component_id)
    when matched then update set qty = p_qty, per_recipe = nvl(p_per_recipe, 'N')
    when not matched then insert (option_id, component_id, qty, per_recipe)
                          values (s.option_id, s.component_id, p_qty, nvl(p_per_recipe, 'N'));
  end;

end mm_core;
/
