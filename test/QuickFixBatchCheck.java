package lark;

import lark.intel.CodeActionEngine;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

/** Verifies Server socket hygiene, concurrency, and Quick Fix All / fix-apply multi-fix application. */
public final class QuickFixBatchCheck {
    public static void main(String[] args) throws Exception {
        if (System.getenv("LARK_HOME") == null) throw new IllegalStateException("Use an isolated LARK_HOME");
        Settings settings = Settings.load();
        Projects projects = new Projects(settings);
        String projId = projects.create("qf-batch", "empty");
        Path projDir = projects.projectDir(projId);

        String buggy = """
                import java.util.Set;
                public class Main {
                    public static void main(String[] args) {
                        List<String> items = new java.util.ArrayList<>()
                        System.out.println(items.size());
                    }
                }
                """;
        Files.writeString(projDir.resolve("Main.java"), buggy);

        // 1. Verify fixAllPlan finds multiple fixes (including review import + safe semicolon/unused-import)
        Json.Obj plan = CodeActionEngine.fixAllPlan(projDir, Map.of(), 1, "Main.java", false);
        Json.Arr actions = (Json.Arr) plan.get("actions");
        check(actions != null && actions.size() >= 2, "Expected >=2 actions in fixAllPlan, got " + plan.write());

        List<CodeActionEngine.SelectionTarget> allTargets = new ArrayList<>();
        for (Json.Value v : actions.values()) {
            Json.Obj o = (Json.Obj) v;
            allTargets.add(new CodeActionEngine.SelectionTarget(o.str("id", ""), o.str("title", ""), "Main.java"));
        }

        // 2. Verify applySelectedPlan applies ALL selected targets cleanly even across line shifts
        Json.Obj applied = CodeActionEngine.applySelectedPlan(projDir, Map.of(), 1, "Main.java", allTargets);
        check(applied.longVal("count") >= 2, "Expected >=2 applied fixes, got " + applied.write());
        Json.Obj updatedFiles = applied.obj("updatedFiles");
        check(updatedFiles != null && updatedFiles.has("Main.java"), "Expected updated Main.java");
        String fixed = updatedFiles.str("Main.java", "");
        check(fixed.contains("ArrayList<>();"), "Expected missing semicolon fixed: " + fixed);

        // 3. Exercise live Server endpoints, malformed JSON handling, unread-body drain on 404, and concurrent burst
        Server server = Server.start(0, projects, new Runner(), new GitHub(settings), settings);
        try {
            HttpClient client = HttpClient.newHttpClient();
            String base = "http://127.0.0.1:" + server.port();

            // Malformed JSON returns 400 JSON (never drops connection)
            HttpResponse<String> badJson = client.send(
                    HttpRequest.newBuilder(URI.create(base + "/api/intel/fix-apply"))
                            .header("Content-Type", "application/json")
                            .header("X-Lark", "1")
                            .POST(HttpRequest.BodyPublishers.ofString("{bad"))
                            .build(),
                    HttpResponse.BodyHandlers.ofString());
            check(badJson.statusCode() == 400 && badJson.body().contains("\"ok\":false"), "Bad JSON status=" + badJson.statusCode());

            // Unknown API route with unread POST body returns clean 404 JSON + Connection: close
            HttpResponse<String> notFound = client.send(
                    HttpRequest.newBuilder(URI.create(base + "/api/does-not-exist"))
                            .header("Content-Type", "application/json")
                            .header("X-Lark", "1")
                            .POST(HttpRequest.BodyPublishers.ofString("{\"payload\":123}"))
                            .build(),
                    HttpResponse.BodyHandlers.ofString());
            check(notFound.statusCode() == 404 && notFound.body().contains("No such API"), "404 status=" + notFound.statusCode());

            // Live /api/intel/fix-apply succeeds
            Json.Arr selArr = new Json.Arr();
            for (CodeActionEngine.SelectionTarget t : allTargets) {
                selArr.add(new Json.Obj().put("id", t.id()).put("title", t.title()).put("file", t.file()));
            }
            String applyReq = new Json.Obj()
                    .put("project", projId)
                    .put("version", 1)
                    .put("file", "Main.java")
                    .put("selected", selArr)
                    .write();
            HttpResponse<String> fixApply = client.send(
                    HttpRequest.newBuilder(URI.create(base + "/api/intel/fix-apply"))
                            .header("Content-Type", "application/json")
                            .header("X-Lark", "1")
                            .POST(HttpRequest.BodyPublishers.ofString(applyReq))
                            .build(),
                    HttpResponse.BodyHandlers.ofString());
            check(fixApply.statusCode() == 200 && fixApply.body().contains("\"ok\":true"), "fix-apply failed: " + fixApply.body());

            // Burst 24 parallel requests against Server without any dropped connections
            var pool = Executors.newFixedThreadPool(12);
            List<Callable<Integer>> tasks = new ArrayList<>();
            for (int i = 0; i < 24; i++) {
                tasks.add(() -> client.send(
                        HttpRequest.newBuilder(URI.create(base + "/api/health")).GET().build(),
                        HttpResponse.BodyHandlers.ofString()).statusCode());
            }
            for (Future<Integer> f : pool.invokeAll(tasks)) {
                check(f.get() == 200, "Concurrent /api/health returned " + f.get());
            }
            pool.shutdown();
        } finally {
            server.stop();
        }
        System.out.println("QuickFixBatchCheck passed");
    }

    private static void check(boolean cond, String msg) {
        if (!cond) throw new AssertionError(msg);
    }
}
