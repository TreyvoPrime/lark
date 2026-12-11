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

    /** Smallest structurally valid PE: DOS header (e_lfanew 64), PE header, one section covering the rest. */
    static byte[] pe(int total, byte marker) {
        byte[] v = new byte[total];
        v[0] = 'M'; v[1] = 'Z';
        v[0x3C] = 64;
        v[64] = 'P'; v[65] = 'E';
        v[70] = 1; // one section
        int sec = 88;
        int raw = total - 128;
        v[sec + 16] = (byte) raw; v[sec + 17] = (byte) (raw >> 8);
        v[sec + 20] = (byte) 128;
        v[total - 1] = marker;
        return v;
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
        Files.write(d.resolve("lark-native.exe"), pe(200, (byte) 1));
        Files.write(d.resolve("lark-native.exe.pending"), pe(300, (byte) 2));
        Files.write(root.resolve("Lark Desktop.exe"), pe(200, (byte) 1));
        Files.write(root.resolve("Lark Desktop.exe.pending"), pe(300, (byte) 3));
        int applied = Updates.applyPendingFiles(root, null);
        check(applied == 3, "three files applied, got " + applied);
        check("5.0.3".equals(Updates.jarVersion(d.resolve("lark.jar"))), "jar is 5.0.3");
        check("5.0.2".equals(Updates.jarVersion(d.resolve("lark.jar.bak"))), "old jar kept as .bak");
        check(java.util.Arrays.equals(Files.readAllBytes(d.resolve("lark-native.exe")), pe(300, (byte) 2)), "native helper swapped");
        check(java.util.Arrays.equals(Files.readAllBytes(root.resolve("Lark Desktop.exe")), pe(300, (byte) 3)), "Lark Desktop.exe swapped");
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
        Files.write(b.resolve("lark-git.exe"), pe(200, (byte) 1));
        Files.write(b.resolve("lark-git.exe.pending"), pe(300, (byte) 4));
        Files.createDirectories(b.resolve("lark-git.exe.bak"));
        Files.writeString(b.resolve("lark-git.exe.bak/inside"), "x");
        Updates.applyPendingFiles(b.getParent(), null);
        check(java.util.Arrays.equals(Files.readAllBytes(b.resolve("lark-git.exe")), pe(300, (byte) 4)), "swap despite busy .bak");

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


        // Interrupted update: a staged file is only visible as .pending once complete and valid.
        Path st = Files.createDirectories(tmp.resolve("staging/app"));
        Path realJar = Path.of(args.length > 0 ? args[0] : "/tmp/lark.jar");
        Path realExe = Path.of(args.length > 1 ? args[1] : "/tmp/lark-native.exe");
        if (Files.isRegularFile(realJar) && Files.isRegularFile(realExe)) {
            byte[] jarBytes = Files.readAllBytes(realJar);
            byte[] exeBytes = Files.readAllBytes(realExe);
            Path dest = st.resolve("lark.jar.pending");
            ZipEntry e = new ZipEntry("app/lark.jar");
            e.setSize(jarBytes.length);
            Updates.stageEntry(new java.io.ByteArrayInputStream(jarBytes), e, dest, "lark.jar");
            check(Files.isRegularFile(dest) && !Files.exists(st.resolve("lark.jar.pending.part")), "complete jar staged as .pending, no .part left");

            // Short write: entry declares more bytes than arrive.
            Path dest2 = st.resolve("short.jar.pending");
            ZipEntry shortEntry = new ZipEntry("app/lark.jar");
            shortEntry.setSize(jarBytes.length + 10);
            boolean failed = false;
            try {
                Updates.stageEntry(new java.io.ByteArrayInputStream(jarBytes), shortEntry, dest2, "lark.jar");
            } catch (IOException ex) {
                failed = true;
            }
            check(failed && !Files.exists(dest2) && !Files.exists(st.resolve("short.jar.pending.part")), "short write never becomes .pending");

            // Truncated jar whose size matches the (wrong) entry size: structure check rejects it.
            byte[] cut = java.util.Arrays.copyOf(jarBytes, jarBytes.length / 2);
            ZipEntry cutEntry = new ZipEntry("app/lark.jar");
            cutEntry.setSize(cut.length);
            Path dest3 = st.resolve("cut.jar.pending");
            failed = false;
            try {
                Updates.stageEntry(new java.io.ByteArrayInputStream(cut), cutEntry, dest3, "lark.jar");
            } catch (IOException ex) {
                failed = true;
            }
            check(failed && !Files.exists(dest3), "truncated jar never becomes .pending");

            // A crash mid-write leaves only .part, which boot ignores.
            jar(st.resolve("lark.jar"), "5.0.2");
            Files.write(st.resolve("lark.jar.pending.part"), cut);
            Files.deleteIfExists(dest);
            Updates.applyPendingFiles(st.getParent(), null);
            check("5.0.2".equals(Updates.jarVersion(st.resolve("lark.jar"))), ".part file ignored at boot");

            // A half-written .pending left by an older updater is not swapped in.
            Files.write(st.resolve("lark.jar.pending"), cut);
            Updates.applyPendingFiles(st.getParent(), null);
            check("5.0.2".equals(Updates.jarVersion(st.resolve("lark.jar"))), "truncated pending jar not swapped");
            Path exeDest = st.getParent().resolve("Lark Desktop.exe");
            Files.writeString(exeDest, "old shell");
            Files.write(exeDest.resolveSibling("Lark Desktop.exe.pending"), java.util.Arrays.copyOf(exeBytes, exeBytes.length / 2));
            Updates.applyPendingFiles(st.getParent(), null);
            check("old shell".equals(read(exeDest)), "truncated pending exe not swapped");
            Files.write(exeDest.resolveSibling("Lark Desktop.exe.pending"), exeBytes);
            Updates.applyPendingFiles(st.getParent(), null);
            check(Files.size(exeDest) == exeBytes.length, "complete pending exe swapped");

            // Sidecar hash mismatch blocks the swap.
            Files.writeString(exeDest, "old shell");
            Files.write(exeDest.resolveSibling("Lark Desktop.exe.pending"), exeBytes);
            Files.writeString(exeDest.resolveSibling("Lark Desktop.exe.pending.sha256"), "00");
            Updates.applyPendingFiles(st.getParent(), null);
            check("old shell".equals(read(exeDest)), "sidecar hash mismatch blocks swap");
            check(Updates.validStructure(realExe, "lark-native.exe") && !Updates.validStructure(Path.of("/nonexistent"), "x.exe"), "structure helpers");
        } else {
            System.out.println("real release files not found; staging tests skipped");
        }

        System.out.println("UpdaterPendingCheck passed (" + checks + " checks)");
    }
}
