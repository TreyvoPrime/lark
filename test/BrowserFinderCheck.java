package lark;

import java.nio.file.Path;
import java.util.List;
import java.util.Map;

/** 5.0.1: Lark must find an app-mode browser wherever Windows, macOS or Linux usually installs one. */
public final class BrowserFinderCheck {
    public static void main(String[] args) {
        Map<String, String> env = Map.of(
                "ProgramFiles", "C:\\Program Files",
                "ProgramFiles(x86)", "C:\\Program Files (x86)",
                "LOCALAPPDATA", "C:\\Users\\ada\\AppData\\Local",
                "SystemDrive", "C:");

        // Edge in Program Files (x86) — the default on Windows 10/11 and the 5.0.0 miss.
        List<BrowserFinder.Candidate> x86 = BrowserFinder.windows(env,
                p -> norm(p).equals("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"), exe -> null);
        check(x86.size() == 1 && x86.get(0).label().equals("Microsoft Edge"), "Edge in Program Files (x86)");

        // Edge in Program Files (64-bit installs).
        check(BrowserFinder.windows(env, p -> norm(p).equals("C:/Program Files/Microsoft/Edge/Application/msedge.exe"), e -> null).size() == 1,
                "Edge in Program Files");

        // Per-user Chrome / Brave in LocalAppData.
        List<BrowserFinder.Candidate> user = BrowserFinder.windows(env, p -> norm(p).startsWith("C:/Users/ada/AppData/Local/")
                && (norm(p).endsWith("Google/Chrome/Application/chrome.exe") || norm(p).endsWith("BraveSoftware/Brave-Browser/Application/brave.exe")), e -> null);
        check(user.size() == 2, "per-user Chrome and Brave in LocalAppData");
        check(user.get(0).label().equals("Google Chrome") && user.get(1).label().equals("Brave"), "Chrome preferred over Brave");

        // ProgramFiles env missing: still checks the SystemDrive defaults.
        check(BrowserFinder.windows(Map.of(), p -> norm(p).equals("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"), e -> null).size() == 1,
                "falls back to C:\\Program Files (x86)");

        // Registry App Paths for unusual install folders.
        List<BrowserFinder.Candidate> reg = BrowserFinder.windows(env, p -> norm(p).equals("D:/Apps/Vivaldi/vivaldi.exe"),
                exe -> exe.equals("vivaldi.exe") ? "\"D:\\Apps\\Vivaldi\\vivaldi.exe\"" : null);
        check(reg.size() == 1, "registry App Paths");
        check("C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe".equals(BrowserFinder.parseRegDefault(
                "\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\...\\msedge.exe\r\n    (Default)    REG_SZ    C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe\r\n")),
                "parse reg query output");
        check(BrowserFinder.parseRegDefault("ERROR: The system was unable to find the specified registry key or value.") == null, "missing key");

        // Nothing installed → empty (the caller explains instead of silently opening a tab).
        check(BrowserFinder.windows(env, p -> false, e -> null).isEmpty(), "nothing installed");

        // macOS: /Applications and ~/Applications.
        List<BrowserFinder.Candidate> mac = BrowserFinder.mac("/Users/ada", p -> p.equals(Path.of("/Users/ada/Applications/Microsoft Edge.app"))
                || p.equals(Path.of("/Applications/Brave Browser.app")));
        check(mac.size() == 2 && mac.get(0).macApp().equals("Microsoft Edge") && mac.get(1).macApp().equals("Brave Browser"), "mac bundles");

        // Linux: PATH names and fixed locations (snap Chromium, /opt Edge).
        List<BrowserFinder.Candidate> lin = BrowserFinder.linux("/usr/local/bin:/usr/bin",
                p -> p.equals(Path.of("/usr/bin/chromium")) || p.equals(Path.of("/opt/microsoft/msedge/msedge")));
        check(lin.size() == 2, "linux PATH + fixed");
        check(BrowserFinder.linux("", p -> p.equals(Path.of("/snap/bin/chromium"))).size() == 1, "snap chromium");

        // Clear message instead of a silent tab, with the URL and a per-OS fix.
        String msg = BrowserFinder.noBrowserMessage("Windows 11", "http://127.0.0.1:8767/");
        check(msg.contains("own app window") && msg.contains("Microsoft Edge") && msg.contains("http://127.0.0.1:8767/"), "windows message");
        check(BrowserFinder.noBrowserMessage("Mac OS X", "u").contains("Safari can't"), "mac message");
        check(BrowserFinder.noBrowserMessage("Linux", "u").contains("Firefox can't"), "linux message");
        System.out.println("BrowserFinder checks passed");
    }

    private static String norm(Path p) {
        return p.toString().replace('\\', '/');
    }

    private static void check(boolean ok, String what) {
        if (!ok) throw new AssertionError("BrowserFinderCheck failed: " + what);
    }
}
