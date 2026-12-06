package lark.intel;

import lark.Json;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Standardized diagnostic, edit, and code-action models for Lark's Java intelligence engine.
 */
public final class DiagnosticModel {
    private DiagnosticModel() {}

    public record TextEdit(
            String file,
            int startLine,
            int startCol,
            int endLine,
            int endCol,
            String newText
    ) {
        public Json.Obj toJson() {
            return new Json.Obj()
                    .put("file", file)
                    .put("startLine", startLine)
                    .put("startCol", startCol)
                    .put("endLine", endLine)
                    .put("endCol", endCol)
                    .put("newText", newText);
        }
    }

    public record DiagnosticItem(
            String id,
            String source,
            String code,
            String severity,
            String category,
            String file,
            int startLine,
            int startCol,
            int endLine,
            int endCol,
            int startOffset,
            int endOffset,
            String message,
            String plain,
            String hint,
            long docVersion,
            boolean cascading,
            String relatedTo,
            String fingerprint
    ) {
        public Json.Obj toJson(int actionCount) {
            Json.Obj obj = new Json.Obj()
                    .put("id", id)
                    .put("source", source)
                    .put("code", code)
                    .put("severity", severity)
                    .put("category", category)
                    .put("file", file)
                    .put("line", startLine)
                    .put("column", startCol)
                    .put("startLine", startLine)
                    .put("startCol", startCol)
                    .put("endLine", endLine)
                    .put("endCol", endCol)
                    .put("startOffset", startOffset)
                    .put("endOffset", endOffset)
                    .put("message", message)
                    .put("plain", plain == null ? "" : plain)
                    .put("hint", hint == null ? "" : hint)
                    .put("docVersion", docVersion)
                    .put("cascading", cascading)
                    .put("fingerprint", fingerprint)
                    .put("actionCount", actionCount);
            if (relatedTo != null && !relatedTo.isEmpty()) {
                obj.put("relatedTo", relatedTo);
            }
            return obj;
        }
    }

    public record CodeAction(
            String id,
            String diagnosticId,
            String title,
            String description,
            String consequence,
            String safety,
            List<TextEdit> edits,
            boolean validated,
            boolean resolvedTarget,
            int introducedErrors,
            int introducedWarnings,
            String validationNote,
            String preview,
            List<String> affectedFiles
    ) {
        public Json.Obj toJson() {
            Json.Arr editsArr = new Json.Arr();
            for (TextEdit edit : edits) editsArr.add(edit.toJson());
            Json.Arr filesArr = new Json.Arr();
            for (String f : affectedFiles) filesArr.add(f);
            return new Json.Obj()
                    .put("id", id)
                    .put("diagnosticId", diagnosticId)
                    .put("title", title)
                    .put("description", description)
                    .put("consequence", consequence == null ? "" : consequence)
                    .put("safety", safety)
                    .put("edits", editsArr)
                    .put("validated", validated)
                    .put("resolvedTarget", resolvedTarget)
                    .put("introducedErrors", introducedErrors)
                    .put("introducedWarnings", introducedWarnings)
                    .put("validationNote", validationNote == null ? "" : validationNote)
                    .put("preview", preview == null ? "" : preview)
                    .put("affectedFiles", filesArr);
        }
    }

    public record ValidationResult(
            boolean validated,
            boolean resolvedTarget,
            int introducedErrors,
            int introducedWarnings,
            String note
    ) {}

    /** Convert 1-based (line, col) to 0-based character offset in source (handles LF and CRLF). */
    public static int lineColToOffset(String source, int line1, int col1) {
        if (source == null) return 0;
        int targetLine = Math.max(1, line1);
        int targetCol = Math.max(1, col1);
        int line = 1;
        int i = 0;
        int len = source.length();
        while (i < len && line < targetLine) {
            char c = source.charAt(i++);
            if (c == '\r') {
                if (i < len && source.charAt(i) == '\n') i++;
                line++;
            } else if (c == '\n') {
                line++;
            }
        }
        int lineStart = i;
        int col = 1;
        while (i < len && col < targetCol) {
            char c = source.charAt(i);
            if (c == '\r' || c == '\n') break;
            i++;
            col++;
        }
        return Math.max(lineStart, Math.min(i, len));
    }

    /** Convert 0-based character offset to 1-based [line, col]. */
    public static int[] offsetToLineCol(String source, int offset) {
        if (source == null || offset <= 0) return new int[]{1, 1};
        int clamped = Math.min(offset, source.length());
        int line = 1;
        int col = 1;
        for (int i = 0; i < clamped; i++) {
            char c = source.charAt(i);
            if (c == '\r') {
                if (i + 1 < clamped && source.charAt(i + 1) == '\n') i++;
                line++;
                col = 1;
            } else if (c == '\n') {
                line++;
                col = 1;
            } else {
                col++;
            }
        }
        return new int[]{line, col};
    }

    /**
     * Apply a list of TextEdits to a single file's source text.
     * Validates bounds and rejects overlapping edits.
     */
    public static String applyEdits(String source, List<TextEdit> edits) {
        if (edits == null || edits.isEmpty()) return source;
        String base = source == null ? "" : source;
        record OffsetEdit(int start, int end, String newText) {}
        List<OffsetEdit> resolved = new ArrayList<>(edits.size());
        for (TextEdit edit : edits) {
            int start = lineColToOffset(base, edit.startLine(), edit.startCol());
            int end = lineColToOffset(base, edit.endLine(), edit.endCol());
            if (end < start) {
                throw new IllegalArgumentException("Invalid edit range: end before start");
            }
            resolved.add(new OffsetEdit(start, end, edit.newText() == null ? "" : edit.newText()));
        }
        resolved.sort(Comparator.comparingInt(OffsetEdit::start).thenComparingInt(OffsetEdit::end).reversed());
        int prevStart = Integer.MAX_VALUE;
        StringBuilder sb = new StringBuilder(base);
        for (OffsetEdit oe : resolved) {
            if (oe.end() > prevStart) {
                throw new IllegalArgumentException("Overlapping edits detected");
            }
            sb.replace(oe.start(), oe.end(), oe.newText());
            prevStart = oe.start();
        }
        return sb.toString();
    }

    /** Build compact per-hunk unified diff previews around each edited region. */
    public static String buildDiffPreview(Map<String, String> originalFiles, List<TextEdit> edits) {
        if (edits == null || edits.isEmpty()) return "";
        Map<String, List<TextEdit>> byFile = new LinkedHashMap<>();
        for (TextEdit e : edits) {
            byFile.computeIfAbsent(e.file(), k -> new ArrayList<>()).add(e);
        }
        StringBuilder out = new StringBuilder();
        for (Map.Entry<String, List<TextEdit>> entry : byFile.entrySet()) {
            String file = entry.getKey();
            String orig = originalFiles.getOrDefault(file, "");
            List<TextEdit> sorted = new ArrayList<>(entry.getValue());
            sorted.sort(Comparator.comparingInt(TextEdit::startLine).thenComparingInt(TextEdit::startCol));

            // Group edits within 3 lines into separate hunks so unrelated lines between far-apart edits are never shown.
            List<List<TextEdit>> clusters = new ArrayList<>();
            for (TextEdit e : sorted) {
                if (clusters.isEmpty()) {
                    List<TextEdit> c = new ArrayList<>();
                    c.add(e);
                    clusters.add(c);
                } else {
                    List<TextEdit> prev = clusters.get(clusters.size() - 1);
                    int prevMaxEnd = prev.stream().mapToInt(TextEdit::endLine).max().orElse(0);
                    if (e.startLine() <= prevMaxEnd + 3) {
                        prev.add(e);
                    } else {
                        List<TextEdit> c = new ArrayList<>();
                        c.add(e);
                        clusters.add(c);
                    }
                }
            }

            if (byFile.size() > 1) {
                out.append("--- ").append(file).append('\n');
            }
            String[] oldLines = orig.split("\r?\n", -1);
            for (int cIdx = 0; cIdx < clusters.size(); cIdx++) {
                List<TextEdit> cluster = clusters.get(cIdx);
                String patched;
                try {
                    patched = applyEdits(orig, cluster);
                } catch (IllegalArgumentException ex) {
                    continue;
                }
                String[] newLines = patched.split("\r?\n", -1);
                int prefix = 0;
                int maxPrefix = Math.min(oldLines.length, newLines.length);
                while (prefix < maxPrefix && oldLines[prefix].equals(newLines[prefix])) prefix++;
                int suffix = 0;
                while (suffix < (oldLines.length - prefix) && suffix < (newLines.length - prefix)
                        && oldLines[oldLines.length - 1 - suffix].equals(newLines[newLines.length - 1 - suffix])) {
                    suffix++;
                }
                int hunkStart = Math.max(0, prefix - 1);
                int oldHunkEnd = Math.min(oldLines.length, oldLines.length - suffix + 1);
                int newHunkEnd = Math.min(newLines.length, newLines.length - suffix + 1);
                if (clusters.size() > 1) {
                    out.append("@@ Line ").append(prefix + 1).append(" @@\n");
                }
                for (int i = hunkStart; i < prefix; i++) {
                    out.append("  ").append(oldLines[i]).append('\n');
                }
                for (int i = prefix; i < oldLines.length - suffix; i++) {
                    out.append("- ").append(oldLines[i]).append('\n');
                }
                for (int i = prefix; i < newLines.length - suffix; i++) {
                    out.append("+ ").append(newLines[i]).append('\n');
                }
                for (int i = oldLines.length - suffix; i < oldHunkEnd && i < newHunkEnd; i++) {
                    out.append("  ").append(oldLines[i]).append('\n');
                }
            }
        }
        return out.toString().stripTrailing();
    }

    /** Detect dominant line ending in source (\r\n or \n). */
    public static String lineEnding(String source) {
        if (source != null && source.contains("\r\n")) return "\r\n";
        return "\n";
    }

    /** Extract the 1-based line text from source. */
    public static String lineText(String source, int line1) {
        if (source == null || line1 < 1) return "";
        String[] lines = source.split("\r?\n", -1);
        if (line1 - 1 >= lines.length) return "";
        return lines[line1 - 1];
    }

    /** Stable short SHA-256 fingerprint for dismissal tracking. */
    public static String fingerprint(String file, String code, String contextText) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            String payload = (file == null ? "" : file) + "\0" + (code == null ? "" : code)
                    + "\0" + (contextText == null ? "" : contextText.trim());
            byte[] digest = md.digest(payload.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest, 0, 8);
        } catch (Exception e) {
            return Integer.toHexString((file + ":" + code + ":" + contextText).hashCode());
        }
    }
}
