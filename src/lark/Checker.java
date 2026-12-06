package lark;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;

/**
 * Compile-only check for live Problems feedback, delegated to SmartBuild so JAR dependencies,
 * virtual multi-public-class splitting, and SourceMap diagnostics match full builds cleanly.
 */
public final class Checker {
    public Checker() {}

    public Json.Obj check(Path project) {
        return check(project, Map.of(), "smartbuild");
    }

    public Json.Obj check(Path project, Map<String, String> overlays, String mode) {
        if (project == null || !Files.isDirectory(project)) {
            throw new RequestFail(400, "No project folder.");
        }
        try {
            SmartBuild.BuildOutcome outcome = SmartBuild.build(
                    project, overlays, mode, "check", "", null,
                    false, false, true, false, 45);
            Json.Arr problems = new Json.Arr();
            for (Runner.Problem problem : SmartBuild.toRunnerProblems(outcome.diagnostics)) {
                problems.add(new Json.Obj()
                        .put("file", problem.file())
                        .put("line", problem.line())
                        .put("column", problem.column())
                        .put("severity", problem.severity())
                        .put("message", problem.message())
                        .put("plain", problem.plain())
                        .put("hint", problem.hint())
                        .put("category", problem.category())
                        .put("stage", problem.stage())
                        .put("mapped", problem.mapped())
                        .put("source", "compile"));
            }
            boolean clean = outcome.ok && problems.size() == 0;
            return new Json.Obj()
                    .put("ok", true)
                    .put("engine", outcome.engine)
                    .put("mode", outcome.mode)
                    .put("category", outcome.category)
                    .put("problems", problems)
                    .put("notices", outcome.notices)
                    .put("entryPoints", outcome.entryPoints)
                    .put("clean", clean)
                    .put("exitCode", outcome.exitCode);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new RequestFail(500, "Compile check interrupted.");
        } catch (IOException e) {
            throw new RequestFail(500, e.getMessage() == null ? "Check failed." : e.getMessage());
        }
    }
}
