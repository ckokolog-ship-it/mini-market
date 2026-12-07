package mm.api;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Map;

/**
 * The pages of the shop (step 8): index.html, app.js, codes.js (the barcodes and QR codes of the
 * labels), scan.js and zxing.min.js (the camera as a scanner), app.css from the jar; and /shop/ (shop.html,
 * shop.js: the page of the customers, no login) (resources/web), at http://host:8090/. They speak to /api/ with the
 * token of their login. Only these files, only
 * GET; a Content-Security-Policy of this server only (no script, style or connection elsewhere; the images of the
 * maps, leaflet.js and leaflet.css: the deliveries, from the tiles of OpenStreetMap).
 */
final class Web {
    private static final Map<String, String> FILES = Map.ofEntries(
            Map.entry("index.html", "text/html; charset=utf-8"),
            Map.entry("app.js", "text/javascript; charset=utf-8"),
            Map.entry("codes.js", "text/javascript; charset=utf-8"),
            Map.entry("scan.js", "text/javascript; charset=utf-8"),
            Map.entry("shop.html", "text/html; charset=utf-8"),
            Map.entry("shop.js", "text/javascript; charset=utf-8"),
            Map.entry("zxing.min.js", "text/javascript; charset=utf-8"),
            Map.entry("leaflet.js", "text/javascript; charset=utf-8"),
            Map.entry("leaflet.css", "text/css; charset=utf-8"),
            Map.entry("app.css", "text/css; charset=utf-8"),
            Map.entry("track.html", "text/html; charset=utf-8"),
            Map.entry("track.js", "text/javascript; charset=utf-8"),
            Map.entry("sco.html", "text/html; charset=utf-8"),
            Map.entry("sco.js", "text/javascript; charset=utf-8"));
    private static final String CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: https://tile.openstreetmap.org; "
            + "connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

    private Web() {
    }

    static void register(HttpServer server) {
        server.createContext("/", Web::handle);
    }

    private static void handle(HttpExchange ex) throws IOException {
        try {
            String path = ex.getRequestURI().getPath();
            if (!"GET".equals(ex.getRequestMethod()) && !"HEAD".equals(ex.getRequestMethod())) {
                ex.getResponseHeaders().set("Allow", "GET");
                ex.sendResponseHeaders(405, -1);
                return;
            }
            if ("/".equals(path) || "/web".equals(path) || "/shop".equals(path) || "/track".equals(path)) {
                ex.getResponseHeaders().set("Location", "/shop".equals(path) ? "/shop/" : "/track".equals(path) ? "/track/" : "/web/");
                ex.sendResponseHeaders(302, -1);
                return;
            }
            String name = path.startsWith("/web/") ? path.substring("/web/".length()) : null;
            if ("".equals(name)) {
                name = "index.html";
            }
            if ("/shop/".equals(path)) {                  // the page of the customers (no login)
                name = "shop.html";
            }
            if ("/track/".equals(path)) {                 // where a delivery is (no login: its token)
                name = "track.html";
            }
            String type = name == null ? null : FILES.get(name);
            InputStream in = type == null ? null : Web.class.getResourceAsStream("/web/" + name);
            if (in == null) {
                byte[] b = "not found".getBytes(java.nio.charset.StandardCharsets.UTF_8);
                ex.getResponseHeaders().set("Content-Type", "text/plain; charset=utf-8");
                ex.sendResponseHeaders(404, b.length);
                try (OutputStream o = ex.getResponseBody()) {
                    o.write(b);
                }
                return;
            }
            byte[] b;
            try (in) {
                b = in.readAllBytes();
            }
            var h = ex.getResponseHeaders();
            h.set("Content-Type", type);
            h.set("Content-Security-Policy", CSP);
            h.set("X-Content-Type-Options", "nosniff");
            h.set("Referrer-Policy", "no-referrer");
            h.set("X-Frame-Options", "DENY");
            h.set("Cache-Control", "no-cache");
            if ("HEAD".equals(ex.getRequestMethod())) {
                ex.sendResponseHeaders(200, -1);
                return;
            }
            ex.sendResponseHeaders(200, b.length);
            try (OutputStream o = ex.getResponseBody()) {
                o.write(b);
            }
        } finally {
            ex.close();
        }
    }
}
