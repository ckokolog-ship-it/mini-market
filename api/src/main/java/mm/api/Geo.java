package mm.api;

import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * An address to its point on the map (the deliveries: the pin of an order), through Nominatim of OpenStreetMap,
 * from this server (the pages speak only to it): its usage policy kept -- one search a second at most, a name of
 * this application, the answers kept a while (the same street asked again: no new search).
 *
 * <pre>
 *   GET /api/geocode?q=                         up to 5: {name, lat, lon}, in Greece        (ORDERS or DELIVERIES)
 * </pre>
 * MM_GEOCODE_URL: the search (by default https://nominatim.openstreetmap.org/search; "off": none, 503).
 */
final class Geo {
    private static final String URL = Main.env("MM_GEOCODE_URL", "https://nominatim.openstreetmap.org/search");
    private static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
    private static final int KEEP = 300;
    private static final Map<String, List<Map<String, Object>>> CACHE = new LinkedHashMap<>(64, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, List<Map<String, Object>>> e) {
            return size() > KEEP;
        }
    };
    private static long last;

    private Geo() {
    }

    static Object search(Map<String, String> q) {
        String text = q.getOrDefault("q", "").trim().replaceAll("\\s+", " ");
        if (text.length() < 3 || text.length() > 200) {
            throw new Http.Fail(400, "bad_query", "q: 3 to 200 characters (a street and its number, an area)");
        }
        if ("off".equalsIgnoreCase(URL)) {
            throw new Http.Fail(503, "geocode_off", "Η αναζήτηση διευθύνσεων είναι κλειστή: βάλε την πινέζα στον χάρτη");
        }
        String key = text.toLowerCase(java.util.Locale.ROOT);
        synchronized (CACHE) {
            List<Map<String, Object>> hit = CACHE.get(key);
            if (hit != null) {
                return Map.of("rows", hit);
            }
        }
        List<Map<String, Object>> rows = ask(text);
        synchronized (CACHE) {
            CACHE.put(key, rows);
        }
        return Map.of("rows", rows);
    }

    // one search a second at most, for all the users of this server (the policy of Nominatim)
    private static synchronized List<Map<String, Object>> ask(String text) {
        long wait = last + 1100 - System.currentTimeMillis();
        if (wait > 0) {
            try {
                Thread.sleep(wait);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
        last = System.currentTimeMillis();
        String uri = URL + (URL.contains("?") ? "&" : "?") + "format=jsonv2&limit=5&countrycodes=gr&accept-language=el&q="
                + URLEncoder.encode(text, StandardCharsets.UTF_8);
        HttpRequest req = HttpRequest.newBuilder(URI.create(uri)).timeout(Duration.ofSeconds(10))
                .header("User-Agent", "mini-market/1.0 (a self-hosted shop; its deliveries)")
                .header("Accept", "application/json").GET().build();
        HttpResponse<String> r;
        try {
            r = HTTP.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        } catch (IOException e) {
            throw new Http.Fail(502, "geocode_failed", "Η αναζήτηση της διεύθυνσης δεν απάντησε: βάλε την πινέζα στον χάρτη");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new Http.Fail(502, "geocode_failed", "interrupted");
        }
        if (r.statusCode() != 200) {
            throw new Http.Fail(502, "geocode_failed", "Η αναζήτηση της διεύθυνσης απάντησε " + r.statusCode()
                    + ": βάλε την πινέζα στον χάρτη");
        }
        List<Map<String, Object>> out = new ArrayList<>();
        Object o;
        try {
            o = Http.GSON.fromJson(r.body(), Object.class);
        } catch (com.google.gson.JsonParseException e) {
            throw new Http.Fail(502, "geocode_failed", "not JSON");
        }
        if (o instanceof List<?> l) {
            for (Object x : l) {
                if (x instanceof Map<?, ?> m && m.get("lat") != null && m.get("lon") != null) {
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("name", String.valueOf(m.get("display_name")));
                    row.put("lat", Double.valueOf(String.valueOf(m.get("lat"))));
                    row.put("lon", Double.valueOf(String.valueOf(m.get("lon"))));
                    out.add(row);
                }
            }
        }
        return out;
    }
}
