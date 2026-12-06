import lark.Json;
import lark.intel.CodeActionEngine;
import lark.intel.DiagnosticModel;
import lark.intel.ImportFixProvider;
import lark.intel.JavaEngine;
import lark.intel.SmartExplain;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

/**
 * Comprehensive regression test & benchmark suite for Lark's Java Code Intelligence Engine.
 * Run with: javac --release 17 -cp dist/lark.jar test/JavaIntelCheck.java && java -cp "test;dist/lark.jar" JavaIntelCheck
 */
public final class JavaIntelCheck {
    private static int passed = 0;
    private static int failed = 0;

    private static void check(String name, boolean cond, String detail) {
        if (cond) {
            passed++;
        } else {
            failed++;
            System.err.println("FAIL [" + name + "]: " + detail);
        }
    }

    private static DiagnosticModel.DiagnosticItem findDiag(
            JavaEngine.AnalysisSnapshot snap, String file, String codeSubstr) {
        for (DiagnosticModel.DiagnosticItem d : snap.diagnostics) {
            if ((file == null || file.equals(d.file()))
                    && (d.code().contains(codeSubstr) || d.message().toLowerCase().contains(codeSubstr.toLowerCase()))) {
                return d;
            }
        }
        return null;
    }

    private static DiagnosticModel.CodeAction findAction(
            List<DiagnosticModel.CodeAction> actions, String idPrefix) {
        for (DiagnosticModel.CodeAction a : actions) {
            if (a.id().startsWith(idPrefix)) return a;
        }
        return null;
    }

    public static void main(String[] args) throws Exception {
        Path tmp = Files.createTempDirectory("lark-intel-test-");
        JavaEngine engine = JavaEngine.get();

        // Warm-up + Cold Start Benchmark
        long t0 = System.nanoTime();
        JavaEngine.AnalysisSnapshot warm = engine.analyze(tmp, Map.of("Warm.java", "public class Warm {}"), 1, JavaEngine.AnalysisOptions.DEFAULT);
        long coldMs = (System.nanoTime() - t0) / 1_000_000L;
        check("warm-clean", warm.diagnostics.isEmpty(), "Expected 0 diagnostics");

        // 1. Multi-line semicolon + comment safety
        String semiSrc = """
                public class SemiTest {
                    public static void main(String[] args) {
                        // comment without semicolon
                        System.out.println(
                            "Hello world"
                        )
                        int x = 5;
                    }
                }
                """;
        long tInc0 = System.nanoTime();
        var sSemi = engine.analyze(tmp, Map.of("SemiTest.java", semiSrc), 2, JavaEngine.AnalysisOptions.DEFAULT);
        long incMs = (System.nanoTime() - tInc0) / 1_000_000L;
        var dSemi = findDiag(sSemi, "SemiTest.java", "expected");
        check("semi-diag", dSemi != null, "Missing semicolon not detected");
        long tVal0 = System.nanoTime();
        var aSemi = CodeActionEngine.actionsFor(sSemi, dSemi, true);
        long valMs = (System.nanoTime() - tVal0) / 1_000_000L;
        var fixSemi = findAction(aSemi, "add-semicolon");
        check("semi-action", fixSemi != null && fixSemi.validated() && fixSemi.resolvedTarget() && fixSemi.introducedErrors() == 0,
                "Expected validated add-semicolon, got " + aSemi);
        String appliedSemi = DiagnosticModel.applyEdits(semiSrc, fixSemi.edits());
        check("semi-placement", appliedSemi.contains("        )\n        int x = 5;") == false
                && appliedSemi.contains("        );\n        int x = 5;")
                && appliedSemi.contains("// comment without semicolon\n"),
                "Misplaced semicolon:\n" + appliedSemi);

        // 2. Missing return with nested if/for blocks (must NOT insert inside inner block!)
        String retSrc = """
                public class RetTest {
                    public int compute(int n) {
                        int total = 10;
                        if (n > 0) {
                            for (int i = 0; i < n; i++) {
                                total += i;
                            }
                        }
                    }
                }
                """;
        var sRet = engine.analyze(tmp, Map.of("RetTest.java", retSrc), 3, JavaEngine.AnalysisOptions.DEFAULT);
        var dRet = findDiag(sRet, "RetTest.java", "missing.ret.stmt");
        check("ret-diag", dRet != null, "Missing return not detected");
        var aRet = CodeActionEngine.actionsFor(sRet, dRet, true);
        var varRet = findAction(aRet, "return-var");
        var phRet = findAction(aRet, "return-placeholder");
        var voidRet = findAction(aRet, "change-return-void");
        check("ret-multi", varRet != null && phRet != null && voidRet != null, "Expected 3 return alternatives");
        check("strength-conservative", CodeActionEngine.filterByStrength(aRet, "conservative").isEmpty(),
                "Conservative strength should exclude review/complex return edits");
        check("strength-balanced", CodeActionEngine.filterByStrength(aRet, "balanced").size() == aRet.size() - 1,
                "Balanced strength should include review edits and exclude complex void edit: " + aRet.size());
        check("strength-aggressive", CodeActionEngine.filterByStrength(aRet, "aggressive").size() == aRet.size(),
                "Aggressive strength should include all return edits: " + aRet.size());
        String appliedRet = DiagnosticModel.applyEdits(retSrc, varRet.edits());
        check("ret-placement", appliedRet.contains("        }\n        return total;\n    }\n}"),
                "Inserted return in wrong block:\n" + appliedRet);
        check("ret-safety", !"safe".equals(varRet.safety()), "Semantic return change must not be marked safe");

        // 3. Unhandled checked exception with multi-line method signature
        String exSrc = """
                import java.io.FileReader;
                public class ExTest {
                    public void readData(
                            String path,
                            boolean strict
                    ) {
                        FileReader r = new FileReader(path);
                    }
                }
                """;
        var sEx = engine.analyze(tmp, Map.of("ExTest.java", exSrc), 4, JavaEngine.AnalysisOptions.DEFAULT);
        var dEx = findDiag(sEx, "ExTest.java", "unreported.exception");
        check("ex-diag", dEx != null, "Unreported exception not detected");
        var aEx = CodeActionEngine.actionsFor(sEx, dEx, true);
        var tryCatch = findAction(aEx, "surround-try-catch");
        var addThrows = findAction(aEx, "add-throws");
        check("ex-both", tryCatch != null && addThrows != null, "Expected both try/catch and throws");
        check("ex-throws-valid", addThrows.validated() && addThrows.resolvedTarget(), "add-throws should validate");
        String appliedThrows = DiagnosticModel.applyEdits(exSrc, addThrows.edits());
        check("ex-multiline", appliedThrows.contains(") throws FileNotFoundException {"), "Throws misplaced:\n" + appliedThrows);

        // 4. Static context with shadowing local/parameter name
        String statSrc = """
                public class StaticTest {
                    private int count = 0;
                    public static void main(String[] args) {
                        int x = count;
                    }
                    public void other() {
                        int count = 99;
                    }
                }
                """;
        var sStat = engine.analyze(tmp, Map.of("StaticTest.java", statSrc), 5, JavaEngine.AnalysisOptions.DEFAULT);
        var dStat = findDiag(sStat, "StaticTest.java", "non-static.cant.be.ref");
        check("static-diag", dStat != null, "Non-static error not detected");
        var aStat = CodeActionEngine.actionsFor(sStat, dStat, true);
        var makeStat = findAction(aStat, "make-static");
        var instStat = findAction(aStat, "access-via-instance");
        check("static-both", makeStat != null && instStat != null, "Expected make-static and instance alternative");
        String appliedStat = DiagnosticModel.applyEdits(statSrc, makeStat.edits());
        check("static-decl-only", appliedStat.contains("private static int count = 0;")
                && appliedStat.contains("int count = 99;"), "Modified wrong declaration:\n" + appliedStat);

        // 5. Incompatible types: precedence-safe cast + multiple alternatives
        String typeSrc = """
                public class TypeTest {
                    public static void main(String[] args) {
                        int a = 2, b = 3;
                        int result = (a + b) * 1.5;
                    }
                }
                """;
        var sType = engine.analyze(tmp, Map.of("TypeTest.java", typeSrc), 6, JavaEngine.AnalysisOptions.DEFAULT);
        var dType = findDiag(sType, "TypeTest.java", "loss");
        check("type-diag", dType != null, "Lossy conversion not detected");
        var aType = CodeActionEngine.actionsFor(sType, dType, true);
        var chgType = findAction(aType, "change-var-type");
        var castType = findAction(aType, "add-cast");
        var rndType = findAction(aType, "math-round");
        check("type-3-options", chgType != null && castType != null && rndType != null, "Expected 3 type alternatives");
        String appliedCast = DiagnosticModel.applyEdits(typeSrc, castType.edits());
        check("type-precedence", appliedCast.contains("int result = (int) ((a + b) * 1.5);") && castType.validated() && castType.resolvedTarget(),
                "Precedence broken:\n" + appliedCast);

        // 6. String equality: variables, method calls, null checks ignored
        String strSrc = """
                public class StrTest {
                    static String getName() { return "Ada"; }
                    public static void main(String[] args) {
                        String a = "hi";
                        String b = "hi";
                        if (a == b) {}
                        if (getName() != "Ada") {}
                        if (a == null) {}
                    }
                }
                """;
        var sStr = engine.analyze(tmp, Map.of("StrTest.java", strSrc), 7, JavaEngine.AnalysisOptions.DEFAULT);
        long strDiags = sStr.diagnostics.stream().filter(d -> "lark.string.eq".equals(d.code())).count();
        check("str-eq-count", strDiags == 2, "Expected 2 string.eq diagnostics (excluding null check), got " + strDiags);
        var dStr = findDiag(sStr, "StrTest.java", "lark.string.eq");
        var aStr = CodeActionEngine.actionsFor(sStr, dStr, true);
        var objEq = findAction(aStr, "string-objects-equals");
        check("str-objects-eq", objEq != null && objEq.validated() && objEq.resolvedTarget(), "Objects.equals should validate");
        String appliedStr = DiagnosticModel.applyEdits(strSrc, objEq.edits());
        check("str-applied", appliedStr.contains("import java.util.Objects;") && appliedStr.contains("Objects.equals(a, b)"),
                "String equality fix wrong:\n" + appliedStr);
        check("str-hunk-preview-compact", objEq.preview().contains("@@ Line ")
                && !objEq.preview().contains("- public class StrTest"),
                "Preview should split far-apart edits into compact hunks instead of showing whole class:\n" + objEq.preview());

        // 7. Ambiguous import + unused import + Javadoc @link preservation + organize imports
        String impSrc = """
                import java.util.List;
                import java.util.List;
                import java.util.Set;
                import java.util.Map;
                /** Uses {@link Set} in docs. */
                public class ImpTest {
                    List<String> items;
                    ArrayList<String> other;
                }
                """;
        var sImp = engine.analyze(tmp, Map.of("ImpTest.java", impSrc), 8, JavaEngine.AnalysisOptions.DEFAULT);
        var dAmb = findDiag(sImp, "ImpTest.java", "ArrayList");
        var aAmb = CodeActionEngine.actionsFor(sImp, dAmb, true);
        check("add-import", aAmb.stream().anyMatch(a -> a.title().contains("java.util.ArrayList")), "Missing ArrayList import");
        check("javadoc-link-kept", sImp.diagnostics.stream().noneMatch(d -> "lark.unused.import".equals(d.code()) && d.message().contains("Set")),
                "Javadoc @link Set should NOT be flagged as unused");
        check("unused-map-flagged", sImp.diagnostics.stream().anyMatch(d -> "lark.unused.import".equals(d.code()) && d.message().contains("Map")),
                "Unused Map import should be flagged");
        check("dup-list-flagged", sImp.diagnostics.stream().anyMatch(d -> "lark.duplicate.import".equals(d.code())),
                "Duplicate List import should be flagged");

        // Ambiguous List import check: java.awt.List introduces errors on List<String>, so 100%-certainty validation MUST reject it!
        String ambListSrc = "public class AmbList { List<String> xs; }";
        var sAmbList = engine.analyze(tmp, Map.of("AmbList.java", ambListSrc), 9, JavaEngine.AnalysisOptions.DEFAULT);
        var dAmbList = findDiag(sAmbList, "AmbList.java", "cant.resolve");
        var aAmbListUnval = CodeActionEngine.actionsFor(sAmbList, dAmbList, false);
        var aAmbListVal = CodeActionEngine.actionsFor(sAmbList, dAmbList, true);
        check("ambiguous-list-choices", aAmbListUnval.size() >= 2
                && aAmbListUnval.stream().anyMatch(a -> a.title().contains("java.util.List"))
                && aAmbListUnval.stream().anyMatch(a -> a.title().contains("java.awt.List")),
                "Expected multiple choices for unvalidated List: " + aAmbListUnval);
        check("certainty-rejects-awt-list", aAmbListVal.stream().anyMatch(a -> a.title().contains("java.util.List"))
                && aAmbListVal.stream().noneMatch(a -> a.title().contains("java.awt.List")),
                "Validated actions must exclude error-introducing java.awt.List: " + aAmbListVal);

        // String -> int parse, uninitialized var, and typo fix
        String extraSrc = """
                public class Extra {
                    public static void main(String[] args) {
                        int count = 5;
                        System.out.println(cuont);
                        int parsed = "42";
                    }
                }
                """;
        var sExtra = engine.analyze(tmp, Map.of("Extra.java", extraSrc), 91, JavaEngine.AnalysisOptions.DEFAULT);
        var dTypo = findDiag(sExtra, "Extra.java", "cuont");
        var aTypo = CodeActionEngine.actionsFor(sExtra, dTypo, true);
        check("typo-fix", aTypo.stream().anyMatch(a -> a.title().contains("count")), "Expected typo fix for cuont -> count: " + aTypo);
        var dParse = findDiag(sExtra, "Extra.java", "incompatible types");
        var aParse = CodeActionEngine.actionsFor(sExtra, dParse, true);
        check("string-parse-int", aParse.stream().anyMatch(a -> a.title().contains("Integer.parseInt")), "Expected Integer.parseInt: " + aParse);

        String uninitSrc = """
                public class ExtraInit {
                    public static void main(String[] args) {
                        int unset;
                        System.out.println(unset);
                    }
                }
                """;
        var sUninit = engine.analyze(tmp, Map.of("ExtraInit.java", uninitSrc), 92, JavaEngine.AnalysisOptions.DEFAULT);
        var dUninit = findDiag(sUninit, "ExtraInit.java", "might not have been initialized");
        check("uninit-diag", dUninit != null, "Expected uninitialized diag");
        var aUninit = CodeActionEngine.actionsFor(sUninit, dUninit, true);
        check("init-var", aUninit.stream().anyMatch(a -> a.title().contains("Initialize `unset`")), "Expected init-var: " + aUninit);

        // 8. OOP @Override + Generics + Lambdas + Records + CRLF
        String crlfSrc = "public class Child {\r\n    public String toString() { return \"c\"; }\r\n}\r\n";
        var sCrlf = engine.analyze(tmp, Map.of("Child.java", crlfSrc), 10, JavaEngine.AnalysisOptions.DEFAULT);
        var dOv = findDiag(sCrlf, "Child.java", "lark.missing.override");
        check("override-diag", dOv != null, "Missing @Override not detected");
        var aOv = CodeActionEngine.actionsFor(sCrlf, dOv, true);
        var fixOv = findAction(aOv, "missing-override");
        String appliedOv = DiagnosticModel.applyEdits(crlfSrc, fixOv.edits());
        check("crlf-preserved", appliedOv.contains("\r\n    @Override\r\n    public String toString()"),
                "CRLF or indentation lost:\n" + appliedOv);

        // 9. Smart Explain check
        Json.Obj explained = SmartExplain.explain(sStat, dStat, aStat);
        check("smart-explain", explained.str("concept", "").contains("Static")
                && explained.str("whyJava", "").contains("count"), "SmartExplain missing context: " + explained.write());

        // 10. Negative test: valid code or unclosed string should NOT fabricate semicolon edits
        String negSrc = "public class Neg {\n    String s = \"unclosed;\n}\n";
        var sNeg = engine.analyze(tmp, Map.of("Neg.java", negSrc), 11, JavaEngine.AnalysisOptions.DEFAULT);
        for (var d : sNeg.diagnostics) {
            var acts = CodeActionEngine.actionsFor(sNeg, d, true);
            check("neg-no-bad-semi", findAction(acts, "add-semicolon") == null,
                    "Should not suggest add-semicolon for unclosed string literal");
        }

        // 11. Realistic Student Project + Fix All Safe
        String studentSrc = """
                import java.util.HashMap;
                import java.util.Scanner;
                public class GuessingGame {
                    public static void main(String[] args) {
                        Scanner in = new Scanner(System.in);
                        int secret = 7
                        System.out.println("Guess: ")
                        in.close();
                    }
                }
                """;
        Json.Obj plan = CodeActionEngine.fixAllPlan(tmp, Map.of("GuessingGame.java", studentSrc), 12, "GuessingGame.java", true);
        check("fix-all-safe", plan.longVal("count") >= 2, "Expected Fix All Safe to resolve unused import + semicolons, got " + plan.write());
        String fixedStudent = plan.obj("updatedFiles").str("GuessingGame.java");
        var sAfterStudent = engine.analyze(tmp, Map.of("GuessingGame.java", fixedStudent), 13, JavaEngine.AnalysisOptions.DEFAULT);
        check("fix-all-clean", sAfterStudent.diagnostics.isEmpty(),
                "Expected 0 diagnostics after Fix All Safe, got " + sAfterStudent.diagnostics);

        // 12. Regression tests: Quick Fix validation with adjacent errors, deletions, and utility receivers
        // (a) Unused import immediately above an error (deletion line shift must NOT create false newError)
        String sealedWithUnused = """
                import java.util.List;
                public sealed class SealedUnused {
                    public static void main(String[] args) {}
                }
                """;
        var sSealed = engine.analyze(tmp, Map.of("SealedUnused.java", sealedWithUnused), 14, JavaEngine.AnalysisOptions.DEFAULT);
        var dUnusedAboveErr = findDiag(sSealed, "SealedUnused.java", "lark.unused.import");
        check("unused-above-error-diag", dUnusedAboveErr != null, "Expected lark.unused.import above sealed class error");
        if (dUnusedAboveErr != null) {
            var aUnusedAboveErr = CodeActionEngine.actionsFor(sSealed, dUnusedAboveErr, true);
            check("unused-above-error-fix", findAction(aUnusedAboveErr, "remove-import") != null,
                    "Expected remove-import Quick Fix to survive shifted error below it: " + aUnusedAboveErr);
        }

        // (b) Missing semicolon right above another pre-existing error line
        String semiAboveErr = """
                public class SemiAboveErr {
                    public static void main(String[] args) {
                        int x = 1
                        String bad = 42;
                    }
                }
                """;
        var sSemiErr = engine.analyze(tmp, Map.of("SemiAboveErr.java", semiAboveErr), 15, JavaEngine.AnalysisOptions.DEFAULT);
        var dSemiErr = findDiag(sSemiErr, "SemiAboveErr.java", "compiler.err.expected");
        check("semi-above-err-diag", dSemiErr != null, "Expected missing semicolon diag");
        if (dSemiErr != null) {
            var aSemiErr = CodeActionEngine.actionsFor(sSemiErr, dSemiErr, true);
            check("semi-above-err-fix", findAction(aSemiErr, "add-semicolon") != null,
                    "Expected add-semicolon not to be rejected by adjacent error line: " + aSemiErr);
        }

        // (c) Static utility class receiver import (javac emits `symbol: variable Arrays`)
        String arraysCall = """
                public class ArraysCall {
                    public static void main(String[] args) {
                        int[] nums = {3, 1, 2};
                        Arrays.sort(nums);
                    }
                }
                """;
        var sArrays = engine.analyze(tmp, Map.of("ArraysCall.java", arraysCall), 16, JavaEngine.AnalysisOptions.DEFAULT);
        var dArrays = findDiag(sArrays, "ArraysCall.java", "Arrays");
        check("arrays-var-diag", dArrays != null, "Expected cannot find symbol Arrays");
        if (dArrays != null) {
            var aArrays = CodeActionEngine.actionsFor(sArrays, dArrays, true);
            check("arrays-var-import-fix", aArrays.stream().anyMatch(a -> a.title().contains("java.util.Arrays")),
                    "Expected java.util.Arrays import quick fix for Arrays.sort: " + aArrays);
        }

        // (d) Adding an import that unmasks a downstream unreported checked exception should still offer the import fix
        String filesReadSrc = """
                import java.nio.file.Path;
                public class FilesReadFix {
                    public static void main(String[] args) {
                        Files.readString(Path.of("demo.txt"));
                    }
                }
                """;
        var sFilesRead = engine.analyze(tmp, Map.of("FilesReadFix.java", filesReadSrc), 17, JavaEngine.AnalysisOptions.DEFAULT);
        var dFiles = findDiag(sFilesRead, "FilesReadFix.java", "Files");
        check("files-var-diag", dFiles != null, "Expected cannot find symbol Files");
        if (dFiles != null) {
            var aFiles = CodeActionEngine.actionsFor(sFilesRead, dFiles, true);
            check("files-import-unmasked-io", aFiles.stream().anyMatch(a -> a.title().contains("java.nio.file.Files")),
                    "Expected java.nio.file.Files import fix even when IOException is unmasked: " + aFiles);
        }

        Runtime rt = Runtime.getRuntime();
        rt.gc();
        long usedMb = (rt.totalMemory() - rt.freeMemory()) / (1024 * 1024);

        System.out.println("JavaIntelCheck: passed=" + passed + ", failed=" + failed);
        System.out.println("Benchmarks: coldAnalyzeMs=" + coldMs + ", incrementalAnalyzeMs=" + incMs + ", candidateValidationMs=" + valMs + ", heapUsedMB=" + usedMb);
        if (failed > 0) System.exit(1);
    }
}
