package lark.intel;

import com.sun.source.tree.AssignmentTree;
import com.sun.source.tree.BinaryTree;
import com.sun.source.tree.BlockTree;
import com.sun.source.tree.CompilationUnitTree;
import com.sun.source.tree.ConditionalExpressionTree;
import com.sun.source.tree.ExpressionTree;
import com.sun.source.tree.MethodInvocationTree;
import com.sun.source.tree.MethodTree;
import com.sun.source.tree.ReturnTree;
import com.sun.source.tree.Tree;
import com.sun.source.tree.TypeCastTree;
import com.sun.source.tree.VariableTree;
import com.sun.source.util.SourcePositions;
import com.sun.source.util.TreePath;
import com.sun.source.util.TreePathScanner;

import javax.lang.model.type.TypeKind;
import javax.lang.model.type.TypeMirror;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Type-system Quick Fixes: missing return, incompatible types (change type / cast / round), redundant cast.
 */
public final class TypeFixProvider implements FixProvider {
    private static final Pattern LOSSY = Pattern.compile("possible lossy conversion from\\s+(\\w+)\\s+to\\s+(\\w+)", Pattern.CASE_INSENSITIVE);
    private static final Pattern INCOMPAT = Pattern.compile("incompatible types:\\s*(.+?)\\s+cannot be converted to\\s+(.+)", Pattern.CASE_INSENSITIVE);

    @Override
    public void provide(JavaEngine.AnalysisSnapshot snap, DiagnosticModel.DiagnosticItem diag, List<DiagnosticModel.CodeAction> out) {
        String code = diag.code() == null ? "" : diag.code();
        String msg = diag.message() == null ? "" : diag.message();

        if (code.contains("missing.ret.stmt") || msg.toLowerCase().contains("missing return statement")) {
            provideMissingReturn(snap, diag, out);
        } else if (code.contains("var.might.not.have.been.initialized") || msg.toLowerCase().contains("might not have been initialized")) {
            provideUninitializedVar(snap, diag, msg, out);
        } else if (code.contains("prob.found.req") || LOSSY.matcher(msg).find() || INCOMPAT.matcher(msg).find()) {
            provideIncompatibleTypes(snap, diag, msg, out);
        } else if ("lark.redundant.cast".equals(code)) {
            provideRedundantCast(snap, diag, out);
        }
    }

    private static void provideMissingReturn(
            JavaEngine.AnalysisSnapshot snap,
            DiagnosticModel.DiagnosticItem diag,
            List<DiagnosticModel.CodeAction> out
    ) {
        if (snap.javacTrees == null) return;
        CompilationUnitTree cu = snap.trees.get(diag.file());
        String source = snap.sources.get(diag.file());
        if (cu == null || source == null) return;

        MethodTree method = FixContext.enclosingMethod(snap, diag);
        if (method == null || method.getBody() == null || method.getReturnType() == null) return;
        String retType = method.getReturnType().toString();
        if ("void".equals(retType)) return;

        BlockTree body = method.getBody();
        SourcePositions pos = snap.javacTrees.getSourcePositions();
        int bodyEnd = (int) pos.getEndPosition(cu, body);
        if (bodyEnd <= 0) return;

        // Locate the closing '}' of the method body specifically.
        int braceOff = source.lastIndexOf('}', bodyEnd);
        if (braceOff < 0) return;
        int[] braceLC = DiagnosticModel.offsetToLineCol(source, braceOff);
        String indent = FixContext.lineIndent(source, braceLC[0]) + "    ";
        String eol = DiagnosticModel.lineEnding(source);

        // 1. Check for compatible local variables (preferred) or parameters in this method.
        TypeMirror expectedMirror = snap.javacTrees.getTypeMirror(new TreePath(new TreePath(cu), method.getReturnType()));
        List<String> localVars = new ArrayList<>();
        List<String> paramVars = new ArrayList<>();
        Set<String> paramNames = new java.util.HashSet<>();
        for (VariableTree p : method.getParameters()) paramNames.add(p.getName().toString());
        final boolean[] sawReturn = { false };
        TreePath methodPath = snap.javacTrees.getPath(cu, method);
        if (methodPath != null) {
            new TreePathScanner<Void, Void>() {
                @Override
                public Void visitReturn(ReturnTree node, Void unused) {
                    if (node.getExpression() != null) sawReturn[0] = true;
                    return super.visitReturn(node, unused);
                }

                @Override
                public Void visitVariable(VariableTree node, Void unused) {
                    TypeMirror vt = snap.javacTrees.getTypeMirror(getCurrentPath());
                    if (vt != null && expectedMirror != null && snap.types != null
                            && vt.getKind() != TypeKind.ERROR && expectedMirror.getKind() != TypeKind.ERROR
                            && snap.types.isAssignable(vt, expectedMirror)) {
                        String name = node.getName().toString();
                        if (paramNames.contains(name)) {
                            if (!paramVars.contains(name)) paramVars.add(name);
                        } else {
                            if (!localVars.contains(name)) localVars.add(name);
                        }
                    }
                    return super.visitVariable(node, unused);
                }
            }.scan(methodPath, null);
        }
        List<String> compatibleVars = new ArrayList<>(localVars);
        for (String pv : paramVars) {
            if (!compatibleVars.contains(pv)) compatibleVars.add(pv);
        }
        boolean hasAnyReturn = sawReturn[0];

        for (int i = 0; i < Math.min(3, compatibleVars.size()); i++) {
            String varName = compatibleVars.get(i);
            List<DiagnosticModel.TextEdit> edits = List.of(
                    new DiagnosticModel.TextEdit(diag.file(), braceLC[0], 1, braceLC[0], 1,
                            indent + "return " + varName + ";" + eol)
            );
            out.add(new DiagnosticModel.CodeAction(
                    FixContext.actionId("return-var", diag.id(), varName),
                    diag.id(),
                    "Return `" + varName + "`",
                    "Adds `return " + varName + ";` at the end of `" + method.getName() + "`.",
                    "Returns the existing `" + retType + "` variable `" + varName + "` on the fall-through path.",
                    "review",
                    edits,
                    false, false, 0, 0, "",
                    DiagnosticModel.buildDiffPreview(snap.sources, edits),
                    List.of(diag.file())
            ));
        }

        // 2. Default placeholder return value.
        String defaultVal = defaultReturnValue(retType);
        List<DiagnosticModel.TextEdit> placeholderEdits = List.of(
                new DiagnosticModel.TextEdit(diag.file(), braceLC[0], 1, braceLC[0], 1,
                        indent + "return " + defaultVal + "; // TODO: replace with intended result" + eol)
        );
        out.add(new DiagnosticModel.CodeAction(
                FixContext.actionId("return-placeholder", diag.id(), null),
                diag.id(),
                "Add placeholder `return " + defaultVal + ";`",
                "Inserts a default return value before the closing `}` of `" + method.getName() + "`.",
                "Makes the method compile, but returns a placeholder value (`" + defaultVal + "`) instead of real logic.",
                "review",
                placeholderEdits,
                false, false, 0, 0, "",
                DiagnosticModel.buildDiffPreview(snap.sources, placeholderEdits),
                List.of(diag.file())
        ));

        // 3. Change return type to void if no return expressions exist.
        if (!hasAnyReturn) {
            int rtStart = (int) pos.getStartPosition(cu, method.getReturnType());
            int rtEnd = (int) pos.getEndPosition(cu, method.getReturnType());
            if (rtStart >= 0 && rtEnd > rtStart) {
                int[] sLC = DiagnosticModel.offsetToLineCol(source, rtStart);
                int[] eLC = DiagnosticModel.offsetToLineCol(source, rtEnd);
                List<DiagnosticModel.TextEdit> voidEdits = List.of(
                        new DiagnosticModel.TextEdit(diag.file(), sLC[0], sLC[1], eLC[0], eLC[1], "void")
                );
                out.add(new DiagnosticModel.CodeAction(
                        FixContext.actionId("change-return-void", diag.id(), null),
                        diag.id(),
                        "Change return type to `void`",
                        "Changes `" + method.getName() + "`'s return type from `" + retType + "` to `void`.",
                        "The method will no longer return a value; any callers expecting a `" + retType + "` would fail.",
                        "complex",
                        voidEdits,
                        false, false, 0, 0, "",
                        DiagnosticModel.buildDiffPreview(snap.sources, voidEdits),
                        List.of(diag.file())
                ));
            }
        }
    }

    private static String defaultReturnValue(String retType) {
        return switch (retType) {
            case "boolean" -> "false";
            case "byte", "short", "int", "char" -> "0";
            case "long" -> "0L";
            case "float" -> "0.0f";
            case "double" -> "0.0";
            case "String", "java.lang.String" -> "\"\"";
            default -> "null";
        };
    }

    private static void provideIncompatibleTypes(
            JavaEngine.AnalysisSnapshot snap,
            DiagnosticModel.DiagnosticItem diag,
            String msg,
            List<DiagnosticModel.CodeAction> out
    ) {
        if (snap.javacTrees == null) return;
        CompilationUnitTree cu = snap.trees.get(diag.file());
        String source = snap.sources.get(diag.file());
        if (cu == null || source == null) return;

        String foundType = null;
        String expectedType = null;
        Matcher lm = LOSSY.matcher(msg);
        Matcher im = INCOMPAT.matcher(msg);
        if (lm.find()) {
            foundType = lm.group(1).trim();
            expectedType = lm.group(2).trim();
        } else if (im.find()) {
            foundType = im.group(1).trim();
            expectedType = im.group(2).trim();
        }
        if (foundType == null || expectedType == null) return;
        if ("void".equals(foundType)) return;

        TreePath path = FixContext.pathAt(snap, diag);
        if (path == null) return;
        SourcePositions pos = snap.javacTrees.getSourcePositions();

        // Locate enclosing VariableTree, AssignmentTree, ReturnTree, or ExpressionTree.
        VariableTree varTree = null;
        AssignmentTree assignTree = null;
        ReturnTree returnTree = null;
        ExpressionTree exprTree = null;

        for (TreePath cur = path; cur != null; cur = cur.getParentPath()) {
            Tree leaf = cur.getLeaf();
            if (exprTree == null && leaf instanceof ExpressionTree et) exprTree = et;
            if (leaf instanceof VariableTree vt) { varTree = vt; break; }
            if (leaf instanceof AssignmentTree at) { assignTree = at; break; }
            if (leaf instanceof ReturnTree rt) { returnTree = rt; break; }
            if (leaf instanceof MethodInvocationTree) break;
        }

        ExpressionTree targetExpr = null;
        if (varTree != null && varTree.getInitializer() != null) {
            targetExpr = varTree.getInitializer();
        } else if (assignTree != null) {
            targetExpr = assignTree.getExpression();
        } else if (returnTree != null) {
            targetExpr = returnTree.getExpression();
        } else if (exprTree != null) {
            targetExpr = exprTree;
        }
        if (targetExpr == null) return;

        // 1. If VariableTree, offer changing the variable's declared type.
        if (varTree != null && varTree.getType() != null && !"var".equals(varTree.getType().toString())) {
            int tStart = (int) pos.getStartPosition(cu, varTree.getType());
            int tEnd = (int) pos.getEndPosition(cu, varTree.getType());
            if (tStart >= 0 && tEnd > tStart) {
                int[] sLC = DiagnosticModel.offsetToLineCol(source, tStart);
                int[] eLC = DiagnosticModel.offsetToLineCol(source, tEnd);
                String shortFound = simpleTypeName(foundType);
                List<DiagnosticModel.TextEdit> edits = List.of(
                        new DiagnosticModel.TextEdit(diag.file(), sLC[0], sLC[1], eLC[0], eLC[1], shortFound)
                );
                out.add(new DiagnosticModel.CodeAction(
                        FixContext.actionId("change-var-type", diag.id(), shortFound),
                        diag.id(),
                        "Change variable type to `" + shortFound + "`",
                        "Updates `" + varTree.getName() + "`'s type from `" + varTree.getType() + "` to `" + shortFound + "`.",
                        "Preserves the full `" + shortFound + "` value without truncation or casting.",
                        "review",
                        edits,
                        false, false, 0, 0, "",
                        DiagnosticModel.buildDiffPreview(snap.sources, edits),
                        List.of(diag.file())
                ));
            }
        }

        // 2. Cast expression with precedence safety.
        int eStart = (int) pos.getStartPosition(cu, targetExpr);
        int eEnd = (int) pos.getEndPosition(cu, targetExpr);
        if (eStart >= 0 && eEnd > eStart) {
            String rawExpr = source.substring(eStart, eEnd);
            String shortExpected = simpleTypeName(expectedType);
            boolean needsParens = targetExpr instanceof BinaryTree || targetExpr instanceof ConditionalExpressionTree;
            String castExpr = "(" + shortExpected + ") " + (needsParens ? "(" + rawExpr + ")" : rawExpr);
            int[] sLC = DiagnosticModel.offsetToLineCol(source, eStart);
            int[] eLC = DiagnosticModel.offsetToLineCol(source, eEnd);
            List<DiagnosticModel.TextEdit> castEdits = List.of(
                    new DiagnosticModel.TextEdit(diag.file(), sLC[0], sLC[1], eLC[0], eLC[1], castExpr)
            );
            String consequence = isNumericNarrowing(foundType, expectedType)
                    ? "Truncates any decimal/fractional portion and may overflow if outside `" + shortExpected + "` range."
                    : "Forces type conversion to `" + shortExpected + "`; may throw `ClassCastException` at runtime if incompatible.";
            out.add(new DiagnosticModel.CodeAction(
                    FixContext.actionId("add-cast", diag.id(), shortExpected),
                    diag.id(),
                    "Cast to `(" + shortExpected + ")`",
                    "Wraps the expression with `(" + shortExpected + ")`.",
                    consequence,
                    "review",
                    castEdits,
                    false, false, 0, 0, "",
                    DiagnosticModel.buildDiffPreview(snap.sources, castEdits),
                    List.of(diag.file())
            ));

            // 3. Round with Math.round when converting floating-point -> int/long.
            if (("double".equals(foundType) || "float".equals(foundType))
                    && ("int".equals(expectedType) || "long".equals(expectedType))) {
                String rounded = ("int".equals(expectedType) ? "(int) " : "") + "Math.round(" + rawExpr + ")";
                List<DiagnosticModel.TextEdit> roundEdits = List.of(
                        new DiagnosticModel.TextEdit(diag.file(), sLC[0], sLC[1], eLC[0], eLC[1], rounded)
                );
                out.add(new DiagnosticModel.CodeAction(
                        FixContext.actionId("math-round", diag.id(), null),
                        diag.id(),
                        "Round with `Math.round(...)`",
                        "Rounds the value to the nearest integer before converting to `" + expectedType + "`.",
                        "Rounds instead of truncating; values outside `" + expectedType + "` range still clamp/overflow.",
                        "review",
                        roundEdits,
                        false, false, 0, 0, "",
                        DiagnosticModel.buildDiffPreview(snap.sources, roundEdits),
                        List.of(diag.file())
                ));
            }

            // 4. String <-> primitive conversions (validated by JavaEngine)
            String shortFound = simpleTypeName(foundType);
            String parsedExpr = null;
            if ("String".equals(shortFound) && ("int".equals(shortExpected) || "Integer".equals(shortExpected))) {
                parsedExpr = "Integer.parseInt(" + rawExpr + ")";
            } else if ("String".equals(shortFound) && ("double".equals(shortExpected) || "Double".equals(shortExpected))) {
                parsedExpr = "Double.parseDouble(" + rawExpr + ")";
            } else if ("String".equals(shortFound) && ("boolean".equals(shortExpected) || "Boolean".equals(shortExpected))) {
                parsedExpr = "Boolean.parseBoolean(" + rawExpr + ")";
            } else if ("String".equals(shortExpected)) {
                parsedExpr = "String.valueOf(" + rawExpr + ")";
            }
            if (parsedExpr != null) {
                List<DiagnosticModel.TextEdit> convEdits = List.of(
                        new DiagnosticModel.TextEdit(diag.file(), sLC[0], sLC[1], eLC[0], eLC[1], parsedExpr)
                );
                out.add(new DiagnosticModel.CodeAction(
                        FixContext.actionId("convert-type", diag.id(), shortExpected),
                        diag.id(),
                        "Convert with `" + parsedExpr + "`",
                        "Converts `" + shortFound + "` to `" + shortExpected + "`.",
                        "Parses/converts the value at runtime (numeric parsing throws `NumberFormatException` if text isn't numeric).",
                        "review",
                        convEdits,
                        false, false, 0, 0, "",
                        DiagnosticModel.buildDiffPreview(snap.sources, convEdits),
                        List.of(diag.file())
                ));
            }
        }
    }

    private static void provideUninitializedVar(
            JavaEngine.AnalysisSnapshot snap,
            DiagnosticModel.DiagnosticItem diag,
            String msg,
            List<DiagnosticModel.CodeAction> out
    ) {
        if (snap.javacTrees == null) return;
        Matcher m = Pattern.compile("variable\\s+([A-Za-z_][\\w$]*)\\s+might not have been initialized").matcher(msg);
        if (!m.find()) return;
        String varName = m.group(1);
        CompilationUnitTree cu = snap.trees.get(diag.file());
        String source = snap.sources.get(diag.file());
        MethodTree method = FixContext.enclosingMethod(snap, diag);
        if (cu == null || source == null || method == null) return;
        SourcePositions pos = snap.javacTrees.getSourcePositions();

        final VariableTree[] decl = { null };
        TreePath mPath = snap.javacTrees.getPath(cu, method);
        if (mPath != null) {
            new TreePathScanner<Void, Void>() {
                @Override
                public Void visitVariable(VariableTree node, Void unused) {
                    if (decl[0] == null && varName.equals(node.getName().toString()) && node.getInitializer() == null) {
                        decl[0] = node;
                    }
                    return super.visitVariable(node, unused);
                }
            }.scan(mPath, null);
        }
        if (decl[0] == null || decl[0].getType() == null) return;
        int endOff = (int) pos.getEndPosition(cu, decl[0]);
        if (endOff <= 0) return;
        // Insert ` = <default>` before `;`
        int insertOff = endOff;
        while (insertOff > 0 && Character.isWhitespace(source.charAt(insertOff - 1))) insertOff--;
        if (insertOff > 0 && source.charAt(insertOff - 1) == ';') insertOff--;
        int[] lc = DiagnosticModel.offsetToLineCol(source, insertOff);
        String defVal = defaultReturnValue(decl[0].getType().toString());
        List<DiagnosticModel.TextEdit> edits = List.of(
                new DiagnosticModel.TextEdit(diag.file(), lc[0], lc[1], lc[0], lc[1], " = " + defVal)
        );
        out.add(new DiagnosticModel.CodeAction(
                FixContext.actionId("init-var", diag.id(), varName),
                diag.id(),
                "Initialize `" + varName + "` to `" + defVal + "`",
                "Initializes `" + varName + "` where it is declared.",
                "Assigns a default value (`" + defVal + "`) before first use.",
                "review",
                edits,
                false, false, 0, 0, "",
                DiagnosticModel.buildDiffPreview(snap.sources, edits),
                List.of(diag.file())
        ));
    }

    private static void provideRedundantCast(
            JavaEngine.AnalysisSnapshot snap,
            DiagnosticModel.DiagnosticItem diag,
            List<DiagnosticModel.CodeAction> out
    ) {
        if (snap.javacTrees == null) return;
        TreePath path = FixContext.pathAt(snap, diag);
        if (path == null) return;
        TypeCastTree cast = null;
        for (TreePath cur = path; cur != null; cur = cur.getParentPath()) {
            if (cur.getLeaf() instanceof TypeCastTree tc) { cast = tc; break; }
        }
        if (cast == null) return;
        CompilationUnitTree cu = snap.trees.get(diag.file());
        String source = snap.sources.get(diag.file());
        if (cu == null || source == null) return;

        SourcePositions pos = snap.javacTrees.getSourcePositions();
        int cStart = (int) pos.getStartPosition(cu, cast);
        int eStart = (int) pos.getStartPosition(cu, cast.getExpression());
        if (cStart < 0 || eStart <= cStart) return;
        int[] sLC = DiagnosticModel.offsetToLineCol(source, cStart);
        int[] eLC = DiagnosticModel.offsetToLineCol(source, eStart);
        List<DiagnosticModel.TextEdit> edits = List.of(
                new DiagnosticModel.TextEdit(diag.file(), sLC[0], sLC[1], eLC[0], eLC[1], "")
        );
        out.add(new DiagnosticModel.CodeAction(
                FixContext.actionId("remove-redundant-cast", diag.id(), null),
                diag.id(),
                "Remove redundant cast",
                "Removes the unnecessary `(" + cast.getType() + ")` cast.",
                "No behavior change.",
                "safe",
                edits,
                false, false, 0, 0, "",
                DiagnosticModel.buildDiffPreview(snap.sources, edits),
                List.of(diag.file())
        ));
    }

    private static String simpleTypeName(String fq) {
        int lt = fq.indexOf('<');
        if (lt >= 0) return fq;
        int dot = fq.lastIndexOf('.');
        return dot >= 0 ? fq.substring(dot + 1) : fq;
    }

    private static boolean isNumericNarrowing(String from, String to) {
        return ("double".equals(from) || "float".equals(from) || "long".equals(from))
                && ("int".equals(to) || "short".equals(to) || "byte".equals(to) || "char".equals(to) || "float".equals(to));
    }
}
