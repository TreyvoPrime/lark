package lark;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.TimeUnit;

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
        System.out.println("LarkGit checks passed");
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
