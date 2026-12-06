package lark.intel;

import com.sun.source.tree.ClassTree;
import com.sun.source.tree.CompilationUnitTree;
import com.sun.source.tree.IdentifierTree;
import com.sun.source.tree.MemberSelectTree;
import com.sun.source.tree.MethodInvocationTree;
import com.sun.source.tree.MethodTree;
import com.sun.source.tree.NewClassTree;
import com.sun.source.tree.Tree;
import com.sun.source.tree.TypeParameterTree;
import com.sun.source.tree.VariableTree;
import com.sun.source.util.SourcePositions;
import com.sun.source.util.TreePath;
import com.sun.source.util.TreePathScanner;
import com.sun.source.util.Trees;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import javax.lang.model.element.Element;
import javax.lang.model.element.ElementKind;
import javax.lang.model.element.Modifier;
import javax.lang.model.util.Elements;
import javax.tools.Diagnostic;

/**
 * Extracts resolved compiler-grade semantic tokens (types, interfaces, enums, records,
 * constructors, instance/static methods, fields, constants, parameters, local variables,
 * type parameters, and deprecation flags) from a {@link JavaEngine.AnalysisSnapshot}.
 */
public final class SemanticTokenProvider {
    private SemanticTokenProvider() {}

    /** Ordered legend indexed by typeId in encoded token arrays [line0, col0, len, typeId, modMask]. */
    public static final String[] TOKEN_TYPES = {
            "class-type",      // 0
            "interface-type",  // 1
            "enum-type",       // 2
            "record-type",     // 3
            "type-param",      // 4
            "annotation",      // 5
            "constructor",     // 6
            "method",          // 7
            "static-method",   // 8
            "field",           // 9
            "static-field",    // 10
            "constant",        // 11
            "enum-constant",   // 12
            "parameter",       // 13
            "local-var",       // 14
            "namespace"        // 15
    };

    public static final int MOD_STATIC = 1;
    public static final int MOD_READONLY = 2;
    public static final int MOD_DEPRECATED = 4;
    public static final int MOD_DECLARATION = 8;

    private static int typeIndex(String name) {
        for (int i = 0; i < TOKEN_TYPES.length; i++) {
            if (TOKEN_TYPES[i].equals(name)) return i;
        }
        return -1;
    }

    public static Map<String, List<int[]>> collect(
            Map<String, CompilationUnitTree> trees,
            Map<String, String> sources,
            Trees javacTrees,
            Elements elements
    ) {
        Map<String, List<int[]>> result = new LinkedHashMap<>();
        if (trees == null || javacTrees == null) return result;
        SourcePositions positions = javacTrees.getSourcePositions();

        for (Map.Entry<String, CompilationUnitTree> entry : trees.entrySet()) {
            String rel = entry.getKey();
            CompilationUnitTree unit = entry.getValue();
            String src = sources.get(rel);
            if (unit == null || src == null || src.isEmpty()) continue;

            int[] lineStarts = computeLineStarts(src);
            List<int[]> tokens = new ArrayList<>(128);

            new TreePathScanner<Void, Void>() {
                private void emitName(Tree node, String identifier, int typeId, int mods) {
                    if (typeId < 0 || identifier == null || identifier.isEmpty() || "<init>".equals(identifier)) {
                        return;
                    }
                    long rawStart = positions.getStartPosition(unit, node);
                    long rawEnd = positions.getEndPosition(unit, node);
                    if (rawStart == Diagnostic.NOPOS) return;
                    int s = (int) Math.max(0, Math.min(rawStart, src.length()));
                    int e = rawEnd == Diagnostic.NOPOS
                            ? src.length()
                            : (int) Math.max(s, Math.min(rawEnd, src.length()));

                    int exact = findIdentifierOffset(src, s, e, identifier);
                    if (exact < 0) return;

                    int line0 = lineForOffset(lineStarts, exact);
                    int col0 = exact - lineStarts[line0];
                    int len = identifier.length();
                    if (exact + len > src.length()) return;
                    tokens.add(new int[]{line0, col0, len, typeId, mods});
                }

                @Override
                public Void visitClass(ClassTree node, Void p) {
                    Element el = javacTrees.getElement(getCurrentPath());
                    String name = node.getSimpleName() == null ? "" : node.getSimpleName().toString();
                    if (!name.isEmpty()) {
                        int tid = classifyElement(el);
                        if (tid < 0) {
                            tid = switch (node.getKind()) {
                                case INTERFACE -> typeIndex("interface-type");
                                case ENUM -> typeIndex("enum-type");
                                case ANNOTATION_TYPE -> typeIndex("annotation");
                                case RECORD -> typeIndex("record-type");
                                default -> typeIndex("class-type");
                            };
                        }
                        int mods = modsFor(el, elements) | MOD_DECLARATION;
                        emitName(node, name, tid, mods);
                    }
                    return super.visitClass(node, p);
                }

                @Override
                public Void visitMethod(MethodTree node, Void p) {
                    Element el = javacTrees.getElement(getCurrentPath());
                    String name = node.getName() == null ? "" : node.getName().toString();
                    if ("<init>".equals(name)) {
                        TreePath parent = getCurrentPath().getParentPath();
                        if (parent != null && parent.getLeaf() instanceof ClassTree cls) {
                            String cname = cls.getSimpleName() == null ? "" : cls.getSimpleName().toString();
                            emitName(node, cname, typeIndex("constructor"), modsFor(el, elements) | MOD_DECLARATION);
                        }
                    } else if (!name.isEmpty()) {
                        boolean isStatic = el != null && el.getModifiers().contains(Modifier.STATIC);
                        int tid = isStatic ? typeIndex("static-method") : typeIndex("method");
                        emitName(node, name, tid, modsFor(el, elements) | MOD_DECLARATION);
                    }
                    return super.visitMethod(node, p);
                }

                @Override
                public Void visitVariable(VariableTree node, Void p) {
                    Element el = javacTrees.getElement(getCurrentPath());
                    String name = node.getName() == null ? "" : node.getName().toString();
                    if (!name.isEmpty()) {
                        int tid = classifyElement(el);
                        if (tid < 0) tid = typeIndex("local-var");
                        emitName(node, name, tid, modsFor(el, elements) | MOD_DECLARATION);
                    }
                    return super.visitVariable(node, p);
                }

                @Override
                public Void visitTypeParameter(TypeParameterTree node, Void p) {
                    String name = node.getName() == null ? "" : node.getName().toString();
                    if (!name.isEmpty()) {
                        emitName(node, name, typeIndex("type-param"), MOD_DECLARATION);
                    }
                    return super.visitTypeParameter(node, p);
                }

                @Override
                public Void visitIdentifier(IdentifierTree node, Void p) {
                    Element el = javacTrees.getElement(getCurrentPath());
                    int tid = classifyElement(el);
                    if (tid >= 0) {
                        String name = node.getName() == null ? "" : node.getName().toString();
                        TreePath parent = getCurrentPath().getParentPath();
                        if (parent != null && parent.getLeaf() instanceof MethodInvocationTree inv
                                && inv.getMethodSelect() == node) {
                            if (el != null && el.getKind() == ElementKind.METHOD) {
                                boolean isStatic = el.getModifiers().contains(Modifier.STATIC);
                                tid = isStatic ? typeIndex("static-method") : typeIndex("method");
                            }
                        } else if (parent != null && parent.getLeaf() instanceof NewClassTree nc
                                && nc.getIdentifier() == node) {
                            tid = typeIndex("constructor");
                        }
                        emitName(node, name, tid, modsFor(el, elements));
                    }
                    return super.visitIdentifier(node, p);
                }

                @Override
                public Void visitMemberSelect(MemberSelectTree node, Void p) {
                    Element el = javacTrees.getElement(getCurrentPath());
                    int tid = classifyElement(el);
                    if (tid >= 0) {
                        String name = node.getIdentifier() == null ? "" : node.getIdentifier().toString();
                        TreePath parent = getCurrentPath().getParentPath();
                        if (parent != null && parent.getLeaf() instanceof NewClassTree nc
                                && nc.getIdentifier() == node) {
                            tid = typeIndex("constructor");
                        }
                        // Search backwards from endPosition for `.identifier`
                        long rawStart = positions.getStartPosition(unit, node.getExpression());
                        long rawEnd = positions.getEndPosition(unit, node);
                        int searchFrom = rawStart == Diagnostic.NOPOS ? 0 : (int) Math.max(0, Math.min(rawStart, src.length()));
                        int searchEnd = rawEnd == Diagnostic.NOPOS ? src.length() : (int) Math.max(searchFrom, Math.min(rawEnd, src.length()));
                        int exact = lastIdentifierOffset(src, searchFrom, searchEnd, name);
                        if (exact >= 0) {
                            int line0 = lineForOffset(lineStarts, exact);
                            int col0 = exact - lineStarts[line0];
                            tokens.add(new int[]{line0, col0, name.length(), tid, modsFor(el, elements)});
                        }
                    }
                    return super.visitMemberSelect(node, p);
                }
            }.scan(unit, null);

            result.put(rel, tokens);
        }
        return result;
    }

    private static int classifyElement(Element el) {
        if (el == null) return -1;
        ElementKind kind = el.getKind();
        return switch (kind) {
            case INTERFACE -> typeIndex("interface-type");
            case ENUM -> typeIndex("enum-type");
            case RECORD -> typeIndex("record-type");
            case ANNOTATION_TYPE -> typeIndex("annotation");
            case CLASS -> typeIndex("class-type");
            case TYPE_PARAMETER -> typeIndex("type-param");
            case CONSTRUCTOR -> typeIndex("constructor");
            case METHOD -> el.getModifiers().contains(Modifier.STATIC)
                    ? typeIndex("static-method")
                    : typeIndex("method");
            case ENUM_CONSTANT -> typeIndex("enum-constant");
            case FIELD -> {
                var mods = el.getModifiers();
                if (mods.contains(Modifier.STATIC) && mods.contains(Modifier.FINAL)) {
                    yield typeIndex("constant");
                }
                if (mods.contains(Modifier.STATIC)) {
                    yield typeIndex("static-field");
                }
                yield typeIndex("field");
            }
            case PARAMETER, RECORD_COMPONENT -> typeIndex("parameter");
            case LOCAL_VARIABLE, EXCEPTION_PARAMETER, RESOURCE_VARIABLE, BINDING_VARIABLE -> typeIndex("local-var");
            case PACKAGE -> typeIndex("namespace");
            default -> -1;
        };
    }

    private static int modsFor(Element el, Elements elements) {
        if (el == null) return 0;
        int m = 0;
        if (el.getModifiers().contains(Modifier.STATIC)) m |= MOD_STATIC;
        if (el.getModifiers().contains(Modifier.FINAL) || el.getKind() == ElementKind.ENUM_CONSTANT) m |= MOD_READONLY;
        if (elements != null && elements.isDeprecated(el)) m |= MOD_DEPRECATED;
        return m;
    }

    private static int[] computeLineStarts(String src) {
        int count = 1;
        for (int i = 0; i < src.length(); i++) {
            if (src.charAt(i) == '\n') count++;
        }
        int[] starts = new int[count];
        int idx = 1;
        starts[0] = 0;
        for (int i = 0; i < src.length(); i++) {
            if (src.charAt(i) == '\n') {
                starts[idx++] = i + 1;
            }
        }
        return starts;
    }

    private static int lineForOffset(int[] starts, int offset) {
        int lo = 0;
        int hi = starts.length - 1;
        while (lo <= hi) {
            int mid = (lo + hi) >>> 1;
            if (starts[mid] <= offset) {
                if (mid + 1 == starts.length || starts[mid + 1] > offset) return mid;
                lo = mid + 1;
            } else {
                hi = mid - 1;
            }
        }
        return 0;
    }

    private static boolean isWordBoundary(String src, int pos, int len) {
        if (pos > 0 && Character.isJavaIdentifierPart(src.charAt(pos - 1))) return false;
        int after = pos + len;
        return after >= src.length() || !Character.isJavaIdentifierPart(src.charAt(after));
    }

    private static int findIdentifierOffset(String src, int from, int to, String ident) {
        int len = ident.length();
        int idx = from;
        while (idx <= to - len) {
            int hit = src.indexOf(ident, idx);
            if (hit < 0 || hit > to - len) break;
            if (isWordBoundary(src, hit, len)) return hit;
            idx = hit + 1;
        }
        return -1;
    }

    private static int lastIdentifierOffset(String src, int from, int to, String ident) {
        int len = ident.length();
        int idx = Math.min(to - len, src.length() - len);
        while (idx >= from) {
            int hit = src.lastIndexOf(ident, idx);
            if (hit < from) break;
            if (isWordBoundary(src, hit, len)) return hit;
            idx = hit - 1;
        }
        return -1;
    }
}
