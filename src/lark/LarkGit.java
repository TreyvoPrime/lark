package lark;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

/**
 * Java side of the Rust {@code lark-git} helper. Java only locates the binary, hands it one
 * JSON request on stdin (the GitHub token travels only inside that request, never on the
 * command line or in a file) and returns the helper's JSON answer. Every Git decision
 * (fast-forward only, dirty-tree refusal, hook suppression, branch rules) lives in Rust.
 */
final class LarkGit {
    private LarkGit() {}

    static final Set<String> OPS = Set.of("pull", "clone", "changes", "diff", "stage", "unstage", "commit", "branches", "switch");
    /** Operations that change the working tree or history. */
    static final Set<String> WRITES = Set.of("pull", "stage", "unstage", "commit", "switch");

    /** The plain platform file name (lark-git.exe on Windows, lark-git elsewhere). */
    static String binaryName() {
        boolean windows = System.getProperty("os.name", "").toLowerCase(Locale.ROOT).contains("win");
        return windows ? "lark-git.exe" : "lark-git";
    }

    /**
     * Helper file names to look for, most specific first. The shared update zip carries the
     * Linux/Mac helpers as app/lark-git-linux / app/lark-git-mac next to the Windows app/lark-git.exe.
     */
    static String[] binaryNames() {
        String os = System.getProperty("os.name", "").toLowerCase(Locale.ROOT);
        if (os.contains("win")) return new String[]{"lark-git.exe"};
        // The suffixed helpers come from the shared update zip, so they are the newest; a plain
        // app/lark-git from an older install zip is only a fallback.
        if (os.contains("mac") || os.contains("darwin")) return new String[]{"lark-git-mac", "lark-git"};
        return new String[]{"lark-git-linux", "lark-git"};
    }

    static Path find() {
        String override = System.getProperty("lark.git.helper", "");
        if (!override.isBlank()) {
            Path candidate = Path.of(override).toAbsolutePath().normalize();
            return Files.isRegularFile(candidate) ? candidate : null;
        }
        String[] names = binaryNames();
        Path install = Updates.installDir();
        if (install != null) {
            for (String bin : names) {
                for (Path c : new Path[]{install.resolve("app").resolve(bin), install.resolve(bin)}) {
                    if (Files.isRegularFile(c)) return c;
                }
            }
        }
        Path cwd = Path.of("").toAbsolutePath().normalize();
        for (String bin : names) {
          for (Path base : new Path[]{cwd, cwd.getParent()}) {
            if (base == null) continue;
            for (Path c : new Path[]{
                    base.resolve("app").resolve(bin),
                    base.resolve("native").resolve("lark-git").resolve("target").resolve("release").resolve(bin),
                    base.resolve("packaging").resolve("desktop").resolve("bin").resolve(bin)}) {
                if (Files.isRegularFile(c)) return c;
            }
          }
        }
        return null;
    }

    static String missingMessage() {
        String os = System.getProperty("os.name", "this computer");
        return "Lark's Git helper (" + binaryName() + ") isn't installed for " + os
                + ", so Pull, Changed files and Switch branch are unavailable. Reinstall Lark 5.0.1 for this computer, "
                + "or use the Terminal (for example: git pull --ff-only).";
    }

    /**
     * A partial update, interrupted copy, or over-eager antivirus can remove the small native
     * helper while leaving the IDE otherwise usable.  Repair that one signed release payload on
     * demand instead of making the Git panel a permanent dead end.  An explicit helper override
     * is intentionally never repaired: it belongs to a developer/test environment, not to the
     * installed application.
     */
    private static boolean repairMissingHelper() {
        if (!System.getProperty("lark.git.helper", "").isBlank()) return false;
        try {
            return new Updates(Settings.load()).repairGitHelper();
        } catch (RuntimeException ignored) {
            // Keep the original, actionable missing-helper response if the user is offline or
            // the signed release payload cannot be retrieved.
            return false;
        }
    }

    /** Run one helper request. Never logs the request (it may carry the GitHub token). */
    static Json.Obj call(String op, Path project, Json.Obj fields, long timeoutSeconds) {
        if (!OPS.contains(op)) throw new RequestFail(400, "Unknown Git action.");
        Path helper = find();
        if (helper == null && repairMissingHelper()) helper = find();
        if (helper == null) throw new RequestFail(503, missingMessage());
        Json.Obj req = new Json.Obj().put("id", 1).put("op", op).put("dir", project.toAbsolutePath().normalize().toString());
        if (fields != null) for (String key : fields.keys()) req.put(key, fields.get(key));
        Process process;
        try {
            ProcessBuilder builder = new ProcessBuilder(helper.toString(), "once")
                    .directory(project.toFile())
                    .redirectError(ProcessBuilder.Redirect.DISCARD);
            builder.environment().keySet().removeIf(k -> k.toUpperCase(Locale.ROOT).startsWith("GIT_"));
            process = builder.start();
        } catch (IOException e) {
            throw new RequestFail(503, "Lark's Git helper couldn't start (" + safe(e.getMessage()) + "). " + missingMessage());
        }
        try {
            CompletableFuture<String> reply = CompletableFuture.supplyAsync(() -> {
                try (BufferedReader in = new BufferedReader(new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8))) {
                    return in.readLine();
                } catch (IOException e) {
                    return null;
                }
            });
            try (Writer w = new OutputStreamWriter(process.getOutputStream(), StandardCharsets.UTF_8)) {
                w.write(req.write());
                w.write('\n');
            } catch (IOException ignored) {
                // The helper exited early; the missing reply below explains it.
            }
            String line = reply.get(timeoutSeconds, TimeUnit.SECONDS);
            if (line == null || line.isBlank()) {
                throw new RequestFail(500, "Lark's Git helper stopped unexpectedly. Nothing was changed by Lark; try again, or use the Terminal.");
            }
            Json.Obj res;
            try {
                res = Json.parseObj(line);
            } catch (RuntimeException bad) {
                throw new RequestFail(502, "Lark's Git helper sent an answer Lark couldn't read. Reinstall Lark, or use the Terminal.");
            }
            res.put("engine", "lark-git");
            return res;
        } catch (java.util.concurrent.TimeoutException e) {
            throw new RequestFail(504, "Git took too long to answer. Check your connection and try again.");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new RequestFail(500, "The Git action was interrupted.");
        } catch (java.util.concurrent.ExecutionException | RuntimeException e) {
            if (e instanceof RequestFail rf) throw rf;
            throw new RequestFail(500, "Lark's Git helper sent an answer Lark couldn't read.");
        } finally {
            try {
                if (!process.waitFor(2, TimeUnit.SECONDS)) process.destroyForcibly();
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                process.destroyForcibly();
            }
        }
    }

    private static String safe(String s) {
        return s == null ? "unknown error" : s.replaceAll("[\\r\\n]+", " ");
    }
}
