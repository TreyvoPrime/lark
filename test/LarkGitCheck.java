package lark;

import com.sun.net.httpserver.HttpServer;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.TimeUnit;
import java.util.stream.Stream;

/** 5.0.1: Java side of Pull / Changed files / Switch branch (the Git logic itself is tested in Rust). */
public final class LarkGitCheck {
    public static void main(String[] args) throws Exception {
        Path tmp = Files.createTempDirectory("lark-git-check-");

        // Unknown ops never reach the helper.
        expectFail(() -> LarkGit.call("rm -rf", tmp, null, 5), 400);
        check(LarkGit.WRITES.contains("pull") && LarkGit.WRITES.contains("commit") && LarkGit.WRITES.contains("switch")
                && LarkGit.WRITES.contains("stage") && !LarkGit.WRITES.contains("changes") && !LarkGit.WRITES.contains("diff"),
                "write ops are Share-guarded, reads are not");

        // Missing helper: a clear 503, not a crash or a silent no-op.
        System.setProperty("lark.git.helper", tmp.resolve("nope").toString());
        check(LarkGit.find() == null, "override to a missing file finds nothing");
        RequestFail missing = expectFail(() -> LarkGit.call("changes", tmp, null, 5), 503);
        check(missing.getMessage().contains("Git helper") && missing.getMessage().contains("git pull --ff-only"), "missing helper message");

        // An explicit override is never downloaded or overwritten by self-repair.
        check(LarkGit.find() == null, "missing override stays missing");

        Path helper = Path.of("native/lark-git/target/release/" + LarkGit.binaryName()).toAbsolutePath();
        if (!Files.isRegularFile(helper)) {
            System.out.println("LarkGit checks passed (helper not built; live checks skipped)");
            return;
        }
        System.setProperty("lark.git.helper", helper.toString());
        Path repo = Files.createDirectories(tmp.resolve("repo"));
        git(repo, "init", "-q", "-b", "main");
        Files.writeString(repo.resolve("A.java"), "class A {}\n");
        git(repo, "add", "A.java");
        git(repo, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "first");

        Json.Obj clean = LarkGit.call("changes", repo, null, 30);
        check(clean.bool("ok") && "lark-git".equals(clean.str("engine")), "changes answers: " + clean.write());
        Files.writeString(repo.resolve("A.java"), "class A { int x; }\n");
        Files.writeString(repo.resolve("B.java"), "class B {}\n");
        String dirty = LarkGit.call("changes", repo, null, 30).write();
        check(dirty.contains("Modified") && dirty.contains("New") && dirty.contains("B.java"), "labels: " + dirty);

        // Pull without a remote: a friendly outcome, and the token never comes back in the reply.
        String token = "ghu_" + "Z".repeat(36);
        Json.Obj pull = LarkGit.call("pull", repo, new Json.Obj().put("token", token), 30);
        check(!pull.write().contains(token), "token is never echoed");
        check(pull.write().contains("dirty") || pull.write().contains("no-remote"), "pull outcome: " + pull.write());
        check(!Files.readString(repo.resolve(".git/config")).contains(token), "token is never written to .git/config");

        // Repeated Home clones: an existing folder gives the clear choice before any download.
        Settings settings = Settings.loadFrom(tmp.resolve("settings.json"));
        Projects projects = new Projects(settings);
        Files.createDirectories(projects.root().resolve("demo"));
        check(projects.nameTaken("demo") && !projects.nameTaken("demo-two"), "nameTaken");
        settings.githubToken = "ghu_example";
        settings.githubLogin = "octocat";
        RequestFail clash = expectFail(() -> new GitHub(settings).pull(projects, "octocat", "demo", "main", ""), 409);
        check(clash.getMessage().equals("A folder with this name already exists. Open it or pick a new name."), "clash message");
        cloneChecks(tmp, helper);
        unixUpdateZipChecks(tmp, helper);
        System.out.println("LarkGit checks passed");
    }

    /** Home "Clone Repository": real git clone via lark-git; plain download (with a note) without Git. */
    private static void cloneChecks(Path tmp, Path helper) throws Exception {
        // 1. Helper protocol: a real clone has .git, history, and never stores the token.
        Path remote = tmp.resolve("remote.git");
        Path seed = Files.createDirectories(tmp.resolve("seed"));
        git(tmp, "init", "-q", "--bare", "-b", "main", remote.toString());
        git(seed, "init", "-q", "-b", "main");
        Files.writeString(seed.resolve("Main.java"), "class Main {}\n");
        git(seed, "add", ".");
        git(seed, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "first");
        git(seed, "push", "-q", remote.toString(), "main");
        Path target = tmp.resolve("projects").resolve("cloned");
        Files.createDirectories(target.getParent());
        String token = "ghu_" + "C".repeat(36);
        Json.Obj req = new Json.Obj().put("id", 1).put("op", "clone").put("dir", tmp.toString())
                .put("url", remote.toString()).put("branch", "main").put("target", target.toString()).put("token", token);
        ProcessBuilder pb = new ProcessBuilder(helper.toString(), "once").redirectError(ProcessBuilder.Redirect.DISCARD);
        pb.environment().put("LARK_GIT_TEST_LOCAL_REMOTES", "1"); // lets the helper clone a local bare repo
        Process p = pb.start();
        try (OutputStream out = p.getOutputStream()) { out.write((req.write() + "\n").getBytes(StandardCharsets.UTF_8)); }
        String reply = new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        p.waitFor(60, TimeUnit.SECONDS);
        check(reply.contains("\"cloned\"") && Files.isDirectory(target.resolve(".git")), "clone made a .git folder: " + reply);
        check(!reply.contains(token), "token not echoed by clone");
        String cfg = Files.readString(target.resolve(".git/config"));
        check(!cfg.contains(token) && !cfg.toLowerCase().contains("extraheader"), "token not in .git/config");
        check(LarkGit.call("changes", target, null, 30).bool("ok"), "Changed files works on a clone");
        // Existing folder: the helper refuses and leaves it alone.
        p = pb.start();
        try (OutputStream out = p.getOutputStream()) { out.write((req.write() + "\n").getBytes(StandardCharsets.UTF_8)); }
        check(new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8).contains("\"exists\""), "existing folder refused");

        // 2. Without Git/helper: old API download plus a clear note (fake GitHub API on loopback).
        HttpServer api = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        api.createContext("/", ex -> {
            String path = ex.getRequestURI().getPath();
            String body;
            if (path.endsWith("/git/trees/main")) {
                body = "{\"truncated\":false,\"tree\":[{\"type\":\"blob\",\"path\":\"Main.java\",\"size\":13,\"sha\":\"abc123\"}]}";
            } else if (path.endsWith("/git/blobs/abc123")) {
                body = "{\"content\":\"" + java.util.Base64.getEncoder().encodeToString("class Main {}".getBytes(StandardCharsets.UTF_8)) + "\"}";
            } else {
                body = "{\"message\":\"Not Found\"}";
            }
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(path.contains("/git/") || path.startsWith("/user") ? 200 : 404, bytes.length);
            ex.getResponseBody().write(bytes);
            ex.close();
        });
        api.start();
        try {
            Settings settings = Settings.loadFrom(tmp.resolve("clone-settings.json"));
            settings.githubToken = "ghu_example";
            settings.githubLogin = "octocat";
            Projects projects = new Projects(settings);
            GitHub gh = new GitHub(settings, URI.create("http://127.0.0.1:" + api.getAddress().getPort()));
            System.setProperty("lark.git.helper", tmp.resolve("no-helper").toString());
            Json.Obj res = gh.pull(projects, "octocat", "demo-repo", "main", "");
            check(res.bool("ok") && !res.bool("git"), "fallback is a plain download: " + res.write());
            check(res.str("note", "").contains("Git features") || res.str("note", "").contains("Pull, Changed files and Switch branch need Git"), "fallback note: " + res.write());
            check(!Files.exists(projects.projectDir(res.str("id")).resolve(".git")), "fallback has no .git");
            // Repeated clone into the same name: the clear folder-exists message, not a dead button.
            RequestFail again = expectFail(() -> gh.pull(projects, "octocat", "demo-repo", "main", ""), 409);
            check(again.getMessage().contains("already exists"), "repeat clone message");
            // A second clone under another name works.
            check(gh.pull(projects, "octocat", "demo-repo", "main", "demo-two").bool("ok"), "second clone with a new name");
            // 3. Real clone through the Java path. The wrapper maps github.com/octocat/demo-repo.git
            //    to a local bare repo and sets LARK_GIT_TEST_LOCAL_REMOTES=1 for the helper.
            String wrapper = System.getProperty("lark.test.cloneWrapper", "");
            if (!wrapper.isBlank()) {
                System.setProperty("lark.git.helper", wrapper);
                Json.Obj real = gh.pull(projects, "octocat", "demo-repo", "main", "real-clone");
                Path cloned = projects.projectDir(real.str("id"));
                check(real.bool("ok") && real.bool("git") && !real.write().contains("\"note\""), "real clone: " + real.write());
                check(Files.isDirectory(cloned.resolve(".git")), "real clone has .git");
                check(LarkGit.call("changes", cloned, null, 30).bool("ok"), "Changed files works on the Java clone");
                Json.Obj br = LarkGit.call("branches", cloned, null, 30);
                check(br.write().contains("main"), "Switch branch sees main: " + br.write());
                try (Stream<Path> all = Files.walk(projects.root())) {
                    for (Path f : all.filter(Files::isRegularFile).toList()) {
                        if (f.toString().contains(".git")) {
                            check(!Files.readString(f, StandardCharsets.ISO_8859_1).contains("ghu_example"), "token not stored in " + f);
                        }
                    }
                }
                // Lark's own .lark.json must not show up as a new file in Changed files.
                check(Files.isRegularFile(cloned.resolve(".lark.json")), "clone has .lark.json");
                String exclude = Files.readString(cloned.resolve(".git/info/exclude"));
                check(exclude.lines().anyMatch(l -> l.trim().equals("/.lark.json")), "exclude lists /.lark.json: " + exclude);
                Files.createDirectories(cloned.resolve(".lark-out"));
                Files.writeString(cloned.resolve(".lark-out/Main.class"), "x");
                Json.Obj ch = LarkGit.call("changes", cloned, null, 30);
                check(!ch.write().contains(".lark.json") && !ch.write().contains(".lark-out"), "Lark files hidden from Changed files: " + ch.write());
                Files.writeString(cloned.resolve("User.java"), "class User {}\n");
                check(LarkGit.call("changes", cloned, null, 30).write().contains("User.java"), "user files still listed");
                String before = Files.readString(cloned.resolve(".git/info/exclude"));
                Projects.excludeLarkFilesFromGit(cloned);
                check(before.equals(Files.readString(cloned.resolve(".git/info/exclude"))), "exclude entries aren't duplicated");
                RequestFail dup = expectFail(() -> gh.pull(projects, "octocat", "demo-repo", "main", "real-clone"), 409);
                check(dup.getMessage().equals("A folder with this name already exists. Open it or pick a new name."), "real clone repeat message");
                System.out.println("real clone via lark-git checked");
            }
        } finally {
            api.stop(0);
        }
    }

    /**
     * 5.0.1: the shared update zip carries app/lark-git-linux (and app/lark-git-mac when built).
     * The updater must extract them and the Linux/Mac lookup must find them.
     */
    private static void unixUpdateZipChecks(Path tmp, Path helper) throws Exception {
        String os = System.getProperty("os.name", "").toLowerCase(java.util.Locale.ROOT);
        String unixName = os.contains("mac") || os.contains("darwin") ? "lark-git-mac" : "lark-git-linux";
        Path zip = tmp.resolve("update.zip");
        try (java.util.zip.ZipOutputStream z = new java.util.zip.ZipOutputStream(Files.newOutputStream(zip))) {
            z.putNextEntry(new java.util.zip.ZipEntry("app/lark.jar"));
            z.write("jar".getBytes(StandardCharsets.UTF_8));
            z.closeEntry();
            for (String n : new String[]{"lark-git.exe", "lark-git-linux", "lark-git-mac"}) {
                z.putNextEntry(new java.util.zip.ZipEntry("app/" + n));
                Files.copy(helper, z);
                z.closeEntry();
            }
        }
        Path install = Files.createDirectories(tmp.resolve("install-unix"));
        Updates updates = new Updates(Settings.loadFrom(tmp.resolve("upd-settings.json")));
        java.lang.reflect.Method m = Updates.class.getDeclaredMethod("extractUpdate", Path.class, Path.class, Path.class);
        m.setAccessible(true);
        m.invoke(updates, zip, install.resolve("app/lark.jar.pending"), install);
        check(Files.isRegularFile(install.resolve("app/lark-git-linux")), "updater extracts app/lark-git-linux");
        check(Files.isRegularFile(install.resolve("app/lark-git-mac")), "updater extracts app/lark-git-mac");
        // The on-demand repair path must restore just this platform's helper, without touching
        // the jar or any other runtime file.
        Path repairInstall = Files.createDirectories(tmp.resolve("install-repair"));
        java.lang.reflect.Method repair = Updates.class.getDeclaredMethod("extractGitHelper", Path.class, Path.class);
        repair.setAccessible(true);
        check((Boolean) repair.invoke(null, zip, repairInstall), "missing helper is recovered from signed payload");
        check(Files.isRegularFile(repairInstall.resolve("app").resolve(LarkGit.binaryName())), "repaired helper has platform name");
        check(!Files.exists(repairInstall.resolve("app/lark.jar")), "helper repair does not replace the jar");
        if (!os.contains("win")) {
            check(Files.isExecutable(install.resolve("app/" + unixName)), "unix helper is executable after update");
            String old = System.getProperty("lark.install");
            String oldHelper = System.getProperty("lark.git.helper");
            try {
                System.clearProperty("lark.git.helper");
                System.setProperty("lark.install", install.toString());
                Path found = LarkGit.find();
                check(found != null && found.equals(install.resolve("app/" + unixName)), "find() uses the OS-suffixed helper: " + found);
                // An older plain app/lark-git (from the Linux/Mac install zip) never gets updated,
                // so the OS-suffixed helper from the update zip wins.
                Files.copy(helper, install.resolve("app/lark-git"));
                check(install.resolve("app/" + unixName).equals(LarkGit.find()), "OS-suffixed helper preferred over plain app/lark-git");
                Files.delete(install.resolve("app/" + unixName));
                check(install.resolve("app/lark-git").equals(LarkGit.find()), "plain app/lark-git is the fallback");
            } finally {
                if (old == null) System.clearProperty("lark.install"); else System.setProperty("lark.install", old);
                if (oldHelper != null) System.setProperty("lark.git.helper", oldHelper);
            }
        }
        System.out.println("unix update zip checks passed");
    }

    private static void git(Path dir, String... args) throws Exception {
        String[] cmd = new String[args.length + 1];
        cmd[0] = "git";
        System.arraycopy(args, 0, cmd, 1, args.length);
        Process p = new ProcessBuilder(cmd).directory(dir.toFile()).redirectErrorStream(true).start();
        p.getInputStream().readAllBytes();
        if (!p.waitFor(30, TimeUnit.SECONDS) || p.exitValue() != 0) throw new AssertionError("git failed: " + String.join(" ", args));
    }

    private static RequestFail expectFail(Runnable r, int status) {
        try {
            r.run();
        } catch (RequestFail f) {
            check(f.status == status, "expected " + status + " got " + f.status + ": " + f.getMessage());
            return f;
        }
        throw new AssertionError("expected RequestFail " + status);
    }

    private static void check(boolean ok, String what) {
        if (!ok) throw new AssertionError("LarkGitCheck failed: " + what);
    }
}
