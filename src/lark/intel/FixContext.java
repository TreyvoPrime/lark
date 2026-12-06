package lark.intel;

import com.sun.source.tree.ClassTree;
import com.sun.source.tree.CompilationUnitTree;
import com.sun.source.tree.ImportTree;
import com.sun.source.tree.MethodTree;
import com.sun.source.tree.StatementTree;
import com.sun.source.tree.Tree;
import com.sun.source.util.SourcePositions;
import com.sun.source.util.TreePath;
import com.sun.source.util.TreePathScanner;

import java.util.ArrayList;
import java.util.List;

/**
 * Shared AST, position, indentation, and import-insertion helpers for FixProviders.
 */
public final class FixContext {
    private FixContext() {}

    /** Find the deepest TreePath covering the diagnostic's startOffset. */
    public static TreePath pathAt(JavaEngine.AnalysisSnapshot snap, DiagnosticModel.DiagnosticItem diag) {
        if (snap == null || snap.javacTrees == null || diag == null) return null;
        CompilationUnitTree cu = snap.trees.get(diag.file());
        if (cu == null) return null;
        SourcePositions pos = snap.javacTrees.getSourcePositions();
        int target = Math.max(0, diag.startOffset());
        final TreePath[] best = { new TreePath(cu) };
        final long[] bestSpan = { Long.MAX_VALUE };

        new TreePathScanner<Void, Void>() {
            @Override
            public Void scan(Tree tree, Void unused) {
                if (tree == null) return null;
                long s = pos.getStartPosition(cu, tree);
                long e = pos.getEndPosition(cu, tree);
                if (s >= 0 && e >= s && target >= s && target <= e) {
                    long span = e - s;
                    if (span <= bestSpan[0]) {
                        bestSpan[0] = span;
                        best[0] = new TreePath(getCurrentPath(), tree);
                    }
                }
                return super.scan(tree, unused);
            }
        }.scan(cu, null);
        return best[0];
    }

    /** Find the enclosing MethodTree for a diagnostic, or null if outside a method. */
    public static MethodTree enclosingMethod(JavaEngine.AnalysisSnapshot snap, DiagnosticModel.DiagnosticItem diag) {
        TreePath p = pathAt(snap, diag);
        if (p == null) return null;
        for (TreePath cur = p; cur != null; cur = cur.getParentPath()) {
            if (cur.getLeaf() instanceof MethodTree mt) return mt;
        }
        return null;
    }

    /** Find the enclosing ClassTree for a diagnostic. */
    public static ClassTree enclosingClass(JavaEngine.AnalysisSnapshot snap, DiagnosticModel.DiagnosticItem diag) {
        TreePath p = pathAt(snap, diag);
        if (p == null) return null;
        for (TreePath cur = p; cur != null; cur = cur.getParentPath()) {
            if (cur.getLeaf() instanceof ClassTree ct) return ct;
        }
        return null;
    }

    /** Find the enclosing StatementTree for a diagnostic. */
    public static StatementTree enclosingStatement(JavaEngine.AnalysisSnapshot snap, DiagnosticModel.DiagnosticItem diag) {
        TreePath p = pathAt(snap, diag);
        if (p == null) return null;
        for (TreePath cur = p; cur != null; cur = cur.getParentPath()) {
            if (cur.getLeaf() instanceof StatementTree st) return st;
        }
        return null;
    }

    /** Leading whitespace of 1-based line. */
    public static String lineIndent(String source, int line1) {
        String line = DiagnosticModel.lineText(source, line1);
        int i = 0;
        while (i < line.length() && (line.charAt(i) == ' ' || line.charAt(i) == '\t')) i++;
        return line.substring(0, i);
    }

    /** Check if a file already imports the given fully-qualified name (explicitly or via wildcard). */
    public static boolean hasImport(CompilationUnitTree cu, String fqName) {
        if (cu == null || fqName == null) return false;
        if (fqName.startsWith("java.lang.") && fqName.indexOf('.', "java.lang.".length()) < 0) return true;
        int dot = fqName.lastIndexOf('.');
        String pkg = dot > 0 ? fqName.substring(0, dot) : "";
        for (ImportTree imp : cu.getImports()) {
            if (imp.isStatic()) continue;
            String q = imp.getQualifiedIdentifier().toString();
            if (q.equals(fqName) || (!pkg.isEmpty() && q.equals(pkg + ".*"))) return true;
        }
        return false;
    }

    /** Create a TextEdit that inserts `import fqName;` at the proper sorted spot in the file. */
    public static DiagnosticModel.TextEdit insertImportEdit(
            JavaEngine.AnalysisSnapshot snap,
            String file,
            String fqName
    ) {
        if (snap == null || fqName == null || fqName.isBlank()) return null;
        CompilationUnitTree cu = snap.trees.get(file);
        if (hasImport(cu, fqName)) return null;
        String source = snap.sources.getOrDefault(file, "");
        String eol = DiagnosticModel.lineEnding(source);
        SourcePositions pos = snap.javacTrees != null ? snap.javacTrees.getSourcePositions() : null;

        if (cu != null && pos != null && !cu.getImports().isEmpty()) {
            ImportTree lastImp = cu.getImports().get(cu.getImports().size() - 1);
            // Insert alphabetically if possible, otherwise after last import.
            for (ImportTree imp : cu.getImports()) {
                if (imp.isStatic()) continue;
                String existing = imp.getQualifiedIdentifier().toString();
                if (fqName.compareTo(existing) < 0) {
                    int off = (int) pos.getStartPosition(cu, imp);
                    int[] lc = DiagnosticModel.offsetToLineCol(source, off);
                    return new DiagnosticModel.TextEdit(file, lc[0], 1, lc[0], 1, "import " + fqName + ";" + eol);
                }
            }
            int endOff = (int) pos.getEndPosition(cu, lastImp);
            int[] lc = DiagnosticModel.offsetToLineCol(source, endOff);
            return new DiagnosticModel.TextEdit(file, lc[0], lc[1], lc[0], lc[1], eol + "import " + fqName + ";");
        }

        if (cu != null && cu.getPackage() != null && pos != null) {
            int endOff = (int) pos.getEndPosition(cu, cu.getPackage());
            int[] lc = DiagnosticModel.offsetToLineCol(source, endOff);
            return new DiagnosticModel.TextEdit(file, lc[0], lc[1], lc[0], lc[1], eol + eol + "import " + fqName + ";");
        }

        // No package or imports: insert before first non-comment/non-blank line.
        String[] lines = source.split("\r?\n", -1);
        int insertLine = 1;
        boolean inBlock = false;
        for (int i = 0; i < lines.length; i++) {
            String t = lines[i].trim();
            if (inBlock) {
                if (t.contains("*/")) inBlock = false;
                insertLine = i + 2;
                continue;
            }
            if (t.isEmpty() || t.startsWith("//")) {
                insertLine = i + 2;
                continue;
            }
            if (t.startsWith("/*")) {
                if (!t.contains("*/")) inBlock = true;
                insertLine = i + 2;
                continue;
            }
            insertLine = i + 1;
            break;
        }
        return new DiagnosticModel.TextEdit(file, insertLine, 1, insertLine, 1, "import " + fqName + ";" + eol + eol);
    }

    /** Create an action id safely. */
    public static String actionId(String prefix, String diagId, String suffix) {
        return prefix + ":" + diagId + (suffix == null || suffix.isEmpty() ? "" : ":" + suffix);
    }

    /** Collect distinct affected files from a list of TextEdits. */
    public static List<String> affectedFiles(List<DiagnosticModel.TextEdit> edits) {
        List<String> files = new ArrayList<>();
        for (DiagnosticModel.TextEdit e : edits) {
            if (!files.contains(e.file())) files.add(e.file());
        }
        return files;
    }
}
