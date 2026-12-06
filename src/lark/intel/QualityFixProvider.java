package lark.intel;

import com.sun.source.tree.BinaryTree;
import com.sun.source.tree.CompilationUnitTree;
import com.sun.source.tree.Tree;
import com.sun.source.util.SourcePositions;
import com.sun.source.util.TreePath;

import java.util.ArrayList;
import java.util.List;

/**
 * Code quality Quick Fixes: String == / != -> Objects.equals / .equals.
 */
public final class QualityFixProvider implements FixProvider {
    @Override
    public void provide(JavaEngine.AnalysisSnapshot snap, DiagnosticModel.DiagnosticItem diag, List<DiagnosticModel.CodeAction> out) {
        if (!"lark.string.eq".equals(diag.code())) return;
        if (snap.javacTrees == null) return;
        CompilationUnitTree cu = snap.trees.get(diag.file());
        String source = snap.sources.get(diag.file());
        if (cu == null || source == null) return;

        TreePath path = FixContext.pathAt(snap, diag);
        if (path == null) return;
        BinaryTree bin = null;
        for (TreePath cur = path; cur != null; cur = cur.getParentPath()) {
            if (cur.getLeaf() instanceof BinaryTree bt
                    && (bt.getKind() == Tree.Kind.EQUAL_TO || bt.getKind() == Tree.Kind.NOT_EQUAL_TO)) {
                bin = bt;
                break;
            }
        }
        if (bin == null) return;

        SourcePositions pos = snap.javacTrees.getSourcePositions();
        int bStart = (int) pos.getStartPosition(cu, bin);
        int bEnd = (int) pos.getEndPosition(cu, bin);
        int lStart = (int) pos.getStartPosition(cu, bin.getLeftOperand());
        int lEnd = (int) pos.getEndPosition(cu, bin.getLeftOperand());
        int rStart = (int) pos.getStartPosition(cu, bin.getRightOperand());
        int rEnd = (int) pos.getEndPosition(cu, bin.getRightOperand());
        if (bStart < 0 || bEnd <= bStart || lStart < 0 || rStart < 0) return;

        String leftText = source.substring(lStart, lEnd).trim();
        String rightText = source.substring(rStart, rEnd).trim();
        boolean isNotEq = bin.getKind() == Tree.Kind.NOT_EQUAL_TO;
        int[] sLC = DiagnosticModel.offsetToLineCol(source, bStart);
        int[] eLC = DiagnosticModel.offsetToLineCol(source, bEnd);

        // 1. Null-safe Objects.equals(left, right)
        String objEq = (isNotEq ? "!" : "") + "Objects.equals(" + leftText + ", " + rightText + ")";
        List<DiagnosticModel.TextEdit> objEdits = new ArrayList<>();
        objEdits.add(new DiagnosticModel.TextEdit(diag.file(), sLC[0], sLC[1], eLC[0], eLC[1], objEq));
        DiagnosticModel.TextEdit imp = FixContext.insertImportEdit(snap, diag.file(), "java.util.Objects");
        if (imp != null) objEdits.add(imp);

        out.add(new DiagnosticModel.CodeAction(
                FixContext.actionId("string-objects-equals", diag.id(), null),
                diag.id(),
                "Replace with `" + objEq + "`",
                "Compares String text safely (handles `null` without throwing `NullPointerException`).",
                "Compares characters instead of object references.",
                "review",
                objEdits,
                false, false, 0, 0, "",
                DiagnosticModel.buildDiffPreview(snap.sources, objEdits),
                List.of(diag.file())
        ));

        // 2. Direct .equals() — prefer literal on the left if one operand is a String literal
        boolean rightIsLit = bin.getRightOperand().getKind() == Tree.Kind.STRING_LITERAL;
        String receiver = rightIsLit ? rightText : leftText;
        String arg = rightIsLit ? leftText : rightText;
        String dotEq = (isNotEq ? "!" : "") + receiver + ".equals(" + arg + ")";
        List<DiagnosticModel.TextEdit> dotEdits = List.of(
                new DiagnosticModel.TextEdit(diag.file(), sLC[0], sLC[1], eLC[0], eLC[1], dotEq)
        );
        out.add(new DiagnosticModel.CodeAction(
                FixContext.actionId("string-equals", diag.id(), null),
                diag.id(),
                "Replace with `" + dotEq + "`",
                "Compares String text using `.equals(...)`.",
                "Compares characters instead of object references; throws `NullPointerException` if `" + receiver + "` is `null`.",
                "review",
                dotEdits,
                false, false, 0, 0, "",
                DiagnosticModel.buildDiffPreview(snap.sources, dotEdits),
                List.of(diag.file())
        ));
    }
}
