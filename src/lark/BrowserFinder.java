package lark;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.function.Function;
import java.util.function.Predicate;

/**
 * Finds a Chromium-family browser that supports {@code --app} windows, so Lark opens as its own
 * window instead of a browser tab. Discovery is pure (env + file checks are injected) so it can
 * be tested on any OS.
 */
final class BrowserFinder {
    private BrowserFinder() {}

    /** A browser Lark can open in app mode: either a binary path or a macOS app bundle name. */
    record Candidate(String label, Path binary, String macApp) {}

    /** Relative install locations under Program Files, Program Files (x86) and LocalAppData. */
    static final String[][] WINDOWS_LAYOUTS = {
            {"Microsoft Edge", "Microsoft", "Edge", "Application", "msedge.exe"},
            {"Google Chrome", "Google", "Chrome", "Application", "chrome.exe"},
            {"Brave", "BraveSoftware", "Brave-Browser", "Application", "brave.exe"},
            {"Chromium", "Chromium", "Application", "chrome.exe"},
            {"Vivaldi", "Vivaldi", "Application", "vivaldi.exe"},
    };
    static final String[] WINDOWS_APP_PATHS = {"msedge.exe", "chrome.exe", "brave.exe", "vivaldi.exe"};
    static final String[] MAC_APPS = {"Google Chrome", "Microsoft Edge", "Chromium", "Brave Browser", "Vivaldi"};
    static final String[] LINUX_BINARIES = {
            "google-chrome", "google-chrome-stable", "chromium", "chromium-browser",
            "microsoft-edge", "microsoft-edge-stable", "brave-browser", "brave", "vivaldi", "vivaldi-stable"
    };
    static final String[] LINUX_FIXED = {
            "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/opt/google/chrome/chrome",
            "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium",
            "/usr/bin/microsoft-edge", "/opt/microsoft/msedge/msedge",
            "/usr/bin/brave-browser", "/opt/brave.com/brave/brave", "/usr/bin/vivaldi"
    };

    /**
     * Windows: every Program Files root (64-bit, x86 and the 64-bit alias), per-user installs in
     * LocalAppData, then the registry App Paths. 5.0.0 only checked %ProgramFiles% for Edge, but
     * Edge normally installs under "Program Files (x86)", so PCs without Chrome got a browser tab.
     */
    static List<Candidate> windows(Map<String, String> env, Predicate<Path> isFile, Function<String, String> appPathLookup) {
        LinkedHashSet<String> roots = new LinkedHashSet<>();
        for (String key : new String[]{"LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432"}) {
            String v = env.get(key);
            if (v != null && !v.isBlank()) roots.add(v);
        }
        String drive = env.getOrDefault("SystemDrive", "C:");
        roots.add(drive + "\\Program Files");
        roots.add(drive + "\\Program Files (x86)");
        List<Candidate> out = new ArrayList<>();
        LinkedHashSet<Path> seen = new LinkedHashSet<>();
        for (String[] layout : WINDOWS_LAYOUTS) {
            for (String root : roots) {
                Path p = Path.of(root, java.util.Arrays.copyOfRange(layout, 1, layout.length));
                if (isFile.test(p) && seen.add(p)) out.add(new Candidate(layout[0], p, null));
            }
        }
        for (String exe : WINDOWS_APP_PATHS) {
            String found = appPathLookup == null ? null : appPathLookup.apply(exe);
            if (found == null || found.isBlank()) continue;
            Path p = Path.of(found.replace("\"", "").trim());
            if (isFile.test(p) && seen.add(p)) out.add(new Candidate(exe, p, null));
        }
        return out;
    }

    static List<Candidate> mac(String home, Predicate<Path> isDir) {
        List<Candidate> out = new ArrayList<>();
        for (String app : MAC_APPS) {
            for (Path base : new Path[]{Path.of("/Applications"), home == null ? null : Path.of(home, "Applications")}) {
                if (base == null) continue;
                if (isDir.test(base.resolve(app + ".app"))) {
                    out.add(new Candidate(app, null, app));
                    break;
                }
            }
        }
        return out;
    }

    static List<Candidate> linux(String pathEnv, Predicate<Path> isExecutable) {
        List<Candidate> out = new ArrayList<>();
        LinkedHashSet<Path> seen = new LinkedHashSet<>();
        if (pathEnv != null) {
            for (String bin : LINUX_BINARIES) {
                for (String dir : pathEnv.split(File.pathSeparator)) {
                    if (dir.isBlank()) continue;
                    Path p = Path.of(dir, bin);
                    if (isExecutable.test(p) && seen.add(p)) { out.add(new Candidate(bin, p, null)); break; }
                }
            }
        }
        for (String fixed : LINUX_FIXED) {
            Path p = Path.of(fixed);
            if (isExecutable.test(p) && seen.add(p)) out.add(new Candidate(p.getFileName().toString(), p, null));
        }
        return out;
    }

    /** Candidates for this machine, best first. */
    static List<Candidate> detect() {
        String os = System.getProperty("os.name", "").toLowerCase(Locale.ROOT);
        if (os.contains("win")) return windows(System.getenv(), Files::isRegularFile, BrowserFinder::registryAppPath);
        if (os.contains("mac")) return mac(System.getProperty("user.home"), Files::isDirectory);
        return linux(System.getenv("PATH"), p -> Files.isRegularFile(p) && Files.isExecutable(p));
    }

    /** Reads HKCU then HKLM "App Paths\<exe>" default value with reg.exe (no user input). */
    static String registryAppPath(String exe) {
        if (!exe.matches("[a-z]+\\.exe")) return null;
        for (String hive : new String[]{"HKCU", "HKLM"}) {
            try {
                Process p = new ProcessBuilder("reg", "query",
                        hive + "\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\" + exe, "/ve")
                        .redirectErrorStream(true).start();
                String text;
                try (var in = p.getInputStream()) { text = new String(in.readAllBytes(), StandardCharsets.UTF_8); }
                if (!p.waitFor(3, TimeUnit.SECONDS)) { p.destroyForcibly(); continue; }
                String found = parseRegDefault(text);
                if (found != null) return found;
            } catch (Exception ignored) {
                // reg.exe unavailable; directory checks above still apply.
            }
        }
        return null;
    }

    /** Parses {@code (Default)    REG_SZ    C:\...\msedge.exe} from reg query output. */
    static String parseRegDefault(String output) {
        if (output == null) return null;
        for (String line : output.split("\\R")) {
            int i = line.indexOf("REG_SZ");
            if (i < 0) i = line.indexOf("REG_EXPAND_SZ");
            if (i < 0) continue;
            String rest = line.substring(line.indexOf("_SZ", i) + 3).trim();
            if (!rest.isEmpty()) return rest.replace("\"", "");
        }
        return null;
    }

    /** Plain-English help shown when no app-mode browser exists. */
    static String noBrowserMessage(String os, String url) {
        String low = os == null ? "" : os.toLowerCase(Locale.ROOT);
        String fix = low.contains("win")
                ? "Install or repair Microsoft Edge (it ships with Windows 10 and 11), or install Google Chrome."
                : low.contains("mac")
                ? "Install Google Chrome, Microsoft Edge, Chromium or Brave into Applications. Safari can't open app windows."
                : "Install Chromium, Google Chrome, Microsoft Edge or Brave (Firefox can't open app windows), for example: sudo apt install chromium.";
        return "Lark couldn't find a browser that can open it as its own app window.\n\n" + fix
                + "\n\nYou can still use Lark in a normal browser tab at:\n" + url;
    }
}
