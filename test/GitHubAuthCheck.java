package lark;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.Set;

/** State failures must be rejected before any network token exchange. */
public final class GitHubAuthCheck {
    public static void main(String[] args) throws Exception {
        Path tmp = Files.createTempDirectory("lark-gh-auth-");
        GitHub github = new GitHub(Settings.loadFrom(tmp.resolve("settings.json")));
        String url = github.beginLogin("http://127.0.0.1:8767", true).str("url");
        String state = url.substring(url.lastIndexOf("state=") + 6);
        String manifest = github.beginPage(state);
        check(manifest.contains("&quot;hook_attributes&quot;:{&quot;url&quot;:&quot;https://lark.rocks/&quot;,&quot;active&quot;:false}"));
        check(manifest.contains("/api/github/begin.js"));
        check(manifest.contains("127.0.0.1:8767/api/github/oauth"));
        check(manifest.contains("127.0.0.1:43123/api/github/oauth"));
        checkUniqueCallbacks(manifest, "http://127.0.0.1:8767/api/github/oauth");
        check(github.oauthPage("unused", "wrong", "", "").contains("Sign-in expired"));
        check(github.oauthPage("unused", "", "", "").contains("Sign-in expired"));
        check(github.oauthPage("", state, "access_denied", "Cancelled").contains("Not signed in"));
        check(github.oauthPage("unused", state, "", "").contains("Sign-in expired"));

        // Non-default runtime port must never emit duplicate callback_urls (which triggers GitHub 500 on conversion)
        Settings customPortSettings = Settings.loadFrom(tmp.resolve("settings-43199.json"));
        GitHub customPortGh = new GitHub(customPortSettings);
        String url43199 = customPortGh.beginLogin("http://127.0.0.1:43199", true).str("url");
        String state43199 = url43199.substring(url43199.lastIndexOf("state=") + 6);
        String manifest43199 = customPortGh.beginPage(state43199);
        checkUniqueCallbacks(manifest43199, "http://127.0.0.1:43199/api/github/oauth");

        // Re-running beginLogin on a non-standard port resets mismatched App origin cleanly
        Settings s = Settings.loadFrom(tmp.resolve("settings-port.json"));
        s.githubClientId = "cid_123";
        s.githubClientSecret = "sec_123";
        s.githubAppSlug = "lark-test";
        s.githubAppOrigin = "http://127.0.0.1:9999";
        GitHub portCheck = new GitHub(s);
        String resetUrl = portCheck.beginLogin("http://127.0.0.1:45555").str("url");
        check(resetUrl.startsWith("http://127.0.0.1:45555/api/github/begin?state="));
        check(s.githubClientId.isBlank());
        s.githubToken = "ghu_example_oauth_token";
        s.githubLogin = "octocat";
        Json.Obj out = portCheck.signOut();
        check(out.write().contains("\"ok\":true"));
        check("".equals(out.str("login")));
        check(s.githubToken.isEmpty());
        check(s.githubLogin.isEmpty());
        System.out.println("GitHub state checks passed");
    }
    private static void checkUniqueCallbacks(String pageHtml, String expectedPrimary) {
        String marker = "name=\"manifest\" value=\"";
        int start = pageHtml.indexOf(marker);
        check(start >= 0);
        start += marker.length();
        int end = pageHtml.indexOf("\"", start);
        check(end > start);
        String rawJson = pageHtml.substring(start, end)
                .replace("&quot;", "\"")
                .replace("&gt;", ">")
                .replace("&lt;", "<")
                .replace("&amp;", "&");
        Json.Obj obj = (Json.Obj) Json.parse(rawJson);
        Json.Arr callbacks = (Json.Arr) obj.get("callback_urls");
        check(callbacks != null && callbacks.size() >= 1);
        check(expectedPrimary.equals(((Json.Str) callbacks.get(0)).write().replace("\"", "")));
        Set<String> seen = new HashSet<>();
        for (Json.Value v : callbacks.values()) {
            check(seen.add(v.write()));
        }
    }
    private static void check(boolean result) {
        if (!result) throw new AssertionError("Authentication state regression");
    }
}
