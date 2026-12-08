-- MM_DEMO_PARTS.sql -- a few parts of cars to see the codes (MM_PARTS): two groups, their OE codes and the
-- codes of other brands that fit, some of them items of the shop with stock. The brands and the codes are
-- made up for the lab ("(lab)"): no real maker. After INSTALL.sql, as the owner, from this folder
-- (NLS_LANG=GREEK_GREECE.AL32UTF8, as for INSTALL.sql):
--
--   sqlplus mm/<password>@FREEPDB1 @MM_DEMO_PARTS.sql
--
--   Τακάκια φρένων εμπρός (lab)   OE  OEM-A (LAB) LB0 698 151        (not on the shelf)
--                                 AM  LABPAD (LAB) LP 1550           PRT001, 6 bought
--                                 AM  FRENO (LAB) FR-2291            PRT002, 4 bought
--                                 AM  BRAKEX (LAB) 0 900 494 017     (only known)
--   Φίλτρο λαδιού (lab)           OE  OEM-A (LAB) LB0 115 561 A      replaced by LB0 115 561 B
--                                 OE  OEM-A (LAB) LB0 115 561 B      (not on the shelf)
--                                 AM  OILX (LAB) OX 188              PRT003, 10 bought
--                                 AM  FILTRA (LAB) F-5521            PRT004, none in stock
--
--   three cars of the made-up MAKER-A (LAB): Model One 1.6 (2008-2012) and 2.0 D (2010-2014), Model Two 1.4
--   (2012-); the pads fit both Model One, the filter Model One 1.6 and Model Two
--
-- Then: the page Ανταλλακτικά with LB0698151, lb0-698-151, FR 2291, LB0115561A, or by the car (MAKER-A (LAB),
-- Model One, 2011); the till with LP-1550 (the item PRT001). The goods come with a delivery note of a supplier made here (a purchase, posted). Once: if
-- the group "Τακάκια φρένων εμπρός (lab)" exists, nothing is done.
set define off
set feedback off
set serveroutput on
whenever sqlerror exit failure rollback

declare
  n number;
  cat number;
  sup number;
  d number;
  v number;
  g number;
  c1 number;
  type t_ids is table of number index by varchar2(10);
  it t_ids;

  procedure item(p_code varchar2, p_name varchar2, p_price number, p_cost number) is
  begin
    insert into mm_item (code, name, category_id, vat_code, price, cost)
    values (p_code, p_name, cat, 'A', p_price, p_cost) returning id into it(p_code);
  end;
begin
  select count(*) into n from mm_part_group where name = 'Τακάκια φρένων εμπρός (lab)';
  if n > 0 then
    dbms_output.put_line('== MM_DEMO_PARTS: there already');
    return;
  end if;
  select max(id) into cat from mm_category where name = 'Ανταλλακτικά (lab)';
  if cat is null then
    insert into mm_category (name) values ('Ανταλλακτικά (lab)') returning id into cat;
  end if;
  item('PRT001', 'Τακάκια εμπρός LABPAD (lab)', 38.50, 20.00);
  item('PRT002', 'Τακάκια εμπρός FRENO (lab)', 29.90, 15.00);
  item('PRT003', 'Φίλτρο λαδιού OILX (lab)', 8.90, 4.00);
  item('PRT004', 'Φίλτρο λαδιού FILTRA (lab)', 6.50, 3.00);
  insert into mm_supplier (name) values ('Ανταλλακτικά Εργαστηρίου (lab)') returning id into sup;
  d := mm_core.new_doc('TAD', p_supplier_id => sup, p_payment => 'CREDIT');
  v := mm_core.add_line(d, it('PRT001'), 6, 20.00);
  v := mm_core.add_line(d, it('PRT002'), 4, 15.00);
  v := mm_core.add_line(d, it('PRT003'), 10, 4.00);
  v := mm_core.post_doc(d);

  g := mm_parts.new_group('Τακάκια φρένων εμπρός (lab)', 'Εμπρός άξονας, κοινά σε δύο μοντέλα (lab)');
  v := mm_parts.add_code(g, 'OEM-A (lab)', 'LB0 698 151', 'OE');
  v := mm_parts.add_code(g, 'LABPAD (lab)', 'LP 1550', 'AM', it('PRT001'));
  v := mm_parts.add_code(g, 'FRENO (lab)', 'FR-2291', 'AM', it('PRT002'));
  v := mm_parts.add_code(g, 'BRAKEX (lab)', '0 900 494 017', 'AM');
  g := mm_parts.new_group('Φίλτρο λαδιού (lab)');
  c1 := mm_parts.add_code(g, 'OEM-A (lab)', 'LB0 115 561 A', 'OE', null, 'Παλιός κωδικός (lab)');
  v := mm_parts.add_code(g, 'OEM-A (lab)', 'LB0 115 561 B', 'OE');
  mm_parts.replace_code(c1, v);
  v := mm_parts.add_code(g, 'OILX (lab)', 'OX 188', 'AM', it('PRT003'));
  v := mm_parts.add_code(g, 'FILTRA (lab)', 'F-5521', 'AM', it('PRT004'));
  commit;
  dbms_output.put_line('== MM_DEMO_PARTS OK: 2 groups, 4 items (PRT001-PRT004)');
end;
/

-- the cars (once: also where the groups came before the cars did)
declare
  n number;
  pads number;
  oil number;
  a number;
  b number;
  c number;
begin
  select count(*) into n from mm_car where make = 'MAKER-A (LAB)';
  if n > 0 then
    dbms_output.put_line('== MM_DEMO_PARTS: the cars there already');
    return;
  end if;
  select max(id) into pads from mm_part_group where name = 'Τακάκια φρένων εμπρός (lab)';
  select max(id) into oil from mm_part_group where name = 'Φίλτρο λαδιού (lab)';
  a := mm_parts.save_car(null, 'MAKER-A (lab)', 'Model One', '1.6', 2008, 2012, 'P', 75, 'LAB16');
  b := mm_parts.save_car(null, 'MAKER-A (lab)', 'Model One', '2.0 D', 2010, 2014, 'D', 103, 'LAB20D');
  c := mm_parts.save_car(null, 'MAKER-A (lab)', 'Model Two', '1.4', 2012, null, 'P', 66, 'LAB14');
  if pads is not null then
    mm_parts.fit(pads, a, 'εμπρός');
    mm_parts.fit(pads, b, 'εμπρός');
  end if;
  if oil is not null then
    mm_parts.fit(oil, a);
    mm_parts.fit(oil, c);
  end if;
  commit;
  dbms_output.put_line('== MM_DEMO_PARTS OK: 3 cars');
end;
/
exit
