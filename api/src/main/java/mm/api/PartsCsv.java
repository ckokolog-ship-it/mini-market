package mm.api;

import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Savepoint;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The codes of the parts from a CSV (a list of a supplier, a sheet of the shop), POST /api/parts/import
 * {csv, apply}: apply false (or none) only tells what it would do, true does it. The columns by their
 * titles, in Greek or English (the lines before the titles are passed over; the separator ; , or tab):
 *
 * <pre>
 *   one code a line:  Ομάδα (Group)  Μάρκα (Brand)  Κωδικός (Code)  [Είδος κωδικού (Kind: OE, AM)]
 *                     [Όνομα (Name)]  [Είδος καταστήματος (Item)]  [Σημείωση (Note)]
 *                     the lines of the same Ομάδα (any text: the OE code, a number of the list) are one part
 *   pairs:            Μάρκα OE (OE brand)  Κωδικός OE (OE code)  Μάρκα  Κωδικός  [Όνομα] [Είδος καταστήματος] [Σημείωση]
 *                     each line an OE code and one that fits it (the same OE on many lines: one part)
 * </pre>
 * A part whose codes are known already: into their group; else a new one (its name: the Όνομα of its first
 * line that has one, else the Ομάδα or the OE code). Codes of one part in two groups already: not done
 * (CONFLICT: to merge them first, on the page). A code known: its kind, item, note changed only when given.
 * Each line: NEW_GROUP / ADDED / CHANGED / SAME / CONFLICT / ERROR (with its message).
 */
final class PartsCsv {
    private PartsCsv() {
    }

    static final int MAX_LINES = 5000;

    record Line(int no, String key, String brand, String code, String kind, String name, String item, String note) {
    }

    static Object importCsv(Connection c, String csv, boolean apply) throws SQLException {
        List<Line> lines = parse(csv);
        Map<String, List<Line>> parts = new LinkedHashMap<>();
        for (Line l : lines) {
            parts.computeIfAbsent(l.key(), k -> new ArrayList<>()).add(l);
        }
        List<Map<String, Object>> out = new ArrayList<>();
        Map<String, Integer> n = new LinkedHashMap<>();
        for (String k : new String[] {"groups_new", "added", "changed", "same", "conflict", "error"}) {
            n.put(k, 0);
        }
        for (Map.Entry<String, List<Line>> part : parts.entrySet()) {
            List<Line> ls = part.getValue();
            // the groups its codes are in already
            List<Object> groups = new ArrayList<>();
            List<String> names = new ArrayList<>();
            for (Line l : ls) {
                if (l.brand() == null || l.code() == null) {
                    continue;
                }
                for (Map<String, Object> r : Db.rows(c, """
                        select g.id, g.name from mm_part_code pc join mm_part_group g on g.id = pc.group_id
                        where upper(pc.brand) = upper(trim(?)) and pc.norm = mm_parts.norm(?)""", l.brand(), l.code())) {
                    if (!groups.contains(r.get("id"))) {
                        groups.add(r.get("id"));
                        names.add(String.valueOf(r.get("name")));
                    }
                }
            }
            if (groups.size() > 1) {
                for (Line l : ls) {
                    out.add(row(l, null, "CONFLICT", "Οι κωδικοί του είναι ήδη σε " + groups.size() + " ομάδες («"
                            + String.join("», «", names) + "»): συγχώνευσέ τες πρώτα"));
                    n.merge("conflict", 1, Integer::sum);
                }
                continue;
            }
            Long group = groups.isEmpty() ? null : ((Number) groups.get(0)).longValue();
            String gname = groups.isEmpty() ? null : names.get(0);
            boolean fresh = false;
            for (Line l : ls) {
                if (l.brand() == null || l.code() == null || BankCsv.norm(l.code()).replaceAll("[^0-9a-z]", "").isEmpty()) {
                    out.add(row(l, gname, "ERROR", "Η γραμμή θέλει μάρκα και κωδικό"));
                    n.merge("error", 1, Integer::sum);
                    continue;
                }
                Savepoint sp = c.setSavepoint();
                try {
                    if (group == null) {
                        gname = ls.stream().map(Line::name).filter(x -> x != null).findFirst().orElse(title(part.getKey(), ls));
                        group = Docs.fn(c, "begin ? := mm_parts.new_group(?); end;", gname);
                        fresh = true;
                        n.merge("groups_new", 1, Integer::sum);
                    }
                    List<Map<String, Object>> was = Db.rows(c, """
                            select id, kind, item_id, note from mm_part_code
                            where upper(brand) = upper(trim(?)) and norm = mm_parts.norm(?)""", l.brand(), l.code());
                    Map<String, Object> w = was.isEmpty() ? null : was.get(0);
                    Object item = w == null ? null : w.get("item_id");
                    if (l.item() != null) {
                        List<Map<String, Object>> it = Db.rows(c, "select id from mm_item where code = upper(trim(?)) or barcode = trim(?)",
                                l.item(), l.item());
                        if (it.isEmpty()) {
                            throw new Http.Fail(400, "bad_item", "Δεν υπάρχει το είδος " + l.item());
                        }
                        item = it.get(0).get("id");
                    }
                    String kind = l.kind() != null ? l.kind() : w == null ? "AM" : String.valueOf(w.get("kind"));
                    Docs.fn(c, "begin ? := mm_parts.add_code(?, ?, ?, ?, ?, ?); end;", group, l.brand(), l.code(), kind, item, l.note());
                    String status;
                    if (w == null) {
                        status = "ADDED";
                        n.merge("added", 1, Integer::sum);
                    } else if (kind.equals(w.get("kind")) && same(item, w.get("item_id")) && (l.note() == null || l.note().equals(w.get("note")))) {
                        status = "SAME";
                        n.merge("same", 1, Integer::sum);
                    } else {
                        status = "CHANGED";
                        n.merge("changed", 1, Integer::sum);
                    }
                    out.add(row(l, gname, fresh && w == null && isFirst(ls, l) ? "NEW_GROUP" : status, null));
                } catch (SQLException | Http.Fail e) {
                    c.rollback(sp);
                    Http.Fail f = e instanceof SQLException s ? Http.fromSql(s) : (Http.Fail) e;
                    out.add(row(l, gname, "ERROR", f.getMessage()));
                    n.merge("error", 1, Integer::sum);
                    if (fresh && isFirst(ls, l)) {        // (the group made for this line: gone with it)
                        group = null;
                        gname = null;
                        fresh = false;
                        n.merge("groups_new", -1, Integer::sum);
                    }
                }
            }
        }
        if (!apply) {
            c.rollback();
        }
        Map<String, Object> res = new LinkedHashMap<>();
        res.put("apply", apply);
        res.put("lines", lines.size());
        res.putAll(n);
        res.put("rows", out);
        return res;
    }

    /** the name of a new group with no Όνομα: its Ομάδα, or its OE code */
    private static String title(String key, List<Line> ls) {
        return key.startsWith("OE|") ? ls.get(0).brand() + " " + ls.get(0).code() : key.substring(key.indexOf('|') + 1);
    }

    private static boolean isFirst(List<Line> ls, Line l) {
        for (Line x : ls) {
            if (x.brand() != null && x.code() != null) {
                return x == l;
            }
        }
        return false;
    }

    private static boolean same(Object a, Object b) {
        return a == null ? b == null : b != null && ((Number) a).longValue() == ((Number) b).longValue();
    }

    private static Map<String, Object> row(Line l, String group, String status, String message) {
        Map<String, Object> r = new LinkedHashMap<>();
        r.put("line", l.no());
        r.put("group", group);
        r.put("brand", l.brand());
        r.put("code", l.code());
        r.put("kind", l.kind());
        r.put("status", status);
        r.put("message", message);
        return r;
    }

    /** the lines of the file, by the titles of its columns; 400 when they are not there */
    static List<Line> parse(String text) {
        String t = text.startsWith("﻿") ? text.substring(1) : text;
        char sep = BankCsv.separator(t);
        List<List<String>> rows = BankCsv.rows(t, sep);
        int head = -1;
        Map<String, Integer> col = new LinkedHashMap<>();
        for (int i = 0; i < Math.min(rows.size(), 10) && head < 0; i++) {
            Map<String, Integer> m = new LinkedHashMap<>();
            List<String> r = rows.get(i);
            for (int j = 0; j < r.size(); j++) {
                String k = column(r.get(j));
                if (k != null && !m.containsKey(k)) {
                    m.put(k, j);
                }
            }
            boolean pairs = m.containsKey("oe_brand") && m.containsKey("oe_code");
            if (pairs || (m.containsKey("group") && m.containsKey("brand") && m.containsKey("code"))) {
                head = i;
                col = m;
            }
        }
        if (head < 0) {
            throw new Http.Fail(400, "bad_csv", "Δεν βρέθηκαν οι στήλες: Ομάδα, Μάρκα, Κωδικός (ή Μάρκα OE, Κωδικός OE, Μάρκα, Κωδικός)");
        }
        boolean pairs = col.containsKey("oe_brand") && col.containsKey("oe_code");
        List<Line> out = new ArrayList<>();
        java.util.Set<String> oes = new java.util.HashSet<>();
        for (int i = head + 1; i < rows.size(); i++) {
            List<String> r = rows.get(i);
            if (r.stream().allMatch(String::isBlank)) {
                continue;
            }
            int no = i + 1;
            String kind = cell(r, col.get("kind"));
            if (kind != null) {
                String k = BankCsv.norm(kind);
                kind = k.startsWith("oe") || k.contains("γνησ") || k.contains("orig") ? "OE"
                        : k.startsWith("am") || k.contains("συμβ") || k.contains("after") ? "AM" : kind.trim().toUpperCase();
            }
            String name = cell(r, col.get("name"));
            String item = cell(r, col.get("item"));
            String note = cell(r, col.get("note"));
            if (pairs) {
                String ob = cell(r, col.get("oe_brand"));
                String oc = cell(r, col.get("oe_code"));
                if (ob == null || oc == null) {
                    out.add(new Line(no, "#" + no, ob, oc, "OE", name, null, null));
                    continue;
                }
                String key = "OE|" + ob.toUpperCase() + "|" + oc.toUpperCase().replaceAll("[^0-9A-Z]", "");
                if (oes.add(key)) {
                    out.add(new Line(no, key, ob, oc, "OE", name, null, null));
                }
                String b = cell(r, col.get("brand"));
                String cd = cell(r, col.get("code"));
                if (b != null || cd != null) {
                    out.add(new Line(no, key, b, cd, kind == null ? "AM" : kind, name, item, note));
                }
            } else {
                String key = cell(r, col.get("group"));
                out.add(new Line(no, key == null ? "#" + no : "G|" + key, cell(r, col.get("brand")), cell(r, col.get("code")), kind, name, item, note));
            }
            if (out.size() > MAX_LINES) {
                throw new Http.Fail(400, "bad_csv", "Το πολύ " + MAX_LINES + " γραμμές τη φορά");
            }
        }
        if (out.isEmpty()) {
            throw new Http.Fail(400, "bad_csv", "Καμία γραμμή κάτω από τους τίτλους");
        }
        return out;
    }

    /** what a title of a column is (null: none of these) */
    static String column(String title) {
        String n = BankCsv.norm(title);
        if (n.isEmpty()) {
            return null;
        }
        boolean oe = n.matches("(.*\\W)?oe(\\W.*)?") || n.contains("γνησι") || n.contains("original");
        boolean brand = has(n, "μαρκ", "brand", "κατασκευ", "make", "manufact");
        if (oe) {
            return brand ? "oe_brand" : "oe_code";
        }
        if (has(n, "ομαδ", "group", "κλειδ", "key")) {
            return "group";
        }
        if (has(n, "σημειω", "note", "παρατηρ")) {
            return "note";
        }
        if (has(n, "καταστ", "item", "sku", "αποθηκ")) {
            return "item";
        }
        if (has(n, "ειδοσ κωδ", "kind", "τυπ", "type")) {
            return "kind";
        }
        if (has(n, "ονομ", "περιγρ", "name", "descr")) {
            return "name";
        }
        if (brand) {
            return "brand";
        }
        if (has(n, "κωδ", "code", "part", "number", "pn")) {
            return "code";
        }
        return null;
    }

    private static boolean has(String k, String... words) {
        for (String w : words) {
            if (k.contains(w)) {
                return true;
            }
        }
        return false;
    }

    private static String cell(List<String> r, Integer j) {
        if (j == null || j >= r.size()) {
            return null;
        }
        String v = r.get(j).trim();
        return v.isEmpty() ? null : v;
    }
}
