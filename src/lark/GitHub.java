package lark;

import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;

/** Pushes and pulls a project through the GitHub API. Git itself is not required. */
public final class GitHub {
    private final Settings settings;
    private final URI apiBase;
    private volatile HttpClient http;

    private final SecureRandom random = new SecureRandom();
    private volatile int generation;
    private String pendingState = "";
    private String pendingBase = "";
    private String lastConvertedState = "";
    private long pendingUntil;
    private boolean expectInstall;

    public GitHub(Settings settings) {
        this.settings = settings;
        this.apiBase = URI.create("https://api.github.com");
    }

    // Local test server only; production endpoints cannot be configured by a project.
    GitHub(Settings settings, URI localTestServer) {
        if (!"http".equals(localTestServer.getScheme()) || !"127.0.0.1".equals(localTestServer.getHost()))
            throw new IllegalArgumentException("Test endpoint must be loopback HTTP");
        this.settings = settings;
        this.apiBase = localTestServer;
    }

    private HttpClient http() {
        HttpClient client = http;
        if (client != null) return client;
        synchronized (this) {
            if (http == null) {
                http = HttpClient.newBuilder()
                        .connectTimeout(Duration.ofSeconds(15))
                        .followRedirects(HttpClient.Redirect.NORMAL)
                        .build();
            }
            return http;
        }
    }

    public synchronized Json.Obj signOut() {
        pendingState = "";
        pendingUntil = 0;
        settings.clearGithubSession();
        settings.save();
        avatarCache.clear();
        lastSyncProblem = "";
        generation++;
        return new Json.Obj().put("ok", true).put("login", "");
    }

    public void storeOAuthTokens(String accessToken, String refreshToken, long expiresInSeconds) {
        accessToken = cleanToken(accessToken);
        if (accessToken.isBlank()) throw new RequestFail(401, "GitHub didn't return an access token.");
        settings.githubToken = accessToken;
        settings.githubRefreshToken = refreshToken == null ? "" : refreshToken.trim();
        if (expiresInSeconds > 0) {
            settings.githubTokenExpiresAt = System.currentTimeMillis() + Math.max(60, expiresInSeconds - 120) * 1000L;
        } else {
            settings.githubTokenExpiresAt = 0;
        }
        Api user = call(accessToken, "GET", "/user", null);
        if (user.status == 401 || user.status == 403) {
            settings.clearGithubSession();
            settings.save();
            throw new RequestFail(401, explainRejectedToken(accessToken, user));
        }
        expectOk(accessToken, user);
        String login = user.obj == null ? "" : user.obj.str("login", "");
        if (login.isBlank()) throw new RequestFail(502, "GitHub didn't return an account name.");
        if (settings.githubLogin != null && !settings.githubLogin.isBlank() && !settings.githubLogin.equalsIgnoreCase(login)) {
            // A different GitHub account: never reuse the previous account's gist or friends.
            settings.githubSyncGistId = "";
            settings.githubSyncAt = 0;
            settings.githubFriends = "";
        }
        settings.githubLogin = login;
        settings.save();
        cacheAvatar(login, user.obj == null ? "" : user.obj.str("avatar_url", ""));
        generation++;
    }

    public synchronized Json.Obj beginLogin(String base) {
        return beginLogin(base, false);
    }

    public synchronized Json.Obj beginLogin(String base, boolean resetApp) {
        if (resetApp || (!settings.githubClientId.isBlank()
                && settings.githubAppOrigin != null
                && !settings.githubAppOrigin.isBlank()
                && !supportsCallbackBase(settings.githubAppOrigin, base))) {
            settings.clearGithubApp();
            settings.save();
        }
        String state = newState();
        pendingState = state;
        pendingBase = base;
        pendingUntil = System.currentTimeMillis() + 15 * 60_000L;
        expectInstall = false;
        String url;
        if (settings.githubClientId == null || settings.githubClientId.isBlank()) {
            url = base + "/api/github/begin?state=" + enc(state);
        } else {
            url = authorizeUrl(base, state);
        }
        return new Json.Obj().put("ok", true).put("url", url).put("generation", generation);
    }

    private static boolean supportsCallbackBase(String appOrigin, String activeBase) {
        if (activeBase == null || activeBase.isBlank()) return true;
        if (activeBase.equals(appOrigin)) return true;
        return ("http://127.0.0.1:" + Instance.defaultPort()).equals(activeBase)
                || "http://127.0.0.1:43123".equals(activeBase)
                || "http://127.0.0.1:43124".equals(activeBase)
                || "http://127.0.0.1:8767".equals(activeBase);
    }

    public Json.Obj status() {
        boolean tokenSet = settings.githubToken != null && !settings.githubToken.isBlank();
        String installUrl = "";
        if (settings.githubAppSlug != null && settings.githubAppSlug.matches("[A-Za-z0-9-]{1,80}")) {
            installUrl = "https://github.com/apps/" + settings.githubAppSlug + "/installations/new";
        }
        return new Json.Obj()
                .put("ok", true)
                .put("tokenSet", tokenSet)
                .put("login", settings.githubLogin == null ? "" : settings.githubLogin)
                .put("generation", generation)
                .put("hasApp", settings.githubClientId != null && !settings.githubClientId.isBlank())
                .put("installUrl", installUrl);
    }

    public synchronized String beginPage(String state) {
        if (!fresh(state)) return page("Sign-in expired", "<p>Close this window and click Sign in with GitHub again.</p>");
        String appName = "Lark IDE " + state.substring(0, Math.min(10, state.length()));
        LinkedHashSet<String> callbackSet = new LinkedHashSet<>();
        callbackSet.add(pendingBase + "/api/github/oauth");
        callbackSet.add("http://127.0.0.1:" + Instance.defaultPort() + "/api/github/oauth");
        callbackSet.add("http://127.0.0.1:43123/api/github/oauth");
        callbackSet.add("http://127.0.0.1:43124/api/github/oauth");
        callbackSet.add("http://127.0.0.1:8767/api/github/oauth");
        Json.Arr callbacks = new Json.Arr();
        for (String cb : callbackSet) {
            callbacks.add(cb);
        }
        Json.Obj manifest = new Json.Obj()
                .put("name", appName)
                .put("url", pendingBase + "/")
                .put("description", "Lark edits Java on this computer and clones repositories you choose.")
                .put("redirect_url", pendingBase + "/api/github/created/" + state)
                .put("callback_urls", callbacks)
                .put("public", false)
                .put("request_oauth_on_install", true)
                .put("default_events", new Json.Arr())
                .put("default_permissions", new Json.Obj().put("contents", "write").put("metadata", "read").put("gists", "write"))
                .put("hook_attributes", new Json.Obj().put("url", "https://lark.rocks/").put("active", false));
        return """
                <!DOCTYPE html>
                <html lang="en"><head><meta charset="utf-8"><title>Continue on GitHub</title>
                <style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#12110f;color:#f3eee4;font-family:Inter,Segoe UI,sans-serif}
                main{width:min(460px,calc(100% - 32px));background:#1c1a17;border:1px solid #322e28;border-radius:16px;padding:24px}
                h1{font-family:Georgia,serif;font-weight:500;font-size:32px;margin:0 0 8px}
                p{color:#a3988a;line-height:1.5}button{background:#e3a45a;color:#2a1c0c;border:0;border-radius:10px;padding:12px 16px;font-weight:700;cursor:pointer}</style>
                </head><body><main>
                <h1>Connecting to GitHub…</h1>
                <p>Redirecting you to GitHub to connect your account. Choose the repositories you want Lark to access. Lark never sees your GitHub password.</p>
                <form id="gh-manifest-form" method="post" action="https://github.com/settings/apps/new">
                <input type="hidden" name="manifest" value="__MANIFEST__">
                <button type="submit">Continue to GitHub</button>
                </form></main>
                <script src="/api/github/begin.js" defer></script>
                </body></html>
                """.replace("__MANIFEST__", esc(manifest.write()));
    }

    public synchronized String createdPage(String state, String code) {
        if (!fresh(state)) return page("Sign-in expired", "<p>Close this window and click Sign in with GitHub again.</p>");
        if (state.equals(lastConvertedState)
                && settings.githubClientId != null && !settings.githubClientId.isBlank()
                && settings.githubAppSlug != null && settings.githubAppSlug.matches("[A-Za-z0-9-]{1,80}")) {
            String install = "https://github.com/apps/" + settings.githubAppSlug + "/installations/new?state=" + enc(state);
            return page("Choose your repositories", """
                    <meta http-equiv="refresh" content="0;url=%1$s">
                    <p>Opening GitHub repository authorization… Choose the repositories you want Lark to access.</p>
                    <p><a id="gh-continue-link" href="%1$s">Continue to GitHub</a></p>
                    <script src="/api/github/begin.js" defer></script>
                    """.formatted(esc(install)));
        }
        if (code == null || code.isBlank()) {
            return page("GitHub didn't finish", "<p>Close this window and click Sign in with GitHub again.</p>");
        }
        Api created = postAbsolute("https://api.github.com/app-manifests/" + enc(code) + "/conversions", null, "application/vnd.github+json");
        if (created.status < 200 || created.status >= 300 || created.obj == null) {
            String detail = githubMessage(created);
            String extra = created.status >= 500
                    ? " Close this window and click Sign in with GitHub to try again."
                    : "";
            return page("GitHub didn't add Lark", "<p>" + esc(detail + extra) + "</p>");
        }
        String clientId = created.obj.str("client_id", "");
        String secret = created.obj.str("client_secret", "");
        String slug = created.obj.str("slug", "");
        if (clientId.isBlank() || secret.isBlank() || !slug.matches("[A-Za-z0-9-]{1,80}")) {
            return page("GitHub didn't add Lark", "<p>The response was missing the app details. Close this window and try again.</p>");
        }
        settings.githubClientId = clientId;
        settings.githubClientSecret = secret;
        settings.githubAppSlug = slug;
        settings.githubAppOrigin = pendingBase == null ? "" : pendingBase;
        settings.save();
        lastConvertedState = state;
        expectInstall = true;
        String install = "https://github.com/apps/" + slug + "/installations/new?state=" + enc(state);
        return page("Choose your repositories", """
                <meta http-equiv="refresh" content="0;url=%1$s">
                <p>Opening GitHub repository authorization… Choose the repositories you want Lark to access.</p>
                <p><a id="gh-continue-link" href="%1$s">Continue to GitHub</a></p>
                <script src="/api/github/begin.js" defer></script>
                """.formatted(esc(install)));
    }

    public synchronized String oauthPage(String code, String state, String error, String description) {
        if (!fresh(state)) return page("Sign-in expired", "<p>Close this window and click Sign in with GitHub again.</p>");
        if (error != null && !error.isBlank()) {
            pendingState = "";
            String extra = "";
            if (settings.githubAppSlug != null && settings.githubAppSlug.matches("[A-Za-z0-9-]{1,80}")) {
                extra = "<p><a href=\"https://github.com/apps/" + settings.githubAppSlug
                        + "/installations/new\">Choose repositories on GitHub</a></p>";
            }
            String why = description == null || description.isBlank() ? "Authorization was cancelled." : description;
            return page("Not signed in", "<p>" + esc(why) + "</p>" + extra);
        }
        if (code == null || code.isBlank()) {
            return page("GitHub didn't finish", "<p>Close this window and click Sign in with GitHub again.</p>");
        }
        pendingState = "";
        Json.Obj body = new Json.Obj()
                .put("client_id", settings.githubClientId)
                .put("client_secret", settings.githubClientSecret)
                .put("code", code)
                .put("redirect_uri", pendingBase + "/api/github/oauth");
        Api token = postAbsolute("https://github.com/login/oauth/access_token", body.write(), "application/json");
        if (token.obj == null || token.obj.str("access_token") == null) {
            return page("GitHub didn't authorize Lark", "<p>" + esc(githubMessage(token)) + "</p>");
        }
        try {
            applyTokenResponse(token.obj);
            expectInstall = false;
            pendingState = "";
            String login = settings.githubLogin == null ? "" : settings.githubLogin;
            return page("Signed in", """
                    <p>Lark is connected as @%s. Returning to Lark…</p>
                    <script src="/api/github/done.js" defer></script>
                    """.formatted(esc(login)));
        } catch (RequestFail e) {
            return page("GitHub didn't authorize Lark", "<p>" + esc(e.getMessage()) + "</p>");
        }
    }

    private void applyTokenResponse(Json.Obj body) {
        String access = body.str("access_token", "");
        String refresh = body.str("refresh_token", "");
        long expires = body.longVal("expires_in");
        if (expires <= 0) {
            String raw = body.str("expires_in", "");
            if (!raw.isBlank()) {
                try { expires = Long.parseLong(raw.trim()); } catch (NumberFormatException ignored) { expires = 0; }
            }
        }
        storeOAuthTokens(access, refresh, expires);
    }

    private synchronized void refreshAccessToken() {
        if (settings.githubRefreshToken == null || settings.githubRefreshToken.isBlank()) {
            throw new RequestFail(401, "Your GitHub sign-in expired. Open GitHub in Lark and connect again.");
        }
        if (settings.githubClientId == null || settings.githubClientId.isBlank()
                || settings.githubClientSecret == null || settings.githubClientSecret.isBlank()) {
            throw new RequestFail(401, "Your GitHub sign-in expired. Open GitHub in Lark and connect again.");
        }
        Json.Obj body = new Json.Obj()
                .put("client_id", settings.githubClientId)
                .put("client_secret", settings.githubClientSecret)
                .put("grant_type", "refresh_token")
                .put("refresh_token", settings.githubRefreshToken);
        Api token = postAbsolute("https://github.com/login/oauth/access_token", body.write(), "application/json");
        if (token.obj == null || token.obj.str("access_token") == null) {
            settings.clearGithubSession();
            settings.save();
            generation++;
            throw new RequestFail(401, "GitHub needs you to connect again. Your last sign-in expired.");
        }
        applyTokenResponse(token.obj);
    }

    private String authorizeUrl(String base, String state) {
        return "https://github.com/login/oauth/authorize?client_id=" + enc(settings.githubClientId)
                + "&redirect_uri=" + enc(base + "/api/github/oauth")
                + "&state=" + enc(state);
    }

    private boolean fresh(String state) {
        return state != null && !state.isBlank() && state.equals(pendingState) && System.currentTimeMillis() <= pendingUntil;
    }

    private String newState() {
        byte[] bytes = new byte[16];
        random.nextBytes(bytes);
        StringBuilder out = new StringBuilder();
        for (byte b : bytes) out.append(String.format("%02x", b));
        return out.toString();
    }

    public Json.Obj repos() {
        String token = requireToken();
        Json.Arr repos = new Json.Arr();
        for (int page = 1; page <= 5; page++) {
            Api res = call(token, "GET", "/user/repos?per_page=100&page=" + page
                    + "&sort=updated&affiliation=owner,collaborator,organization_member", null);
            expectOk(token, res);
            int count = 0;
            if (res.array != null) {
                for (Json.Value value : res.array.values()) {
                    if (!(value instanceof Json.Obj repo)) continue;
                    count++;
                    String full = repo.str("full_name", "");
                    int slash = full.indexOf('/');
                    if (slash <= 0) continue;
                    repos.add(new Json.Obj()
                            .put("owner", full.substring(0, slash))
                            .put("name", full.substring(slash + 1))
                            .put("fullName", full)
                            .put("private", repo.bool("private"))
                            .put("defaultBranch", repo.str("default_branch", "main")));
                }
            }
            if (count < 100) break;
        }
        return new Json.Obj().put("ok", true).put("repos", repos);
    }

    public Json.Obj push(Projects projects, String projectId, String owner, String repo,
                         String branch, String message, boolean create, String description, boolean privateRepo) {
        return push(projects, projectId, owner, repo, branch, message, create, description, privateRepo, stage -> {});
    }

    Json.Obj push(Projects projects, String projectId, String owner, String repo,
                  String branch, String message, boolean create, String description, boolean privateRepo,
                  java.util.function.Consumer<String> progress) {
        progress.accept("Checking the project and GitHub account...");
        String token = requireToken();
        owner = checkName(owner, "owner");
        repo = checkName(repo, "repository");
        branch = checkBranch(branch);
        if (message == null || message.isBlank()) message = "Update from Lark";
        if (message.length() > 400) message = message.substring(0, 400);

        List<Projects.PublishFile> files = projects.publishFiles(projectId);
        if (files.isEmpty()) throw new RequestFail(400, "There's nothing to push yet.");

        String repoPath = "/repos/" + enc(owner) + "/" + enc(repo);
        Api repoInfo = call(token, "GET", repoPath, null);
        if (create && repoInfo.status >= 200 && repoInfo.status < 300)
            throw new RequestFail(409, "A repository with that name already exists. Select it explicitly to push.");
        if (repoInfo.status == 404) {
            if (!create) {
                throw new RequestFail(404, "No repository " + owner + "/" + repo
                        + ". Check the box to create it, or create it on GitHub first.");
            }
            progress.accept("Creating the repository...");
            createRepo(token, owner, repo, description, privateRepo);
            repoInfo = call(token, "GET", repoPath, null);
        }
        expectOk(token, repoInfo);
        String defaultBranch = repoInfo.obj.str("default_branch", "main");
        if (create) branch = checkBranch(defaultBranch);

        progress.accept("Checking the repository history...");
        Api ref = call(token, "GET", repoPath + "/git/ref/heads/" + branchPath(branch), null);
        String parent = null;
        String baseTree = null;
        boolean empty = ref.status == 409 || messageHas(ref, "empty");
        if (!empty && ref.status == 404) {
            Api refs = call(token, "GET", repoPath + "/git/refs", null);
            empty = refs.status == 409 || messageHas(refs, "empty");
        }
        if (empty) {
            // GitHub cannot create a Git reference in an empty repository. Its
            // Contents API creates the initial commit and default branch safely.
            progress.accept("Starting the repository's first commit...");
            Projects.PublishFile first = files.get(0);
            Json.Obj initial = new Json.Obj().put("message", message)
                    .put("content", Base64.getEncoder().encodeToString(first.content()));
            expectOk(token, call(token, "PUT", repoPath + "/contents/" + branchPath(first.path()), initial.write()));
            branch = checkBranch(defaultBranch);
            ref = call(token, "GET", repoPath + "/git/ref/heads/" + branchPath(branch), null);
            empty = false;
        }
        if (ref.status == 200 && ref.obj != null) {
            Json.Obj object = ref.obj.obj("object");
            parent = object == null ? null : object.str("sha");
            if (parent == null) throw new RequestFail(502, "GitHub didn't return the current commit.");
            Api commit = call(token, "GET", repoPath + "/git/commits/" + enc(parent), null);
            expectOk(token, commit);
            Json.Obj tree = commit.obj.obj("tree");
            baseTree = tree == null ? null : tree.str("sha");
        } else if (!empty) {
            if (ref.status == 404) {
                throw new RequestFail(404, "The branch " + branch + " isn't on " + owner + "/" + repo
                        + ". The default branch is " + defaultBranch + ".");
            }
            expectOk(token, ref);
        }

        progress.accept("Preparing " + files.size() + " project files...");
        Json.Arr treeEntries = new Json.Arr();
        for (Projects.PublishFile file : files) {
            Json.Obj item = new Json.Obj().put("path", file.path()).put("mode", "100644").put("type", "blob");
            String text = null;
            try {
                text = StandardCharsets.UTF_8.newDecoder().decode(java.nio.ByteBuffer.wrap(file.content())).toString();
                if (text.indexOf('\0') >= 0) text = null;
            } catch (java.nio.charset.CharacterCodingException ignored) { /* Binary data requires a blob. */ }
            if (text != null) item.put("content", text);
            else {
                progress.accept("Uploading " + file.path() + "...");
                Json.Obj blobBody = new Json.Obj().put("encoding", "base64")
                        .put("content", Base64.getEncoder().encodeToString(file.content()));
                Api blob = call(token, "POST", repoPath + "/git/blobs", blobBody.write());
                expectOk(token, blob);
                String blobSha = blob.obj == null ? "" : blob.obj.str("sha", "");
                if (blobSha.isBlank()) throw new RequestFail(502, "GitHub didn't return the uploaded file identity.");
                item.put("sha", blobSha);
            }
            treeEntries.add(item);
        }
        Json.Obj treeBody = new Json.Obj().put("tree", treeEntries);
        if (baseTree != null) treeBody.put("base_tree", baseTree);
        Api treeRes = call(token, "POST", repoPath + "/git/trees", treeBody.write());
        expectOk(token, treeRes);
        String treeSha = treeRes.obj.str("sha");
        if (treeSha == null) throw new RequestFail(502, "GitHub didn't return a tree.");

        progress.accept("Creating the commit...");
        Json.Arr parents = new Json.Arr();
        if (parent != null) parents.add(parent);
        Json.Obj commitBody = new Json.Obj()
                .put("message", message)
                .put("tree", treeSha)
                .put("parents", parents);
        Api commitRes = call(token, "POST", repoPath + "/git/commits", commitBody.write());
        expectOk(token, commitRes);
        String sha = commitRes.obj.str("sha");
        String url = commitRes.obj.str("html_url");
        if (sha == null) throw new RequestFail(502, "GitHub didn't return a commit.");

        progress.accept("Updating the branch...");
        if (parent == null) {
            Json.Obj refBody = new Json.Obj().put("ref", "refs/heads/" + branch).put("sha", sha);
            expectOk(token, call(token, "POST", repoPath + "/git/refs", refBody.write()));
        } else {
            Api patched = call(token, "PATCH", repoPath + "/git/refs/heads/" + branchPath(branch),
                    new Json.Obj().put("sha", sha).write());
            if (patched.status == 422) {
                throw new RequestFail(409, "The branch moved while Lark was pushing. Try again.");
            }
            expectOk(token, patched);
        }
        if (url == null || url.isBlank()) url = "https://github.com/" + owner + "/" + repo + "/commit/" + sha;
        String localNote = "";
        if ("https".equals(apiBase.getScheme()) && "api.github.com".equals(apiBase.getHost())) {
            try {
                progress.accept("Connecting the local Git repository...");
                localNote = LocalGitLink.attach(projects.projectDir(projectId),
                        "https://github.com/" + owner + "/" + repo + ".git", branch, sha, token);
            } catch (RequestFail cancelled) {
                localNote = "The project was published; local Git setup was cancelled.";
            }
        }
        return new Json.Obj().put("ok", true).put("url", url).put("sha", sha).put("files", files.size()).put("branch", branch).put("localNote", localNote);
    }

    public Json.Obj pull(Projects projects, String owner, String repo, String branch) {
        return pull(projects, owner, repo, branch, "");
    }

    static final String GIT_NEEDED_NOTE =
            "Cloned without Git history because Git isn't installed (or Lark's Git helper is missing). "
            + "Pull, Changed files and Switch branch need Git. Install Git from https://git-scm.com/downloads, then clone again into a new folder.";

    /**
     * 5.0.1: clone with a real {@code git clone} through lark-git so the project has a .git folder
     * and Pull, Changed files and Switch branch work. Falls back to the GitHub API download (with a
     * note) when Git or the helper is missing.
     */
    public Json.Obj pull(Projects projects, String owner, String repo, String branch, String name) {
        requireToken();
        owner = checkName(owner, "owner");
        repo = checkName(repo, "repository");
        branch = checkBranch(branch);
        String target = name == null || name.isBlank() ? repo : name.trim();
        if (projects.nameTaken(target)) {
            throw new RequestFail(409, "A folder with this name already exists. Open it or pick a new name.");
        }
        String fallbackNote = GIT_NEEDED_NOTE;
        if (LarkGit.find() != null) {
            Path dir = projects.root().resolve(projects.cloneId(target));
            Json.Obj res;
            try {
                Files.createDirectories(projects.root());
                res = LarkGit.call("clone", projects.root(), new Json.Obj()
                        .put("url", "https://github.com/" + owner + "/" + repo + ".git")
                        .put("branch", branch)
                        .put("target", dir.toAbsolutePath().normalize().toString())
                        .put("token", tokenForGit()), 600);
            } catch (RequestFail helperFailed) {
                if (helperFailed.status != 503) throw helperFailed;
                res = null;
            } catch (IOException io) {
                res = null;
            }
            if (res != null) {
                String code = res.str("code", "");
                if (res.bool("ok") && Files.isDirectory(dir.resolve(".git"))) {
                    String id = projects.adoptClonedFolder(target);
                    return new Json.Obj().put("ok", true).put("id", id)
                            .put("files", res.longVal("files")).put("git", true);
                }
                switch (code) {
                    case "exists" -> throw new RequestFail(409, "A folder with this name already exists. Open it or pick a new name.");
                    case "auth" -> throw new RequestFail(401, "GitHub didn't accept your sign-in for this repository. Click Sign in again, or check that you can see it.");
                    case "no-remote-branch" -> throw new RequestFail(404, "Couldn't find " + owner + "/" + repo + " on branch " + branch + ".");
                    case "git-missing", "git-too-old" -> fallbackNote = GIT_NEEDED_NOTE;
                    case "bad-request" -> { if (!"Unknown request.".equals(res.str("message", ""))) throw new RequestFail(400, res.str("message", "Lark couldn't clone that repository.")); fallbackNote = GIT_NEEDED_NOTE; }
                    default -> throw new RequestFail(502, res.str("message", "Git couldn't clone this repository."));
                }
            }
        }
        return pullViaApi(projects, owner, repo, branch, name).put("git", false).put("note", fallbackNote);
    }

    /** Old behaviour: download text files through the GitHub API (no .git folder). */
    private Json.Obj pullViaApi(Projects projects, String owner, String repo, String branch, String name) {
        String token = requireToken();
        owner = checkName(owner, "owner");
        repo = checkName(repo, "repository");
        branch = checkBranch(branch);
        String target = name == null || name.isBlank() ? repo : name.trim();
        // Check before downloading anything, so a repeated clone gets a clear choice instead
        // of silently landing in "repo-2".
        if (projects.nameTaken(target)) {
            throw new RequestFail(409, "A folder with this name already exists. Open it or pick a new name.");
        }
        String repoPath = "/repos/" + enc(owner) + "/" + enc(repo);
        Api tree = call(token, "GET", repoPath + "/git/trees/" + branchPath(branch) + "?recursive=1", null);
        if (tree.status == 404 || tree.status == 409) {
            throw new RequestFail(404, "Couldn't find " + owner + "/" + repo + " on branch " + branch + ".");
        }
        expectOk(token, tree);
        if (tree.obj.bool("truncated")) {
            throw new RequestFail(400, "That repository is too big for Lark to pull in one pass.");
        }
        Json.Arr entries = tree.obj.arr("tree");
        if (entries == null) throw new RequestFail(502, "GitHub didn't return a file tree.");

        List<Projects.TextFile> files = new ArrayList<>();
        for (Json.Value value : entries.values()) {
            if (!(value instanceof Json.Obj entry)) continue;
            if (!"blob".equals(entry.str("type"))) continue;
            String path = entry.str("path", "");
            if (path.isBlank() || Projects.skip(path) || !textPath(path)) continue;
            if (entry.longVal("size") > 400_000) continue;
            String sha = entry.str("sha");
            if (sha == null) continue;
            Api blob = call(token, "GET", repoPath + "/git/blobs/" + enc(sha), null);
            expectOk(token, blob);
            String encoded = blob.obj.str("content", "");
            byte[] data;
            try {
                data = Base64.getMimeDecoder().decode(encoded);
            } catch (IllegalArgumentException e) {
                continue;
            }
            if (!Projects.isUtf8(data)) continue;
            try {
                Projects.checkRelative(path);
            } catch (RequestFail ignored) {
                continue;
            }
            files.add(new Projects.TextFile(path, new String(data, StandardCharsets.UTF_8)));
            if (files.size() > 200) throw new RequestFail(400, "That repository has too many text files for Lark.");
        }
        if (files.isEmpty()) throw new RequestFail(400, "That repository didn't have any text files Lark can open.");
        String id = projects.importFiles(target, files);
        return new Json.Obj().put("ok", true).put("id", id).put("files", files.size());
    }

    private void createRepo(String token, String owner, String repo, String description, boolean privateRepo) {
        if (description == null) description = "";
        if (description.length() > 350) throw new RequestFail(400, "Repository description is too long.");
        Json.Obj body = new Json.Obj()
                .put("name", repo)
                .put("private", privateRepo)
                .put("auto_init", false)
                .put("description", description);
        String login = settings.githubLogin == null ? "" : settings.githubLogin;
        String path = owner.equalsIgnoreCase(login) || login.isBlank()
                ? "/user/repos"
                : "/orgs/" + enc(owner) + "/repos";
        Api res = call(token, "POST", path, body.write());
        if ((res.status == 404 || res.status == 403) && path.startsWith("/user/")) {
            res = call(token, "POST", "/orgs/" + enc(owner) + "/repos", body.write());
        }
        expectOk(token, res);
    }

    private Api postAbsolute(String url, String json, String accept) {
        try {
            HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create(url))
                    .timeout(Duration.ofSeconds(45))
                    .header("Accept", accept)
                    .header("User-Agent", "Lark-IDE/" + Settings.VERSION);
            if (url.startsWith("https://api.github.com/")) {
                builder.header("X-GitHub-Api-Version", "2022-11-28");
            }
            if (json == null) builder.POST(HttpRequest.BodyPublishers.noBody());
            else {
                builder.header("Content-Type", "application/json");
                builder.POST(HttpRequest.BodyPublishers.ofString(json));
            }
            HttpResponse<String> response = http().send(builder.build(), HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() >= 500 && url.contains("/app-manifests/")) {
                System.err.println("[Lark GitHub] App manifest conversion failed: HTTP " + response.statusCode());
            }
            return Api.parse(response.statusCode(), response.body());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new RequestFail(502, "The GitHub request was interrupted.");
        } catch (IOException e) {
            throw new RequestFail(502, "Couldn't reach GitHub.");
        }
    }

    private static String githubMessage(Api res) {
        if (res == null) return "GitHub didn't answer.";
        if (res.obj != null) {
            String description = res.obj.str("error_description");
            if (description != null && !description.isBlank()) return description;
            String message = res.obj.str("message");
            if (message != null && !message.isBlank()) return message;
            String error = res.obj.str("error");
            if (error != null && !error.isBlank()) return error;
        }
        return "GitHub returned " + res.status + ".";
    }

    private static String page(String title, String body) {
        return """
                <!DOCTYPE html>
                <html lang="en"><head><meta charset="utf-8"><title>__TITLE__</title>
                <style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#12110f;color:#f3eee4;font-family:Inter,Segoe UI,sans-serif}
                main{width:min(460px,calc(100% - 32px));background:#1c1a17;border:1px solid #322e28;border-radius:16px;padding:24px}
                h1{font-family:Georgia,serif;font-weight:500;font-size:32px;margin:0 0 8px}p,a{line-height:1.5}p{color:#a3988a}a{color:#e3a45a}</style>
                </head><body><main><h1>__TITLE__</h1>__BODY__</main></body></html>
                """.replace("__TITLE__", esc(title)).replace("__BODY__", body);
    }

    private static String esc(String value) {
        if (value == null) return "";
        return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;");
    }

    private Api call(String token, String method, String path, String body) {
        Api first = callOnce(token, method, path, body);
        if (first.status != 401 && first.status != 403) return first;
        if (settings.githubRefreshToken == null || settings.githubRefreshToken.isBlank()) return first;
        if (token == null || !token.equals(settings.githubToken)) return first;
        try {
            refreshAccessToken();
        } catch (RequestFail ignored) {
            return first;
        }
        return callOnce(settings.githubToken, method, path, body);
    }

    private Api callOnce(String token, String method, String path, String body) {
        try {
            HttpRequest.Builder builder = HttpRequest.newBuilder(apiBase.resolve(path))
                    .timeout(Duration.ofSeconds(45))
                    .header("Authorization", "Bearer " + token)
                    .header("Accept", "application/vnd.github+json")
                    .header("User-Agent", "Lark-IDE/" + Settings.VERSION)
                    .header("X-GitHub-Api-Version", "2022-11-28");
            if (body == null) {
                builder.method(method, HttpRequest.BodyPublishers.noBody());
            } else {
                builder.header("Content-Type", "application/json");
                builder.method(method, HttpRequest.BodyPublishers.ofString(body));
            }
            HttpResponse<String> response = http().send(builder.build(), HttpResponse.BodyHandlers.ofString());
            return Api.parse(response.statusCode(), response.body());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new RequestFail(502, "The GitHub request was interrupted.");
        } catch (IOException e) {
            throw new RequestFail(502, "Couldn't reach GitHub.");
        }
    }

    private void expectOk(String token, Api res) {
        if (res.status >= 200 && res.status < 300) return;
        String message = "GitHub returned " + res.status + ".";
        if (res.obj != null && res.obj.str("message") != null) message = res.obj.str("message");
        if (token != null && !token.isBlank() && message.contains(token)) message = message.replace(token, "••••");
        if (res.status == 401 || res.status == 403) {
            message = explainRejectedToken(token, res);
        } else if (message.toLowerCase(Locale.ROOT).contains("resource not accessible")) {
            message = "Lark is signed in to your GitHub account, but doesn't have access to this repository. "
                    + "Re-authorize Lark on GitHub and grant access to the repositories you need.";
        }
        int status = res.status == 401 ? 401 : (res.status >= 400 && res.status < 500 ? 400 : 502);
        throw new RequestFail(status, message);
    }

    /**
     * Token for Rust Git pulls, refreshed if needed. Empty when signed out or when GitHub
     * refused the refresh (the helper then reports that a sign-in is needed).
     */
    String tokenForGit() {
        try {
            ensureFreshToken();
        } catch (RequestFail expired) {
            return "";
        }
        String token = settings.githubToken;
        return token == null ? "" : cleanToken(token);
    }

    private String requireToken() {
        ensureFreshToken();
        if (settings.githubToken == null || settings.githubToken.isBlank()) {
            throw new RequestFail(400, "Connect to GitHub first.");
        }
        return settings.githubToken;
    }

    private synchronized void ensureFreshToken() {
        if (settings.githubToken == null || settings.githubToken.isBlank()) return;
        if (settings.githubTokenExpiresAt <= 0) return;
        if (System.currentTimeMillis() < settings.githubTokenExpiresAt) return;
        refreshAccessToken();
    }

    private static String cleanToken(String token) {
        if (token == null) return "";
        return token.trim().replaceAll("\\s+", "");
    }

    private String explainRejectedToken(String token, Api res) {
        String raw = githubMessage(res).toLowerCase(Locale.ROOT);
        if (raw.contains("bad credentials") || raw.contains("invalid") || raw.contains("expired")
                || raw.contains("requires authentication")) {
            return "Your GitHub sign-in expired. Click Sign in with GitHub to reconnect.";
        }
        if (raw.contains("resource not accessible")) {
            return "GitHub hasn't granted repository access for that repo. Re-authorize Lark with All repositories selected, or manage repo access in GitHub.";
        }
        String message = githubMessage(res);
        if (message.isBlank() || message.startsWith("GitHub returned")) {
            return "GitHub couldn't complete authorization. Click Sign in with GitHub and try again.";
        }
        return message;
    }

    private static boolean messageHas(Api res, String word) {
        if (res.obj == null) return false;
        String message = res.obj.str("message", "");
        return message.toLowerCase(Locale.ROOT).contains(word);
    }

    private static boolean textPath(String path) {
        String lower = path.toLowerCase(Locale.ROOT);
        String base = lower.contains("/") ? lower.substring(lower.lastIndexOf('/') + 1) : lower;
        if (base.equals("readme") || base.equals("license") || base.equals("makefile")) return true;
        return lower.endsWith(".java") || lower.endsWith(".txt") || lower.endsWith(".md")
                || lower.endsWith(".json") || lower.endsWith(".xml") || lower.endsWith(".properties")
                || lower.endsWith(".gradle") || lower.endsWith(".kts") || lower.endsWith(".yml")
                || lower.endsWith(".yaml") || lower.endsWith(".csv") || lower.endsWith(".html")
                || lower.endsWith(".css") || lower.endsWith(".js");
    }

    private static String checkName(String value, String label) {
        if (value == null) throw new RequestFail(400, "Enter the " + label + ".");
        value = value.trim();
        if (!value.matches("[A-Za-z0-9_.-]{1,100}")) {
            throw new RequestFail(400, "The " + label + " can use letters, numbers, dots, dashes, and underscores.");
        }
        return value;
    }

    static String checkBranch(String branch) {
        if (branch == null || branch.isBlank()) branch = "main";
        branch = branch.trim();
        if (branch.startsWith("/") || branch.endsWith("/") || branch.contains("..") || branch.contains("//")) {
            throw new RequestFail(400, "That branch name isn't valid.");
        }
        if (!branch.matches("[A-Za-z0-9_./-]{1,120}")) {
            throw new RequestFail(400, "That branch name isn't valid.");
        }
        return branch;
    }

    private static String enc(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8).replace("+", "%20");
    }

    private static String branchPath(String branch) {
        String[] parts = branch.split("/");
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < parts.length; i++) {
            if (i > 0) out.append('/');
            out.append(enc(parts[i]));
        }
        return out.toString();
    }


    // ---------------------------------------------------------------------------------------------
    // Lark 5.0.1: the Lark Account is your GitHub sign-in. There is no hosted Lark account server.
    // ---------------------------------------------------------------------------------------------

    static final String GIST_PERMISSION_HELP =
            "Settings sync needs permission to create one secret gist (lark-settings.json) on your GitHub account. "
            + "Lark only stores themes and editor preferences there, never tokens, passwords, keys or Share secrets. "
            + "Click \"Reconnect with sync\" to sign in again and allow it.";

    private final java.util.concurrent.ConcurrentHashMap<String, String> avatarCache = new java.util.concurrent.ConcurrentHashMap<>();
    private volatile String lastSyncProblem = "";

    private static boolean validLogin(String login) {
        return login != null && login.matches("[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})");
    }

    /** Profile for the Account panel. The avatar is proxied as a data: URL (the UI's CSP blocks remote images). */
    public Json.Obj accountStatus() {
        boolean tokenSet = settings.githubToken != null && !settings.githubToken.isBlank();
        String login = settings.githubLogin == null ? "" : settings.githubLogin;
        boolean expired = false;
        if (tokenSet && settings.githubTokenExpiresAt > 0 && System.currentTimeMillis() >= settings.githubTokenExpiresAt
                && (settings.githubRefreshToken == null || settings.githubRefreshToken.isBlank())) {
            expired = true;
        }
        Json.Obj out = new Json.Obj()
                .put("ok", true)
                .put("provider", "github")
                .put("devAccountApi", System.getenv("LARK_ACCOUNT_API") != null && !System.getenv("LARK_ACCOUNT_API").isBlank())
                .put("signedIn", tokenSet && validLogin(login) && !expired)
                .put("signInAgain", expired)
                .put("login", login)
                .put("displayName", settings.shareDisplayName == null || settings.shareDisplayName.isBlank() ? login : settings.shareDisplayName)
                .put("bird", settings.shareBird == null ? "" : settings.shareBird)
                .put("profileUrl", validLogin(login) ? "https://github.com/" + login : "")
                .put("avatar", validLogin(login) ? avatarCache.getOrDefault(login.toLowerCase(Locale.ROOT), "") : "")
                .put("syncGist", settings.githubSyncGistId == null ? "" : settings.githubSyncGistId)
                .put("syncAt", settings.githubSyncAt)
                .put("syncProblem", lastSyncProblem)
                .put("syncKeys", LarkAccountSync.ALLOWED.size());
        Json.Arr friends = new Json.Arr();
        for (String f : friendLogins()) {
            friends.add(new Json.Obj().put("login", f)
                    .put("avatar", avatarCache.getOrDefault(f.toLowerCase(Locale.ROOT), ""))
                    .put("profileUrl", "https://github.com/" + f));
        }
        out.put("friends", friends);
        return out;
    }

    /** Refreshes the signed-in profile from GitHub (name and avatar). Expired logins come back as signInAgain. */
    public Json.Obj accountRefresh() {
        String token;
        try {
            token = requireToken();
        } catch (RequestFail fail) {
            return accountStatus().put("signInAgain", settings.githubLogin != null && !settings.githubLogin.isBlank());
        }
        Api user = call(token, "GET", "/user", null);
        if (user.status == 401) {
            return accountStatus().put("signedIn", false).put("signInAgain", true);
        }
        if (user.status >= 200 && user.status < 300 && user.obj != null) {
            String login = user.obj.str("login", "");
            if (validLogin(login)) {
                if (!login.equals(settings.githubLogin)) {
                    settings.githubLogin = login;
                    settings.save();
                }
                cacheAvatar(login, user.obj.str("avatar_url", ""));
            }
        }
        return accountStatus();
    }

    private void cacheAvatar(String login, String url) {
        if (!validLogin(login) || url == null || !url.startsWith("https://avatars.githubusercontent.com/")) return;
        String key = login.toLowerCase(Locale.ROOT);
        if (avatarCache.containsKey(key)) return;
        try {
            String sized = url + (url.contains("?") ? "&" : "?") + "s=96";
            HttpRequest req = HttpRequest.newBuilder(URI.create(sized)).timeout(Duration.ofSeconds(15))
                    .header("User-Agent", "Lark-IDE/" + Settings.VERSION).GET().build();
            HttpResponse<byte[]> res = http().send(req, HttpResponse.BodyHandlers.ofByteArray());
            String type = res.headers().firstValue("Content-Type").orElse("").toLowerCase(Locale.ROOT);
            if (res.statusCode() != 200 || res.body().length > 256 * 1024) return;
            if (!(type.startsWith("image/png") || type.startsWith("image/jpeg") || type.startsWith("image/gif") || type.startsWith("image/webp"))) return;
            String mime = type.split(";")[0].trim();
            avatarCache.put(key, "data:" + mime + ";base64," + java.util.Base64.getEncoder().encodeToString(res.body()));
        } catch (Exception ignored) {
            // The UI falls back to an initial.
        } 
    }

    java.util.List<String> friendLogins() {
        java.util.List<String> out = new java.util.ArrayList<>();
        String raw = settings.githubFriends == null ? "" : settings.githubFriends;
        for (String part : raw.split(",")) {
            String f = part.trim();
            if (validLogin(f) && out.stream().noneMatch(x -> x.equalsIgnoreCase(f))) out.add(f);
        }
        return out;
    }

    /** Adds a friend by GitHub username after confirming the account exists via the public users API. */
    public Json.Obj friendAdd(String rawLogin) {
        String login = rawLogin == null ? "" : rawLogin.trim().replaceFirst("^@", "");
        if (!validLogin(login)) throw new RequestFail(400, "That doesn't look like a GitHub username. Use letters, numbers and single dashes.");
        if (login.equalsIgnoreCase(settings.githubLogin)) throw new RequestFail(400, "That's you! Add someone else's GitHub username.");
        String token = requireToken();
        Api user = call(token, "GET", "/users/" + enc(login), null);
        if (user.status == 404) throw new RequestFail(404, "No GitHub account is called " + login + ".");
        expectOk(token, user);
        String real = user.obj == null ? login : user.obj.str("login", login);
        if (!validLogin(real)) real = login;
        if (real.equalsIgnoreCase(settings.githubLogin)) throw new RequestFail(400, "That's you! Add someone else's GitHub username.");
        java.util.List<String> friends = friendLogins();
        final String finalReal = real;
        if (friends.stream().noneMatch(x -> x.equalsIgnoreCase(finalReal))) friends.add(real);
        if (friends.size() > 200) throw new RequestFail(400, "You can save up to 200 friends.");
        settings.githubFriends = String.join(",", friends);
        settings.save();
        if (user.obj != null) cacheAvatar(real, user.obj.str("avatar_url", ""));
        return accountStatus().put("added", real);
    }

    public Json.Obj friendRemove(String login) {
        java.util.List<String> friends = friendLogins();
        friends.removeIf(x -> x.equalsIgnoreCase(login == null ? "" : login.trim()));
        settings.githubFriends = String.join(",", friends);
        settings.save();
        return accountStatus();
    }

    private RequestFail gistFailure(String token, Api res) {
        String msg = githubMessage(res).toLowerCase(Locale.ROOT);
        if (res.status == 401) {
            return new RequestFail(401, "Your GitHub sign-in expired. Click Sign in again.");
        }
        if (res.status == 403 || res.status == 404 || msg.contains("resource not accessible") || msg.contains("scope")) {
            lastSyncProblem = "gist-permission";
            return new RequestFail(403, GIST_PERMISSION_HELP);
        }
        try {
            expectOk(token, res);
        } catch (RequestFail fail) {
            return fail;
        }
        return new RequestFail(502, "GitHub returned " + res.status + ".");
    }

    /** Finds the lark-settings.json secret gist: the remembered id first, then the user's gist list. */
    private String findSyncGist(String token) {
        String id = settings.githubSyncGistId == null ? "" : settings.githubSyncGistId;
        if (!id.isBlank()) {
            Api one = call(token, "GET", "/gists/" + enc(id), null);
            if (one.status == 200 && one.obj != null && one.obj.obj("files") != null
                    && one.obj.obj("files").obj(LarkAccountSync.GIST_FILE) != null) return id;
            if (one.status == 401 || one.status == 403) throw gistFailure(token, one);
        }
        Api list = call(token, "GET", "/gists?per_page=100", null);
        if (list.status != 200) throw gistFailure(token, list);
        if (list.array != null) {
            for (Json.Value v : list.array.values()) {
                if (!(v instanceof Json.Obj g)) continue;
                Json.Obj files = g.obj("files");
                if (files == null || files.obj(LarkAccountSync.GIST_FILE) == null) continue;
                if (g.bool("public")) continue; // only ever use a secret gist
                String gid = g.str("id", "");
                if (gid.matches("[A-Za-z0-9]{1,64}")) return gid;
            }
        }
        return "";
    }

    /** Uploads the allowlisted preferences to the secret gist (creating it the first time). */
    public Json.Obj syncPush() {
        String token = requireToken();
        Json.Obj payload = LarkAccountSync.payload(settings);
        String content = payload.write();
        if (content.length() > LarkAccountSync.MAX_BYTES) throw new RequestFail(413, "Your settings are too large to sync.");
        if (LarkAccountSync.leaksCredential(content, settings)) {
            throw new RequestFail(500, "Lark stopped the sync because it would have uploaded a secret. Nothing was sent.");
        }
        Json.Obj files = new Json.Obj().put(LarkAccountSync.GIST_FILE, new Json.Obj().put("content", content));
        String id = findSyncGist(token);
        Api res;
        if (id.isBlank()) {
            Json.Obj body = new Json.Obj().put("description", LarkAccountSync.GIST_DESCRIPTION).put("public", false).put("files", files);
            res = call(token, "POST", "/gists", body.write());
        } else {
            Json.Obj body = new Json.Obj().put("description", LarkAccountSync.GIST_DESCRIPTION).put("files", files);
            res = call(token, "PATCH", "/gists/" + enc(id), body.write());
        }
        if (res.status < 200 || res.status >= 300 || res.obj == null) throw gistFailure(token, res);
        String gid = res.obj.str("id", id);
        settings.githubSyncGistId = gid != null && gid.matches("[A-Za-z0-9]{1,64}") ? gid : "";
        settings.githubSyncAt = System.currentTimeMillis();
        settings.save();
        lastSyncProblem = "";
        return accountStatus().put("synced", payload.obj("settings") == null ? 0 : payload.obj("settings").keys().size());
    }

    /** Downloads the gist and applies only allowlisted preferences. */
    public Json.Obj syncPull() {
        String token = requireToken();
        String id = findSyncGist(token);
        if (id.isBlank()) throw new RequestFail(404, "There's no Lark settings backup on GitHub yet. Click Back up settings first.");
        Api res = call(token, "GET", "/gists/" + enc(id), null);
        if (res.status != 200 || res.obj == null) throw gistFailure(token, res);
        Json.Obj file = res.obj.obj("files") == null ? null : res.obj.obj("files").obj(LarkAccountSync.GIST_FILE);
        if (file == null || file.bool("truncated")) throw new RequestFail(413, "The settings backup on GitHub is too large to restore.");
        Json.Obj remote;
        try {
            remote = Json.parseObj(file.str("content", "{}"));
        } catch (RuntimeException bad) {
            throw new RequestFail(422, "The settings backup on GitHub isn't valid Lark settings.");
        }
        Json.Obj apply = LarkAccountSync.applicable(remote);
        synchronized (settings) {
            settings.applyJsonObj(apply, true);
            settings.githubSyncGistId = id;
            settings.githubSyncAt = System.currentTimeMillis();
            settings.save();
        }
        lastSyncProblem = "";
        return accountStatus().put("restored", apply.keys().size());
    }

    private record Api(int status, Json.Obj obj, Json.Arr array) {
        static Api parse(int status, String raw) {
            Json.Obj obj = null;
            Json.Arr array = null;
            if (raw != null && !raw.isBlank()) {
                try {
                    Json.Value value = Json.parse(raw);
                    if (value instanceof Json.Obj o) obj = o;
                    else if (value instanceof Json.Arr a) array = a;
                } catch (RuntimeException ignored) {
                    // Keep the status. The caller reports a plain GitHub error.
                }
            }
            return new Api(status, obj, array);
        }
    }
}
