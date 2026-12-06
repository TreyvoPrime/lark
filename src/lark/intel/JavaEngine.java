package lark.intel;

import com.sun.source.tree.BinaryTree;
import com.sun.source.tree.BlockTree;
import com.sun.source.tree.ClassTree;
import com.sun.source.tree.CompilationUnitTree;
import com.sun.source.tree.EmptyStatementTree;
import com.sun.source.tree.ExpressionTree;
import com.sun.source.tree.ForLoopTree;
import com.sun.source.tree.IdentifierTree;
import com.sun.source.tree.IfTree;
import com.sun.source.tree.ImportTree;
import com.sun.source.tree.MemberSelectTree;
import com.sun.source.tree.MethodTree;
import com.sun.source.tree.Tree;
import com.sun.source.tree.TypeCastTree;
import com.sun.source.tree.WhileLoopTree;
import com.sun.source.util.JavacTask;
import com.sun.source.util.SourcePositions;
import com.sun.source.util.TreePath;
import com.sun.source.util.TreePathScanner;
import com.sun.source.util.Trees;
import lark.Errors;
import lark.Projects;
import lark.Settings;

import javax.lang.model.element.AnnotationMirror;
import javax.lang.model.element.Element;
import javax.lang.model.element.ElementKind;
import javax.lang.model.element.ExecutableElement;
import javax.lang.model.element.Modifier;
import javax.lang.model.element.TypeElement;
import javax.lang.model.type.TypeMirror;
import javax.lang.model.util.Elements;
import javax.lang.model.util.Types;
import javax.tools.Diagnostic;
import javax.tools.DiagnosticCollector;
import javax.tools.JavaCompiler;
import javax.tools.JavaFileObject;
import javax.tools.SimpleJavaFileObject;
import javax.tools.StandardJavaFileManager;
import javax.tools.StandardLocation;
import javax.tools.ToolProvider;
import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;
import java.util.stream.Stream;

/**
 * In-process Java Code Intelligence Engine backed by the JDK Compiler Tree API
 * (JavacTask + com.sun.source.util.Trees).
 * Runs completely offline with zero external dependencies and supports unsaved overlays
 * and isolated in-memory candidate fix validation.
 */
public final class JavaEngine {
    private static final JavaEngine INSTANCE = new JavaEngine();

    public static JavaEngine get() {
        return INSTANCE;
    }

    private volatile ExecutorService executor = newExecutor();
    private final Map<String, AtomicLong> projectEpochs = new ConcurrentHashMap<>();
    private final Map<String, AnalysisSnapshot> latestSnapshots = new ConcurrentHashMap<>();
    private volatile Map<String, List<String>> jdkClassIndex;

    private JavaEngine() {}

    private static ExecutorService newExecutor() {
        return Executors.newSingleThreadExecutor(r -> {
            Thread t = new Thread(r, "lark-java-intel");
            t.setDaemon(true);
            return t;
        });
    }

    public record AnalysisOptions(boolean includeQualityLints, boolean includeUnusedImports) {
        public static final AnalysisOptions DEFAULT = new AnalysisOptions(true, true);
    }

    public static final class AnalysisSnapshot {
        public final Path project;
        public final long version;
        public final Map<String, String> sources;
        public final Map<String, CompilationUnitTree> trees;
        public final Trees javacTrees;
        public final Elements elements;
        public final Types types;
        public final List<DiagnosticModel.DiagnosticItem> diagnostics;
        public final long elapsedMs;
        public final Map<String, List<int[]>> semanticTokens;
        public final Map<String, List<DiagnosticModel.CodeAction>> cachedActions = new ConcurrentHashMap<>();

        AnalysisSnapshot(
                Path project,
                long version,
                Map<String, String> sources,
                Map<String, CompilationUnitTree> trees,
                Trees javacTrees,
                Elements elements,
                Types types,
                List<DiagnosticModel.DiagnosticItem> diagnostics,
                long elapsedMs,
                Map<String, List<int[]>> semanticTokens
        ) {
            this.project = project;
            this.version = version;
            this.sources = sources;
            this.trees = trees;
            this.javacTrees = javacTrees;
            this.elements = elements;
            this.types = types;
            this.diagnostics = diagnostics;
            this.elapsedMs = elapsedMs;
            this.semanticTokens = semanticTokens == null ? Map.of() : semanticTokens;
        }

        public DiagnosticModel.DiagnosticItem findDiagnostic(String diagnosticId) {
            if (diagnosticId == null || diagnosticId.isEmpty()) return null;
            for (DiagnosticModel.DiagnosticItem d : diagnostics) {
                if (diagnosticId.equals(d.id())) return d;
            }
            return null;
        }
    }

    /** In-memory Java source file object for unsaved editor buffers and validation snapshots. */
    private static final class MemoryJavaFile extends SimpleJavaFileObject {
        final String relPath;
        final String content;

        MemoryJavaFile(String relPath, String content) {
            super(URI.create("lark:///" + relPath.replace(" ", "%20")), Kind.SOURCE);
            this.relPath = relPath;
            this.content = content;
        }

        @Override
        public CharSequence getCharContent(boolean ignoreEncodingErrors) {
            return content;
        }
    }

    public long nextEpoch(Path project) {
        String key = project.toAbsolutePath().normalize().toString();
        return projectEpochs.computeIfAbsent(key, k -> new AtomicLong()).incrementAndGet();
    }

    public boolean isStale(Path project, long epoch) {
        String key = project.toAbsolutePath().normalize().toString();
        AtomicLong cur = projectEpochs.get(key);
        return cur != null && cur.get() != epoch;
    }

    public AnalysisSnapshot getLatestSnapshot(Path project) {
        if (project == null) return null;
        return latestSnapshots.get(project.toAbsolutePath().normalize().toString());
    }

    public synchronized void restart() {
        ExecutorService old = executor;
        executor = newExecutor();
        old.shutdownNow();
        latestSnapshots.clear();
        projectEpochs.clear();
        jdkClassIndex = null;
    }

    /** Run full AST + type + diagnostic analysis on project + unsaved overlays. */
    public AnalysisSnapshot analyze(
            Path project,
            Map<String, String> overlays,
            long version,
            AnalysisOptions options
    ) throws IOException {
        long startNs = System.nanoTime();
        Map<String, String> sources = collectSources(project, overlays);
        AnalysisSnapshot snap = analyzeSources(project, sources, version, options == null ? AnalysisOptions.DEFAULT : options, startNs);
        if (project != null) {
            latestSnapshots.put(project.toAbsolutePath().normalize().toString(), snap);
        }
        return snap;
    }

    /**
     * Validate candidate TextEdits against an isolated in-memory copy of base.sources.
     * Never modifies disk files or base snapshot.
     */
    public DiagnosticModel.ValidationResult validateEdits(
            AnalysisSnapshot base,
            DiagnosticModel.DiagnosticItem target,
            List<DiagnosticModel.TextEdit> edits
    ) {
        if (base == null || edits == null || edits.isEmpty()) {
            return new DiagnosticModel.ValidationResult(false, false, 0, 0, "Unverified");
        }
        Map<String, String> patched = new LinkedHashMap<>(base.sources);
        Map<String, List<DiagnosticModel.TextEdit>> byFile = new LinkedHashMap<>();
        for (DiagnosticModel.TextEdit edit : edits) {
            byFile.computeIfAbsent(edit.file(), k -> new ArrayList<>()).add(edit);
        }
        try {
            for (Map.Entry<String, List<DiagnosticModel.TextEdit>> entry : byFile.entrySet()) {
                String orig = patched.get(entry.getKey());
                if (orig == null) {
                    return new DiagnosticModel.ValidationResult(false, false, 0, 0, "Target file not found");
                }
                patched.put(entry.getKey(), DiagnosticModel.applyEdits(orig, entry.getValue()));
            }
            boolean isLarkLint = target != null && "lark-lint".equals(target.source());
            AnalysisSnapshot after = analyzeSources(
                    base.project,
                    patched,
                    base.version,
                    new AnalysisOptions(isLarkLint, isLarkLint),
                    System.nanoTime()
            );
            int lineDelta = 0;
            for (DiagnosticModel.TextEdit e : edits) {
                if (target != null && e.file().equals(target.file())
                        && (e.endLine() < target.startLine()
                        || (e.endLine() == target.startLine() && e.endCol() <= target.startCol()))) {
                    int removed = e.endLine() - e.startLine();
                    int added = e.newText() == null ? 0 : (int) e.newText().chars().filter(c -> c == '\n').count();
                    lineDelta += (added - removed);
                }
            }
            int expectedLine = target != null ? target.startLine() + lineDelta : -1;
            boolean stillPresent = false;
            for (DiagnosticModel.DiagnosticItem d : after.diagnostics) {
                if (target != null && d.file().equals(target.file()) && d.code().equals(target.code())) {
                    if (d.startLine() == expectedLine && d.message().equals(target.message())) {
                        if (d.startCol() == target.startCol() || d.startLine() != target.startLine()
                                || edits.stream().noneMatch(e -> e.file().equals(target.file()) && e.startLine() == target.startLine())) {
                            stillPresent = true;
                            break;
                        }
                    }
                }
            }

            boolean isSyntaxTarget = target != null && "syntax".equals(target.category());
            int newErrors = 0;
            if (isSyntaxTarget) {
                int baseSyn = countSyntaxErrors(base.diagnostics);
                int afterSyn = countSyntaxErrors(after.diagnostics);
                newErrors = Math.max(0, afterSyn - baseSyn);
                // Also ensure no new error appeared on the edited line itself.
                for (DiagnosticModel.DiagnosticItem d : after.diagnostics) {
                    if ("error".equals(d.severity()) && d.file().equals(target.file())
                            && d.startLine() == expectedLine && !existsShifted(base.diagnostics, d, edits)) {
                        newErrors++;
                    }
                }
            } else {
                int baseErrors = countBySeverity(base.diagnostics, "error");
                int afterErrors = countBySeverity(after.diagnostics, "error");
                boolean targetWasParse = target != null && isParseErrorCode(target.code());
                boolean unmaskedAfterParseFix = targetWasParse
                        && countParseErrors(after.diagnostics, target.file()) < countParseErrors(base.diagnostics, target.file());
                boolean importAddOnly = isImportAdditionOnly(edits);
                if (importAddOnly) {
                    List<String> importedNames = extractImportedNames(edits);
                    for (DiagnosticModel.DiagnosticItem d : after.diagnostics) {
                        if (!"error".equals(d.severity())) continue;
                        if (isUnmaskedExceptionDiag(d)) continue;
                        if (!existsShifted(base.diagnostics, d, edits)) {
                            if (isOnTouchedRegion(d, target, expectedLine, edits) || isImportConflictDiag(d, importedNames)) {
                                newErrors++;
                            }
                        }
                    }
                } else {
                    newErrors = unmaskedAfterParseFix ? 0 : Math.max(0, afterErrors - baseErrors);
                    // Even if total error count didn't go up (because target was removed), catch replacement errors on touched lines.
                    if (newErrors == 0) {
                        for (DiagnosticModel.DiagnosticItem d : after.diagnostics) {
                            if (!"error".equals(d.severity())) continue;
                            if (!existsShifted(base.diagnostics, d, edits)) {
                                if (isOnTouchedRegion(d, target, expectedLine, edits)) newErrors++;
                            }
                        }
                    }
                }
            }

            int baseWarnings = countBySeverity(base.diagnostics, "warning");
            int afterWarnings = countBySeverity(after.diagnostics, "warning");
            int newWarnings = Math.max(0, afterWarnings - baseWarnings);

            boolean resolved = !stillPresent;
            String note;
            if (resolved && newErrors == 0) {
                note = "Validated: targeted diagnostic resolved";
            } else if (resolved) {
                note = "Rejected: would introduce " + newErrors + " new error(s)";
            } else {
                note = "Targeted diagnostic still present after edit";
            }
            return new DiagnosticModel.ValidationResult(true, resolved, newErrors, newWarnings, note);
        } catch (Exception e) {
            return new DiagnosticModel.ValidationResult(false, false, 0, 0, "Validation failed: " + e.getMessage());
        }
    }

    private static boolean isParseErrorCode(String code) {
        if (code == null) return false;
        return code.contains(".expected") || code.contains("illegal.start")
                || code.contains("unclosed.") || code.contains("premature.eof");
    }

    private static boolean isImportAdditionOnly(List<DiagnosticModel.TextEdit> edits) {
        if (edits == null || edits.isEmpty()) return false;
        for (DiagnosticModel.TextEdit e : edits) {
            if (e.startLine() != e.endLine() || e.startCol() != e.endCol()) return false;
            String t = e.newText() == null ? "" : e.newText().trim();
            if (!t.startsWith("import ") || !t.endsWith(";")) return false;
        }
        return true;
    }

    private static List<String> extractImportedNames(List<DiagnosticModel.TextEdit> edits) {
        List<String> names = new ArrayList<>();
        for (DiagnosticModel.TextEdit e : edits) {
            String t = e.newText() == null ? "" : e.newText().trim();
            if (t.startsWith("import ") && t.endsWith(";")) {
                String fqn = t.substring("import ".length(), t.length() - 1).trim();
                if (!fqn.isEmpty()) {
                    names.add(fqn);
                    int dot = fqn.lastIndexOf('.');
                    if (dot >= 0 && dot + 1 < fqn.length()) names.add(fqn.substring(dot + 1));
                }
            }
        }
        return names;
    }

    private static boolean isUnmaskedExceptionDiag(DiagnosticModel.DiagnosticItem d) {
        String code = d.code() == null ? "" : d.code();
        return code.contains("unreported.exception");
    }

    private static boolean isImportConflictDiag(DiagnosticModel.DiagnosticItem d, List<String> importedNames) {
        String code = d.code() == null ? "" : d.code();
        String msg = d.message() == null ? "" : d.message();
        boolean conflictCode = code.contains("doesnt.take.params")
                || code.contains("ambiguous")
                || code.contains("already.defined")
                || code.contains("not.def.public");
        if (!conflictCode) {
            for (String n : importedNames) {
                if (n.contains(".") && msg.contains(n)) return true;
            }
            return false;
        }
        for (String n : importedNames) {
            if (msg.contains(n)) return true;
        }
        return false;
    }

    private static int countParseErrors(List<DiagnosticModel.DiagnosticItem> diags, String file) {
        int n = 0;
        for (DiagnosticModel.DiagnosticItem d : diags) {
            if ("error".equals(d.severity()) && file.equals(d.file()) && isParseErrorCode(d.code())) n++;
        }
        return n;
    }

    private static List<DiagnosticModel.TextEdit> sortedEditsForFile(List<DiagnosticModel.TextEdit> edits, String file) {
        List<DiagnosticModel.TextEdit> list = new ArrayList<>();
        for (DiagnosticModel.TextEdit e : edits) {
            if (file.equals(e.file())) list.add(e);
        }
        list.sort(java.util.Comparator.comparingInt(DiagnosticModel.TextEdit::startLine)
                .thenComparingInt(DiagnosticModel.TextEdit::startCol));
        return list;
    }

    private static int addedLineCount(DiagnosticModel.TextEdit e) {
        if (e.newText() == null || e.newText().isEmpty()) return 0;
        return (int) e.newText().chars().filter(c -> c == '\n').count();
    }

    private static boolean isWholeLineDeletion(DiagnosticModel.TextEdit e) {
        return e.startCol() <= 1 && e.endCol() <= 1
                && e.endLine() > e.startLine()
                && (e.newText() == null || e.newText().isEmpty());
    }

    private static boolean isOnTouchedRegion(
            DiagnosticModel.DiagnosticItem d,
            DiagnosticModel.DiagnosticItem target,
            int expectedLine,
            List<DiagnosticModel.TextEdit> edits
    ) {
        if (target != null && d.file().equals(target.file()) && d.startLine() == expectedLine) {
            return true;
        }
        int cumDelta = 0;
        for (DiagnosticModel.TextEdit e : sortedEditsForFile(edits, d.file())) {
            int postStart = e.startLine() + cumDelta;
            int removed = e.endLine() - e.startLine();
            int added = addedLineCount(e);
            if (!isWholeLineDeletion(e)) {
                int spanEnd = (e.newText() != null && e.newText().endsWith("\n") && added > 0)
                        ? postStart + added - 1
                        : postStart + added;
                if (d.startLine() >= postStart && d.startLine() <= Math.max(postStart, spanEnd)) {
                    return true;
                }
            }
            cumDelta += (added - removed);
        }
        return false;
    }

    private static boolean existsShifted(
            List<DiagnosticModel.DiagnosticItem> baseList,
            DiagnosticModel.DiagnosticItem afterItem,
            List<DiagnosticModel.TextEdit> edits
    ) {
        int delta = 0;
        int cumDelta = 0;
        for (DiagnosticModel.TextEdit e : sortedEditsForFile(edits, afterItem.file())) {
            int postStart = e.startLine() + cumDelta;
            int removed = e.endLine() - e.startLine();
            int added = addedLineCount(e);
            int net = added - removed;
            int postEnd = postStart + added;
            if (afterItem.startLine() >= postEnd) {
                delta += net;
            }
            cumDelta += net;
        }
        int origLine = afterItem.startLine() - delta;
        for (DiagnosticModel.DiagnosticItem d : baseList) {
            if (d.file().equals(afterItem.file()) && d.code().equals(afterItem.code())
                    && d.startLine() == origLine && d.message().equals(afterItem.message())) {
                return true;
            }
        }
        return false;
    }

    private static int countSyntaxErrors(List<DiagnosticModel.DiagnosticItem> list) {
        int n = 0;
        for (DiagnosticModel.DiagnosticItem d : list) {
            if ("error".equals(d.severity()) && "syntax".equals(d.category())) n++;
        }
        return n;
    }

    private static int countBySeverity(List<DiagnosticModel.DiagnosticItem> list, String sev) {
        int n = 0;
        for (DiagnosticModel.DiagnosticItem d : list) {
            if (sev.equals(d.severity())) n++;
        }
        return n;
    }

    private Map<String, String> collectSources(Path project, Map<String, String> overlays) throws IOException {
        Map<String, String> sources = new LinkedHashMap<>();
        Path junit = junitJar();
        boolean haveJunit = junit != null;

        if (project != null && Files.isDirectory(project)) {
            List<Path> diskFiles;
            try (Stream<Path> walk = Files.walk(project)) {
                diskFiles = walk.filter(p -> Files.isRegularFile(p) && p.getFileName().toString().endsWith(".java"))
                        .filter(p -> !Projects.skip(project.relativize(p).toString().replace('\\', '/')))
                        .sorted()
                        .toList();
            }
            for (Path p : diskFiles) {
                String rel = project.relativize(p).toString().replace('\\', '/');
                if (!haveJunit && isTestFile(rel, null)) {
                    String content = Files.readString(p, StandardCharsets.UTF_8);
                    if (content.contains("org.junit") || rel.endsWith("Test.java") || rel.endsWith("Tests.java")) {
                        continue;
                    }
                    sources.put(rel, content);
                } else {
                    sources.put(rel, Files.readString(p, StandardCharsets.UTF_8));
                }
            }
        }
        if (overlays != null) {
            for (Map.Entry<String, String> entry : overlays.entrySet()) {
                String rel = entry.getKey().replace('\\', '/');
                if (rel.endsWith(".java") && entry.getValue() != null) {
                    if (!haveJunit && isTestFile(rel, entry.getValue())) continue;
                    sources.put(rel, entry.getValue());
                }
            }
        }
        return sources;
    }

    private static boolean isTestFile(String rel, String content) {
        if (rel.endsWith("Test.java") || rel.endsWith("Tests.java")) return true;
        return content != null && content.contains("org.junit");
    }

    private static Path junitJar() {
        Path junit = Settings.home().resolve("lib").resolve("junit-platform-console-standalone-1.10.2.jar");
        if (!Files.isRegularFile(junit)) return null;
        try {
            return Files.size(junit) > 1_000_000 ? junit : null;
        } catch (IOException e) {
            return null;
        }
    }

    private AnalysisSnapshot analyzeSources(
            Path project,
            Map<String, String> sources,
            long version,
            AnalysisOptions options,
            long startNs
    ) throws IOException {
        if (sources.isEmpty()) {
            return new AnalysisSnapshot(project, version, sources, Map.of(), null, null, null, List.of(), 0, Map.of());
        }
        JavaCompiler compiler = ToolProvider.getSystemJavaCompiler();
        if (compiler == null) {
            throw new IOException("No system Java compiler (javac) available in this runtime.");
        }

        DiagnosticCollector<JavaFileObject> collector = new DiagnosticCollector<>();
        List<MemoryJavaFile> units = new ArrayList<>(sources.size());
        Map<String, String> uriToRel = new HashMap<>();
        for (Map.Entry<String, String> entry : sources.entrySet()) {
            MemoryJavaFile file = new MemoryJavaFile(entry.getKey(), entry.getValue());
            units.add(file);
            uriToRel.put(file.toUri().toString(), entry.getKey());
        }

        List<String> opts = new ArrayList<>();
        opts.add("--release");
        opts.add("17");
        opts.add("-encoding");
        opts.add("UTF-8");
        opts.add("-Xlint:unchecked");
        opts.add("-Xlint:deprecation");
        opts.add("-proc:none"); // Never execute untrusted annotation processors during analysis/validation.
        Path junit = junitJar();
        if (junit != null) {
            opts.add("-cp");
            opts.add(junit.toString());
        }

        Map<String, CompilationUnitTree> treeMap = new LinkedHashMap<>();
        Trees javacTrees = null;
        Elements elements = null;
        Types types = null;

        try (StandardJavaFileManager fm = compiler.getStandardFileManager(collector, Locale.ROOT, StandardCharsets.UTF_8)) {
            JavacTask task = (JavacTask) compiler.getTask(null, fm, collector, opts, null, units);
            javacTrees = Trees.instance(task);
            elements = task.getElements();
            types = task.getTypes();

            Iterable<? extends CompilationUnitTree> parsed = task.parse();
            for (CompilationUnitTree cu : parsed) {
                String rel = uriToRel.get(cu.getSourceFile().toUri().toString());
                if (rel != null) treeMap.put(rel, cu);
            }
            try {
                task.analyze();
            } catch (Throwable ignored) {
                // Keep parsed trees + diagnostics even if javac hits an internal recovery edge case.
            }
        }

        List<DiagnosticModel.DiagnosticItem> items = new ArrayList<>();
        Set<String> seen = new HashSet<>();

        for (Diagnostic<? extends JavaFileObject> d : collector.getDiagnostics()) {
            JavaFileObject src = d.getSource();
            String rel = src == null ? "" : uriToRel.getOrDefault(src.toUri().toString(), src.getName());
            if (rel.isEmpty() && !sources.isEmpty()) {
                rel = sources.keySet().iterator().next();
            }
            String content = sources.getOrDefault(rel, "");
            int startOff = d.getStartPosition() >= 0 ? (int) Math.min(d.getStartPosition(), content.length()) : 0;
            int endOff = d.getEndPosition() >= 0 ? (int) Math.min(d.getEndPosition(), content.length()) : startOff;
            int posOff = d.getPosition() >= 0 ? (int) Math.min(d.getPosition(), content.length()) : startOff;
            if (startOff == 0 && posOff > 0) startOff = posOff;
            if (endOff < startOff) endOff = startOff;

            int[] startLC = DiagnosticModel.offsetToLineCol(content, startOff);
            int[] endLC = DiagnosticModel.offsetToLineCol(content, endOff);
            if (d.getLineNumber() > 0 && startOff == 0) {
                startLC = new int[]{(int) d.getLineNumber(), (int) Math.max(1, d.getColumnNumber())};
                endLC = startLC;
            }

            String sev = switch (d.getKind()) {
                case ERROR -> "error";
                case WARNING, MANDATORY_WARNING -> "warning";
                default -> "info";
            };
            String code = d.getCode() == null ? "compiler.err.unknown" : d.getCode();
            String rawMsg = d.getMessage(Locale.ROOT);
            Errors.Explained explained = Errors.explainCompile(rawMsg);
            String category = categorize(code, rawMsg);

            String dedupKey = rel + "|" + startLC[0] + "|" + startLC[1] + "|" + code + "|" + rawMsg;
            if (!seen.add(dedupKey)) continue;

            String lineCtx = DiagnosticModel.lineText(content, startLC[0]);
            String fp = DiagnosticModel.fingerprint(rel, code, lineCtx);
            String id = DiagnosticModel.fingerprint(rel + ":" + startLC[0] + ":" + startLC[1], code, rawMsg);

            items.add(new DiagnosticModel.DiagnosticItem(
                    id, "javac", code, sev, category,
                    rel, startLC[0], startLC[1], endLC[0], endLC[1],
                    startOff, endOff,
                    rawMsg, explained.plain(), explained.hint(),
                    version, false, null, fp
            ));
        }

        // Run AST-based quality & lint checks when enabled.
        if (options.includeQualityLints() || options.includeUnusedImports()) {
            collectQualityDiagnostics(treeMap, sources, javacTrees, elements, types, version, options, items, seen);
        }

        // Mark likely cascading errors after root syntax/brace errors.
        items = markCascading(items);

        Map<String, List<int[]>> semanticTokens = SemanticTokenProvider.collect(treeMap, sources, javacTrees, elements);

        long elapsedMs = (System.nanoTime() - startNs) / 1_000_000L;
        return new AnalysisSnapshot(project, version, sources, treeMap, javacTrees, elements, types, items, elapsedMs, semanticTokens);
    }

    private static String categorize(String code, String msg) {
        String c = code == null ? "" : code;
        String m = msg == null ? "" : msg.toLowerCase(Locale.ROOT);
        if (c.contains("expected") || c.contains("illegal.start") || c.contains("premature.eof")
                || c.contains("unclosed") || c.contains("not.stmt")) {
            return "syntax";
        }
        if (c.contains("cant.resolve") || m.contains("package ") && m.contains("does not exist")) {
            return m.contains("class") || m.contains("interface") || m.contains("enum") || m.contains("package")
                    ? "import" : "type";
        }
        if (c.contains("unreported.exception") || c.contains("exception.never.thrown")) {
            return "exception";
        }
        if (c.contains("prob.found.req") || c.contains("loss.of.precision") || c.contains("cant.apply.symbol")) {
            return "type";
        }
        if (c.contains("non-static") || c.contains("does.not.override") || c.contains("abstract")
                || c.contains("report.access")) {
            return "oop";
        }
        return "type";
    }

    private static List<DiagnosticModel.DiagnosticItem> markCascading(List<DiagnosticModel.DiagnosticItem> items) {
        Map<String, DiagnosticModel.DiagnosticItem> firstSyntaxByFile = new HashMap<>();
        for (DiagnosticModel.DiagnosticItem d : items) {
            if ("error".equals(d.severity()) && "syntax".equals(d.category())) {
                firstSyntaxByFile.merge(d.file(), d, (a, b) -> a.startLine() <= b.startLine() ? a : b);
            }
        }
        if (firstSyntaxByFile.isEmpty()) return items;
        List<DiagnosticModel.DiagnosticItem> out = new ArrayList<>(items.size());
        for (DiagnosticModel.DiagnosticItem d : items) {
            DiagnosticModel.DiagnosticItem root = firstSyntaxByFile.get(d.file());
            if (root != null && !root.id().equals(d.id()) && d.startLine() > root.startLine()
                    && ("error".equals(d.severity()))
                    && (d.code().contains("cant.resolve") || d.code().contains("illegal.start")
                    || d.code().contains("premature.eof") || d.code().contains("expected"))) {
                out.add(new DiagnosticModel.DiagnosticItem(
                        d.id(), d.source(), d.code(), d.severity(), d.category(),
                        d.file(), d.startLine(), d.startCol(), d.endLine(), d.endCol(),
                        d.startOffset(), d.endOffset(),
                        d.message(),
                        d.plain() + " (May disappear after fixing the syntax error on line " + root.startLine() + ".)",
                        d.hint(), d.docVersion(), true, root.id(), d.fingerprint()
                ));
            } else {
                out.add(d);
            }
        }
        return out;
    }

    private void collectQualityDiagnostics(
            Map<String, CompilationUnitTree> treeMap,
            Map<String, String> sources,
            Trees javacTrees,
            Elements elements,
            Types types,
            long version,
            AnalysisOptions options,
            List<DiagnosticModel.DiagnosticItem> out,
            Set<String> seen
    ) {
        if (javacTrees == null || elements == null || types == null) return;
        SourcePositions pos = javacTrees.getSourcePositions();

        for (Map.Entry<String, CompilationUnitTree> entry : treeMap.entrySet()) {
            String rel = entry.getKey();
            CompilationUnitTree cu = entry.getValue();
            String content = sources.getOrDefault(rel, "");

            // Track referenced simple names and static names for unused-import analysis.
            Set<String> referencedNames = new HashSet<>();
            new TreePathScanner<Void, Void>() {
                @Override
                public Void visitIdentifier(IdentifierTree node, Void unused) {
                    referencedNames.add(node.getName().toString());
                    return super.visitIdentifier(node, unused);
                }

                @Override
                public Void visitImport(ImportTree node, Void unused) {
                    // Do not count the import statement itself as a usage.
                    return null;
                }

                @Override
                public Void visitBinary(BinaryTree node, Void unused) {
                    if (options.includeQualityLints()
                            && (node.getKind() == Tree.Kind.EQUAL_TO || node.getKind() == Tree.Kind.NOT_EQUAL_TO)) {
                        TypeMirror left = javacTrees.getTypeMirror(new TreePath(getCurrentPath(), node.getLeftOperand()));
                        TypeMirror right = javacTrees.getTypeMirror(new TreePath(getCurrentPath(), node.getRightOperand()));
                        if (isStringType(left) && isStringType(right)
                                && node.getLeftOperand().getKind() != Tree.Kind.NULL_LITERAL
                                && node.getRightOperand().getKind() != Tree.Kind.NULL_LITERAL) {
                            addAstDiag(cu, pos, content, rel, node, version,
                                    "lark.string.eq", "warning", "quality",
                                    "Comparing Strings with == checks reference identity rather than text equality",
                                    "Comparing Strings with `==` checks if they are the same object, not whether their text matches.",
                                    "Use `Objects.equals(a, b)` or `a.equals(b)` to compare text.",
                                    out, seen);
                        }
                    }
                    return super.visitBinary(node, unused);
                }

                @Override
                public Void visitIf(IfTree node, Void unused) {
                    if (options.includeQualityLints() && node.getThenStatement() instanceof EmptyStatementTree) {
                        addAstDiag(cu, pos, content, rel, node, version,
                                "lark.empty.control", "warning", "quality",
                                "Empty statement (;) right after if condition",
                                "There is a semicolon `;` right after `if (...)`, so the `if` does nothing.",
                                "Remove the stray `;` or wrap the body in `{ ... }`.",
                                out, seen);
                    }
                    return super.visitIf(node, unused);
                }

                @Override
                public Void visitForLoop(ForLoopTree node, Void unused) {
                    if (options.includeQualityLints() && node.getStatement() instanceof EmptyStatementTree) {
                        addAstDiag(cu, pos, content, rel, node, version,
                                "lark.empty.control", "warning", "quality",
                                "Empty statement (;) right after for loop",
                                "There is a semicolon `;` right after `for (...)`, so the loop body is empty.",
                                "Remove the stray `;` or wrap the loop body in `{ ... }`.",
                                out, seen);
                    }
                    return super.visitForLoop(node, unused);
                }

                @Override
                public Void visitWhileLoop(WhileLoopTree node, Void unused) {
                    if (options.includeQualityLints() && node.getStatement() instanceof EmptyStatementTree) {
                        addAstDiag(cu, pos, content, rel, node, version,
                                "lark.empty.control", "warning", "quality",
                                "Empty statement (;) right after while loop",
                                "There is a semicolon `;` right after `while (...)`, so the loop body is empty.",
                                "Remove the stray `;` or wrap the loop body in `{ ... }`.",
                                out, seen);
                    }
                    return super.visitWhileLoop(node, unused);
                }

                @Override
                public Void visitMethod(MethodTree node, Void unused) {
                    if (options.includeQualityLints() && node.getReturnType() != null && !hasOverrideAnnotation(node)) {
                        Element el = javacTrees.getElement(getCurrentPath());
                        if (el instanceof ExecutableElement exec && !exec.getModifiers().contains(Modifier.STATIC)
                                && !exec.getModifiers().contains(Modifier.PRIVATE)) {
                            Element encl = exec.getEnclosingElement();
                            if (encl instanceof TypeElement typeEl && overridesAnySuperMethod(exec, typeEl, elements)) {
                                addAstDiag(cu, pos, content, rel, node, version,
                                        "lark.missing.override", "suggestion", "oop",
                                        "Method `" + node.getName() + "` overrides a superclass/interface method without @Override",
                                        "`" + node.getName() + "` overrides a parent method, so adding `@Override` helps Java catch signature typos.",
                                        "Add `@Override` above this method.",
                                        out, seen);
                            }
                        }
                    }
                    return super.visitMethod(node, unused);
                }

                @Override
                public Void visitTypeCast(TypeCastTree node, Void unused) {
                    if (options.includeQualityLints()) {
                        TypeMirror target = javacTrees.getTypeMirror(new TreePath(getCurrentPath(), node.getType()));
                        TypeMirror expr = javacTrees.getTypeMirror(new TreePath(getCurrentPath(), node.getExpression()));
                        if (target != null && expr != null
                                && target.getKind() != javax.lang.model.type.TypeKind.ERROR
                                && expr.getKind() != javax.lang.model.type.TypeKind.ERROR
                                && types.isSameType(target, expr)) {
                            addAstDiag(cu, pos, content, rel, node, version,
                                    "lark.redundant.cast", "suggestion", "quality",
                                    "Redundant cast to `" + target + "`",
                                    "This expression is already of type `" + target + "`, so the cast is unnecessary.",
                                    "Remove the redundant cast.",
                                    out, seen);
                        }
                    }
                    return super.visitTypeCast(node, unused);
                }
            }.scan(cu, null);

            if (options.includeUnusedImports()) {
                Set<String> seenImports = new HashSet<>();
                for (ImportTree imp : cu.getImports()) {
                    String qName = imp.getQualifiedIdentifier().toString();
                    String key = (imp.isStatic() ? "static:" : "") + qName;
                    if (!seenImports.add(key)) {
                        addAstDiag(cu, pos, content, rel, imp, version,
                                "lark.duplicate.import", "warning", "import",
                                "Duplicate import `" + qName + "`",
                                "The import `" + qName + "` is listed more than once.",
                                "Remove the duplicate import.",
                                out, seen);
                        continue;
                    }
                    if (qName.endsWith(".*")) continue;
                    int dot = qName.lastIndexOf('.');
                    String simple = dot >= 0 ? qName.substring(dot + 1) : qName;
                    boolean used = referencedNames.contains(simple) || content.contains("{@link " + simple) || content.contains("@see " + simple);
                    if (!used) {
                        addAstDiag(cu, pos, content, rel, imp, version,
                                "lark.unused.import", "warning", "import",
                                "Unused import `" + qName + "`",
                                "`" + qName + "` is imported but never used in this file.",
                                "Remove the unused import.",
                                out, seen);
                    }
                }
            }
        }
    }

    private static boolean isStringType(TypeMirror t) {
        return t != null && "java.lang.String".equals(t.toString());
    }

    private static boolean hasOverrideAnnotation(MethodTree node) {
        for (var ann : node.getModifiers().getAnnotations()) {
            String s = ann.getAnnotationType().toString();
            if ("Override".equals(s) || "java.lang.Override".equals(s)) return true;
        }
        return false;
    }

    private static boolean overridesAnySuperMethod(ExecutableElement method, TypeElement owner, Elements elements) {
        List<TypeElement> supers = new ArrayList<>();
        collectSupers(owner, supers, new HashSet<>());
        for (TypeElement sup : supers) {
            for (Element member : sup.getEnclosedElements()) {
                if (member.getKind() == ElementKind.METHOD && elements.overrides(method, (ExecutableElement) member, owner)) {
                    return true;
                }
            }
        }
        return false;
    }

    private static void collectSupers(TypeElement type, List<TypeElement> out, Set<String> seen) {
        TypeMirror sup = type.getSuperclass();
        if (sup instanceof javax.lang.model.type.DeclaredType dt && dt.asElement() instanceof TypeElement te) {
            if (seen.add(te.getQualifiedName().toString())) {
                out.add(te);
                collectSupers(te, out, seen);
            }
        }
        for (TypeMirror iface : type.getInterfaces()) {
            if (iface instanceof javax.lang.model.type.DeclaredType dt && dt.asElement() instanceof TypeElement te) {
                if (seen.add(te.getQualifiedName().toString())) {
                    out.add(te);
                    collectSupers(te, out, seen);
                }
            }
        }
    }

    private static void addAstDiag(
            CompilationUnitTree cu,
            SourcePositions pos,
            String content,
            String rel,
            Tree node,
            long version,
            String code,
            String severity,
            String category,
            String msg,
            String plain,
            String hint,
            List<DiagnosticModel.DiagnosticItem> out,
            Set<String> seen
    ) {
        int startOff = (int) Math.max(0, pos.getStartPosition(cu, node));
        int endOff = (int) Math.max(startOff, pos.getEndPosition(cu, node));
        int[] startLC = DiagnosticModel.offsetToLineCol(content, startOff);
        int[] endLC = DiagnosticModel.offsetToLineCol(content, endOff);
        String key = rel + "|" + startLC[0] + "|" + startLC[1] + "|" + code + "|" + msg;
        if (!seen.add(key)) return;
        String lineCtx = DiagnosticModel.lineText(content, startLC[0]);
        String fp = DiagnosticModel.fingerprint(rel, code, lineCtx);
        String id = DiagnosticModel.fingerprint(rel + ":" + startLC[0] + ":" + startLC[1], code, msg);
        out.add(new DiagnosticModel.DiagnosticItem(
                id, "lark-lint", code, severity, category,
                rel, startLC[0], startLC[1], endLC[0], endLC[1],
                startOff, endOff, msg, plain, hint, version, false, null, fp
        ));
    }

    /** Lazy index of standard JDK classes by simple name for offline import resolution. */
    public List<String> findJdkTypesBySimpleName(String simpleName) {
        if (simpleName == null || simpleName.isBlank()) return List.of();
        Map<String, List<String>> index = jdkClassIndex;
        if (index == null) {
            index = buildJdkIndex();
            jdkClassIndex = index;
        }
        return index.getOrDefault(simpleName, List.of());
    }

    private static Map<String, List<String>> buildJdkIndex() {
        Map<String, List<String>> map = new HashMap<>();
        JavaCompiler compiler = ToolProvider.getSystemJavaCompiler();
        if (compiler == null) return map;
        List<String> commonPkgs = List.of(
                "java.util", "java.util.function", "java.util.stream", "java.util.concurrent",
                "java.util.regex", "java.io", "java.nio.file", "java.nio.charset",
                "java.math", "java.time", "java.time.format", "java.net", "java.net.http",
                "java.text", "java.awt", "javax.swing", "java.sql"
        );
        try (StandardJavaFileManager fm = compiler.getStandardFileManager(null, Locale.ROOT, StandardCharsets.UTF_8)) {
            for (Set<javax.tools.JavaFileManager.Location> group : fm.listLocationsForModules(StandardLocation.SYSTEM_MODULES)) {
                for (javax.tools.JavaFileManager.Location modLoc : group) {
                    for (String pkg : commonPkgs) {
                        try {
                            for (JavaFileObject fo : fm.list(modLoc, pkg, Set.of(JavaFileObject.Kind.CLASS), false)) {
                                String bin = fm.inferBinaryName(modLoc, fo);
                                if (bin == null || bin.contains("$")) continue;
                                int dot = bin.lastIndexOf('.');
                                String simple = dot >= 0 ? bin.substring(dot + 1) : bin;
                                map.computeIfAbsent(simple, k -> new ArrayList<>());
                                List<String> list = map.get(simple);
                                if (!list.contains(bin)) list.add(bin);
                            }
                        } catch (Exception ignored) {
                            // Continue other packages.
                        }
                    }
                }
            }
        } catch (IOException ignored) {
            // Return partial index.
        }
        // Prioritize java.util.* first when ambiguous (e.g. java.util.List before java.awt.List).
        for (List<String> list : map.values()) {
            list.sort((a, b) -> {
                int pa = a.startsWith("java.util.") ? 0 : a.startsWith("java.io.") || a.startsWith("java.nio.") ? 1 : 2;
                int pb = b.startsWith("java.util.") ? 0 : b.startsWith("java.io.") || b.startsWith("java.nio.") ? 1 : 2;
                return pa != pb ? Integer.compare(pa, pb) : a.compareTo(b);
            });
        }
        return Collections.unmodifiableMap(map);
    }
}
