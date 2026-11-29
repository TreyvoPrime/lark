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
    /** Public release version. Lark 4 uses 4.0, then three-position patch/minor versions. */
    public static final String VERSION = "4.8.10";
    /** Default public update feed — always the latest GitHub release JSON companion. */
    public static final String DEFAULT_UPDATE_FEED =
            "https://github.com/TreyvoPrime/lark/releases/latest/download/update.json";
    /** Desktop-channel companion feed (same JSON; downloads.desktop-* keys preferred). */
    public static final String DEFAULT_DESKTOP_UPDATE_FEED = DEFAULT_UPDATE_FEED;
    public static final Set<String> THEMES = Set.of(
            "carbon-rose", "evergreen-gold", "electric-charcoal", "linen-ink", "rose-quartz",
            "desk", "slate", "studio", "daylight", "moss", "ember", "fog",
            "blossom", "candy", "midnight", "citrus", "harbor",
            "graphite", "navy", "terminal", "parchment", "ultraviolet", "forest", "monochrome", "amber",
            "lagoon", "rosewood", "nova", "atelier",
            "obsidian", "glacier",
            "cedar", "inkwell", "porcelain", "hearth", "canopy",
            "prism", "volt", "flare", "reef", "magma",
            "aurora", "solar", "lilac", "ocean", "espresso",
            "arctic-white", "pearl", "cloud-blue", "sakura", "glacier-mint", "silverstone",
            "lark-snowfall", "lark-mint", "lark-lavender", "lark-paper", "lark-twilight", "lark-meadow"
    );
    public static final Set<String> FONT_FAMILIES = Set.of(
            "jetbrains", "fira", "source", "plex", "roboto", "space",
            "inconsolata", "ubuntu", "cousine", "sharetech", "vt323",
            "cascadia", "consolas", "system"
    );
    private static final Map<String, String> THEME_ALIASES = Map.of(
            "ink", "desk",
            "paper", "daylight",
            "tide", "moss",
            "copper", "ember",
            "chalk", "fog",
            "kawaii", "blossom",
            "pink", "blossom"
    );

    /** Slate is the first-install default (quiet dark desk). */
    public String theme = "slate";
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
    public String shareBird = "classic";
    public static final String DEFAULT_SHARE_RELAY = "https://larrk-relay.onrender.com";
    public String shareRelayUrl = DEFAULT_SHARE_RELAY;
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
    public String githubToken = "";
    public String githubRefreshToken = "";
    public long githubTokenExpiresAt;
    public String githubLogin = "";
    public String githubClientId = "";
    public String githubClientSecret = "";
    public String githubAppSlug = "";
    public String lastProject = "";
    public String updateFeed = "";
    public String skippedUpdate = "";
    public long lastUpdateCheck;
    public boolean initialized;

    private final Path file;

    private Settings(Path file) {
        this.file = file;
    }

    public static Path home() {
        String override = System.getenv("LARK_HOME");
        if (override != null && !override.isBlank()) return Path.of(override);
        return Path.of(System.getProperty("user.home"), ".lark");
    }

    public static Settings load() {
        Path file = home().resolve("settings.json");
        Settings settings = new Settings(file);
        if (!Files.isRegularFile(file)) return settings;
        try {
            Json.Obj obj = Json.parseObj(Files.readString(file));
            String theme = obj.str("theme", "slate");
            theme = THEME_ALIASES.getOrDefault(theme, theme);
            settings.theme = THEMES.contains(theme) ? theme : "slate";
            int loadedFont = (int) obj.longVal("fontSize");
            settings.fontSize = loadedFont > 0 ? clamp(loadedFont, 11, 28, 14) : 14;
            int loadedZoom = (int) obj.longVal("zoom");
            settings.zoom = loadedZoom > 0 ? clamp(loadedZoom, 80, 160, 100) : 100;
            String family = obj.str("fontFamily", "jetbrains");
            settings.fontFamily = FONT_FAMILIES.contains(family) ? family : "jetbrains";
            if (obj.has("ligatures")) settings.ligatures = obj.bool("ligatures");
            int indent = (int) obj.longVal("indentSize");
            settings.indentSize = indent == 2 || indent == 4 || indent == 8 ? indent : 4;
            if (obj.has("indentWithTabs")) settings.indentWithTabs = obj.bool("indentWithTabs");
            if (obj.has("lineWrapping")) settings.lineWrapping = obj.bool("lineWrapping");
            if (obj.has("lineNumbers")) settings.lineNumbers = obj.bool("lineNumbers");
            // Preserve the old default for existing installations without this preference.
            settings.minimapEnabled = obj.has("minimapEnabled") && obj.bool("minimapEnabled");
            settings.shareBird = ShareSession.bird(obj.str("shareBird", "classic"));
            String relay = obj.str("shareRelayUrl", "");
            if (!relay.isBlank()) { try { ShareRelay.validate(relay); } catch (Exception e) { relay = DEFAULT_SHARE_RELAY; } }
            settings.shareRelayUrl = obj.bool("shareRelayConfigured") || !relay.isBlank() ? relay : DEFAULT_SHARE_RELAY;
            int mapWidth = (int) obj.longVal("minimapWidth");
            settings.minimapWidth = mapWidth == 64 || mapWidth == 128 ? mapWidth : 96;
            settings.minimapSide = "left".equals(obj.str("minimapSide", "right")) ? "left" : "right";
            if (obj.has("minimapSyntax")) settings.minimapSyntax = obj.bool("minimapSyntax");
            if (obj.has("minimapMarkers")) settings.minimapMarkers = obj.bool("minimapMarkers");
            if (obj.has("trayOutlines")) settings.trayOutlines = obj.bool("trayOutlines");
            if (obj.has("autoSave")) settings.autoSave = obj.bool("autoSave");
            int delay = (int) obj.longVal("autoSaveDelayMs");
            settings.autoSaveDelayMs = delay == 300 || delay == 800 || delay == 1500 ? delay : 800;
            if (obj.has("formatOnSave")) settings.formatOnSave = obj.bool("formatOnSave");
            settings.githubToken = obj.str("githubToken", "");
            settings.githubRefreshToken = obj.str("githubRefreshToken", "");
            settings.githubTokenExpiresAt = obj.longVal("githubTokenExpiresAt");
            settings.githubLogin = obj.str("githubLogin", "");
            settings.githubClientId = obj.str("githubClientId", "");
            settings.githubClientSecret = obj.str("githubClientSecret", "");
            settings.githubAppSlug = obj.str("githubAppSlug", "");
            settings.lastProject = obj.str("lastProject", "");
            settings.updateFeed = obj.str("updateFeed", "");
            settings.skippedUpdate = obj.str("skippedUpdate", "");
            settings.lastUpdateCheck = obj.longVal("lastUpdateCheck");
            settings.initialized = obj.bool("initialized");
        } catch (RuntimeException | IOException ignored) {
            // A broken settings file should not stop the editor from opening.
        }
        return settings;
    }

    public synchronized void save() {
        try {
            Files.createDirectories(file.getParent());
            Json.Obj obj = new Json.Obj()
                    .put("theme", theme)
                    .put("fontSize", fontSize)
                    .put("zoom", zoom)
                    .put("fontFamily", fontFamily == null ? "jetbrains" : fontFamily)
                    .put("ligatures", ligatures)
                    .put("indentSize", indentSize)
                    .put("indentWithTabs", indentWithTabs)
                    .put("lineWrapping", lineWrapping)
                    .put("lineNumbers", lineNumbers)
                    .put("shareBird", ShareSession.bird(shareBird))
                    .put("shareRelayUrl", shareRelayUrl == null ? "" : shareRelayUrl)
                    .put("shareRelayConfigured", true)
                    .put("minimapEnabled", minimapEnabled)
                    .put("minimapWidth", minimapWidth)
                    .put("minimapSide", minimapSide)
                    .put("minimapSyntax", minimapSyntax)
                    .put("minimapMarkers", minimapMarkers)
                    .put("trayOutlines", trayOutlines)
                    .put("autoSave", autoSave)
                    .put("autoSaveDelayMs", autoSaveDelayMs)
                    .put("formatOnSave", formatOnSave)
                    .put("githubToken", githubToken == null ? "" : githubToken)
                    .put("githubRefreshToken", githubRefreshToken == null ? "" : githubRefreshToken)
                    .put("githubTokenExpiresAt", githubTokenExpiresAt)
                    .put("githubLogin", githubLogin == null ? "" : githubLogin)
                    .put("githubClientId", githubClientId == null ? "" : githubClientId)
                    .put("githubClientSecret", githubClientSecret == null ? "" : githubClientSecret)
                    .put("githubAppSlug", githubAppSlug == null ? "" : githubAppSlug)
                    .put("lastProject", lastProject == null ? "" : lastProject)
                    .put("updateFeed", updateFeed == null ? "" : updateFeed)
                    .put("skippedUpdate", skippedUpdate == null ? "" : skippedUpdate)
                    .put("lastUpdateCheck", lastUpdateCheck)
                    .put("initialized", initialized);
            Files.writeString(file, obj.write());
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

    public void clearGithubSession() {
        githubToken = "";
        githubRefreshToken = "";
        githubTokenExpiresAt = 0;
        githubLogin = "";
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
