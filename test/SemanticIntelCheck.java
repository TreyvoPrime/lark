package lark;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import lark.intel.JavaEngine;
import lark.intel.SemanticTokenProvider;

/** Verifies Chromatic semantic token resolution, Settings migration, and RustBridge theme/syntax RPCs. */
public final class SemanticIntelCheck {
    private static int passed = 0;
    private static int failed = 0;

    private static void check(boolean cond, String msg) {
        if (cond) passed++;
        else {
            failed++;
            System.err.println("FAIL: " + msg);
        }
    }

    public static void main(String[] args) throws Exception {
        // 1. Settings theme migration & custom payload guard
        check("lark-dark".equals(Settings.migrateThemeId("slate")), "slate migrates to lark-dark");
        check("lark-light".equals(Settings.migrateThemeId("daylight")), "daylight migrates to lark-light");
        check("arctic".equals(Settings.migrateThemeId("arctic-white")), "arctic-white migrates to arctic");
        check("ember".equals(Settings.migrateThemeId("espresso")), "espresso migrates to ember");
        check("custom".equals(Settings.migrateThemeId("custom")), "custom preserves custom id");
        check(!Settings.isSafeCustomThemePayload("{\"name\":\"x\" onclick=1>}"), "unsafe payload rejected");

        // 2. SemanticTokenProvider end-to-end resolution on modern Java constructs + incomplete file
        Path dir = Files.createTempDirectory("lark-semantic-test");
        try {
            String mainSrc = """
                    public class SemanticDemo {
                        public static final int LIMIT = 42;
                        private int counter = 0;
                        interface Greeter { void hi(String target); }
                        record Pair(int first, int second) {}
                        enum State { READY, DONE }

                        @Deprecated
                        public static void helper(String label) {
                            Pair p = new Pair(1, 2);
                            State st = State.READY;
                            int local = LIMIT + p.first();
                        }

                        public void inc(int step) {
                            this.counter += step;
                            helper("ok 😀");
                        }
                    }
                    """;
            Files.createDirectories(dir.resolve("src"));
            Files.writeString(dir.resolve("src/SemanticDemo.java"), mainSrc);

            JavaEngine engine = JavaEngine.get();
            JavaEngine.AnalysisSnapshot snap = engine.analyze(
                    dir,
                    Map.of("src/SemanticDemo.java", mainSrc),
                    1L,
                    JavaEngine.AnalysisOptions.DEFAULT
            );
            List<int[]> toks = snap.semanticTokens.get("src/SemanticDemo.java");
            check(toks != null && toks.size() >= 15, "SemanticTokenProvider produced resolved tokens (" + (toks == null ? 0 : toks.size()) + ")");

            String[] lines = mainSrc.split("\n", -1);
            boolean sawConst = false, sawField = false, sawParam = false, sawLocal = false,
                    sawStaticMethod = false, sawDeprecated = false, sawInterface = false, sawRecord = false, sawEnum = false;
            if (toks != null) {
                for (int[] t : toks) {
                    String word = lines[t[0]].substring(t[1], t[1] + t[2]);
                    String kind = SemanticTokenProvider.TOKEN_TYPES[t[3]];
                    int mods = t[4];
                    if ("LIMIT".equals(word) && "constant".equals(kind)) sawConst = true;
                    if ("counter".equals(word) && "field".equals(kind)) sawField = true;
                    if ("step".equals(word) && "parameter".equals(kind)) sawParam = true;
                    if ("local".equals(word) && "local-var".equals(kind)) sawLocal = true;
                    if ("helper".equals(word) && "static-method".equals(kind)) {
                        sawStaticMethod = true;
                        if ((mods & SemanticTokenProvider.MOD_DEPRECATED) != 0) sawDeprecated = true;
                    }
                    if ("Greeter".equals(word) && "interface-type".equals(kind)) sawInterface = true;
                    if ("Pair".equals(word) && "record-type".equals(kind)) sawRecord = true;
                    if ("State".equals(word) && "enum-type".equals(kind)) sawEnum = true;
                }
            }
            check(sawConst, "resolved static final constant");
            check(sawField, "resolved instance field");
            check(sawParam, "resolved parameter");
            check(sawLocal, "resolved local variable");
            check(sawStaticMethod, "resolved static method");
            check(sawDeprecated, "resolved @Deprecated modifier");
            check(sawInterface, "resolved interface type");
            check(sawRecord, "resolved record type");
            check(sawEnum, "resolved enum type");

            // 3. RustBridge Chromatic ops check
            Json.Obj syn = RustBridge.get().chromaticSyntaxUpdate("SemanticDemo.java", 1, mainSrc, 0);
            check("rust".equals(syn.str("engine", "")), "RustBridge Chromatic syntaxUpdate used Rust engine");
            check(syn.bool("ok"), "RustBridge Chromatic syntaxUpdate returned ok=true");

            Json.Obj valBad = RustBridge.get().chromaticValidateTheme("{\"name\":\"bad\",\"mode\":\"dark\",\"tokens\":{\"editor\":{\"editorBg\":\"javascript:1\"}}}");
            check(!valBad.bool("ok"), "RustBridge Chromatic theme validation rejected XSS");

            RustBridge.get().chromaticSyntaxClose("SemanticDemo.java");
        } finally {
            Projects.deleteTree(dir);
        }

        System.out.println("SemanticIntelCheck: passed=" + passed + ", failed=" + failed);
        if (failed > 0) System.exit(1);
    }
}
