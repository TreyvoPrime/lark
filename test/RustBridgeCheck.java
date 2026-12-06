package lark;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

public final class RustBridgeCheck {
    private static int passed = 0;

    private static void check(boolean cond, String msg) {
        if (!cond) throw new AssertionError("FAILED: " + msg);
        passed++;
    }

    public static void main(String[] args) throws Exception {
        Path tmp = Files.createTempDirectory("lark-rust-bridge-check");
        try {
            Path wsFile = tmp.resolve("workspace.json");
            Path projDir = tmp.resolve("sample-proj");
            Files.createDirectories(projDir.resolve("src"));
            Files.writeString(projDir.resolve("src/Main.java"),
                    "public class Main {\n  public static void main(String[] args) {\n    System.out.println(\"RustBridgeReady\");\n  }\n}\n",
                    StandardCharsets.UTF_8);

            RustBridge bridge = RustBridge.get();
            Json.Obj status = bridge.statusJson();
            check(status.bool("available"), "Native lark-native helper must be available");
            check(status.bool("alive"), "Persistent Rust serve daemon must respond alive");

            // 1. Atomic workspace save & two-key filtering in Rust
            Json.Obj incoming = new Json.Obj()
                    .put("workspaceMode", "focus")
                    .put("sidebarWidth", 320)
                    .put("bottomOpen", true)
                    .put("bottomTab", "problems")
                    .put("keybindings", new Json.Obj()
                            .put("file.save", "ctrl + s")
                            .put("bad.shortcut", "Ctrl+Shift+P"));
            Json.Obj saved = bridge.workspaceSet(wsFile, incoming);
            check("rust".equals(saved.str("engine", "")), "workspace.set should run on Rust daemon");
            Json.Obj state = saved.obj("state");
            check("focus".equals(state.str("workspaceMode", "")), "Mode persisted");
            check(state.obj("keybindings").str("file.save", "").equals("Ctrl+S"), "Normalized 2-key binding persisted");
            check(!state.obj("keybindings").has("bad.shortcut"), "3-key binding rejected by Rust validator");

            // 2. Corrupt file recovery in Rust
            Files.writeString(wsFile, "{broken json!!!", StandardCharsets.UTF_8);
            Json.Obj recovered = bridge.workspaceGet(wsFile);
            check(recovered.bool("recoveredCorrupt"), "Corrupt workspace.json should recover cleanly");
            check("developer".equals(recovered.obj("state").str("workspaceMode", "")), "Default mode restored after corrupt JSON");

            // 3. Keybinding table validation in Rust
            Json.Arr entries = new Json.Arr()
                    .add(new Json.Obj().put("id", "code.renameSymbol").put("context", "editor").put("shortcut", "F2"))
                    .add(new Json.Obj().put("id", "file.rename").put("context", "explorer").put("shortcut", "F2"))
                    .add(new Json.Obj().put("id", "bad").put("context", "global").put("shortcut", "Ctrl+Shift+K"));
            Json.Obj valRes = bridge.validateKeybindings(entries);
            check("rust".equals(valRes.str("engine", "")), "Validation executed in Rust");
            Json.Obj vr = valRes.obj("result");
            check(!vr.bool("ok"), "3-key entry must cause validation failure");
            check(vr.arr("errors").size() == 1, "Expected 1 policy error");
            check(vr.arr("conflicts").size() == 0, "Non-overlapping F2 scopes must produce zero conflicts");

            // 4. Rust project search + warm latency check
            Json.Obj searchRes = bridge.searchProject(projDir, "RustBridgeReady", true);
            check("rust".equals(searchRes.str("engine", "")), "Search executed in Rust");
            check(searchRes.obj("result").arr("matches").size() == 1, "Search found expected line match");

            // 4b. Rust Settings Registry, partial recovery, category/single reset & auth preservation
            Path settingsFile = tmp.resolve("settings.json");
            Json.Obj loadedNew = bridge.settingsLoad(settingsFile);
            check("rust".equals(loadedNew.str("engine", "")), "settings.load should run on Rust daemon");
            check(loadedNew.obj("registry") != null && loadedNew.obj("registry").arr("categories").size() == 10,
                    "Settings registry must return 10 categories");
            Json.Arr cats = loadedNew.obj("registry").arr("categories");
            boolean advOk = false;
            for (int i = 0; i < cats.size(); i++) {
                Json.Obj c = (Json.Obj) cats.get(i);
                if ("advanced".equals(c.str("id", ""))) {
                    check("Advanced".equals(c.str("label", "")), "Advanced category must not say '& Rust'");
                    advOk = true;
                }
            }
            check(advOk, "Advanced category missing");

            Json.Obj patchRes = bridge.settingsUpdate(settingsFile, new Json.Obj()
                    .put("theme", "ember")
                    .put("fontSize", 18)
                    .put("terminalFontSize", 16)
                    .put("githubToken", "ghp_preserve")
                    .put("githubLogin", "student-user"));
            check("rust".equals(patchRes.str("engine", "")), "settings.update should run on Rust daemon");
            check("ember".equals(patchRes.obj("values").str("theme", "")), "Updated theme persisted");
            check(patchRes.obj("values").longVal("fontSize") == 18, "Updated fontSize persisted");
            check(patchRes.arr("modifiedKeys").size() >= 3, "Modified keys tracked cleanly");

            // Corrupt individual fields in settings.json without wiping valid settings
            Files.writeString(settingsFile, "{\"theme\":\"obsidian\",\"fontSize\":999,\"indentSize\":5,\"terminalShell\":\"bogus\",\"githubToken\":\"ghp_keep\"}", StandardCharsets.UTF_8);
            Json.Obj partialRec = bridge.settingsLoad(settingsFile);
            check("obsidian".equals(partialRec.obj("values").str("theme", "")), "Valid theme preserved during field recovery");
            check(partialRec.obj("values").longVal("fontSize") == 40, "Out-of-range fontSize clamped cleanly");
            check(partialRec.obj("values").longVal("indentSize") == 4, "Invalid indentSize recovered default");
            check("auto".equals(partialRec.obj("values").str("terminalShell", "")), "Invalid shell recovered default");
            check("ghp_keep".equals(partialRec.obj("disk").str("githubToken", "")), "Credentials preserved during recovery");
            check(partialRec.arr("warnings").size() >= 3, "Structured recovery warnings emitted");

            Json.Obj resetCat = bridge.settingsReset(settingsFile, "category", "appearance");
            check("lark-dark".equals(resetCat.obj("values").str("theme", "")), "Category reset restored theme default");
            check(resetCat.obj("values").longVal("fontSize") == 40, "Category reset left editor fontSize intact");
            check("ghp_keep".equals(resetCat.obj("disk").str("githubToken", "")), "Category reset preserved GitHub token");

            Json.Obj resetAll = bridge.settingsReset(settingsFile, "all", "");
            check(resetAll.obj("values").longVal("fontSize") == 14, "Reset all restored editor fontSize default");
            check("ghp_keep".equals(resetAll.obj("disk").str("githubToken", "")), "Reset all preserved GitHub token");

            // 5. Java fallback verification when helper binary path is overridden to non-existent
            System.setProperty("lark.native.helper", tmp.resolve("does-not-exist.exe").toString());
            try {
                Json.Obj fbSearch = bridge.searchProject(projDir, "RustBridgeReady", true);
                check("java-fallback".equals(fbSearch.str("engine", "")), "Fallback search activates cleanly");
                check(fbSearch.obj("result").arr("matches").size() == 1, "Fallback search finds exact match");
            } finally {
                System.clearProperty("lark.native.helper");
                bridge.close();
            }

            System.out.println("RUST_BRIDGE_CHECK passed=" + passed + " failed=0");
        } finally {
            try (var s = Files.walk(tmp)) {
                s.sorted(java.util.Comparator.reverseOrder()).forEach(p -> {
                    try { Files.deleteIfExists(p); } catch (Exception ignored) {}
                });
            }
        }
    }
}
