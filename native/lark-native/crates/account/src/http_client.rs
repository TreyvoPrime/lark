//! Lightweight HTTP/HTTPS client with strict timeouts and token redaction.
//!
//! Uses direct `std::net::TcpStream` for `http://` (local/test/dev servers)
//! and OS `curl` via `--config -` stdin for `https://` so secrets never appear
//! in process argument lists or logs.

use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::process::{Command, Stdio};
use std::time::Duration;

use crate::json::{self, JsonValue};

#[derive(Debug)]
pub struct HttpResponse {
    pub status: u16,
    pub body: String,
}

impl HttpResponse {
    pub fn json(&self) -> Result<JsonValue, String> {
        if self.body.trim().is_empty() {
            return Ok(json::obj(vec![]));
        }
        json::parse(&self.body)
    }
}

pub fn redact_tokens(text: &str) -> String {
    let mut out = text.to_owned();
    for prefix in ["Bearer ", "lark_tok_", "lark_ref_", "ghp_", "gho_"] {
        let mut search_from = 0;
        while let Some(rel) = out[search_from..].find(prefix) {
            let start = search_from + rel + prefix.len();
            let end = out[start..]
                .find(|c: char| c.is_whitespace() || c == '"' || c == '\'' || c == ',')
                .map(|r| start + r)
                .unwrap_or(out.len());
            out.replace_range(start..end, "[REDACTED]");
            search_from = start + "[REDACTED]".len();
        }
    }
    out
}

pub fn request_json(
    method: &str,
    url: &str,
    bearer_token: Option<&str>,
    body: Option<&JsonValue>,
    timeout_ms: u64,
) -> io::Result<HttpResponse> {
    let payload = body.map(JsonValue::to_json_string);
    if url.starts_with("http://") {
        http_plain(method, url, bearer_token, payload.as_deref(), timeout_ms)
    } else if url.starts_with("https://") {
        https_curl(method, url, bearer_token, payload.as_deref(), timeout_ms)
    } else {
        Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Account server URL must use https:// (or http:// for localhost)",
        ))
    }
}

fn http_plain(
    method: &str,
    url: &str,
    bearer_token: Option<&str>,
    body: Option<&str>,
    timeout_ms: u64,
) -> io::Result<HttpResponse> {
    let rest = url.strip_prefix("http://").unwrap_or(url);
    let (host_port, path) = match rest.find('/') {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, "/"),
    };
    let (host, port) = if let Some(idx) = host_port.rfind(':') {
        let p: u16 = host_port[idx + 1..]
            .parse()
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "invalid port"))?;
        (&host_port[..idx], p)
    } else {
        (host_port, 80)
    };

    let addrs: Vec<SocketAddr> = (host, port).to_socket_addrs()?.collect();
    let addr = addrs
        .first()
        .copied()
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "could not resolve host"))?;
    let timeout = Duration::from_millis(timeout_ms.max(500));
    let mut stream = TcpStream::connect_timeout(&addr, timeout)?;
    stream.set_read_timeout(Some(timeout))?;
    stream.set_write_timeout(Some(timeout))?;

    let mut req = format!(
        "{method} {path} HTTP/1.1\r\nHost: {host_port}\r\nConnection: close\r\nAccept: application/json\r\nUser-Agent: LarkAccount/1.0\r\n"
    );
    if let Some(tok) = bearer_token {
        req.push_str(&format!("Authorization: Bearer {tok}\r\n"));
    }
    if let Some(b) = body {
        req.push_str("Content-Type: application/json; charset=utf-8\r\n");
        req.push_str(&format!("Content-Length: {}\r\n", b.len()));
        req.push_str("\r\n");
        req.push_str(b);
    } else {
        req.push_str("\r\n");
    }

    stream.write_all(req.as_bytes())?;
    stream.flush()?;

    let mut reader = BufReader::new(stream);
    let mut status_line = String::new();
    reader.read_line(&mut status_line)?;
    let status: u16 = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "invalid HTTP response"))?;

    let mut content_length: Option<usize> = None;
    let mut chunked = false;
    loop {
        let mut line = String::new();
        reader.read_line(&mut line)?;
        let trimmed = line.trim();
        if trimmed.is_empty() {
            break;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            let kl = k.trim().to_ascii_lowercase();
            let vl = v.trim();
            if kl == "content-length" {
                content_length = vl.parse().ok();
            } else if kl == "transfer-encoding" && vl.to_ascii_lowercase().contains("chunked") {
                chunked = true;
            }
        }
    }

    let body_str = if chunked {
        read_chunked(&mut reader)?
    } else if let Some(len) = content_length {
        let mut buf = vec![0u8; len.min(4 * 1024 * 1024)];
        reader.read_exact(&mut buf)?;
        String::from_utf8_lossy(&buf).into_owned()
    } else {
        let mut buf = Vec::new();
        reader.read_to_end(&mut buf)?;
        String::from_utf8_lossy(&buf).into_owned()
    };

    Ok(HttpResponse {
        status,
        body: body_str,
    })
}

fn read_chunked<R: BufRead>(reader: &mut R) -> io::Result<String> {
    let mut out = Vec::new();
    loop {
        let mut size_line = String::new();
        if reader.read_line(&mut size_line)? == 0 {
            break;
        }
        let hex = size_line.split(';').next().unwrap_or("").trim();
        let size = usize::from_str_radix(hex, 16)
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "bad chunk size"))?;
        if size == 0 {
            break;
        }
        let mut chunk = vec![0u8; size];
        reader.read_exact(&mut chunk)?;
        out.extend_from_slice(&chunk);
        let mut crlf = String::new();
        let _ = reader.read_line(&mut crlf);
    }
    Ok(String::from_utf8_lossy(&out).into_owned())
}

fn https_curl(
    method: &str,
    url: &str,
    bearer_token: Option<&str>,
    body: Option<&str>,
    timeout_ms: u64,
) -> io::Result<HttpResponse> {
    let secs = (timeout_ms / 1000).max(2);
    let mut cfg = String::new();
    cfg.push_str(&format!("url = \"{}\"\n", url.replace('"', "\\\"")));
    cfg.push_str(&format!("request = \"{method}\"\n"));
    cfg.push_str(&format!("max-time = {secs}\n"));
    cfg.push_str("connect-timeout = 5\n");
    cfg.push_str("header = \"Accept: application/json\"\n");
    cfg.push_str("header = \"User-Agent: LarkAccount/1.0\"\n");
    if let Some(tok) = bearer_token {
        cfg.push_str(&format!(
            "header = \"Authorization: Bearer {}\"\n",
            tok.replace('"', "")
        ));
    }
    if let Some(b) = body {
        cfg.push_str("header = \"Content-Type: application/json; charset=utf-8\"\n");
        let escaped = b
            .replace('\\', "\\\\")
            .replace('"', "\\\"")
            .replace('\n', "\\n")
            .replace('\r', "\\r");
        cfg.push_str(&format!("data-raw = \"{escaped}\"\n"));
    }

    let mut child = Command::new("curl")
        .args(["-sS", "--write-out", "\n__LARK_HTTP_STATUS__:%{http_code}", "--config", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;

    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(cfg.as_bytes())?;
    }
    let out = child.wait_with_output()?;
    let map_curl_error = || {
        let code = out.status.code().unwrap_or(-1);
        let friendly = match code {
            6 => "Could not resolve account server host. Check your internet connection or Account Server URL.".to_owned(),
            7 => "Account server refused connection or is currently offline.".to_owned(),
            28 => "Connection to account server timed out.".to_owned(),
            35 | 51 | 58 | 60 | 77 => "Secure HTTPS certificate verification failed for the account server.".to_owned(),
            _ => {
                let err = String::from_utf8_lossy(&out.stderr);
                let msg = redact_tokens(err.trim());
                if msg.is_empty() {
                    format!("Account network request failed (code {code}).")
                } else {
                    msg
                }
            }
        };
        io::Error::new(io::ErrorKind::NotConnected, friendly)
    };
    if !out.status.success() && out.stdout.is_empty() {
        return Err(map_curl_error());
    }
    let text = String::from_utf8_lossy(&out.stdout);
    if let Some((body_part, code_part)) = text.rsplit_once("\n__LARK_HTTP_STATUS__:") {
        let status: u16 = code_part.trim().parse().unwrap_or(0);
        if status == 0 || (!out.status.success() && body_part.trim().is_empty()) {
            return Err(map_curl_error());
        }
        Ok(HttpResponse {
            status,
            body: body_part.to_owned(),
        })
    } else {
        Err(map_curl_error())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_bearer_and_lark_tokens() {
        let msg = "failed with Authorization: Bearer lark_tok_secret123 and ghp_abc123";
        let redacted = redact_tokens(msg);
        assert!(!redacted.contains("secret123"));
        assert!(!redacted.contains("abc123"));
        assert!(redacted.contains("[REDACTED]"));
    }
}
