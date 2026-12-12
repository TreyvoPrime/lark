package lark;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermission;
import java.util.EnumSet;
import java.util.Map;
import java.util.Set;

/** Preferences stored in the home folder. The GitHub token never leaves this machine except for GitHub. */
public final class Settings {
    /** Public release version. */
    public static final String VERSION = "5.0.3";
    /** Default public update feed — always the latest GitHub release JSON companion. */
    public static final String DEFAULT_UPDATE_FEED =
            "https://github.com/TreyvoPrime/lark/releases/latest/download/update.json";
    /** Desktop-channel companion feed (same JSON; downloads.desktop-* keys preferred). */
    public static final String DEFAULT_DESKTOP_UPDATE_FEED = DEFAULT_UPDATE_FEED;
    public static final String DEFAULT_THEME = "lark-dark";
    public static final Set<String> CURATED_THEMES = Set.of(
            "lark-dark", "lark-light", "midnight", "obsidian",
            "arctic", "ember", "aurora", "graphite",
            "flamingo", "kingfisher", "toucan", "peacock", "cockatiel"
    );
    public static final Set<String> THEMES = Set.of(
            "lark-dark", "lark-light", "midnight", "obsidian",
            "arctic", "ember", "aurora", "graphite",
            "flamingo", "kingfisher", "toucan", "peacock", "cockatiel", "custom"
    );
    public static final Set<String> ACCENT_PRESETS = Set.of(
            "match", "teal", "blue", "violet", "emerald", "rose", "amber", "neutral"
    );
    public static final Set<String> UI_DENSITIES = Set.of("compact", "comfortable", "spacious");
    public static final Set<String> LINE_HEIGHTS = Set.of("tight", "balanced", "relaxed");
    public static final Set<String> WHITESPACE_MODES = Set.of("none", "selection", "all");
    public static final Set<String> FONT_FAMILIES = Set.of(
            "jetbrains", "fira", "source", "plex", "roboto", "space",
            "inconsolata", "ubuntu", "cousine", "sharetech", "vt323",
            "cascadia", "aptos", "lucida", "consolas", "system"
    );
    public static final Set<String> BUILD_MODES = Set.of("smartbuild", "standard");
    public static final Set<String> TERMINAL_SHELLS = Set.of("auto", "powershell", "pwsh", "cmd", "bash", "sh");
    private static final Map<String, String> THEME_ALIASES = Map.ofEntries(
            Map.entry("slate", "lark-dark"),
            Map.entry("desk", "lark-dark"),
            Map.entry("studio", "lark-dark"),
            Map.entry("ink", "lark-dark"),
            Map.entry("terminal", "lark-dark"),
            Map.entry("forest", "lark-dark"),
            Map.entry("monochrome", "lark-dark"),
            Map.entry("amber", "lark-dark"),
            Map.entry("canopy", "lark-dark"),
            Map.entry("volt", "lark-dark"),
            Map.entry("reef", "lark-dark"),
            Map.entry("carbon-rose", "lark-dark"),
            Map.entry("evergreen-gold", "lark-dark"),
            Map.entry("electric-charcoal", "lark-dark"),
            Map.entry("daylight", "lark-light"),
            Map.entry("paper", "lark-light"),
            Map.entry("fog", "lark-light"),
            Map.entry("chalk", "lark-light"),
            Map.entry("parchment", "lark-light"),
            Map.entry("linen-ink", "lark-light"),
            Map.entry("porcelain", "lark-light"),
            Map.entry("lark-paper", "lark-light"),
            Map.entry("lark-meadow", "lark-light"),
            Map.entry("glacier-mint", "lark-light"),
            Map.entry("silverstone", "lark-light"),
            Map.entry("pearl", "lark-light"),
            Map.entry("sakura", "lark-light"),
            Map.entry("blossom", "lark-light"),
            Map.entry("kawaii", "lark-light"),
            Map.entry("pink", "lark-light"),
            Map.entry("rose-quartz", "lark-light"),
            Map.entry("citrus", "lark-light"),
            Map.entry("solar", "lark-light"),
            Map.entry("lark-lavender", "lark-light"),
            Map.entry("navy", "midnight"),
            Map.entry("lark-twilight", "midnight"),
            Map.entry("ocean", "midnight"),
            Map.entry("inkwell", "midnight"),
            Map.entry("atelier", "midnight"),
            Map.entry("ultraviolet", "midnight"),
            Map.entry("nova", "obsidian"),
            Map.entry("prism", "obsidian"),
            Map.entry("magma", "obsidian"),
            Map.entry("arctic-white", "arctic"),
            Map.entry("glacier", "arctic"),
            Map.entry("cloud-blue", "arctic"),
            Map.entry("lark-snowfall", "arctic"),
            Map.entry("lark-mint", "arctic"),
            Map.entry("copper", "ember"),
            Map.entry("hearth", "ember"),
            Map.entry("cedar", "ember"),
            Map.entry("espresso", "ember"),
            Map.entry("flare", "ember"),
            Map.entry("rosewood", "ember"),
            Map.entry("moss", "aurora"),
            Map.entry("tide", "aurora"),
            Map.entry("lagoon", "aurora"),
            Map.entry("harbor", "aurora"),
            Map.entry("lilac", "aurora"),
            Map.entry("candy", "aurora")
    );

    public static String migrateThemeId(String raw) {
        if (raw == null || raw.isBlank()) return DEFAULT_THEME;
        String clean = raw.trim().toLowerCase(java.util.Locale.ROOT);
        if ("custom".equals(clean)) return "custom";
        if (CURATED_THEMES.contains(clean)) return clean;
        return THEME_ALIASES.getOrDefault(clean, DEFAULT_THEME);
    }

    public static String normalizeAccent(String raw) {
        if (raw == null || raw.isBlank()) return "match";
        String clean = raw.trim();
        String low = clean.toLowerCase(java.util.Locale.ROOT);
        if (ACCENT_PRESETS.contains(low)) return low;
        if (clean.matches("^#[0-9a-fA-F]{6}$")) return clean.toUpperCase(java.util.Locale.ROOT);
        return "match";
    }

    public static boolean isSafeCustomThemePayload(String raw) {
        if (raw == null || raw.isBlank()) return true;
        if (raw.length() > 65536) return false;
        String low = raw.toLowerCase(java.util.Locale.ROOT);
        return !low.contains("<") && !low.contains(">") && !low.contains(";")
                && !low.contains("url(") && !low.contains("javascript:")
                && !low.contains("data:") && !low.contains("expression(");
    }

    public int schemaVersion = 2;
    public boolean restoreLastSession = true;
    /** Lark Dark is the first-install flagship default. */
    public String theme = DEFAULT_THEME;
    public String syntaxTheme = "match";
    public String accentColor = "match";
    public String themeSync = "manual";
    public String lightThemePref = "lark-light";
    public String darkThemePref = "lark-dark";
    public String customThemeJson = "";
    public String uiDensity = "comfortable";
    public int uiFontSize = 16;
    public int scaleFiles = 100;
    public int scaleOutline = 100;
    public int scaleConsole = 100;
    public int scaleAssist = 100;
    public String editorLineHeight = "balanced";
    public boolean commentItalics = true;
    public boolean paramItalics = false;
    public boolean rainbowBrackets = true;
    public boolean indentGuides = true;
    public boolean stickyScroll = false;
    public boolean relativeLineNumbers = false;
    public boolean breadcrumbs = true;
    public String whitespaceMode = "selection";
    public String defaultBuildMode = "smartbuild";
    public String defaultJvmArgs = "";
    public boolean simplifyCompilerOutput = false;
    public int fontSize = 14;
    public int zoom = 100;
    public String fontFamily = "jetbrains";
    public boolean ligatures = true;
    public int indentSize = 4;
    public boolean indentWithTabs = false;
    public boolean lineWrapping = false;
    /** Show CodeMirror line numbers in the gutter (default on). */
    public boolean lineNumbers = true;
    public boolean minimapEnabled = true;
    public String shareDisplayName = "";
    public String shareBird = "classic";
    public boolean shareShowPositions = true;
    public static final String DEFAULT_SHARE_RELAY = "https://larrk-relay.onrender.com";
    public String shareRelayUrl = DEFAULT_SHARE_RELAY;
    public boolean shareRelayConfigured = false;
    public int minimapWidth = 96;
    public String minimapSide = "right";
    public boolean minimapSyntax = true;
    public boolean minimapMarkers = true;
    /**
     * Explorer file tiles with a border around each row. On by default; can be
     * turned off in Settings for a quieter tray that keeps the vertical tree line.
     */
    public boolean trayOutlines = true;
    public boolean autoSave = true;
    public int autoSaveDelayMs = 800;
    public boolean formatOnSave = false;
    public boolean intelEnabled = true;
    public boolean quickFixEnabled = true;
    public String quickFixStrength = "balanced";
    public boolean intelExplainEnabled = true;
    public boolean intelLightbulbs = true;
    public boolean intelInlineDiagnostics = true;
    public boolean intelPreviews = true;
    public int intelDelayMs = 450;
    public boolean intelBackgroundValidation = true;
    public boolean intelQualitySuggestions = true;
    public boolean intelUnusedImports = true;
    public String terminalShell = "auto";
    public int terminalFontSize = 13;
    public int terminalScrollback = 5000;
    public boolean terminalPrivateDefault = false;
    public String githubToken = "";
    public String githubRefreshToken = "";
    public long githubTokenExpiresAt;
    public String githubLogin = "";
    public String githubClientId = "";
    public String githubClientSecret = "";
    public String githubAppSlug = "";
    public String githubAppOrigin = "";
    /** 5.0.1 Lark Account (GitHub): id of the secret settings gist, last sync time, and saved friends. */
    public String githubSyncGistId = "";
    public long githubSyncAt;
    public String githubFriends = "";
    public String lastProject = "";
    public String updateFeed = "";
    public String skippedUpdate = "";
    public long lastUpdateCheck;
    public boolean initialized;
    public String loadedEngine = "java-fallback";
    public Json.Arr lastWarnings = new Json.Arr();
    public Json.Arr lastModifiedKeys = new Json.Arr();
    public boolean lastRecoveredCorrupt;

    private final Path file;

    private Settings(Path file) {
        this.file = file;
    }

    public Path filePath() {
        return file;
    }

    public static Path home() {
        String override = System.getenv("LARK_HOME");
        if (override != null && !override.isBlank()) return Path.of(override);
        return Path.of(System.getProperty("user.home"), ".lark");
    }

    public static Settings load() {
        return loadFrom(home().resolve("settings.json"));
    }

    static Settings loadFrom(Path file) {
        Path norm = file.toAbsolutePath().normalize();
        try {
            Json.Obj res = RustBridge.get().settingsLoad(file);
            if (res != null && res.obj("values") != null) {
                Settings s = new Settings(file);
                s.loadedEngine = res.str("engine", "rust");
                s.lastWarnings = res.arr("warnings") != null ? res.arr("warnings") : new Json.Arr();
                s.lastModifiedKeys = res.arr("modifiedKeys") != null ? res.arr("modifiedKeys") : new Json.Arr();
                s.lastRecoveredCorrupt = res.bool("recoveredCorrupt");
                if (res.obj("disk") != null) s.applyJsonObj(res.obj("disk"), true);
                s.applyJsonObj(res.obj("values"), false);
                return s;
            }
        } catch (RuntimeException ignored) {
            // Fall back to direct Java loading if bridge fails unexpectedly.
        }
        return loadFallbackOnly(file);
    }

    static Settings loadFallbackOnly(Path file) {
        Settings settings = new Settings(file);
        settings.loadedEngine = "java-fallback";
        if (!Files.isRegularFile(file)) return settings;
        try {
            Json.Obj obj = Json.parseObj(Files.readString(file));
            settings.applyJsonObj(obj, true);
        } catch (RuntimeException | IOException ignored) {
            // A broken settings file should not stop the editor from opening.
        }
        settings.lastModifiedKeys = settings.modifiedKeysJson();
        return settings;
    }

    void applyJsonObj(Json.Obj obj, boolean existingFile) {
        if (obj == null) return;
        if (obj.has("restoreLastSession")) restoreLastSession = obj.bool("restoreLastSession");
        String t = migrateThemeId(obj.str("theme", theme));
        theme = THEMES.contains(t) ? t : DEFAULT_THEME;
        String syn = obj.str("syntaxTheme", syntaxTheme);
        syntaxTheme = "match".equals(syn) || CURATED_THEMES.contains(syn) ? syn : "match";
        accentColor = normalizeAccent(obj.str("accentColor", accentColor));
        String sync = obj.str("themeSync", themeSync);
        themeSync = "system".equals(sync) ? "system" : "manual";
        String lp = migrateThemeId(obj.str("lightThemePref", lightThemePref));
        lightThemePref = CURATED_THEMES.contains(lp) ? lp : "lark-light";
        String dp = migrateThemeId(obj.str("darkThemePref", darkThemePref));
        darkThemePref = CURATED_THEMES.contains(dp) ? dp : "lark-dark";
        String customJson = obj.str("customThemeJson", customThemeJson);
        customThemeJson = isSafeCustomThemePayload(customJson) ? customJson : "";
        String density = obj.str("uiDensity", uiDensity);
        uiDensity = UI_DENSITIES.contains(density) ? density : "comfortable";
        if (obj.has("uiFontSize")) uiFontSize = clamp((int) obj.longVal("uiFontSize"), 12, 20, uiFontSize);
        if (obj.has("scaleFiles")) scaleFiles = clamp((int) obj.longVal("scaleFiles"), 80, 140, scaleFiles);
        if (obj.has("scaleOutline")) scaleOutline = clamp((int) obj.longVal("scaleOutline"), 80, 140, scaleOutline);
        if (obj.has("scaleConsole")) scaleConsole = clamp((int) obj.longVal("scaleConsole"), 80, 140, scaleConsole);
        if (obj.has("scaleAssist")) scaleAssist = clamp((int) obj.longVal("scaleAssist"), 80, 140, scaleAssist);
        String lh = obj.str("editorLineHeight", editorLineHeight);
        editorLineHeight = LINE_HEIGHTS.contains(lh) ? lh : "balanced";
        if (obj.has("commentItalics")) commentItalics = obj.bool("commentItalics");
        if (obj.has("paramItalics")) paramItalics = obj.bool("paramItalics");
        if (obj.has("rainbowBrackets")) rainbowBrackets = obj.bool("rainbowBrackets");
        if (obj.has("indentGuides")) indentGuides = obj.bool("indentGuides");
        if (obj.has("stickyScroll")) stickyScroll = obj.bool("stickyScroll");
        if (obj.has("relativeLineNumbers")) relativeLineNumbers = obj.bool("relativeLineNumbers");
        if (obj.has("breadcrumbs")) breadcrumbs = obj.bool("breadcrumbs");
        String ws = obj.str("whitespaceMode", whitespaceMode);
        whitespaceMode = WHITESPACE_MODES.contains(ws) ? ws : "selection";
        String bm = obj.str("defaultBuildMode", defaultBuildMode);
        defaultBuildMode = BUILD_MODES.contains(bm) ? bm : "smartbuild";
        if (obj.has("defaultJvmArgs")) defaultJvmArgs = obj.str("defaultJvmArgs", "");
        if (obj.has("simplifyCompilerOutput")) simplifyCompilerOutput = obj.bool("simplifyCompilerOutput");
        int loadedFont = obj.has("fontSize") ? (int) obj.longVal("fontSize") : 0;
        if (loadedFont > 0) fontSize = clamp(loadedFont, 10, 40, fontSize);
        int loadedZoom = obj.has("zoom") ? (int) obj.longVal("zoom") : 0;
        if (loadedZoom > 0) zoom = clamp(loadedZoom, 80, 160, zoom);
        String family = obj.str("fontFamily", fontFamily);
        fontFamily = FONT_FAMILIES.contains(family) ? family : "jetbrains";
        if (obj.has("ligatures")) ligatures = obj.bool("ligatures");
        int indent = obj.has("indentSize") ? (int) obj.longVal("indentSize") : indentSize;
        indentSize = indent == 2 || indent == 4 || indent == 8 ? indent : 4;
        if (obj.has("indentWithTabs")) indentWithTabs = obj.bool("indentWithTabs");
        if (obj.has("lineWrapping")) lineWrapping = obj.bool("lineWrapping");
        if (obj.has("lineNumbers")) lineNumbers = obj.bool("lineNumbers");
        if (existingFile) {
            minimapEnabled = obj.has("minimapEnabled") && obj.bool("minimapEnabled");
        } else if (obj.has("minimapEnabled")) {
            minimapEnabled = obj.bool("minimapEnabled");
        }
        if (obj.has("shareDisplayName")) shareDisplayName = obj.str("shareDisplayName", "");
        shareBird = ShareSession.bird(obj.str("shareBird", shareBird));
        if (obj.has("shareShowPositions")) shareShowPositions = obj.bool("shareShowPositions");
        String relay = obj.str("shareRelayUrl", "");
        if (!relay.isBlank()) {
            try { ShareRelay.validate(relay); } catch (Exception e) { relay = DEFAULT_SHARE_RELAY; }
        }
        boolean configured = obj.bool("shareRelayConfigured") || shareRelayConfigured;
        shareRelayConfigured = configured;
        shareRelayUrl = configured || !relay.isBlank() ? relay : DEFAULT_SHARE_RELAY;
        int mapWidth = obj.has("minimapWidth") ? (int) obj.longVal("minimapWidth") : minimapWidth;
        minimapWidth = mapWidth == 64 || mapWidth == 128 ? mapWidth : 96;
        minimapSide = "left".equals(obj.str("minimapSide", minimapSide)) ? "left" : "right";
        if (obj.has("minimapSyntax")) minimapSyntax = obj.bool("minimapSyntax");
        if (obj.has("minimapMarkers")) minimapMarkers = obj.bool("minimapMarkers");
        if (obj.has("trayOutlines")) trayOutlines = obj.bool("trayOutlines");
        if (obj.has("autoSave")) autoSave = obj.bool("autoSave");
        int delay = obj.has("autoSaveDelayMs") ? (int) obj.longVal("autoSaveDelayMs") : autoSaveDelayMs;
        autoSaveDelayMs = delay == 300 || delay == 800 || delay == 1500 ? delay : 800;
        if (obj.has("formatOnSave")) formatOnSave = obj.bool("formatOnSave");
        if (obj.has("intelEnabled")) intelEnabled = obj.bool("intelEnabled");
        if (obj.has("quickFixEnabled")) quickFixEnabled = obj.bool("quickFixEnabled");
        String qfStr = obj.str("quickFixStrength", quickFixStrength);
        quickFixStrength = ("conservative".equals(qfStr) || "aggressive".equals(qfStr)) ? qfStr : "balanced";
        if (obj.has("intelExplainEnabled")) intelExplainEnabled = obj.bool("intelExplainEnabled");
        if (obj.has("intelLightbulbs")) intelLightbulbs = obj.bool("intelLightbulbs");
        if (obj.has("intelInlineDiagnostics")) intelInlineDiagnostics = obj.bool("intelInlineDiagnostics");
        if (obj.has("intelPreviews")) intelPreviews = obj.bool("intelPreviews");
        int intelDelay = obj.has("intelDelayMs") ? (int) obj.longVal("intelDelayMs") : intelDelayMs;
        intelDelayMs = intelDelay > 0 ? clamp(intelDelay, 150, 2000, 450) : 450;
        if (obj.has("intelBackgroundValidation")) intelBackgroundValidation = obj.bool("intelBackgroundValidation");
        if (obj.has("intelQualitySuggestions")) intelQualitySuggestions = obj.bool("intelQualitySuggestions");
        if (obj.has("intelUnusedImports")) intelUnusedImports = obj.bool("intelUnusedImports");
        String sh = obj.str("terminalShell", terminalShell);
        terminalShell = TERMINAL_SHELLS.contains(sh) ? sh : "auto";
        if (obj.has("terminalFontSize")) terminalFontSize = clamp((int) obj.longVal("terminalFontSize"), 10, 26, terminalFontSize);
        if (obj.has("terminalScrollback")) terminalScrollback = clamp((int) obj.longVal("terminalScrollback"), 500, 20000, terminalScrollback);
        if (obj.has("terminalPrivateDefault")) terminalPrivateDefault = obj.bool("terminalPrivateDefault");
        if (obj.has("githubToken")) githubToken = obj.str("githubToken", "");
        if (obj.has("githubRefreshToken")) githubRefreshToken = obj.str("githubRefreshToken", "");
        if (obj.has("githubTokenExpiresAt")) githubTokenExpiresAt = obj.longVal("githubTokenExpiresAt");
        if (obj.has("githubLogin")) githubLogin = obj.str("githubLogin", "");
        if (obj.has("githubClientId")) githubClientId = obj.str("githubClientId", "");
        if (obj.has("githubClientSecret")) githubClientSecret = obj.str("githubClientSecret", "");
        if (obj.has("githubAppSlug")) githubAppSlug = obj.str("githubAppSlug", "");
        if (obj.has("githubAppOrigin")) githubAppOrigin = obj.str("githubAppOrigin", "");
        if (obj.has("githubSyncGistId")) githubSyncGistId = obj.str("githubSyncGistId", "").replaceAll("[^A-Za-z0-9]", "");
        if (obj.has("githubSyncAt")) githubSyncAt = obj.longVal("githubSyncAt");
        if (obj.has("githubFriends")) githubFriends = obj.str("githubFriends", "");
        if (obj.has("lastProject")) lastProject = obj.str("lastProject", "");
        if (obj.has("updateFeed")) {
            String feedVal = obj.str("updateFeed", "").trim();
            updateFeed = DEFAULT_UPDATE_FEED.equals(feedVal) ? "" : feedVal;
        }
        if (obj.has("skippedUpdate")) skippedUpdate = obj.str("skippedUpdate", "");
        if (obj.has("lastUpdateCheck")) lastUpdateCheck = obj.longVal("lastUpdateCheck");
        if (obj.has("initialized")) initialized = obj.bool("initialized");
    }

    void applyJsonPatch(Json.Obj patch) {
        applyJsonObj(patch, false);
    }

    int resetFallback(String scope, String targetKey) {
        Settings def = new Settings(file);
        if ("all".equals(scope) || "category".equals(scope)) {
            if ("all".equals(scope) || "general".equals(targetKey)) restoreLastSession = def.restoreLastSession;
            if ("all".equals(scope) || "appearance".equals(targetKey)) {
                theme = def.theme; syntaxTheme = def.syntaxTheme; accentColor = def.accentColor;
                themeSync = def.themeSync; lightThemePref = def.lightThemePref; darkThemePref = def.darkThemePref;
                uiDensity = def.uiDensity; uiFontSize = def.uiFontSize; zoom = def.zoom;
                scaleFiles = def.scaleFiles; scaleOutline = def.scaleOutline;
                scaleConsole = def.scaleConsole; scaleAssist = def.scaleAssist; trayOutlines = def.trayOutlines;
            }
            if ("all".equals(scope) || "editor".equals(targetKey)) {
                fontFamily = def.fontFamily; fontSize = def.fontSize; editorLineHeight = def.editorLineHeight;
                ligatures = def.ligatures; indentSize = def.indentSize; indentWithTabs = def.indentWithTabs;
                lineWrapping = def.lineWrapping; lineNumbers = def.lineNumbers;
                relativeLineNumbers = def.relativeLineNumbers; breadcrumbs = def.breadcrumbs;
                rainbowBrackets = def.rainbowBrackets; indentGuides = def.indentGuides; stickyScroll = def.stickyScroll;
                whitespaceMode = def.whitespaceMode; commentItalics = def.commentItalics; paramItalics = def.paramItalics;
                minimapEnabled = def.minimapEnabled; minimapWidth = def.minimapWidth; minimapSide = def.minimapSide;
                minimapSyntax = def.minimapSyntax; minimapMarkers = def.minimapMarkers;
            }
            if ("all".equals(scope) || "java".equals(targetKey)) {
                defaultBuildMode = def.defaultBuildMode; simplifyCompilerOutput = def.simplifyCompilerOutput;
                defaultJvmArgs = def.defaultJvmArgs;
            }
            if ("all".equals(scope) || "intel".equals(targetKey)) {
                intelEnabled = def.intelEnabled; quickFixEnabled = def.quickFixEnabled;
                quickFixStrength = def.quickFixStrength; intelExplainEnabled = def.intelExplainEnabled;
                intelLightbulbs = def.intelLightbulbs; intelInlineDiagnostics = def.intelInlineDiagnostics;
                intelPreviews = def.intelPreviews; intelBackgroundValidation = def.intelBackgroundValidation;
                intelQualitySuggestions = def.intelQualitySuggestions; intelUnusedImports = def.intelUnusedImports;
                intelDelayMs = def.intelDelayMs;
            }
            if ("all".equals(scope) || "terminal".equals(targetKey)) {
                terminalShell = def.terminalShell; terminalFontSize = def.terminalFontSize;
                terminalScrollback = def.terminalScrollback; terminalPrivateDefault = def.terminalPrivateDefault;
            }
            if ("all".equals(scope) || "collab".equals(targetKey)) {
                shareDisplayName = def.shareDisplayName; shareBird = def.shareBird;
                shareShowPositions = def.shareShowPositions; shareRelayUrl = def.shareRelayUrl;
            }
            if ("all".equals(scope) || "save".equals(targetKey)) {
                autoSave = def.autoSave; autoSaveDelayMs = def.autoSaveDelayMs;
                formatOnSave = def.formatOnSave; updateFeed = def.updateFeed;
            }
            return 1;
        }
        return resetSingleFallback(targetKey, def) ? 1 : 0;
    }

    private boolean resetSingleFallback(String key, Settings def) {
        if (key == null) return false;
        switch (key) {
            case "restoreLastSession" -> restoreLastSession = def.restoreLastSession;
            case "theme" -> theme = def.theme;
            case "syntaxTheme" -> syntaxTheme = def.syntaxTheme;
            case "accentColor" -> accentColor = def.accentColor;
            case "themeSync" -> themeSync = def.themeSync;
            case "lightThemePref" -> lightThemePref = def.lightThemePref;
            case "darkThemePref" -> darkThemePref = def.darkThemePref;
            case "uiDensity" -> uiDensity = def.uiDensity;
            case "uiFontSize" -> uiFontSize = def.uiFontSize;
            case "zoom" -> zoom = def.zoom;
            case "scaleFiles" -> scaleFiles = def.scaleFiles;
            case "scaleOutline" -> scaleOutline = def.scaleOutline;
            case "scaleConsole" -> scaleConsole = def.scaleConsole;
            case "scaleAssist" -> scaleAssist = def.scaleAssist;
            case "trayOutlines" -> trayOutlines = def.trayOutlines;
            case "fontFamily" -> fontFamily = def.fontFamily;
            case "fontSize" -> fontSize = def.fontSize;
            case "editorLineHeight" -> editorLineHeight = def.editorLineHeight;
            case "ligatures" -> ligatures = def.ligatures;
            case "indentSize" -> indentSize = def.indentSize;
            case "indentWithTabs" -> indentWithTabs = def.indentWithTabs;
            case "lineWrapping" -> lineWrapping = def.lineWrapping;
            case "lineNumbers" -> lineNumbers = def.lineNumbers;
            case "relativeLineNumbers" -> relativeLineNumbers = def.relativeLineNumbers;
            case "breadcrumbs" -> breadcrumbs = def.breadcrumbs;
            case "rainbowBrackets" -> rainbowBrackets = def.rainbowBrackets;
            case "indentGuides" -> indentGuides = def.indentGuides;
            case "stickyScroll" -> stickyScroll = def.stickyScroll;
            case "whitespaceMode" -> whitespaceMode = def.whitespaceMode;
            case "commentItalics" -> commentItalics = def.commentItalics;
            case "paramItalics" -> paramItalics = def.paramItalics;
            case "minimapEnabled" -> minimapEnabled = def.minimapEnabled;
            case "minimapWidth" -> minimapWidth = def.minimapWidth;
            case "minimapSide" -> minimapSide = def.minimapSide;
            case "minimapSyntax" -> minimapSyntax = def.minimapSyntax;
            case "minimapMarkers" -> minimapMarkers = def.minimapMarkers;
            case "defaultBuildMode" -> defaultBuildMode = def.defaultBuildMode;
            case "simplifyCompilerOutput" -> simplifyCompilerOutput = def.simplifyCompilerOutput;
            case "defaultJvmArgs" -> defaultJvmArgs = def.defaultJvmArgs;
            case "intelEnabled" -> intelEnabled = def.intelEnabled;
            case "quickFixEnabled" -> quickFixEnabled = def.quickFixEnabled;
            case "quickFixStrength" -> quickFixStrength = def.quickFixStrength;
            case "intelExplainEnabled" -> intelExplainEnabled = def.intelExplainEnabled;
            case "intelLightbulbs" -> intelLightbulbs = def.intelLightbulbs;
            case "intelInlineDiagnostics" -> intelInlineDiagnostics = def.intelInlineDiagnostics;
            case "intelPreviews" -> intelPreviews = def.intelPreviews;
            case "intelBackgroundValidation" -> intelBackgroundValidation = def.intelBackgroundValidation;
            case "intelQualitySuggestions" -> intelQualitySuggestions = def.intelQualitySuggestions;
            case "intelUnusedImports" -> intelUnusedImports = def.intelUnusedImports;
            case "intelDelayMs" -> intelDelayMs = def.intelDelayMs;
            case "terminalShell" -> terminalShell = def.terminalShell;
            case "terminalFontSize" -> terminalFontSize = def.terminalFontSize;
            case "terminalScrollback" -> terminalScrollback = def.terminalScrollback;
            case "terminalPrivateDefault" -> terminalPrivateDefault = def.terminalPrivateDefault;
            case "shareDisplayName" -> shareDisplayName = def.shareDisplayName;
            case "shareBird" -> shareBird = def.shareBird;
            case "shareShowPositions" -> shareShowPositions = def.shareShowPositions;
            case "shareRelayUrl" -> shareRelayUrl = def.shareRelayUrl;
            case "autoSave" -> autoSave = def.autoSave;
            case "autoSaveDelayMs" -> autoSaveDelayMs = def.autoSaveDelayMs;
            case "formatOnSave" -> formatOnSave = def.formatOnSave;
            case "updateFeed" -> updateFeed = def.updateFeed;
            default -> { return false; }
        }
        return true;
    }

    public synchronized void save() {
        try {
            Json.Obj res = RustBridge.get().settingsUpdate(file, toDiskObj());
            loadedEngine = res.str("engine", loadedEngine);
            if (res.arr("modifiedKeys") != null) lastModifiedKeys = res.arr("modifiedKeys");
            if (res.arr("warnings") != null) lastWarnings = res.arr("warnings");
            try {
                Files.setPosixFilePermissions(file, EnumSet.of(
                        PosixFilePermission.OWNER_READ,
                        PosixFilePermission.OWNER_WRITE));
            } catch (UnsupportedOperationException ignored) {
                // Windows has no POSIX permissions.
            }
        } catch (IOException e) {
            throw new RequestFail(500, "Couldn't save settings.");
        }
    }

    void saveFallbackOnly() throws IOException {
        Files.createDirectories(file.getParent());
        Path tmp = Path.of(file.toString() + ".larktmp");
        Files.writeString(tmp, toDiskObj().write());
        Files.move(tmp, file, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
        lastModifiedKeys = modifiedKeysJson();
    }

    Json.Obj toDiskObj() {
        return new Json.Obj()
                .put("schemaVersion", schemaVersion)
                .put("restoreLastSession", restoreLastSession)
                .put("theme", theme)
                .put("syntaxTheme", syntaxTheme == null ? "match" : syntaxTheme)
                .put("accentColor", accentColor == null ? "match" : accentColor)
                .put("themeSync", themeSync == null ? "manual" : themeSync)
                .put("lightThemePref", lightThemePref == null ? "lark-light" : lightThemePref)
                .put("darkThemePref", darkThemePref == null ? "lark-dark" : darkThemePref)
                .put("customThemeJson", customThemeJson == null ? "" : customThemeJson)
                .put("uiDensity", uiDensity == null ? "comfortable" : uiDensity)
                .put("uiFontSize", uiFontSize)
                .put("zoom", zoom)
                .put("scaleFiles", scaleFiles)
                .put("scaleOutline", scaleOutline)
                .put("scaleConsole", scaleConsole)
                .put("scaleAssist", scaleAssist)
                .put("trayOutlines", trayOutlines)
                .put("editorLineHeight", editorLineHeight == null ? "balanced" : editorLineHeight)
                .put("commentItalics", commentItalics)
                .put("paramItalics", paramItalics)
                .put("rainbowBrackets", rainbowBrackets)
                .put("indentGuides", indentGuides)
                .put("stickyScroll", stickyScroll)
                .put("relativeLineNumbers", relativeLineNumbers)
                .put("breadcrumbs", breadcrumbs)
                .put("whitespaceMode", whitespaceMode == null ? "selection" : whitespaceMode)
                .put("defaultBuildMode", defaultBuildMode == null ? "smartbuild" : defaultBuildMode)
                .put("simplifyCompilerOutput", simplifyCompilerOutput)
                .put("defaultJvmArgs", defaultJvmArgs == null ? "" : defaultJvmArgs)
                .put("fontSize", fontSize)
                .put("fontFamily", fontFamily == null ? "jetbrains" : fontFamily)
                .put("ligatures", ligatures)
                .put("indentSize", indentSize)
                .put("indentWithTabs", indentWithTabs)
                .put("lineWrapping", lineWrapping)
                .put("lineNumbers", lineNumbers)
                .put("shareDisplayName", shareDisplayName == null ? "" : shareDisplayName)
                .put("shareBird", ShareSession.bird(shareBird))
                .put("shareShowPositions", shareShowPositions)
                .put("shareRelayUrl", shareRelayUrl == null ? "" : shareRelayUrl)
                .put("shareRelayConfigured", true)
                .put("minimapEnabled", minimapEnabled)
                .put("minimapWidth", minimapWidth)
                .put("minimapSide", minimapSide)
                .put("minimapSyntax", minimapSyntax)
                .put("minimapMarkers", minimapMarkers)
                .put("autoSave", autoSave)
                .put("autoSaveDelayMs", autoSaveDelayMs)
                .put("formatOnSave", formatOnSave)
                .put("intelEnabled", intelEnabled)
                .put("quickFixEnabled", quickFixEnabled)
                .put("quickFixStrength", quickFixStrength == null ? "balanced" : quickFixStrength)
                .put("intelExplainEnabled", intelExplainEnabled)
                .put("intelLightbulbs", intelLightbulbs)
                .put("intelInlineDiagnostics", intelInlineDiagnostics)
                .put("intelPreviews", intelPreviews)
                .put("intelDelayMs", intelDelayMs)
                .put("intelBackgroundValidation", intelBackgroundValidation)
                .put("intelQualitySuggestions", intelQualitySuggestions)
                .put("intelUnusedImports", intelUnusedImports)
                .put("terminalShell", terminalShell == null ? "auto" : terminalShell)
                .put("terminalFontSize", terminalFontSize)
                .put("terminalScrollback", terminalScrollback)
                .put("terminalPrivateDefault", terminalPrivateDefault)
                .put("githubToken", githubToken == null ? "" : githubToken)
                .put("githubRefreshToken", githubRefreshToken == null ? "" : githubRefreshToken)
                .put("githubTokenExpiresAt", githubTokenExpiresAt)
                .put("githubLogin", githubLogin == null ? "" : githubLogin)
                .put("githubClientId", githubClientId == null ? "" : githubClientId)
                .put("githubClientSecret", githubClientSecret == null ? "" : githubClientSecret)
                .put("githubAppSlug", githubAppSlug == null ? "" : githubAppSlug)
                .put("githubAppOrigin", githubAppOrigin == null ? "" : githubAppOrigin)
                .put("githubSyncGistId", githubSyncGistId == null ? "" : githubSyncGistId)
                .put("githubSyncAt", githubSyncAt)
                .put("githubFriends", githubFriends == null ? "" : githubFriends)
                .put("lastProject", lastProject == null ? "" : lastProject)
                .put("updateFeed", updateFeed == null ? "" : updateFeed)
                .put("skippedUpdate", skippedUpdate == null ? "" : skippedUpdate)
                .put("lastUpdateCheck", lastUpdateCheck)
                .put("initialized", initialized);
    }

    Json.Obj toPublicObj() {
        return new Json.Obj()
                .put("schemaVersion", schemaVersion)
                .put("restoreLastSession", restoreLastSession)
                .put("theme", theme)
                .put("syntaxTheme", syntaxTheme == null ? "match" : syntaxTheme)
                .put("accentColor", accentColor == null ? "match" : accentColor)
                .put("themeSync", themeSync == null ? "manual" : themeSync)
                .put("lightThemePref", lightThemePref == null ? "lark-light" : lightThemePref)
                .put("darkThemePref", darkThemePref == null ? "lark-dark" : darkThemePref)
                .put("customThemeJson", customThemeJson == null ? "" : customThemeJson)
                .put("uiDensity", uiDensity == null ? "comfortable" : uiDensity)
                .put("uiFontSize", uiFontSize)
                .put("zoom", zoom)
                .put("scaleFiles", scaleFiles)
                .put("scaleOutline", scaleOutline)
                .put("scaleConsole", scaleConsole)
                .put("scaleAssist", scaleAssist)
                .put("trayOutlines", trayOutlines)
                .put("editorLineHeight", editorLineHeight == null ? "balanced" : editorLineHeight)
                .put("commentItalics", commentItalics)
                .put("paramItalics", paramItalics)
                .put("rainbowBrackets", rainbowBrackets)
                .put("indentGuides", indentGuides)
                .put("stickyScroll", stickyScroll)
                .put("relativeLineNumbers", relativeLineNumbers)
                .put("breadcrumbs", breadcrumbs)
                .put("whitespaceMode", whitespaceMode == null ? "selection" : whitespaceMode)
                .put("defaultBuildMode", defaultBuildMode == null ? "smartbuild" : defaultBuildMode)
                .put("simplifyCompilerOutput", simplifyCompilerOutput)
                .put("defaultJvmArgs", defaultJvmArgs == null ? "" : defaultJvmArgs)
                .put("fontSize", fontSize)
                .put("fontFamily", fontFamily == null ? "jetbrains" : fontFamily)
                .put("ligatures", ligatures)
                .put("indentSize", indentSize)
                .put("indentWithTabs", indentWithTabs)
                .put("lineWrapping", lineWrapping)
                .put("lineNumbers", lineNumbers)
                .put("shareDisplayName", shareDisplayName == null ? "" : shareDisplayName)
                .put("shareBird", ShareSession.bird(shareBird))
                .put("shareShowPositions", shareShowPositions)
                .put("shareRelayUrl", shareRelayUrl == null ? "" : shareRelayUrl)
                .put("minimapEnabled", minimapEnabled)
                .put("minimapWidth", minimapWidth)
                .put("minimapSide", minimapSide)
                .put("minimapSyntax", minimapSyntax)
                .put("minimapMarkers", minimapMarkers)
                .put("autoSave", autoSave)
                .put("autoSaveDelayMs", autoSaveDelayMs)
                .put("formatOnSave", formatOnSave)
                .put("intelEnabled", intelEnabled)
                .put("quickFixEnabled", quickFixEnabled)
                .put("quickFixStrength", quickFixStrength == null ? "balanced" : quickFixStrength)
                .put("intelExplainEnabled", intelExplainEnabled)
                .put("intelLightbulbs", intelLightbulbs)
                .put("intelInlineDiagnostics", intelInlineDiagnostics)
                .put("intelPreviews", intelPreviews)
                .put("intelDelayMs", intelDelayMs)
                .put("intelBackgroundValidation", intelBackgroundValidation)
                .put("intelQualitySuggestions", intelQualitySuggestions)
                .put("intelUnusedImports", intelUnusedImports)
                .put("terminalShell", terminalShell == null ? "auto" : terminalShell)
                .put("terminalFontSize", terminalFontSize)
                .put("terminalScrollback", terminalScrollback)
                .put("terminalPrivateDefault", terminalPrivateDefault)
                .put("tokenSet", githubToken != null && !githubToken.isBlank())
                .put("githubLogin", githubLogin == null ? "" : githubLogin)
                .put("lastProject", lastProject == null ? "" : lastProject)
                .put("updateFeed", updateFeed == null ? "" : updateFeed);
    }

    Json.Arr modifiedKeysJson() {
        Settings def = new Settings(file);
        Json.Arr arr = new Json.Arr();
        Json.Obj cur = toPublicObj();
        Json.Obj base = def.toPublicObj();
        for (String key : base.keys()) {
            if ("tokenSet".equals(key) || "githubLogin".equals(key) || "lastProject".equals(key) || "customThemeJson".equals(key)) continue;
            if (!java.util.Objects.equals(cur.get(key), base.get(key))) arr.add(key);
        }
        return arr;
    }

    static Json.Obj fallbackRegistryJson() {
        Json.Arr cats = new Json.Arr();
        cats.add(new Json.Obj().put("id", "general").put("label", "General").put("description", "Workspace behavior, startup preferences, and window layout."));
        cats.add(new Json.Obj().put("id", "appearance").put("label", "Appearance").put("description", "Color themes, accents, scaling, and interface density."));
        cats.add(new Json.Obj().put("id", "editor").put("label", "Editor").put("description", "Typography, indentation, navigation aids, and minimap."));
        cats.add(new Json.Obj().put("id", "java").put("label", "Java").put("description", "Build mode, compiler output, JDK status, and runtime arguments."));
        cats.add(new Json.Obj().put("id", "intel").put("label", "Code Intelligence").put("description", "Diagnostics, Quick Fix behavior, and Smart Explain."));
        cats.add(new Json.Obj().put("id", "shortcuts").put("label", "Keyboard Shortcuts").put("description", "Customize keybindings with two-key maximum enforcement."));
        cats.add(new Json.Obj().put("id", "terminal").put("label", "Terminal").put("description", "Shell selection, terminal typography, and scrollback history."));
        cats.add(new Json.Obj().put("id", "collab").put("label", "Collaboration").put("description", "GitHub session and Lark Share collaboration preferences."));
        cats.add(new Json.Obj().put("id", "save").put("label", "Save & Updates").put("description", "Autosave cadence, formatting on save, and application updates."));
        cats.add(new Json.Obj().put("id", "advanced").put("label", "Advanced").put("description", "Caches, diagnostics, and internal service status."));
        return new Json.Obj().put("categories", cats).put("settings", new Json.Arr());
    }

    public void clearGithubSession() {
        githubToken = "";
        githubRefreshToken = "";
        githubTokenExpiresAt = 0;
        githubLogin = "";
        // 5.0.1: signing out also forgets the synced-account state tied to this GitHub login.
        githubSyncGistId = "";
        githubSyncAt = 0;
        githubFriends = "";
    }

    public void clearGithubApp() {
        githubClientId = "";
        githubClientSecret = "";
        githubAppSlug = "";
        githubAppOrigin = "";
    }

    public Path projectsDir() {
        // Keep existing installations and explicitly isolated test homes in place.
        Path legacy = home().resolve("projects");
        String override = System.getenv("LARK_HOME");
        if (override != null && !override.isBlank()) return legacy;
        return Path.of(System.getProperty("user.home"), "Documents", "Lark Projects");
    }

    public static int clamp(int value, int min, int max, int fallback) {
        if (value < min || value > max) return fallback;
        return value;
    }
}
