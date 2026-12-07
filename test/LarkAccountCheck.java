package lark;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicReference;

/**
 * 5.0.1 Lark Account = GitHub sign-in. Proves that settings sync only uploads allowlisted prefs
 * (never tokens or secrets), that tokens never appear in request URLs or the gist, that a missing
 * gist permission turns sync off with a clear message, that an expired login asks to sign in
 * again, and that signing out removes the token and synced-account state.
 */
public final class LarkAccountCheck {
    static final String TOKEN = "ghu_" + "T0kenValue".repeat(4);
    static final String REFRESH = "ghr_" + "Refresh".repeat(6);
    static final String SECRET = "client-secret-" + "s".repeat(20);

    public static void main(String[] args) throws Exception {
        Path tmp = Files.createTempDirectory("lark-account-check-");
        List<String> urls = new CopyOnWriteArrayList<>();
        List<String> auth = new CopyOnWriteArrayList<>();
        AtomicReference<String> gist = new AtomicReference<>("");
        AtomicReference<String> mode = new AtomicReference<>("ok");

        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", ex -> {
            String path = ex.getRequestURI().toString();
            urls.add(path);
            auth.add(ex.getRequestHeaders().getFirst("Authorization"));
            String body = new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            int status = 200;
            String out;
            if ("expired".equals(mode.get())) {
                status = 401;
                out = "{\"message\":\"Bad credentials\"}";
            } else if (path.equals("/user")) {
                out = "{\"login\":\"octocat\",\"avatar_url\":\"\"}";
            } else if (path.startsWith("/users/hubot")) {
                out = "{\"login\":\"hubot\",\"avatar_url\":\"\"}";
            } else if (path.startsWith("/users/")) {
                status = 404;
                out = "{\"message\":\"Not Found\"}";
            } else if (path.startsWith("/gists?")) {
                out = gist.get().isEmpty() ? "[]"
                        : "[{\"id\":\"abc123\",\"public\":false,\"files\":{\"lark-settings.json\":{}}}]";
            } else if (path.equals("/gists") && "POST".equals(ex.getRequestMethod())) {
                if ("denied".equals(mode.get())) {
                    status = 403;
                    out = "{\"message\":\"Resource not accessible by integration\"}";
                } else {
                    gist.set(body);
                    status = 201;
                    out = "{\"id\":\"abc123\"}";
                }
            } else if (path.equals("/gists/abc123") && "PATCH".equals(ex.getRequestMethod())) {
                gist.set(body);
                out = "{\"id\":\"abc123\"}";
            } else if (path.equals("/gists/abc123")) {
                String content = Json.parseObj(gist.get()).obj("files").obj("lark-settings.json").str("content");
                out = new Json.Obj().put("id", "abc123").put("files", new Json.Obj().put("lark-settings.json",
                        new Json.Obj().put("content", content).put("truncated", false))).write();
            } else {
                status = 404;
                out = "{\"message\":\"Not Found\"}";
            }
            byte[] bytes = out.getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(status, bytes.length);
            ex.getResponseBody().write(bytes);
            ex.close();
        });
        server.start();
        try {
            Settings s = Settings.loadFrom(tmp.resolve("settings.json"));
            s.githubToken = TOKEN;
            // No refresh token during the API calls, so a 401/403 never triggers a real refresh request.
            s.githubClientId = "Iv1.clientid123";
            s.githubClientSecret = SECRET;
            s.githubLogin = "octocat";
            s.theme = "flamingo";
            s.fontSize = 17;
            s.save();
            GitHub gh = new GitHub(s, URI.create("http://127.0.0.1:" + server.getAddress().getPort()));

            // Profile comes from GitHub.
            Json.Obj st = gh.accountRefresh();
            check(st.bool("signedIn") && "octocat".equals(st.str("login")), "signed in as octocat: " + st.write());
            check(!st.write().contains(TOKEN) && !st.write().contains(REFRESH) && !st.write().contains(SECRET), "status never returns secrets");

            // Missing gist permission: sync off with a plain-English message.
            mode.set("denied");
            RequestFail denied = expect(gh::syncPush, 403);
            check(denied.getMessage().contains("secret gist") && denied.getMessage().contains("Reconnect with sync"), "gist permission message");
            check("gist-permission".equals(gh.accountStatus().str("syncProblem")), "syncProblem flagged");
            mode.set("ok");

            // Back up: only allowlisted, non-secret prefs reach the gist.
            Json.Obj pushed = gh.syncPush();
            check(pushed.longVal("synced") > 0, "synced some prefs");
            String uploaded = gist.get();
            check(uploaded.contains("\\\"theme\\\":\\\"flamingo\\\""), "theme synced: " + uploaded);
            check(uploaded.contains("\"public\":false"), "gist is secret");
            if (Files.isRegularFile(Path.of("native/lark-native/target/release/lark-native"))) {
                check(uploaded.contains("\\\"engine\\\":\\\"rust\\\""), "Rust owns the allowlist when the helper is present");
            }
            for (String bad : new String[]{TOKEN, REFRESH, SECRET, "Iv1.clientid123", "githubToken", "githubRefreshToken",
                    "githubClientSecret", "githubClientId", "shareRelayUrl", "updateFeed", "lastProject", "octocat"}) {
                check(!uploaded.contains(bad), bad + " must never be uploaded to the gist");
            }
            check("abc123".equals(s.githubSyncGistId) && s.githubSyncAt > 0, "gist id remembered");
            for (String u : urls) check(!u.contains(TOKEN) && !u.contains(REFRESH), "token in URL: " + u);
            for (String a : auth) check(a == null || a.equals("Bearer " + TOKEN), "token only in the Authorization header");

            // Second backup updates the same gist.
            gh.syncPush();
            check(urls.stream().anyMatch(u -> u.equals("/gists/abc123")), "PATCH existing gist");

            // Restore: a tampered gist can't inject credentials or an update feed.
            String evil = new Json.Obj().put("schemaVersion", 1).put("settings", new Json.Obj()
                    .put("theme", "toucan").put("githubToken", "gho_evil").put("updateFeed", "https://evil.example/u.json")
                    .put("githubClientSecret", "evil")).write();
            gist.set(new Json.Obj().put("files", new Json.Obj().put("lark-settings.json", new Json.Obj().put("content", evil))).write());
            Json.Obj restored = gh.syncPull();
            check("toucan".equals(s.theme), "theme restored: " + s.theme + " " + restored.write());
            check(TOKEN.equals(s.githubToken) && SECRET.equals(s.githubClientSecret), "credentials untouched by restore");
            check(s.updateFeed == null || !s.updateFeed.contains("evil"), "update feed untouched by restore");

            // Java fallback allowlist (used when the Rust helper is missing).
            Json.Obj local = new Json.Obj().put("theme", "peacock").put("githubToken", TOKEN).put("accessToken", "x")
                    .put("shareSecret", "y").put("pairToken", "z").put("accentColor", "ghp_notacolor").put("fontSize", 14);
            Json.Obj filtered = LarkAccountSync.filter(local);
            check(filtered.keys().equals(java.util.Set.of("theme", "fontSize")), "Java fallback allowlist: " + filtered.write());
            check(LarkAccountSync.leaksCredential("{\"x\":\"" + TOKEN + "\"}", s), "guard catches stored token");

            // Friends by GitHub username, verified with the users API.
            gh.friendAdd("@hubot");
            check(s.githubFriends.equals("hubot"), "friend saved");
            expect(() -> gh.friendAdd("nobody-here"), 404);
            expect(() -> gh.friendAdd("bad name!"), 400);
            expect(() -> gh.friendAdd("octocat"), 400);

            // Expired login: a clear "sign in again" state rather than an error.
            mode.set("expired");
            Json.Obj exp = gh.accountRefresh();
            check(exp.bool("signInAgain") && !exp.bool("signedIn"), "sign in again: " + exp.write());
            RequestFail expiredSync = expect(gh::syncPush, 401);
            check(expiredSync.getMessage().contains("Sign in again"), "expired sync message");
            mode.set("ok");

            s.githubRefreshToken = REFRESH;
            s.save();
            check(Files.readString(tmp.resolve("settings.json")).contains(REFRESH), "refresh token stored before sign out");
            // Sign out removes the token and every piece of synced-account state, on disk too.
            gh.signOut();
            check(s.githubToken.isEmpty() && s.githubRefreshToken.isEmpty() && s.githubLogin.isEmpty(), "token cleared");
            check(s.githubSyncGistId.isEmpty() && s.githubSyncAt == 0 && s.githubFriends.isEmpty(), "sync state cleared");
            String disk = Files.readString(tmp.resolve("settings.json"));
            check(!disk.contains(TOKEN) && !disk.contains(REFRESH) && !disk.contains("abc123") && !disk.contains("hubot"), "disk cleared: " + disk);
            Settings reloaded = Settings.loadFrom(tmp.resolve("settings.json"));
            check(reloaded.githubToken.isEmpty() && reloaded.githubSyncGistId.isEmpty(), "reload after sign out");
            check(!gh.accountStatus().bool("signedIn"), "signed out");
            System.out.println("LarkAccount checks passed");
        } finally {
            server.stop(0);
        }
    }

    private static RequestFail expect(Runnable r, int status) {
        try {
            r.run();
        } catch (RequestFail f) {
            check(f.status == status, "expected " + status + " got " + f.status + ": " + f.getMessage());
            return f;
        }
        throw new AssertionError("expected RequestFail " + status);
    }

    private static void check(boolean ok, String what) {
        if (!ok) throw new AssertionError("LarkAccountCheck failed: " + what);
    }
}
