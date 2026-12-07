package lark;

import java.util.List;
import java.util.Set;

/**
 * Lark 5.0.1 settings sync to a GitHub secret gist.
 *
 * <p>Secret gists are unlisted, not private: anyone with the link can read them. So only an explicit
 * allowlist of look-and-feel and editor preferences ever leaves the machine. The Rust helper
 * ({@code account.gistPayload} / {@code account.gistApply}) owns the canonical filter; this class is
 * the Java fallback with the same allowlist, plus a last-line guard that refuses to upload anything
 * containing a stored credential value.</p>
 */
final class LarkAccountSync {
    static final String GIST_FILE = "lark-settings.json";
    static final String GIST_DESCRIPTION = "Lark settings sync (themes and editor preferences only)";
    static final int MAX_BYTES = 512 * 1024;

    /** Keys allowed in the gist. Anything not listed here is never uploaded or applied. */
    static final Set<String> ALLOWED = Set.of(
            "theme", "customThemeJson", "syntaxTheme", "customKeywordColors",
            "fontFamily", "fontSize", "editorLineHeight", "ligatures",
            "indentSize", "indentWithTabs", "lineWrapping", "lineNumbers", "relativeLineNumbers",
            "minimapEnabled", "minimapWidth", "minimapSide", "minimapSyntax", "minimapMarkers",
            "rainbowBrackets", "indentGuides", "stickyScroll", "breadcrumbs", "whitespaceMode",
            "autoSave", "autoSaveDelayMs", "formatOnSave",
            "accentColor", "themeSync", "lightThemePref", "darkThemePref", "uiDensity", "uiFontSize", "trayOutlines");

    /** Never synced, even if a future allowlist edit mistakenly adds them. */
    static final Set<String> NEVER = Set.of(
            "githubToken", "githubRefreshToken", "githubTokenExpiresAt", "githubLogin", "githubClientId",
            "githubClientSecret", "githubAppSlug", "githubAppOrigin", "githubSyncGistId", "githubFriends",
            "shareRelayUrl", "shareRelayConfigured", "shareSecret", "pairToken", "accessToken", "refreshToken",
            "sessionToken", "tokenSet", "updateFeed", "lastProject", "recentProjects", "jdkPath", "javaHome");

    private static final List<String> SECRET_PREFIXES = List.of(
            "gho_", "ghp_", "ghu_", "ghs_", "ghr_", "github_pat_", "lark_tok_", "lark_ref_", "Bearer ", "-----BEGIN");

    private LarkAccountSync() {}

    static boolean looksSecret(String s) {
        if (s == null) return false;
        for (String p : SECRET_PREFIXES) {
            if (s.contains(p)) return true;
        }
        return false;
    }

    static boolean allowedKey(String key) {
        return key != null && ALLOWED.contains(key) && !NEVER.contains(key);
    }

    /** Java fallback for the Rust filter: allowlisted keys with non-secret values only. */
    static Json.Obj filter(Json.Obj settings) {
        Json.Obj out = new Json.Obj();
        if (settings == null) return out;
        for (String key : settings.keys()) {
            if (!allowedKey(key)) continue;
            Json.Value v = settings.get(key);
            if (v == null || v instanceof Json.Obj || v instanceof Json.Arr) continue;
            String text = v.write();
            if (looksSecret(text) || text.length() > 64 * 1024) continue;
            out.put(key, v);
        }
        return out;
    }

    /** Builds the gist payload (Rust first, Java fallback) and re-filters it in Java either way. */
    static Json.Obj payload(Settings settings) {
        Json.Obj local = settings.toPublicObj();
        Json.Obj filtered = null;
        String engine = "java";
        try {
            Json.Obj res = RustBridge.get().callAccountRpc("account.gistPayload", new Json.Obj().put("localSettings", local), 10);
            Json.Obj p = res.bool("ok") ? res.obj("payload") : null;
            if (p != null && p.obj("settings") != null) {
                filtered = filter(p.obj("settings"));
                engine = "rust";
            }
        } catch (Exception ignored) {
            // Helper missing or older than 5.0.1: use the Java allowlist.
        }
        if (filtered == null) filtered = filter(local);
        return new Json.Obj()
                .put("schemaVersion", 1)
                .put("app", "Lark")
                .put("larkVersion", Settings.VERSION)
                .put("engine", engine)
                .put("settings", filtered);
    }

    /** Settings from a downloaded gist that may be applied locally. */
    static Json.Obj applicable(Json.Obj remote) {
        if (remote == null) return new Json.Obj();
        try {
            Json.Obj res = RustBridge.get().callAccountRpc("account.gistApply", new Json.Obj().put("payload", remote), 10);
            if (res.bool("ok") && res.obj("settings") != null) return filter(res.obj("settings"));
        } catch (Exception ignored) {
            // fall through
        }
        return filter(remote.obj("settings"));
    }

    /** Last-line guard: true if the serialized gist would contain any stored credential value. */
    static boolean leaksCredential(String serialized, Settings s) {
        for (String secret : new String[]{s.githubToken, s.githubRefreshToken, s.githubClientSecret, s.githubClientId}) {
            if (secret != null && secret.length() >= 6 && serialized.contains(secret)) return true;
        }
        return looksSecret(serialized);
    }
}
