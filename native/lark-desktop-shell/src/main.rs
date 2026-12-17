#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{
    env, fs,
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use tao::{
    dpi::{LogicalPosition, LogicalSize},
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy},
    window::{Fullscreen, Icon, Window, WindowBuilder},
};
use wry::{WebContext, WebView, WebViewBuilder};

mod update;

const APP_AUMID: &str = "TreyvoPrime.Lark.Desktop";
const WINDOW_TITLE: &str = "Lark Desktop";

#[derive(Debug, Clone)]
enum UserEvent {
    BackendReady(u16),
    BackendFailed(String),
    ThemeUpdate { dark: bool, caption_rgb: Option<u32> },
    SetFullscreen(bool),
    RestartBackend,
    CloseConfirmed,
    CleanExit,
    OpenLogs,
    /// Java exited with update::UPDATE_EXIT_CODE: finish the update, then come back.
    UpdateRestart,
    /// A new `Lark Desktop.exe` was swapped in: start it and close this window.
    RelaunchShell,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct WindowState {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    maximized: bool,
}

impl Default for WindowState {
    fn default() -> Self {
        Self {
            x: 80,
            y: 60,
            width: 1320,
            height: 840,
            maximized: false,
        }
    }
}

fn lark_home_dir() -> PathBuf {
    if let Ok(custom) = env::var("LARK_HOME") {
        if !custom.trim().is_empty() {
            return PathBuf::from(custom);
        }
    }
    #[cfg(windows)]
    let home = env::var_os("USERPROFILE").map(PathBuf::from);
    #[cfg(not(windows))]
    let home = env::var_os("HOME").map(PathBuf::from);
    home.unwrap_or_else(|| PathBuf::from(".")).join(".lark")
}

fn local_data_dir() -> PathBuf {
    #[cfg(windows)]
    {
        env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(lark_home_dir)
            .join("Lark")
    }
    #[cfg(not(windows))]
    {
        lark_home_dir()
    }
}

fn load_window_state() -> WindowState {
    let path = lark_home_dir().join("window-state.json");
    let raw = match fs::read_to_string(path) {
        Ok(r) => r,
        Err(_) => return WindowState::default(),
    };
    let mut st: WindowState = serde_json::from_str(&raw).unwrap_or_default();
    if st.width < 640 || st.width > 5000 {
        st.width = 1320;
    }
    if st.height < 420 || st.height > 3000 {
        st.height = 840;
    }
    if st.x < -3000 || st.x > 6000 {
        st.x = 80;
    }
    if st.y < -2000 || st.y > 4000 {
        st.y = 60;
    }
    st
}

fn save_window_state(window: &Window) {
    let scale = window.scale_factor().max(1.0);
    let max = window.is_maximized();
    let mut st = load_window_state();
    st.maximized = max;
    if !max {
        if let Ok(pos) = window.outer_position() {
            let lpos: LogicalPosition<i32> = pos.to_logical(scale);
            st.x = lpos.x;
            st.y = lpos.y;
        }
        let size = window.inner_size();
        let lsize: LogicalSize<u32> = size.to_logical(scale);
        if lsize.width >= 640 && lsize.height >= 420 {
            st.width = lsize.width;
            st.height = lsize.height;
        }
    }
    let path = lark_home_dir().join("window-state.json");
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string_pretty(&st) {
        let tmp = path.with_extension("json.tmp");
        if fs::write(&tmp, json).is_ok() {
            let _ = fs::rename(tmp, path);
        }
    }
}

fn find_install_root() -> PathBuf {
    let exe_dir = env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf))
        .unwrap_or_else(|| env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
    // If running from <install>\Lark Desktop.exe or <install>\app\lark-desktop-shell.exe or dev target\release
    for candidate in [
        exe_dir.clone(),
        exe_dir.parent().map(Path::to_path_buf).unwrap_or_else(|| exe_dir.clone()),
        exe_dir
            .parent()
            .and_then(Path::parent)
            .and_then(Path::parent)
            .map(Path::to_path_buf)
            .unwrap_or_else(|| exe_dir.clone()),
        env::current_dir().unwrap_or_else(|_| exe_dir.clone()),
    ] {
        if candidate.join("app").join("lark.jar").is_file() || candidate.join("dist").join("lark.jar").is_file() {
            return candidate;
        }
    }
    exe_dir
}

fn find_jar(root: &Path) -> Option<PathBuf> {
    for rel in ["app/lark.jar", "lark.jar", "dist/lark.jar"] {
        let p = root.join(rel);
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

fn find_java(root: &Path) -> PathBuf {
    #[cfg(windows)]
    let names = ["jdk/bin/javaw.exe", "jdk/bin/java.exe", "jre/bin/javaw.exe"];
    #[cfg(not(windows))]
    let names = ["jdk/bin/java", "jre/bin/java"];
    for rel in names {
        let p = root.join(rel);
        if p.is_file() {
            return p;
        }
    }
    #[cfg(windows)]
    {
        PathBuf::from("javaw.exe")
    }
    #[cfg(not(windows))]
    {
        PathBuf::from("java")
    }
}

fn pick_port() -> u16 {
    if let Ok(p) = env::var("LARK_PORT").and_then(|s| s.parse::<u16>().map_err(|_| env::VarError::NotPresent)) {
        if p > 0 {
            return p;
        }
    }
    if TcpListener::bind(("127.0.0.1", 43123)).is_ok() {
        return 43123;
    }
    TcpListener::bind(("127.0.0.1", 0))
        .ok()
        .and_then(|l| l.local_addr().ok())
        .map(|a| a.port())
        .unwrap_or(43123)
}

fn check_backend_health(port: u16) -> bool {
    let Ok(mut stream) = TcpStream::connect_timeout(
        &std::net::SocketAddr::from(([127, 0, 0, 1], port)),
        Duration::from_millis(350),
    ) else {
        return false;
    };
    let timeout = Some(Duration::from_millis(500));
    let _ = stream.set_read_timeout(timeout);
    let _ = stream.set_write_timeout(timeout);
    let req = format!("GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
    if stream.write_all(req.as_bytes()).is_err() {
        return false;
    }
    // Read the body as well as the headers. Closing after the first packet can
    // interrupt the server's response and a 200 alone could be another service.
    let mut response = String::new();
    if stream.take(16 * 1024).read_to_string(&mut response).is_err() {
        return false;
    }
    let Some((headers, body)) = response.split_once("\r\n\r\n") else {
        return false;
    };
    let status = headers.split_whitespace().nth(1);
    let Ok(health) = serde_json::from_str::<serde_json::Value>(body) else {
        return false;
    };
    status == Some("200")
        && health["ok"].as_bool() == Some(true)
        && health["channel"].as_str() == Some("desktop")
}

fn running_backend_port(instance_dir: &Path) -> Option<u16> {
    let raw = fs::read_to_string(instance_dir.join("desktop.port")).ok()?;
    let port = raw.split_whitespace().next()?.parse().ok()?;
    (port != 0 && check_backend_health(port)).then_some(port)
}

fn open_external_url(url: &str) {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return;
    }
    #[cfg(windows)]
    {
        let _ = Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", url])
            .spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = Command::new("open").arg(url).spawn();
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = Command::new("xdg-open").arg(url).spawn();
    }
}

struct BackendHandle {
    child: Mutex<Option<Child>>,
    port: Mutex<u16>,
    stopping: AtomicBool,
    log_path: PathBuf,
}

impl BackendHandle {
    fn kill(&self) {
        self.stopping.store(true, Ordering::SeqCst);
        if let Ok(mut guard) = self.child.lock() {
            if let Some(mut c) = guard.take() {
                let _ = c.kill();
                let _ = c.wait();
            }
        }
    }
}

fn spawn_backend(root: &Path, port: u16, log_path: &Path) -> Result<Child, String> {
    let jar = find_jar(root).ok_or_else(|| {
        format!(
            "Could not find lark.jar in {} (app\\lark.jar or dist\\lark.jar).",
            root.display()
        )
    })?;
    let java_bin = find_java(root);
    if let Some(parent) = log_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    // 5.0.3: run a copy so Java never locks app/lark.jar and updates can replace it in place.
    let jar = match update::stage_run_jar(&jar, &local_data_dir().join("run-desktop")) {
        Ok(copy) => copy,
        Err(_) => jar,
    };
    let log_file = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_path)
        .map_err(|e| format!("Failed to open boot log: {e}"))?;
    let err_file = log_file.try_clone().map_err(|e| e.to_string())?;

    let mut cmd = Command::new(&java_bin);
    cmd.current_dir(root)
        .args([
            &format!("-Dlark.install={}", root.display()),
            "-Dlark.desktop=true",
            "-Dlark.channel=desktop",
            "-Dlark.ui=desktop",
            "-Dlark.nativeShell=1",
            &format!("-Dlark.shellUpdate={}", update::SHELL_UPDATE_PROTOCOL),
            "-cp",
            &jar.to_string_lossy(),
            "lark.Desktop",
            "--no-browser",
            "--replace",
            "--port",
            &port.to_string(),
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::from(log_file))
        .stderr(Stdio::from(err_file));

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let child = cmd
        .spawn()
        .map_err(|e| format!("Failed to launch Java ({}): {e}", java_bin.display()))?;
    #[cfg(windows)]
    win32::assign_to_kill_job(&child);
    Ok(child)
}

fn start_and_watch_backend(
    root: PathBuf,
    handle: Arc<BackendHandle>,
    proxy: EventLoopProxy<UserEvent>,
) {
    handle.stopping.store(false, Ordering::SeqCst);
    let instance_dir = lark_home_dir().join("instance");
    // A legacy launcher may have already started Java before opening the shell.
    // During an update restart, let Java complete the existing port handoff.
    if env::var("LARK_REPLACE").as_deref() != Ok("1")
        && !update::restart_marker_fresh(&instance_dir, Duration::from_secs(90))
    {
        if let Some(port) = running_backend_port(&instance_dir) {
            let _ = proxy.send_event(UserEvent::BackendReady(port));
            return;
        }
    }
    let port = pick_port();
    let child = match spawn_backend(&root, port, &handle.log_path) {
        Ok(c) => c,
        Err(e) => {
            let _ = proxy.send_event(UserEvent::BackendFailed(e));
            return;
        }
    };
    if let Ok(mut g) = handle.child.lock() {
        *g = Some(child);
    }

    thread::spawn(move || {
        let start = Instant::now();
        let mut ready_port = None;
        while !handle.stopping.load(Ordering::SeqCst) {
            // Check if child exited prematurely
            if let Ok(mut g) = handle.child.lock() {
                if let Some(ref mut c) = *g {
                    if let Ok(Some(status)) = c.try_wait() {
                        if status.code() == Some(update::UPDATE_EXIT_CODE) && !handle.stopping.load(Ordering::SeqCst) {
                            let _ = proxy.send_event(UserEvent::UpdateRestart);
                            break;
                        }
                        if !handle.stopping.load(Ordering::SeqCst) {
                            if status.success() {
                                // A concurrent or legacy launch won the Java instance lock.
                                if let Some(port) = running_backend_port(&instance_dir) {
                                    if ready_port != Some(port) {
                                        let _ = proxy.send_event(UserEvent::BackendReady(port));
                                    }
                                    break;
                                }
                            }
                            if ready_port.is_some() && status.success() {
                                let _ = proxy.send_event(UserEvent::CleanExit);
                            } else {
                                let _ = proxy.send_event(UserEvent::BackendFailed(format!(
                                    "Lark Java backend exited unexpectedly (code {:?}).",
                                    status.code()
                                )));
                            }
                        }
                        break;
                    }
                }
            }
            if ready_port.is_none() {
                if let Some(port) = running_backend_port(&instance_dir) {
                    ready_port = Some(port);
                    let _ = proxy.send_event(UserEvent::BackendReady(port));
                } else if start.elapsed() > Duration::from_secs(45) {
                    let _ = proxy.send_event(UserEvent::BackendFailed(
                        "Timed out waiting for Lark backend to become ready on loopback.".to_owned(),
                    ));
                    break;
                } else {
                    thread::sleep(Duration::from_millis(80));
                    continue;
                }
            }
            thread::sleep(Duration::from_millis(1000));
        }
    });
}

fn splash_html() -> &'static str {
    r#"<!doctype html><html><head><meta charset="utf-8"><style>
      html,body{margin:0;height:100%;background:#111419;color:#e6edf3;font-family:system-ui,-apple-system,Segoe UI,sans-serif;display:flex;align-items:center;justify-content:center;user-select:none}
      .card{text-align:center;max-width:380px;padding:24px}
      .title{font-size:18px;font-weight:600;margin-bottom:8px}
      .sub{font-size:13px;color:#8b949e}
    </style></head><body><div class="card"><div class="title">Lark Desktop</div><div class="sub">Starting workspace…</div></div></body></html>"#
}

fn recovery_html(reason: &str, log_path: &Path) -> String {
    let esc = reason
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    let log_esc = log_path
        .display()
        .to_string()
        .replace('&', "&amp;")
        .replace('<', "&lt;");
    format!(
        r#"<!doctype html><html><head><meta charset="utf-8"><style>
      html,body{{margin:0;height:100%;background:#111419;color:#e6edf3;font-family:system-ui,-apple-system,Segoe UI,sans-serif;display:flex;align-items:center;justify-content:center}}
      .box{{max-width:480px;padding:28px;border:1px solid #2b323d;border-radius:10px;background:#161b22}}
      h2{{margin:0 0 8px;font-size:18px}}
      p{{color:#8b949e;font-size:13.5px;line-height:1.5;margin:0 0 14px}}
      .err{{background:#0d1117;border:1px solid #30363d;border-radius:6px;padding:10px;font-size:12.5px;color:#f85149;margin-bottom:16px}}
      .btns{{display:flex;gap:8px}}
      button{{padding:8px 14px;border-radius:6px;border:1px solid #30363d;background:#21262d;color:#e6edf3;cursor:pointer;font:inherit;font-size:13px}}
      button.primary{{background:#238636;border-color:transparent;color:#fff}}
    </style></head><body><div class="box">
      <h2>Lark Backend Recovery</h2>
      <p>The native desktop shell could not start or lost connection to the Lark backend. External browser fallback is disabled.</p>
      <div class="err">{esc}</div>
      <p>Boot log: <code>{log_esc}</code></p>
      <div class="btns">
        <button class="primary" onclick="window.ipc.postMessage(JSON.stringify({{type:'backendRestart'}}))">Restart Backend</button>
        <button onclick="window.ipc.postMessage(JSON.stringify({{type:'openLogs'}}))">Open Log</button>
        <button onclick="window.ipc.postMessage(JSON.stringify({{type:'closeApproved'}}))">Quit</button>
      </div>
    </div></body></html>"#
    )
}

const DESKTOP_INIT_SCRIPT: &str = r#"
window.__LARK_NATIVE_SHELL__ = true;
(function () {
  window.addEventListener('dragover', function (e) { e.preventDefault(); }, false);
  window.addEventListener('drop', function (e) {
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) return;
    e.preventDefault();
  }, false);
  window.addEventListener('contextmenu', function (e) {
    var t = e.target;
    if (!t) return;
    if (t.closest('input, textarea, [contenteditable="true"], .CodeMirror, #terminal-output')) return;
    e.preventDefault();
  }, false);
  window.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'r' || e.key === 'R')) {
      e.preventDefault();
    }
    if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
    }
  }, true);
})();
"#;

fn parse_hex_rgb(hex: &str) -> Option<u32> {
    let s = hex.trim().strip_prefix('#')?;
    if s.len() != 6 {
        return None;
    }
    let r = u32::from_str_radix(&s[0..2], 16).ok()?;
    let g = u32::from_str_radix(&s[2..4], 16).ok()?;
    let b = u32::from_str_radix(&s[4..6], 16).ok()?;
    Some(r | (g << 8) | (b << 16)) // COLORREF 0x00BBGGRR
}

#[cfg(windows)]
mod win32 {
    use core::ffi::c_void;
    use std::os::windows::io::AsRawHandle;
    use std::process::Child;
    use std::sync::OnceLock;
    use windows_sys::Win32::Foundation::{CloseHandle, HWND};
    use windows_sys::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_CAPTION_COLOR, DWMWA_USE_IMMERSIVE_DARK_MODE};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows_sys::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        FindWindowW, MessageBoxW, SetForegroundWindow, ShowWindow, IDYES, MB_ICONERROR, MB_YESNO,
        SW_RESTORE,
    };

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateMutexW(lp_mutex_attributes: *const c_void, b_initial_owner: i32, lp_name: *const u16) -> *mut c_void;
        fn CreateJobObjectW(lp_job_attributes: *const c_void, lp_name: *const u16) -> *mut c_void;
    }

    use super::{APP_AUMID, WINDOW_TITLE};
    use std::time::{Duration, Instant};

    static JOB_HANDLE: OnceLock<isize> = OnceLock::new();

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn set_aumid() {
        let w = to_wide(APP_AUMID);
        unsafe {
            let _ = SetCurrentProcessExplicitAppUserModelID(w.as_ptr());
        }
    }

    /// Returns false if another native Lark Desktop window is already open (and focuses it).
    /// `handoff`: this launch is the second half of an update restart, so wait for the
    /// previous window to close instead of focusing it and quitting (pre-5.0.3 behaviour,
    /// which made Lark simply close after "Restart to update").
    pub fn ensure_single_instance(handoff: bool) -> bool {
        let mtx = to_wide("Local\\LarkDesktopNativeShellSingleInstance");
        unsafe {
            let h = CreateMutexW(core::ptr::null(), 1, mtx.as_ptr());
            let err = windows_sys::Win32::Foundation::GetLastError();
            if h.is_null() {
                show_startup_error("Could not create the Lark Desktop instance lock. Try opening Lark again.");
                return false;
            }
            if err == windows_sys::Win32::Foundation::ERROR_ALREADY_EXISTS {
                let title = to_wide(WINDOW_TITLE);
                // A second launch can race the previous process exiting or starting.
                let deadline = Instant::now() + Duration::from_secs(if handoff { 25 } else { 12 });
                loop {
                    if !handoff {
                        let hwnd = FindWindowW(core::ptr::null(), title.as_ptr());
                        if !hwnd.is_null() {
                            ShowWindow(hwnd, SW_RESTORE);
                            SetForegroundWindow(hwnd);
                            CloseHandle(h as _);
                            return false;
                        }
                    }
                    let waited = windows_sys::Win32::System::Threading::WaitForSingleObject(h as _, 250);
                    if waited == 0 || waited == 0x80 {
                        return true;
                    }
                    if waited != 258 || Instant::now() >= deadline {
                        CloseHandle(h as _);
                        show_startup_error("Another Lark Desktop process is still starting or did not close properly. If no Lark window is visible, close only Lark Desktop in Task Manager and try again.");
                        return false;
                    }
                }
            }
        }
        true
    }

    pub fn assign_to_kill_job(child: &Child) {
        let job = *JOB_HANDLE.get_or_init(|| unsafe {
            let h = CreateJobObjectW(core::ptr::null(), core::ptr::null());
            if !h.is_null() {
                let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = core::mem::zeroed();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                SetInformationJobObject(
                    h as _,
                    JobObjectExtendedLimitInformation,
                    &info as *const _ as *const c_void,
                    core::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                );
            }
            h as isize
        });
        if job != 0 {
            unsafe {
                AssignProcessToJobObject(job as _, child.as_raw_handle());
            }
        }
    }

    pub fn apply_dwm_theme(hwnd_raw: isize, dark: bool, caption_colorref: Option<u32>) {
        let hwnd = hwnd_raw as HWND;
        let dark_val: i32 = if dark { 1 } else { 0 };
        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_USE_IMMERSIVE_DARK_MODE as u32,
                &dark_val as *const _ as *const c_void,
                core::mem::size_of::<i32>() as u32,
            );
            if let Some(c) = caption_colorref {
                let _ = DwmSetWindowAttribute(
                    hwnd,
                    DWMWA_CAPTION_COLOR as u32,
                    &c as *const _ as *const c_void,
                    core::mem::size_of::<u32>() as u32,
                );
            }
        }
    }

    pub fn show_startup_error(message: &str) {
        let title = to_wide("Lark Desktop — Startup");
        let msg = to_wide(message);
        unsafe { MessageBoxW(core::ptr::null_mut(), msg.as_ptr(), title.as_ptr(), MB_ICONERROR); }
    }

    pub fn show_webview2_missing_dialog(err: &str) -> bool {
        let title = to_wide("Lark Desktop — WebView2 Runtime Required");
        let msg = to_wide(&format!(
            "Lark Desktop requires Microsoft Edge WebView2 Runtime to run as a standalone desktop IDE.\n\nDetails: {err}\n\nWould you like to open the official Microsoft WebView2 Runtime download page now?"
        ));
        let choice = unsafe { MessageBoxW(core::ptr::null_mut(), msg.as_ptr(), title.as_ptr(), MB_YESNO | MB_ICONERROR) };
        choice == IDYES
    }
}

fn open_boot_log(log_path: &Path) -> Box<dyn Write> {
    if let Some(parent) = log_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    match fs::OpenOptions::new().create(true).append(true).open(log_path) {
        Ok(f) => Box::new(f),
        Err(_) => Box::new(std::io::sink()),
    }
}

/// Asks a leftover 5.0.3+ backend to exit so its jar can be replaced. Older backends answer 404
/// and keep running; then the swap is retried on the next launch.
fn release_stale_backend(port: u16) -> bool {
    let Ok(mut stream) = TcpStream::connect_timeout(
        &std::net::SocketAddr::from(([127, 0, 0, 1], port)),
        Duration::from_millis(350),
    ) else {
        return false;
    };
    let timeout = Some(Duration::from_millis(800));
    let _ = stream.set_read_timeout(timeout);
    let _ = stream.set_write_timeout(timeout);
    let req = format!(
        "POST /api/update/release HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nX-Lark: 1\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}"
    );
    if stream.write_all(req.as_bytes()).is_err() {
        return false;
    }
    let mut response = String::new();
    let _ = stream.take(4096).read_to_string(&mut response);
    if !response.contains("\"exiting\":true") {
        return false;
    }
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(8) {
        if !check_backend_health(port) {
            return true;
        }
        thread::sleep(Duration::from_millis(150));
    }
    false
}

/// Finishes a staged update at launch. Returns true when this process should hand over to a
/// freshly swapped-in `Lark Desktop.exe` instead of opening a window.
fn finish_update_at_boot(root: &Path, log_path: &Path) -> bool {
    let mut log = open_boot_log(log_path);
    if update::has_pending_jar(root) && env::var("LARK_REPLACE").as_deref() != Ok("1") {
        if let Some(port) = running_backend_port(&lark_home_dir().join("instance")) {
            let released = release_stale_backend(port);
            let _ = writeln!(log, "update: asked the running backend on {port} to close: {released}");
        }
    }
    let report = update::apply_pending_files(root, Duration::from_secs(8), &mut *log);
    report.swapped_shell() && is_install_shell(root)
}

/// True when this process is the install's `Lark Desktop.exe` (not a dev build, and not
/// Linux/Mac, which have no such launcher).
#[cfg(windows)]
fn is_install_shell(root: &Path) -> bool {
    let Ok(me) = env::current_exe() else {
        return false;
    };
    let same_name = me
        .file_name()
        .map(|n| n.to_string_lossy().to_lowercase().starts_with("lark desktop.exe"))
        .unwrap_or(false);
    let parent_is_root = me
        .parent()
        .map(|p| fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf()) == fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf()))
        .unwrap_or(false);
    same_name && parent_is_root
}

#[cfg(not(windows))]
fn is_install_shell(_root: &Path) -> bool {
    false
}

/// Starts the install's `Lark Desktop.exe` as a hand-off: it waits for this process to
/// release the single-instance lock instead of just focusing our window.
fn relaunch_shell(root: &Path) -> bool {
    let exe = root.join(update::SHELL_EXE);
    let mut cmd = Command::new(&exe);
    cmd.current_dir(root).env("LARK_SHELL_HANDOFF", "1");
    if let Ok(port) = env::var("LARK_PORT") {
        cmd.env("LARK_PORT", port);
    }
    cmd.spawn().is_ok()
}

fn load_app_icon(root: &Path) -> Option<Icon> {
    let rgba_path = root.join("app").join("lark-icon.rgba");
    if let Ok(bytes) = fs::read(rgba_path) {
        if bytes.len() == 64 * 64 * 4 {
            return Icon::from_rgba(bytes, 64, 64).ok();
        }
    }
    None
}

fn main() {
    let log_path = local_data_dir().join("logs").join("desktop-boot.log");
    let _ = writeln!(open_boot_log(&log_path), "\nStartup attempt: pid={} time={:?}", std::process::id(), std::time::SystemTime::now());
    let panic_log = log_path.clone();
    std::panic::set_hook(Box::new(move |info| {
        let _ = writeln!(open_boot_log(&panic_log), "startup panic: {info}");
    }));
    let instance_dir = lark_home_dir().join("instance");
    let handoff = env::var("LARK_SHELL_HANDOFF").as_deref() == Ok("1")
        || update::restart_marker_fresh(&instance_dir, Duration::from_secs(90));
    #[cfg(windows)]
    {
        win32::set_aumid();
        if !win32::ensure_single_instance(handoff) {
            let _ = writeln!(open_boot_log(&log_path), "Startup redirected to existing instance or instance lock unavailable");
            return;
        }
    }
    #[cfg(not(windows))]
    let _ = handoff;

    let root = find_install_root();
    let _ = writeln!(open_boot_log(&log_path), "Install root: {}", root.display());
    if finish_update_at_boot(&root, &log_path) && relaunch_shell(&root) {
        // The new shell waits for this process to exit, then opens the window.
        return;
    }
    let win_state = load_window_state();

    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    let mut wb = WindowBuilder::new()
        .with_title(WINDOW_TITLE)
        .with_inner_size(LogicalSize::new(win_state.width, win_state.height))
        .with_min_inner_size(LogicalSize::new(720, 480))
        // Let the OS place the window on a currently connected display.
        // Saved coordinates can be off-screen after a monitor or DPI change.
        .with_maximized(win_state.maximized);

    if let Some(icon) = load_app_icon(&root) {
        wb = wb.with_window_icon(Some(icon));
    }

    let window = match wb.build(&event_loop) {
        Ok(window) => window,
        Err(error) => {
            let message = format!("Failed to create Lark Desktop window: {error}");
            let _ = writeln!(open_boot_log(&log_path), "{message}");
            #[cfg(windows)]
            win32::show_startup_error(&message);
            return;
        }
    };

    #[cfg(windows)]
    {
        use wry::raw_window_handle::HasWindowHandle;
        if let Ok(wh) = window.window_handle() {
            if let wry::raw_window_handle::RawWindowHandle::Win32(h) = wh.as_raw() {
                win32::apply_dwm_theme(h.hwnd.get(), true, parse_hex_rgb("#111419"));
            }
        }
    }

    let webview_dir = local_data_dir().join("webview2");
    let _ = fs::create_dir_all(&webview_dir);
    let mut web_context = WebContext::new(Some(webview_dir));

    let backend = Arc::new(BackendHandle {
        child: Mutex::new(None),
        port: Mutex::new(43123),
        stopping: AtomicBool::new(false),
        log_path: log_path.clone(),
    });

    let backend_for_nav = Arc::clone(&backend);
    let proxy_ipc = proxy.clone();
    let webview_res = WebViewBuilder::new_with_web_context(&mut web_context)
        .with_html(splash_html())
        .with_initialization_script(DESKTOP_INIT_SCRIPT)
        .with_navigation_handler(move |uri| {
            let port = *backend_for_nav.port.lock().unwrap_or_else(|e| e.into_inner());
            let allowed_127 = format!("http://127.0.0.1:{port}");
            let allowed_loc = format!("http://localhost:{port}");
            if uri.starts_with(&allowed_127)
                || uri.starts_with(&allowed_loc)
                || uri == "about:blank"
                || uri.starts_with("data:text/html")
            {
                return true;
            }
            if uri.starts_with("https://") || uri.starts_with("http://") {
                open_external_url(&uri);
            }
            false
        })
        .with_new_window_req_handler(|uri, _features| {
            if uri.starts_with("https://") || uri.starts_with("http://") {
                open_external_url(&uri);
            }
            wry::NewWindowResponse::Deny
        })
        .with_ipc_handler(move |msg| {
            let Ok(v) = serde_json::from_str::<serde_json::Value>(msg.body()) else {
                return;
            };
            match v.get("type").and_then(|t| t.as_str()) {
                Some("theme") => {
                    let dark = v.get("mode").and_then(|m| m.as_str()) != Some("light");
                    let caption_rgb = v.get("bg").and_then(|b| b.as_str()).and_then(parse_hex_rgb);
                    let _ = proxy_ipc.send_event(UserEvent::ThemeUpdate { dark, caption_rgb });
                }
                Some("fullscreen") => {
                    let on = v.get("value").and_then(|b| b.as_bool()).unwrap_or(false);
                    let _ = proxy_ipc.send_event(UserEvent::SetFullscreen(on));
                }
                Some("openExternal") => {
                    if let Some(u) = v.get("url").and_then(|s| s.as_str()) {
                        open_external_url(u);
                    }
                }
                Some("backendRestart") => {
                    let _ = proxy_ipc.send_event(UserEvent::RestartBackend);
                }
                Some("openLogs") => {
                    let _ = proxy_ipc.send_event(UserEvent::OpenLogs);
                }
                Some("closeApproved") => {
                    let _ = proxy_ipc.send_event(UserEvent::CloseConfirmed);
                }
                _ => {}
            }
        })
        .build(&window);

    let webview: WebView = match webview_res {
        Ok(wv) => wv,
        Err(e) => {
            let err_str = e.to_string();
            let _ = writeln!(open_boot_log(&log_path), "WebView initialization failed: {err_str}");
            #[cfg(windows)]
            if win32::show_webview2_missing_dialog(&err_str) {
                open_external_url("https://developer.microsoft.com/en-us/microsoft-edge/webview2/#download-section");
            }
            return;
        }
    };

    start_and_watch_backend(root.clone(), Arc::clone(&backend), proxy.clone());

    let mut close_pending = false;
    let mut active_port: Option<u16> = None;

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::UserEvent(UserEvent::BackendReady(port)) => {
                *backend.port.lock().unwrap_or_else(|e| e.into_inner()) = port;
                active_port = Some(port);
                let _ = webview.load_url(&format!("http://127.0.0.1:{port}/"));
            }
            Event::UserEvent(UserEvent::BackendFailed(reason)) => {
                active_port = None;
                close_pending = false;
                let _ = writeln!(open_boot_log(&backend.log_path), "Backend startup failed: {reason}");
                let _ = webview.load_html(&recovery_html(&reason, &backend.log_path));
            }
            Event::UserEvent(UserEvent::UpdateRestart) => {
                backend.kill();
                let _ = webview.load_html(splash_html());
                let root_u = root.clone();
                let proxy_u = proxy.clone();
                let log_u = backend.log_path.clone();
                thread::spawn(move || {
                    let mut log = open_boot_log(&log_u);
                    let report = update::apply_pending_files(&root_u, Duration::from_secs(15), &mut *log);
                    if report.swapped_shell() && is_install_shell(&root_u) {
                        let _ = proxy_u.send_event(UserEvent::RelaunchShell);
                    } else {
                        let _ = proxy_u.send_event(UserEvent::RestartBackend);
                    }
                });
            }
            Event::UserEvent(UserEvent::RelaunchShell) => {
                save_window_state(&window);
                if relaunch_shell(&root) {
                    *control_flow = ControlFlow::Exit;
                } else {
                    let _ = proxy.send_event(UserEvent::RestartBackend);
                }
            }
            Event::UserEvent(UserEvent::RestartBackend) => {
                backend.kill();
                let _ = webview.load_html(splash_html());
                start_and_watch_backend(root.clone(), Arc::clone(&backend), proxy.clone());
            }
            Event::UserEvent(UserEvent::OpenLogs) => {
                #[cfg(windows)]
                {
                    let _ = Command::new("notepad.exe").arg(&backend.log_path).spawn();
                }
            }
            Event::UserEvent(UserEvent::ThemeUpdate { dark, caption_rgb }) => {
                #[cfg(windows)]
                {
                    use wry::raw_window_handle::HasWindowHandle;
                    if let Ok(wh) = window.window_handle() {
                        if let wry::raw_window_handle::RawWindowHandle::Win32(h) = wh.as_raw() {
                            win32::apply_dwm_theme(h.hwnd.get(), dark, caption_rgb);
                        }
                    }
                }
            }
            Event::UserEvent(UserEvent::SetFullscreen(on)) => {
                window.set_fullscreen(if on {
                    Some(Fullscreen::Borderless(None))
                } else {
                    None
                });
            }
            Event::UserEvent(UserEvent::CloseConfirmed | UserEvent::CleanExit) => {
                save_window_state(&window);
                backend.kill();
                *control_flow = ControlFlow::Exit;
            }
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => {
                if active_port.is_some() && !close_pending {
                    close_pending = true;
                    let _ = webview.evaluate_script(
                        "if (window.LarkDesktopHost && typeof window.LarkDesktopHost.onCloseRequested === 'function') { window.LarkDesktopHost.onCloseRequested(); } else { window.ipc.postMessage(JSON.stringify({ type: 'closeApproved' })); }",
                    );
                } else {
                    save_window_state(&window);
                    backend.kill();
                    *control_flow = ControlFlow::Exit;
                }
            }
            Event::LoopDestroyed => {
                backend.kill();
            }
            _ => {}
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn check_health_response(status: &str, body: &str) -> bool {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let headers = format!(
            "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        );
        let body = body.to_owned();
        let server = thread::spawn(move || {
            use std::io::{BufRead, BufReader};

            let (mut stream, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(&stream);
            let mut line = String::new();
            loop {
                line.clear();
                if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                    break;
                }
            }
            stream.write_all(headers.as_bytes()).unwrap();
            stream.write_all(body.as_bytes()).unwrap();
        });
        let healthy = check_backend_health(port);
        server.join().unwrap();
        healthy
    }

    #[test]
    fn recognizes_only_a_healthy_desktop_backend() {
        assert!(check_health_response("200 OK", r#"{"ok":true,"channel":"desktop"}"#));
        assert!(!check_health_response("200 OK", r#"{"ok":true,"channel":"portable"}"#));
        assert!(!check_health_response("200 OK", "some other service"));
        assert!(!check_health_response("503 Unavailable", r#"{"ok":true,"channel":"desktop"}"#));
    }
}
