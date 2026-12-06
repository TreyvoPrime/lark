use std::{
    collections::BTreeMap,
    env, fs,
    io::{self, BufRead, BufReader, Read, Write},
    path::Path,
    process::{Command, Stdio},
};
mod account_rpc;
mod chromatic_rpc;
mod json_lite;
mod keybindings;
mod search;
mod settings;
mod smartbuild_rpc;
mod terminal;
mod workspace;

// Git emits one line per changed path by default; quoted filenames cannot add lines.
fn summarize<R: BufRead>(mut input: R) -> io::Result<String> {
    let mut line = Vec::new();
    let first = if input.read_until(b'\n', &mut line)? > 0 {
        String::from_utf8_lossy(&line)
            .trim_end_matches(['\r', '\n'])
            .to_owned()
    } else {
        String::new()
    };
    let branch = first.strip_prefix("## ").unwrap_or("repository");
    let mut count = 0usize;
    loop {
        line.clear();
        if input.read_until(b'\n', &mut line)? == 0 {
            break;
        }
        count += 1;
    }
    Ok(if count == 0 {
        format!("{branch} · clean")
    } else {
        format!("{branch} · {count} changed")
    })
}
fn git_status() -> io::Result<()> {
    let mut git = Command::new("git")
        .args([
            "--no-optional-locks",
            "status",
            "--porcelain=v1",
            "--branch",
        ])
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let output = summarize(BufReader::new(git.stdout.take().expect("stdout piped")));
    let status = git.wait()?;
    if status.success() {
        println!("{}", output?);
        Ok(())
    } else {
        Err(io::Error::other("git status failed"))
    }
}
fn shell() -> io::Result<()> {
    let mut args = env::args_os().skip(2);
    let program = args
        .next()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "missing shell"))?;
    let status = Command::new(program)
        .args(args)
        .stdin(Stdio::inherit())
        .stdout(Stdio::inherit())
        .stderr(Stdio::inherit())
        .status()?;
    if status.success() {
        Ok(())
    } else {
        Err(io::Error::other(format!("shell exited: {status}")))
    }
}
fn write_file(path: &Path, input: &mut dyn Read) -> io::Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "missing parent directory"))?;
    fs::create_dir_all(parent)?;
    let mut temp_name = path.as_os_str().to_os_string();
    temp_name.push(".larktmp");
    let temp = std::path::PathBuf::from(temp_name);
    let mut file = fs::File::create(&temp)?;
    io::copy(input, &mut file)?;
    file.flush()?;
    drop(file);
    fs::rename(temp, path)
}

fn delete_path(path: &Path) -> io::Result<()> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(value) => value,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    };
    if metadata.file_type().is_symlink() {
        #[cfg(windows)]
        {
            return fs::remove_file(path).or_else(|_| fs::remove_dir(path));
        }
        #[cfg(not(windows))]
        {
            return fs::remove_file(path);
        }
    }
    if metadata.is_dir() {
        fs::remove_dir_all(path)
    } else {
        fs::remove_file(path)
    }
}

#[cfg(windows)]
fn move_new(source: &Path, target: &Path) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" {
        fn MoveFileW(source: *const u16, target: *const u16) -> i32;
    }
    let source: Vec<u16> = source.as_os_str().encode_wide().chain(Some(0)).collect();
    let target: Vec<u16> = target.as_os_str().encode_wide().chain(Some(0)).collect();
    if unsafe { MoveFileW(source.as_ptr(), target.as_ptr()) } != 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
fn move_new(source: &Path, target: &Path) -> io::Result<()> {
    use std::{ffi::CString, os::unix::ffi::OsStrExt};
    let source = CString::new(source.as_os_str().as_bytes())
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "invalid source"))?;
    let target = CString::new(target.as_os_str().as_bytes())
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "invalid target"))?;
    #[cfg(target_os = "linux")]
    let result = {
        extern "C" {
            fn renameat2(
                olddirfd: i32,
                oldpath: *const i8,
                newdirfd: i32,
                newpath: *const i8,
                flags: u32,
            ) -> i32;
        }
        unsafe { renameat2(-100, source.as_ptr(), -100, target.as_ptr(), 1) }
    };
    #[cfg(target_os = "macos")]
    let result = {
        extern "C" {
            fn renamex_np(from: *const i8, to: *const i8, flags: u32) -> i32;
        }
        unsafe { renamex_np(source.as_ptr(), target.as_ptr(), 4) }
    };
    if result == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
fn move_new(_source: &Path, _target: &Path) -> io::Result<()> {
    Err(io::Error::new(
        io::ErrorKind::Unsupported,
        "exclusive rename unsupported",
    ))
}

fn move_path(source: &Path, target: &Path) -> io::Result<()> {
    fs::create_dir_all(
        target
            .parent()
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "missing parent"))?,
    )?;
    move_new(source, target)
}

fn skip_project_path(path: &str) -> bool {
    path.split('/')
        .any(|part| part.starts_with('.') || part == "out" || part == "bin")
        || path.ends_with(".class")
}

fn collect_project(
    root: &Path,
    dir: &Path,
    entries: &mut Vec<std::path::PathBuf>,
) -> io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        let rel = path.strip_prefix(root).map_err(io::Error::other)?;
        let rel = rel
            .to_str()
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "invalid filename"))?
            .replace('\\', "/");
        let file_type = entry.file_type()?;
        if !skip_project_path(&rel) {
            entries.push(path.clone());
        }
        // Java Files.walk does not follow directory symlinks. Do not prune .class
        // directories because their children can still be visible under Java rules.
        if file_type.is_dir()
            && !rel
                .split('/')
                .any(|part| part.starts_with('.') || part == "out" || part == "bin")
        {
            collect_project(root, &path, entries)?;
        }
    }
    Ok(())
}

fn project_read(root: &Path, out: &mut dyn Write) -> io::Result<()> {
    let mut entries = Vec::new();
    collect_project(root, root, &mut entries)?;
    entries.sort();
    for path in entries {
        let rel = path
            .strip_prefix(root)
            .map_err(io::Error::other)?
            .to_str()
            .ok_or_else(|| io::Error::other("invalid filename"))?
            .replace('\\', "/");
        let metadata = fs::metadata(&path)?;
        let (kind, content) = if metadata.is_dir() {
            (1u8, Vec::new())
        } else if metadata.is_file() && metadata.len() > 20_000_000 {
            (3, Vec::new())
        } else if metadata.is_file() {
            let bytes = fs::read(&path)?;
            if std::str::from_utf8(&bytes).is_ok() {
                (2, bytes)
            } else {
                (4, Vec::new())
            }
        } else {
            continue;
        };
        out.write_all(&[kind])?;
        out.write_all(&(u32::try_from(rel.len()).map_err(io::Error::other)?).to_be_bytes())?;
        out.write_all(rel.as_bytes())?;
        if kind == 2 {
            out.write_all(
                &(u32::try_from(content.len()).map_err(io::Error::other)?).to_be_bytes(),
            )?;
            out.write_all(&content)?;
        }
    }
    out.write_all(&[0])
}
fn serve() -> io::Result<()> {
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut reader = BufReader::new(stdin.lock());
    let mut out = stdout.lock();
    let mut line = String::new();
    let mut chromatic_syntax = lark_chromatic::IncrementalSyntaxService::new();
    let mut account_mgr = lark_account::AccountManager::open_default();

    loop {
        line.clear();
        if reader.read_line(&mut line)? == 0 {
            break;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let req = match json_lite::parse(trimmed) {
            Ok(v) => v,
            Err(e) => {
                let mut err = BTreeMap::new();
                err.insert("ok".to_owned(), json_lite::JsonValue::Bool(false));
                err.insert("error".to_owned(), json_lite::JsonValue::Str(e));
                writeln!(out, "{}", json_lite::JsonValue::Obj(err).to_json_string())?;
                out.flush()?;
                continue;
            }
        };

        let req_id = req.get("id").cloned().unwrap_or(json_lite::JsonValue::Null);
        let op = req
            .get("op")
            .and_then(json_lite::JsonValue::as_str)
            .unwrap_or_default();

        let mut resp = BTreeMap::new();
        resp.insert("id".to_owned(), req_id);

        match op {
            "health" => {
                resp.insert("ok".to_owned(), json_lite::JsonValue::Bool(true));
                resp.insert(
                    "engine".to_owned(),
                    json_lite::JsonValue::Str("lark-native-rust".to_owned()),
                );
                resp.insert(
                    "schemaVersion".to_owned(),
                    json_lite::JsonValue::Num(workspace::CURRENT_SCHEMA_VERSION as f64),
                );
            }
            "workspace.get" => {
                let path = req
                    .get("path")
                    .and_then(json_lite::JsonValue::as_str)
                    .map(std::path::PathBuf::from)
                    .unwrap_or_else(workspace::default_workspace_path);
                match workspace::load_workspace(&path) {
                    Ok(loaded) => {
                        resp.insert("ok".to_owned(), json_lite::JsonValue::Bool(true));
                        resp.insert("state".to_owned(), loaded.state.to_json_value());
                        resp.insert(
                            "recoveredCorrupt".to_owned(),
                            json_lite::JsonValue::Bool(loaded.recovered_corrupt),
                        );
                        if let Some(ver) = loaded.migrated_from {
                            resp.insert(
                                "migratedFrom".to_owned(),
                                json_lite::JsonValue::Num(ver as f64),
                            );
                        }
                    }
                    Err(e) => {
                        resp.insert("ok".to_owned(), json_lite::JsonValue::Bool(false));
                        resp.insert("error".to_owned(), json_lite::JsonValue::Str(e.to_string()));
                    }
                }
            }
            "workspace.set" => {
                let path = req
                    .get("path")
                    .and_then(json_lite::JsonValue::as_str)
                    .map(std::path::PathBuf::from)
                    .unwrap_or_else(workspace::default_workspace_path);
                let state = req
                    .get("state")
                    .map(workspace::WorkspaceState::from_json)
                    .unwrap_or_default();
                match workspace::save_workspace(&path, &state) {
                    Ok(()) => {
                        resp.insert("ok".to_owned(), json_lite::JsonValue::Bool(true));
                        resp.insert("state".to_owned(), state.to_json_value());
                    }
                    Err(e) => {
                        resp.insert("ok".to_owned(), json_lite::JsonValue::Bool(false));
                        resp.insert("error".to_owned(), json_lite::JsonValue::Str(e.to_string()));
                    }
                }
            }
            "keybindings.validate" => {
                let entries: Vec<keybindings::BindingEntry> = req
                    .get("entries")
                    .and_then(json_lite::JsonValue::as_arr)
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|item| {
                                let id = item
                                    .get("id")
                                    .and_then(json_lite::JsonValue::as_str)?
                                    .to_owned();
                                let context = item
                                    .get("context")
                                    .and_then(json_lite::JsonValue::as_str)
                                    .unwrap_or("global")
                                    .to_owned();
                                let shortcut = item
                                    .get("shortcut")
                                    .and_then(json_lite::JsonValue::as_str)
                                    .unwrap_or("")
                                    .to_owned();
                                Some(keybindings::BindingEntry {
                                    id,
                                    context,
                                    shortcut,
                                })
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                resp.insert("ok".to_owned(), json_lite::JsonValue::Bool(true));
                resp.insert(
                    "result".to_owned(),
                    keybindings::validate_binding_table(&entries),
                );
            }
            "project.search" => {
                let root = req
                    .get("root")
                    .and_then(json_lite::JsonValue::as_str)
                    .unwrap_or("");
                let query = req
                    .get("query")
                    .and_then(json_lite::JsonValue::as_str)
                    .unwrap_or("");
                let case_sensitive = req
                    .get("caseSensitive")
                    .and_then(json_lite::JsonValue::as_bool)
                    .unwrap_or(false);
                if root.is_empty() {
                    resp.insert("ok".to_owned(), json_lite::JsonValue::Bool(false));
                    resp.insert(
                        "error".to_owned(),
                        json_lite::JsonValue::Str("missing project root".to_owned()),
                    );
                } else {
                    match search::search_project(Path::new(root), query, case_sensitive) {
                        Ok(res) => {
                            resp.insert("ok".to_owned(), json_lite::JsonValue::Bool(true));
                            resp.insert("result".to_owned(), res);
                        }
                        Err(e) => {
                            resp.insert("ok".to_owned(), json_lite::JsonValue::Bool(false));
                            resp.insert(
                                "error".to_owned(),
                                json_lite::JsonValue::Str(e.to_string()),
                            );
                        }
                    }
                }
            }
            "project.files" => {
                let root = req
                    .get("root")
                    .and_then(json_lite::JsonValue::as_str)
                    .unwrap_or("");
                if root.is_empty() {
                    resp.insert("ok".to_owned(), json_lite::JsonValue::Bool(false));
                    resp.insert(
                        "error".to_owned(),
                        json_lite::JsonValue::Str("missing project root".to_owned()),
                    );
                } else {
                    match search::list_project_files(Path::new(root)) {
                        Ok(res) => {
                            resp.insert("ok".to_owned(), json_lite::JsonValue::Bool(true));
                            resp.insert("result".to_owned(), res);
                        }
                        Err(e) => {
                            resp.insert("ok".to_owned(), json_lite::JsonValue::Bool(false));
                            resp.insert(
                                "error".to_owned(),
                                json_lite::JsonValue::Str(e.to_string()),
                            );
                        }
                    }
                }
            }
            "shutdown" => {
                resp.insert("ok".to_owned(), json_lite::JsonValue::Bool(true));
                writeln!(out, "{}", json_lite::JsonValue::Obj(resp).to_json_string())?;
                out.flush()?;
                break;
            }
            other => {
                if !settings::handle_serve_op(other, &req, &mut resp)
                    && !smartbuild_rpc::handle_serve_op(other, &req, &mut resp)
                    && !chromatic_rpc::handle_serve_op(
                        other,
                        &req,
                        &mut resp,
                        &mut chromatic_syntax,
                    )
                    && !account_rpc::handle_serve_op(other, &req, &mut resp, &mut account_mgr)
                {
                    resp.insert("ok".to_owned(), json_lite::JsonValue::Bool(false));
                    resp.insert(
                        "error".to_owned(),
                        json_lite::JsonValue::Str(format!("unknown op '{other}'")),
                    );
                }
            }
        }

        writeln!(out, "{}", json_lite::JsonValue::Obj(resp).to_json_string())?;
        out.flush()?;
    }
    Ok(())
}

fn main() {
    let result = match env::args().nth(1).as_deref() {
        Some("serve") => serve(),
        Some("smartbuild") => match env::args().nth(2) {
            Some(action) => smartbuild_rpc::run_cli(&action),
            None => Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "missing smartbuild action",
            )),
        },
        Some("workspace-read") => {
            let path = env::args_os()
                .nth(2)
                .map(std::path::PathBuf::from)
                .unwrap_or_else(workspace::default_workspace_path);
            workspace::load_workspace(&path).map(|loaded| {
                println!("{}", loaded.state.to_json_value().to_json_string());
            })
        }
        Some("settings-read") => {
            let path = env::args_os()
                .nth(2)
                .map(std::path::PathBuf::from)
                .unwrap_or_else(settings::default_settings_path);
            settings::load_settings(&path).map(|loaded| {
                println!("{}", loaded.state.to_public_json().to_json_string());
            })
        }
        Some("settings-registry") => {
            println!("{}", settings::registry_json().to_json_string());
            Ok(())
        }
        Some("project-files") => match env::args_os().nth(2) {
            Some(path) => search::list_project_files(Path::new(&path)).map(|val| {
                println!("{}", val.to_json_string());
            }),
            None => Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "missing project path",
            )),
        },
        Some("git-status") => git_status(),
        Some("shell") => shell(),
        Some("terminal-session") => terminal::run(),
        Some("mkdir") => match env::args_os().nth(2) {
            Some(path) => fs::create_dir_all(path),
            None => Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "missing directory path",
            )),
        },
        Some("delete") => match env::args_os().nth(2) {
            Some(path) => delete_path(Path::new(&path)),
            None => Err(io::Error::new(io::ErrorKind::InvalidInput, "missing path")),
        },
        Some("move") => match (env::args_os().nth(2), env::args_os().nth(3)) {
            (Some(source), Some(target)) => move_path(Path::new(&source), Path::new(&target)),
            _ => Err(io::Error::new(io::ErrorKind::InvalidInput, "missing paths")),
        },
        Some("project-read") => match env::args_os().nth(2) {
            Some(path) => project_read(Path::new(&path), &mut io::stdout().lock()),
            None => Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "missing project path",
            )),
        },
        Some("write-file") => match env::args_os().nth(2) {
            Some(path) => write_file(Path::new(&path), &mut io::stdin().lock()),
            None => Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "missing file path",
            )),
        },
        _ => Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "expected git-status",
        )),
    };
    if let Err(error) = result {
        if env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("shell")) {
            eprintln!("Lark terminal: {error}");
        }
        std::process::exit(1);
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn clean_branch() {
        assert_eq!(summarize("## main\n".as_bytes()).unwrap(), "main · clean");
    }
    #[test]
    fn changed_files() {
        assert_eq!(
            summarize("## feature\n M a\n?? b\n".as_bytes()).unwrap(),
            "feature · 2 changed"
        );
    }
    #[test]
    fn handles_empty() {
        assert_eq!(summarize("".as_bytes()).unwrap(), "repository · clean");
    }
    #[test]
    fn writes_and_replaces_file() {
        let root = env::temp_dir().join(format!("lark-rust-write-{}", std::process::id()));
        let path = root.join("nested/file.txt");
        write_file(&path, &mut "first".as_bytes()).unwrap();
        write_file(&path, &mut "updated é".as_bytes()).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "updated é");
        assert!(!path.with_file_name("file.txt.larktmp").exists());
        fs::remove_dir_all(root).unwrap();
    }
}
