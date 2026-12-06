package lark;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

/**
 * End-to-end Java regression suite & benchmark runner for Lark SmartBuild.
 */
public final class SmartBuildCheck {
    private static int passed = 0;

    private static void check(boolean cond, String msg) {
        if (!cond) throw new AssertionError("SmartBuildCheck FAILED: " + msg);
        passed++;
    }

    public static void main(String[] args) throws Exception {
        Path tmp = Files.createTempDirectory("lark-smartbuild-check");
        try {
            testFilenameMismatchAndStandardMode(tmp);
            testMultiPublicClassOverlayRunnerAndDebuggerMapping(tmp);
            testVerifyAndExportStandardProject(tmp);
            testLastGoodManualOnlyAndCorruptJar(tmp);
            runBenchmarks(tmp);
            System.out.println("SMARTBUILD_CHECK passed=" + passed + " failed=0");
        } finally {
            Projects.deleteTree(tmp);
        }
    }

    private static void testFilenameMismatchAndStandardMode(Path root) throws Exception {
        Path proj = root.resolve("mismatch");
        Files.createDirectories(proj);
        String code = "package demo;\npublic class Player {\n  public static void main(String[] args) {\n    System.out.println(\"MISMATCH_OK\");\n  }\n}\n";
        Files.writeString(proj.resolve("RandomName.java"), code, StandardCharsets.UTF_8);

        // SmartBuild compiles without touching disk file!
        SmartBuild.BuildOutcome sb = SmartBuild.build(
                proj, Map.of(), "smartbuild", "compile", "", null,
                false, false, false, false, 45);
        check(sb.ok, "SmartBuild must compile filename mismatch cleanly: " + sb.summary);
        check("rust-smartbuild".equals(sb.engine), "Expected rust-smartbuild engine, got " + sb.engine);
        check("demo.Player".equals(sb.selectedMain), "Selected main demo.Player, got " + sb.selectedMain);
        check(sb.notices.size() >= 1, "Expected portability notice for mismatched filename");
        check(Files.readString(proj.resolve("RandomName.java")).equals(code), "Original file must never be altered");

        // Standard Java mode rejects mismatched filename cleanly as CODE_ERROR
        SmartBuild.BuildOutcome std = SmartBuild.build(
                proj, Map.of(), "standard", "compile", "", null,
                false, false, false, false, 45);
        check(!std.ok, "Standard Java mode must fail filename mismatch");
        check("CODE_ERROR".equals(std.category), "Mismatch in standard mode should be CODE_ERROR, got " + std.category);
    }

    private static void testMultiPublicClassOverlayRunnerAndDebuggerMapping(Path root) throws Exception {
        Path proj = root.resolve("Space Project Name");
        Files.createDirectories(proj);
        Files.writeString(proj.resolve("Combined.java"),
                "package cls;\n" +
                "public class Main {\n" +
                "  public static void main(String[] args) {\n" +
                "    System.out.println(Helper.value());\n" +
                "  }\n" +
                "}\n" +
                "public class Helper {\n" +
                "  public static String value() {\n" +
                "    int x = 42;\n" +
                "    return \"DISK_\" + x;\n" +
                "  }\n" +
                "}\n",
                StandardCharsets.UTF_8);

        // Live overlay overrides disk output without mutating disk!
        Map<String, String> overlay = Map.of("Combined.java",
                "package cls;\n" +
                "public class Main {\n" +
                "  public static void main(String[] args) {\n" +
                "    System.out.println(Helper.value());\n" +
                "  }\n" +
                "}\n" +
                "public class Helper {\n" +
                "  public static String value() {\n" +
                "    int x = 99;\n" +
                "    return \"LIVE_\" + x;\n" +
                "  }\n" +
                "}\n");

        Runner runner = new Runner();
        String jobId = runner.start(proj, "", "", "", overlay, "smartbuild", false, false, false);
        Json.Obj snap = awaitRunner(runner, jobId);
        check(snap.bool("done") && snap.longVal("exit") == 0, "Runner failed: " + snap.str("output"));
        check(snap.str("output").contains("LIVE_99"), "Overlay run output missing LIVE_99");
        check(Files.readString(proj.resolve("Combined.java")).contains("DISK_"), "Disk must remain untouched after overlay run");

        // Breakpoint in split second public class resolves accurately via SourceMap
        SmartBuild.BuildOutcome dbgBuild = SmartBuild.build(
                proj, Map.of(), "smartbuild", "debug", "cls.Main", null,
                false, true, false, false, 45);
        check(dbgBuild.ok, "Debug build failed: " + dbgBuild.summary);
        SmartBuild.MappedBreakpoint bp = SmartBuild.mapBreakpoint(dbgBuild.sourceMap, "Combined.java:9");
        check(bp != null && "cls.Helper".equals(bp.className()), "Breakpoint mapped to cls.Helper: " + bp);
        SmartBuild.MappedFrame frame = SmartBuild.mapClassLine(dbgBuild.sourceMap, "cls.Helper", bp.line());
        check("Combined.java".equals(frame.originalFile()) && frame.originalLine() == 9,
                "Reverse SourceMap mapped back to Combined.java:9, got " + frame);
    }

    private static void testVerifyAndExportStandardProject(Path root) throws Exception {
        Path proj = root.resolve("verify-export");
        Files.createDirectories(proj);
        Files.writeString(proj.resolve("Notes.txt"), "hello resource", StandardCharsets.UTF_8);
        Files.writeString(proj.resolve("AnyName.java"),
                "package lab;\npublic class Start {\n  public static void main(String[] args) { System.out.println(\"EXP_OK\"); HelperB.hi(); }\n}\npublic class HelperB { static void hi() {} }\n",
                StandardCharsets.UTF_8);

        Json.Obj verifyWrap = SmartBuild.verify(proj, Map.of(), "smartbuild", "", "");
        Json.Obj rep = verifyWrap.obj("report");
        check(rep != null && rep.bool("overallOk"), "10-stage Verify must pass: " + verifyWrap.write());
        check(rep.arr("stages").size() == 10, "Verify must report 10 stages, got " + rep.arr("stages").size());

        Path exported = root.resolve("exported-std");
        Json.Obj exp = SmartBuild.exportStandard(proj, exported.toString(), Map.of(), true, false);
        check(exp.bool("cleanJavacVerified"), "Exported standard Java project must verify cleanly with javac: " + exp.write());
        check(Files.isRegularFile(exported.resolve("src/lab/Start.java")), "Exported Start.java missing");
        check(Files.isRegularFile(exported.resolve("src/lab/HelperB.java")), "Exported HelperB.java missing");
        check(Files.isRegularFile(exported.resolve("Notes.txt")), "Non-Java asset Notes.txt must be preserved");
    }

    private static void testLastGoodManualOnlyAndCorruptJar(Path root) throws Exception {
        Path proj = root.resolve("lastgood-dep");
        Files.createDirectories(proj);
        Files.writeString(proj.resolve("App.java"),
                "public class App { public static void main(String[] a) { System.out.println(\"GOOD_SNAPSHOT\"); } }\n",
                StandardCharsets.UTF_8);

        Runner runner = new Runner();
        Json.Obj okRun = awaitRunner(runner, runner.start(proj, "", "", "", Map.of(), "smartbuild", false, false, false));
        check(okRun.str("output").contains("GOOD_SNAPSHOT"), "Initial run should print GOOD_SNAPSHOT");

        // Break code cleanly -> Runner MUST fail and NEVER silently run old GOOD_SNAPSHOT
        Files.writeString(proj.resolve("App.java"),
                "public class App { public static void main(String[] a) { missingSym(); } }\n",
                StandardCharsets.UTF_8);
        Json.Obj failRun = awaitRunner(runner, runner.start(proj, "", "", "", Map.of(), "smartbuild", false, false, false));
        check(failRun.longVal("exit") != 0, "Broken build must fail");
        check(!failRun.str("output").contains("GOOD_SNAPSHOT"), "Must never automatically run stale bytecode");
        check(failRun.obj("lastGood") != null && failRun.obj("lastGood").bool("available"), "lastGood snapshot should be available for explicit run");

        // Manual explicit last-good run works cleanly
        Json.Obj manual = awaitRunner(runner, runner.start(proj, "", "", "", Map.of(), "smartbuild", false, false, true));
        check(manual.longVal("exit") == 0 && manual.str("output").contains("GOOD_SNAPSHOT"), "Manual last-good run must execute snapshot");

        // Corrupt JAR reports DEPENDENCY_ERROR
        Files.createDirectories(proj.resolve("lib"));
        Files.write(proj.resolve("lib/corrupt.jar"), "corrupt-data".getBytes(StandardCharsets.UTF_8));
        SmartBuild.BuildOutcome depErr = SmartBuild.build(proj, Map.of(), "smartbuild", "compile", "", null, false, false, false, false, 45);
        check(!depErr.ok && "DEPENDENCY_ERROR".equals(depErr.category), "Corrupt jar must report DEPENDENCY_ERROR, got " + depErr.category);
    }

    private static void runBenchmarks(Path root) throws Exception {
        Path proj = root.resolve("bench");
        Files.createDirectories(proj.resolve("src/pkg"));
        StringBuilder helperCalls = new StringBuilder();
        for (int i = 0; i < 12; i++) {
            Files.writeString(proj.resolve("src/pkg/Util" + i + ".java"),
                    "package pkg; public class Util" + i + " { public static int v() { return " + i + "; } }\n",
                    StandardCharsets.UTF_8);
            helperCalls.append("sum += Util").append(i).append(".v(); ");
        }
        Files.writeString(proj.resolve("src/pkg/Main.java"),
                "package pkg; public class Main { public static void main(String[] a) { int sum = 0; " + helperCalls + "System.out.println(sum); } }\n",
                StandardCharsets.UTF_8);

        long t0 = System.nanoTime();
        SmartBuild.BuildOutcome cold = SmartBuild.build(proj, Map.of(), "smartbuild", "compile", "", null, true, false, false, false, 45);
        double coldMs = (System.nanoTime() - t0) / 1_000_000.0;
        check(cold.ok && !cold.cacheHit, "Cold benchmark build must compile cleanly");

        long t1 = System.nanoTime();
        SmartBuild.BuildOutcome warm = SmartBuild.build(proj, Map.of(), "smartbuild", "compile", "", null, false, false, false, false, 45);
        double warmMs = (System.nanoTime() - t1) / 1_000_000.0;
        check(warm.ok && warm.cacheHit, "Warm benchmark build must hit cache cleanly");

        long t2 = System.nanoTime();
        Json.Obj plan = SmartBuild.plan(proj, Map.of());
        double planMs = (System.nanoTime() - t2) / 1_000_000.0;
        check(plan.bool("ok"), "Plan benchmark should succeed");

        System.out.printf("SMARTBUILD_BENCHMARKS coldBuildMs=%.1f warmCacheMs=%.1f planIndexMs=%.1f%n",
                coldMs, warmMs, planMs);
    }

    private static Json.Obj awaitRunner(Runner runner, String id) throws Exception {
        for (int i = 0; i < 120; i++) {
            Json.Obj s = runner.snapshot(id);
            if (s.bool("done")) return s;
            Thread.sleep(100);
        }
        throw new AssertionError("Timed out waiting for Runner job " + id);
    }
}
