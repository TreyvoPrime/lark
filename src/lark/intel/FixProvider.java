package lark.intel;

import java.util.List;

/**
 * Modular provider of Quick Fix code actions for a given diagnostic.
 */
public interface FixProvider {
    void provide(
            JavaEngine.AnalysisSnapshot snap,
            DiagnosticModel.DiagnosticItem diag,
            List<DiagnosticModel.CodeAction> out
    );
}
