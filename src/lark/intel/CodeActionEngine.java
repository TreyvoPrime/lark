package lark.intel;

import lark.Json;

import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Orchestrates modular FixProviders, in-memory candidate validation, ranking, and safe batch Fix-All.
 */
public final class CodeActionEngine {
    public record SelectionTarget(String id, String title, String file) {}

    private static final long BATCH_BUDGET_MS = 10_000L;
    private static final List<FixProvider> PROVIDERS = List.of(
            new SyntaxFixProvider(),
            new ImportFixProvider(),
            new TypeFixProvider(),
            new ExceptionFixProvider(),
            new OopFixProvider(),
            new QualityFixProvider()
    );

    private CodeActionEngine() {}

    /** Generate, optionally validate, and rank CodeActions for a single diagnostic. */
    public static List<DiagnosticModel.CodeAction> actionsFor(
            JavaEngine.AnalysisSnapshot snap,
            DiagnosticModel.DiagnosticItem diag,
            boolean validate
    ) {
        if (snap == null || diag == null) return List.of();
        if (validate) {
            List<DiagnosticModel.CodeAction> cached = snap.cachedActions.get(diag.id());
            if (cached != null) return cached;
        }
        List<DiagnosticModel.CodeAction> raw = new ArrayList<>();
        for (FixProvider provider : PROVIDERS) {
            try {
                provider.provide(snap, diag, raw);
            } catch (Exception ignored) {
                // Never let one provider crash action generation for others.
            }
        }
        if (raw.isEmpty()) {
            if (validate) snap.cachedActions.put(diag.id(), List.of());
            return List.of();
        }

        List<DiagnosticModel.CodeAction> out = new ArrayList<>(raw.size());
        for (DiagnosticModel.CodeAction a : raw) {
            if (validate) {
                DiagnosticModel.ValidationResult vr = JavaEngine.get().validateEdits(snap, diag, a.edits());
                // 100% certainty rule: only recommend fixes proven to resolve the target with 0 new errors.
                if (!vr.validated() || !vr.resolvedTarget() || vr.introducedErrors() > 0) {
                    continue;
                }
                out.add(new DiagnosticModel.CodeAction(
                        a.id(), a.diagnosticId(), a.title(), a.description(), a.consequence(),
                        a.safety(), a.edits(), true, true,
                        0, vr.introducedWarnings(), vr.note(),
                        a.preview(), a.affectedFiles()
                ));
            } else {
                out.add(new DiagnosticModel.CodeAction(
                        a.id(), a.diagnosticId(), a.title(), a.description(), a.consequence(),
                        a.safety(), a.edits(), false, false, 0, 0, "Unverified",
                        a.preview(), a.affectedFiles()
                ));
            }
        }

        // Rank: safe > review > complex, then fewer introduced warnings.
        out.sort(Comparator
                .comparingInt((DiagnosticModel.CodeAction a) -> safetyRank(a.safety()))
                .thenComparingInt(DiagnosticModel.CodeAction::introducedWarnings));
        if (validate) {
            List<DiagnosticModel.CodeAction> frozen = List.copyOf(out);
            snap.cachedActions.put(diag.id(), frozen);
            return frozen;
        }
        return out;
    }

    /** Filter actions according to user Quick Fix strength: conservative, balanced, or aggressive. */
    public static List<DiagnosticModel.CodeAction> filterByStrength(
            List<DiagnosticModel.CodeAction> actions,
            String strength
    ) {
        if (actions == null || actions.isEmpty()) return List.of();
        if ("aggressive".equals(strength)) return actions;
        boolean allowReview = !"conservative".equals(strength);
        List<DiagnosticModel.CodeAction> filtered = new ArrayList<>(actions.size());
        for (DiagnosticModel.CodeAction a : actions) {
            if ("safe".equals(a.safety())) filtered.add(a);
            else if (allowReview && "review".equals(a.safety())) filtered.add(a);
        }
        return filtered;
    }

    private static int safetyRank(String safety) {
        return switch (safety) {
            case "safe" -> 0;
            case "review" -> 1;
            default -> 2;
        };
    }

    /**
     * Collect safe, non-overlapping candidate fixes for a file (or whole project when targetFile is null/blank).
     * Applies iteratively in memory so every included fix is validated against the updated state.
     */
    public static Json.Obj fixAllPlan(
            Path project,
            Map<String, String> overlays,
            long version,
            String targetFile,
            boolean safeOnly
    ) throws Exception {
        JavaEngine engine = JavaEngine.get();
        JavaEngine.AnalysisSnapshot latest = engine.getLatestSnapshot(project);
        JavaEngine.AnalysisSnapshot snap = (latest != null && latest.version == version && overlays.equals(latest.sources))
                ? latest
                : engine.analyze(project, overlays, version, JavaEngine.AnalysisOptions.DEFAULT);
        Map<String, String> working = new LinkedHashMap<>(snap.sources);
        String normTarget = normalizeRelPath(targetFile);

        Json.Arr items = new Json.Arr();
        List<String> appliedIds = new ArrayList<>();
        Set<String> unfixableKeys = new HashSet<>();
        int maxRounds = 12;
        long deadlineMs = System.currentTimeMillis() + BATCH_BUDGET_MS;
        boolean partial = false;

        for (int round = 0; round < maxRounds; round++) {
            if (System.currentTimeMillis() > deadlineMs) {
                partial = true;
                break;
            }
            boolean progress = false;
            JavaEngine.AnalysisSnapshot curSnap = round == 0 ? snap : engine.analyze(project, working, version, JavaEngine.AnalysisOptions.DEFAULT);
            for (DiagnosticModel.DiagnosticItem diag : curSnap.diagnostics) {
                if (System.currentTimeMillis() > deadlineMs) {
                    partial = true;
                    break;
                }
                String normDiagFile = normalizeRelPath(diag.file());
                if (!normTarget.isEmpty() && !normTarget.equals(normDiagFile)) continue;
                String diagKey = normDiagFile + "\0" + (diag.code() == null ? "" : diag.code()) + "\0" + (diag.fingerprint() == null ? "" : diag.fingerprint());
                if (unfixableKeys.contains(diagKey)) continue;

                List<DiagnosticModel.CodeAction> actions = actionsFor(curSnap, diag, true);
                if (actions.isEmpty()) {
                    unfixableKeys.add(diagKey);
                    continue;
                }
                DiagnosticModel.CodeAction best = actions.get(0);
                if (safeOnly && !"safe".equals(best.safety())) continue;
                if (!best.validated() || !best.resolvedTarget() || best.introducedErrors() > 0) continue;
                if (appliedIds.contains(best.id())) continue;

                // Apply all edits for this action grouped per file so multi-edit offsets never shift mid-action.
                try {
                    applyEditsByFile(working, best.edits());
                    appliedIds.add(best.id());
                    items.add(best.toJson());
                    progress = true;
                    break; // Re-analyze after each action so line/col offsets never go stale!
                } catch (Exception ignored) {
                    // Skip conflicting edit.
                }
            }
            if (!progress || partial) break;
        }

        // Return updated file contents for changed files so frontend can apply transactionally.
        Json.Obj updatedFiles = diffWorking(snap.sources, working);
        return new Json.Obj()
                .put("ok", true)
                .put("actions", items)
                .put("updatedFiles", updatedFiles)
                .put("count", appliedIds.size())
                .put("partial", partial);
    }

    /**
     * Apply a user-selected list of Quick Fix actions sequentially in memory with re-analysis between edits,
     * so selecting multiple or all fixes never suffers from stale versions or shifted line numbers.
     */
    public static Json.Obj applySelectedPlan(
            Path project,
            Map<String, String> overlays,
            long version,
            String targetFile,
            List<SelectionTarget> selectedTargets
    ) throws Exception {
        JavaEngine engine = JavaEngine.get();
        JavaEngine.AnalysisSnapshot latest = engine.getLatestSnapshot(project);
        JavaEngine.AnalysisSnapshot snap = (latest != null && latest.version == version && overlays.equals(latest.sources))
                ? latest
                : engine.analyze(project, overlays, version, JavaEngine.AnalysisOptions.DEFAULT);
        Map<String, String> working = new LinkedHashMap<>(snap.sources);
        String normTarget = normalizeRelPath(targetFile);

        List<SelectionTarget> remaining = new ArrayList<>();
        if (selectedTargets != null) {
            for (SelectionTarget t : selectedTargets) {
                if (t != null && (!t.id().isBlank() || !t.title().isBlank())) remaining.add(t);
            }
        }
        Json.Arr items = new Json.Arr();
        int appliedCount = 0;
        long deadlineMs = System.currentTimeMillis() + BATCH_BUDGET_MS + 2000L;
        int maxRounds = Math.min(32, remaining.size() + 4);

        for (int round = 0; round < maxRounds && !remaining.isEmpty(); round++) {
            if (System.currentTimeMillis() > deadlineMs) break;
            boolean progress = false;
            JavaEngine.AnalysisSnapshot curSnap = round == 0 ? snap : engine.analyze(project, working, version, JavaEngine.AnalysisOptions.DEFAULT);

            outer:
            for (int tIdx = 0; tIdx < remaining.size(); tIdx++) {
                SelectionTarget target = remaining.get(tIdx);
                String tNormFile = normalizeRelPath(target.file());
                for (DiagnosticModel.DiagnosticItem diag : curSnap.diagnostics) {
                    String normDiagFile = normalizeRelPath(diag.file());
                    if (!normTarget.isEmpty() && tNormFile.isEmpty() && !normTarget.equals(normDiagFile)) continue;
                    if (!tNormFile.isEmpty() && !tNormFile.equals(normDiagFile)) continue;
                    List<DiagnosticModel.CodeAction> actions = actionsFor(curSnap, diag, true);
                    for (DiagnosticModel.CodeAction cand : actions) {
                        if (!cand.validated() || !cand.resolvedTarget() || cand.introducedErrors() > 0) continue;
                        boolean exact = !target.id().isEmpty() && target.id().equals(cand.id());
                        boolean titleMatch = !target.title().isEmpty() && target.title().equals(cand.title());
                        if (exact || titleMatch) {
                            try {
                                applyEditsByFile(working, cand.edits());
                                remaining.remove(tIdx);
                                appliedCount++;
                                items.add(cand.toJson());
                                progress = true;
                                break outer;
                            } catch (Exception ignored) {
                                // Try next candidate if edits conflict.
                            }
                        }
                    }
                }
            }
            if (!progress) break;
        }

        Json.Obj updatedFiles = diffWorking(snap.sources, working);
        return new Json.Obj()
                .put("ok", true)
                .put("actions", items)
                .put("updatedFiles", updatedFiles)
                .put("count", appliedCount)
                .put("skipped", remaining.size());
    }

    private static void applyEditsByFile(Map<String, String> working, List<DiagnosticModel.TextEdit> edits) {
        if (edits == null || edits.isEmpty()) return;
        Map<String, List<DiagnosticModel.TextEdit>> byFile = new LinkedHashMap<>();
        for (DiagnosticModel.TextEdit e : edits) {
            byFile.computeIfAbsent(e.file(), k -> new ArrayList<>()).add(e);
        }
        for (Map.Entry<String, List<DiagnosticModel.TextEdit>> entry : byFile.entrySet()) {
            String orig = working.getOrDefault(entry.getKey(), "");
            working.put(entry.getKey(), DiagnosticModel.applyEdits(orig, entry.getValue()));
        }
    }

    private static Json.Obj diffWorking(Map<String, String> baseSources, Map<String, String> working) {
        Json.Obj updatedFiles = new Json.Obj();
        for (Map.Entry<String, String> entry : working.entrySet()) {
            if (!entry.getValue().equals(baseSources.get(entry.getKey()))) {
                updatedFiles.put(entry.getKey(), entry.getValue());
            }
        }
        return updatedFiles;
    }

    private static String normalizeRelPath(String path) {
        if (path == null) return "";
        String norm = path.replace('\\', '/').trim();
        while (norm.startsWith("./")) norm = norm.substring(2);
        while (norm.startsWith("/")) norm = norm.substring(1);
        return norm;
    }
}
