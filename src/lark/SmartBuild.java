package lark;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.TimeUnit;

/**
 * Bridge between Lark's Java HTTP/session layer and the Rust `lark-smartbuild` compilation engine,
 * with a clean direct-javac fallback if the native helper binary is absent in minimal builds.
 */
public final class SmartBuild {
    private SmartBuild() {}

    public static final class BuildOutcome {
        public final boolean ok;
        public final boolean cacheHit;
        public final int exitCode;
        public final String engine;
        public final String mode;
        public final String category;
        public final String summary;
        public final String selectedMain;
        public final String classesDir;
        public final String vsrcDir;
        public final String classpath;
        public final String compilerOutput;
        public final String javaPath;
        public final String javacPath;
        public final String jdbPath;
        public final Json.Arr diagnostics;
        public final Json.Arr notices;
        public final Json.Arr entryPoints;
        public final Json.Obj sourceMap;
        public final Json.Obj rawJson;

        BuildOutcome(Json.Obj res, String engine) {
            this.rawJson = res;
            this.engine = engine;
            this.ok = res.bool("ok");
            this.cacheHit = res.bool("cacheHit");
            this.exitCode = (int) res.longVal("exitCode");
            this.mode = res.str("mode", "smartbuild");
            this.category = res.str("category", this.ok ? "NONE" : "CODE_ERROR");
            this.summary = res.str("summary", "");
            this.selectedMain = res.str("selectedMain", "");
            this.classesDir = res.str("classesDir", "");
            this.vsrcDir = res.str("vsrcDir", "");
            this.classpath = res.str("classpath", "");
            this.compilerOutput = res.str("compilerOutput", "");
            Json.Obj rt = res.obj("runtime");
            this.javaPath = rt != null ? rt.str("javaPath", "") : "";
            this.javacPath = rt != null ? rt.str("javacPath", "") : "";
            this.jdbPath = rt != null ? rt.str("jdbPath", "") : "";
            this.diagnostics = res.arr("diagnostics") != null ? res.arr("diagnostics") : new Json.Arr();
            this.notices = res.arr("notices") != null ? res.arr("notices") : new Json.Arr();
            this.entryPoints = res.arr("entryPoints") != null ? res.arr("entryPoints") : new Json.Arr();
            this.sourceMap = res.obj("sourceMap") != null ? res.obj("sourceMap") : new Json.Obj();
        }
    }

    public static BuildOutcome build(
            Path projectDir,
            Map<String, String> overlays,
            String mode,
            String intent,
            String mainClass,
            String jdkOverride,
            boolean cleanRebuild,
            boolean debugInfo,
            boolean lint,
            boolean includeTests,
            int timeoutSecs
    ) throws IOException, InterruptedException {
        Json.Obj req = new Json.Obj()
                .put("projectDir", projectDir.toAbsolutePath().toString())
                .put("mode", normalizeMode(mode))
                .put("intent", intent == null || intent.isBlank() ? "compile" : intent)
                .put("mainClass", mainClass == null ? "" : mainClass)
                .put("clean", cleanRebuild)
                .put("debugInfo", debugInfo)
                .put("lint", lint)
                .put("includeTests", includeTests)
                .put("timeoutSecs", Math.max(5, Math.min(600, timeoutSecs)));
        if (jdkOverride != null && !jdkOverride.isBlank()) {
            req.put("jdkOverride", jdkOverride);
        }
        if (overlays != null && !overlays.isEmpty()) {
            Json.Obj ov = new Json.Obj();
            for (Map.Entry<String, String> e : overlays.entrySet()) {
                if (e.getKey() != null && e.getValue() != null) {
                    ov.put(e.getKey().replace('\\', '/'), e.getValue());
                }
            }
            req.put("overlays", ov);
        }

        Json.Obj nativeResp = invokeNative("build", req, Math.max(10, timeoutSecs + 10));
        if (nativeResp != null && nativeResp.obj("result") != null) {
            return new BuildOutcome(nativeResp.obj("result"), "rust-smartbuild");
        }
        if (nativeResp != null && !nativeResp.bool("ok")) {
            String err = nativeResp.str("error", "SmartBuild failed.");
            throw new IOException(err);
        }

        // Java fallback when `lark-native` executable is absent (e.g. jar-only test environments)
        return fallbackBuild(projectDir, overlays, mode, intent, mainClass, debugInfo, lint, includeTests, timeoutSecs);
    }

    public static Json.Obj verify(
            Path projectDir,
            Map<String, String> overlays,
            String mode,
            String mainClass,
            String jdkOverride
    ) throws IOException, InterruptedException {
        Json.Obj req = new Json.Obj()
                .put("projectDir", projectDir.toAbsolutePath().toString())
                .put("mode", normalizeMode(mode))
                .put("intent", "compile")
                .put("mainClass", mainClass == null ? "" : mainClass)
                .put("clean", true)
                .put("timeoutSecs", 45);
        if (jdkOverride != null && !jdkOverride.isBlank()) {
            req.put("jdkOverride", jdkOverride);
        }
        if (overlays != null && !overlays.isEmpty()) {
            Json.Obj ov = new Json.Obj();
            overlays.forEach((k, v) -> {
                if (k != null && v != null) ov.put(k.replace('\\', '/'), v);
            });
            req.put("overlays", ov);
        }
        Json.Obj nativeResp = invokeNative("verify", req, 60);
        if (nativeResp != null && nativeResp.obj("result") != null) {
            return new Json.Obj()
                    .put("ok", true)
                    .put("engine", "rust-smartbuild")
                    .put("report", nativeResp.obj("result"));
        }
        BuildOutcome fb = fallbackBuild(projectDir, overlays, mode, "compile", mainClass, false, false, false, 45);
        Json.Arr stages = new Json.Arr();
        stages.add(new Json.Obj()
                .put("id", "compiler_execution")
                .put("title", "Fallback Java compile check")
                .put("ok", fb.ok)
                .put("skipped", false)
                .put("category", fb.category)
                .put("durationMs", 0)
                .put("detail", fb.summary)
                .put("actionHint", ""));
        Json.Obj report = new Json.Obj()
                .put("ok", fb.ok)
                .put("overallOk", fb.ok)
                .put("summary", fb.summary)
                .put("primaryCategory", fb.category)
                .put("stages", stages)
                .put("build", fb.rawJson)
                .put("copyableReport", "Lark Verify (Java Fallback): " + fb.summary);
        return new Json.Obj().put("ok", true).put("engine", "java-fallback").put("report", report);
    }

    public static Json.Obj plan(Path projectDir, Map<String, String> overlays) throws IOException, InterruptedException {
        Json.Obj req = new Json.Obj().put("projectDir", projectDir.toAbsolutePath().toString());
        if (overlays != null && !overlays.isEmpty()) {
            Json.Obj ov = new Json.Obj();
            overlays.forEach((k, v) -> {
                if (k != null && v != null) ov.put(k.replace('\\', '/'), v);
            });
            req.put("overlays", ov);
        }
        Json.Obj nativeResp = invokeNative("plan", req, 15);
        if (nativeResp != null && nativeResp.obj("result") != null) {
            Json.Obj res = nativeResp.obj("result");
            res.put("engine", "rust-smartbuild");
            return res;
        }
        return new Json.Obj()
                .put("ok", true)
                .put("engine", "java-fallback")
                .put("lastGood", lastGoodStatus(projectDir));
    }

    public static Json.Obj exportStandard(
            Path projectDir,
            String destinationDir,
            Map<String, String> overlays,
            boolean verifyWithJavac,
            boolean previewOnly
    ) throws IOException, InterruptedException {
        Json.Obj req = new Json.Obj()
                .put("projectDir", projectDir.toAbsolutePath().toString())
                .put("verifyWithJavac", verifyWithJavac)
                .put("previewOnly", previewOnly);
        if (destinationDir != null && !destinationDir.isBlank()) {
            req.put("destinationDir", destinationDir.trim());
        }
        if (overlays != null && !overlays.isEmpty()) {
            Json.Obj ov = new Json.Obj();
            overlays.forEach((k, v) -> {
                if (k != null && v != null) ov.put(k.replace('\\', '/'), v);
            });
            req.put("overlays", ov);
        }
        Json.Obj nativeResp = invokeNative("export", req, 60);
        if (nativeResp != null) {
            if (nativeResp.bool("ok") && nativeResp.obj("result") != null) {
                return nativeResp.obj("result").put("engine", "rust-smartbuild");
            }
            throw new RequestFail(400, nativeResp.str("error", "Export failed."));
        }
        throw new RequestFail(503, "Export as Standard Java Project requires the native lark-native SmartBuild engine.");
    }

    public static Json.Obj lastGoodStatus(Path projectDir) {
        try {
            Json.Obj nativeResp = invokeNative("last-good",
                    new Json.Obj().put("projectDir", projectDir.toAbsolutePath().toString()), 5);
            if (nativeResp != null && nativeResp.obj("result") != null) {
                return nativeResp.obj("result");
            }
        } catch (Exception ignored) {
            // Fall through to filesystem check.
        }
        Path meta = projectDir.resolve(".lark-smartbuild").resolve("last-good.json");
        Path classes = projectDir.resolve(".lark-smartbuild").resolve("last-good-classes");
        if (Files.isRegularFile(meta) && Files.isDirectory(classes)) {
            try {
                return Json.parseObj(Files.readString(meta, StandardCharsets.UTF_8));
            } catch (Exception ignored) {
                // Ignore corrupt meta.
            }
        }
        return new Json.Obj().put("available", false);
    }

    public static List<Runner.Problem> toRunnerProblems(Json.Arr diagArr) {
        List<Runner.Problem> list = new ArrayList<>();
        if (diagArr == null) return list;
        for (int i = 0; i < diagArr.size(); i++) {
            if (!(diagArr.get(i) instanceof Json.Obj d)) continue;
            list.add(new Runner.Problem(
                    d.str("file", ""),
                    (int) d.longVal("line"),
                    (int) d.longVal("column"),
                    d.str("severity", "error"),
                    d.str("message", ""),
                    d.str("plain", ""),
                    d.str("hint", ""),
                    d.str("category", "CODE_ERROR"),
                    d.str("stage", "compiler"),
                    d.bool("mapped")
            ));
        }
        return list;
    }

    public record MappedBreakpoint(String className, int line, String virtualFile) {}

    public static MappedBreakpoint mapBreakpoint(Json.Obj sourceMap, String bpSpec) {
        if (bpSpec == null || bpSpec.isBlank()) return null;
        String value = bpSpec.trim().replace('\\', '/');
        int colon = value.lastIndexOf(':');
        if (colon < 1) return null;
        String left = value.substring(0, colon).trim();
        String lineStr = value.substring(colon + 1).trim();
        if (!lineStr.matches("\\d+")) return null;
        int line = Integer.parseInt(lineStr);

        if (sourceMap != null && sourceMap.arr("units") != null) {
            Json.Arr units = sourceMap.arr("units");
            for (int i = 0; i < units.size(); i++) {
                if (!(units.get(i) instanceof Json.Obj unit)) continue;
                String orig = unit.str("originalFile", "");
                boolean fileMatch = orig.equals(left) || orig.endsWith("/" + left)
                        || (left.endsWith(".java") && orig.equals(left));
                if (!fileMatch) continue;
                String qname = unit.str("qualifiedName", "");
                if (qname.isBlank()) continue;
                if (unit.bool("identity")) {
                    return new MappedBreakpoint(qname, line, unit.str("virtualFile", orig));
                }
                Json.Arr segs = unit.arr("segments");
                if (segs != null) {
                    for (int s = 0; s < segs.size(); s++) {
                        if (!(segs.get(s) instanceof Json.Obj seg)) continue;
                        int oStart = (int) seg.longVal("originalStartLine");
                        int oEnd = (int) seg.longVal("originalEndLine");
                        int vStart = (int) seg.longVal("virtualStartLine");
                        if (line >= oStart && line <= oEnd) {
                            return new MappedBreakpoint(qname, vStart + (line - oStart), unit.str("virtualFile", orig));
                        }
                    }
                }
            }
        }

        if (left.endsWith(".java")) {
            String base = left.substring(left.lastIndexOf('/') + 1);
            base = base.substring(0, base.length() - 5);
            return new MappedBreakpoint(base, line, left);
        }
        return new MappedBreakpoint(left, line, left);
    }

    public record MappedFrame(String originalFile, int originalLine) {}

    public static MappedFrame mapClassLine(Json.Obj sourceMap, String qualifiedClass, int virtLine) {
        if (sourceMap == null || qualifiedClass == null || qualifiedClass.isBlank()) {
            return new MappedFrame("", virtLine);
        }
        String clean = qualifiedClass.contains("$")
                ? qualifiedClass.substring(0, qualifiedClass.indexOf('$')).trim()
                : qualifiedClass.trim();
        Json.Arr units = sourceMap.arr("units");
        if (units == null) return new MappedFrame("", virtLine);
        for (int i = 0; i < units.size(); i++) {
            if (!(units.get(i) instanceof Json.Obj unit)) continue;
            String qname = unit.str("qualifiedName", "");
            if (!qname.equals(clean) && !qname.endsWith("." + clean)) continue;
            String origFile = unit.str("originalFile", "");
            if (unit.bool("identity")) {
                return new MappedFrame(origFile, virtLine);
            }
            Json.Arr segs = unit.arr("segments");
            if (segs != null) {
                for (int s = 0; s < segs.size(); s++) {
                    if (!(segs.get(s) instanceof Json.Obj seg)) continue;
                    int vStart = (int) seg.longVal("virtualStartLine");
                    int vEnd = (int) seg.longVal("virtualEndLine");
                    int oStart = (int) seg.longVal("originalStartLine");
                    if (virtLine >= vStart && virtLine <= vEnd) {
                        return new MappedFrame(origFile, oStart + (virtLine - vStart));
                    }
                }
            }
            return new MappedFrame(origFile, virtLine);
        }
        return new MappedFrame("", virtLine);
    }

    public static Map<String, String> parseOverlays(Json.Obj body) {
        Map<String, String> overlays = new LinkedHashMap<>();
        if (body == null || body.obj("overlays") == null) return overlays;
        Json.Obj ov = body.obj("overlays");
        for (String key : ov.keys()) {
            String val = ov.str(key, null);
            if (key != null && val != null) {
                overlays.put(key.replace('\\', '/'), val);
            }
        }
        return overlays;
    }

    public static String normalizeMode(String raw) {
        if (raw == null) return "smartbuild";
        String low = raw.trim().toLowerCase(Locale.ROOT);
        if ("standard".equals(low) || "standard_java".equals(low) || "standard-java".equals(low)) {
            return "standard";
        }
        return "smartbuild";
    }

    private static Json.Obj invokeNative(String action, Json.Obj payload, int timeoutSecs)
            throws IOException, InterruptedException {
        Path bin = NativeTools.find();
        if (bin == null) return null;
        ProcessBuilder pb = new ProcessBuilder(bin.toString(), "smartbuild", action);
        pb.redirectError(ProcessBuilder.Redirect.PIPE);
        Process p;
        try {
            p = pb.start();
        } catch (IOException e) {
            return null;
        }
        try {
            byte[] reqBytes = payload.write().getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = p.getOutputStream()) {
                os.write(reqBytes);
                os.flush();
            } catch (IOException ignored) {
                // Child may have closed stdin early.
            }
            byte[] outBytes;
            try (InputStream is = p.getInputStream()) {
                outBytes = is.readAllBytes();
            }
            if (!p.waitFor(timeoutSecs, TimeUnit.SECONDS)) {
                p.destroyForcibly();
                throw new IOException("SmartBuild worker timed out after " + timeoutSecs + "s");
            }
            String out = new String(outBytes, StandardCharsets.UTF_8).trim();
            if (p.exitValue() != 0 || out.isBlank()) {
                return null;
            }
            return Json.parseObj(out);
        } finally {
            if (p.isAlive()) p.destroyForcibly();
        }
    }

    private static BuildOutcome fallbackBuild(
            Path project,
            Map<String, String> overlays,
            String mode,
            String intent,
            String mainClass,
            boolean debugInfo,
            boolean lint,
            boolean includeTests,
            int timeoutSecs
    ) throws IOException, InterruptedException {
        List<Path> diskSources = new ArrayList<>();
        try (var walk = Files.walk(project)) {
            walk.filter(p -> Files.isRegularFile(p) && p.getFileName().toString().endsWith(".java"))
                    .filter(p -> !Projects.skip(project.relativize(p).toString().replace('\\', '/')))
                    .sorted()
                    .forEach(diskSources::add);
        }
        Path junit = Settings.home().resolve("lib").resolve("junit-platform-console-standalone-1.10.2.jar");
        boolean haveJunit = Files.isRegularFile(junit) && Files.size(junit) > 1_000_000;
        if (!includeTests && !haveJunit) {
            diskSources.removeIf(p -> {
                String name = p.getFileName().toString();
                if (name.endsWith("Test.java") || name.endsWith("Tests.java")) return true;
                try {
                    return Files.readString(p).contains("org.junit");
                } catch (IOException e) {
                    return false;
                }
            });
        }
        Path outDir = project.resolve(".lark-smartbuild").resolve("classes");
        if (Files.exists(outDir)) Projects.deleteTree(outDir);
        Files.createDirectories(outDir);

        List<Path> compileSources = new ArrayList<>(diskSources);
        Path overlayRoot = project.resolve(".lark-smartbuild").resolve("vsrc");
        if (overlays != null && !overlays.isEmpty()) {
            if (Files.exists(overlayRoot)) Projects.deleteTree(overlayRoot);
            Files.createDirectories(overlayRoot);
            compileSources.clear();
            LinkedHashMap<String, String> merged = new LinkedHashMap<>();
            for (Path p : diskSources) {
                String rel = project.relativize(p).toString().replace('\\', '/');
                merged.put(rel, Files.readString(p, StandardCharsets.UTF_8));
            }
            for (var e : overlays.entrySet()) {
                if (e.getKey() != null && e.getKey().endsWith(".java") && e.getValue() != null) {
                    merged.put(e.getKey().replace('\\', '/'), e.getValue());
                }
            }
            for (var e : merged.entrySet()) {
                Path target = overlayRoot.resolve(e.getKey());
                Files.createDirectories(target.getParent());
                Files.writeString(target, e.getValue(), StandardCharsets.UTF_8);
                compileSources.add(target);
            }
        }

        String detectedMain = mainClass == null ? "" : mainClass.trim();
        if (detectedMain.isBlank() && !compileSources.isEmpty()) {
            detectedMain = Runner.detectMain(compileSources);
            if (detectedMain == null) detectedMain = "";
        }

        if (compileSources.isEmpty()) {
            Json.Obj res = new Json.Obj()
                    .put("ok", false)
                    .put("exitCode", 1)
                    .put("mode", normalizeMode(mode))
                    .put("category", "PROJECT_CONFIGURATION_ERROR")
                    .put("summary", "This project has no .java files yet.")
                    .put("selectedMain", "")
                    .put("classesDir", outDir.toString());
            return new BuildOutcome(res, "java-fallback");
        }

        List<String> cmd = new ArrayList<>();
        cmd.add(Runner.tool("javac").toString());
        cmd.add("-encoding");
        cmd.add("UTF-8");
        if (debugInfo) cmd.add("-g");
        if (lint) {
            cmd.add("-Xlint:unchecked");
            cmd.add("-Xlint:deprecation");
        }
        if (haveJunit) {
            cmd.add("-cp");
            cmd.add(junit.toString());
        }
        cmd.add("-d");
        cmd.add(outDir.toString());
        cmd.add("-Xmaxerrs");
        cmd.add("40");
        for (Path src : compileSources) cmd.add(src.toString());

        ProcessBuilder pb = new ProcessBuilder(cmd).directory(project.toFile()).redirectErrorStream(true);
        Process p = pb.start();
        String log = new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        boolean done = p.waitFor(Math.max(10, timeoutSecs), TimeUnit.SECONDS);
        if (!done) {
            p.destroyForcibly();
            Json.Obj res = new Json.Obj()
                    .put("ok", false).put("exitCode", 124).put("mode", normalizeMode(mode))
                    .put("category", "BUILD_TIMEOUT").put("summary", "Compile timed out.")
                    .put("selectedMain", detectedMain).put("classesDir", outDir.toString());
            return new BuildOutcome(res, "java-fallback");
        }
        Path rootForDiag = (overlays != null && !overlays.isEmpty()) ? overlayRoot : project;
        List<Runner.Problem> probs = Runner.parseDiagnostics(rootForDiag, log);
        Json.Arr diagArr = new Json.Arr();
        boolean hasErr = false;
        for (Runner.Problem prob : probs) {
            if ("error".equals(prob.severity())) hasErr = true;
            diagArr.add(prob.toJson());
        }
        boolean ok = p.exitValue() == 0 && !hasErr;
        Json.Obj rt = new Json.Obj()
                .put("javaPath", Runner.tool("java").toString())
                .put("javacPath", Runner.tool("javac").toString())
                .put("jdbPath", Runner.tool("jdb").toString());
        Json.Obj res = new Json.Obj()
                .put("ok", ok)
                .put("cacheHit", false)
                .put("exitCode", p.exitValue())
                .put("mode", normalizeMode(mode))
                .put("intent", intent == null ? "compile" : intent)
                .put("category", ok ? "NONE" : "CODE_ERROR")
                .put("summary", ok ? "Compiled cleanly." : (probs.isEmpty() ? "Compile failed." : probs.get(0).message()))
                .put("selectedMain", detectedMain)
                .put("classesDir", outDir.toString())
                .put("vsrcDir", rootForDiag.toString())
                .put("classpath", haveJunit ? junit.toString() : "")
                .put("compilerOutput", log)
                .put("diagnostics", diagArr)
                .put("runtime", rt);
        return new BuildOutcome(res, "java-fallback");
    }
}
