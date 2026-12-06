package lark.intel;

import com.sun.source.tree.ClassTree;
import com.sun.source.tree.CompilationUnitTree;
import com.sun.source.tree.ImportTree;
import com.sun.source.tree.Tree;
import com.sun.source.util.SourcePositions;
import com.sun.source.util.TreePath;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Import-related Quick Fixes: add missing import (with disambiguation), remove unused/duplicate import.
 */
public final class ImportFixProvider implements FixProvider {
    private static final Pattern SYMBOL_CLASS = Pattern.compile(
            "symbol:\\s*(?:class|interface|enum|record|variable(?=\\s+(?-i:[A-Z])))\\s+([A-Za-z_][\\w$]*)",
            Pattern.CASE_INSENSITIVE
    );

    @Override
    public void provide(JavaEngine.AnalysisSnapshot snap, DiagnosticModel.DiagnosticItem diag, List<DiagnosticModel.CodeAction> out) {
        String code = diag.code() == null ? "" : diag.code();
        if ("lark.unused.import".equals(code) || "lark.duplicate.import".equals(code)) {
            provideRemoveImport(snap, diag, out);
            return;
        }
        if (code.contains("cant.resolve")) {
            Matcher m = SYMBOL_CLASS.matcher(diag.message() == null ? "" : diag.message());
            if (m.find()) {
                provideAddImport(snap, diag, m.group(1), out);
            }
        }
    }

    private static void provideAddImport(
            JavaEngine.AnalysisSnapshot snap,
            DiagnosticModel.DiagnosticItem diag,
            String simpleName,
            List<DiagnosticModel.CodeAction> out
    ) {
        Set<String> candidates = new LinkedHashSet<>();

        // 1. Project types
        for (Map.Entry<String, CompilationUnitTree> entry : snap.trees.entrySet()) {
            CompilationUnitTree cu = entry.getValue();
            if (cu == null) continue;
            String pkg = cu.getPackageName() == null ? "" : cu.getPackageName().toString();
            for (Tree decl : cu.getTypeDecls()) {
                if (decl instanceof ClassTree ct && simpleName.equals(ct.getSimpleName().toString())) {
                    if (!pkg.isEmpty()) candidates.add(pkg + "." + simpleName);
                }
            }
        }

        // 2. Standard JDK types
        candidates.addAll(JavaEngine.get().findJdkTypesBySimpleName(simpleName));

        if (candidates.isEmpty()) return;
        boolean ambiguous = candidates.size() > 1;
        int limit = 8;
        int count = 0;
        for (String fqName : candidates) {
            if (count++ >= limit) break;
            DiagnosticModel.TextEdit edit = FixContext.insertImportEdit(snap, diag.file(), fqName);
            if (edit == null) continue;
            List<DiagnosticModel.TextEdit> edits = List.of(edit);
            String safety = ambiguous ? "review" : "safe";
            String desc = ambiguous
                    ? "Multiple classes named `" + simpleName + "` exist. Select `" + fqName + "` if this is the intended package."
                    : "Adds `import " + fqName + ";` at the top of `" + diag.file() + "`.";
            out.add(new DiagnosticModel.CodeAction(
                    FixContext.actionId("add-import", diag.id(), fqName),
                    diag.id(),
                    "Import " + fqName,
                    desc,
                    "Resolves `" + simpleName + "` to `" + fqName + "`.",
                    safety,
                    edits,
                    false, false, 0, 0, "",
                    DiagnosticModel.buildDiffPreview(snap.sources, edits),
                    List.of(diag.file())
            ));
        }
    }

    private static void provideRemoveImport(
            JavaEngine.AnalysisSnapshot snap,
            DiagnosticModel.DiagnosticItem diag,
            List<DiagnosticModel.CodeAction> out
    ) {
        TreePath path = FixContext.pathAt(snap, diag);
        if (path == null || snap.javacTrees == null) return;
        ImportTree imp = null;
        for (TreePath cur = path; cur != null; cur = cur.getParentPath()) {
            if (cur.getLeaf() instanceof ImportTree it) {
                imp = it;
                break;
            }
        }
        if (imp == null) return;
        CompilationUnitTree cu = snap.trees.get(diag.file());
        String source = snap.sources.get(diag.file());
        if (cu == null || source == null) return;

        SourcePositions pos = snap.javacTrees.getSourcePositions();
        String[] lines = source.split("\r?\n", -1);
        String qName = imp.getQualifiedIdentifier().toString();
        boolean isDuplicateOnly = "lark.duplicate.import".equals(diag.code());

        List<ImportTree> toRemove = new ArrayList<>();
        if (isDuplicateOnly) {
            toRemove.add(imp);
        } else {
            // For unused import, remove all matching unused occurrences (including duplicates of it).
            for (ImportTree candidate : cu.getImports()) {
                if (candidate.isStatic() == imp.isStatic()
                        && qName.equals(candidate.getQualifiedIdentifier().toString())) {
                    toRemove.add(candidate);
                }
            }
        }
        List<DiagnosticModel.TextEdit> edits = new ArrayList<>();
        for (ImportTree item : toRemove) {
            int sOff = (int) pos.getStartPosition(cu, item);
            int eOff = (int) pos.getEndPosition(cu, item);
            if (sOff < 0 || eOff <= sOff) continue;
            int[] sLC = DiagnosticModel.offsetToLineCol(source, sOff);
            int[] eLC = DiagnosticModel.offsetToLineCol(source, eOff);
            int endLine = eLC[0];
            int endCol = eLC[1];
            if (endLine < lines.length) {
                endLine = endLine + 1;
                endCol = 1;
            } else {
                endCol = lines[endLine - 1].length() + 1;
            }
            edits.add(new DiagnosticModel.TextEdit(diag.file(), sLC[0], 1, endLine, endCol, ""));
        }
        if (edits.isEmpty()) return;
        out.add(new DiagnosticModel.CodeAction(
                FixContext.actionId("remove-import", diag.id(), qName),
                diag.id(),
                "Remove " + (isDuplicateOnly ? "duplicate" : "unused") + " import `" + qName + "`",
                "Deletes the unnecessary import statement.",
                "No behavior change.",
                "safe",
                edits,
                false, false, 0, 0, "",
                DiagnosticModel.buildDiffPreview(snap.sources, edits),
                List.of(diag.file())
        ));
    }

    /** Organize imports for a file: remove duplicates & unused, sort alphabetically. */
    public static List<DiagnosticModel.TextEdit> organizeImportsEdits(JavaEngine.AnalysisSnapshot snap, String file) {
        if (snap == null || snap.trees == null || snap.javacTrees == null) return List.of();
        CompilationUnitTree cu = snap.trees.get(file);
        String source = snap.sources.get(file);
        if (cu == null || source == null || cu.getImports().isEmpty()) return List.of();

        Set<String> unused = new LinkedHashSet<>();
        for (DiagnosticModel.DiagnosticItem d : snap.diagnostics) {
            if (file.equals(d.file()) && "lark.unused.import".equals(d.code())) {
                unused.add(d.startLine() + "");
            }
        }

        SourcePositions pos = snap.javacTrees.getSourcePositions();
        List<String> keptNormal = new ArrayList<>();
        List<String> keptStatic = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();

        int blockStartOff = Integer.MAX_VALUE;
        int blockEndOff = 0;

        for (ImportTree imp : cu.getImports()) {
            int sOff = (int) pos.getStartPosition(cu, imp);
            int eOff = (int) pos.getEndPosition(cu, imp);
            blockStartOff = Math.min(blockStartOff, sOff);
            blockEndOff = Math.max(blockEndOff, eOff);
            int[] sLC = DiagnosticModel.offsetToLineCol(source, sOff);
            if (unused.contains(String.valueOf(sLC[0]))) continue;
            String q = imp.getQualifiedIdentifier().toString();
            String key = (imp.isStatic() ? "static " : "") + q;
            if (!seen.add(key)) continue;
            if (imp.isStatic()) keptStatic.add("import static " + q + ";");
            else keptNormal.add("import " + q + ";");
        }

        keptNormal.sort(String::compareTo);
        keptStatic.sort(String::compareTo);

        String eol = DiagnosticModel.lineEnding(source);
        StringBuilder replacement = new StringBuilder();
        for (String s : keptNormal) {
            if (replacement.length() > 0) replacement.append(eol);
            replacement.append(s);
        }
        if (!keptNormal.isEmpty() && !keptStatic.isEmpty()) {
            replacement.append(eol);
        }
        for (String s : keptStatic) {
            if (replacement.length() > 0) replacement.append(eol);
            replacement.append(s);
        }

        int[] startLC = DiagnosticModel.offsetToLineCol(source, blockStartOff);
        int[] endLC = DiagnosticModel.offsetToLineCol(source, blockEndOff);
        return List.of(new DiagnosticModel.TextEdit(file, startLC[0], startLC[1], endLC[0], endLC[1], replacement.toString()));
    }
}
