package mm.api;

import com.sun.net.httpserver.HttpServer;

import java.net.InetSocketAddress;
import java.util.concurrent.Executors;

/**
 * mm-api: the REST service of the mini market. Its settings come from the environment (no password in
 * a file or in an argument):
 *
 * <pre>
 *   MM_API_BIND      the address it listens on (127.0.0.1: only this computer; 0.0.0.0: the network)
 *   MM_API_PORT      its port (8090)
 *   MM_DB_URL        the database (jdbc:oracle:thin:/@MM_DB: the alias of the wallet)
 *   MM_TNS_ADMIN     the folder of tnsnames.ora and sqlnet.ora (the domain of the Forms on Windows)
 *   MM_WALLET        the folder of the wallet (MM_TNS_ADMIN\forms_wallet)
 *   MM_DB_USER, MM_DB_PASSWORD   without a wallet (a test database): user and password
 *   MM_API_CORS      the origins of other pages that may call it (http://localhost: the app of Android)
 * </pre>
 */
public final class Main {
    private Main() {
    }

    public static void main(String[] args) throws Exception {
        String bind = env("MM_API_BIND", "127.0.0.1");
        int port = Integer.parseInt(env("MM_API_PORT", "8090"));
        Db db = Db.fromEnvironment();
        HttpServer server = HttpServer.create(new InetSocketAddress(bind, port), 64);
        new Api(db).register(server);
        Web.register(server);
        server.setExecutor(Executors.newFixedThreadPool(8));
        server.start();
        // myDATA: the documents waiting (Q) sent by the minute (MyData; nothing without an account)
        long every = Long.parseLong(env("MM_MYDATA_EVERY", "60"));
        Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "mydata");
            t.setDaemon(true);
            return t;
        }).scheduleWithFixedDelay(() -> {
            // one mm-api sends at a time (k3s: 2 replicas, and the one of forms1): never a document twice
            try (java.sql.Connection turn = db.connection(); java.sql.Connection c = db.connection()) {
                try {
                    if (MyData.takeTurn(turn)) {
                        MyData.sendWaiting(c);
                    }
                } finally {
                    turn.rollback();            // the turn given back
                }
            } catch (Exception e) {
                System.err.println("== myDATA: " + e.getMessage());
            }
        }, every, every, java.util.concurrent.TimeUnit.SECONDS);
        // the self-checkouts: a step of the simulation every few seconds (MM_SCO.SIM_TICK: nothing unless the
        // setting SCO_SIM is Y; each kiosk locked, skip locked: two mm-api never move the same one)
        long simEvery = Long.parseLong(env("MM_SCO_SIM_EVERY", "3"));
        Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "sco-sim");
            t.setDaemon(true);
            return t;
        }).scheduleWithFixedDelay(() -> {
            try (java.sql.Connection c = db.connection()) {
                try {
                    Db.exec(c, "declare n number; begin n := mm_sco.sim_tick; end;");
                    c.commit();
                } catch (java.sql.SQLException | RuntimeException e) {
                    c.rollback();
                    throw e;
                }
            } catch (Exception e) {
                System.err.println("== sco-sim: " + e.getMessage());
            }
        }, simEvery, simEvery, java.util.concurrent.TimeUnit.SECONDS);
        // the standing orders of the customers (MM_STANDING): their orders of today and of the next STANDING_AHEAD
        // days, made by themselves (once: two mm-api at the same time make each once, the unique index)
        long standingEvery = Long.parseLong(env("MM_STANDING_EVERY", "300"));
        long standingFirst = Long.parseLong(env("MM_STANDING_FIRST", "20"));
        Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "standing");
            t.setDaemon(true);
            return t;
        }).scheduleWithFixedDelay(() -> {
            try (java.sql.Connection c = db.connection()) {
                try {
                    Db.exec(c, "declare n number; begin n := mm_standings.make_due('standing'); end;");
                    c.commit();
                } catch (java.sql.SQLException | RuntimeException e) {
                    c.rollback();
                    throw e;
                }
            } catch (Exception e) {
                System.err.println("== standing: " + e.getMessage());
            }
        }, standingFirst, standingEvery, java.util.concurrent.TimeUnit.SECONDS);
        // the services watched (Monitor): every 15 seconds the turn, the targets asked when due (MONITOR_EVERY)
        Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "monitor");
            t.setDaemon(true);
            return t;
        }).scheduleWithFixedDelay(() -> Monitor.tick(db), 5, 15, java.util.concurrent.TimeUnit.SECONDS);
        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            server.stop(1);
            db.close();
        }));
        System.out.println("== mm-api on http://" + bind + ":" + port + "/  (the pages; the REST: /api/)");
    }

    static String env(String name, String fallback) {
        String v = System.getenv(name);
        return v == null || v.isBlank() ? fallback : v;
    }
}
