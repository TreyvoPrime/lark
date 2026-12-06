package lark;

import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Persistent stdio JSON-lines bridge to the native Rust `lark-native serve` worker,
 * with automatic health monitoring, clean shutdown, and deterministic Java fallbacks.
 */
final class RustBridge {
    private static final RustBridge INSTANCE = new RustBridge();

    static RustBridge get() {
        return INSTANCE;
    }

    private final Object lock = new Object();
    private final AtomicLong seq = new AtomicLong(1);
    private Process process;
    private BufferedWriter writer;
    private BufferedReader reader;
    private Path binaryPath;
    private long nativeCalls;
    private long fallbackCalls;
    private double totalNativeMs;
    private double lastNativeMs;
    private String lastError = "";

    private RustBridge() {
        Runtime.getRuntime().addShutdownHook(new Thread(this::close, "lark-rust-shutdown"));
    }

    private boolean ensureProcessLocked() {
        Path bin = NativeTools.find();
        if (bin == null) {
            closeLocked();
            binaryPath = null;
            return false;
        }
        if (process != null && process.isAlive() && bin.equals(binaryPath)) {
            return true;
        }
        closeLocked();
        try {
            Process p = new ProcessBuilder(bin.toString(), "serve")
                    .redirectError(ProcessBuilder.Redirect.DISCARD)
                    .start();
            this.process = p;
            this.binaryPath = bin;
            this.writer = new BufferedWriter(new OutputStreamWriter(p.getOutputStream(), StandardCharsets.UTF_8));
            this.reader = new BufferedReader(new InputStreamReader(p.getInputStream(), StandardCharsets.UTF_8));
            this.lastError = "";
            return true;
        } catch (IOException e) {
            this.lastError = e.getMessage() == null ? "Failed to start Rust worker" : e.getMessage();
            closeLocked();
            return false;
        }
    }

    private Json.Obj rpcLocked(String op, Json.Obj payload) throws IOException {
        return rpcLocked(op, payload, 4);
    }

    private Json.Obj rpcLocked(String op, Json.Obj payload, long timeoutSeconds) throws IOException {
        if (!ensureProcessLocked()) {
            throw new IOException("Rust helper unavailable");
        }
        long id = seq.getAndIncrement();
        Json.Obj req = new Json.Obj().put("id", id).put("op", op);
        if (payload != null) {
            for (String key : payload.keys()) {
                req.put(key, payload.get(key));
            }
        }
        String line = req.write();
        long startNs = System.nanoTime();
        writer.write(line);
        writer.write('\n');
        writer.flush();

        BufferedReader curReader = this.reader;
        CompletableFuture<String> lineFuture = CompletableFuture.supplyAsync(() -> {
            try {
                return curReader.readLine();
            } catch (IOException e) {
                throw new java.util.concurrent.CompletionException(e);
            }
        });
        String respLine;
        try {
            respLine = lineFuture.get(timeoutSeconds, TimeUnit.SECONDS);
        } catch (Exception e) {
            closeLocked();
            throw new IOException("Rust worker RPC timed out or failed", e);
        }
        if (respLine == null) {
            closeLocked();
            throw new IOException("Rust worker closed stream unexpectedly");
        }
        double elapsedMs = (System.nanoTime() - startNs) / 1_000_000.0;
        nativeCalls++;
        totalNativeMs += elapsedMs;
        lastNativeMs = elapsedMs;
        return Json.parseObj(respLine);
    }

    Json.Obj callAccountRpc(String op, Json.Obj payload, long timeoutSeconds) throws IOException {
        synchronized (lock) {
            return rpcLocked(op, payload, timeoutSeconds);
        }
    }

    private Json.Obj tryRpc(String op, Json.Obj payload) {
        synchronized (lock) {
            try {
                Json.Obj res = rpcLocked(op, payload);
                if (res.bool("ok")) {
                    return res;
                }
                lastError = res.str("error", "Rust error");
                return null;
            } catch (Exception e) {
                lastError = e.getMessage() == null ? "Rust bridge error" : e.getMessage();
                return null;
            }
        }
    }

    Json.Obj workspaceGet(Path customPath) {
        Json.Obj payload = new Json.Obj();
        Path target = customPath != null ? customPath : defaultWorkspacePath();
        payload.put("path", target.toString());
        Json.Obj rust = tryRpc("workspace.get", payload);
        if (rust != null && rust.obj("state") != null) {
            return new Json.Obj()
                    .put("ok", true)
                    .put("engine", "rust")
                    .put("state", rust.obj("state"))
                    .put("recoveredCorrupt", rust.bool("recoveredCorrupt"));
        }
        synchronized (lock) {
            fallbackCalls++;
        }
        return fallbackWorkspaceGet(target);
    }

    Json.Obj workspaceSet(Path customPath, Json.Obj stateObj) throws IOException {
        Json.Obj payload = new Json.Obj();
        Path target = customPath != null ? customPath : defaultWorkspacePath();
        payload.put("path", target.toString());
        payload.put("state", stateObj != null ? stateObj : new Json.Obj());
        Json.Obj rust = tryRpc("workspace.set", payload);
        if (rust != null && rust.obj("state") != null) {
            return new Json.Obj()
                    .put("ok", true)
                    .put("engine", "rust")
                    .put("state", rust.obj("state"));
        }
        synchronized (lock) {
            fallbackCalls++;
        }
        return fallbackWorkspaceSet(target, stateObj);
    }

    Json.Obj validateKeybindings(Json.Arr entries) {
        Json.Obj payload = new Json.Obj().put("entries", entries == null ? new Json.Arr() : entries);
        Json.Obj rust = tryRpc("keybindings.validate", payload);
        if (rust != null && rust.obj("result") != null) {
            return new Json.Obj()
                    .put("ok", true)
                    .put("engine", "rust")
                    .put("result", rust.obj("result"));
        }
        synchronized (lock) {
            fallbackCalls++;
        }
        return new Json.Obj()
                .put("ok", true)
                .put("engine", "java-fallback")
                .put("result", new Json.Obj().put("ok", true).put("errors", new Json.Arr()).put("conflicts", new Json.Arr()));
    }

    Json.Obj searchProject(Path root, String query, boolean caseSensitive) throws IOException {
        Json.Obj payload = new Json.Obj()
                .put("root", root.toString())
                .put("query", query == null ? "" : query)
                .put("caseSensitive", caseSensitive);
        Json.Obj rust = tryRpc("project.search", payload);
        if (rust != null && rust.obj("result") != null) {
            return new Json.Obj()
                    .put("ok", true)
                    .put("engine", "rust")
                    .put("result", rust.obj("result"));
        }
        synchronized (lock) {
            fallbackCalls++;
        }
        return fallbackSearchProject(root, query == null ? "" : query, caseSensitive);
    }

    Json.Obj chromaticSyntaxUpdate(String docId, long version, String text, Integer changedFromLine) {
        return chromaticSyntaxUpdate(docId, version, text, changedFromLine, false);
    }

    Json.Obj chromaticSyntaxUpdate(String docId, long version, String text, Integer changedFromLine, boolean reset) {
        Json.Obj payload = new Json.Obj()
                .put("docId", docId == null || docId.isBlank() ? "untitled.java" : docId)
                .put("version", version)
                .put("text", text == null ? "" : text)
                .put("reset", reset);
        if (changedFromLine != null && changedFromLine >= 0) {
            payload.put("changedFromLine", changedFromLine.intValue());
        }
        Json.Obj rust = tryRpc("chromatic.syntaxUpdate", payload);
        if (rust != null && rust.obj("result") != null) {
            Json.Obj res = rust.obj("result");
            res.put("engine", "rust");
            return res;
        }
        synchronized (lock) {
            fallbackCalls++;
        }
        return new Json.Obj()
                .put("ok", false)
                .put("engine", "java-fallback")
                .put("version", version)
                .put("tokens", new Json.Arr())
                .put("brackets", new Json.Arr())
                .put("stickyHeaders", new Json.Arr())
                .put("folds", new Json.Arr());
    }

    void chromaticSyntaxClose(String docId) {
        if (docId == null || docId.isBlank()) return;
        tryRpc("chromatic.syntaxClose", new Json.Obj().put("docId", docId));
    }

    Json.Obj chromaticValidateTheme(String rawJson) {
        String safe = rawJson == null ? "" : rawJson;
        if (!Settings.isSafeCustomThemePayload(safe)) {
            return new Json.Obj().put("ok", false).put("error", "Unsafe custom theme payload rejected.");
        }
        synchronized (lock) {
            try {
                Json.Obj res = rpcLocked("chromatic.themeValidate", new Json.Obj().put("raw", safe));
                if (res.bool("ok") && res.obj("result") != null) {
                    Json.Obj inner = res.obj("result");
                    inner.put("engine", "rust");
                    return inner;
                }
                return new Json.Obj()
                        .put("ok", false)
                        .put("engine", "rust")
                        .put("error", res.str("error", "Invalid custom theme JSON."));
            } catch (Exception e) {
                lastError = e.getMessage() == null ? "Rust bridge error" : e.getMessage();
                fallbackCalls++;
            }
        }
        // Pure-Java structural fallback only when native worker is unavailable
        try {
            Json.Obj obj = Json.parseObj(safe);
            String name = obj.str("name", "").trim();
            if (name.isBlank() || name.length() > 48) {
                return new Json.Obj().put("ok", false).put("error", "Theme 'name' must be 1..48 chars.");
            }
            if (obj.obj("tokens") == null) {
                return new Json.Obj().put("ok", false).put("error", "Theme requires a 'tokens' object.");
            }
            return new Json.Obj()
                    .put("ok", true)
                    .put("engine", "java-fallback")
                    .put("theme", obj)
                    .put("warnings", new Json.Arr());
        } catch (Exception e) {
            return new Json.Obj().put("ok", false).put("error", "Invalid custom theme JSON.");
        }
    }

    Json.Obj chromaticMigrateTheme(String themeId, String accentHex) {
        Json.Obj rust = tryRpc("chromatic.themeMigrate",
                new Json.Obj()
                        .put("theme", themeId == null ? "" : themeId)
                        .put("accent", accentHex == null ? "#69BDB2" : accentHex));
        if (rust != null && rust.obj("result") != null) {
            Json.Obj res = rust.obj("result");
            res.put("engine", "rust");
            res.put("ok", true);
            return res;
        }
        synchronized (lock) {
            fallbackCalls++;
        }
        return new Json.Obj()
                .put("ok", true)
                .put("engine", "java-fallback")
                .put("theme", Settings.migrateThemeId(themeId))
                .put("accentInk", "#0F141A");
    }

    Json.Obj statusJson() {
        synchronized (lock) {
            Path bin = NativeTools.find();
            boolean alive = process != null && process.isAlive();
            if (!alive && bin != null) {
                try {
                    Json.Obj ping = rpcLocked("health", null);
                    alive = ping.bool("ok");
                } catch (Exception ignored) {
                    alive = false;
                }
            }
            double avg = nativeCalls == 0 ? 0.0 : (totalNativeMs / nativeCalls);
            return new Json.Obj()
                    .put("available", bin != null)
                    .put("alive", alive)
                    .put("pid", process != null && process.isAlive() ? process.pid() : 0)
                    .put("binaryPath", bin == null ? "" : bin.toString())
                    .put("nativeCalls", nativeCalls)
                    .put("fallbackCalls", fallbackCalls)
                    .put("lastLatencyMs", Math.round(lastNativeMs * 100.0) / 100.0)
                    .put("avgLatencyMs", Math.round(avg * 100.0) / 100.0)
                    .put("lastError", lastError);
        }
    }

    Json.Obj settingsLoad(Path customPath) {
        Path target = customPath != null ? customPath : Settings.home().resolve("settings.json");
        Json.Obj rust = tryRpc("settings.load", new Json.Obj().put("path", target.toString()));
        if (rust != null && rust.obj("values") != null) {
            Json.Obj out = new Json.Obj()
                    .put("ok", true)
                    .put("engine", "rust")
                    .put("values", rust.obj("values"))
                    .put("modifiedKeys", rust.arr("modifiedKeys") != null ? rust.arr("modifiedKeys") : new Json.Arr())
                    .put("warnings", rust.arr("warnings") != null ? rust.arr("warnings") : new Json.Arr())
                    .put("recoveredCorrupt", rust.bool("recoveredCorrupt"));
            if (rust.obj("disk") != null) out.put("disk", rust.obj("disk"));
            if (rust.obj("registry") != null) out.put("registry", rust.obj("registry"));
            if (rust.has("migratedFrom")) out.put("migratedFrom", rust.get("migratedFrom"));
            return out;
        }
        synchronized (lock) {
            fallbackCalls++;
        }
        return fallbackSettingsLoad(target);
    }

    Json.Obj settingsUpdate(Path customPath, Json.Obj patch) throws IOException {
        Path target = customPath != null ? customPath : Settings.home().resolve("settings.json");
        Json.Obj rust = tryRpc("settings.update", new Json.Obj()
                .put("path", target.toString())
                .put("patch", patch != null ? patch : new Json.Obj()));
        if (rust != null && rust.obj("values") != null) {
            Json.Obj out = new Json.Obj()
                    .put("ok", true)
                    .put("engine", "rust")
                    .put("values", rust.obj("values"))
                    .put("modifiedKeys", rust.arr("modifiedKeys") != null ? rust.arr("modifiedKeys") : new Json.Arr())
                    .put("warnings", rust.arr("warnings") != null ? rust.arr("warnings") : new Json.Arr());
            if (rust.obj("disk") != null) out.put("disk", rust.obj("disk"));
            return out;
        }
        synchronized (lock) {
            fallbackCalls++;
        }
        return fallbackSettingsUpdate(target, patch);
    }

    Json.Obj settingsReset(Path customPath, String scope, String targetKey) throws IOException {
        Path target = customPath != null ? customPath : Settings.home().resolve("settings.json");
        Json.Obj rust = tryRpc("settings.reset", new Json.Obj()
                .put("path", target.toString())
                .put("scope", scope == null ? "single" : scope)
                .put("target", targetKey == null ? "" : targetKey));
        if (rust != null && rust.obj("values") != null) {
            Json.Obj out = new Json.Obj()
                    .put("ok", true)
                    .put("engine", "rust")
                    .put("resetCount", rust.longVal("resetCount"))
                    .put("values", rust.obj("values"))
                    .put("modifiedKeys", rust.arr("modifiedKeys") != null ? rust.arr("modifiedKeys") : new Json.Arr());
            if (rust.obj("disk") != null) out.put("disk", rust.obj("disk"));
            return out;
        }
        synchronized (lock) {
            fallbackCalls++;
        }
        return fallbackSettingsReset(target, scope, targetKey);
    }

    Json.Obj settingsRegistry() {
        Json.Obj rust = tryRpc("settings.registry", new Json.Obj());
        if (rust != null && rust.obj("registry") != null) {
            return rust.obj("registry");
        }
        return Settings.fallbackRegistryJson();
    }

    void close() {
        synchronized (lock) {
            closeLocked();
        }
    }

    private void closeLocked() {
        try {
            if (process != null && process.isAlive() && writer != null) {
                writer.write("{\"id\":0,\"op\":\"shutdown\"}\n");
                writer.flush();
                process.waitFor(400, TimeUnit.MILLISECONDS);
            }
        } catch (Exception ignored) {
            // Fall through to force stop.
        }
        if (writer != null) {
            try { writer.close(); } catch (IOException ignored) {}
            writer = null;
        }
        if (reader != null) {
            try { reader.close(); } catch (IOException ignored) {}
            reader = null;
        }
        if (process != null) {
            if (process.isAlive()) process.destroyForcibly();
            process = null;
        }
    }

    private static Path defaultWorkspacePath() {
        return Path.of(System.getProperty("user.home", "."), ".lark", "workspace.json");
    }

    private static Json.Obj defaultWorkspaceState() {
        Json.Arr pinned = new Json.Arr();
        return new Json.Obj()
                .put("schemaVersion", 2)
                .put("workspaceMode", "developer")
                .put("activeActivity", "explorer")
                .put("sidebarCollapsed", false)
                .put("sidebarWidth", 260)
                .put("bottomOpen", false)
                .put("bottomTab", "console")
                .put("bottomHeight", 220)
                .put("splitOpen", false)
                .put("splitRatio", 0.5)
                .put("pinnedCommands", pinned)
                .put("keybindings", new Json.Obj())
                .put("panelLayoutOverrides", new Json.Obj());
    }

    private static Json.Obj fallbackWorkspaceGet(Path path) {
        if (Files.isRegularFile(path)) {
            try {
                Json.Obj raw = Json.parseObj(Files.readString(path, StandardCharsets.UTF_8));
                Json.Obj st = defaultWorkspaceState();
                for (String k : st.keys()) {
                    if (raw.has(k)) st.put(k, raw.get(k));
                }
                st.put("schemaVersion", 2);
                return new Json.Obj().put("ok", true).put("engine", "java-fallback").put("state", st).put("recoveredCorrupt", false);
            } catch (Exception ignored) {
                try {
                    Files.move(path, Path.of(path.toString() + ".corrupt"), StandardCopyOption.REPLACE_EXISTING);
                } catch (IOException ignored2) {}
                return new Json.Obj().put("ok", true).put("engine", "java-fallback").put("state", defaultWorkspaceState()).put("recoveredCorrupt", true);
            }
        }
        return new Json.Obj().put("ok", true).put("engine", "java-fallback").put("state", defaultWorkspaceState()).put("recoveredCorrupt", false);
    }

    private static Json.Obj fallbackWorkspaceSet(Path path, Json.Obj incoming) throws IOException {
        Json.Obj st = defaultWorkspaceState();
        if (incoming != null) {
            for (String k : st.keys()) {
                if (incoming.has(k)) st.put(k, incoming.get(k));
            }
        }
        st.put("schemaVersion", 2);
        Files.createDirectories(path.getParent());
        Path tmp = Path.of(path.toString() + ".larktmp");
        Files.writeString(tmp, st.write() + "\n", StandardCharsets.UTF_8);
        Files.move(tmp, path, StandardCopyOption.REPLACE_EXISTING);
        return new Json.Obj().put("ok", true).put("engine", "java-fallback").put("state", st);
    }

    private static Json.Obj fallbackSearchProject(Path root, String query, boolean caseSensitive) throws IOException {
        long startNs = System.nanoTime();
        Json.Arr matches = new Json.Arr();
        int totalFiles = 0;
        int scannedFiles = 0;
        String q = caseSensitive ? query : query.toLowerCase(Locale.ROOT);
        if (Files.isDirectory(root) && !q.isEmpty()) {
            try (var walk = Files.walk(root)) {
                List<Path> paths = walk.filter(Files::isRegularFile).sorted().toList();
                totalFiles = paths.size();
                outer:
                for (Path p : paths) {
                    String rel = root.relativize(p).toString().replace('\\', '/');
                    if (rel.startsWith(".") || rel.contains("/.") || rel.startsWith("out/") || rel.startsWith("dist/") || rel.startsWith("target/") || rel.startsWith("build/") || rel.startsWith("node_modules/")) continue;
                    if (Files.size(p) > 2 * 1024 * 1024) continue;
                    byte[] bytes = Files.readAllBytes(p);
                    for (byte b : bytes) if (b == 0) continue outer;
                    String content = new String(bytes, StandardCharsets.UTF_8);
                    scannedFiles++;
                    String[] lines = content.split("\r?\n", -1);
                    for (int i = 0; i < lines.length; i++) {
                        String line = lines[i];
                        int idx = caseSensitive ? line.indexOf(q) : line.toLowerCase(Locale.ROOT).indexOf(q);
                        if (idx >= 0) {
                            String prev = line.trim();
                            if (prev.length() > 180) prev = prev.substring(0, 180);
                            matches.add(new Json.Obj()
                                    .put("path", rel)
                                    .put("line", i + 1)
                                    .put("column", idx + 1)
                                    .put("preview", prev));
                            if (matches.size() >= 300) break outer;
                        }
                    }
                }
            }
        }
        double elapsedMs = (System.nanoTime() - startNs) / 1_000_000.0;
        return new Json.Obj()
                .put("ok", true)
                .put("engine", "java-fallback")
                .put("result", new Json.Obj()
                        .put("matches", matches)
                        .put("totalFiles", totalFiles)
                        .put("scannedFiles", scannedFiles)
                        .put("skippedFiles", 0)
                        .put("elapsedMs", elapsedMs));
    }

    private static Json.Obj fallbackSettingsLoad(Path target) {
        Settings s = Settings.loadFallbackOnly(target);
        return new Json.Obj()
                .put("ok", true)
                .put("engine", "java-fallback")
                .put("values", s.toPublicObj())
                .put("disk", s.toDiskObj())
                .put("registry", Settings.fallbackRegistryJson())
                .put("modifiedKeys", s.modifiedKeysJson())
                .put("warnings", new Json.Arr())
                .put("recoveredCorrupt", false);
    }

    private static Json.Obj fallbackSettingsUpdate(Path target, Json.Obj patch) throws IOException {
        Settings s = Settings.loadFallbackOnly(target);
        if (patch != null) s.applyJsonPatch(patch);
        s.saveFallbackOnly();
        return new Json.Obj()
                .put("ok", true)
                .put("engine", "java-fallback")
                .put("values", s.toPublicObj())
                .put("disk", s.toDiskObj())
                .put("modifiedKeys", s.modifiedKeysJson())
                .put("warnings", new Json.Arr());
    }

    private static Json.Obj fallbackSettingsReset(Path target, String scope, String targetKey) throws IOException {
        Settings s = Settings.loadFallbackOnly(target);
        int count = s.resetFallback(scope, targetKey);
        s.saveFallbackOnly();
        return new Json.Obj()
                .put("ok", true)
                .put("engine", "java-fallback")
                .put("resetCount", count)
                .put("values", s.toPublicObj())
                .put("disk", s.toDiskObj())
                .put("modifiedKeys", s.modifiedKeysJson());
    }
}
