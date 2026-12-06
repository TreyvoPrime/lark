package lark.intel;

import com.sun.source.tree.CompilationUnitTree;
import com.sun.source.tree.MethodTree;
import com.sun.source.util.TreePath;
import lark.Json;

import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Deterministic, offline educational explanation engine ("Lark Smart Explain").
 * Uses compiler diagnostic codes, AST context, and symbol/type info — never generative AI.
 */
public final class SmartExplain {
    private SmartExplain() {}

    private static final Pattern NON_STATIC = Pattern.compile("non-static\\s+(variable|method)\\s+(\\S+)\\s+cannot be referenced from a static context");
    private static final Pattern INCOMPATIBLE = Pattern.compile("incompatible types:\\s*(.+?)\\s+cannot be converted to\\s+(.+)", Pattern.CASE_INSENSITIVE);
    private static final Pattern LOSSY = Pattern.compile("possible lossy conversion from\\s+(\\w+)\\s+to\\s+(\\w+)", Pattern.CASE_INSENSITIVE);
    private static final Pattern UNREPORTED = Pattern.compile("unreported exception\\s+([\\w.]+)");
    private static final Pattern SYMBOL = Pattern.compile("symbol:\\s*(variable|method|class|interface|enum|package|constructor)\\s+(\\S+)");

    public static Json.Obj explain(JavaEngine.AnalysisSnapshot snap, DiagnosticModel.DiagnosticItem diag, List<DiagnosticModel.CodeAction> actions) {
        String code = diag.code() == null ? "" : diag.code();
        String msg = diag.message() == null ? "" : diag.message();
        String lower = msg.toLowerCase(Locale.ROOT);

        String whatWrong = diag.plain() != null && !diag.plain().isBlank() ? diag.plain() : msg;
        String whyJava;
        String concept;
        String detail;

        if (code.contains("non-static.cant.be.ref") || NON_STATIC.matcher(msg).find()) {
            Matcher m = NON_STATIC.matcher(msg);
            String kind = m.find() ? m.group(1) : "member";
            String name = m.groupCount() >= 2 && m.hitEnd() ? "this " + kind : (m.find(0) ? m.group(2) : "it");
            whyJava = "Your static method (such as `main`) belongs to the class itself, not to any specific object. "
                    + "The " + kind + " `" + name + "` belongs to an individual object of the class, so Java needs to know which object's `" + name + "` you mean.";
            concept = "Static vs. Instance Members";
            detail = "In Java, `static` members are shared by the whole class and exist before any object is created with `new`. "
                    + "Instance members only exist inside an object. You can either create an object (e.g. `new MyClass()." + name + "`) or mark `" + name + "` as `static` if it doesn't depend on object state.";
        } else if (code.contains("missing.ret.stmt") || lower.contains("missing return statement")) {
            MethodTree enclosing = FixContext.enclosingMethod(snap, diag);
            String retType = enclosing != null && enclosing.getReturnType() != null ? enclosing.getReturnType().toString() : "a value";
            String methodName = enclosing != null ? enclosing.getName().toString() : "this method";
            whyJava = "The method `" + methodName + "` promises to return `" + retType + "`, so every possible path through the method must reach a `return` statement.";
            concept = "Method Return Types & Control Flow";
            detail = "Even if an `if` branch returns a value, Java checks that the `else` or fall-through path also returns `" + retType + "` (or change the return type to `void` if nothing should be returned).";
        } else if (code.contains("prob.found.req") || INCOMPATIBLE.matcher(msg).find() || LOSSY.matcher(msg).find()) {
            Matcher m = INCOMPATIBLE.matcher(msg);
            Matcher l = LOSSY.matcher(msg);
            String found = "one type";
            String expected = "another type";
            if (m.find()) {
                found = m.group(1).trim();
                expected = m.group(2).trim();
            } else if (l.find()) {
                found = l.group(1).trim();
                expected = l.group(2).trim();
            }
            whyJava = "Java is strongly typed: it won't automatically turn `" + found + "` into `" + expected + "` if data or precision could be lost or the types are unrelated.";
            concept = "Static Typing & Type Conversion";
            detail = "Expected `" + expected + "`, but got `" + found + "`. You can change the variable/return type to `" + found + "`, convert/round the value explicitly, or cast with `(" + expected + ")` if narrowing is intentional.";
        } else if (code.contains("unreported.exception") || UNREPORTED.matcher(msg).find()) {
            Matcher m = UNREPORTED.matcher(msg);
            String ex = m.find() ? m.group(1) : "a checked exception";
            whyJava = "Code on this line can throw the checked exception `" + ex + "`. Java requires checked exceptions to be either caught with `try/catch` or declared in the method's `throws` clause.";
            concept = "Checked Exceptions";
            detail = "Checked exceptions represent recoverable conditions (like missing files or I/O errors). Wrap the call in `try { ... } catch (" + ex + " e) { ... }` to handle it here, or add `throws` to pass responsibility to callers.";
        } else if (code.contains("expected") && msg.contains("';'")) {
            whyJava = "Every Java statement (variable declarations, assignments, method calls, `return`) must end with a semicolon `;` so the compiler knows where the statement finishes.";
            concept = "Statement Terminators";
            detail = "Check the highlighted line (or the end of a multi-line call just above it). Avoid putting `;` after `if (...)`, `for (...)`, `while (...)`, or method headers.";
        } else if (code.contains("cant.resolve") || lower.contains("cannot find symbol")) {
            Matcher s = SYMBOL.matcher(msg);
            String kind = s.find() ? s.group(1) : "symbol";
            String name = s.hitEnd() ? "that name" : s.group(2);
            whyJava = "The compiler looked in the current scope, enclosing class, and imports, and could not find a " + kind + " named `" + name + "`.";
            concept = "Scope, Declarations & Imports";
            detail = "Common causes: a typo in `" + name + "`, using a variable declared inside another `{ ... }` block, or forgetting an `import` for a class from another package (like `java.util.ArrayList`).";
        } else if ("lark.string.eq".equals(code)) {
            whyJava = "For objects like `String`, `==` compares memory addresses (whether two references point to the exact same object), not the characters inside the strings.";
            concept = "Reference Equality (`==`) vs. Content Equality (`.equals()`)";
            detail = "Two `String` objects with identical text (e.g. from `Scanner` input vs. a literal) can be `false` with `==`. `Objects.equals(a, b)` safely compares text even if either string is `null`.";
        } else if ("lark.unused.import".equals(code) || "lark.duplicate.import".equals(code)) {
            whyJava = "This `import` statement isn't needed by any code in the file, which adds clutter.";
            concept = "Clean Imports";
            detail = "Removing unused or duplicate imports keeps your file tidy without changing program behavior.";
        } else if ("lark.empty.control".equals(code)) {
            whyJava = "A semicolon `;` immediately after `if (...)`, `for (...)`, or `while (...)` acts as an empty body, so the indented block below always runs unconditionally.";
            concept = "Control-Flow Blocks";
            detail = "Remove the stray `;` and wrap the intended body in `{ ... }`.";
        } else if ("lark.missing.override".equals(code)) {
            whyJava = "This method matches a method in a parent class or interface. Without `@Override`, a small typo in the method name or parameter list silently creates a new method instead of overriding.";
            concept = "Inheritance & `@Override`";
            detail = "Adding `@Override` asks the compiler to double-check that you really are overriding a parent method.";
        } else {
            whyJava = diag.hint() != null && !diag.hint().isBlank() ? diag.hint() : "Java reported a compilation or quality issue at this location.";
            concept = "Java Language Rules";
            detail = "Inspect the highlighted line and surrounding types/braces. Original compiler message: " + msg;
        }

        Json.Arr fixesArr = new Json.Arr();
        if (actions != null) {
            for (DiagnosticModel.CodeAction a : actions) {
                fixesArr.add(new Json.Obj()
                        .put("title", a.title())
                        .put("safety", a.safety())
                        .put("consequence", a.consequence() == null ? "" : a.consequence()));
            }
        }

        return new Json.Obj()
                .put("diagnosticId", diag.id())
                .put("code", code)
                .put("where", diag.file() + ":" + diag.startLine() + ":" + diag.startCol())
                .put("whatWrong", whatWrong)
                .put("whyJava", whyJava)
                .put("concept", concept)
                .put("detail", detail)
                .put("possibleFixes", fixesArr);
    }
}
