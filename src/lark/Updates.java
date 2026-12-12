package lark;

import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.PosixFilePermission;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/** Checks a remote update feed and stages a new lark.jar beside the running copy. */
public final class Updates {
    private final Settings settings;
    private volatile HttpClient http;

    public Updates(Settings settings) {
        this.settings = settings;
    }

    private HttpClient http() {
        HttpClient client = http;
        if (client != null) return client;
        synchronized (this) {
            if (http == null) {
                http = HttpClient.newBuilder()
                        .connectTimeout(Duration.ofSeconds(10))
                        .followRedirects(HttpClient.Redirect.NORMAL)
                        .build();
            }
            return http;
        }
    }

    public Json.Obj check() {
        String feed = resolveFeed();
        boolean desktop = Desktop.isDesktop();
        boolean executable = Executable.isExecutable() && !desktop;
        String edition = desktop ? "desktop" : executable ? "executable" : Mobile.isMobile() ? "mobile" : "portable";
        Json.Obj result = new Json.Obj()
                .put("ok", true)
                .put("current", Settings.VERSION)
                .put("feed", feed == null ? "" : feed)
                .put("available", false)
                .put("edition", edition)
                .put("prompt", desktop || executable);
        if (feed == null || feed.isBlank()) {
            return result.put("message", "No update feed is set.");
        }
        try {
            Api remote = get(normalizeFeed(feed));
            if (remote.status < 200 || remote.status >= 300 || remote.obj == null) {
                return result.put("message", "Couldn't read the update feed (" + remote.status + ").");
            }
            FeedInfo info = parseFeed(feed, remote.obj);
            String latest = info.version;
            String notes = info.notes;
            String skipped = settings.skippedUpdate == null ? "" : settings.skippedUpdate;
            boolean newer = compareVersions(latest, Settings.VERSION) > 0;
            // Desktop prompts every launch until updated; Executable soft-skips once.
            boolean skippedThis = newer && latest.equals(skipped) && !desktop;
            String download = info.download;
            result.put("available", newer && !skippedThis)
                    .put("latest", latest)
                    .put("notes", notes)
                    .put("download", download == null ? "" : download)
                    .put("sha256", info.sha256 == null ? "" : info.sha256)
                    .put("skipped", skippedThis)
                    .put("page", info.page == null ? "" : info.page)
                    .put("required", desktop && newer);
            if (!newer) result.put("message", "You're up to date — still on Lark " + Settings.VERSION + ".");
            else if (skippedThis) result.put("message", "Lark " + latest + " is still waiting whenever you want it.");
            else if (desktop) result.put("message", "Lark Desktop " + latest + " is ready. Updating takes a minute.");
            else if (executable) result.put("message", "Lark " + latest + " is ready to download.");
            else result.put("message", "Lark " + latest + " is ready when you are.");
            settings.lastUpdateCheck = System.currentTimeMillis();
            settings.save();
            return result;
        } catch (RequestFail e) {
            return result.put("message", e.getMessage());
        }
    }

    private record FeedInfo(String version, String notes, String download, String page, String sha256) {}

    /** Accepts Lark update.json or a GitHub Releases /latest (or repo) URL. */
    private FeedInfo parseFeed(String feed, Json.Obj obj) {
        if (obj.has("tag_name") || obj.has("assets")) {
            String tag = obj.str("tag_name", obj.str("name", "")).trim();
            if (tag.startsWith("v") || tag.startsWith("V")) tag = tag.substring(1);
            String notes = obj.str("body", obj.str("name", ""));
            String page = obj.str("html_url", "");
            Json.Obj downloads = assetsToDownloads(obj.arr("assets"));
            String download = pickDownload(feed, downloads);
            return new FeedInfo(tag, notes, download, page, "");
        }
        String latest = obj.str("version", "").trim();
        String notes = obj.str("notes", "");
        String download = pickDownload(feed, obj.obj("downloads"));
        String page = obj.str("page", "");
        String sha256 = pickSha256(obj, download);
        return new FeedInfo(latest, notes, download, page, sha256);
    }

    private static String pickSha256(Json.Obj feed, String downloadUrl) {
        if (feed == null || downloadUrl == null || downloadUrl.isBlank()) return "";
        Json.Obj hashes = feed.obj("sha256");
        if (hashes == null) return feed.str("sha256", "").trim();
        String base = downloadUrl;
        int slash = Math.max(downloadUrl.lastIndexOf('/'), downloadUrl.lastIndexOf('\\'));
        if (slash >= 0 && slash + 1 < downloadUrl.length()) base = downloadUrl.substring(slash + 1);
        String byName = hashes.str(base, "").trim();
        if (!byName.isBlank()) return byName;
        // Channel keys matching downloads map
        Json.Obj downloads = feed.has("downloads") ? feed.obj("downloads") : null;
        for (String key : new String[]{
                "any", "windows", "mac", "linux", "desktop", "desktop-windows", "desktop-mac", "desktop-linux",
                "mobile", "mobile-windows", "mobile-mac", "mobile-linux",
                "executable", "executable-windows"
        }) {
            String url = downloads == null ? "" : downloads.str(key, "");
            if (!url.isBlank() && (downloadUrl.equals(url) || downloadUrl.endsWith("/" + base))) {
                String h = hashes.str(key, "").trim();
                if (!h.isBlank()) return h;
            }
        }
        return hashes.str("any", hashes.str("windows", "")).trim();
    }

    /** True for HTTPS update feeds on GitHub / official release hosts. */
    public static boolean allowedFeedUrl(String feed) {
        if (feed == null || feed.isBlank()) return true;
        try {
            URI uri = URI.create(normalizeFeed(feed.trim()));
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
            if (!"https".equals(scheme)) return false;
            String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
            return host.equals("github.com")
                    || host.equals("api.github.com")
                    || host.equals("objects.githubusercontent.com")
                    || host.equals("release-assets.githubusercontent.com")
                    || host.endsWith(".github.com")
                    || host.equals("treyvoprime.github.io");
        } catch (Exception e) {
            return false;
        }
    }

    /** Where an update download may start: TreyvoPrime/lark or LarkDevelopment/Lark release assets over HTTPS, or localhost for packaging. */
    static boolean allowedDownloadUrl(String url) {
        if (url == null || url.isBlank()) return false;
        try {
            URI uri = URI.create(url.trim());
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
            String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
            // Relative/local update feeds during packaging are http://127.0.0.1 only.
            if ("http".equals(scheme)) {
                return host.equals("127.0.0.1") || host.equals("localhost");
            }
            if (!"https".equals(scheme) || uri.getRawUserInfo() != null) return false;
            if (uri.getPort() != -1 && uri.getPort() != 443) return false;
            String path = uri.getRawPath() == null ? "" : uri.getRawPath();
            return host.equals("github.com")
                    && releasePathOk(path)
                    && !path.contains("/../") && !path.endsWith("/..")
                    && !path.contains("%2e") && !path.contains("%2E");
        } catch (Exception e) {
            return false;
        }
    }

    /** Release assets from the official repos: TreyvoPrime/lark and LarkDevelopment/Lark. */
    private static boolean releasePathOk(String path) {
        String p = path.toLowerCase(Locale.ROOT);
        return p.startsWith("/treyvoprime/lark/releases/download/")
                || p.startsWith("/larkdevelopment/lark/releases/download/");
    }

    /** Where a release download may end up after redirects: the pinned URL itself or GitHub's release asset CDN. */
    static boolean allowedRedirectUrl(String url) {
        if (allowedDownloadUrl(url)) return true;
        try {
            URI uri = URI.create(url.trim());
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
            String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
            return "https".equals(scheme)
                    && (host.equals("objects.githubusercontent.com")
                        || host.equals("release-assets.githubusercontent.com"));
        } catch (Exception e) {
            return false;
        }
    }

    private static Json.Obj assetsToDownloads(Json.Arr assets) {
        Json.Obj downloads = new Json.Obj();
        if (assets == null) return downloads;
        for (int i = 0; i < assets.size(); i++) {
            if (!(assets.get(i) instanceof Json.Obj asset)) continue;
            String name = asset.str("name", "").toLowerCase(Locale.ROOT);
            String url = asset.str("browser_download_url", "");
            if (url.isBlank()) continue;
            if (name.contains("mobile") && name.contains("update")) {
                downloads.put("mobile", url);
                if (name.contains("windows")) downloads.put("mobile-windows", url);
                else if (name.contains("mac") || name.contains("darwin")) downloads.put("mobile-mac", url);
                else if (name.contains("linux")) downloads.put("mobile-linux", url);
            } else if (name.contains("mobile") && name.contains("windows")) {
                downloads.put("mobile-windows", url);
            } else if (name.contains("mobile") && (name.contains("mac") || name.contains("darwin"))) {
                downloads.put("mobile-mac", url);
            } else if (name.contains("mobile") && name.contains("linux")) {
                downloads.put("mobile-linux", url);
            } else if (name.contains("desktop") && name.contains("update")) {
                downloads.put("desktop", url);
                if (name.contains("windows")) downloads.put("desktop-windows", url);
                else if (name.contains("mac") || name.contains("darwin")) downloads.put("desktop-mac", url);
                else if (name.contains("linux")) downloads.put("desktop-linux", url);
            } else if (name.contains("desktop") && name.contains("windows")) {
                downloads.put("desktop-windows", url);
            } else if (name.contains("desktop") && (name.contains("mac") || name.contains("darwin"))) {
                downloads.put("desktop-mac", url);
            } else if (name.contains("desktop") && name.contains("linux")) {
                downloads.put("desktop-linux", url);
            } else if (name.contains("windows")) downloads.put("windows", url);
            else if (name.contains("mac") || name.contains("darwin")) downloads.put("mac", url);
            else if (name.contains("linux")) downloads.put("linux", url);
            else if (name.equals("lark.zip") || name.endsWith("/lark.zip")) downloads.put("any", url);
            else if (name.contains("lark") && name.endsWith(".zip") && !downloads.has("any")) downloads.put("any", url);
        }
        return downloads;
    }

    static String normalizeFeed(String feed) {
        if (feed == null) return "";
        String value = feed.trim();
        if (value.endsWith("/")) value = value.substring(0, value.length() - 1);
        // https://github.com/owner/repo  -> releases/latest API
        if (value.matches("(?i)https://github\\.com/[^/]+/[^/]+")) {
            return "https://api.github.com/repos/" + value.substring("https://github.com/".length()) + "/releases/latest";
        }
        if (value.matches("(?i)https://github\\.com/[^/]+/[^/]+/releases(/latest)?")) {
            String path = value.substring("https://github.com/".length());
            String[] parts = path.split("/");
            return "https://api.github.com/repos/" + parts[0] + "/" + parts[1] + "/releases/latest";
        }
        return value;
    }

    public Json.Obj install(String downloadUrl) {
        return install(downloadUrl, true);
    }

    /**
     * Restore only the platform Git helper from the signed update payload.  This is deliberately
     * separate from {@link #install(String)}: repairing a missing helper must not replace the
     * running jar or require a restart.  It is used as a last-resort self-heal by the Git panel.
     */
    boolean repairGitHelper() {
        Path install = installDir();
        if (install == null || !Files.isDirectory(install)) return false;
        String feed = resolveFeed();
        if (feed == null || feed.isBlank()) return false;
        Path zip = null;
        try {
            Api remote = get(normalizeFeed(feed));
            if (remote.status < 200 || remote.status >= 300 || remote.obj == null) return false;
            FeedInfo info = parseFeed(feed, remote.obj);
            if (info.download == null || info.download.isBlank() || info.sha256 == null || info.sha256.isBlank()
                    || !allowedDownloadUrl(info.download)) return false;
            zip = Files.createTempFile("lark-git-repair-", ".zip");
            downloadTo(info.download, zip);
            if (!info.sha256.trim().equalsIgnoreCase(sha256Hex(zip))) return false;
            return extractGitHelper(zip, install);
        } catch (Exception ignored) {
            return false;
        } finally {
            if (zip != null) try { Files.deleteIfExists(zip); } catch (IOException ignored) { }
        }
    }

    /**
     * @param allowCustomUrl when false (Wi‑Fi / paired clients), only the feed's download URL is used.
     */
    public Json.Obj install(String downloadUrl, boolean allowCustomUrl) {
        Json.Obj checked = check();
        String feedDownload = checked.str("download", "");
        String expectedSha = checked.str("sha256", "");
        if (downloadUrl == null || downloadUrl.isBlank()) {
            downloadUrl = feedDownload;
            if (!checked.bool("available") || downloadUrl.isBlank()) {
                throw new RequestFail(400, checked.str("message", "No update is ready to install."));
            }
        } else if (!allowCustomUrl) {
            // Paired phones cannot point install at an arbitrary zip.
            downloadUrl = feedDownload;
            if (downloadUrl == null || downloadUrl.isBlank()) {
                throw new RequestFail(403, "Updates must use the official download from the update feed.");
            }
        } else if (!allowedDownloadUrl(downloadUrl)) {
            // Even loopback clients must use an official Lark release asset; the feed's SHA-256 is still required below.
            throw new RequestFail(400, "Update URLs must be TreyvoPrime/lark or LarkDevelopment/Lark GitHub release downloads.");
        }
        if (!allowedDownloadUrl(downloadUrl)) {
            throw new RequestFail(400, "Update downloads must be HTTPS TreyvoPrime/lark or LarkDevelopment/Lark GitHub release assets (or localhost for packaging).");
        }
        // Public releases must carry SHA-256 — refuse unsigned remote updates.
        if (!isLocalhostUrl(downloadUrl) && (expectedSha == null || expectedSha.isBlank())) {
            throw new RequestFail(400, "Update feed is missing SHA-256 hashes. Refusing to install.");
        }
        Path installDir = installDir();
        if (installDir == null) {
            throw new RequestFail(500, "Lark couldn't find its install folder.");
        }
        Path zip = null;
        Path target = jarFile(installDir);
        Path extracted = target.resolveSibling("lark.jar.extracted");
        Path pending = target.resolveSibling("lark.jar.pending");
        Path bak = target.resolveSibling("lark.jar.bak");
        try {
            Files.createDirectories(target.getParent());
            zip = Files.createTempFile("lark-update-", ".zip");
            downloadTo(downloadUrl, zip);
            if (expectedSha == null || expectedSha.isBlank()) {
                throw new RequestFail(400, "Update feed has no SHA-256 for this download, so Lark won't install it.");
            }
            String actual = sha256Hex(zip);
            if (!expectedSha.trim().equalsIgnoreCase(actual)) {
                throw new RequestFail(400, "Update zip failed integrity check (SHA-256 mismatch).");
            }
            // Seed launchers from the running jar first, then let the update zip
            // overwrite them. Never refresh AFTER extract — that would clobber the
            // new launchers with the old ones still loaded in memory.
            boolean desktop = Desktop.isDesktop();
            boolean executable = Executable.isExecutable() && !desktop;
            if (desktop) refreshDesktopLaunchers(installDir);
            else if (executable) refreshExecutableMarkers(installDir);
            else if (Mobile.isMobile()) refreshMobileLaunchers(installDir);
            else refreshLaunchers(installDir);
            extractUpdate(zip, extracted, installDir);
            if (!looksLikeJar(extracted)) {
                throw new RequestFail(400, "The update's lark.jar looks damaged, so Lark didn't install it.");
            }
            // A portable install that an older update gave an app/ folder may have two jars.
            // Update the other one too, so whichever the launcher runs is current.
            for (Path other : jarTargets(installDir)) {
                if (other.equals(target)) continue;
                Path otherPending = other.resolveSibling("lark.jar.pending");
                stageFile(extracted, otherPending);
                tryApplyPending(otherPending, other, other.resolveSibling("lark.jar.bak"));
            }
            try {
                Files.move(extracted, pending, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
            } catch (AtomicMoveNotSupportedException e) {
                Files.move(extracted, pending, StandardCopyOption.REPLACE_EXISTING);
            }
            if (!Files.isRegularFile(pending)) {
                throw new RequestFail(500, "The update downloaded, but Lark couldn't stage the new jar.");
            }
            // Windows Start Lark runs a COPY under %LOCALAPPDATA%\Lark\run, so the
            // install jar is usually free to replace while Lark is open. If AV or
            // Explorer still holds it, leave .pending for the launcher's retry loop.
            boolean applied = tryApplyPending(pending, target, bak);
            if (!applied) {
                for (int i = 0; i < 20 && !applied; i++) {
                    try {
                        Thread.sleep(300);
                    } catch (InterruptedException ie) {
                        Thread.currentThread().interrupt();
                        break;
                    }
                    applied = tryApplyPending(pending, target, bak);
                }
            }
            if (applied) {
                return new Json.Obj()
                        .put("ok", true)
                        .put("pending", false)
                        .put("applied", true)
                        .put("canRestart", true)
                        .put("message", "All set — restart Lark and you'll be on the new version.");
            }
            return new Json.Obj()
                    .put("ok", true)
                    .put("pending", true)
                    .put("applied", false)
                    .put("canRestart", true)
                    .put("message", "Download finished. Restart Lark and it'll wrap up the install as it comes back.");
        } catch (RequestFail e) {
            throw e;
        } catch (Exception e) {
            throw new RequestFail(502, e.getMessage() == null ? "Couldn't install that update." : e.getMessage());
        } finally {
            if (zip != null) {
                try {
                    Files.deleteIfExists(zip);
                } catch (IOException ignored) {
                    // Temp cleanup is best-effort.
                }
            }
            try {
                Files.deleteIfExists(extracted);
            } catch (IOException ignored) {
                // Best-effort.
            }
        }
    }

    /** True when an update is staged next to an install jar and waiting for a restart. */
    static boolean hasPendingJar(Path installDir) {
        if (installDir == null) return false;
        Path root = installDir.toAbsolutePath().normalize();
        return Files.isRegularFile(root.resolve("app").resolve("lark.jar.pending"))
                || Files.isRegularFile(root.resolve("lark.jar.pending"));
    }

    /**
     * 5.0.3: installs on 4.0-4.9.1 update with their old extractor, which copies only a fixed
     * list of files. They arrive on 5.x without {@code lark-git.exe}, and installs from before
     * 4.8 also without {@code lark-native.exe} / {@code lark-bluetooth.exe}. A few seconds after
     * start, 5.0.3 re-installs any missing helper from the signed (SHA-256 checked) update zip.
     */
    private static void scheduleHelperRestore() {
        Thread t = new Thread(() -> {
            try {
                Thread.sleep(4000);
                List<String> restored = new Updates(Settings.load()).restoreMissingHelpers();
                if (!restored.isEmpty()) log("Update: restored missing helpers " + restored);
            } catch (Throwable ignored) {
                // Offline or feed unavailable: try again next launch.
            }
        }, "lark-helper-restore");
        t.setDaemon(true);
        t.start();
    }

    /** Helper files this install is missing, as zip entry names under app/. */
    List<String> missingHelpers(Path installDir) {
        List<String> missing = new ArrayList<>();
        if (installDir == null || !Files.isDirectory(installDir)) return missing;
        boolean windows = System.getProperty("os.name", "").toLowerCase(Locale.ROOT).contains("win");
        String os = System.getProperty("os.name", "").toLowerCase(Locale.ROOT);
        Path app = appDir(installDir);
        List<String> wanted = new ArrayList<>();
        if (windows) {
            wanted.add("lark-git.exe");
            wanted.add("lark-native.exe");
            wanted.add("lark-bluetooth.exe");
        } else if (os.contains("mac") || os.contains("darwin")) {
            wanted.add("lark-git-mac");
        } else {
            wanted.add("lark-git-linux");
        }
        for (String name : wanted) {
            boolean present = Files.isRegularFile(app.resolve(name)) || Files.isRegularFile(installDir.resolve(name));
            if (!present && name.startsWith("lark-git")) {
                present = Files.isRegularFile(app.resolve("lark-git")) || Files.isRegularFile(installDir.resolve("lark-git"));
            }
            if (!present) missing.add("app/" + name);
        }
        return missing;
    }

    /**
     * Downloads the latest update zip once (SHA-256 checked against the feed, same rules as an
     * update) and writes each missing helper. Returns the helpers restored.
     */
    List<String> restoreMissingHelpers() {
        List<String> restored = new ArrayList<>();
        Path install = installDir();
        List<String> missing = missingHelpers(install);
        if (missing.isEmpty()) return restored;
        String feed = resolveFeed();
        if (feed == null || feed.isBlank()) return restored;
        Path zip = null;
        try {
            Api remote = get(normalizeFeed(feed));
            if (remote.status < 200 || remote.status >= 300 || remote.obj == null) return restored;
            FeedInfo info = parseFeed(feed, remote.obj);
            if (info.download == null || info.download.isBlank() || !allowedDownloadUrl(info.download)) return restored;
            if (!isLocalhostUrl(info.download) && (info.sha256 == null || info.sha256.isBlank())) return restored;
            zip = Files.createTempFile("lark-helper-restore-", ".zip");
            downloadTo(info.download, zip);
            if (info.sha256 != null && !info.sha256.isBlank() && !info.sha256.trim().equalsIgnoreCase(sha256Hex(zip))) {
                return restored;
            }
            Path root = install.toAbsolutePath().normalize();
            try (ZipInputStream zin = new ZipInputStream(Files.newInputStream(zip))) {
                ZipEntry entry;
                while ((entry = zin.getNextEntry()) != null) {
                    if (entry.isDirectory()) continue;
                    String name = entry.getName().replace('\\', '/');
                    while (name.startsWith("./")) name = name.substring(2);
                    if (!missing.contains(name)) continue;
                    Path target = ensureInsideInstall(root, root.resolve(name));
                    Files.createDirectories(target.getParent());
                    Path staged = target.resolveSibling(target.getFileName() + ".restore");
                    Files.copy(zin, staged, StandardCopyOption.REPLACE_EXISTING);
                    Files.move(staged, target, StandardCopyOption.REPLACE_EXISTING);
                    if (!name.endsWith(".exe")) {
                        try { target.toFile().setExecutable(true, true); } catch (SecurityException ignored) { }
                    }
                    restored.add(name);
                }
            }
        } catch (Exception ignored) {
            // Best effort.
        } finally {
            if (zip != null) try { Files.deleteIfExists(zip); } catch (IOException ignored) { }
        }
        return restored;
    }

    /** Exits this backend so a new launcher can swap in a staged jar. No-op when nothing is staged. */
    public Json.Obj releaseForPendingUpdate() {
        if (!hasPendingJar(installDir())) {
            return new Json.Obj().put("ok", true).put("exiting", false).put("message", "No update is waiting.");
        }
        Instance.releaseQuietly();
        exitSoon(0, 250);
        return new Json.Obj().put("ok", true).put("exiting", true).put("message", "Closing so the update can finish.");
    }

    /** Spawns the native or script launcher, then exits so Windows can finish any jar swap. */
    public Json.Obj restart() {
        Path dir = installDir();
        if (dir == null) throw new RequestFail(500, "Lark couldn't find its install folder.");
        boolean windows = System.getProperty("os.name", "").toLowerCase(Locale.ROOT).contains("win");
        boolean desktop = Desktop.isDesktop();
        boolean executable = Executable.isExecutable() && !desktop;
        boolean mobile = Mobile.isMobile();
        Integer livePort = Instance.readPort();
        int handoffPort = livePort == null ? Instance.defaultPort() : livePort;
        Instance.prepareRestart(handoffPort);
        try {
            if (desktop) refreshDesktopLaunchers(dir);
            if (executable) refreshExecutableMarkers(dir);
            if (mobile) refreshMobileLaunchers(dir);
            if (windows) {
                Path desktopExe = dir.resolve("Lark Desktop.exe");
                Path executableExe = dir.resolve("Lark.exe");
                if (desktop && Files.isRegularFile(desktopExe)) {
                    return restartNativeExe(desktopExe, dir, "Restarting Lark Desktop…");
                }
                if (executable && Files.isRegularFile(executableExe)) {
                    return restartNativeExe(executableExe, dir, "Restarting Lark Executable…");
                }
                Path script;
                if (mobile) {
                    Path vbs = dir.resolve("Start Lark Mobile.vbs");
                    Path bat = dir.resolve("Start Lark Mobile.bat");
                    Path finish = dir.resolve("finish-update.bat");
                    if (Files.isRegularFile(vbs)) script = vbs;
                    else if (Files.isRegularFile(bat)) script = bat;
                    else script = Files.isRegularFile(finish) ? finish : dir.resolve("Start Lark.bat");
                } else if (desktop) {
                    Path appVbs = appDir(dir).resolve("Start Lark Desktop.vbs");
                    Path bat = dir.resolve("Start Lark Desktop.bat");
                    if (Files.isRegularFile(appVbs)) script = appVbs;
                    else if (Files.isRegularFile(bat)) script = bat;
                    else script = dir.resolve("Launch Lark Desktop.bat");
                } else {
                    Path finish = dir.resolve("finish-update.bat");
                    Path start = dir.resolve("Start Lark.bat");
                    script = Files.isRegularFile(finish) ? finish : start;
                }
                if (!Files.isRegularFile(script)) {
                    throw new RequestFail(500, "A Lark launcher is missing next to the install.");
                }
                new ProcessBuilder("cmd.exe", "/c", "start", "", script.toAbsolutePath().toString())
                        .directory(dir.toFile())
                        .start();
            } else {
                Path start;
                if (mobile) {
                    start = dir.resolve("start-lark-mobile.sh");
                    if (!Files.isRegularFile(start)) start = dir.resolve("Start Lark Mobile.command");
                } else if (desktop) {
                    start = dir.resolve("start-lark-desktop.sh");
                    if (!Files.isRegularFile(start)) start = dir.resolve("Launch Lark Desktop.command");
                } else {
                    start = dir.resolve("start-lark.sh");
                    if (!Files.isRegularFile(start)) start = dir.resolve("Start Lark.command");
                }
                if (!Files.isRegularFile(start)) {
                    throw new RequestFail(500, "A Lark launcher is missing next to the install.");
                }
                new ProcessBuilder("/bin/sh", start.toAbsolutePath().toString())
                        .directory(dir.toFile())
                        .start();
            }
        } catch (RequestFail e) {
            throw e;
        } catch (Exception e) {
            throw new RequestFail(500, e.getMessage() == null ? "Couldn't restart Lark." : e.getMessage());
        }
        // Free the instance lock early so the new process can claim it while we exit.
        Instance.releaseQuietly();
        Thread stopper = new Thread(() -> {
            try {
                Thread.sleep(700);
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            }
            System.exit(0);
        }, "lark-restart");
        stopper.setDaemon(true);
        stopper.start();
        String msg = mobile ? "Restarting Lark Mobile — hang tight…"
                : desktop ? "Restarting Lark Desktop — back in a moment…"
                : executable ? "Restarting Lark — back in a moment…"
                : "Restarting Lark — back in a moment…";
        return new Json.Obj()
                .put("ok", true)
                .put("message", msg);
    }

    /** Exit code that asks a 5.0.3+ native Desktop shell to finish the update and relaunch. */
    static final int SHELL_UPDATE_EXIT = 75;

    /** Update protocol the native shell advertises with -Dlark.shellUpdate (0 = pre-5.0.3 shell). */
    static int shellUpdateProtocol() {
        if (!"1".equals(System.getProperty("lark.nativeShell"))) return 0;
        try {
            return Integer.parseInt(System.getProperty("lark.shellUpdate", "0").trim());
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    private static Json.Obj restartNativeExe(Path exe, Path dir, String message) throws IOException {
        if (exe.getFileName().toString().equals("Lark Desktop.exe") && shellUpdateProtocol() >= 2) {
            // 5.0.3+ shell: it sees this exit code, waits until Java has let go of every file,
            // applies all .pending files with retries, then reopens Lark (itself, or its new copy).
            exitSoon(SHELL_UPDATE_EXIT, 300);
            return new Json.Obj().put("ok", true).put("message", message);
        }
        // Pre-5.0.3 Desktop shells put Java in a kill-on-close job object and hold a
        // single-instance mutex. A launcher started straight from here (the old "cmd /c move &
        // start" trick) died with the old shell or bailed on its mutex, so Lark just closed and
        // the update never finished. Start the relaunch through WMI, which runs it outside the
        // job, after a delay long enough for the old window to close.
        // First swap in any staged launcher: renaming a running .exe aside is allowed on Windows,
        // and the 5.0.3 shell waits for the old window instead of quitting on its mutex.
        applyPendingFiles(dir, runningJar());
        if (!relaunchOutsideJob(exe, dir)) {
            ProcessBuilder pb = new ProcessBuilder(exe.toAbsolutePath().toString())
                    .directory(dir.toFile());
            pb.environment().put("LARK_REPLACE", "1");
            Integer port = Instance.readPort();
            if (port != null) pb.environment().put("LARK_PORT", Integer.toString(port));
            pb.start();
        }
        exitSoon(0, 400);
        return new Json.Obj().put("ok", true).put("message", message);
    }

    private static void exitSoon(int code, long delayMs) {
        Instance.releaseQuietly();
        Thread stopper = new Thread(() -> {
            try {
                Thread.sleep(delayMs);
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            }
            System.exit(code);
        }, "lark-restart");
        stopper.setDaemon(true);
        stopper.start();
    }

    /** PowerShell single-quoted literal. */
    static String psQuote(String value) {
        return "'" + value.replace("'", "''") + "'";
    }

    /** The PowerShell command that starts {@code exe} via WMI after ~3 seconds. */
    static String relaunchCommand(Path exe) {
        String exePath = exe.toAbsolutePath().toString();
        String cmdLine = "cmd.exe /d /c ping 127.0.0.1 -n 4 >nul & start \"\" \"" + exePath + "\"";
        return "$si = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }; "
                + "$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = "
                + psQuote(cmdLine) + "; CurrentDirectory = " + psQuote(exe.toAbsolutePath().getParent().toString())
                + "; ProcessStartupInformation = $si }; if ($r.ReturnValue -ne 0) { exit 1 }";
    }

    /** Windows only. Waits for PowerShell so the old shell can't kill it half-way. */
    private static boolean relaunchOutsideJob(Path exe, Path dir) {
        if (!System.getProperty("os.name", "").toLowerCase(Locale.ROOT).contains("win")) return false;
        if (exe.toString().contains("\"") || exe.toString().contains("%")) return false;
        try {
            Process p = new ProcessBuilder("powershell.exe", "-NoProfile", "-NonInteractive", "-Command", relaunchCommand(exe))
                    .directory(dir.toFile())
                    .redirectErrorStream(true)
                    .start();
            p.getOutputStream().close();
            p.getInputStream().transferTo(java.io.OutputStream.nullOutputStream());
            if (!p.waitFor(15, java.util.concurrent.TimeUnit.SECONDS)) {
                p.destroy();
                return false;
            }
            return p.exitValue() == 0;
        } catch (Exception e) {
            return false;
        }
    }

    /**
     * Swaps {@code pending} into {@code target}, keeping the old file as {@code bak}.
     *
     * <p>Windows refuses to overwrite a running .exe or a jar a JVM has open, but it does allow
     * renaming them. So the old file is first renamed aside, then the new one is renamed in.
     * If the previous {@code .bak} is itself still running, the old file goes to a unique
     * {@code .bak.<time>} name instead of failing the whole update (pre-5.0.3 behaviour).
     */
    static boolean tryApplyPending(Path pending, Path target, Path bak) {
        if (!Files.isRegularFile(pending)) return Files.isRegularFile(target);
        Path aside = bak;
        try {
            Files.deleteIfExists(bak);
        } catch (IOException inUse) {
            aside = bak.resolveSibling(bak.getFileName() + "." + System.currentTimeMillis());
        }
        boolean movedAside = false;
        try {
            if (Files.isRegularFile(target)) {
                Files.move(target, aside, StandardCopyOption.REPLACE_EXISTING);
                movedAside = true;
            }
            Files.move(pending, target, StandardCopyOption.REPLACE_EXISTING);
            // Keep the previous file as .bak so a bad update can be rolled back by hand.
            return Files.isRegularFile(target) && !Files.isRegularFile(pending);
        } catch (IOException locked) {
            if (movedAside && !Files.isRegularFile(target) && Files.isRegularFile(aside)) {
                try {
                    Files.move(aside, target, StandardCopyOption.REPLACE_EXISTING);
                } catch (IOException ignored) {
                    // Pending remains for the next launch.
                }
            }
            return false;
        }
    }

    /** True when the file starts with the zip/jar signature "PK". */
    static boolean looksLikeJar(Path file) {
        return startsWith(file, (byte) 'P', (byte) 'K');
    }

    /** True when the file starts with the Windows executable signature "MZ". */
    static boolean looksLikeExe(Path file) {
        return startsWith(file, (byte) 'M', (byte) 'Z');
    }

    private static boolean startsWith(Path file, byte a, byte b) {
        try (InputStream in = Files.newInputStream(file)) {
            byte[] head = in.readNBytes(2);
            return head.length == 2 && head[0] == a && head[1] == b;
        } catch (IOException e) {
            return false;
        }
    }

    /**
     * Stages one update file safely: writes {@code <name>.part}, checks the byte count against
     * the zip entry (ZipInputStream also checks the CRC), checks the file structure, and only
     * then renames it to {@code name}. An interrupted update leaves a {@code .part} file, which
     * no launcher or swap ever applies.
     */
    static void stageEntry(InputStream in, ZipEntry entry, Path dest, String kind) throws IOException {
        Path part = dest.resolveSibling(dest.getFileName() + ".part");
        Files.deleteIfExists(part);
        long written;
        try (var out = Files.newOutputStream(part)) {
            written = in.transferTo(out);
        }
        long expected = entry == null ? -1 : entry.getSize();
        if (expected >= 0 && expected != written) {
            Files.deleteIfExists(part);
            throw new IOException("The update's " + kind + " is incomplete (" + written + " of " + expected + " bytes).");
        }
        if (!validStructure(part, kind)) {
            Files.deleteIfExists(part);
            throw new IOException("The update's " + kind + " is damaged, so Lark didn't stage it.");
        }
        moveIntoPlace(part, dest);
    }

    /** Copies an already verified file to {@code dest} through {@code dest.part}. */
    static void stageFile(Path source, Path dest) throws IOException {
        Path part = dest.resolveSibling(dest.getFileName() + ".part");
        Files.copy(source, part, StandardCopyOption.REPLACE_EXISTING);
        moveIntoPlace(part, dest);
    }

    private static void moveIntoPlace(Path part, Path dest) throws IOException {
        try {
            Files.move(part, dest, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (AtomicMoveNotSupportedException e) {
            Files.move(part, dest, StandardCopyOption.REPLACE_EXISTING);
        }
    }

    /** A staged file is safe to swap in when its structure is complete and its .sha256 sidecar (if any) matches. */
    static boolean validStaged(Path file, String kind) {
        if (!validStructure(file, kind)) return false;
        Path sidecar = file.resolveSibling(file.getFileName() + ".sha256");
        if (Files.isRegularFile(sidecar)) {
            try {
                String want = Files.readString(sidecar).trim().split("\\s+")[0];
                return want.equalsIgnoreCase(sha256Hex(file));
            } catch (IOException e) {
                return false;
            }
        }
        return true;
    }

    /** Full-structure check: zip/jar end record and central directory, or a complete PE image / ELF / Mach-O header. */
    static boolean validStructure(Path file, String kind) {
        try {
            if (!Files.isRegularFile(file)) return false;
            long size = Files.size(file);
            if (kind.endsWith(".jar") || kind.endsWith(".zip")) return validZip(file, size);
            if (kind.endsWith(".exe")) return validPe(file, size);
            if (size < 4) return false;
            try (InputStream in = Files.newInputStream(file)) {
                byte[] h = in.readNBytes(4);
                if (h[0] == 0x7f && h[1] == 'E' && h[2] == 'L' && h[3] == 'F') return true;
                int be = ((h[0] & 0xff) << 24) | ((h[1] & 0xff) << 16) | ((h[2] & 0xff) << 8) | (h[3] & 0xff);
                // Mach-O 32/64-bit, both byte orders, and universal binaries.
                return be == 0xFEEDFACE || be == 0xFEEDFACF || be == 0xCEFAEDFE || be == 0xCFFAEDFE
                        || be == 0xCAFEBABE || be == 0xBEBAFECA;
            }
        } catch (IOException e) {
            return false;
        }
    }

    private static boolean validZip(Path file, long size) {
        if (size < 22) return false;
        try (java.nio.channels.FileChannel ch = java.nio.channels.FileChannel.open(file)) {
            int tailLen = (int) Math.min(size, 22 + 65535);
            java.nio.ByteBuffer tail = java.nio.ByteBuffer.allocate(tailLen).order(java.nio.ByteOrder.LITTLE_ENDIAN);
            ch.read(tail, size - tailLen);
            byte[] t = tail.array();
            int eocd = -1;
            for (int i = t.length - 22; i >= 0; i--) {
                if (t[i] == 'P' && t[i + 1] == 'K' && t[i + 2] == 5 && t[i + 3] == 6) {
                    int comment = (t[i + 20] & 0xff) | ((t[i + 21] & 0xff) << 8);
                    if (i + 22 + comment == t.length) { eocd = i; break; }
                }
            }
            if (eocd < 0) return false;
            long cdSize = u32(t, eocd + 12);
            long cdOffset = u32(t, eocd + 16);
            long eocdPos = size - tailLen + eocd;
            if (cdOffset + cdSize > eocdPos) return false;
            java.nio.ByteBuffer sig = java.nio.ByteBuffer.allocate(4);
            if (cdSize > 0 && (ch.read(sig, cdOffset) != 4 || sig.get(0) != 'P' || sig.get(1) != 'K' || sig.get(2) != 1 || sig.get(3) != 2)) {
                return false;
            }
            try (java.util.zip.ZipFile zf = new java.util.zip.ZipFile(file.toFile())) {
                return zf.size() > 0;
            }
        } catch (IOException e) {
            return false;
        }
    }

    private static boolean validPe(Path file, long size) throws IOException {
        if (size < 64 + 24) return false;
        try (java.nio.channels.FileChannel ch = java.nio.channels.FileChannel.open(file)) {
            java.nio.ByteBuffer dos = java.nio.ByteBuffer.allocate(64).order(java.nio.ByteOrder.LITTLE_ENDIAN);
            if (ch.read(dos, 0) != 64 || dos.get(0) != 'M' || dos.get(1) != 'Z') return false;
            long pe = dos.getInt(0x3C) & 0xffffffffL;
            if (pe < 64 || pe + 24 > size) return false;
            java.nio.ByteBuffer head = java.nio.ByteBuffer.allocate(24).order(java.nio.ByteOrder.LITTLE_ENDIAN);
            if (ch.read(head, pe) != 24) return false;
            if (head.get(0) != 'P' || head.get(1) != 'E' || head.get(2) != 0 || head.get(3) != 0) return false;
            int sections = head.getShort(6) & 0xffff;
            int optSize = head.getShort(20) & 0xffff;
            if (sections == 0 || sections > 96) return false;
            long table = pe + 24 + optSize;
            if (table + 40L * sections > size) return false;
            java.nio.ByteBuffer sec = java.nio.ByteBuffer.allocate(40).order(java.nio.ByteOrder.LITTLE_ENDIAN);
            for (int i = 0; i < sections; i++) {
                sec.clear();
                if (ch.read(sec, table + 40L * i) != 40) return false;
                long rawSize = u32(sec.array(), 16);
                long rawPtr = u32(sec.array(), 20);
                if (rawSize > 0 && rawPtr + rawSize > size) return false;
            }
            return true;
        }
    }

    private static long u32(byte[] b, int i) {
        return (b[i] & 0xffL) | ((b[i + 1] & 0xffL) << 8) | ((b[i + 2] & 0xffL) << 16) | ((b[i + 3] & 0xffL) << 24);
    }

    /** Lark version stored in a jar (the VERSION constant in lark/Settings.class), or null. */
    static String jarVersion(Path jar) {
        if (jar == null || !Files.isRegularFile(jar)) return null;
        try (java.util.zip.ZipFile zip = new java.util.zip.ZipFile(jar.toFile())) {
            ZipEntry entry = zip.getEntry("lark/Settings.class");
            if (entry == null) return null;
            byte[] bytes;
            try (InputStream in = zip.getInputStream(entry)) {
                bytes = in.readAllBytes();
            }
            return versionFromClass(bytes);
        } catch (IOException e) {
            return null;
        }
    }

    /** First {@code N.N[.N[.N]]} UTF-8 constant in a class file. */
    static String versionFromClass(byte[] b) {
        if (b.length < 10 || b[0] != (byte) 0xCA || b[1] != (byte) 0xFE || b[2] != (byte) 0xBA || b[3] != (byte) 0xBE) return null;
        int count = ((b[8] & 0xff) << 8) | (b[9] & 0xff);
        int i = 10;
        for (int idx = 1; idx < count && i < b.length; idx++) {
            int tag = b[i++] & 0xff;
            switch (tag) {
                case 1 -> {
                    if (i + 2 > b.length) return null;
                    int len = ((b[i] & 0xff) << 8) | (b[i + 1] & 0xff);
                    i += 2;
                    if (i + len > b.length) return null;
                    String v = new String(b, i, len, java.nio.charset.StandardCharsets.UTF_8);
                    i += len;
                    if (v.matches("[0-9]{1,4}(\\.[0-9]{1,4}){1,3}")) return v;
                }
                case 7, 8, 16, 19, 20 -> i += 2;
                case 15 -> i += 3;
                case 3, 4, 9, 10, 11, 12, 17, 18 -> i += 4;
                case 5, 6 -> {
                    i += 8;
                    idx++;
                }
                default -> {
                    return null;
                }
            }
        }
        return null;
    }

    /** Helpers an update may leave as .pending under app/. */
    static final List<String> PENDING_HELPERS = List.of(
            "app/lark-native.exe", "app/lark-git.exe", "app/lark-git", "app/lark-git-linux",
            "app/lark-git-mac", "app/lark-bluetooth.exe", "app/lark-desktop-shell.exe");

    /** Native launchers at the top of the install that lock their own image while running. */
    static final List<String> PENDING_LAUNCHERS = List.of("Lark Desktop.exe", "Lark.exe");

    /** Called at the very start of every launch. Never throws. */
    static void applyPendingOnBoot() {
        try {
            Path root = installDir();
            if (root == null || !Files.isDirectory(root)) return;
            Path running = runningJar();
            applyPendingFiles(root, running);
            scheduleHelperRestore();
        } catch (Throwable ignored) {
            // Best effort: never stop Lark from starting.
        }
    }

    /**
     * 5.0.3: finishes every update file an earlier launch left as {@code .pending}.
     *
     * <p>Before 5.0.3 only the native Desktop shell looked for pending files, once, at the
     * instant it started, while the previous Java often still held {@code app/lark.jar}. The
     * rename failed silently and nothing retried, so the install stayed on the old version even
     * though the new jar sat right beside it. The top-level {@code Lark Desktop.exe.pending} was
     * never applied by any shell at all.
     *
     * @param running the jar this JVM runs from; it is skipped (a later launch swaps it)
     * @return how many files were swapped in
     */
    static int applyPendingFiles(Path root, Path running) {
        int applied = 0;
        Path base = root.toAbsolutePath().normalize();
        for (String rel : PENDING_HELPERS) {
            Path target = ensureInsideInstall(base, base.resolve(rel));
            Path pending = target.resolveSibling(target.getFileName() + ".pending");
            if (!Files.isRegularFile(pending)) continue;
            if (!validStaged(pending, target.getFileName().toString())) {
                log("Update: ignored a damaged or incomplete " + rel + ".pending.");
                continue;
            }
            if (tryApplyPending(pending, target, target.resolveSibling(target.getFileName() + ".bak"))) {
                applied++;
                if (!target.getFileName().toString().endsWith(".exe")) {
                    try { target.toFile().setExecutable(true, true); } catch (SecurityException ignored) { }
                }
                log("Update: applied " + rel);
            } else {
                log("Update: " + rel + " is still in use; Lark will finish it on the next launch.");
            }
        }
        for (Path jar : List.of(base.resolve("app").resolve("lark.jar"), base.resolve("lark.jar"))) {
            Path pending = jar.resolveSibling("lark.jar.pending");
            if (!Files.isRegularFile(pending)) continue;
            if (running != null && sameFile(running, jar)) {
                log("Update: " + base.relativize(jar) + " is the running jar; the launcher swaps it on the next start.");
                continue;
            }
            if (!validStaged(pending, "lark.jar")) {
                log("Update: ignored a damaged or incomplete " + base.relativize(pending) + ".");
                continue;
            }
            String staged = jarVersion(pending);
            String installed = jarVersion(jar);
            if (staged != null && installed != null && compareVersions(staged, installed) < 0) {
                // Left over from an interrupted update before a reinstall: never downgrade.
                try {
                    Files.move(pending, jar.resolveSibling("lark.jar.pending.old"), StandardCopyOption.REPLACE_EXISTING);
                    log("Update: set aside lark.jar.pending (" + staged + "), older than the installed " + installed + ".");
                } catch (IOException ignored) {
                    // Leave it; nothing was replaced.
                }
                continue;
            }
            if (tryApplyPending(pending, jar, jar.resolveSibling("lark.jar.bak"))) {
                applied++;
                log("Update: applied " + base.relativize(jar));
            }
        }
        for (String name : PENDING_LAUNCHERS) {
            Path exe = ensureInsideInstall(base, base.resolve(name));
            Path pending = exe.resolveSibling(name + ".pending");
            if (!Files.isRegularFile(pending)) continue;
            if (!validStaged(pending, name)) {
                log("Update: ignored a damaged or incomplete " + name + ".pending.");
                continue;
            }
            if (tryApplyPending(pending, exe, exe.resolveSibling(name + ".bak"))) {
                applied++;
                log("Update: applied " + name + " (takes effect the next time it starts).");
            }
        }
        return applied;
    }

    private static boolean sameFile(Path a, Path b) {
        try {
            if (Files.exists(a) && Files.exists(b)) return Files.isSameFile(a, b);
        } catch (IOException ignored) {
            // Fall back to a path comparison.
        }
        return a.toAbsolutePath().normalize().equals(b.toAbsolutePath().normalize());
    }

    /** The jar this JVM was started from, or null when running from classes. */
    static Path runningJar() {
        try {
            var location = Updates.class.getProtectionDomain().getCodeSource().getLocation();
            if (location == null) return null;
            Path path = Path.of(location.toURI());
            return Files.isRegularFile(path) ? path.toAbsolutePath().normalize() : null;
        } catch (Exception e) {
            return null;
        }
    }

    private static void log(String line) {
        System.out.println(line);
    }

    /** Writes Start Lark launchers from embedded jar resources into the install folder. */
    static void refreshLaunchers(Path installDir) {
        if (installDir == null || !Files.isDirectory(installDir)) return;
        writeLaunchResource("lark/launch/StartLark.bat", installDir.resolve("Start Lark.bat"));
        writeLaunchResource("lark/launch/StartLark.vbs", installDir.resolve("Start Lark.vbs"));
        writeLaunchResource("lark/launch/finish-update.bat", installDir.resolve("finish-update.bat"));
        writeLaunchResource("lark/launch/StopLarkClean.bat", installDir.resolve("Stop Lark and Clean Cache.bat"));
        writeLaunchResource("lark/launch/WipeLark.bat", installDir.resolve("Wipe Lark From This PC.bat"));
        writeLaunchResource("lark/launch/start-lark.sh", installDir.resolve("start-lark.sh"));
        writeLaunchResource("lark/launch/start-lark.sh", installDir.resolve("Start Lark.command"));
        chmodLaunchers(installDir, "start-lark.sh", "Start Lark.command");
    }

    /** Ensures Desktop channel marker under app/; shell helpers for unix payloads. */
    static void refreshDesktopLaunchers(Path installDir) {
        if (installDir == null || !Files.isDirectory(installDir)) return;
        Path app = appDir(installDir);
        try {
            Files.createDirectories(app);
        } catch (IOException ignored) {
            // Best-effort.
        }
        boolean setupInstall = Files.isRegularFile(installDir.resolve("Lark Desktop.exe"));
        // Setup installs: only refresh unix helpers + marker — do not scatter .bat at root.
        writeLaunchResource("lark/launch/start-lark-desktop.sh", installDir.resolve("start-lark-desktop.sh"));
        writeLaunchResource("lark/launch/start-lark-desktop.sh", installDir.resolve("Launch Lark Desktop.command"));
        writeLaunchResource("lark/launch/StampLarkAumid.ps1", app.resolve("Stamp-LarkAumid.ps1"));
        if (!setupInstall) {
            writeLaunchResource("lark/launch/StartDesktop.bat", installDir.resolve("Start Lark Desktop.bat"));
            writeLaunchResource("lark/launch/StartDesktop.vbs", app.resolve("Start Lark Desktop.vbs"));
        }
        try {
            if (!Files.isRegularFile(app.resolve("desktop.marker"))) {
                Files.writeString(app.resolve("desktop.marker"), "desktop\n");
            }
        } catch (IOException ignored) {
            // Best-effort channel marker.
        }
        chmodLaunchers(installDir, "start-lark-desktop.sh", "Launch Lark Desktop.command", "Start Lark Desktop.command");
    }

    /** Keeps Executable channel markers under app/. */
    static void refreshExecutableMarkers(Path installDir) {
        if (installDir == null || !Files.isDirectory(installDir)) return;
        Path app = appDir(installDir);
        try {
            Files.createDirectories(app);
            if (!Files.isRegularFile(app.resolve("executable.marker"))) {
                Files.writeString(app.resolve("executable.marker"), "executable\n");
            }
        } catch (IOException ignored) {
            // Best-effort.
        }
    }

    /** Writes Lark Mobile launchers (touch UI + phone pair). */
    static void refreshMobileLaunchers(Path installDir) {
        if (installDir == null || !Files.isDirectory(installDir)) return;
        writeLaunchResource("lark/launch/StartMobile.bat", installDir.resolve("Start Lark Mobile.bat"));
        writeLaunchResource("lark/launch/StartMobile.vbs", installDir.resolve("Start Lark Mobile.vbs"));
        writeLaunchResource("lark/launch/start-lark-mobile.sh", installDir.resolve("start-lark-mobile.sh"));
        writeLaunchResource("lark/launch/start-lark-mobile.sh", installDir.resolve("Start Lark Mobile.command"));
        try {
            if (!Files.isRegularFile(installDir.resolve("mobile.marker"))) {
                Files.writeString(installDir.resolve("mobile.marker"), "mobile\n");
            }
        } catch (IOException ignored) {
            // Best-effort channel marker.
        }
        chmodLaunchers(installDir, "start-lark-mobile.sh", "Start Lark Mobile.command");
    }

    private static void chmodLaunchers(Path installDir, String... names) {
        try {
            Set<PosixFilePermission> perms = EnumSet.of(
                    PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE, PosixFilePermission.OWNER_EXECUTE,
                    PosixFilePermission.GROUP_READ, PosixFilePermission.GROUP_EXECUTE,
                    PosixFilePermission.OTHERS_READ, PosixFilePermission.OTHERS_EXECUTE);
            for (String name : names) {
                Path path = installDir.resolve(name);
                if (Files.isRegularFile(path)) {
                    try {
                        Files.setPosixFilePermissions(path, perms);
                    } catch (UnsupportedOperationException ignored) {
                        // Windows.
                    }
                }
            }
        } catch (IOException ignored) {
            // Best-effort chmod.
        }
    }

    private static void writeLaunchResource(String resource, Path target) {
        try (InputStream in = Updates.class.getClassLoader().getResourceAsStream(resource)) {
            if (in == null) return;
            Files.copy(in, target, StandardCopyOption.REPLACE_EXISTING);
        } catch (IOException ignored) {
            // Keep whatever launcher is already on disk.
        }
    }

    static Path installDir() {
        String prop = System.getProperty("lark.install");
        if (prop != null && !prop.isBlank()) {
            Path dir = Path.of(prop).toAbsolutePath().normalize();
            if (Files.isDirectory(dir)) return dir;
        }
        String env = System.getenv("LARK_INSTALL");
        if (env != null && !env.isBlank()) {
            Path dir = Path.of(env).toAbsolutePath().normalize();
            if (Files.isDirectory(dir)) return dir;
        }
        try {
            var location = Lark.class.getProtectionDomain().getCodeSource().getLocation();
            if (location != null) {
                Path path = Path.of(location.toURI());
                if (Files.isRegularFile(path) && path.getFileName().toString().endsWith(".jar")) {
                    Path parent = path.getParent();
                    // Run copies live under %LOCALAPPDATA%\Lark\run — prefer -Dlark.install.
                    if (parent != null && "app".equalsIgnoreCase(parent.getFileName().toString())
                            && parent.getParent() != null) {
                        return parent.getParent();
                    }
                    return parent;
                }
            }
        } catch (Exception ignored) {
            // Fall through to the working directory.
        }
        return Path.of("").toAbsolutePath().normalize();
    }

    /** Desktop runtime folder (jar + helpers). Created on demand. */
    static Path appDir(Path installDir) {
        if (installDir == null) return Path.of("app");
        return installDir.resolve("app");
    }

    /**
     * Resolves the install jar that the launcher actually runs.
     *
     * <p>5.0.3: chosen by which jar exists, not by edition. Before 5.0.3 a portable install
     * (root lark.jar) that took the Desktop update zip got an {@code app/} folder and an
     * {@code app/desktop.marker}; every later update then wrote {@code app/lark.jar}, which the
     * portable launcher never runs, so that install stayed on the old version forever.
     */
    static Path jarFile(Path installDir) {
        if (installDir == null) throw new RequestFail(500, "Lark couldn't find its install folder.");
        Path root = installDir.toAbsolutePath().normalize();
        Path appJar = root.resolve("app").resolve("lark.jar");
        Path rootJar = root.resolve("lark.jar");
        Path chosen;
        if (Files.isRegularFile(appJar)) {
            chosen = appJar;
        } else if (Files.isRegularFile(rootJar)) {
            chosen = rootJar;
        } else {
            chosen = Desktop.isDesktop() || Files.isDirectory(root.resolve("app")) ? appJar : rootJar;
        }
        return ensureInsideInstall(root, chosen);
    }

    /**
     * Every install jar an update must replace. Normally one; both when an older update left
     * an {@code app/lark.jar} beside a portable root {@code lark.jar}, so whichever one the
     * launcher runs gets the new version.
     */
    static List<Path> jarTargets(Path installDir) {
        Path primary = jarFile(installDir);
        Path root = installDir.toAbsolutePath().normalize();
        Path appJar = root.resolve("app").resolve("lark.jar");
        Path rootJar = root.resolve("lark.jar");
        Path other = primary.equals(appJar) ? rootJar : appJar;
        if (Files.isRegularFile(other)) return List.of(primary, ensureInsideInstall(root, other));
        return List.of(primary);
    }

    static Path ensureInsideInstall(Path installDir, Path candidate) {
        Path root = installDir.toAbsolutePath().normalize();
        Path path = candidate.toAbsolutePath().normalize();
        if (!path.startsWith(root)) {
            throw new RequestFail(400, "Refusing a path outside the Lark install folder.");
        }
        try {
            if (Files.exists(path) && Files.isSymbolicLink(path)) {
                Path real = path.toRealPath();
                Path rootReal = root.toRealPath();
                if (!real.startsWith(rootReal)) {
                    throw new RequestFail(400, "Refusing a jar symlink that escapes the install folder.");
                }
            }
        } catch (RequestFail e) {
            throw e;
        } catch (IOException ignored) {
            // Existence checks are best-effort before the file is created.
        }
        return path;
    }

    static boolean isLocalhostUrl(String url) {
        if (url == null || url.isBlank()) return false;
        try {
            URI uri = URI.create(url.trim());
            String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
            return host.equals("127.0.0.1") || host.equals("localhost") || host.equals("[::1]");
        } catch (Exception e) {
            return false;
        }
    }

    public Json.Obj skip(String version) {
        settings.skippedUpdate = version == null ? "" : version.trim();
        settings.save();
        return new Json.Obj().put("ok", true).put("skippedUpdate", settings.skippedUpdate);
    }

    public Json.Obj saveFeed(String feed) {
        settings.updateFeed = feed == null ? "" : feed.trim();
        settings.save();
        return new Json.Obj().put("ok", true).put("updateFeed", settings.updateFeed);
    }

    String resolveFeed() {
        if (settings.updateFeed != null && !settings.updateFeed.isBlank()) {
            String saved = settings.updateFeed.trim();
            // Migrate persisted version-pinned official feeds, preserving custom feeds.
            if (saved.matches("(?i)https://github\\.com/TreyvoPrime/lark/releases/download/v?[0-9][0-9.]*/update\\.json")) {
                settings.updateFeed = Settings.DEFAULT_UPDATE_FEED;
                settings.save();
                return Settings.DEFAULT_UPDATE_FEED;
            }
            return saved;
        }
        String env = System.getenv("LARK_UPDATE_FEED");
        if (env != null && !env.isBlank()) return env.trim();
        Path beside = installDir();
        if (beside != null) {
            for (Path file : List.of(
                    beside.resolve("update-feed.url"),
                    beside.resolve("app").resolve("update-feed.url"))) {
                if (!Files.isRegularFile(file)) continue;
                try {
                    String line = Files.readString(file).trim().lines().findFirst().orElse("").trim();
                    if (!line.isBlank()) {
                        settings.updateFeed = line;
                        settings.save();
                        return line;
                    }
                } catch (IOException ignored) {
                    // Try the next candidate.
                }
            }
        }
        // Always fall back to the public GitHub Releases feed so updates stay available.
        return Settings.DEFAULT_UPDATE_FEED;
    }

    static int compareVersions(String a, String b) {
        int[] left = parts(a);
        int[] right = parts(b);
        // Four-part versions (3.9.7.1) stay under 4.0 without burning through 3.x minors.
        for (int i = 0; i < 4; i++) {
            if (left[i] != right[i]) return Integer.compare(left[i], right[i]);
        }
        return 0;
    }

    private static int[] parts(String version) {
        int[] out = new int[4];
        if (version == null) return out;
        String clean = version.trim();
        if (clean.startsWith("v") || clean.startsWith("V")) clean = clean.substring(1);
        String[] bits = clean.split("[^0-9]+");
        for (int i = 0; i < Math.min(4, bits.length); i++) {
            if (bits[i].isBlank()) continue;
            try {
                out[i] = Integer.parseInt(bits[i]);
            } catch (NumberFormatException ignored) {
                out[i] = 0;
            }
        }
        return out;
    }

    private String pickDownload(String feed, Json.Obj downloads) {
        if (downloads == null) return null;
        String os = System.getProperty("os.name", "").toLowerCase(Locale.ROOT);
        String key = "linux";
        if (os.contains("win")) key = "windows";
        else if (os.contains("mac")) key = "mac";
        String url = "";
        if (Mobile.isMobile()) {
            url = downloads.str("mobile-" + key, "");
            if (url.isBlank()) url = downloads.str("mobile", "");
        } else if (Desktop.isDesktop()) {
            url = downloads.str("desktop-" + key, "");
            if (url.isBlank()) url = downloads.str("desktop", "");
        } else if (Executable.isExecutable()) {
            url = downloads.str("executable-" + key, "");
            if (url.isBlank()) url = downloads.str("executable", "");
        }
        if (url.isBlank()) url = downloads.str(key, "");
        if (url.isBlank()) url = downloads.str("any", "");
        if (url.isBlank()) return null;
        return absolutize(feed, url);
    }

    private static String absolutize(String feed, String url) {
        try {
            return URI.create(feed).resolve(url).toString();
        } catch (Exception e) {
            return url;
        }
    }

    private void downloadTo(String url, Path target) throws IOException, InterruptedException {
        if (!allowedDownloadUrl(url)) {
            throw new RequestFail(400, "Blocked download host.");
        }
        HttpRequest request = HttpRequest.newBuilder(URI.create(url))
                .timeout(Duration.ofMinutes(3))
                .header("User-Agent", "Lark-IDE/" + Settings.VERSION)
                .GET()
                .build();
        HttpResponse<InputStream> response = http().send(request, HttpResponse.BodyHandlers.ofInputStream());
        if (response.statusCode() < 200 || response.statusCode() >= 300) {
            throw new RequestFail(502, "Download failed (" + response.statusCode() + ").");
        }
        URI finalUri = response.uri();
        if (finalUri != null && !allowedRedirectUrl(finalUri.toString())) {
            throw new RequestFail(400, "Update redirect pointed at a blocked host.");
        }
        try (InputStream in = response.body()) {
            Files.copy(in, target, StandardCopyOption.REPLACE_EXISTING);
        }
    }

    private static String sha256Hex(Path file) throws IOException {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            try (InputStream in = Files.newInputStream(file)) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) >= 0) digest.update(buf, 0, n);
            }
            return HexFormat.of().formatHex(digest.digest());
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IOException("SHA-256 not available", e);
        }
    }

    /** Pulls lark.jar and refreshes launchers from a release zip (Desktop app/ layout aware). */
    private void extractUpdate(Path zip, Path jarOut, Path installDir) throws IOException {
        Files.deleteIfExists(jarOut);
        boolean foundJar = false;
        Path root = installDir.toAbsolutePath().normalize();
        try (ZipInputStream zin = new ZipInputStream(Files.newInputStream(zip))) {
            ZipEntry entry;
            while ((entry = zin.getNextEntry()) != null) {
                if (entry.isDirectory()) continue;
                String name = entry.getName().replace('\\', '/');
                while (name.startsWith("./")) name = name.substring(2);
                if (name.isBlank() || name.contains("..")) continue;
                String base = name.contains("/") ? name.substring(name.lastIndexOf('/') + 1) : name;
                if ("lark.jar".equals(base)) {
                    Files.createDirectories(jarOut.getParent());
                    stageEntry(zin, entry, jarOut, "lark.jar");
                    foundJar = true;
                    continue;
                }
                if ("Lark Desktop.exe".equals(base) || "Lark.exe".equals(base)) {
                    // Windows launchers lock their own image while running. Stage beside
                    // the install; the native launcher renames .pending into place on boot.
                    Path staged = ensureInsideInstall(root, root.resolve(base + ".pending"));
                    stageEntry(zin, entry, staged, base);
                    continue;
                }
                if ("app/lark-native.exe".equals(name)) {
                    Path staged = ensureInsideInstall(root, root.resolve("app/lark-native.exe.pending"));
                    Files.createDirectories(staged.getParent());
                    stageEntry(zin, entry, staged, "lark-native.exe");
                    Path target = ensureInsideInstall(root, root.resolve("app/lark-native.exe"));
                    tryApplyPending(staged, target, target.resolveSibling("lark-native.exe.bak"));
                    continue;
                }
                if ("app/lark-git.exe".equals(name) || "app/lark-git".equals(name)
                        || "app/lark-git-linux".equals(name) || "app/lark-git-mac".equals(name)) {
                    // 5.0.1 Rust Git helper. It runs only per request, so it is normally not
                    // locked; stage + swap the same way as lark-native.exe to be safe.
                    String file = name.substring("app/".length());
                    Path staged = ensureInsideInstall(root, root.resolve("app/" + file + ".pending"));
                    Files.createDirectories(staged.getParent());
                    stageEntry(zin, entry, staged, file);
                    Path target = ensureInsideInstall(root, root.resolve("app/" + file));
                    tryApplyPending(staged, target, target.resolveSibling(file + ".bak"));
                    if (!file.endsWith(".exe")) {
                        try { target.toFile().setExecutable(true, true); } catch (SecurityException ignored) { }
                    }
                    continue;
                }
                boolean underApp = name.startsWith("app/");
                boolean topLevel = !name.contains("/");
                boolean allowed = "Start Lark.bat".equals(base) || "Start Lark.vbs".equals(base)
                        || "Start Lark Desktop.bat".equals(base) || "Start Lark Desktop.vbs".equals(base)
                        || "Start Lark Desktop.command".equals(base)
                        || "finish-update.bat".equals(base)
                        || "Stop Lark and Clean Cache.bat".equals(base)
                        || "Wipe Lark From This PC.bat".equals(base)
                        || "start-lark.sh".equals(base) || "Start Lark.command".equals(base)
                        || "Launch Lark Desktop.bat".equals(base) || "Launch Lark Desktop.vbs".equals(base)
                        || "start-lark-desktop.sh".equals(base) || "Launch Lark Desktop.command".equals(base)
                        || "Install Lark Desktop.ps1".equals(base) || "Uninstall Lark Desktop.ps1".equals(base)
                        || "Install Lark Desktop.command".equals(base)
                        || ("desktop.marker".equals(base) && Desktop.isDesktop())
                        || ("executable.marker".equals(base) && Executable.isExecutable() && !Desktop.isDesktop())
                        || "lark-bluetooth.exe".equals(base)
                        || "lark-icon.ico".equals(base) || "lark-icon.png".equals(base)
                        || "lark-icon.rgba".equals(base)
                        || "README.txt".equals(base) || "update-feed.url".equals(base);
                if (!allowed) continue;
                Path dest;
                boolean buryRuntime = Desktop.isDesktop() || Executable.isExecutable();
                if (underApp) {
                    dest = ensureInsideInstall(root, root.resolve(name));
                } else if (topLevel && ("Start Lark Desktop.bat".equals(base)
                        || "Start Lark Desktop.command".equals(base)
                        || "start-lark-desktop.sh".equals(base)
                        || "Launch Lark Desktop.bat".equals(base)
                        || "Launch Lark Desktop.command".equals(base)
                        || "Start Lark.bat".equals(base)
                        || "Start Lark.command".equals(base)
                        || "start-lark.sh".equals(base)
                        || "README.txt".equals(base)
                        || "Lark Desktop.exe".equals(base)
                        || "Lark.exe".equals(base))) {
                    dest = ensureInsideInstall(root, root.resolve(base));
                } else if (buryRuntime) {
                    // Markers, icons, feed URL belong under app/ for slim installs.
                    dest = ensureInsideInstall(root, appDir(root).resolve(base));
                } else {
                    dest = ensureInsideInstall(root, root.resolve(base));
                }
                if (dest.getParent() != null) Files.createDirectories(dest.getParent());
                Files.copy(zin, dest, StandardCopyOption.REPLACE_EXISTING);
            }
        }
        if (!foundJar) {
            throw new RequestFail(400, "That update zip didn't contain lark.jar.");
        }
    }

    /** Extracts the native Git helper only after the enclosing release zip passed SHA-256 validation. */
    private static boolean extractGitHelper(Path zip, Path installDir) throws IOException {
        String[] names = LarkGit.binaryNames();
        Path root = installDir.toAbsolutePath().normalize();
        try (ZipInputStream zin = new ZipInputStream(Files.newInputStream(zip))) {
            ZipEntry entry;
            while ((entry = zin.getNextEntry()) != null) {
                if (entry.isDirectory()) continue;
                String name = entry.getName().replace('\\', '/');
                while (name.startsWith("./")) name = name.substring(2);
                for (String helper : names) {
                    if (!name.equals("app/" + helper)) continue;
                    Path target = ensureInsideInstall(root, root.resolve("app").resolve(helper));
                    Files.createDirectories(target.getParent());
                    Path staged = target.resolveSibling(helper + ".pending");
                    stageEntry(zin, entry, staged, helper);
                    tryApplyPending(staged, target, target.resolveSibling(helper + ".bak"));
                    if (!helper.endsWith(".exe")) {
                        try { target.toFile().setExecutable(true, true); } catch (SecurityException ignored) { }
                    }
                    return Files.isRegularFile(target);
                }
            }
        }
        return false;
    }

    private Api get(String url) {
        try {
            boolean github = url.contains("api.github.com");
            HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create(url))
                    .timeout(Duration.ofSeconds(20))
                    .header("User-Agent", "Lark-IDE/" + Settings.VERSION)
                    .GET();
            if (github) {
                builder.header("Accept", "application/vnd.github+json");
                builder.header("X-GitHub-Api-Version", "2022-11-28");
            } else {
                builder.header("Accept", "application/json");
            }
            HttpResponse<String> response = http().send(builder.build(), HttpResponse.BodyHandlers.ofString());
            return Api.parse(response.statusCode(), response.body());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new RequestFail(502, "The update check was interrupted.");
        } catch (IOException e) {
            throw new RequestFail(502, "Couldn't reach the update feed.");
        }
    }

    private record Api(int status, Json.Obj obj) {
        static Api parse(int status, String raw) {
            Json.Obj obj = null;
            if (raw != null && !raw.isBlank()) {
                try {
                    Json.Value value = Json.parse(raw);
                    if (value instanceof Json.Obj o) obj = o;
                } catch (RuntimeException ignored) {
                    // Keep status only.
                }
            }
            return new Api(status, obj);
        }
    }
}
