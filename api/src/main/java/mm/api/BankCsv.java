package mm.api;

import java.math.BigDecimal;
import java.text.Normalizer;
import java.time.DateTimeException;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * A statement of a bank as a CSV (from its site): its lines (a day, an amount + in, − out, a text, a
 * reference). The columns by their titles, in Greek or English (with or without accents): a date
 * (Ημερομηνία, Date; not the value date when there is another), an amount (Ποσό, Amount; with a column
 * Χ/Π, D/C of its sign, if any) or two (Χρέωση and Πίστωση, Debit and Credit), a text (Περιγραφή,
 * Αιτιολογία, Description), a reference (Αναφορά, Reference). The lines before the titles (the name of
 * the account, its IBAN) are passed over. The separator ; , or tab; the dates dd/MM/yyyy (- or . too) or
 * yyyy-MM-dd; the amounts 1.234,56 or 1,234.56, −12,00 or 12,00- or (12,00).
 */
final class BankCsv {
    private BankCsv() {
    }

    record Line(int no, LocalDate date, BigDecimal amount, String descr, String ref) {
    }

    record Bad(int no, String error) {
    }

    record Result(List<Line> lines, List<Bad> bad, int empty) {
    }

    static Result parse(String text) {
        if (text == null || text.isBlank()) {
            throw new Http.Fail(400, "bad_csv", "Κενό αρχείο");
        }
        String t = text.startsWith("﻿") ? text.substring(1) : text;
        char sep = separator(t);
        List<List<String>> rows = rows(t, sep);
        // the titles: the first row (of the first 30) with a date and an amount (or debit and credit)
        int h = -1;
        int date = -1;
        int amount = -1;
        int debit = -1;
        int credit = -1;
        int descr = -1;
        int ref = -1;
        int dc = -1;
        for (int i = 0; i < Math.min(rows.size(), 30) && h < 0; i++) {
            List<String> r = rows.get(i);
            int dt = -1;
            int value = -1;
            int am = -1;
            int de = -1;
            int cr = -1;
            int ds = -1;
            int rf = -1;
            int sg = -1;
            for (int j = 0; j < r.size(); j++) {
                String k = norm(r.get(j));
                if (k.isEmpty()) {
                    continue;
                }
                if (has(k, "ημερομην", "ημ/νια", "ημ.", "date")) {
                    if (has(k, "αξια", "value")) {
                        value = value < 0 ? j : value;
                    } else {
                        dt = dt < 0 ? j : dt;
                    }
                } else if (has(k, "χρεωσ", "debit", "αναληψ", "withdraw") && !has(k, "πιστ", "credit")) {
                    de = de < 0 ? j : de;
                } else if (has(k, "πιστωσ", "credit", "καταθεσ", "deposit") && !has(k, "χρεω", "debit")) {
                    cr = cr < 0 ? j : cr;
                } else if (k.equals("χ/π") || k.equals("π/χ") || k.equals("d/c") || k.equals("c/d") || k.equals("dc")
                        || has(k, "προσημ", "sign")) {
                    sg = sg < 0 ? j : sg;
                } else if (has(k, "ποσο", "amount")) {
                    am = am < 0 ? j : am;
                } else if (has(k, "περιγραφ", "αιτιολογ", "descr", "detail", "narrative", "λεπτομερ")) {
                    ds = ds < 0 ? j : ds;
                } else if (has(k, "αναφορ", "referen", "ref", "αρ. συναλλ", "αριθμος συναλλ", "κωδικος συναλλ")) {
                    rf = rf < 0 ? j : rf;
                }
            }
            if (dt < 0) {
                dt = value;
            }
            if (dt >= 0 && (am >= 0 || de >= 0 && cr >= 0)) {
                h = i;
                date = dt;
                amount = am;
                debit = de;
                credit = cr;
                descr = ds;
                ref = rf;
                dc = sg;
            }
        }
        if (h < 0) {
            throw new Http.Fail(400, "bad_csv",
                    "Δεν βρέθηκαν οι στήλες: Ημερομηνία και Ποσό (ή Χρέωση και Πίστωση)");
        }
        List<Line> out = new ArrayList<>();
        List<Bad> bad = new ArrayList<>();
        int empty = 0;
        for (int i = h + 1; i < rows.size(); i++) {
            List<String> r = rows.get(i);
            int no = i + 1;
            if (r.stream().allMatch(String::isBlank)) {
                empty++;
                continue;
            }
            String ds = cell(r, date);
            if (ds.isEmpty()) {
                // a line of totals or of the balance at the end: no date
                empty++;
                continue;
            }
            try {
                LocalDate d = date(ds);
                BigDecimal a;
                if (amount >= 0) {
                    a = money(cell(r, amount));
                    if (a == null) {
                        throw new IllegalArgumentException("χωρίς ποσό");
                    }
                    String s = norm(cell(r, dc));
                    if (!s.isEmpty() && (s.startsWith("χ") || s.startsWith("d") || s.equals("-"))) {
                        a = a.abs().negate();
                    } else if (!s.isEmpty() && (s.startsWith("π") || s.startsWith("c") || s.equals("+"))) {
                        a = a.abs();
                    }
                } else {
                    BigDecimal x = money(cell(r, debit));
                    BigDecimal y = money(cell(r, credit));
                    a = (y == null ? BigDecimal.ZERO : y.abs()).subtract(x == null ? BigDecimal.ZERO : x.abs());
                }
                if (a.signum() == 0) {
                    empty++;
                    continue;
                }
                out.add(new Line(no, d, a, blank(cell(r, descr)), blank(cell(r, ref))));
            } catch (IllegalArgumentException | DateTimeException | ArithmeticException e) {
                bad.add(new Bad(no, e.getMessage() == null ? "λάθος γραμμή" : e.getMessage()));
            }
        }
        return new Result(out, bad, empty);
    }

    /** the separator: the most of ; tab , in the first lines (outside quotes) */
    static char separator(String t) {
        int semi = 0;
        int tab = 0;
        int comma = 0;
        boolean q = false;
        int lines = 0;
        for (int i = 0; i < t.length() && lines < 30; i++) {
            char ch = t.charAt(i);
            if (ch == '"') {
                q = !q;
            } else if (!q) {
                switch (ch) {
                    case ';' -> semi++;
                    case '\t' -> tab++;
                    case ',' -> comma++;
                    case '\n' -> lines++;
                    default -> {
                    }
                }
            }
        }
        if (semi >= tab && semi >= comma && semi > 0) {
            return ';';
        }
        return tab >= comma && tab > 0 ? '\t' : ',';
    }

    /** the rows and their cells; "…" with the separator, "" or a new line in it */
    static List<List<String>> rows(String t, char sep) {
        List<List<String>> out = new ArrayList<>();
        List<String> row = new ArrayList<>();
        StringBuilder b = new StringBuilder();
        boolean q = false;
        for (int i = 0; i < t.length(); i++) {
            char ch = t.charAt(i);
            if (q) {
                if (ch == '"') {
                    if (i + 1 < t.length() && t.charAt(i + 1) == '"') {
                        b.append('"');
                        i++;
                    } else {
                        q = false;
                    }
                } else {
                    b.append(ch);
                }
            } else if (ch == '"') {
                q = true;
            } else if (ch == sep) {
                row.add(b.toString().trim());
                b.setLength(0);
            } else if (ch == '\n' || ch == '\r') {
                if (ch == '\r' && i + 1 < t.length() && t.charAt(i + 1) == '\n') {
                    i++;
                }
                row.add(b.toString().trim());
                b.setLength(0);
                out.add(row);
                row = new ArrayList<>();
            } else {
                b.append(ch);
            }
        }
        if (b.length() > 0 || !row.isEmpty()) {
            row.add(b.toString().trim());
            out.add(row);
        }
        return out;
    }

    private static final Pattern DMY = Pattern.compile("(\\d{1,2})[/.\\-](\\d{1,2})[/.\\-](\\d{2}|\\d{4})(?:\\D.*)?");
    private static final Pattern YMD = Pattern.compile("(\\d{4})-(\\d{1,2})-(\\d{1,2})(?:\\D.*)?");

    static LocalDate date(String s) {
        String v = s.trim();
        Matcher m = YMD.matcher(v);
        if (m.matches()) {
            return LocalDate.of(Integer.parseInt(m.group(1)), Integer.parseInt(m.group(2)), Integer.parseInt(m.group(3)));
        }
        m = DMY.matcher(v);
        if (m.matches()) {
            int y = Integer.parseInt(m.group(3));
            return LocalDate.of(y < 100 ? 2000 + y : y, Integer.parseInt(m.group(2)), Integer.parseInt(m.group(1)));
        }
        throw new IllegalArgumentException("λάθος ημερομηνία: " + v);
    }

    /** an amount; null when empty */
    static BigDecimal money(String s) {
        String v = s.replace("€", "").replace("EUR", "").replace(" ", "").replace(" ", "").replace("'", "").trim();
        if (v.isEmpty() || v.equals("-")) {
            return null;
        }
        boolean neg = false;
        if (v.startsWith("(") && v.endsWith(")")) {
            neg = true;
            v = v.substring(1, v.length() - 1);
        }
        if (v.endsWith("-")) {
            neg = !neg;
            v = v.substring(0, v.length() - 1);
        } else if (v.endsWith("+")) {
            v = v.substring(0, v.length() - 1);
        }
        if (v.startsWith("-") || v.startsWith("−")) {
            neg = !neg;
            v = v.substring(1);
        } else if (v.startsWith("+")) {
            v = v.substring(1);
        }
        int dot = v.lastIndexOf('.');
        int comma = v.lastIndexOf(',');
        if (dot >= 0 && comma >= 0) {
            // the last one: the decimals
            v = comma > dot ? v.replace(".", "").replace(',', '.') : v.replace(",", "");
        } else if (comma >= 0) {
            v = v.indexOf(',') == comma ? v.replace(',', '.') : v.replace(",", "");
        } else if (dot >= 0 && v.indexOf('.') != dot) {
            v = v.replace(".", "");
        }
        if (!v.matches("\\d+(\\.\\d+)?")) {
            throw new IllegalArgumentException("λάθος ποσό: " + s.trim());
        }
        BigDecimal a = new BigDecimal(v).setScale(2, java.math.RoundingMode.HALF_UP);
        return neg ? a.negate() : a;
    }

    private static String cell(List<String> r, int j) {
        return j >= 0 && j < r.size() ? r.get(j).trim() : "";
    }

    private static String blank(String s) {
        return s == null || s.isBlank() ? null : s;
    }

    static String norm(String s) {
        String v = Normalizer.normalize(s == null ? "" : s, Normalizer.Form.NFD).replaceAll("\\p{M}", "");
        return v.toLowerCase(Locale.ROOT).replace('ς', 'σ').trim();
    }

    private static boolean has(String k, String... words) {
        for (String w : words) {
            if (k.contains(w)) {
                return true;
            }
        }
        return false;
    }
}
