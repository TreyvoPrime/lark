package lark.intel;

import com.sun.source.tree.ClassTree;
import com.sun.source.tree.CompilationUnitTree;
import com.sun.source.tree.IdentifierTree;
import com.sun.source.tree.MethodTree;
import com.sun.source.tree.ModifiersTree;
import com.sun.source.tree.Tree;
import com.sun.source.tree.VariableTree;
import com.sun.source.util.SourcePositions;
import com.sun.source.util.TreePath;
import com.sun.source.util.TreePathScanner;

import javax.lang.model.element.Modifier;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * OOP Quick Fixes: static context resolution and @Override annotation.
 */
public final class OopFixProvider implements FixProvider {
    private static final Pattern NON_STATIC = Pattern.compile(
            "non-static\\s+(variable|method)\\s+([A-Za-z_][\\w$]*)",
            Pattern.CASE_INSENSITIVE
    );

    @Override
    public void provide(JavaEngine.AnalysisSnapshot snap, DiagnosticModel.DiagnosticItem diag, List<DiagnosticModel.CodeAction> out) {
        String code = diag.code() == null ? "" : diag.code();
        String msg = diag.message() == null ? "" : diag.message();

        if ("lark.missing.override".equals(code)) {
            provideMissingOverride(snap, diag, out);
        } else if (code.contains("non-static.cant.be.ref") || NON_STATIC.matcher(msg).find()) {
            provideStaticContext(snap, diag, msg, out);
        } else if (code.contains("cant.assign.val.to.final.var") || msg.toLowerCase().contains("cannot assign a value to final variable")) {
            provideRemoveFinal(snap, diag, msg, out);
        } else if (code.contains("cant.resolve")) {
            provideTypoFix(snap, diag, msg, out);
        }
    }

    private static void provideMissingOverride(
            JavaEngine.AnalysisSnapshot snap,
            DiagnosticModel.DiagnosticItem diag,
            List<DiagnosticModel.CodeAction> out
    ) {
        MethodTree method = FixContext.enclosingMethod(snap, diag);
        if (method == null || snap.javacTrees == null) return;
        CompilationUnitTree cu = snap.trees.get(diag.file());
        String source = snap.sources.get(diag.file());
        if (cu == null || source == null) return;

        SourcePositions pos = snap.javacTrees.getSourcePositions();
        int mStart = (int) pos.getStartPosition(cu, method);
        if (mStart < 0) return;
        int[] lc = DiagnosticModel.offsetToLineCol(source, mStart);
        String indent = FixContext.lineIndent(source, lc[0]);
        String eol = DiagnosticModel.lineEnding(source);

        List<DiagnosticModel.TextEdit> edits = List.of(
                new DiagnosticModel.TextEdit(diag.file(), lc[0], 1, lc[0], 1, indent + "@Override" + eol)
        );
        out.add(new DiagnosticModel.CodeAction(
                FixContext.actionId("missing-override", diag.id(), method.getName().toString()),
                diag.id(),
                "Add `@Override` annotation",
                "Adds `@Override` above `" + method.getName() + "`.",
                "Compiler verifies this method matches a superclass or interface signature.",
                "safe",
                edits,
                false, false, 0, 0, "",
                DiagnosticModel.buildDiffPreview(snap.sources, edits),
                List.of(diag.file())
        ));
    }

    private static void provideStaticContext(
            JavaEngine.AnalysisSnapshot snap,
            DiagnosticModel.DiagnosticItem diag,
            String msg,
            List<DiagnosticModel.CodeAction> out
    ) {
        Matcher m = NON_STATIC.matcher(msg);
        if (!m.find() || snap.javacTrees == null) return;
        String kind = m.group(1).toLowerCase();
        String memberName = m.group(2);

        CompilationUnitTree cu = snap.trees.get(diag.file());
        String source = snap.sources.get(diag.file());
        ClassTree owner = FixContext.enclosingClass(snap, diag);
        if (cu == null || source == null || owner == null) return;
        SourcePositions pos = snap.javacTrees.getSourcePositions();

        // Find the exact class-level member declaration (never local variables or parameters).
        Tree targetMember = null;
        ModifiersTree mods = null;
        for (Tree member : owner.getMembers()) {
            if ("variable".equals(kind) && member instanceof VariableTree vt && memberName.equals(vt.getName().toString())) {
                targetMember = vt;
                mods = vt.getModifiers();
                break;
            }
            if ("method".equals(kind) && member instanceof MethodTree mt && memberName.equals(mt.getName().toString())) {
                targetMember = mt;
                mods = mt.getModifiers();
                break;
            }
        }
        if (targetMember == null || mods == null || mods.getFlags().contains(Modifier.STATIC)) return;

        int modStart = (int) pos.getStartPosition(cu, mods);
        int memStart = (int) pos.getStartPosition(cu, targetMember);
        int insertOff = modStart >= 0 ? modStart : memStart;
        if (insertOff < 0) return;

        // Check if inserting after visibility modifier or at start of declaration.
        int[] lc = DiagnosticModel.offsetToLineCol(source, insertOff);
        String declLine = DiagnosticModel.lineText(source, lc[0]);
        int col = lc[1];
        String afterVis = null;
        for (String vis : List.of("public ", "protected ", "private ")) {
            int idx = declLine.indexOf(vis);
            if (idx >= 0) {
                col = idx + vis.length() + 1;
                afterVis = vis;
                break;
            }
        }
        String insertText = afterVis != null ? "static " : "static ";
        List<DiagnosticModel.TextEdit> staticEdits = List.of(
                new DiagnosticModel.TextEdit(diag.file(), lc[0], col, lc[0], col, insertText)
        );
        out.add(new DiagnosticModel.CodeAction(
                FixContext.actionId("make-static", diag.id(), memberName),
                diag.id(),
                "Make `" + memberName + "` `static`",
                "Adds the `static` modifier to the class " + kind + " `" + memberName + "`.",
                "Shares `" + memberName + "` across all instances of `" + owner.getSimpleName() + "` rather than per object.",
                "review",
                staticEdits,
                false, false, 0, 0, "",
                DiagnosticModel.buildDiffPreview(snap.sources, staticEdits),
                List.of(diag.file())
        ));

        // Alternative: access via a new instance if owner has a simple name and isn't anonymous.
        String className = owner.getSimpleName().toString();
        if (!className.isEmpty()) {
            TreePath callPath = FixContext.pathAt(snap, diag);
            if (callPath != null && callPath.getLeaf() instanceof IdentifierTree idTree) {
                int idStart = (int) pos.getStartPosition(cu, idTree);
                if (idStart >= 0) {
                    int[] idLC = DiagnosticModel.offsetToLineCol(source, idStart);
                    List<DiagnosticModel.TextEdit> instEdits = List.of(
                            new DiagnosticModel.TextEdit(diag.file(), idLC[0], idLC[1], idLC[0], idLC[1],
                                    "new " + className + "().")
                    );
                    out.add(new DiagnosticModel.CodeAction(
                            FixContext.actionId("access-via-instance", diag.id(), memberName),
                            diag.id(),
                            "Access via `new " + className + "()." + memberName + "`",
                            "Creates a `" + className + "` object to access instance " + kind + " `" + memberName + "`.",
                            "Keeps `" + memberName + "` as an instance " + kind + " instead of making it static.",
                            "review",
                            instEdits,
                            false, false, 0, 0, "",
                            DiagnosticModel.buildDiffPreview(snap.sources, instEdits),
                            List.of(diag.file())
                    ));
                }
            }
        }
    }

    private static void provideRemoveFinal(
            JavaEngine.AnalysisSnapshot snap,
            DiagnosticModel.DiagnosticItem diag,
            String msg,
            List<DiagnosticModel.CodeAction> out
    ) {
        Matcher m = Pattern.compile("final variable\\s+([A-Za-z_][\\w$]*)").matcher(msg);
        if (!m.find() || snap.javacTrees == null) return;
        String varName = m.group(1);
        CompilationUnitTree cu = snap.trees.get(diag.file());
        String source = snap.sources.get(diag.file());
        if (cu == null || source == null) return;
        SourcePositions pos = snap.javacTrees.getSourcePositions();

        final VariableTree[] target = { null };
        new TreePathScanner<Void, Void>() {
            @Override
            public Void visitVariable(VariableTree node, Void unused) {
                if (target[0] == null && varName.equals(node.getName().toString())
                        && node.getModifiers().getFlags().contains(Modifier.FINAL)) {
                    target[0] = node;
                }
                return super.visitVariable(node, unused);
            }
        }.scan(cu, null);
        if (target[0] == null) return;
        int mStart = (int) pos.getStartPosition(cu, target[0].getModifiers());
        int mEnd = (int) pos.getEndPosition(cu, target[0].getModifiers());
        if (mStart < 0 || mEnd <= mStart) return;
        String modText = source.substring(mStart, mEnd);
        int idx = modText.indexOf("final");
        if (idx < 0) return;
        int delStart = mStart + idx;
        int delEnd = delStart + "final".length();
        while (delEnd < source.length() && source.charAt(delEnd) == ' ') delEnd++;
        int[] sLC = DiagnosticModel.offsetToLineCol(source, delStart);
        int[] eLC = DiagnosticModel.offsetToLineCol(source, delEnd);
        List<DiagnosticModel.TextEdit> edits = List.of(
                new DiagnosticModel.TextEdit(diag.file(), sLC[0], sLC[1], eLC[0], eLC[1], "")
        );
        out.add(new DiagnosticModel.CodeAction(
                FixContext.actionId("remove-final", diag.id(), varName),
                diag.id(),
                "Remove `final` modifier from `" + varName + "`",
                "Allows `" + varName + "` to be reassigned.",
                "`" + varName + "` will no longer be constant.",
                "review",
                edits,
                false, false, 0, 0, "",
                DiagnosticModel.buildDiffPreview(snap.sources, edits),
                List.of(diag.file())
        ));
    }

    private static void provideTypoFix(
            JavaEngine.AnalysisSnapshot snap,
            DiagnosticModel.DiagnosticItem diag,
            String msg,
            List<DiagnosticModel.CodeAction> out
    ) {
        Matcher m = Pattern.compile("symbol:\\s*(variable|method)\\s+([A-Za-z_][\\w$]*)").matcher(msg);
        if (!m.find() || snap.javacTrees == null) return;
        String kind = m.group(1);
        String badName = m.group(2);
        CompilationUnitTree cu = snap.trees.get(diag.file());
        String source = snap.sources.get(diag.file());
        ClassTree owner = FixContext.enclosingClass(snap, diag);
        MethodTree method = FixContext.enclosingMethod(snap, diag);
        if (cu == null || source == null || owner == null) return;

        java.util.Set<String> candidates = new java.util.LinkedHashSet<>();
        for (Tree mem : owner.getMembers()) {
            if ("variable".equals(kind) && mem instanceof VariableTree vt) candidates.add(vt.getName().toString());
            if ("method".equals(kind) && mem instanceof MethodTree mt) candidates.add(mt.getName().toString());
        }
        if ("variable".equals(kind) && method != null) {
            TreePath mp = snap.javacTrees.getPath(cu, method);
            if (mp != null) {
                new TreePathScanner<Void, Void>() {
                    @Override
                    public Void visitVariable(VariableTree node, Void unused) {
                        candidates.add(node.getName().toString());
                        return super.visitVariable(node, unused);
                    }
                }.scan(mp, null);
            }
        }

        SourcePositions pos = snap.javacTrees.getSourcePositions();
        TreePath path = FixContext.pathAt(snap, diag);
        if (path == null) return;
        int off = (int) pos.getStartPosition(cu, path.getLeaf());
        if (off < 0) return;
        String line = DiagnosticModel.lineText(source, diag.startLine());
        int colIdx = Math.max(0, diag.startCol() - 1);
        if (!line.regionMatches(colIdx, badName, 0, badName.length())) {
            int found = line.indexOf(badName);
            if (found < 0) return;
            colIdx = found;
        }

        for (String cand : candidates) {
            if (cand.equals(badName)) continue;
            if (editDistance(badName, cand) <= 2) {
                List<DiagnosticModel.TextEdit> edits = List.of(
                        new DiagnosticModel.TextEdit(diag.file(), diag.startLine(), colIdx + 1,
                                diag.startLine(), colIdx + 1 + badName.length(), cand)
                );
                out.add(new DiagnosticModel.CodeAction(
                        FixContext.actionId("fix-typo", diag.id(), cand),
                        diag.id(),
                        "Change `" + badName + "` to `" + cand + "`",
                        "Replaces misspelled " + kind + " `" + badName + "` with `" + cand + "`.",
                        "Uses existing `" + cand + "` in scope.",
                        "review",
                        edits,
                        false, false, 0, 0, "",
                        DiagnosticModel.buildDiffPreview(snap.sources, edits),
                        List.of(diag.file())
                ));
            }
        }
    }

    private static int editDistance(String a, String b) {
        int[][] dp = new int[a.length() + 1][b.length() + 1];
        for (int i = 0; i <= a.length(); i++) dp[i][0] = i;
        for (int j = 0; j <= b.length(); j++) dp[0][j] = j;
        for (int i = 1; i <= a.length(); i++) {
            for (int j = 1; j <= b.length(); j++) {
                int cost = Character.toLowerCase(a.charAt(i - 1)) == Character.toLowerCase(b.charAt(j - 1)) ? 0 : 1;
                dp[i][j] = Math.min(Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1), dp[i - 1][j - 1] + cost);
            }
        }
        return dp[a.length()][b.length()];
    }
}
