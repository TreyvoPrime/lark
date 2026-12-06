package lark.intel;

import com.sun.source.tree.CompilationUnitTree;
import com.sun.source.tree.EmptyStatementTree;
import com.sun.source.tree.ForLoopTree;
import com.sun.source.tree.IfTree;
import com.sun.source.tree.Tree;
import com.sun.source.tree.WhileLoopTree;
import com.sun.source.util.SourcePositions;
import com.sun.source.util.TreePath;

import java.util.List;

/**
 * Syntax-level Quick Fix provider: missing semicolons and empty control statements.
 */
public final class SyntaxFixProvider implements FixProvider {
    @Override
    public void provide(JavaEngine.AnalysisSnapshot snap, DiagnosticModel.DiagnosticItem diag, List<DiagnosticModel.CodeAction> out) {
        String code = diag.code() == null ? "" : diag.code();
        String msg = diag.message() == null ? "" : diag.message();

        if (code.contains("expected") && msg.contains("';'")) {
            provideMissingSemicolon(snap, diag, out);
        } else if ("lark.empty.control".equals(code)) {
            provideEmptyControl(snap, diag, out);
        }
    }

    private static void provideMissingSemicolon(
            JavaEngine.AnalysisSnapshot snap,
            DiagnosticModel.DiagnosticItem diag,
            List<DiagnosticModel.CodeAction> out
    ) {
        String source = snap.sources.get(diag.file());
        if (source == null || source.isEmpty()) return;

        int pos = Math.min(Math.max(0, diag.startOffset()), source.length());
        int insertOff = findStatementEndBefore(source, pos);
        if (insertOff < 0) return;

        int[] lc = DiagnosticModel.offsetToLineCol(source, insertOff);
        String line = DiagnosticModel.lineText(source, lc[0]);
        String prefix = line.substring(0, Math.min(lc[1] - 1, line.length())).trim();

        // Refuse to insert into empty lines, comments, control headers, or already-terminated lines.
        if (prefix.isEmpty() || prefix.startsWith("//") || prefix.startsWith("/*") || prefix.startsWith("*")) return;
        if (prefix.endsWith(";") || prefix.endsWith("{") || prefix.endsWith("}") || prefix.endsWith(",")) return;
        if (prefix.startsWith("@")) return;
        if (prefix.matches("^(if|for|while|switch|catch)\\s*\\(.*\\)\\s*$")) return;
        if (prefix.matches("^(else|try|finally|do)\\s*$")) return;
        // Refuse if it looks like a method/class header (e.g. "public void foo()" before "{")
        if (prefix.matches("^(public|private|protected|class|interface|enum|record)\\b.*\\)\\s*$")
                && !prefix.contains("=") && !prefix.contains("return ")) {
            return;
        }

        DiagnosticModel.TextEdit edit = new DiagnosticModel.TextEdit(diag.file(), lc[0], lc[1], lc[0], lc[1], ";");
        List<DiagnosticModel.TextEdit> edits = List.of(edit);
        out.add(new DiagnosticModel.CodeAction(
                FixContext.actionId("add-semicolon", diag.id(), null),
                diag.id(),
                "Add missing semicolon `;`",
                "Insert `;` at line " + lc[0] + ", column " + lc[1] + ".",
                "Completes the statement without changing surrounding code.",
                "safe",
                edits,
                false, false, 0, 0, "",
                DiagnosticModel.buildDiffPreview(snap.sources, edits),
                List.of(diag.file())
        ));
    }

    /**
     * Walk backward from javac's error offset, skipping whitespace and comments,
     * to find the exact end of the preceding code token.
     */
    private static int findStatementEndBefore(String source, int offset) {
        int i = Math.min(offset, source.length()) - 1;
        // If javac points right at the end of a line or next token, walk back past whitespace/comments.
        while (i >= 0) {
            char c = source.charAt(i);
            if (Character.isWhitespace(c)) {
                i--;
                continue;
            }
            // Skip block comment */ ... /*
            if (c == '/' && i > 0 && source.charAt(i - 1) == '*') {
                int open = source.lastIndexOf("/*", i - 2);
                if (open >= 0) {
                    i = open - 1;
                    continue;
                }
                return -1;
            }
            // Check if this character is inside a // line comment on its line.
            int lineStart = source.lastIndexOf('\n', i) + 1;
            int slashSlash = findLineCommentStart(source, lineStart, i);
            if (slashSlash >= 0 && i >= slashSlash) {
                i = slashSlash - 1;
                continue;
            }
            return i + 1;
        }
        return -1;
    }

    private static int findLineCommentStart(String source, int lineStart, int upTo) {
        boolean inStr = false;
        boolean inChr = false;
        for (int j = lineStart; j < upTo; j++) {
            char c = source.charAt(j);
            if (c == '\\') { j++; continue; }
            if (!inChr && c == '"') inStr = !inStr;
            else if (!inStr && c == '\'') inChr = !inChr;
            else if (!inStr && !inChr && c == '/' && j + 1 <= upTo && source.charAt(j + 1) == '/') {
                return j;
            }
        }
        return -1;
    }

    private static void provideEmptyControl(
            JavaEngine.AnalysisSnapshot snap,
            DiagnosticModel.DiagnosticItem diag,
            List<DiagnosticModel.CodeAction> out
    ) {
        TreePath path = FixContext.pathAt(snap, diag);
        if (path == null || snap.javacTrees == null) return;
        CompilationUnitTree cu = snap.trees.get(diag.file());
        SourcePositions pos = snap.javacTrees.getSourcePositions();
        String source = snap.sources.get(diag.file());
        if (cu == null || source == null) return;

        Tree emptyStmt = null;
        for (TreePath cur = path; cur != null; cur = cur.getParentPath()) {
            Tree leaf = cur.getLeaf();
            if (leaf instanceof IfTree it && it.getThenStatement() instanceof EmptyStatementTree) {
                emptyStmt = it.getThenStatement();
                break;
            }
            if (leaf instanceof ForLoopTree ft && ft.getStatement() instanceof EmptyStatementTree) {
                emptyStmt = ft.getStatement();
                break;
            }
            if (leaf instanceof WhileLoopTree wt && wt.getStatement() instanceof EmptyStatementTree) {
                emptyStmt = wt.getStatement();
                break;
            }
        }
        if (emptyStmt == null) return;

        int sOff = (int) pos.getStartPosition(cu, emptyStmt);
        int eOff = (int) pos.getEndPosition(cu, emptyStmt);
        if (sOff < 0 || eOff <= sOff) return;
        int[] sLC = DiagnosticModel.offsetToLineCol(source, sOff);
        int[] eLC = DiagnosticModel.offsetToLineCol(source, eOff);
        String eol = DiagnosticModel.lineEnding(source);
        String indent = FixContext.lineIndent(source, sLC[0]);

        // Option 1: Remove stray semicolon
        List<DiagnosticModel.TextEdit> removeEdits = List.of(
                new DiagnosticModel.TextEdit(diag.file(), sLC[0], sLC[1], eLC[0], eLC[1], "")
        );
        out.add(new DiagnosticModel.CodeAction(
                FixContext.actionId("remove-stray-semi", diag.id(), null),
                diag.id(),
                "Remove stray semicolon `;`",
                "Deletes the empty `;` so the following statement/block is controlled by this condition.",
                "Changes control flow so the body executes only when the condition is true.",
                "review",
                removeEdits,
                false, false, 0, 0, "",
                DiagnosticModel.buildDiffPreview(snap.sources, removeEdits),
                List.of(diag.file())
        ));

        // Option 2: Replace ; with { }
        List<DiagnosticModel.TextEdit> braceEdits = List.of(
                new DiagnosticModel.TextEdit(diag.file(), sLC[0], sLC[1], eLC[0], eLC[1],
                        " {" + eol + indent + "    " + eol + indent + "}")
        );
        out.add(new DiagnosticModel.CodeAction(
                FixContext.actionId("wrap-empty-control", diag.id(), null),
                diag.id(),
                "Replace `;` with `{ }` block",
                "Replaces the empty `;` with an explicit block.",
                "Clarifies intent with an explicit `{ }` body.",
                "review",
                braceEdits,
                false, false, 0, 0, "",
                DiagnosticModel.buildDiffPreview(snap.sources, braceEdits),
                List.of(diag.file())
        ));
    }
}
