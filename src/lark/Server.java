package lark;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import lark.intel.CodeActionEngine;
import lark.intel.DiagnosticModel;
import lark.intel.ImportFixProvider;
import lark.intel.JavaEngine;
import lark.intel.SemanticTokenProvider;
import lark.intel.SmartExplain;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Locale;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

/** Local-only HTTP server. The editor in the browser talks to this, and nowhere else. */
public final class Server {
    private static final AtomicLong FOCUS_SEQ = new AtomicLong(0);
    private static volatile long lastUiSeenMs;
    private static final long UI_FRESH_MS = 5_000;

    private final HttpServer http;
    private final int port;
    private final Projects projects;
    private final Runner runner;
    private final Debugger debugger;
    private final Tests tests;
    private final Checker checker;
    private final GitHub github;
    private final Updates updates;
    private final Terminal terminal;
    private final Recovery recovery;
    private final Share share;
    private final Account account;
    private final ProjectWatchers projectWatchers = new ProjectWatchers();
    private static final class PushJob {
        final String id = java.util.UUID.randomUUID().toString();
        volatile String status = "running", stage = "Starting...", error = "";
        volatile boolean cancelled;
        volatile Json.Obj result;
    }
    private volatile PushJob pushJob;
    private final Settings settings;
    private final Path webDir;
    private final boolean lan;
    /** Failed pair attempts per remote IP (rate limit). */
    private final ConcurrentHashMap<String, long[]> pairFails = new ConcurrentHashMap<>();

    /** True when an editor tab has polled within the freshness window. */
    public static boolean uiFresh() {
        long seen = lastUiSeenMs;
        return seen > 0 && (System.currentTimeMillis() - seen) < UI_FRESH_MS;
    }

    public static long bumpFocus() {
        return FOCUS_SEQ.incrementAndGet();
    }

    public static long focusSeq() {
        return FOCUS_SEQ.get();
    }

    private static void touchUi() {
        lastUiSeenMs = System.currentTimeMillis();
    }

    private Server(HttpServer http, int port, Projects projects, Runner runner, Debugger debugger, Tests tests,
                   Checker checker, GitHub github, Updates updates, Terminal terminal, Settings settings, Path webDir,
                   boolean lan) {
        this.http = http;
        this.port = port;
        this.projects = projects;
        this.runner = runner;
        this.debugger = debugger;
        this.tests = tests;
        this.checker = checker;
        this.github = github;
        this.updates = updates;
        this.terminal = terminal;
        this.recovery = new Recovery();
        this.share = new Share(projects, settings);
        this.account = new Account(settings, this.share);
        this.settings = settings;
        this.webDir = webDir;
        this.lan = lan;
    }

    public static Server start(int port, Projects projects, Runner runner, GitHub github, Settings settings) throws IOException {
        return start(port, projects, runner, github, settings, false);
    }

    public static Server start(int port, Projects projects, Runner runner, GitHub github, Settings settings, boolean lan)
            throws IOException {
        HttpServer http = null;
        IOException last = null;
        int chosen = port;
        String bind = lan ? "0.0.0.0" : "127.0.0.1";
        // After an update restart, wait for the previous process to free the same port
        // instead of hopping to 43124 and opening a second window.
        boolean preferExact = Instance.isReplaceMode();
        long deadline = System.currentTimeMillis() + (preferExact ? 15_000 : 0);
        while (http == null) {
            try {
                http = HttpServer.create(new InetSocketAddress(bind, port), 128);
                chosen = http.getAddress().getPort();
            } catch (IOException e) {
                last = e;
                if (System.currentTimeMillis() < deadline) {
                    try {
                        Thread.sleep(150);
                    } catch (InterruptedException ie) {
                        Thread.currentThread().interrupt();
                        break;
                    }
                    continue;
                }
                break;
            }
        }
        if (http == null && !preferExact) {
            for (int candidate = port + 1; candidate < port + 20; candidate++) {
                try {
                    http = HttpServer.create(new InetSocketAddress(bind, candidate), 128);
                    chosen = http.getAddress().getPort();
                    break;
                } catch (IOException e) {
                    last = e;
                }
            }
        }
        if (http == null) throw last == null ? new IOException("No free port") : last;
        Server server = new Server(http, chosen, projects, runner, new Debugger(), new Tests(), new Checker(), github,
                new Updates(settings), new Terminal(), settings, findWeb(), lan);
        http.createContext("/", server::handle);
        AtomicInteger workerSeq = new AtomicInteger(1);
        ThreadPoolExecutor pool = new ThreadPoolExecutor(
                16,
                96,
                30L,
                TimeUnit.SECONDS,
                new LinkedBlockingQueue<>(512),
                runnable -> {
                    Thread thread = new Thread(runnable, "lark-http-" + workerSeq.getAndIncrement());
                    thread.setDaemon(true);
                    return thread;
                },
                new ThreadPoolExecutor.CallerRunsPolicy()
        );
        pool.allowCoreThreadTimeOut(true);
        http.setExecutor(pool);
        http.start();
        Instance.writePort(chosen);
        return server;
    }

    public int port() {
        return port;
    }

    public void stop() {
        projectWatchers.close();
        share.close();
        account.close();
        try {
            terminal.shutdown();
        } catch (Exception ignored) {
            // Best-effort.
        }
        try {
            RustBridge.get().close();
        } catch (Exception ignored) {
            // Best-effort.
        }
        http.stop(0);
    }

    private void handle(HttpExchange exchange) {
        try {
            String host = exchange.getRequestHeaders().getFirst("Host");
            String method = exchange.getRequestMethod();
            String path = exchange.getRequestURI().getPath();
            if (!allowedClient(exchange, host) && !publicDownload(path, method)) {
                sendJson(exchange, 403, new Json.Obj().put("ok", false)
                        .put("error", lan
                                ? "Open the Phone URL with the pair code from the Lark Mobile window."
                                : "Lark only answers on localhost."));
                return;
            }
            if (downloadName(path) != null && ("GET".equals(method) || "HEAD".equals(method))) {
                sendDownload(exchange, method, downloadName(path));
            } else if ("/update.json".equals(path) && ("GET".equals(method) || "HEAD".equals(method))) {
                sendUpdateFeed(exchange, method);
            } else             if (path.startsWith("/api/")) {
                if (!method.equals("GET") && !method.equals("HEAD")) {
                    String mark = exchange.getRequestHeaders().getFirst("X-Lark");
                    if (!"1".equals(mark)) {
                        sendJson(exchange, 400, new Json.Obj().put("ok", false).put("error", "Missing the Lark header."));
                        return;
                    }
                    if (!mutationOriginOk(exchange)) {
                        sendJson(exchange, 403, new Json.Obj().put("ok", false)
                                .put("error", "Blocked cross-origin request to the local Lark server."));
                        return;
                    }
                }
                api(exchange, method, path);
            } else {
                staticFile(exchange, path);
            }
        } catch (RequestFail e) {
            drainRequestBody(exchange);
            try {
                if (exchange.getResponseCode() < 0) {
                    sendJson(exchange, e.status, new Json.Obj().put("ok", false).put("error", e.getMessage()));
                }
            } catch (IOException ignored) {
                // The browser went away.
            }
        } catch (IOException e) {
            String message = e.getMessage() == null ? "" : e.getMessage();
            if (message.contains("Broken pipe") || message.contains("Connection reset")) return;
            e.printStackTrace(System.err);
        } catch (Throwable t) {
            t.printStackTrace(System.err);
            drainRequestBody(exchange);
            try {
                if (exchange.getResponseCode() < 0) {
                    sendJson(exchange, 500, new Json.Obj().put("ok", false).put("error", "Something went wrong inside Lark."));
                }
            } catch (Throwable ignored) {
                // Already failing.
            }
        } finally {
            drainRequestBody(exchange);
            try {
                exchange.close();
            } catch (Throwable ignored) {
                // Best-effort socket cleanup.
            }
        }
    }

    private void api(HttpExchange exchange, String method, String path) throws IOException {
        if ("/api/share".equals(path)) {
            // Even paired Mobile LAN clients must never control a Share host or obtain invitations.
            if (!isLoopbackPeer(exchange)) throw new RequestFail(403, "Share controls are local-only.");
            if (!"POST".equals(method)) throw new RequestFail(405, "Use a local Share control request.");
            try {
                byte[] data = exchange.getRequestBody().readNBytes(16 * 1024 + 1);
                if (data.length > 16 * 1024) throw new RequestFail(413, "Share control request is too large.");
                Json.Obj request;
                try { request = ShareTransport.parse(data); }
                catch (IOException e) { throw new RequestFail(400, "Invalid Share request."); }
                sendJson(exchange, 200, share.control(request));
            } catch (RequestFail e) { throw e; }
            catch (javax.net.ssl.SSLException e) { throw new RequestFail(502, "Share host identity verification failed. Verify a fresh invitation with the host."); }
            catch (IOException e) { throw new RequestFail(503, "Share connection unavailable. Pending edits remain on this device; retry when the connection returns."); }
            catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new RequestFail(503, "Share connection interrupted. Retry when the connection returns."); }
            catch (Exception e) { throw new RequestFail(400, "Share could not complete the request. Check the invitation, selected interface, and firewall. No insecure fallback is available."); }
            return;
        }
        String[] parts = path.split("/");
        if ("GET".equals(method) && "/api/health".equals(path)) {
            sendJson(exchange, 200, new Json.Obj()
                    .put("ok", true)
                    .put("version", Settings.VERSION)
                    .put("edition", editionName())
                    .put("channel", channelName())
                    .put("mobile", Mobile.isMobile())
                    .put("lan", lan)
                    .put("focus", focusSeq())
                    .put("uiFresh", uiFresh())
                    .put("rustBridge", RustBridge.get().statusJson()));
            return;
        }
        if ("/api/workspace".equals(path)) {
            if ("GET".equals(method)) {
                sendJson(exchange, 200, RustBridge.get().workspaceGet(null));
                return;
            }
            if ("PUT".equals(method)) {
                Json.Obj body = body(exchange);
                sendJson(exchange, 200, RustBridge.get().workspaceSet(null, body));
                return;
            }
        }
        if ("/api/commands/validate".equals(path) && "POST".equals(method)) {
            Json.Obj body = body(exchange);
            sendJson(exchange, 200, RustBridge.get().validateKeybindings(body.arr("entries")));
            return;
        }
        if ("/api/rust/status".equals(path) && "GET".equals(method)) {
            sendJson(exchange, 200, new Json.Obj().put("ok", true).put("rustBridge", RustBridge.get().statusJson()));
            return;
        }
        if ("/api/native/status".equals(path) && "GET".equals(method)) {
            sendJson(exchange, 200, new Json.Obj().put("ok", true).put("rustBridge", RustBridge.get().statusJson()));
            return;
        }
        if ("/api/diagnostics/export".equals(path) && "GET".equals(method)) {
            if (!isLoopbackPeer(exchange)) throw new RequestFail(403, "Diagnostics export is local-only.");
            Json.Obj diag = new Json.Obj()
                    .put("ok", true)
                    .put("version", Settings.VERSION)
                    .put("edition", editionName())
                    .put("os", System.getProperty("os.name", ""))
                    .put("javaVersion", System.getProperty("java.version", ""))
                    .put("rustBridge", RustBridge.get().statusJson())
                    .put("settingsEngine", settings.loadedEngine == null ? "rust" : settings.loadedEngine)
                    .put("modifiedKeysCount", settings.modifiedKeysJson().size())
                    .put("lastWarnings", settings.lastWarnings != null ? settings.lastWarnings : new Json.Arr());
            try {
                Json.Obj accStatus = account.handle("account.status", new Json.Obj());
                diag.put("account", new Json.Obj()
                        .put("signedIn", accStatus.bool("signedIn"))
                        .put("syncEnabled", accStatus.bool("syncEnabled"))
                        .put("syncStatusCode", accStatus.str("syncStatusCode", ""))
                        .put("credentialBackend", accStatus.str("credentialBackend", "")));
            } catch (Exception ignored) {
                diag.put("account", new Json.Obj().put("status", "unavailable"));
            }
            sendJson(exchange, 200, diag);
            return;
        }
        // UI poll: marks the editor as present and returns the current focus token.
        if ("GET".equals(method) && "/api/focus".equals(path)) {
            touchUi();
            sendJson(exchange, 200, new Json.Obj()
                    .put("ok", true)
                    .put("focus", focusSeq())
                    .put("uiFresh", true));
            return;
        }
        // Second launch / tray Open: bump focus so the open tab brings itself forward.
        // OS raise is done by the caller (Instance) so it can reopen if nothing is visible.
        if ("POST".equals(method) && "/api/focus".equals(path)) {
            long seq = bumpFocus();
            sendJson(exchange, 200, new Json.Obj()
                    .put("ok", true)
                    .put("focus", seq)
                    .put("uiFresh", uiFresh()));
            return;
        }
        if ("GET".equals(method) && "/api/mobile/info".equals(path)) {
            boolean loopback = isLoopbackPeer(exchange) && localHost(exchange.getRequestHeaders().getFirst("Host"));
            boolean paired = pairOk(exchange);
            boolean sharePair = loopback || paired;
            Json.Arr urls = new Json.Arr();
            if (sharePair) {
                for (String ip : Mobile.lanAddresses()) {
                    urls.add("http://" + ip + ":" + port + "/?pair=" + Mobile.pairToken());
                }
            }
            sendJson(exchange, 200, new Json.Obj()
                    .put("ok", true)
                    .put("edition", "mobile")
                    .put("version", Settings.VERSION)
                    .put("lan", lan && Mobile.lanEnabled())
                    .put("pair", sharePair ? Mobile.pairToken() : "")
                    .put("local", sharePair
                            ? ("http://127.0.0.1:" + port + "/?pair=" + Mobile.pairToken())
                            : ("http://127.0.0.1:" + port + "/"))
                    .put("urls", urls));
            return;
        }
        if ("/api/settings/reset".equals(path) && "POST".equals(method)) {
            Json.Obj body = body(exchange);
            String scope = body.str("scope", "single");
            String targetKey = body.str("target", "");
            Json.Obj res = RustBridge.get().settingsReset(settings.filePath(), scope, targetKey);
            settings.loadedEngine = res.str("engine", "rust");
            if (res.obj("disk") != null) settings.applyJsonObj(res.obj("disk"), true);
            if (res.obj("values") != null) settings.applyJsonObj(res.obj("values"), false);
            settings.lastModifiedKeys = res.arr("modifiedKeys") != null ? res.arr("modifiedKeys") : new Json.Arr();
            Json.Obj payload = settingsJson();
            payload.put("resetCount", res.longVal("resetCount"));
            sendJson(exchange, 200, payload);
            return;
        }
        if ("/api/cache/clear".equals(path) && "POST".equals(method)) {
            Json.Obj body = body(exchange);
            String target = body.str("target", "all");
            int cleared = 0;
            if ("intel".equals(target) || "all".equals(target)) {
                JavaEngine.get().restart();
                cleared++;
            }
            if ("smartbuild".equals(target) || "all".equals(target)) {
                for (Json.Obj p : projects.list()) {
                    try {
                        Path dir = projects.projectDir(p.str("id", ""));
                        Path sbDir = dir.resolve(".lark-smartbuild");
                        if (Files.isDirectory(sbDir)) {
                            try (var walk = Files.walk(sbDir)) {
                                walk.sorted(java.util.Comparator.reverseOrder()).forEach(pathItem -> {
                                    try { Files.deleteIfExists(pathItem); } catch (IOException ignored) {}
                                });
                            }
                            cleared++;
                        }
                    } catch (RuntimeException | IOException ignored) {}
                }
            }
            sendJson(exchange, 200, new Json.Obj().put("ok", true).put("cleared", cleared));
            return;
        }
        if ("/api/settings".equals(path)) {
            if ("GET".equals(method)) {
                sendJson(exchange, 200, settingsJson());
                return;
            }
            if ("PUT".equals(method)) {
                Json.Obj body = body(exchange);
                if (body.has("restoreLastSession")) settings.restoreLastSession = body.bool("restoreLastSession");
                if (body.has("theme")) {
                    String theme = Settings.migrateThemeId(body.str("theme", Settings.DEFAULT_THEME));
                    if (!Settings.THEMES.contains(theme)) throw new RequestFail(400, "Unknown theme.");
                    settings.theme = theme;
                }
                if (body.has("syntaxTheme")) {
                    String syn = body.str("syntaxTheme", "match");
                    if (!"match".equals(syn) && !Settings.CURATED_THEMES.contains(syn)) {
                        syn = Settings.migrateThemeId(syn);
                    }
                    settings.syntaxTheme = syn;
                }
                if (body.has("accentColor")) {
                    settings.accentColor = Settings.normalizeAccent(body.str("accentColor", "match"));
                }
                if (body.has("themeSync")) {
                    settings.themeSync = "system".equals(body.str("themeSync", "manual")) ? "system" : "manual";
                }
                if (body.has("lightThemePref")) {
                    String lp = Settings.migrateThemeId(body.str("lightThemePref", "lark-light"));
                    settings.lightThemePref = Settings.CURATED_THEMES.contains(lp) ? lp : "lark-light";
                }
                if (body.has("darkThemePref")) {
                    String dp = Settings.migrateThemeId(body.str("darkThemePref", "lark-dark"));
                    settings.darkThemePref = Settings.CURATED_THEMES.contains(dp) ? dp : "lark-dark";
                }
                if (body.has("customThemeJson")) {
                    String customRaw = body.str("customThemeJson", "");
                    if (!customRaw.isBlank()) {
                        Json.Obj check = RustBridge.get().chromaticValidateTheme(customRaw);
                        if (!check.bool("ok")) {
                            throw new RequestFail(400, check.str("error", "Invalid custom theme JSON."));
                        }
                        Json.Obj normTheme = check.obj("theme");
                        settings.customThemeJson = normTheme != null ? normTheme.write() : customRaw;
                    } else {
                        settings.customThemeJson = "";
                    }
                }
                if (body.has("uiDensity")) {
                    String d = body.str("uiDensity", "comfortable");
                    if (Settings.UI_DENSITIES.contains(d)) settings.uiDensity = d;
                }
                if (body.has("uiFontSize")) {
                    settings.uiFontSize = Settings.clamp((int) body.longVal("uiFontSize"), 12, 20, settings.uiFontSize);
                }
                if (body.has("scaleFiles")) settings.scaleFiles = Settings.clamp((int) body.longVal("scaleFiles"), 80, 140, settings.scaleFiles);
                if (body.has("scaleOutline")) settings.scaleOutline = Settings.clamp((int) body.longVal("scaleOutline"), 80, 140, settings.scaleOutline);
                if (body.has("scaleConsole")) settings.scaleConsole = Settings.clamp((int) body.longVal("scaleConsole"), 80, 140, settings.scaleConsole);
                if (body.has("scaleAssist")) settings.scaleAssist = Settings.clamp((int) body.longVal("scaleAssist"), 80, 140, settings.scaleAssist);
                if (body.has("editorLineHeight")) {
                    String lh = body.str("editorLineHeight", "balanced");
                    if (Settings.LINE_HEIGHTS.contains(lh)) settings.editorLineHeight = lh;
                }
                if (body.has("commentItalics")) settings.commentItalics = body.bool("commentItalics");
                if (body.has("paramItalics")) settings.paramItalics = body.bool("paramItalics");
                if (body.has("rainbowBrackets")) settings.rainbowBrackets = body.bool("rainbowBrackets");
                if (body.has("indentGuides")) settings.indentGuides = body.bool("indentGuides");
                if (body.has("stickyScroll")) settings.stickyScroll = body.bool("stickyScroll");
                if (body.has("relativeLineNumbers")) settings.relativeLineNumbers = body.bool("relativeLineNumbers");
                if (body.has("breadcrumbs")) settings.breadcrumbs = body.bool("breadcrumbs");
                if (body.has("whitespaceMode")) {
                    String ws = body.str("whitespaceMode", "selection");
                    if (Settings.WHITESPACE_MODES.contains(ws)) settings.whitespaceMode = ws;
                }
                if (body.has("defaultBuildMode")) {
                    String bm = body.str("defaultBuildMode", "smartbuild");
                    if (Settings.BUILD_MODES.contains(bm)) settings.defaultBuildMode = bm;
                }
                if (body.has("defaultJvmArgs")) {
                    String args = body.str("defaultJvmArgs", "");
                    settings.defaultJvmArgs = args.length() > 512 ? args.substring(0, 512) : args;
                }
                if (body.has("simplifyCompilerOutput")) settings.simplifyCompilerOutput = body.bool("simplifyCompilerOutput");
                if (body.has("lastProject")) settings.lastProject = body.str("lastProject", "");
                if (body.has("fontSize")) {
                    int size = (int) body.longVal("fontSize");
                    settings.fontSize = Settings.clamp(size, 10, 40, settings.fontSize);
                }
                if (body.has("zoom")) {
                    int zoom = (int) body.longVal("zoom");
                    settings.zoom = Settings.clamp(zoom, 80, 160, settings.zoom);
                }
                if (body.has("fontFamily")) {
                    String family = body.str("fontFamily", "jetbrains");
                    if (!Settings.FONT_FAMILIES.contains(family)) throw new RequestFail(400, "Unknown font.");
                    settings.fontFamily = family;
                }
                if (body.has("ligatures")) settings.ligatures = body.bool("ligatures");
                if (body.has("indentSize")) {
                    int indent = (int) body.longVal("indentSize");
                    if (indent != 2 && indent != 4 && indent != 8) throw new RequestFail(400, "Indent must be 2, 4, or 8.");
                    settings.indentSize = indent;
                }
                if (body.has("indentWithTabs")) settings.indentWithTabs = body.bool("indentWithTabs");
                if (body.has("lineWrapping")) settings.lineWrapping = body.bool("lineWrapping");
                if (body.has("lineNumbers")) settings.lineNumbers = body.bool("lineNumbers");
                if (body.has("minimapEnabled")) settings.minimapEnabled = body.bool("minimapEnabled");
                if (body.has("minimapWidth")) { int w = (int) body.longVal("minimapWidth"); settings.minimapWidth = w == 64 || w == 128 ? w : 96; }
                if (body.has("minimapSide")) settings.minimapSide = "left".equals(body.str("minimapSide", "right")) ? "left" : "right";
                if (body.has("minimapSyntax")) settings.minimapSyntax = body.bool("minimapSyntax");
                if (body.has("minimapMarkers")) settings.minimapMarkers = body.bool("minimapMarkers");
                if (body.has("trayOutlines")) settings.trayOutlines = body.bool("trayOutlines");
                if (body.has("autoSave")) settings.autoSave = body.bool("autoSave");
                if (body.has("autoSaveDelayMs")) {
                    int delay = (int) body.longVal("autoSaveDelayMs");
                    if (delay != 300 && delay != 800 && delay != 1500) {
                        throw new RequestFail(400, "Autosave delay must be 300, 800, or 1500 ms.");
                    }
                    settings.autoSaveDelayMs = delay;
                }
                if (body.has("formatOnSave")) settings.formatOnSave = body.bool("formatOnSave");
                if (body.has("intelEnabled")) settings.intelEnabled = body.bool("intelEnabled");
                if (body.has("quickFixEnabled")) settings.quickFixEnabled = body.bool("quickFixEnabled");
                if (body.has("quickFixStrength")) {
                    String s = body.str("quickFixStrength", "balanced");
                    if (!"conservative".equals(s) && !"balanced".equals(s) && !"aggressive".equals(s)) {
                        throw new RequestFail(400, "Quick Fix strength must be conservative, balanced, or aggressive.");
                    }
                    settings.quickFixStrength = s;
                }
                if (body.has("intelExplainEnabled")) settings.intelExplainEnabled = body.bool("intelExplainEnabled");
                if (body.has("intelLightbulbs")) settings.intelLightbulbs = body.bool("intelLightbulbs");
                if (body.has("intelInlineDiagnostics")) settings.intelInlineDiagnostics = body.bool("intelInlineDiagnostics");
                if (body.has("intelPreviews")) settings.intelPreviews = body.bool("intelPreviews");
                if (body.has("intelDelayMs")) {
                    int intelDelay = (int) body.longVal("intelDelayMs");
                    settings.intelDelayMs = Settings.clamp(intelDelay, 150, 2000, settings.intelDelayMs);
                }
                if (body.has("intelBackgroundValidation")) settings.intelBackgroundValidation = body.bool("intelBackgroundValidation");
                if (body.has("intelQualitySuggestions")) settings.intelQualitySuggestions = body.bool("intelQualitySuggestions");
                if (body.has("intelUnusedImports")) settings.intelUnusedImports = body.bool("intelUnusedImports");
                if (body.has("terminalShell")) {
                    String sh = body.str("terminalShell", "auto");
                    if (!Settings.TERMINAL_SHELLS.contains(sh)) throw new RequestFail(400, "Unknown terminal shell.");
                    settings.terminalShell = sh;
                }
                if (body.has("terminalFontSize")) {
                    settings.terminalFontSize = Settings.clamp((int) body.longVal("terminalFontSize"), 10, 26, settings.terminalFontSize);
                }
                if (body.has("terminalScrollback")) {
                    settings.terminalScrollback = Settings.clamp((int) body.longVal("terminalScrollback"), 500, 20000, settings.terminalScrollback);
                }
                if (body.has("terminalPrivateDefault")) settings.terminalPrivateDefault = body.bool("terminalPrivateDefault");
                if (body.has("shareDisplayName")) {
                    String dn = body.str("shareDisplayName", "").trim();
                    settings.shareDisplayName = dn.length() > 64 ? dn.substring(0, 64) : dn;
                }
                if (body.has("shareBird")) settings.shareBird = ShareSession.bird(body.str("shareBird", "classic"));
                if (body.has("shareShowPositions")) settings.shareShowPositions = body.bool("shareShowPositions");
                if (body.has("shareRelayUrl")) {
                    String relay = body.str("shareRelayUrl", "").trim();
                    if (!relay.isBlank()) {
                        try {
                            URI uri = URI.create(relay);
                            if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null || uri.getUserInfo() != null
                                    || uri.getQuery() != null || uri.getFragment() != null || !(uri.getPath().isEmpty() || uri.getPath().equals("/")))
                                throw new IllegalArgumentException();
                            relay = "https://" + uri.getHost() + (uri.getPort() > 0 && uri.getPort() != 443 ? ":" + uri.getPort() : "");
                        } catch (RuntimeException e) { throw new RequestFail(400, "Share relay must be a valid HTTPS service address."); }
                    }
                    if (!relay.equals(settings.shareRelayUrl == null ? "" : settings.shareRelayUrl) && !isLoopbackPeer(exchange))
                        throw new RequestFail(403, "Change the Share relay from this computer, not over Wi-Fi.");
                    settings.shareRelayUrl = relay;
                }
                if (body.has("updateFeed")) {
                    String feed = body.str("updateFeed", "").trim();
                    if (!feed.isBlank() && !Updates.allowedFeedUrl(feed)) {
                        throw new RequestFail(400, "Update feed must be HTTPS on GitHub or the official Lark release host.");
                    }
                    // Only the machine running Lark can retarget the update feed.
                    if (!feed.equals(settings.updateFeed == null ? "" : settings.updateFeed)
                            && !isLoopbackPeer(exchange)) {
                        throw new RequestFail(403, "Change the update feed from this computer, not over Wi‑Fi.");
                    }
                    settings.updateFeed = feed;
                }
                settings.save();
                account.scheduleDebouncedSync();
                sendJson(exchange, 200, settingsJson());
                return;
            }
        }
        if ("/api/lark-account".equals(path)) {
            // 5.0.1: Lark Account = GitHub sign-in, settings sync via a secret gist, friends by GitHub username.
            if (!isLoopbackPeer(exchange)) throw new RequestFail(403, "Account controls are local-only.");
            if ("GET".equals(method)) {
                sendJson(exchange, 200, github.accountStatus());
                return;
            }
            if ("POST".equals(method)) {
                Json.Obj body = body(exchange);
                String op = body.str("op", "");
                Json.Obj res = switch (op) {
                    case "refresh" -> github.accountRefresh();
                    case "syncPush" -> github.syncPush();
                    case "syncPull" -> github.syncPull();
                    case "friendAdd" -> github.friendAdd(body.str("login", ""));
                    case "friendRemove" -> github.friendRemove(body.str("login", ""));
                    case "signOut" -> { github.signOut(); yield github.accountStatus(); }
                    default -> throw new RequestFail(400, "Unknown account action.");
                };
                sendJson(exchange, 200, res);
                return;
            }
        }
        if ("/api/account".equals(path) || "/api/friends".equals(path)) {
            if (!isLoopbackPeer(exchange)) throw new RequestFail(403, "Account controls are local-only.");
            if ("GET".equals(method)) {
                String op = "/api/friends".equals(path) ? "friends.list" : "account.status";
                sendJson(exchange, 200, account.handle(op, new Json.Obj()));
                return;
            }
            if ("POST".equals(method)) {
                Json.Obj body = body(exchange);
                String action = body.str("action", "");
                if (action.isBlank()) throw new RequestFail(400, "Missing account action.");
                sendJson(exchange, 200, account.handle(action, body));
                return;
            }
        }
        if ("/api/update/check".equals(path) && "GET".equals(method)) {
            sendJson(exchange, 200, updates.check());
            return;
        }
        if ("/api/update/install".equals(path) && "POST".equals(method)) {
            Json.Obj body = body(exchange);
            sendJson(exchange, 200, updates.install(body.str("download", ""), isLoopbackPeer(exchange)));
            return;
        }
        if ("/api/update/skip".equals(path) && "POST".equals(method)) {
            sendJson(exchange, 200, updates.skip(body(exchange).str("version", "")));
            return;
        }
        if ("/api/update/release".equals(path) && "POST".equals(method)) {
            // 5.0.3: a newly started Desktop shell asks a leftover backend to exit so it can
            // swap in a staged lark.jar. Loopback only, and a no-op when nothing is staged.
            if (!isLoopbackPeer(exchange)) throw new RequestFail(403, "Only this computer can do that.");
            sendJson(exchange, 200, updates.releaseForPendingUpdate());
            return;
        }
        if ("/api/update/restart".equals(path) && "POST".equals(method)) {
            sendJson(exchange, 200, updates.restart());
            return;
        }
        if ("/api/recovery".equals(path) && "GET".equals(method)) {
            sendJson(exchange, 200, recovery.snapshot());
            return;
        }
        if ("/api/recovery".equals(path) && ("PUT".equals(method) || "POST".equals(method))) {
            sendJson(exchange, 200, recovery.save(body(exchange)));
            return;
        }
        if ("/api/recovery".equals(path) && "DELETE".equals(method)) {
            sendJson(exchange, 200, recovery.clear());
            return;
        }
        if ("/api/recovery/apply".equals(path) && "POST".equals(method)) {
            Json.Obj body = body(exchange);
            String id = body.str("projectId", "").trim();
            if (id.isBlank()) id = recovery.snapshot().str("projectId", "");
            sendJson(exchange, 200, recovery.applyToProject(projects, id));
            return;
        }
        if ("/api/projects".equals(path) && "GET".equals(method)) {
            Json.Arr list = new Json.Arr();
            for (Json.Obj project : projects.list()) list.add(project);
            sendJson(exchange, 200, new Json.Obj().put("ok", true).put("projects", list));
            return;
        }
        if ("/api/templates".equals(path) && "GET".equals(method)) {
            sendJson(exchange, 200, new Json.Obj().put("ok", true).put("templates", Projects.templateCatalog()));
            return;
        }
        if ("/api/projects".equals(path) && "POST".equals(method)) {
            Json.Obj body = body(exchange);
            String template = body.str("template", "empty");
            if (!Projects.TEMPLATES.contains(template)) template = "empty";
            String id = projects.create(body.str("name", ""), template);
            sendJson(exchange, 200, new Json.Obj().put("ok", true).put("id", id));
            return;
        }
        if (("/api/project/create-selected".equals(path) || "/api/project/open-file".equals(path) || "/api/project/open-folder".equals(path)) && "POST".equals(method)) {
            if (lan || !isLoopbackPeer(exchange)) throw new RequestFail(403, "Choose files on the local computer.");
            Json.Obj body = body(exchange);
            boolean folder = !path.endsWith("open-file");
            Path selected;
            try { selected = NativePicker.choose(folder); }
            catch (RequestFail e) { throw e; }
            catch (Exception e) { throw new RequestFail(503, "Couldn't open the system file picker."); }
            if (selected == null) {
                sendJson(exchange, 200, new Json.Obj().put("ok", true).put("cancelled", true));
                return;
            }
            String id = path.endsWith("open-folder") ? projects.openFolder(selected)
                    : folder ? projects.createAt(selected, body.str("name", ""), body.str("template", "empty")) : projects.openSingleFile(selected);
            sendJson(exchange, 200, new Json.Obj().put("ok", true).put("id", id));
            return;
        }
        if ("/api/project/reveal".equals(path) && "POST".equals(method)) {
            if (lan) throw new RequestFail(403, "Open files from the desktop app.");
            Json.Obj body = body(exchange);
            Path root = projects.projectDir(body.str("project", "")).toRealPath();
            String relative = body.str("file", "");
            Path target = relative.isBlank() ? root : Projects.resolve(root, relative);
            if (!Files.exists(target)) throw new RequestFail(404, "That file is no longer in the project.");
            target = target.toRealPath();
            if (!target.startsWith(root)) throw new RequestFail(403, "That file is outside the project.");
            if (!java.awt.Desktop.isDesktopSupported()) throw new RequestFail(503, "File Explorer is not available on this device.");
            java.awt.Desktop desktop = java.awt.Desktop.getDesktop();
            if (!relative.isBlank() && desktop.isSupported(java.awt.Desktop.Action.BROWSE_FILE_DIR)) {
                desktop.browseFileDirectory(target.toFile());
            } else if (desktop.isSupported(java.awt.Desktop.Action.OPEN)) {
                desktop.open((Files.isDirectory(target) ? target : target.getParent()).toFile());
            } else throw new RequestFail(503, "File Explorer is not available on this device.");
            sendJson(exchange, 200, new Json.Obj().put("ok", true));
            return;
        }
        if ("/api/flow".equals(path) && "POST".equals(method)) {
            sendJson(exchange, 200, Flow.analyze(body(exchange).arr("files")));
            return;
        }
        if ("/api/check".equals(path) && "POST".equals(method)) {
            Json.Obj body = body(exchange);
            String projId = body.str("project", "");
            Path dir = projects.projectDir(projId);
            String mode = body.has("mode") ? body.str("mode", "smartbuild") : projects.projectBuildMode(projId);
            sendJson(exchange, 200, checker.check(dir, SmartBuild.parseOverlays(body), mode));
            return;
        }
        if ("/api/smartbuild/build".equals(path) && "POST".equals(method)) {
            Json.Obj body = body(exchange);
            String projId = body.str("project", "");
            Path dir = projects.projectDir(projId);
            String mode = body.has("mode") ? body.str("mode", "smartbuild") : projects.projectBuildMode(projId);
            String jdkPath = projects.projectJdkPath(projId);
            try {
                SmartBuild.BuildOutcome out = SmartBuild.build(
                        dir,
                        SmartBuild.parseOverlays(body),
                        mode,
                        body.str("intent", "compile"),
                        body.str("mainClass", ""),
                        jdkPath,
                        body.bool("clean"),
                        body.bool("debugInfo"),
                        body.bool("lint"),
                        body.bool("includeTests"),
                        45);
                Json.Obj payload = new Json.Obj()
                        .put("ok", out.ok)
                        .put("engine", out.engine)
                        .put("mode", out.mode)
                        .put("category", out.category)
                        .put("cacheHit", out.cacheHit)
                        .put("summary", out.summary)
                        .put("selectedMain", out.selectedMain)
                        .put("compilerOutput", out.compilerOutput)
                        .put("entryPoints", out.entryPoints)
                        .put("notices", out.notices)
                        .put("lastGood", SmartBuild.lastGoodStatus(dir));
                Json.Arr probs = new Json.Arr();
                for (Runner.Problem p : SmartBuild.toRunnerProblems(out.diagnostics)) probs.add(p.toJson());
                payload.put("problems", probs);
                sendJson(exchange, 200, payload);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new RequestFail(500, "Build interrupted.");
            }
            return;
        }
        if ("/api/smartbuild/verify".equals(path) && "POST".equals(method)) {
            Json.Obj body = body(exchange);
            String projId = body.str("project", "");
            Path dir = projects.projectDir(projId);
            String mode = body.has("mode") ? body.str("mode", "smartbuild") : projects.projectBuildMode(projId);
            String jdkPath = projects.projectJdkPath(projId);
            try {
                sendJson(exchange, 200, SmartBuild.verify(
                        dir, SmartBuild.parseOverlays(body), mode, body.str("mainClass", ""), jdkPath));
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new RequestFail(500, "Verify interrupted.");
            }
            return;
        }
        if ("/api/smartbuild/plan".equals(path) && "POST".equals(method)) {
            Json.Obj body = body(exchange);
            String projId = body.str("project", "");
            Path dir = projects.projectDir(projId);
            try {
                Json.Obj res = SmartBuild.plan(dir, SmartBuild.parseOverlays(body));
                res.put("buildMode", projects.projectBuildMode(projId));
                res.put("jdkPath", projects.projectJdkPath(projId));
                sendJson(exchange, 200, res);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new RequestFail(500, "Plan interrupted.");
            }
            return;
        }
        if ("/api/smartbuild/export".equals(path) && "POST".equals(method)) {
            Json.Obj body = body(exchange);
            String projId = body.str("project", "");
            Path dir = projects.projectDir(projId);
            String destRaw = body.str("destinationDir", "").trim();
            if (!destRaw.isBlank()) {
                Path destPath = Path.of(destRaw).toAbsolutePath().normalize();
                Path allowedRoot = settings.projectsDir().toAbsolutePath().normalize();
                if (!destPath.startsWith(allowedRoot) && !destPath.startsWith(dir.toAbsolutePath().normalize().getParent())) {
                    throw new RequestFail(400, "Export destination must stay inside your workspace or alongside the project folder.");
                }
            }
            try {
                sendJson(exchange, 200, SmartBuild.exportStandard(
                        dir,
                        destRaw,
                        SmartBuild.parseOverlays(body),
                        !body.has("verifyWithJavac") || body.bool("verifyWithJavac"),
                        body.bool("previewOnly")));
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new RequestFail(500, "Export interrupted.");
            }
            return;
        }
        if ("/api/smartbuild/last-good".equals(path) && "GET".equals(method)) {
            String projId = query(exchange, "project");
            if (projId == null || projId.isBlank()) throw new RequestFail(400, "Missing project.");
            sendJson(exchange, 200, new Json.Obj().put("ok", true).put("lastGood",
                    SmartBuild.lastGoodStatus(projects.projectDir(projId))));
            return;
        }
        if ("/api/intel/analyze".equals(path) && "POST".equals(method)) {
            sendJson(exchange, 200, handleIntelAnalyze(body(exchange)));
            return;
        }
        if ("/api/intel/actions".equals(path) && "POST".equals(method)) {
            sendJson(exchange, 200, handleIntelActions(body(exchange)));
            return;
        }
        if ("/api/intel/explain".equals(path) && "POST".equals(method)) {
            sendJson(exchange, 200, handleIntelExplain(body(exchange)));
            return;
        }
        if ("/api/intel/fix-all".equals(path) && "POST".equals(method)) {
            sendJson(exchange, 200, handleIntelFixAll(body(exchange)));
            return;
        }
        if ("/api/intel/fix-apply".equals(path) && "POST".equals(method)) {
            sendJson(exchange, 200, handleIntelFixApply(body(exchange)));
            return;
        }
        if ("/api/intel/organize-imports".equals(path) && "POST".equals(method)) {
            sendJson(exchange, 200, handleIntelOrganizeImports(body(exchange)));
            return;
        }
        if ("/api/intel/restart".equals(path) && "POST".equals(method)) {
            JavaEngine.get().restart();
            sendJson(exchange, 200, new Json.Obj().put("ok", true));
            return;
        }
        if ("/api/rust/search".equals(path) && "POST".equals(method)) {
            Json.Obj body = body(exchange);
            Path root = projects.projectDir(body.str("project", ""));
            String query = body.str("query", "");
            boolean cs = body.bool("caseSensitive");
            sendJson(exchange, 200, RustBridge.get().searchProject(root, query, cs));
            return;
        }
        if ("/api/chromatic/syntax".equals(path) && "POST".equals(method)) {
            Json.Obj body = body(exchange);
            String docId = body.str("docId", "untitled.java");
            long version = body.longVal("version");
            String text = body.str("text", "");
            Integer changedFrom = body.has("changedFromLine") ? (int) body.longVal("changedFromLine") : null;
            boolean reset = body.bool("reset");
            sendJson(exchange, 200, RustBridge.get().chromaticSyntaxUpdate(docId, version, text, changedFrom, reset));
            return;
        }
        if ("/api/chromatic/syntax/close".equals(path) && "POST".equals(method)) {
            Json.Obj body = body(exchange);
            RustBridge.get().chromaticSyntaxClose(body.str("docId", ""));
            sendJson(exchange, 200, new Json.Obj().put("ok", true));
            return;
        }
        if ("/api/chromatic/theme/validate".equals(path) && "POST".equals(method)) {
            Json.Obj body = body(exchange);
            Json.Obj res = RustBridge.get().chromaticValidateTheme(body.str("raw", ""));
            sendJson(exchange, res.bool("ok") ? 200 : 400, res);
            return;
        }
        if ("/api/chromatic/theme/migrate".equals(path) && "POST".equals(method)) {
            Json.Obj body = body(exchange);
            sendJson(exchange, 200, RustBridge.get().chromaticMigrateTheme(
                    body.str("theme", ""), body.str("accent", "#69BDB2")));
            return;
        }
        if ("/api/import".equals(path) && "POST".equals(method)) {
            String type = exchange.getRequestHeaders().getFirst("Content-Type");
            if (type != null && type.startsWith("application/zip")) {
                byte[] data = exchange.getRequestBody().readNBytes(32_000_001);
                if (data.length > 32_000_000) throw new RequestFail(400, "That zip is too large.");
                String name = query(exchange, "name");
                String id = projects.importZip(name, new ByteArrayInputStream(data));
                sendJson(exchange, 200, new Json.Obj().put("ok", true).put("id", id));
                return;
            }
            Json.Obj body = body(exchange);
            Json.Arr arr = body.arr("files");
            if (arr == null) throw new RequestFail(400, "Missing files.");
            java.util.ArrayList<Projects.TextFile> files = new java.util.ArrayList<>();
            for (int i = 0; i < arr.size(); i++) {
                if (!(arr.get(i) instanceof Json.Obj file)) continue;
                files.add(new Projects.TextFile(file.str("path", ""), file.str("content", "")));
            }
            String id = projects.importFiles(body.str("name", "Imported"), files);
            sendJson(exchange, 200, new Json.Obj().put("ok", true).put("id", id));
            return;
        }
        if ("/api/extensions".equals(path)) {
            if (!isLoopbackPeer(exchange)) throw new RequestFail(403, "Extensions are local-only.");
            if ("GET".equals(method)) sendJson(exchange, 200, LanguageExtensions.list());
            else if ("POST".equals(method)) {
                Json.Obj request=body(exchange);
                sendJson(exchange,200,LanguageExtensions.set(request.str("id",""),request.bool("installed")));
            } else throw new RequestFail(405,"Unsupported extension request.");
            return;
        }
        if ("/api/run".equals(path) && "POST".equals(method)) {
            Json.Obj body = body(exchange);
            String projId = body.str("project", "");
            share.guardRun(projId);
            String args = body.str("args", "");
            String stdin = body.str("stdin", "");
            if (args.length() > 2_000) throw new RequestFail(400, "Those arguments are too long.");
            if (stdin.length() > 100_000) throw new RequestFail(400, "That input is too long.");
            if(body.has("languageFile")){
                if(!isLoopbackPeer(exchange))throw new RequestFail(403,"Language runs are local-only.");
                Path project=projects.projectDir(projId);
                var launch=LanguageExtensions.prepare(project,body.str("languageFile",""));
                String id=runner.startLanguage(project,launch,args,stdin);
                sendJson(exchange,200,new Json.Obj().put("ok",true).put("id",id));return;
            }
            String mode = body.has("mode") ? body.str("mode", "smartbuild") : projects.projectBuildMode(projId);
            String id = runner.start(projects.projectDir(projId),
                    body.str("mainClass", ""), args, stdin,
                    SmartBuild.parseOverlays(body), mode,
                    body.bool("clean"), body.bool("compileOnly"), body.bool("useLastGood"));
            sendJson(exchange, 200, new Json.Obj().put("ok", true).put("id", id));
            return;
        }
        if ("/api/share/run".equals(path) && "POST".equals(method)) {
            // A Share guest runs a private copy of the shared source on THEIR OWN computer.
            // Nothing executes on the host, and the copy is replaced on every run.
            if (!isLoopbackPeer(exchange)) throw new RequestFail(403, "Share runs are local-only.");
            if (!share.joined()) throw new RequestFail(409, "Join a Share session first.");
            Json.Obj body = body(exchange);
            String args = body.str("args", "");
            String stdin = body.str("stdin", "");
            if (args.length() > 2_000) throw new RequestFail(400, "Those arguments are too long.");
            if (stdin.length() > 100_000) throw new RequestFail(400, "That input is too long.");
            Json.Arr files = body.arr("files");
            if (files == null || files.size() == 0 || files.size() > 500) throw new RequestFail(400, "Send between 1 and 500 shared files to run.");
            // Validate every file before touching the previous run, so a bad request can't kill it.
            Path base = Settings.home().resolve("share-run").toAbsolutePath().normalize();
            Path dir = base.resolve(java.util.UUID.randomUUID().toString().replace("-", ""));
            java.util.LinkedHashMap<Path, String> writes = new java.util.LinkedHashMap<>();
            long total = 0;
            for (Json.Value value : files.values()) {
                if (!(value instanceof Json.Obj file)) throw new RequestFail(400, "Invalid shared file.");
                String rel = file.str("path", ""), content = file.str("content", "");
                total += content.length();
                if (total > 4_000_000) throw new RequestFail(413, "The shared project is too large to run.");
                Path target = dir.resolve(rel).normalize();
                if (rel.isBlank() || rel.startsWith("/") || rel.contains("\\") || rel.contains(":") || !target.startsWith(dir) || target.equals(dir))
                    throw new RequestFail(400, "Invalid shared file path.");
                writes.put(target, content);
            }
            // Stop the previous guest run first: each run gets a fresh folder, so Runner would not
            // see it as the same project and the old program would keep running after its files vanish.
            String previous = shareRunJob;
            if (previous != null) { try { runner.stop(previous); } catch (RequestFail ignored) { } }
            Files.createDirectories(base);
            try (var old = Files.list(base)) { old.forEach(d -> { try { Projects.deleteTree(d); } catch (Exception ignored) { } }); }
            Files.createDirectories(dir);
            for (var w : writes.entrySet()) {
                Files.createDirectories(w.getKey().getParent());
                Files.writeString(w.getKey(), w.getValue(), StandardCharsets.UTF_8);
            }
            String id = runner.start(dir, body.str("mainClass", ""), args, stdin);
            shareRunJob = id;
            sendJson(exchange, 200, new Json.Obj().put("ok", true).put("id", id));
            return;
        }
        if ("/api/scratch/always-on-top".equals(path) && "POST".equals(method)) {
            if (!isLoopbackPeer(exchange)) throw new RequestFail(403, "Scratch window controls are local-only.");
            Json.Obj body = body(exchange);
            ScratchWindow.setAlwaysOnTop(body.str("id", ""), body.bool("enabled"));
            sendJson(exchange, 200, new Json.Obj().put("ok", true));
            return;
        }
        if ("/api/scratch/run".equals(path) && "POST".equals(method)) {
            Json.Obj body = body(exchange);
            String args = body.str("args", "");
            String stdin = body.str("stdin", "");
            if (args.length() > 2_000) throw new RequestFail(400, "Those arguments are too long.");
            if (stdin.length() > 100_000) throw new RequestFail(400, "That input is too long.");
            String id = runner.startScratch(body.str("source", ""), body.str("mainClass", "ScratchPad"), args, stdin);
            sendJson(exchange, 200, new Json.Obj().put("ok", true).put("id", id));
            return;
        }
        if (parts.length == 4 && "api".equals(parts[1]) && "run".equals(parts[2]) && "GET".equals(method)) {
            sendJson(exchange, 200, runner.snapshot(decode(parts[3])));
            return;
        }
        if (parts.length == 5 && "api".equals(parts[1]) && "run".equals(parts[2]) && "stop".equals(parts[4])
                && "POST".equals(method)) {
            runner.stop(decode(parts[3]));
            sendJson(exchange, 200, new Json.Obj().put("ok", true));
            return;
        }
        if (parts.length == 5 && "api".equals(parts[1]) && "run".equals(parts[2]) && "input".equals(parts[4])
                && "POST".equals(method)) {
            Json.Obj body = body(exchange);
            runner.writeInput(decode(parts[3]), body.str("text", ""));
            sendJson(exchange, 200, new Json.Obj().put("ok", true));
            return;
        }
        if ("/api/debug".equals(path) && "POST".equals(method)) {
            Json.Obj body = body(exchange);
            share.guardRun(body.str("project", ""));
            java.util.ArrayList<String> bps = new java.util.ArrayList<>();
            Json.Arr arr = body.arr("breakpoints");
            if (arr != null) {
                for (int i = 0; i < arr.size(); i++) {
                    Json.Value v = arr.get(i);
                    if (v instanceof Json.Str s) bps.add(s.value);
                    else if (v instanceof Json.Obj o) {
                        String file = o.str("file", "");
                        long line = o.longVal("line");
                        if (!file.isBlank() && line > 0) bps.add(file + ":" + line);
                    }
                }
            }
            String projId = body.str("project", "");
            String mode = body.has("mode") ? body.str("mode", "smartbuild") : projects.projectBuildMode(projId);
            sendJson(exchange, 200, debugger.start(
                    projects.projectDir(projId),
                    body.str("mainClass", ""),
                    body.str("args", ""),
                    bps,
                    SmartBuild.parseOverlays(body),
                    mode));
            return;
        }
        if (parts.length == 4 && "api".equals(parts[1]) && "debug".equals(parts[2]) && "GET".equals(method)) {
            sendJson(exchange, 200, debugger.snapshot(decode(parts[3])));
            return;
        }
        if (parts.length == 5 && "api".equals(parts[1]) && "debug".equals(parts[2]) && "command".equals(parts[4])
                && "POST".equals(method)) {
            Json.Obj body = body(exchange);
            sendJson(exchange, 200, debugger.command(decode(parts[3]), body.str("command", "")));
            return;
        }
        if (parts.length == 5 && "api".equals(parts[1]) && "debug".equals(parts[2]) && "stop".equals(parts[4])
                && "POST".equals(method)) {
            debugger.stop(decode(parts[3]));
            sendJson(exchange, 200, new Json.Obj().put("ok", true));
            return;
        }
        if ("/api/tests/discover".equals(path) && "GET".equals(method)) {
            String projectId = query(exchange, "project");
            if (projectId == null || projectId.isBlank()) throw new RequestFail(400, "Missing project.");
            sendJson(exchange, 200, tests.discover(projects.projectDir(projectId)));
            return;
        }
        if ("/api/tests".equals(path) && "POST".equals(method)) {
            Json.Obj body = body(exchange);
            share.guardRun(body.str("project", ""));
            sendJson(exchange, 200, tests.start(
                    projects.projectDir(body.str("project", "")),
                    body.str("className", ""),
                    body.str("method", "")));
            return;
        }
        if (parts.length == 4 && "api".equals(parts[1]) && "tests".equals(parts[2]) && "GET".equals(method)) {
            sendJson(exchange, 200, tests.snapshot(decode(parts[3])));
            return;
        }
        if ("/api/terminal".equals(path) && "POST".equals(method)) {
            Json.Obj body = body(exchange);
            share.guardRun(body.str("project", ""));
            String projectId = body.str("project", "");
            Path cwd = projectId.isBlank()
                    ? settings.projectsDir()
                    : projects.projectDir(projectId);
            sendJson(exchange, 200, terminal.start(cwd, settings.terminalShell));
            return;
        }
        if (parts.length == 4 && "api".equals(parts[1]) && "terminal".equals(parts[2]) && "GET".equals(method)) {
            sendJson(exchange, 200, terminal.snapshot(decode(parts[3])));
            return;
        }
        if (parts.length == 5 && "api".equals(parts[1]) && "terminal".equals(parts[2]) && "input".equals(parts[4])
                && "POST".equals(method)) {
            Json.Obj body = body(exchange);
            terminal.write(decode(parts[3]), body.str("text", ""), body.bool("sensitive"));
            sendJson(exchange, 200, new Json.Obj().put("ok", true));
            return;
        }
        if (parts.length == 5 && "api".equals(parts[1]) && "terminal".equals(parts[2]) && "stop".equals(parts[4])
                && "POST".equals(method)) {
            sendJson(exchange, 200, terminal.stop(decode(parts[3])));
            return;
        }
        if ("/api/github/logout".equals(path) && "POST".equals(method)) {
            optionalBody(exchange);
            sendJson(exchange, 200, github.signOut());
            return;
        }
        if ("/api/github/repos".equals(path) && "GET".equals(method)) {
            sendJson(exchange, 200, github.repos());
            return;
        }
        if ("/api/github/push/start".equals(path) && "POST".equals(method)) {
            Json.Obj request = body(exchange);
            PushJob job;
            synchronized (this) {
                if (pushJob != null && "running".equals(pushJob.status))
                    throw new RequestFail(409, "A GitHub push is already running.");
                job = new PushJob();
                pushJob = job;
            }
            Thread worker = new Thread(() -> {
                try {
                    job.result = github.push(projects, request.str("project", ""), request.str("owner", ""),
                            request.str("repo", ""), request.str("branch", "main"), request.str("message", ""),
                            request.bool("create"), request.str("description", ""),
                            !request.has("private") || request.bool("private"), stage -> {
                                if (job.cancelled) throw new RequestFail(409, "Push cancelled. A new repository or initial commit may already have been created; check GitHub before retrying.");
                                job.stage = stage;
                            });
                    job.status = "done";
                } catch (RuntimeException failure) {
                    job.error = failure instanceof RequestFail ? failure.getMessage() : "The GitHub push failed.";
                    job.status = "error";
                }
            }, "lark-github-push");
            worker.setDaemon(true);
            worker.start();
            sendJson(exchange, 200, new Json.Obj().put("ok", true).put("id", job.id));
            return;
        }
        if (("/api/github/push/status".equals(path) || "/api/github/push/cancel".equals(path)) && "POST".equals(method)) {
            Json.Obj request = body(exchange);
            PushJob job = pushJob;
            if (job == null || !job.id.equals(request.str("id", ""))) throw new RequestFail(404, "Push no longer available.");
            if (path.endsWith("/cancel") && "running".equals(job.status)) job.cancelled = true;
            Json.Obj response = new Json.Obj().put("ok", true).put("status", job.status).put("stage", job.stage).put("error", job.error);
            if (job.result != null) response.put("result", job.result);
            sendJson(exchange, 200, response);
            return;
        }
        if ("/api/github/push".equals(path) && "POST".equals(method)) {
            Json.Obj body = body(exchange);
            sendJson(exchange, 200, github.push(projects, body.str("project", ""), body.str("owner", ""),
                    body.str("repo", ""), body.str("branch", "main"), body.str("message", ""), body.bool("create"),
                    body.str("description", ""), !body.has("private") || body.bool("private")));
            return;
        }
        if ("/api/github/pull".equals(path) && "POST".equals(method)) {
            Json.Obj body = body(exchange);
            sendJson(exchange, 200, github.pull(projects, body.str("owner", ""), body.str("repo", ""),
                    body.str("branch", "main"), body.str("name", "")));
            return;
        }
        if (path.startsWith("/api/git/") && "POST".equals(method)) {
            String op = path.substring("/api/git/".length());
            if (!LarkGit.OPS.contains(op)) throw new RequestFail(404, "Unknown Git action.");
            Json.Obj body = body(exchange);
            String projectId = body.str("project", "");
            Path dir = projects.projectDir(projectId);
            if (LarkGit.WRITES.contains(op)) {
                // Host review model: while this project is shared, its files only change through
                // synchronized Share documents, so Git can't rewrite them underneath collaborators.
                share.guardWrite(projectId, null);
            }
            Json.Obj fields = new Json.Obj();
            switch (op) {
                case "pull" -> fields.put("token", github.tokenForGit());
                case "diff" -> fields.put("path", body.str("path", "")).put("staged", body.bool("staged")).put("full", body.bool("full"));
                case "stage", "unstage" -> fields.put("paths", body.arr("paths") == null ? new Json.Arr() : body.arr("paths"));
                case "commit" -> {
                    String login = settings.githubLogin == null ? "" : settings.githubLogin.replaceAll("[^A-Za-z0-9-]", "");
                    fields.put("message", body.str("message", ""));
                    if (!login.isBlank()) fields.put("authorName", login).put("authorEmail", login + "@users.noreply.github.com");
                }
                case "switch" -> fields.put("name", body.str("name", "")).put("create", body.bool("create")).put("remote", body.bool("remote"));
                default -> { }
            }
            Json.Obj result = LarkGit.call(op, dir, fields, "pull".equals(op) ? 180 : 60);
            // Helper outcomes (diverged, dirty, auth...) are answers, not transport errors.
            result.put("result", result.bool("ok")).put("ok", true);
            sendJson(exchange, 200, result);
            return;
        }
        if ("/api/github/login".equals(path) && "POST".equals(method)) {
            Json.Obj body = optionalBody(exchange);
            boolean reset = body.bool("reset") || "1".equals(query(exchange, "reset"));
            sendJson(exchange, 200, github.beginLogin("http://127.0.0.1:" + port, reset));
            return;
        }
        if ("/api/github/status".equals(path) && "GET".equals(method)) {
            sendJson(exchange, 200, github.status());
            return;
        }
        if ("/api/github/begin.js".equals(path) && "GET".equals(method)) {
            send(exchange, 200, "application/javascript; charset=utf-8",
                    ("(function(){var f=document.getElementById('gh-manifest-form');"
                    + "if(f){f.submit();return;}"
                    + "var a=document.getElementById('gh-continue-link');"
                    + "if(a&&a.href){window.location.replace(a.href);}})();")
                    .getBytes(StandardCharsets.UTF_8));
            return;
        }
        if ("/api/github/done.js".equals(path) && "GET".equals(method)) {
            send(exchange, 200, "application/javascript; charset=utf-8",
                    "window.setTimeout(function(){try{window.close();}catch(_){}},350);"
                    .getBytes(StandardCharsets.UTF_8));
            return;
        }
        if ("/api/github/begin".equals(path) && "GET".equals(method)) {
            sendHtml(exchange, github.beginPage(query(exchange, "state")));
            return;
        }
        if (path.startsWith("/api/github/created/") && "GET".equals(method)) {
            sendHtml(exchange, github.createdPage(decode(path.substring("/api/github/created/".length())), query(exchange, "code")));
            return;
        }
        if ("/api/github/oauth".equals(path) && "GET".equals(method)) {
            sendHtml(exchange, github.oauthPage(query(exchange, "code"), query(exchange, "state"),
                    query(exchange, "error"), query(exchange, "error_description")));
            return;
        }
        if (parts.length >= 4 && "api".equals(parts[1]) && "projects".equals(parts[2])) {
            String id = decode(parts[3]);
            String tail = parts.length >= 5 ? parts[4] : "";
            if ("watch".equals(tail) && parts.length == 5 && "POST".equals(method)) {
                sendJson(exchange, 200, projectWatchers.start(id, projects.watchTarget(id)));
                return;
            }
            if ("watch".equals(tail) && parts.length == 6 && "GET".equals(method)) {
                long cursor;
                try { cursor = Long.parseLong(query(exchange, "cursor")); }
                catch (Exception e) { throw new RequestFail(400, "Invalid watcher cursor."); }
                sendJson(exchange, 200, projectWatchers.poll(id, decode(parts[5]), cursor));
                return;
            }
            if ("watch".equals(tail) && parts.length == 6 && "DELETE".equals(method)) {
                projectWatchers.stop(id, decode(parts[5]));
                sendJson(exchange, 200, new Json.Obj().put("ok", true));
                return;
            }
            if (parts.length == 5 && "location".equals(tail) && "GET".equals(method)) {
                sendJson(exchange, 200, new Json.Obj().put("ok", true).put("project", projects.location(id)));
                return;
            }
            if (parts.length == 4 && "GET".equals(method)) {
                sendJson(exchange, 200, new Json.Obj().put("ok", true).put("project", projects.read(id)));
                return;
            }
            if (parts.length == 4 && "PUT".equals(method)) {
                Json.Obj body = body(exchange);
                projects.updateMeta(id, body.str("name"), body.str("mainClass"), body.arr("runConfigs"),
                        body.str("buildMode"), body.str("jdkPath"),
                        body.has("name"), body.has("mainClass"), body.has("runConfigs"),
                        body.has("buildMode"), body.has("jdkPath"));
                sendJson(exchange, 200, new Json.Obj().put("ok", true));
                return;
            }
            if (parts.length == 4 && "DELETE".equals(method)) {
                share.guardWrite(id, null);
                projects.delete(id);
                sendJson(exchange, 200, new Json.Obj().put("ok", true));
                return;
            }
            if ("file".equals(tail) && parts.length == 5 && "PUT".equals(method)) {
                Json.Obj body = body(exchange);
                share.guardWrite(id, body.str("path", ""));
                projects.writeFile(id, body.str("path", ""), body.str("content", ""));
                sendJson(exchange, 200, new Json.Obj().put("ok", true));
                return;
            }
            if ("file".equals(tail) && parts.length == 5 && "DELETE".equals(method)) {
                String rel = query(exchange, "path");
                if (rel == null) throw new RequestFail(400, "Missing a path.");
                share.guardWrite(id, null);
                projects.deletePath(id, rel);
                sendJson(exchange, 200, new Json.Obj().put("ok", true));
                return;
            }
            if ("mkdir".equals(tail) && "POST".equals(method)) {
                projects.mkdir(id, body(exchange).str("path", ""));
                sendJson(exchange, 200, new Json.Obj().put("ok", true));
                return;
            }
            if ("move".equals(tail) && "POST".equals(method)) {
                Json.Obj body = body(exchange);
                share.guardWrite(id, null);
                projects.move(id, body.str("from", ""), body.str("to", ""));
                sendJson(exchange, 200, new Json.Obj().put("ok", true));
                return;
            }
            if ("export".equals(tail) && "GET".equals(method)) {
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                projects.exportZip(id, buf);
                exchange.getResponseHeaders().set("Content-Disposition", "attachment; filename=\"" + id + ".zip\"");
                send(exchange, 200, "application/zip", buf.toByteArray());
                return;
            }
        }
        sendJson(exchange, 404, new Json.Obj().put("ok", false).put("error", "No such API."));
    }

    private volatile Json.Obj cachedSettingsRegistry;

    private Json.Obj settingsJson() {
        if (cachedSettingsRegistry == null) {
            cachedSettingsRegistry = RustBridge.get().settingsRegistry();
        }
        Json.Obj pub = settings.toPublicObj();
        Json.Obj out = new Json.Obj();
        for (String key : pub.keys()) out.put(key, pub.get(key));
        out.put("ok", true)
                .put("values", pub)
                .put("registry", cachedSettingsRegistry)
                .put("modifiedKeys", settings.lastModifiedKeys != null ? settings.lastModifiedKeys : settings.modifiedKeysJson())
                .put("warnings", settings.lastWarnings != null ? settings.lastWarnings : new Json.Arr())
                .put("settingsEngine", settings.loadedEngine == null ? "rust" : settings.loadedEngine)
                .put("javaVersion", System.getProperty("java.version", ""))
                .put("javaHome", System.getProperty("java.home", ""))
                .put("projectsDir", settings.projectsDir().toString())
                .put("version", Settings.VERSION)
                .put("edition", editionName())
                .put("channel", channelName())
                .put("mobile", Mobile.isMobile())
                .put("lan", lan);
        return out;
    }

    private static String editionName() {
        if (Mobile.isMobile()) return "mobile";
        if (Desktop.isDesktop()) return "desktop";
        if (Executable.isExecutable()) return "executable";
        return "portable";
    }

    private static String channelName() {
        if (Mobile.isMobile()) return Mobile.CHANNEL;
        if (Desktop.isDesktop()) return Desktop.CHANNEL;
        if (Executable.isExecutable()) return Executable.CHANNEL;
        return "portable";
    }

    /** The most recent Share-guest run, stopped before the next one replaces its folder. */

    private volatile String shareRunJob;


    private boolean allowedClient(HttpExchange exchange, String host) {
        // Authorize by TCP peer, never by the spoofable Host header.
        // Loopback peers must also send a loopback Host for our port, which blocks
        // DNS rebinding (a web page whose domain resolves to 127.0.0.1).
        if (isLoopbackPeer(exchange)) return localHost(host) && hostPortOk(host);
        if (!lan || !Mobile.isMobile()) return false;
        if (!pairAttemptAllowed(exchange)) return false;
        boolean ok = pairOk(exchange);
        if (!ok) notePairFail(exchange);
        return ok;
    }

    private static boolean isLoopbackPeer(HttpExchange exchange) {
        try {
            InetSocketAddress remote = exchange.getRemoteAddress();
            if (remote == null) return false;
            InetAddress addr = remote.getAddress();
            return addr != null && addr.isLoopbackAddress();
        } catch (Exception e) {
            return false;
        }
    }

    /**
     * Browser pages on other origins must not drive mutating API calls.
     * Empty Origin (same-origin / non-browser) is allowed; loopback Origins are allowed;
     * paired Mobile LAN clients may use their phone Origin when the pair token is valid.
     */
    private boolean mutationOriginOk(HttpExchange exchange) {
        String origin = exchange.getRequestHeaders().getFirst("Origin");
        if (origin == null || origin.isBlank()) return true;
        try {
            java.net.URI uri = java.net.URI.create(origin.trim());
            String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
            if (host.equals("127.0.0.1") || host.equals("localhost") || host.equals("[::1]") || host.equals("::1")) {
                return true;
            }
            // Mobile LAN: only when already paired for this request.
            return lan && Mobile.isMobile() && pairOk(exchange);
        } catch (Exception e) {
            return false;
        }
    }

    private boolean pairAttemptAllowed(HttpExchange exchange) {
        String key = peerKey(exchange);
        long[] slot = pairFails.get(key);
        if (slot == null) return true;
        long windowStart = slot[0];
        long count = slot[1];
        long now = System.currentTimeMillis();
        if (now - windowStart > 60_000L) return true;
        return count < 20;
    }

    private void notePairFail(HttpExchange exchange) {
        String key = peerKey(exchange);
        long now = System.currentTimeMillis();
        pairFails.compute(key, (k, prev) -> {
            if (prev == null || now - prev[0] > 60_000L) return new long[]{now, 1};
            return new long[]{prev[0], prev[1] + 1};
        });
    }

    private static String peerKey(HttpExchange exchange) {
        try {
            InetSocketAddress remote = exchange.getRemoteAddress();
            if (remote != null && remote.getAddress() != null) return remote.getAddress().getHostAddress();
        } catch (Exception ignored) {}
        return "unknown";
    }

    private static boolean pairOk(HttpExchange exchange) {
        String token = Mobile.pairToken();
        if (token == null || token.isBlank()) return false;
        String pair = exchange.getRequestHeaders().getFirst("X-Lark-Pair");
        if (pair == null || pair.isBlank()) pair = query(exchange, "pair");
        if (pair == null) return false;
        return constantTimeEquals(token, pair.trim());
    }

    private static boolean constantTimeEquals(String a, String b) {
        if (a == null || b == null) return false;
        byte[] x = a.getBytes(StandardCharsets.UTF_8);
        byte[] y = b.getBytes(StandardCharsets.UTF_8);
        if (x.length != y.length) return false;
        int diff = 0;
        for (int i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
        return diff == 0;
    }

    private static String downloadName(String path) {
        if ("/lark.zip".equals(path)) return "lark.zip";
        if ("/lark-windows.zip".equals(path)) return "lark-windows.zip";
        if ("/lark-mac.zip".equals(path)) return "lark-mac.zip";
        if ("/lark-linux.zip".equals(path)) return "lark-linux.zip";
        return null;
    }

    private void sendUpdateFeed(HttpExchange exchange, String method) throws IOException {
        Path file = findRelease("update.json");
        byte[] data;
        if (file != null) {
            data = Files.readAllBytes(file);
        } else {
            String json = new Json.Obj()
                    .put("version", Settings.VERSION)
                    .put("notes", "Current Lark build on this machine.")
                    .put("downloads", new Json.Obj()
                            .put("windows", "/lark-windows.zip")
                            .put("mac", "/lark-mac.zip")
                            .put("linux", "/lark-linux.zip")
                            .put("any", "/lark.zip"))
                    .write();
            data = json.getBytes(StandardCharsets.UTF_8);
        }
        if ("HEAD".equals(method)) {
            exchange.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
            exchange.getResponseHeaders().set("Cache-Control", "no-store");
            exchange.sendResponseHeaders(200, -1);
            exchange.close();
            return;
        }
        send(exchange, 200, "application/json; charset=utf-8", data);
    }

    /** A portable copy: the jar plus launchers for Windows, Mac, and Linux. */
    private void sendDownload(HttpExchange exchange, String method, String name) throws IOException {
        Path zip = findRelease(name);
        if (zip == null) {
            send(exchange, 404, "text/plain; charset=utf-8",
                    (name + " is not packed on this computer yet.").getBytes(StandardCharsets.UTF_8));
            return;
        }
        byte[] data = Files.readAllBytes(zip);
        exchange.getResponseHeaders().set("Content-Disposition", "attachment; filename=\"" + name + "\"");
        if ("HEAD".equals(method)) {
            exchange.getResponseHeaders().set("Content-Type", "application/zip");
            exchange.getResponseHeaders().set("Cache-Control", "no-store");
            exchange.sendResponseHeaders(200, -1);
            exchange.close();
            return;
        }
        send(exchange, 200, "application/zip", data);
    }

    private void staticFile(HttpExchange exchange, String path) throws IOException {
        if (path.equals("/")) path = "/index.html";
        if (path.contains("..")) {
            send(exchange, 404, "text/plain; charset=utf-8", "Not found".getBytes(StandardCharsets.UTF_8));
            return;
        }
        String rel = path.startsWith("/") ? path.substring(1) : path;
        byte[] data = readWeb(rel);
        if (data == null) {
            send(exchange, 404, "text/plain; charset=utf-8", "Not found".getBytes(StandardCharsets.UTF_8));
            return;
        }
        // Stamp asset URLs so browsers cannot keep a stale app.js after an update.
        if (rel.endsWith(".html")) {
            String html = new String(data, StandardCharsets.UTF_8)
                    .replace("__LARK_V__", Settings.VERSION);
            data = html.getBytes(StandardCharsets.UTF_8);
        }
        send(exchange, 200, mime(rel), data);
    }

    private byte[] readWeb(String rel) throws IOException {
        String root = uiRootName();
        if (webDir != null) {
            Path file = webDir.resolve(rel).normalize();
            if (file.startsWith(webDir) && Files.isRegularFile(file)) return Files.readAllBytes(file);
            // Mobile can reuse desktop vendor/fonts when developing from source.
            if (Mobile.isMobile()) {
                Path shared = Path.of("web").toAbsolutePath().normalize().resolve(rel).normalize();
                Path webRoot = Path.of("web").toAbsolutePath().normalize();
                if (shared.startsWith(webRoot) && Files.isRegularFile(shared)) return Files.readAllBytes(shared);
            }
        }
        try (InputStream in = Lark.class.getResourceAsStream("/" + root + "/" + rel)) {
            if (in != null) return in.readAllBytes();
        }
        if (Mobile.isMobile()) {
            try (InputStream in = Lark.class.getResourceAsStream("/web/" + rel)) {
                if (in != null) return in.readAllBytes();
            }
        }
        return null;
    }

    private static String uiRootName() {
        return Mobile.isMobile() ? "web-mobile" : "web";
    }

    private static Path findWeb() {
        // Packaged launches (java -jar … / Start Lark) must use the UI packed in
        // the jar. A leftover web/ folder next to an unzip — or beside the run
        // copy — used to serve stale app.js and resurrect bugs like "on is not defined".
        try {
            var location = Lark.class.getProtectionDomain().getCodeSource().getLocation();
            if (location != null) {
                Path path = Path.of(location.toURI());
                if (Files.isRegularFile(path) && path.getFileName().toString().endsWith(".jar")) {
                    return null;
                }
            }
        } catch (Exception ignored) {
            // Fall through to the source-tree web/ folder for java -cp builds.
        }
        String install = System.getProperty("lark.install");
        if (install != null && !install.isBlank()) return null;
        if ("jar".equalsIgnoreCase(System.getProperty("lark.ui", ""))) return null;

        String folder = uiRootName();
        Path cwd = Path.of(folder).toAbsolutePath().normalize();
        if (Files.isRegularFile(cwd.resolve("index.html"))) return cwd;
        if (Mobile.isMobile()) {
            Path desktopWeb = Path.of("web").toAbsolutePath().normalize();
            if (Files.isRegularFile(desktopWeb.resolve("index.html"))) return desktopWeb;
        }
        return null;
    }

    private static Path findRelease(String name) {
        Path cwd = Path.of("release", name).toAbsolutePath().normalize();
        if (Files.isRegularFile(cwd)) return cwd;
        try {
            var location = Lark.class.getProtectionDomain().getCodeSource().getLocation();
            if (location != null) {
                Path parent = Path.of(location.toURI()).getParent();
                Path beside = parent.resolve("release").resolve(name);
                if (Files.isRegularFile(beside)) return beside.normalize();
                Path sibling = parent.resolve(name);
                if (Files.isRegularFile(sibling)) return sibling.normalize();
            }
        } catch (Exception ignored) {
            // Missing release files are fine for a portable copy.
        }
        return null;
    }

    private static String mime(String rel) {
        if (rel.endsWith(".html")) return "text/html; charset=utf-8";
        if (rel.endsWith(".css")) return "text/css; charset=utf-8";
        if (rel.endsWith(".js")) return "text/javascript; charset=utf-8";
        if (rel.endsWith(".wasm")) return "application/wasm";
        if (rel.endsWith(".lua")) return "text/plain; charset=utf-8";
        if (rel.endsWith(".svg")) return "image/svg+xml";
        if (rel.endsWith(".png")) return "image/png";
        if (rel.endsWith(".woff2")) return "font/woff2";
        if (rel.endsWith(".woff")) return "font/woff";
        if (rel.endsWith(".map")) return "application/json";
        if (rel.endsWith(".txt")) return "text/plain; charset=utf-8";
        return "application/octet-stream";
    }

    private static Json.Obj body(HttpExchange exchange) throws IOException {
        String path = exchange.getRequestURI().getPath();
        boolean filePayload = path.equals("/api/import") ||
                (path.startsWith("/api/projects/") && path.endsWith("/file") && "PUT".equals(exchange.getRequestMethod()));
        int limit = filePayload ? 125_000_000 : 5_000_000;
        byte[] data = exchange.getRequestBody().readNBytes(limit + 1);
        if (data.length == 0) throw new RequestFail(400, "That request was empty.");
        if (data.length > limit) {
            drainRequestBody(exchange);
            throw new RequestFail(413, "That request is too large.");
        }
        try {
            return Json.parseObj(new String(data, StandardCharsets.UTF_8));
        } catch (RuntimeException e) {
            throw new RequestFail(400, "Invalid request data.");
        }
    }

    private static Json.Obj optionalBody(HttpExchange exchange) throws IOException {
        byte[] data = exchange.getRequestBody().readNBytes(65_536);
        if (data.length == 0) return new Json.Obj();
        String raw = new String(data, StandardCharsets.UTF_8).trim();
        if (raw.isEmpty()) return new Json.Obj();
        try {
            return Json.parseObj(raw);
        } catch (RuntimeException e) {
            throw new RequestFail(400, "Invalid request data.");
        }
    }

    private static void drainRequestBody(HttpExchange exchange) {
        if (exchange == null) return;
        try {
            InputStream in = exchange.getRequestBody();
            if (in == null) return;
            byte[] buf = new byte[4096];
            long total = 0;
            while (total < 1_048_576L) {
                int n = in.read(buf);
                if (n <= 0) break;
                total += n;
            }
        } catch (IOException ignored) {
            // Best-effort drain before closing socket cleanly.
        }
    }

    private static String query(HttpExchange exchange, String key) {
        String raw = exchange.getRequestURI().getRawQuery();
        if (raw == null) return null;
        for (String part : raw.split("&")) {
            int eq = part.indexOf('=');
            String name = URLDecoder.decode(eq < 0 ? part : part.substring(0, eq), StandardCharsets.UTF_8);
            if (!name.equals(key)) continue;
            return URLDecoder.decode(eq < 0 ? "" : part.substring(eq + 1), StandardCharsets.UTF_8);
        }
        return null;
    }

    private static String decode(String value) {
        return URLDecoder.decode(value, StandardCharsets.UTF_8);
    }

    /** The zip and its save page can be opened from a normal browser. Everything else stays on this machine. */
    private static boolean publicDownload(String path, String method) {
        if (!"GET".equals(method) && !"HEAD".equals(method)) return false;
        return downloadName(path) != null || "/update.json".equals(path)
                || "/download.html".equals(path) || "/favicon.svg".equals(path) || "/favicon.png".equals(path);
    }

    private boolean hostPortOk(String host) {
        String value = host.trim();
        int bracket = value.lastIndexOf(']');
        int colon = value.lastIndexOf(':');
        if (colon < 0 || colon < bracket) return true; // no port given (browsers omit :80)
        try {
            return Integer.parseInt(value.substring(colon + 1)) == port;
        } catch (NumberFormatException e) {
            return false;
        }
    }

    static boolean localHost(String host) {
        if (host == null || host.isBlank()) return false;
        String value = host.toLowerCase(Locale.ROOT);
        String name = value;
        if (value.startsWith("[")) {
            int end = value.indexOf(']');
            name = end > 0 ? value.substring(0, end + 1) : value;
        } else {
            int colon = value.lastIndexOf(':');
            if (colon > 0) name = value.substring(0, colon);
        }
        return name.equals("127.0.0.1") || name.equals("localhost") || name.equals("[::1]") || name.equals("::1");
    }

    private Json.Obj handleIntelAnalyze(Json.Obj body) throws IOException {
        Path project = projects.projectDir(body.str("project", ""));
        long version = body.longVal("version");
        java.util.Map<String, String> overlays = parseOverlays(body.obj("overlays"));
        JavaEngine engine = JavaEngine.get();
        long epoch = engine.nextEpoch(project);
        JavaEngine.AnalysisOptions opts = new JavaEngine.AnalysisOptions(
                settings.intelQualitySuggestions, settings.intelUnusedImports);
        JavaEngine.AnalysisSnapshot snap = engine.analyze(project, overlays, version, opts);
        boolean stale = engine.isStale(project, epoch);

        Json.Arr problems = new Json.Arr();
        boolean clean = true;
        for (DiagnosticModel.DiagnosticItem d : snap.diagnostics) {
            if ("error".equals(d.severity())) clean = false;
            int actionCount = 0;
            if (settings.quickFixEnabled) {
                java.util.List<DiagnosticModel.CodeAction> actions = CodeActionEngine.actionsFor(
                        snap, d, settings.intelBackgroundValidation);
                actionCount = CodeActionEngine.filterByStrength(actions, settings.quickFixStrength).size();
            }
            problems.add(d.toJson(actionCount));
        }
        Json.Arr semanticLegend = new Json.Arr();
        for (String name : SemanticTokenProvider.TOKEN_TYPES) semanticLegend.add(name);
        Json.Obj semanticMap = new Json.Obj();
        for (var entry : snap.semanticTokens.entrySet()) {
            Json.Arr fileToks = new Json.Arr();
            for (int[] tok : entry.getValue()) {
                Json.Arr tup = new Json.Arr();
                tup.add(new Json.Num(Integer.toString(tok[0])));
                tup.add(new Json.Num(Integer.toString(tok[1])));
                tup.add(new Json.Num(Integer.toString(tok[2])));
                tup.add(new Json.Num(Integer.toString(tok[3])));
                tup.add(new Json.Num(Integer.toString(tok[4])));
                fileToks.add(tup);
            }
            semanticMap.put(entry.getKey(), fileToks);
        }

        return new Json.Obj()
                .put("ok", true)
                .put("version", version)
                .put("stale", stale)
                .put("elapsedMs", snap.elapsedMs)
                .put("clean", clean)
                .put("problems", problems)
                .put("semanticLegend", semanticLegend)
                .put("semanticTokens", semanticMap);
    }

    private Json.Obj handleIntelActions(Json.Obj body) throws IOException {
        Path project = projects.projectDir(body.str("project", ""));
        long version = body.longVal("version");
        String diagId = body.str("diagnosticId", "");
        String file = body.str("file", "");
        int line = (int) body.longVal("line");
        boolean validate = !body.has("validate") || body.bool("validate");
        java.util.Map<String, String> overlays = parseOverlays(body.obj("overlays"));

        JavaEngine engine = JavaEngine.get();
        JavaEngine.AnalysisOptions opts = new JavaEngine.AnalysisOptions(
                settings.intelQualitySuggestions, settings.intelUnusedImports);
        JavaEngine.AnalysisSnapshot latest = engine.getLatestSnapshot(project);
        JavaEngine.AnalysisSnapshot snap = (latest != null && latest.version == version && overlays.equals(latest.sources))
                ? latest
                : engine.analyze(project, overlays, version, opts);

        String diagCode = body.str("code", "");
        String diagMessage = body.str("message", "");
        String diagPlain = body.str("plain", "");
        String diagFingerprint = body.str("fingerprint", "");
        String normFile = normalizeIntelPath(file);

        java.util.List<DiagnosticModel.DiagnosticItem> matched = matchIntelDiagnostics(
                snap, diagId, normFile, line, diagCode, diagMessage, diagPlain, diagFingerprint);
        boolean resolved = matched.isEmpty() && (!diagId.isEmpty() || !diagCode.isEmpty() || !diagMessage.isEmpty() || !normFile.isEmpty());

        Json.Arr diagsArr = new Json.Arr();
        Json.Arr actionsArr = new Json.Arr();
        for (DiagnosticModel.DiagnosticItem d : matched) {
            java.util.List<DiagnosticModel.CodeAction> actions = settings.quickFixEnabled
                    ? CodeActionEngine.filterByStrength(
                            CodeActionEngine.actionsFor(snap, d, validate && settings.intelBackgroundValidation),
                            settings.quickFixStrength)
                    : java.util.List.of();
            diagsArr.add(d.toJson(actions.size()));
            for (DiagnosticModel.CodeAction a : actions) {
                actionsArr.add(a.toJson());
            }
        }
        return new Json.Obj()
                .put("ok", true)
                .put("version", version)
                .put("diagnostics", diagsArr)
                .put("actions", actionsArr)
                .put("resolved", resolved);
    }

    private static String normalizeIntelPath(String path) {
        if (path == null) return "";
        String norm = path.replace('\\', '/').trim();
        while (norm.startsWith("./")) norm = norm.substring(2);
        while (norm.startsWith("/")) norm = norm.substring(1);
        return norm;
    }

    private static boolean intelCodesMatch(String reqCode, String diagCode) {
        if (reqCode == null || reqCode.isEmpty() || diagCode == null || diagCode.isEmpty()) return false;
        if (reqCode.equals(diagCode)) return true;
        if ("unused-import".equals(reqCode) && ("lark.unused.import".equals(diagCode) || "lark.duplicate.import".equals(diagCode))) {
            return true;
        }
        return false;
    }

    private static boolean intelDiagnosticMatchesText(DiagnosticModel.DiagnosticItem d, String code, String msg, String plain) {
        if (intelCodesMatch(code, d.code())) return true;
        if (msg != null && !msg.isEmpty() && (msg.equals(d.message()) || (d.message() != null && d.message().contains(msg)))) {
            return true;
        }
        return plain != null && !plain.isEmpty() && plain.equals(d.plain());
    }

    private static java.util.List<DiagnosticModel.DiagnosticItem> matchIntelDiagnostics(
            JavaEngine.AnalysisSnapshot snap,
            String diagId,
            String normFile,
            int line,
            String code,
            String message,
            String plain,
            String fingerprint
    ) {
        java.util.List<DiagnosticModel.DiagnosticItem> matched = new java.util.ArrayList<>();
        if (!diagId.isEmpty()) {
            for (DiagnosticModel.DiagnosticItem d : snap.diagnostics) {
                if (diagId.equals(d.id())) {
                    matched.add(d);
                    return matched;
                }
            }
        }
        if (normFile.isEmpty()) return matched;

        // 1. Exact file + line match, narrowed by code/message when multiple diagnostics share a line.
        java.util.List<DiagnosticModel.DiagnosticItem> onLine = new java.util.ArrayList<>();
        for (DiagnosticModel.DiagnosticItem d : snap.diagnostics) {
            if (normFile.equals(normalizeIntelPath(d.file())) && (line <= 0 || d.startLine() == line)) {
                onLine.add(d);
            }
        }
        if (!onLine.isEmpty()) {
            if (!code.isEmpty() || !message.isEmpty() || !plain.isEmpty()) {
                for (DiagnosticModel.DiagnosticItem d : onLine) {
                    if (intelDiagnosticMatchesText(d, code, message, plain)) matched.add(d);
                }
            }
            if (matched.isEmpty()) matched.addAll(onLine);
            return matched;
        }

        // 2. Fallback for line-shifted / stale client diagnostics (matching fingerprint, code, or message within 12 lines).
        DiagnosticModel.DiagnosticItem best = null;
        int bestDist = Integer.MAX_VALUE;
        for (DiagnosticModel.DiagnosticItem d : snap.diagnostics) {
            if (!normFile.equals(normalizeIntelPath(d.file()))) continue;
            boolean fpMatch = !fingerprint.isEmpty() && fingerprint.equals(d.fingerprint());
            boolean textMatch = intelDiagnosticMatchesText(d, code, message, plain);
            if (!fpMatch && !textMatch) continue;
            int dist = line > 0 ? Math.abs(d.startLine() - line) : 0;
            if (fpMatch || dist <= 12) {
                if (dist < bestDist) {
                    best = d;
                    bestDist = dist;
                }
            }
        }
        if (best != null) matched.add(best);
        return matched;
    }

    private Json.Obj handleIntelExplain(Json.Obj body) throws IOException {
        Path project = projects.projectDir(body.str("project", ""));
        long version = body.longVal("version");
        String diagId = body.str("diagnosticId", "");
        String file = body.str("file", "");
        int line = (int) body.longVal("line");
        String diagCode = body.str("code", "");
        String diagMessage = body.str("message", "");
        String diagPlain = body.str("plain", "");
        String diagFingerprint = body.str("fingerprint", "");
        java.util.Map<String, String> overlays = parseOverlays(body.obj("overlays"));

        JavaEngine.AnalysisSnapshot snap = JavaEngine.get().analyze(
                project, overlays, version,
                new JavaEngine.AnalysisOptions(settings.intelQualitySuggestions, settings.intelUnusedImports));
        java.util.List<DiagnosticModel.DiagnosticItem> matches = matchIntelDiagnostics(
                snap, diagId, normalizeIntelPath(file), line, diagCode, diagMessage, diagPlain, diagFingerprint);
        DiagnosticModel.DiagnosticItem target = matches.isEmpty() ? null : matches.get(0);
        if (target == null) {
            throw new RequestFail(404, "Diagnostic not found in current file — it may already be resolved.");
        }
        java.util.List<DiagnosticModel.CodeAction> actions = CodeActionEngine.actionsFor(snap, target, false);
        Json.Obj explained = SmartExplain.explain(snap, target, actions);
        explained.put("ok", true);
        return explained;
    }

    private Json.Obj handleIntelFixAll(Json.Obj body) throws IOException {
        if (!settings.quickFixEnabled) {
            return new Json.Obj().put("ok", true).put("actions", new Json.Arr()).put("updatedFiles", new Json.Obj()).put("count", 0).put("version", body.longVal("version"));
        }
        Path project = projects.projectDir(body.str("project", ""));
        long version = body.longVal("version");
        String file = body.str("file", "");
        boolean safeOnly = !body.has("safeOnly") || body.bool("safeOnly");
        java.util.Map<String, String> overlays = parseOverlays(body.obj("overlays"));
        try {
            Json.Obj res = CodeActionEngine.fixAllPlan(project, overlays, version, file, safeOnly);
            res.put("version", version);
            return res;
        } catch (Exception e) {
            throw new RequestFail(500, e.getMessage() == null ? "Fix all failed." : e.getMessage());
        }
    }

    private Json.Obj handleIntelFixApply(Json.Obj body) throws IOException {
        if (!settings.quickFixEnabled) {
            return new Json.Obj().put("ok", true).put("actions", new Json.Arr()).put("updatedFiles", new Json.Obj()).put("count", 0).put("skipped", 0).put("version", body.longVal("version"));
        }
        Path project = projects.projectDir(body.str("project", ""));
        long version = body.longVal("version");
        String file = body.str("file", "");
        java.util.Map<String, String> overlays = parseOverlays(body.obj("overlays"));
        java.util.List<CodeActionEngine.SelectionTarget> targets = new java.util.ArrayList<>();
        Json.Arr selected = body.arr("selected");
        if (selected != null) {
            for (Json.Value v : selected.values()) {
                if (v instanceof Json.Obj o) {
                    targets.add(new CodeActionEngine.SelectionTarget(
                            o.str("id", ""),
                            o.str("title", ""),
                            o.str("file", "")
                    ));
                } else if (v instanceof Json.Str s) {
                    targets.add(new CodeActionEngine.SelectionTarget(s.value, "", ""));
                }
            }
        }
        try {
            Json.Obj res = CodeActionEngine.applySelectedPlan(project, overlays, version, file, targets);
            res.put("version", version);
            return res;
        } catch (Exception e) {
            throw new RequestFail(500, e.getMessage() == null ? "Applying selected fixes failed." : e.getMessage());
        }
    }

    private Json.Obj handleIntelOrganizeImports(Json.Obj body) throws IOException {
        Path project = projects.projectDir(body.str("project", ""));
        long version = body.longVal("version");
        String file = body.str("file", "");
        if (file.isEmpty()) throw new RequestFail(400, "Missing file path.");
        java.util.Map<String, String> overlays = parseOverlays(body.obj("overlays"));
        JavaEngine.AnalysisSnapshot snap = JavaEngine.get().analyze(
                project, overlays, version, JavaEngine.AnalysisOptions.DEFAULT);
        java.util.List<DiagnosticModel.TextEdit> edits = ImportFixProvider.organizeImportsEdits(snap, file);
        Json.Arr editsArr = new Json.Arr();
        for (DiagnosticModel.TextEdit e : edits) editsArr.add(e.toJson());
        return new Json.Obj()
                .put("ok", true)
                .put("version", version)
                .put("edits", editsArr)
                .put("preview", DiagnosticModel.buildDiffPreview(snap.sources, edits));
    }

    private static java.util.Map<String, String> parseOverlays(Json.Obj overlaysObj) {
        java.util.Map<String, String> map = new java.util.LinkedHashMap<>();
        if (overlaysObj == null) return map;
        for (String key : overlaysObj.keys()) {
            String val = overlaysObj.str(key);
            if (val != null) map.put(key.replace('\\', '/'), val);
        }
        return map;
    }

    private static void sendJson(HttpExchange exchange, int status, Json.Value value) throws IOException {
        send(exchange, status, "application/json; charset=utf-8", value.write().getBytes(StandardCharsets.UTF_8));
    }

    private static void sendHtml(HttpExchange exchange, String html) throws IOException {
        send(exchange, 200, "text/html; charset=utf-8", html.getBytes(StandardCharsets.UTF_8));
    }

    private static void send(HttpExchange exchange, int status, String type, byte[] data) throws IOException {
        exchange.getResponseHeaders().set("Content-Type", type);
        exchange.getResponseHeaders().set("Cache-Control", "no-store");
        exchange.getResponseHeaders().set("X-Content-Type-Options", "nosniff");
        exchange.getResponseHeaders().set("X-Frame-Options", "DENY");
        exchange.getResponseHeaders().set("Referrer-Policy", "no-referrer");
        exchange.getResponseHeaders().set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
        exchange.getResponseHeaders().set("Cross-Origin-Resource-Policy", "same-origin");
        exchange.getResponseHeaders().set("Cross-Origin-Opener-Policy", "same-origin");
        // Local IDE UI — first-party scripts only. Fengari needs 'unsafe-eval' for Lua.
        if (type != null && (type.startsWith("text/html") || type.startsWith("application/javascript")
                || type.contains("text/css"))) {
            // unsafe-eval: Fengari (Lua VM) compiles tokenizer chunks with Function/eval.
            exchange.getResponseHeaders().set("Content-Security-Policy",
                    "default-src 'self'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; "
                            + "font-src 'self' data:; img-src 'self' data:; "
                            + "connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
                            + (exchange.getRequestURI().getPath().equals("/api/github/begin") ? " https://github.com" : "") + "; "
                            + "object-src 'none'; upgrade-insecure-requests");
        }
        String reqPath = exchange.getRequestURI() == null ? "" : exchange.getRequestURI().getPath();
        if (status >= 400 || reqPath.startsWith("/api/")) {
            // Close API and error sockets cleanly so JDK HttpServer idle-reaping cannot reset fetch().
            exchange.getResponseHeaders().set("Connection", "close");
        }
        drainRequestBody(exchange);
        exchange.sendResponseHeaders(status, data.length);
        exchange.getResponseBody().write(data);
        exchange.close();
    }
}
