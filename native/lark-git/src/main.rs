//! `lark-git serve`  — JSON-lines loop (one request per line, one response per line).
//! `lark-git once`   — answer exactly one request read from stdin, then exit.
//! `lark-git --version`
use std::io::{self, BufRead, Write};

fn main() {
    let mode = std::env::args().nth(1).unwrap_or_default();
    match mode.as_str() {
        "--version" | "version" => println!("lark-git {}", lark_git::VERSION),
        "serve" | "once" => {
            let stdin = io::stdin();
            let mut stdout = io::stdout().lock();
            for line in stdin.lock().lines() {
                let Ok(line) = line else { break };
                if line.trim().is_empty() {
                    continue;
                }
                let reply = lark_git::handle_line(&line);
                if writeln!(stdout, "{reply}").and_then(|_| stdout.flush()).is_err() {
                    break;
                }
                if mode == "once" {
                    break;
                }
            }
        }
        _ => {
            eprintln!("usage: lark-git serve | once | --version");
            std::process::exit(2);
        }
    }
}
