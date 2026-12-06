package lark.intel;

import com.sun.source.tree.CompilationUnitTree;
import com.sun.source.tree.ExpressionTree;
import com.sun.source.tree.MethodTree;
import com.sun.source.tree.StatementTree;
import com.sun.source.util.SourcePositions;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Exception-handling Quick Fixes: add throws declaration to enclosing method, or surround with try/catch.
 */
public final class ExceptionFixProvider implements FixProvider {
    private static final Pattern UNREPORTED = Pattern.compile("unreported exception\\s+([A-Za-z_][\\w.$]*)", Pattern.CASE_INSENSITIVE);

    @Override
    public void provide(JavaEngine.AnalysisSnapshot snap, DiagnosticModel.DiagnosticItem diag, List<DiagnosticModel.CodeAction> out) {
        String code = diag.code() == null ? "" : diag.code();
        String msg = diag.message() == null ? "" : diag.message();
        if (!code.contains("unreported.exception") && !UNREPORTED.matcher(msg).find()) return;

        Matcher m = UNREPORTED.matcher(msg);
        if (!m.find()) return;
        String fqEx = m.group(1);
        String simpleEx = fqEx.contains(".") ? fqEx.substring(fqEx.lastIndexOf('.') + 1) : fqEx;

        if (snap.javacTrees == null) return;
        CompilationUnitTree cu = snap.trees.get(diag.file());
        String source = snap.sources.get(diag.file());
        if (cu == null || source == null) return;
        SourcePositions pos = snap.javacTrees.getSourcePositions();

        // 1. Surround enclosing statement with try / catch
        StatementTree stmt = FixContext.enclosingStatement(snap, diag);
        if (stmt != null) {
            int sOff = (int) pos.getStartPosition(cu, stmt);
            int eOff = (int) pos.getEndPosition(cu, stmt);
            if (sOff >= 0 && eOff > sOff) {
                int[] sLC = DiagnosticModel.offsetToLineCol(source, sOff);
                int[] eLC = DiagnosticModel.offsetToLineCol(source, eOff);
                String indent = FixContext.lineIndent(source, sLC[0]);
                String eol = DiagnosticModel.lineEnding(source);
                String stmtText = source.substring(sOff, eOff);
                String indentedStmt = stmtText.replace(eol, eol + "    ");
                String wrapped = "try {" + eol
                        + indent + "    " + indentedStmt + eol
                        + indent + "} catch (" + simpleEx + " e) {" + eol
                        + indent + "    e.printStackTrace();" + eol
                        + indent + "}";
                List<DiagnosticModel.TextEdit> edits = new ArrayList<>();
                edits.add(new DiagnosticModel.TextEdit(diag.file(), sLC[0], sLC[1], eLC[0], eLC[1], wrapped));
                if (fqEx.contains(".") && !fqEx.startsWith("java.lang.")) {
                    DiagnosticModel.TextEdit imp = FixContext.insertImportEdit(snap, diag.file(), fqEx);
                    if (imp != null) edits.add(imp);
                }
                out.add(new DiagnosticModel.CodeAction(
                        FixContext.actionId("surround-try-catch", diag.id(), simpleEx),
                        diag.id(),
                        "Surround with `try / catch (" + simpleEx + ")`",
                        "Wraps the statement in a `try/catch` block handling `" + simpleEx + "`.",
                        "Catches `" + simpleEx + "` locally and prints the stack trace instead of crashing.",
                        "review",
                        edits,
                        false, false, 0, 0, "",
                        DiagnosticModel.buildDiffPreview(snap.sources, edits),
                        List.of(diag.file())
                ));
            }
        }

        // 2. Add throws declaration to the exact enclosing MethodTree
        MethodTree method = FixContext.enclosingMethod(snap, diag);
        if (method != null && method.getBody() != null) {
            boolean alreadyThrows = false;
            for (ExpressionTree t : method.getThrows()) {
                if (t.toString().equals(simpleEx) || t.toString().equals(fqEx)) {
                    alreadyThrows = true;
                    break;
                }
            }
            if (!alreadyThrows) {
                List<DiagnosticModel.TextEdit> edits = new ArrayList<>();
                if (!method.getThrows().isEmpty()) {
                    ExpressionTree last = method.getThrows().get(method.getThrows().size() - 1);
                    int endOff = (int) pos.getEndPosition(cu, last);
                    if (endOff > 0) {
                        int[] lc = DiagnosticModel.offsetToLineCol(source, endOff);
                        edits.add(new DiagnosticModel.TextEdit(diag.file(), lc[0], lc[1], lc[0], lc[1], ", " + simpleEx));
                    }
                } else {
                    int bodyStart = (int) pos.getStartPosition(cu, method.getBody());
                    if (bodyStart > 0) {
                        // Insert right before '{' (preserving space before '{')
                        int insertOff = bodyStart;
                        while (insertOff > 0 && Character.isWhitespace(source.charAt(insertOff - 1))) {
                            insertOff--;
                        }
                        int[] lc = DiagnosticModel.offsetToLineCol(source, insertOff);
                        edits.add(new DiagnosticModel.TextEdit(diag.file(), lc[0], lc[1], lc[0], lc[1], " throws " + simpleEx));
                    }
                }
                if (!edits.isEmpty()) {
                    if (fqEx.contains(".") && !fqEx.startsWith("java.lang.")) {
                        DiagnosticModel.TextEdit imp = FixContext.insertImportEdit(snap, diag.file(), fqEx);
                        if (imp != null) edits.add(imp);
                    }
                    out.add(new DiagnosticModel.CodeAction(
                            FixContext.actionId("add-throws", diag.id(), simpleEx),
                            diag.id(),
                            "Add `throws " + simpleEx + "` to `" + method.getName() + "`",
                            "Declares `throws " + simpleEx + "` on `" + method.getName() + "`.",
                            "Passes responsibility for `" + simpleEx + "` to callers of `" + method.getName() + "`.",
                            "review",
                            edits,
                            false, false, 0, 0, "",
                            DiagnosticModel.buildDiffPreview(snap.sources, edits),
                            List.of(diag.file())
                    ));
                }
            }
        }
    }
}
