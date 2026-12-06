//! Bounded single-pass automatic recovery strictly limited to SmartBuild infrastructure defects.

use crate::cache::invalidate_build_dir;
use crate::compiler::{execute_compile_once, BuildResult};
use crate::model::{BuildRequest, ErrorCategory};

pub fn compile_with_bounded_recovery(req: &BuildRequest) -> BuildResult {
    let first = execute_compile_once(req);
    if first.ok {
        return first;
    }

    // NEVER retry student code errors, config errors, missing dependencies, missing JDK, timeout, or cancel.
    let recoverable_infra = matches!(
        first.primary_category,
        ErrorCategory::SmartBuildTransformationError | ErrorCategory::LarkInternalError
    ) && !req.clean_rebuild;

    if !recoverable_infra {
        return first;
    }

    // Single bounded recovery attempt: clean internal .lark-smartbuild state and rebuild cleanly once.
    invalidate_build_dir(&req.project_dir);
    let mut clean_req = req.clone();
    clean_req.clean_rebuild = true;
    let mut retry = execute_compile_once(&clean_req);
    if retry.ok {
        retry.recovered_from_infra = true;
    }
    retry
}
