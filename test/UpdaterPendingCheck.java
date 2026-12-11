package lark;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/** 5.0.3: pending-file swap, jar target choice for portable installs, version compare. */
public final class UpdaterPendingCheck {
    static int checks;

    static void check(boolean ok, String what) {
        checks++;
        if (!ok) throw new AssertionError(what);
    }

    static void jar(Path path, String version) throws IOException {
        Files.createDirectories(path.getParent());
        try (ZipOutputStream z = new ZipOutputStream(Files.newOutputStream(path))) {
            z.putNextEntry(new ZipEntry("lark/Settings.class"));
            // Minimal class file: magic, versions, pool count 2, one UTF-8 constant.
            byte[] v = version.getBytes(StandardCharsets.UTF_8);
            z.write(new byte[]{(byte) 0xCA, (byte) 0xFE, (byte) 0xBA, (byte) 0xBE, 0, 0, 0, 61, 0, 2, 1,
                    (byte) (v.length >> 8), (byte) v.length});
            z.write(v);
            z.closeEntry();
        }
    }

    static String read(Path p) throws IOException {
        return Files.readString(p);
    }

    public static void main(String[] args) throws Exception {
        // Version compare: "5.0" == "5.0.0" < "5.0.1" < "5.0.2" < "5.0.3"; 4.x < 5.x; four-part 3.9.7.x < 4.0.
        check(Updates.compareVersions("5.0.2", "5.0") > 0, "5.0.2 > 5.0");
        check(Updates.compareVersions("5.0.3", "5.0.2") > 0, "5.0.3 > 5.0.2");
        check(Updates.compareVersions("5.0.3", "4.9.1") > 0, "5.0.3 > 4.9.1");
        check(Updates.compareVersions("5.0.3", "4.0.1") > 0, "5.0.3 > 4.0.1");
        check(Updates.compareVersions("4.10", "4.9.1") > 0, "4.10 > 4.9.1");
        check(Updates.compareVersions("v5.0.3", "5.0.3") == 0, "v prefix ignored");
        check(Updates.compareVersions("5.0.0", "5.0") == 0, "5.0.0 == 5.0");
        check(Updates.compareVersions("3.9.7.36", "4.0") < 0, "3.9.7.36 < 4.0");

        Path tmp = Files.createTempDirectory("lark-updater-check-");

        // Desktop install: jar, native helper and the top-level launcher are swapped, backups kept.
        Path d = Files.createDirectories(tmp.resolve("desktop/app"));
        Path root = d.getParent();
        jar(d.resolve("lark.jar"), "5.0.2");
        jar(d.resolve("lark.jar.pending"), "5.0.3");
        Files.writeString(d.resolve("lark-native.exe"), "MZ-old");
        Files.writeString(d.resolve("lark-native.exe.pending"), "MZ-new");
        Files.writeString(root.resolve("Lark Desktop.exe"), "MZ-shell-old");
        Files.writeString(root.resolve("Lark Desktop.exe.pending"), "MZ-shell-new");
        int applied = Updates.applyPendingFiles(root, null);
        check(applied == 3, "three files applied, got " + applied);
        check("5.0.3".equals(Updates.jarVersion(d.resolve("lark.jar"))), "jar is 5.0.3");
        check("5.0.2".equals(Updates.jarVersion(d.resolve("lark.jar.bak"))), "old jar kept as .bak");
        check("MZ-new".equals(read(d.resolve("lark-native.exe"))), "native helper swapped");
        check("MZ-shell-new".equals(read(root.resolve("Lark Desktop.exe"))), "Lark Desktop.exe swapped");
        check(!Files.exists(d.resolve("lark.jar.pending")) && !Files.exists(root.resolve("Lark Desktop.exe.pending")), "pending cleared");

        // The running jar is left for the launcher; a damaged pending jar is never swapped in.
        Path r = Files.createDirectories(tmp.resolve("running/app"));
        jar(r.resolve("lark.jar"), "5.0.2");
        jar(r.resolve("lark.jar.pending"), "5.0.3");
        Updates.applyPendingFiles(r.getParent(), r.resolve("lark.jar"));
        check("5.0.2".equals(Updates.jarVersion(r.resolve("lark.jar"))) && Files.exists(r.resolve("lark.jar.pending")), "running jar skipped");
        Path bad = Files.createDirectories(tmp.resolve("bad/app"));
        jar(bad.resolve("lark.jar"), "5.0.2");
        Files.writeString(bad.resolve("lark.jar.pending"), "<html>not a jar");
        Files.writeString(bad.getParent().resolve("Lark Desktop.exe.pending"), "oops");
        Updates.applyPendingFiles(bad.getParent(), null);
        check("5.0.2".equals(Updates.jarVersion(bad.resolve("lark.jar"))), "damaged pending jar ignored");
        check(!Files.exists(bad.getParent().resolve("Lark Desktop.exe")), "damaged pending exe ignored");

        // An older staged jar never downgrades a newer install.
        Path o = Files.createDirectories(tmp.resolve("older/app"));
        jar(o.resolve("lark.jar"), "5.0.3");
        jar(o.resolve("lark.jar.pending"), "5.0.2");
        Updates.applyPendingFiles(o.getParent(), null);
        check("5.0.3".equals(Updates.jarVersion(o.resolve("lark.jar"))), "no downgrade");
        check(Files.exists(o.resolve("lark.jar.pending.old")), "older pending set aside");

        // A busy .bak (still-running old exe) doesn't block the swap.
        Path b = Files.createDirectories(tmp.resolve("bak/app"));
        Files.writeString(b.resolve("lark-git.exe"), "MZ-2");
        Files.writeString(b.resolve("lark-git.exe.pending"), "MZ-3");
        Files.createDirectories(b.resolve("lark-git.exe.bak"));
        Files.writeString(b.resolve("lark-git.exe.bak/inside"), "x");
        Updates.applyPendingFiles(b.getParent(), null);
        check("MZ-3".equals(read(b.resolve("lark-git.exe"))), "swap despite busy .bak");

        // Portable install (root lark.jar) that an old update gave an app/ folder and app/lark.jar.
        Path p = Files.createDirectories(tmp.resolve("portable/app"));
        jar(p.getParent().resolve("lark.jar"), "4.8.10");
        jar(p.resolve("lark.jar"), "4.8.10");
        System.clearProperty("lark.desktop");
        check(Updates.jarFile(p.getParent()).equals(p.resolve("lark.jar").toAbsolutePath().normalize())
                || Updates.jarFile(p.getParent()).equals(p.getParent().resolve("lark.jar").toAbsolutePath().normalize()), "jarFile inside install");
        check(Updates.jarTargets(p.getParent()).size() == 2, "both jars are update targets");
        Path only = Files.createDirectories(tmp.resolve("portable2"));
        jar(only.resolve("lark.jar"), "4.8.10");
        Files.createDirectories(only.resolve("app"));
        check(Updates.jarFile(only).equals(only.resolve("lark.jar").toAbsolutePath().normalize()), "portable root jar chosen when app/lark.jar is absent");
        Path desk = Files.createDirectories(tmp.resolve("desktop2/app"));
        jar(desk.resolve("lark.jar"), "5.0.0");
        check(Updates.jarFile(desk.getParent()).equals(desk.resolve("lark.jar").toAbsolutePath().normalize()), "desktop app jar chosen");

        // Missing helpers are detected per OS.
        Path m = Files.createDirectories(tmp.resolve("missing/app"));
        jar(m.resolve("lark.jar"), "5.0.3");
        List<String> missing = new Updates(Settings.load()).missingHelpers(m.getParent());
        String os = System.getProperty("os.name", "").toLowerCase();
        if (os.contains("win")) check(missing.contains("app/lark-git.exe"), "missing lark-git.exe detected");
        else if (os.contains("mac")) check(missing.equals(List.of("app/lark-git-mac")), "missing lark-git-mac detected");
        else check(missing.equals(List.of("app/lark-git-linux")), "missing lark-git-linux detected: " + missing);
        Files.writeString(m.resolve(os.contains("win") ? "lark-git.exe" : os.contains("mac") ? "lark-git-mac" : "lark-git-linux"), "x");
        List<String> after = new Updates(Settings.load()).missingHelpers(m.getParent());
        check(!after.contains("app/lark-git-linux") && !after.contains("app/lark-git-mac") && !after.contains("app/lark-git.exe"), "present git helper not missing");

        // Windows relaunch of old shells goes through WMI, outside the shell's kill-on-close job.
        String cmd = Updates.relaunchCommand(Path.of("/tmp/Lark Install/Lark Desktop.exe"));
        check(cmd.contains("Invoke-CimMethod") && cmd.contains("Win32_Process") && cmd.contains("Lark Desktop.exe"), "WMI relaunch command");
        check(Updates.psQuote("a'b").equals("'a''b'"), "PowerShell quoting");

        System.out.println("UpdaterPendingCheck passed (" + checks + " checks)");
    }
}
