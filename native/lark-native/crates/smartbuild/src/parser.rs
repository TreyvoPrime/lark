//! Genuine lexical tokenizer and structural Java AST/declaration parser (no regex!).

use crate::model::{ImportDecl, JavaTypeSummary, PackageDecl, ParsedUnit};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TokKind {
    Ident,
    Number,
    StringLit,
    TextBlock,
    CharLit,
    At,
    LBrace,
    RBrace,
    LParen,
    RParen,
    LBracket,
    RBracket,
    Semi,
    Dot,
    Comma,
    Lt,
    Gt,
    Ellipsis,
    Other,
}

#[derive(Debug, Clone)]
struct Token {
    kind: TokKind,
    text: String,
    start_byte: usize,
    end_byte: usize,
    line: usize,
    col: usize,
}

struct Lexer<'a> {
    src: &'a str,
    bytes: &'a [u8],
    pos: usize,
    line: usize,
    col: usize,
    unclosed: Option<String>,
}

impl<'a> Lexer<'a> {
    fn new(src: &'a str) -> Self {
        Self {
            src,
            bytes: src.as_bytes(),
            pos: 0,
            line: 1,
            col: 1,
            unclosed: None,
        }
    }

    fn peek_byte(&self, offset: usize) -> Option<u8> {
        self.bytes.get(self.pos + offset).copied()
    }

    fn advance_char(&mut self) -> Option<char> {
        let ch = self.src[self.pos..].chars().next()?;
        self.pos += ch.len_utf8();
        if ch == '\n' {
            self.line += 1;
            self.col = 1;
        } else if ch != '\r' {
            self.col += 1;
        }
        Some(ch)
    }

    fn tokenize(mut self) -> (Vec<Token>, Option<String>) {
        let mut tokens = Vec::new();
        while self.pos < self.bytes.len() {
            let b = self.bytes[self.pos];
            // Whitespace (including BOM)
            if b.is_ascii_whitespace()
                || (self.pos + 3 <= self.bytes.len()
                    && &self.bytes[self.pos..self.pos + 3] == [0xEF, 0xBB, 0xBF])
            {
                self.advance_char();
                continue;
            }
            // Line comment //
            if b == b'/' && self.peek_byte(1) == Some(b'/') {
                while let Some(ch) = self.advance_char() {
                    if ch == '\n' {
                        break;
                    }
                }
                continue;
            }
            // Block comment /* ... */
            if b == b'/' && self.peek_byte(1) == Some(b'*') {
                let start_line = self.line;
                self.advance_char();
                self.advance_char();
                let mut closed = false;
                while let Some(ch) = self.advance_char() {
                    if ch == '*' && self.peek_byte(0) == Some(b'/') {
                        self.advance_char();
                        closed = true;
                        break;
                    }
                }
                if !closed && self.unclosed.is_none() {
                    self.unclosed = Some(format!(
                        "Unclosed block comment starting at line {start_line}"
                    ));
                }
                continue;
            }

            let start_byte = self.pos;
            let line = self.line;
            let col = self.col;

            // Text block """ ... """
            if b == b'"' && self.peek_byte(1) == Some(b'"') && self.peek_byte(2) == Some(b'"') {
                self.advance_char();
                self.advance_char();
                self.advance_char();
                let mut closed = false;
                while self.pos < self.bytes.len() {
                    if self.bytes[self.pos] == b'\\' {
                        self.advance_char();
                        self.advance_char();
                        continue;
                    }
                    if self.bytes[self.pos..].starts_with(b"\"\"\"") {
                        self.advance_char();
                        self.advance_char();
                        self.advance_char();
                        closed = true;
                        break;
                    }
                    self.advance_char();
                }
                if !closed && self.unclosed.is_none() {
                    self.unclosed = Some(format!("Unclosed text block starting at line {line}"));
                }
                tokens.push(Token {
                    kind: TokKind::TextBlock,
                    text: self.src[start_byte..self.pos].to_owned(),
                    start_byte,
                    end_byte: self.pos,
                    line,
                    col,
                });
                continue;
            }

            // String literal "..."
            if b == b'"' {
                self.advance_char();
                let mut closed = false;
                while self.pos < self.bytes.len() {
                    let ch = match self.advance_char() {
                        Some(c) => c,
                        None => break,
                    };
                    if ch == '\\' {
                        self.advance_char();
                    } else if ch == '"' {
                        closed = true;
                        break;
                    } else if ch == '\n' {
                        break;
                    }
                }
                if !closed && self.unclosed.is_none() {
                    self.unclosed = Some(format!("Unclosed string literal at line {line}"));
                }
                tokens.push(Token {
                    kind: TokKind::StringLit,
                    text: self.src[start_byte..self.pos].to_owned(),
                    start_byte,
                    end_byte: self.pos,
                    line,
                    col,
                });
                continue;
            }

            // Char literal '...'
            if b == b'\'' {
                self.advance_char();
                let mut closed = false;
                while self.pos < self.bytes.len() {
                    let ch = match self.advance_char() {
                        Some(c) => c,
                        None => break,
                    };
                    if ch == '\\' {
                        self.advance_char();
                    } else if ch == '\'' {
                        closed = true;
                        break;
                    } else if ch == '\n' {
                        break;
                    }
                }
                if !closed && self.unclosed.is_none() {
                    self.unclosed = Some(format!("Unclosed character literal at line {line}"));
                }
                tokens.push(Token {
                    kind: TokKind::CharLit,
                    text: self.src[start_byte..self.pos].to_owned(),
                    start_byte,
                    end_byte: self.pos,
                    line,
                    col,
                });
                continue;
            }

            // Ellipsis ...
            if b == b'.' && self.peek_byte(1) == Some(b'.') && self.peek_byte(2) == Some(b'.') {
                self.advance_char();
                self.advance_char();
                self.advance_char();
                tokens.push(Token {
                    kind: TokKind::Ellipsis,
                    text: "...".to_owned(),
                    start_byte,
                    end_byte: self.pos,
                    line,
                    col,
                });
                continue;
            }

            // Single-char delimiters
            let single = match b {
                b'@' => Some(TokKind::At),
                b'{' => Some(TokKind::LBrace),
                b'}' => Some(TokKind::RBrace),
                b'(' => Some(TokKind::LParen),
                b')' => Some(TokKind::RParen),
                b'[' => Some(TokKind::LBracket),
                b']' => Some(TokKind::RBracket),
                b';' => Some(TokKind::Semi),
                b'.' => Some(TokKind::Dot),
                b',' => Some(TokKind::Comma),
                b'<' => Some(TokKind::Lt),
                b'>' => Some(TokKind::Gt),
                _ => None,
            };
            if let Some(kind) = single {
                let ch = self.advance_char().unwrap_or_default();
                tokens.push(Token {
                    kind,
                    text: ch.to_string(),
                    start_byte,
                    end_byte: self.pos,
                    line,
                    col,
                });
                continue;
            }

            // Numbers
            if b.is_ascii_digit() {
                while self.pos < self.bytes.len()
                    && (self.bytes[self.pos].is_ascii_alphanumeric()
                        || self.bytes[self.pos] == b'_'
                        || (self.bytes[self.pos] == b'.'
                            && self.peek_byte(1).is_some_and(|n| n.is_ascii_digit())))
                {
                    self.advance_char();
                }
                tokens.push(Token {
                    kind: TokKind::Number,
                    text: self.src[start_byte..self.pos].to_owned(),
                    start_byte,
                    end_byte: self.pos,
                    line,
                    col,
                });
                continue;
            }

            // Identifiers / Keywords (supports Java Unicode letters & '$', '_')
            if is_java_ident_start(&self.src[self.pos..]) {
                while self.pos < self.bytes.len() && is_java_ident_part(&self.src[self.pos..]) {
                    self.advance_char();
                }
                tokens.push(Token {
                    kind: TokKind::Ident,
                    text: self.src[start_byte..self.pos].to_owned(),
                    start_byte,
                    end_byte: self.pos,
                    line,
                    col,
                });
                continue;
            }

            // Any other operator/character
            let ch = self.advance_char().unwrap_or_default();
            tokens.push(Token {
                kind: TokKind::Other,
                text: ch.to_string(),
                start_byte,
                end_byte: self.pos,
                line,
                col,
            });
        }
        (tokens, self.unclosed)
    }
}

fn is_java_ident_start(s: &str) -> bool {
    let Some(ch) = s.chars().next() else {
        return false;
    };
    ch == '_' || ch == '$' || ch.is_alphabetic()
}

fn is_java_ident_part(s: &str) -> bool {
    let Some(ch) = s.chars().next() else {
        return false;
    };
    ch == '_' || ch == '$' || ch.is_alphanumeric()
}

fn is_type_keyword(tok: &Token) -> bool {
    tok.kind == TokKind::Ident
        && matches!(tok.text.as_str(), "class" | "interface" | "enum" | "record")
}

fn is_modifier_keyword(s: &str) -> bool {
    matches!(
        s,
        "public"
            | "protected"
            | "private"
            | "abstract"
            | "final"
            | "static"
            | "sealed"
            | "non"
            | "strictfp"
    )
}

pub fn parse_java_unit(rel_path: &str, src: &str, content_hash: String) -> ParsedUnit {
    let (tokens, unclosed_literal) = Lexer::new(src).tokenize();
    let is_module_info = rel_path == "module-info.java" || rel_path.ends_with("/module-info.java");
    let mut package: Option<PackageDecl> = None;
    let mut imports: Vec<ImportDecl> = Vec::new();
    let mut types: Vec<JavaTypeSummary> = Vec::new();

    let mut brace_depth: i32 = 0;
    let mut i = 0usize;
    let mut pending_decl_start: Option<usize> = None;
    let mut pending_public = false;
    let mut pending_abstract = false;

    while i < tokens.len() {
        let tok = &tokens[i];
        match tok.kind {
            TokKind::LBrace => {
                brace_depth += 1;
                pending_decl_start = None;
                pending_public = false;
                pending_abstract = false;
                i += 1;
                continue;
            }
            TokKind::RBrace => {
                brace_depth -= 1;
                pending_decl_start = None;
                pending_public = false;
                pending_abstract = false;
                i += 1;
                continue;
            }
            TokKind::Semi if brace_depth == 0 => {
                pending_decl_start = None;
                pending_public = false;
                pending_abstract = false;
                i += 1;
                continue;
            }
            _ => {}
        }

        if brace_depth != 0 {
            i += 1;
            continue;
        }

        // Annotations at top-level: `@interface Name` vs `@Annotation(...)`
        if tok.kind == TokKind::At {
            if tokens
                .get(i + 1)
                .is_some_and(|t| t.kind == TokKind::Ident && t.text == "interface")
            {
                let decl_start = pending_decl_start.unwrap_or(tok.start_byte);
                let kw_tok = &tokens[i + 1];
                if let Some(summary) = parse_type_at(
                    src,
                    &tokens,
                    i + 1,
                    decl_start,
                    "@interface",
                    pending_public,
                    pending_abstract,
                    package.as_ref().map(|p| p.name.as_str()).unwrap_or(""),
                    kw_tok.line,
                    kw_tok.col,
                    &mut i,
                    &mut brace_depth,
                ) {
                    types.push(summary);
                } else {
                    i += 1;
                }
                pending_decl_start = None;
                pending_public = false;
                pending_abstract = false;
                continue;
            }
            if pending_decl_start.is_none() {
                pending_decl_start = Some(tok.start_byte);
            }
            // Skip annotation name and balanced (...) argument list
            i += 1;
            while i < tokens.len()
                && (tokens[i].kind == TokKind::Ident || tokens[i].kind == TokKind::Dot)
            {
                i += 1;
            }
            if tokens.get(i).is_some_and(|t| t.kind == TokKind::LParen) {
                let mut pdepth = 0i32;
                while i < tokens.len() {
                    if tokens[i].kind == TokKind::LParen {
                        pdepth += 1;
                    } else if tokens[i].kind == TokKind::RParen {
                        pdepth -= 1;
                        i += 1;
                        if pdepth <= 0 {
                            break;
                        }
                        continue;
                    }
                    i += 1;
                }
            }
            continue;
        }

        // Top-level `package a.b.c;`
        if tok.kind == TokKind::Ident && tok.text == "package" && package.is_none() {
            let p_start = tok.start_byte;
            let p_line = tok.line;
            let mut j = i + 1;
            let mut pkg_name = String::new();
            while j < tokens.len() {
                match tokens[j].kind {
                    TokKind::Ident | TokKind::Dot => {
                        pkg_name.push_str(&tokens[j].text);
                        j += 1;
                    }
                    TokKind::Semi => {
                        let p_end = tokens[j].end_byte;
                        if !pkg_name.is_empty() {
                            package = Some(PackageDecl {
                                name: pkg_name,
                                line: p_line,
                                start_byte: p_start,
                                end_byte: p_end,
                            });
                        }
                        j += 1;
                        break;
                    }
                    _ => break,
                }
            }
            i = j;
            pending_decl_start = None;
            pending_public = false;
            pending_abstract = false;
            continue;
        }

        // Top-level `import [static] a.b[.C|*];`
        if tok.kind == TokKind::Ident && tok.text == "import" {
            let imp_start = tok.start_byte;
            let imp_line = tok.line;
            let mut j = i + 1;
            let mut is_static = false;
            if tokens
                .get(j)
                .is_some_and(|t| t.kind == TokKind::Ident && t.text == "static")
            {
                is_static = true;
                j += 1;
            }
            let mut imp_path = String::new();
            let mut is_wildcard = false;
            while j < tokens.len() {
                match tokens[j].kind {
                    TokKind::Ident | TokKind::Dot => {
                        imp_path.push_str(&tokens[j].text);
                        j += 1;
                    }
                    TokKind::Other if tokens[j].text == "*" => {
                        imp_path.push('*');
                        is_wildcard = true;
                        j += 1;
                    }
                    TokKind::Semi => {
                        let imp_end = tokens[j].end_byte;
                        if !imp_path.is_empty() {
                            imports.push(ImportDecl {
                                path: imp_path,
                                is_static,
                                is_wildcard,
                                line: imp_line,
                                start_byte: imp_start,
                                end_byte: imp_end,
                            });
                        }
                        j += 1;
                        break;
                    }
                    _ => break,
                }
            }
            i = j;
            pending_decl_start = None;
            pending_public = false;
            pending_abstract = false;
            continue;
        }

        // Modifier accumulation (before a top-level class/interface/enum/record)
        if tok.kind == TokKind::Ident && is_modifier_keyword(&tok.text) {
            if pending_decl_start.is_none() {
                pending_decl_start = Some(tok.start_byte);
            }
            if tok.text == "public" {
                pending_public = true;
            }
            if tok.text == "abstract" {
                pending_abstract = true;
            }
            // Handle `non-sealed`
            if tok.text == "non"
                && tokens.get(i + 1).is_some_and(|t| t.text == "-")
                && tokens.get(i + 2).is_some_and(|t| t.text == "sealed")
            {
                i += 3;
                continue;
            }
            i += 1;
            continue;
        }

        // Top-level type declaration: class / interface / enum / record
        if is_type_keyword(tok) {
            let decl_start = pending_decl_start.unwrap_or(tok.start_byte);
            let pkg_str = package.as_ref().map(|p| p.name.as_str()).unwrap_or("");
            if let Some(summary) = parse_type_at(
                src,
                &tokens,
                i,
                decl_start,
                &tok.text,
                pending_public,
                pending_abstract,
                pkg_str,
                tok.line,
                tok.col,
                &mut i,
                &mut brace_depth,
            ) {
                types.push(summary);
            } else {
                i += 1;
            }
            pending_decl_start = None;
            pending_public = false;
            pending_abstract = false;
            continue;
        }

        pending_decl_start = None;
        pending_public = false;
        pending_abstract = false;
        i += 1;
    }

    let has_junit = imports.iter().any(|imp| imp.path.starts_with("org.junit"))
        || tokens.iter().any(|t| t.text == "Test" || t.text == "junit");

    ParsedUnit {
        rel_path: rel_path.to_owned(),
        content_hash,
        package,
        imports,
        types,
        is_module_info,
        has_junit,
        brace_balance: brace_depth,
        unclosed_literal,
    }
}

#[allow(clippy::too_many_arguments)]
fn parse_type_at(
    src: &str,
    tokens: &[Token],
    kw_idx: usize,
    decl_start_byte: usize,
    kind: &str,
    is_public: bool,
    is_abstract: bool,
    pkg_name: &str,
    line: usize,
    col: usize,
    next_i: &mut usize,
    brace_depth: &mut i32,
) -> Option<JavaTypeSummary> {
    let name_tok = tokens.get(kw_idx + 1)?;
    if name_tok.kind != TokKind::Ident {
        return None;
    }
    let name = name_tok.text.clone();
    let start_byte = include_leading_javadoc_or_blank_adj(src, decl_start_byte);

    // Parse header until `{`: extract extends / implements names cleanly
    let mut j = kw_idx + 2;
    let mut angle_depth = 0i32;
    let mut paren_depth = 0i32;
    let mut extends_names = Vec::new();
    let mut implements_names = Vec::new();
    let mut mode: Option<&str> = None;

    while j < tokens.len() {
        let t = &tokens[j];
        match t.kind {
            TokKind::LBrace if paren_depth == 0 => break,
            TokKind::Semi if paren_depth == 0 => {
                // Malformed type without body
                *next_i = j + 1;
                return None;
            }
            TokKind::Lt => angle_depth += 1,
            TokKind::Gt if angle_depth > 0 => angle_depth -= 1,
            TokKind::LParen => paren_depth += 1,
            TokKind::RParen if paren_depth > 0 => paren_depth -= 1,
            TokKind::Ident if paren_depth == 0 && angle_depth == 0 => {
                if t.text == "extends" {
                    mode = Some("extends");
                } else if t.text == "implements" {
                    mode = Some("implements");
                } else if t.text == "permits" {
                    mode = None;
                } else if let Some(m) = mode {
                    if m == "extends" {
                        extends_names.push(t.text.clone());
                    } else if m == "implements" {
                        implements_names.push(t.text.clone());
                    }
                }
            }
            _ => {}
        }
        j += 1;
    }

    if j >= tokens.len() || tokens[j].kind != TokKind::LBrace {
        return None;
    }

    let body_open_idx = j;
    let mut depth = 1i32;
    j += 1;
    let mut has_main = false;
    let mut main_line = 0usize;
    let mut java21_compact_main = false;

    while j < tokens.len() && depth > 0 {
        match tokens[j].kind {
            TokKind::LBrace => depth += 1,
            TokKind::RBrace => {
                depth -= 1;
                if depth == 0 {
                    break;
                }
            }
            TokKind::Ident if depth == 1 && tokens[j].text == "main" => {
                // Check if followed by (...) with class-level main signature
                if let Some((classic, compact)) = classify_main_signature(tokens, body_open_idx, j)
                {
                    if !has_main || classic {
                        has_main = true;
                        main_line = tokens[j].line;
                        java21_compact_main = compact && !classic;
                    }
                }
            }
            _ => {}
        }
        j += 1;
    }

    let end_byte = if j < tokens.len() {
        tokens[j].end_byte
    } else {
        *brace_depth += depth;
        src.len()
    };
    *next_i = if j < tokens.len() { j + 1 } else { j };

    let qualified_name = if pkg_name.is_empty() {
        name.clone()
    } else {
        format!("{pkg_name}.{name}")
    };

    Some(JavaTypeSummary {
        name,
        qualified_name,
        kind: kind.to_owned(),
        is_public,
        is_abstract,
        line,
        col,
        start_byte,
        end_byte,
        decl_start_byte,
        extends_names,
        implements_names,
        has_main,
        main_line,
        java21_compact_main,
        top_level: true,
    })
}

fn include_leading_javadoc_or_blank_adj(src: &str, mut start: usize) -> usize {
    // Walk backwards across ASCII spaces/tabs so column-0 modifiers preserve indentation/start cleanly
    let bytes = src.as_bytes();
    while start > 0 && (bytes[start - 1] == b' ' || bytes[start - 1] == b'\t') {
        start -= 1;
    }
    start
}

/// Inspects tokens immediately before and after `main` at class body depth 1.
/// Returns Some((is_classic_static_string_args, is_java21_compact_main)).
fn classify_main_signature(
    tokens: &[Token],
    body_open_idx: usize,
    main_idx: usize,
) -> Option<(bool, bool)> {
    let paren_open = main_idx + 1;
    if tokens.get(paren_open).map(|t| t.kind) != Some(TokKind::LParen) {
        return None;
    }
    // Look backward on the method signature up to `;`, `}`, or `{`
    let mut k = main_idx;
    let mut seen_void = false;
    let mut seen_static = false;
    let mut seen_private = false;
    while k > body_open_idx {
        k -= 1;
        let t = &tokens[k];
        if matches!(t.kind, TokKind::Semi | TokKind::LBrace | TokKind::RBrace) {
            break;
        }
        if t.kind == TokKind::Ident {
            if t.text == "void" {
                seen_void = true;
            } else if t.text == "static" {
                seen_static = true;
            } else if t.text == "private" {
                seen_private = true;
            }
        }
    }
    if !seen_void || seen_private {
        return None;
    }

    // Inspect parameter list inside (...)
    let mut p = paren_open + 1;
    let mut pdepth = 1i32;
    let mut param_tokens: Vec<&Token> = Vec::new();
    while p < tokens.len() && pdepth > 0 {
        match tokens[p].kind {
            TokKind::LParen => pdepth += 1,
            TokKind::RParen => {
                pdepth -= 1;
                if pdepth == 0 {
                    break;
                }
            }
            _ => param_tokens.push(&tokens[p]),
        }
        p += 1;
    }
    if pdepth != 0 {
        return None;
    }

    // Verify next token after ')' is '{' or 'throws'
    let mut after = p + 1;
    while after < tokens.len()
        && tokens[after].kind == TokKind::Ident
        && tokens[after].text == "throws"
    {
        after += 1;
        while after < tokens.len() && !matches!(tokens[after].kind, TokKind::LBrace | TokKind::Semi)
        {
            after += 1;
        }
    }
    if tokens.get(after).map(|t| t.kind) != Some(TokKind::LBrace) {
        return None;
    }

    if param_tokens.is_empty() {
        // Java 21+ compact/instance main: `void main()` / `static void main()`
        return Some((false, true));
    }

    // Standard `main(String[] args)` or `main(String... args)` or `main(final String args[])`
    let has_string = param_tokens
        .iter()
        .any(|t| t.kind == TokKind::Ident && (t.text == "String" || t.text == "lang"));
    let has_array_or_varargs = param_tokens
        .iter()
        .any(|t| matches!(t.kind, TokKind::LBracket | TokKind::Ellipsis));
    if seen_static && has_string && has_array_or_varargs {
        return Some((true, false));
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ignores_comments_strings_and_text_blocks() {
        let src = r#"
// public class FakeCommentClass { public static void main(String[] args) {} }
package com.example;

import java.util.*;

public class RealApp {
    String trap = "public class FakeInString { public static void main(String[] args) {} }";
    String block = """
        public class FakeInTextBlock {
            void test() {}
        }
        """;

    public static void main(String[] args) {
        class LocalClass {}
    }

    public static class NestedPublic {}
}

public class SecondPublic {
    int n = 42;
}
"#;
        let unit = parse_java_unit("app/Weird.java", src, "h".to_owned());
        assert_eq!(
            unit.package.as_ref().map(|p| p.name.as_str()),
            Some("com.example")
        );
        assert_eq!(unit.imports.len(), 1);
        assert_eq!(unit.types.len(), 2);
        assert_eq!(unit.types[0].name, "RealApp");
        assert!(unit.types[0].is_public);
        assert!(unit.types[0].has_main);
        assert_eq!(unit.types[1].name, "SecondPublic");
        assert!(unit.types[1].is_public);
        assert!(!unit.types[1].has_main);
        assert_eq!(unit.brace_balance, 0);
        assert!(unit.unclosed_literal.is_none());
    }

    #[test]
    fn parses_records_enums_annotations_and_varargs_main() {
        let src = r#"
@SuppressWarnings("all")
public record Point(int x, int y) {
    public static void main(String... args) {
        System.out.println(new Point(1, 2));
    }
}
"#;
        let unit = parse_java_unit("Point.java", src, "h".to_owned());
        assert_eq!(unit.types.len(), 1);
        assert_eq!(unit.types[0].kind, "record");
        assert_eq!(unit.types[0].name, "Point");
        assert!(unit.types[0].has_main);
    }
}
