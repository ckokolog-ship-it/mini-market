-- MM_PARTS.sql -- the parts of cars (ανταλλακτικά): the codes that are the same part (κωδικοί συσχέτισης).
--
-- A group (MM_PART_GROUP) is one part: the code of the maker of the car (OE) and the codes of the other
-- makers that fit instead (AM), each with its brand (MM_PART_CODE, in MM_TABLES.sql). A code may be an item
-- of the shop (what is on the shelf, its stock and price), or only known (to find what fits). A code
-- replaced by another (supersession: a new number of the maker): found by the old one too.
-- Any code finds its group, as written on the box or the invoice: without spaces, dashes, dots
-- (MM_PART_CODE.NORM); so does the code or the barcode of an item of the group. MM_CORE.FIND_ITEM finds
-- an item by a code of it too: the till, the documents, the orders take the code of the part.
--
-- The package MM_PARTS. From INSTALL.sql, after MM_CORE. Errors MM-56x.

create or replace package mm_parts as
  -- a code as kept: upper case, only letters and digits
  function norm(p_code varchar2) return varchar2 deterministic;

  -- a group (a part); MM-561 no name
  function new_group(p_name varchar2, p_note varchar2 default null) return number;
  procedure save_group(p_group_id number, p_name varchar2, p_note varchar2 default null);
  procedure remove_group(p_group_id number);
  -- the codes of one group into another (found to be the same part); the first one stays
  procedure merge_groups(p_into number, p_from number);

  -- a code of a group (the same brand and code in it: its kind and item changed); the id.
  -- MM-562 no brand or code, or a kind not OE/AM; MM-563 the code is in another group; MM-564 the item is
  -- another code already; MM-566 no such group or item
  function add_code(p_group_id number, p_brand varchar2, p_code varchar2, p_kind varchar2 default 'AM',
                    p_item_id number default null, p_note varchar2 default null) return number;
  procedure remove_code(p_code_id number);
  -- the item of the shop that is this code (null: none); MM-564
  procedure set_item(p_code_id number, p_item_id number);
  -- the code replaced by another (null: not); MM-565 itself, or the new one is replaced by it
  procedure replace_code(p_code_id number, p_by_id number);

  -- the groups of a code (or of the code or the barcode of an item of them), with those of the codes that
  -- replaced it: the first the one of the code itself
  function find(p_code varchar2) return sys.odcinumberlist;
end mm_parts;
/

create or replace package body mm_parts as
  procedure fail(n number, text varchar2) is
  begin
    raise_application_error(-20560 - n, 'MM-' || (560 + n) || ': ' || text);
  end;

  function norm(p_code varchar2) return varchar2 deterministic is
  begin
    return regexp_replace(upper(p_code), '[^0-9A-Z]', '');
  end;

  procedure group_exists(p_group_id number) is
    n number;
  begin
    select count(*) into n from mm_part_group where id = p_group_id;
    if n = 0 then
      fail(6, 'Δεν υπάρχει η ομάδα ' || p_group_id);
    end if;
  end;

  function new_group(p_name varchar2, p_note varchar2 default null) return number is
    v number;
  begin
    if trim(p_name) is null then
      fail(1, 'Η ομάδα θέλει όνομα (π.χ. «Τακάκια εμπρός»)');
    end if;
    insert into mm_part_group (name, note) values (trim(p_name), trim(p_note)) returning id into v;
    return v;
  end;

  procedure save_group(p_group_id number, p_name varchar2, p_note varchar2 default null) is
  begin
    group_exists(p_group_id);
    if trim(p_name) is null then
      fail(1, 'Η ομάδα θέλει όνομα');
    end if;
    update mm_part_group set name = trim(p_name), note = trim(p_note) where id = p_group_id;
  end;

  procedure remove_group(p_group_id number) is
  begin
    group_exists(p_group_id);
    delete from mm_part_group where id = p_group_id;
  end;

  procedure merge_groups(p_into number, p_from number) is
  begin
    group_exists(p_into);
    group_exists(p_from);
    if p_into = p_from then
      return;
    end if;
    update mm_part_code set group_id = p_into where group_id = p_from;
    delete from mm_part_group where id = p_from;
  end;

  procedure item_free(p_code_id number, p_item_id number) is
    other varchar2(100);
    n number;
  begin
    if p_item_id is null then
      return;
    end if;
    select count(*) into n from mm_item where id = p_item_id;
    if n = 0 then
      fail(6, 'Δεν υπάρχει το είδος ' || p_item_id);
    end if;
    select max(brand || ' ' || code) into other from mm_part_code where item_id = p_item_id and id <> nvl(p_code_id, -1);
    if other is not null then
      fail(4, 'Το είδος είναι ήδη ο κωδικός ' || other);
    end if;
  end;

  function add_code(p_group_id number, p_brand varchar2, p_code varchar2, p_kind varchar2 default 'AM',
                    p_item_id number default null, p_note varchar2 default null) return number is
    k varchar2(2) := upper(trim(p_kind));
    v number;
    g number;
    gname varchar2(100);
  begin
    group_exists(p_group_id);
    if trim(p_brand) is null or norm(p_code) is null or nvl(k, '-') not in ('OE', 'AM') then
      fail(2, 'Ο κωδικός θέλει μάρκα, κωδικό (γράμματα ή ψηφία) και είδος OE ή AM');
    end if;
    select max(c.id), max(c.group_id), max(g.name) into v, g, gname
    from mm_part_code c join mm_part_group g on g.id = c.group_id
    where upper(c.brand) = upper(trim(p_brand)) and c.norm = norm(p_code);
    if g <> p_group_id then
      fail(3, 'Ο κωδικός ' || trim(p_brand) || ' ' || trim(p_code) || ' είναι ήδη στην ομάδα «' || gname || '»');
    end if;
    item_free(v, p_item_id);
    if v is null then
      insert into mm_part_code (group_id, brand, code, kind, item_id, note)
      values (p_group_id, upper(trim(p_brand)), upper(trim(p_code)), k, p_item_id, trim(p_note)) returning id into v;
    else
      update mm_part_code set code = upper(trim(p_code)), kind = k, item_id = p_item_id, note = nvl(trim(p_note), note)
      where id = v;
    end if;
    return v;
  end;

  procedure remove_code(p_code_id number) is
  begin
    delete from mm_part_code where id = p_code_id;
  end;

  procedure set_item(p_code_id number, p_item_id number) is
  begin
    item_free(p_code_id, p_item_id);
    update mm_part_code set item_id = p_item_id where id = p_code_id;
    if sql%rowcount = 0 then
      fail(6, 'Δεν υπάρχει ο κωδικός ' || p_code_id);
    end if;
  end;

  procedure replace_code(p_code_id number, p_by_id number) is
    n number;
  begin
    if p_by_id is not null then
      if p_by_id = p_code_id then
        fail(5, 'Ένας κωδικός δεν αντικαθιστά τον εαυτό του');
      end if;
      -- (the new one, or one that replaced it, replaced by this one: a circle)
      select count(*) into n from mm_part_code where id = p_code_id
      start with id = p_by_id connect by nocycle prior replaced_by = id;
      if n > 0 then
        fail(5, 'Ο νέος κωδικός αντικαταστάθηκε ήδη από αυτόν');
      end if;
    end if;
    update mm_part_code set replaced_by = p_by_id where id = p_code_id;
    if sql%rowcount = 0 then
      fail(6, 'Δεν υπάρχει ο κωδικός ' || p_code_id);
    end if;
  end;

  function find(p_code varchar2) return sys.odcinumberlist is
    n varchar2(200) := norm(p_code);
    v sys.odcinumberlist;
  begin
    if n is null then
      return sys.odcinumberlist();
    end if;
    select group_id bulk collect into v
    from (select c.group_id, min(lvl) lvl, min(c.id) first_id
          from (select id, level - 1 lvl from mm_part_code
                start with norm = n
                        or item_id in (select id from mm_item where code = upper(trim(p_code)) or barcode = trim(p_code))
                connect by nocycle id = prior replaced_by) x
          join mm_part_code c on c.id = x.id
          group by c.group_id)
    order by lvl, first_id;
    return v;
  end;
end mm_parts;
/
