//! Incremental line-state Java syntax parser, UTF-16 token extractor, rainbow brackets,
//! indentation guides, fold ranges, and sticky-scroll declaration headers.

use std::collections::{BTreeMap, VecDeque};

use lark_smartbuild::json::{obj, JsonValue};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LineState {
    Code,
    BlockComment,
    Javadoc,
    TextBlock,
}

#[derive(Debug, Clone)]
pub struct SyntaxToken {
    pub line: usize,
    pub ch_start: usize, // UTF-16 column
    pub ch_end: usize,   // UTF-16 column
    pub kind: &'static str,
}

#[derive(Debug, Clone)]
pub struct BracketToken {
    pub line: usize,
    pub ch: usize,
    pub depth: usize,
    pub ch_char: char,
    pub unmatched: bool,
}

#[derive(Debug, Clone)]
pub struct StickyHeader {
    pub start_line: usize,
    pub end_line: usize,
    pub depth: usize,
    pub label: String,
    pub kind: &'static str,
}

#[derive(Debug, Clone)]
pub struct FoldRange {
    pub start_line: usize,
    pub end_line: usize,
}

#[derive(Debug, Clone)]
struct CachedLine {
    text: String,
    start_state: LineState,
    end_state: LineState,
    tokens: Vec<SyntaxToken>,
}

#[derive(Debug, Clone)]
pub struct AnalyzedDocument {
    pub version: u64,
    pub lines: Vec<String>,
    line_cache: Vec<CachedLine>,
}

#[derive(Debug, Clone)]
pub struct AnalysisOutput {
    pub version: u64,
    pub incremental_lines_reparsed: usize,
    pub total_lines: usize,
    pub degraded_large_file: bool,
    pub tokens: Vec<SyntaxToken>,
    pub brackets: Vec<BracketToken>,
    pub folds: Vec<FoldRange>,
    pub sticky_headers: Vec<StickyHeader>,
}

pub struct IncrementalSyntaxService {
    docs: BTreeMap<String, AnalyzedDocument>,
    lru_order: VecDeque<String>,
}

const MAX_CACHED_DOCS: usize = 32;
const LARGE_FILE_LINE_THRESHOLD: usize = 6000;

impl Default for IncrementalSyntaxService {
    fn default() -> Self {
        Self::new()
    }
}

impl IncrementalSyntaxService {
    pub fn new() -> Self {
        Self {
            docs: BTreeMap::new(),
            lru_order: VecDeque::new(),
        }
    }

    pub fn close_doc(&mut self, doc_id: &str) {
        self.docs.remove(doc_id);
        self.lru_order.retain(|id| id != doc_id);
    }

    pub fn cached_doc_count(&self) -> usize {
        self.docs.len()
    }

    pub fn update_document(
        &mut self,
        doc_id: &str,
        version: u64,
        text: &str,
        changed_from_line: Option<usize>,
    ) -> AnalysisOutput {
        // Stale request guard
        if let Some(existing) = self.docs.get(doc_id) {
            if version > 0 && version < existing.version {
                return build_output(existing, 0);
            }
        }

        let new_lines: Vec<String> = text
            .split('\n')
            .map(|s| s.trim_end_matches('\r').to_owned())
            .collect();
        let degraded = new_lines.len() > LARGE_FILE_LINE_THRESHOLD;

        let mut reparsed = 0usize;
        let mut cache: Vec<CachedLine> = Vec::with_capacity(new_lines.len());

        let old_cache = self.docs.get(doc_id).map(|d| &d.line_cache);
        let mut prefix_keep = 0usize;
        if let Some(old) = old_cache {
            let hint_limit = changed_from_line.unwrap_or(usize::MAX);
            while prefix_keep < new_lines.len()
                && prefix_keep < old.len()
                && prefix_keep < hint_limit
                && old[prefix_keep].text == new_lines[prefix_keep]
            {
                cache.push(old[prefix_keep].clone());
                prefix_keep += 1;
            }
        }

        let mut cur_state = cache.last().map(|c| c.end_state).unwrap_or(LineState::Code);

        // Find identical suffix length from bottom when text shrinks or grows in middle
        let old_tail_map: BTreeMap<usize, &CachedLine> = old_cache
            .map(|old| {
                let min_len = old.len().min(new_lines.len());
                let mut suffix_count = 0usize;
                while suffix_count + prefix_keep < min_len {
                    let oi = old.len() - 1 - suffix_count;
                    let ni = new_lines.len() - 1 - suffix_count;
                    if old[oi].text != new_lines[ni] {
                        break;
                    }
                    suffix_count += 1;
                }
                let start_new_tail = new_lines.len() - suffix_count;
                let start_old_tail = old.len() - suffix_count;
                let mut map = BTreeMap::new();
                for off in 0..suffix_count {
                    map.insert(start_new_tail + off, &old[start_old_tail + off]);
                }
                map
            })
            .unwrap_or_default();

        for (idx, line_text) in new_lines.iter().enumerate().skip(prefix_keep) {
            if let Some(reusable) = old_tail_map.get(&idx) {
                if reusable.start_state == cur_state {
                    let mut cloned = (*reusable).clone();
                    if cloned.tokens.iter().any(|t| t.line != idx) {
                        for tok in &mut cloned.tokens {
                            tok.line = idx;
                        }
                    }
                    cur_state = cloned.end_state;
                    cache.push(cloned);
                    continue;
                }
            }
            let (tokens, end_state) = tokenize_java_line(idx, line_text, cur_state);
            reparsed += 1;
            cache.push(CachedLine {
                text: line_text.clone(),
                start_state: cur_state,
                end_state,
                tokens,
            });
            cur_state = end_state;
        }

        let doc = AnalyzedDocument {
            version,
            lines: new_lines,
            line_cache: cache,
        };
        let out = build_output(&doc, reparsed);

        self.docs.insert(doc_id.to_owned(), doc);
        self.lru_order.retain(|id| id != doc_id);
        self.lru_order.push_back(doc_id.to_owned());
        while self.lru_order.len() > MAX_CACHED_DOCS {
            if let Some(evict) = self.lru_order.pop_front() {
                self.docs.remove(&evict);
            }
        }
        let _ = degraded;
        out
    }
}

fn build_output(doc: &AnalyzedDocument, reparsed: usize) -> AnalysisOutput {
    let degraded = doc.lines.len() > LARGE_FILE_LINE_THRESHOLD;
    let mut all_tokens = Vec::new();
    let mut brackets = Vec::new();
    let mut folds = Vec::new();
    let mut sticky_headers = Vec::new();

    if !degraded {
        // Compute syntax-aware scope, contextual keywords, constructor/call/constant differentiation,
        // rainbow brackets, and sticky-scroll blocks across cached lines.
        type ScopeEntry = (char, usize, Option<(String, &'static str)>, usize);
        let mut scope_stack: Vec<ScopeEntry> = Vec::new();
        let mut last_sig_header: Option<(usize, String, &'static str)> = None;

        for (i, cl) in doc.line_cache.iter().enumerate() {
            let line_no = i;
            let n = cl.tokens.len();
            let mut prev_refined: Option<(&'static str, String)> = None;
            for t_idx in 0..n {
                let mut tok = cl.tokens[t_idx].clone();
                let word = utf16_slice(&cl.text, tok.ch_start, tok.ch_end);

                // Contextual keyword refinement + structural token enhancement
                let prev_word = prev_refined.take();
                let next_tok = cl.tokens.get(t_idx + 1);
                let next_word = next_tok.map(|nt| utf16_slice(&cl.text, nt.ch_start, nt.ch_end));

                if tok.kind == "ctx-keyword" {
                    let prev_is_decl_ctx = prev_word.as_ref().is_none_or(|(pk, pw)| {
                        let pk = *pk;
                        pk == "modifier"
                            || pk == "annotation"
                            || pk == "keyword"
                            || pw == ";"
                            || pw == "}"
                            || pw == "{"
                    });
                    let next_looks_ident = next_tok.is_some_and(|nt| {
                        matches!(nt.kind, "variable" | "class-type" | "ctx-keyword")
                    });
                    tok.kind = match word.as_str() {
                        "yield" => {
                            if next_word.as_deref() == Some("=")
                                || prev_word.as_ref().is_some_and(|(_, p)| p == ".")
                            {
                                "variable"
                            } else {
                                "control"
                            }
                        }
                        "var" => {
                            if next_looks_ident && prev_is_decl_ctx {
                                "keyword"
                            } else {
                                "variable"
                            }
                        }
                        "record" if prev_is_decl_ctx && next_looks_ident => "keyword",
                        "sealed"
                            if prev_is_decl_ctx
                                && (next_looks_ident
                                    || next_tok.is_some_and(|nt| {
                                        matches!(nt.kind, "keyword" | "modifier")
                                    })) =>
                        {
                            "modifier"
                        }
                        "permits" if prev_is_decl_ctx && next_looks_ident => "modifier",
                        "record" | "sealed" | "permits" => "variable",
                        _ => "variable",
                    };
                }

                // Track declaration headings cleanly (`class Foo`, `interface Bar`, `enum Baz`, `record Qux`, method headers)
                if let Some((pk, pw)) = prev_word {
                    if pk == "keyword"
                        && matches!(pw.as_str(), "class" | "interface" | "enum" | "record")
                    {
                        let decl_kind = match pw.as_str() {
                            "interface" => "interface-type",
                            "enum" => "enum-type",
                            "record" => "record-type",
                            _ => "class-type",
                        };
                        tok.kind = decl_kind;
                        last_sig_header = Some((line_no, format!("{pw} {word}"), decl_kind));
                    } else if pw == "new" && tok.kind == "class-type" {
                        tok.kind = "constructor";
                    } else if tok.kind == "variable" {
                        if let Some(nw) = next_word.as_deref() {
                            if nw == "(" {
                                if pw == "new" {
                                    tok.kind = "constructor";
                                } else if is_method_declaration_line(&cl.text, t_idx, &cl.tokens) {
                                    tok.kind = "method-decl";
                                    last_sig_header =
                                        Some((line_no, format!("{word}(…)"), "method-decl"));
                                } else if prev_is_dot_capital(&cl.tokens, t_idx, &cl.text) {
                                    tok.kind = "method-static";
                                } else {
                                    tok.kind = "method-call";
                                }
                            } else if is_upper_constant(&word) {
                                tok.kind = "constant";
                            }
                        } else if is_upper_constant(&word) {
                            tok.kind = "constant";
                        }
                    } else if tok.kind == "class-type" && next_word.as_deref() == Some("(") {
                        if pw == "new" {
                            tok.kind = "constructor";
                        } else if is_constructor_decl_line(&cl.text) {
                            tok.kind = "constructor";
                            last_sig_header = Some((line_no, format!("{word}(…)"), "constructor"));
                        }
                    }
                } else if tok.kind == "variable" && next_word.as_deref() == Some("(") {
                    tok.kind = "method-call";
                } else if tok.kind == "class-type"
                    && next_word.as_deref() == Some("(")
                    && is_constructor_decl_line(&cl.text)
                {
                    tok.kind = "constructor";
                    last_sig_header = Some((line_no, format!("{word}(…)"), "constructor"));
                }

                // Rainbow brackets from Code-state tokens only (comments/strings excluded automatically!)
                if tok.kind == "punctuation" && word.len() == 1 {
                    let ch = word.chars().next().unwrap_or(' ');
                    if matches!(ch, '(' | '{' | '[') {
                        let depth = scope_stack.len();
                        let bkt_idx = brackets.len();
                        brackets.push(BracketToken {
                            line: line_no,
                            ch: tok.ch_start,
                            depth,
                            ch_char: ch,
                            unmatched: false,
                        });
                        let hdr = if ch == '{' {
                            last_sig_header.take().map(|(_, lbl, k)| (lbl, k))
                        } else {
                            None
                        };
                        scope_stack.push((ch, line_no, hdr, bkt_idx));
                    } else if matches!(ch, ')' | '}' | ']') {
                        let expected_open = match ch {
                            ')' => '(',
                            '}' => '{',
                            ']' => '[',
                            _ => ' ',
                        };
                        if let Some((open_ch, open_line, hdr, open_bkt_idx)) = scope_stack.pop() {
                            let depth = scope_stack.len();
                            let unmatched = open_ch != expected_open;
                            if unmatched {
                                if let Some(ob) = brackets.get_mut(open_bkt_idx) {
                                    ob.unmatched = true;
                                }
                            }
                            brackets.push(BracketToken {
                                line: line_no,
                                ch: tok.ch_start,
                                depth,
                                ch_char: ch,
                                unmatched,
                            });
                            if ch == '}' && line_no > open_line {
                                folds.push(FoldRange {
                                    start_line: open_line,
                                    end_line: line_no,
                                });
                                if let Some((lbl, kind)) = hdr {
                                    sticky_headers.push(StickyHeader {
                                        start_line: open_line,
                                        end_line: line_no,
                                        depth,
                                        label: lbl,
                                        kind,
                                    });
                                }
                            }
                        } else {
                            brackets.push(BracketToken {
                                line: line_no,
                                ch: tok.ch_start,
                                depth: 0,
                                ch_char: ch,
                                unmatched: true,
                            });
                        }
                    }
                }

                // Clear stale sig header after semicolon (statements aren't block headers)
                if tok.kind == "punctuation" && word == ";" {
                    last_sig_header = None;
                }

                // Skip pushing whitespace/plain punctuation noise when unneeded; keep operators/punctuation compact
                if tok.kind != "ctx-keyword" {
                    prev_refined = Some((tok.kind, word.clone()));
                    all_tokens.push(tok);
                } else {
                    prev_refined = Some((tok.kind, word));
                }
            }
        }
        // Any opening brackets left unclosed at EOF are unmatched
        for (_, _, _, bkt_idx) in scope_stack {
            if let Some(ob) = brackets.get_mut(bkt_idx) {
                ob.unmatched = true;
            }
        }
    }

    sticky_headers.sort_by_key(|s| (s.start_line, s.depth));
    folds.sort_by_key(|f| f.start_line);

    AnalysisOutput {
        version: doc.version,
        incremental_lines_reparsed: reparsed,
        total_lines: doc.lines.len(),
        degraded_large_file: degraded,
        tokens: all_tokens,
        brackets,
        folds,
        sticky_headers,
    }
}

fn prev_is_dot_capital(tokens: &[SyntaxToken], idx: usize, line_text: &str) -> bool {
    if idx < 2 {
        return false;
    }
    let dot_tok = &tokens[idx - 1];
    if utf16_slice(line_text, dot_tok.ch_start, dot_tok.ch_end) != "." {
        return false;
    }
    let recv = &tokens[idx - 2];
    recv.kind == "class-type"
}

fn is_method_declaration_line(line_text: &str, idx: usize, tokens: &[SyntaxToken]) -> bool {
    // Pattern: (modifiers/annotations/return-type) <name> ( ... ) [throws ...] {
    let trimmed = line_text.trim();
    if !trimmed.ends_with('{')
        && !trimmed.contains(") {")
        && !trimmed.contains(") throws")
        && !trimmed.ends_with(')')
    {
        return false;
    }
    if idx == 0 {
        return false;
    }
    let prev = &tokens[idx - 1];
    matches!(
        prev.kind,
        "primitive" | "class-type" | "modifier" | "keyword"
    ) || utf16_slice(line_text, prev.ch_start, prev.ch_end) == ">"
        || utf16_slice(line_text, prev.ch_start, prev.ch_end) == "]"
}

fn is_constructor_decl_line(line_text: &str) -> bool {
    let t = line_text.trim_start();
    (t.starts_with("public ") || t.starts_with("protected ") || t.starts_with("private "))
        && t.contains('(')
        && (t.ends_with('{') || t.contains("throws "))
}

fn is_upper_constant(word: &str) -> bool {
    word.len() >= 2
        && word.chars().any(|c| c.is_ascii_uppercase())
        && word
            .chars()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
}

fn utf16_slice(s: &str, ch_start: usize, ch_end: usize) -> String {
    let mut out = String::new();
    let mut u16_pos = 0usize;
    for ch in s.chars() {
        let len16 = ch.len_utf16();
        if u16_pos >= ch_start && u16_pos < ch_end {
            out.push(ch);
        }
        u16_pos += len16;
        if u16_pos >= ch_end {
            break;
        }
    }
    out
}

fn tokenize_java_line(
    line_no: usize,
    line: &str,
    mut state: LineState,
) -> (Vec<SyntaxToken>, LineState) {
    let mut tokens = Vec::new();
    let bytes = line.as_bytes();
    let mut i = 0usize;
    let mut u16_col = 0usize;

    let advance_one = |pos: &mut usize, u16_c: &mut usize| -> Option<char> {
        let ch = line[*pos..].chars().next()?;
        *pos += ch.len_utf8();
        *u16_c += ch.len_utf16();
        Some(ch)
    };

    if matches!(state, LineState::BlockComment | LineState::Javadoc) {
        let start_u16 = u16_col;
        let is_doc = state == LineState::Javadoc;
        let mut closed = false;
        while i + 1 < bytes.len() {
            if bytes[i] == b'*' && bytes[i + 1] == b'/' {
                advance_one(&mut i, &mut u16_col);
                advance_one(&mut i, &mut u16_col);
                state = LineState::Code;
                closed = true;
                break;
            }
            if is_doc && bytes[i] == b'@' && (i == 0 || bytes[i - 1].is_ascii_whitespace()) {
                if u16_col > start_u16 {
                    tokens.push(SyntaxToken {
                        line: line_no,
                        ch_start: start_u16,
                        ch_end: u16_col,
                        kind: "doc-comment",
                    });
                }
                let tag_start = u16_col;
                advance_one(&mut i, &mut u16_col);
                while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'-') {
                    advance_one(&mut i, &mut u16_col);
                }
                tokens.push(SyntaxToken {
                    line: line_no,
                    ch_start: tag_start,
                    ch_end: u16_col,
                    kind: "doc-tag",
                });
                let rest_start = u16_col;
                while i + 1 < bytes.len() {
                    if bytes[i] == b'*' && bytes[i + 1] == b'/' {
                        advance_one(&mut i, &mut u16_col);
                        advance_one(&mut i, &mut u16_col);
                        state = LineState::Code;
                        closed = true;
                        break;
                    }
                    advance_one(&mut i, &mut u16_col);
                }
                if !closed {
                    while i < bytes.len() {
                        advance_one(&mut i, &mut u16_col);
                    }
                }
                if u16_col > rest_start {
                    tokens.push(SyntaxToken {
                        line: line_no,
                        ch_start: rest_start,
                        ch_end: u16_col,
                        kind: "doc-comment",
                    });
                }
                if state == LineState::Code {
                    break;
                }
                return (tokens, state);
            }
            advance_one(&mut i, &mut u16_col);
        }
        if !closed && state != LineState::Code {
            while i < bytes.len() {
                advance_one(&mut i, &mut u16_col);
            }
            tokens.push(SyntaxToken {
                line: line_no,
                ch_start: start_u16,
                ch_end: u16_col,
                kind: if is_doc { "doc-comment" } else { "comment" },
            });
            return (tokens, state);
        } else if closed {
            tokens.push(SyntaxToken {
                line: line_no,
                ch_start: start_u16,
                ch_end: u16_col,
                kind: if is_doc { "doc-comment" } else { "comment" },
            });
        }
    }

    if state == LineState::TextBlock {
        let start_u16 = u16_col;
        while i < bytes.len() {
            if bytes[i] == b'\\' {
                if u16_col > start_u16 {
                    tokens.push(SyntaxToken {
                        line: line_no,
                        ch_start: start_u16,
                        ch_end: u16_col,
                        kind: "string",
                    });
                }
                let esc_start = u16_col;
                advance_one(&mut i, &mut u16_col);
                advance_one(&mut i, &mut u16_col);
                tokens.push(SyntaxToken {
                    line: line_no,
                    ch_start: esc_start,
                    ch_end: u16_col,
                    kind: "escape",
                });
                let cont_start = u16_col;
                let (tail_toks, end_st) = tokenize_text_block_rest(line_no, line, i, cont_start);
                tokens.extend(tail_toks);
                return (tokens, end_st);
            }
            if i + 2 < bytes.len() && &bytes[i..i + 3] == b"\"\"\"" {
                advance_one(&mut i, &mut u16_col);
                advance_one(&mut i, &mut u16_col);
                advance_one(&mut i, &mut u16_col);
                tokens.push(SyntaxToken {
                    line: line_no,
                    ch_start: start_u16,
                    ch_end: u16_col,
                    kind: "string",
                });
                state = LineState::Code;
                break;
            }
            advance_one(&mut i, &mut u16_col);
        }
        if state == LineState::TextBlock {
            if u16_col > start_u16 {
                tokens.push(SyntaxToken {
                    line: line_no,
                    ch_start: start_u16,
                    ch_end: u16_col,
                    kind: "string",
                });
            }
            return (tokens, LineState::TextBlock);
        }
    }

    while i < bytes.len() {
        let b = bytes[i];
        if b.is_ascii_whitespace() {
            advance_one(&mut i, &mut u16_col);
            continue;
        }
        // Line comment
        if i + 1 < bytes.len() && b == b'/' && bytes[i + 1] == b'/' {
            let start_u16 = u16_col;
            while i < bytes.len() {
                advance_one(&mut i, &mut u16_col);
            }
            tokens.push(SyntaxToken {
                line: line_no,
                ch_start: start_u16,
                ch_end: u16_col,
                kind: "comment",
            });
            break;
        }
        // Block comment or Javadoc
        if i + 1 < bytes.len() && b == b'/' && bytes[i + 1] == b'*' {
            let mut seg_start = u16_col;
            let is_doc = i + 2 < bytes.len()
                && bytes[i + 2] == b'*'
                && (i + 3 >= bytes.len() || bytes[i + 3] != b'/');
            let base_kind = if is_doc { "doc-comment" } else { "comment" };
            advance_one(&mut i, &mut u16_col);
            advance_one(&mut i, &mut u16_col);
            let mut closed = false;
            while i + 1 < bytes.len() {
                if bytes[i] == b'*' && bytes[i + 1] == b'/' {
                    advance_one(&mut i, &mut u16_col);
                    advance_one(&mut i, &mut u16_col);
                    closed = true;
                    break;
                }
                if is_doc
                    && bytes[i] == b'@'
                    && bytes.get(i + 1).is_some_and(u8::is_ascii_alphabetic)
                {
                    if u16_col > seg_start {
                        tokens.push(SyntaxToken {
                            line: line_no,
                            ch_start: seg_start,
                            ch_end: u16_col,
                            kind: base_kind,
                        });
                    }
                    let tag_start = u16_col;
                    advance_one(&mut i, &mut u16_col);
                    while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'-')
                    {
                        advance_one(&mut i, &mut u16_col);
                    }
                    tokens.push(SyntaxToken {
                        line: line_no,
                        ch_start: tag_start,
                        ch_end: u16_col,
                        kind: "doc-tag",
                    });
                    seg_start = u16_col;
                    continue;
                }
                advance_one(&mut i, &mut u16_col);
            }
            if !closed {
                while i < bytes.len() {
                    advance_one(&mut i, &mut u16_col);
                }
                state = if is_doc {
                    LineState::Javadoc
                } else {
                    LineState::BlockComment
                };
            }
            if u16_col > seg_start {
                tokens.push(SyntaxToken {
                    line: line_no,
                    ch_start: seg_start,
                    ch_end: u16_col,
                    kind: base_kind,
                });
            }
            continue;
        }
        // Text block opening """
        if i + 2 < bytes.len() && &bytes[i..i + 3] == b"\"\"\"" {
            let start_u16 = u16_col;
            advance_one(&mut i, &mut u16_col);
            advance_one(&mut i, &mut u16_col);
            advance_one(&mut i, &mut u16_col);
            tokens.push(SyntaxToken {
                line: line_no,
                ch_start: start_u16,
                ch_end: u16_col,
                kind: "string",
            });
            let (rest, next_st) = tokenize_text_block_rest(line_no, line, i, u16_col);
            if next_st == LineState::TextBlock {
                tokens.extend(rest);
                return (tokens, LineState::TextBlock);
            } else {
                // Single-line text block unlikely in Java (JLS requires newline after """), fallback advance to end
                while i < bytes.len() {
                    advance_one(&mut i, &mut u16_col);
                }
                return (tokens, next_st);
            }
        }
        // String or char literal with escape splitting
        if b == b'"' || b == b'\'' {
            let quote = b;
            let base_kind = if quote == b'\'' { "char-lit" } else { "string" };
            let mut seg_start = u16_col;
            advance_one(&mut i, &mut u16_col);
            while i < bytes.len() {
                if bytes[i] == b'\\' {
                    if u16_col > seg_start {
                        tokens.push(SyntaxToken {
                            line: line_no,
                            ch_start: seg_start,
                            ch_end: u16_col,
                            kind: base_kind,
                        });
                    }
                    let esc_start = u16_col;
                    advance_one(&mut i, &mut u16_col);
                    advance_one(&mut i, &mut u16_col);
                    tokens.push(SyntaxToken {
                        line: line_no,
                        ch_start: esc_start,
                        ch_end: u16_col,
                        kind: "escape",
                    });
                    seg_start = u16_col;
                    continue;
                }
                if bytes[i] == quote {
                    advance_one(&mut i, &mut u16_col);
                    break;
                }
                advance_one(&mut i, &mut u16_col);
            }
            if u16_col > seg_start {
                tokens.push(SyntaxToken {
                    line: line_no,
                    ch_start: seg_start,
                    ch_end: u16_col,
                    kind: base_kind,
                });
            }
            continue;
        }
        // Annotation @Name
        if b == b'@' {
            let start_u16 = u16_col;
            advance_one(&mut i, &mut u16_col);
            while i < bytes.len() && is_ident_part(&line[i..]) {
                advance_one(&mut i, &mut u16_col);
            }
            tokens.push(SyntaxToken {
                line: line_no,
                ch_start: start_u16,
                ch_end: u16_col,
                kind: "annotation",
            });
            continue;
        }
        // Identifier / Keyword
        if is_ident_start(&line[i..]) {
            let byte_start = i;
            let start_u16 = u16_col;
            while i < bytes.len() && is_ident_part(&line[i..]) {
                advance_one(&mut i, &mut u16_col);
            }
            let word = &line[byte_start..i];
            let kind = classify_word(word);
            tokens.push(SyntaxToken {
                line: line_no,
                ch_start: start_u16,
                ch_end: u16_col,
                kind,
            });
            continue;
        }
        // Number literal
        if b.is_ascii_digit() {
            let start_u16 = u16_col;
            while i < bytes.len()
                && (bytes[i].is_ascii_alphanumeric()
                    || bytes[i] == b'_'
                    || (bytes[i] == b'.' && bytes.get(i + 1).is_some_and(u8::is_ascii_digit)))
            {
                advance_one(&mut i, &mut u16_col);
            }
            tokens.push(SyntaxToken {
                line: line_no,
                ch_start: start_u16,
                ch_end: u16_col,
                kind: "number",
            });
            continue;
        }
        // Multi-char operators ::, ->, ==, etc.
        if matches!(
            b,
            b'=' | b'+'
                | b'-'
                | b'*'
                | b'/'
                | b'%'
                | b'!'
                | b'&'
                | b'|'
                | b'^'
                | b'~'
                | b'<'
                | b'>'
                | b'?'
                | b':'
        ) {
            let start_u16 = u16_col;
            if i + 1 < bytes.len()
                && ((b == b':' && bytes[i + 1] == b':')
                    || (b == b'-' && bytes[i + 1] == b'>')
                    || matches!(bytes[i + 1], b'=' | b'&' | b'|' | b'+' | b'-' | b'<' | b'>'))
            {
                advance_one(&mut i, &mut u16_col);
                advance_one(&mut i, &mut u16_col);
                tokens.push(SyntaxToken {
                    line: line_no,
                    ch_start: start_u16,
                    ch_end: u16_col,
                    kind: "operator",
                });
            } else {
                advance_one(&mut i, &mut u16_col);
                tokens.push(SyntaxToken {
                    line: line_no,
                    ch_start: start_u16,
                    ch_end: u16_col,
                    kind: "operator",
                });
            }
            continue;
        }
        // Punctuation: ( ) { } [ ] ; , .
        let start_u16 = u16_col;
        advance_one(&mut i, &mut u16_col);
        tokens.push(SyntaxToken {
            line: line_no,
            ch_start: start_u16,
            ch_end: u16_col,
            kind: "punctuation",
        });
    }

    (tokens, state)
}

fn tokenize_text_block_rest(
    line_no: usize,
    line: &str,
    mut i: usize,
    mut u16_col: usize,
) -> (Vec<SyntaxToken>, LineState) {
    let bytes = line.as_bytes();
    let mut tokens = Vec::new();
    let mut seg_start = u16_col;
    while i < bytes.len() {
        if bytes[i] == b'\\' {
            if u16_col > seg_start {
                tokens.push(SyntaxToken {
                    line: line_no,
                    ch_start: seg_start,
                    ch_end: u16_col,
                    kind: "string",
                });
            }
            let esc_start = u16_col;
            if let Some(ch) = line[i..].chars().next() {
                i += ch.len_utf8();
                u16_col += ch.len_utf16();
            }
            if i < bytes.len() {
                if let Some(ch) = line[i..].chars().next() {
                    i += ch.len_utf8();
                    u16_col += ch.len_utf16();
                }
            }
            tokens.push(SyntaxToken {
                line: line_no,
                ch_start: esc_start,
                ch_end: u16_col,
                kind: "escape",
            });
            seg_start = u16_col;
            continue;
        }
        if i + 2 < bytes.len() && &bytes[i..i + 3] == b"\"\"\"" {
            u16_col += 3;
            if u16_col > seg_start {
                tokens.push(SyntaxToken {
                    line: line_no,
                    ch_start: seg_start,
                    ch_end: u16_col,
                    kind: "string",
                });
            }
            return (tokens, LineState::Code);
        }
        if let Some(ch) = line[i..].chars().next() {
            i += ch.len_utf8();
            u16_col += ch.len_utf16();
        } else {
            break;
        }
    }
    if u16_col > seg_start {
        tokens.push(SyntaxToken {
            line: line_no,
            ch_start: seg_start,
            ch_end: u16_col,
            kind: "string",
        });
    }
    (tokens, LineState::TextBlock)
}

fn is_ident_start(s: &str) -> bool {
    s.chars()
        .next()
        .is_some_and(|ch| ch == '_' || ch == '$' || ch.is_alphabetic())
}

fn is_ident_part(s: &str) -> bool {
    s.chars()
        .next()
        .is_some_and(|ch| ch == '_' || ch == '$' || ch.is_alphanumeric())
}

fn classify_word(word: &str) -> &'static str {
    match word {
        "class" | "interface" | "enum" | "package" | "import" | "extends" | "implements"
        | "new" | "this" | "super" | "instanceof" => "keyword",
        "if" | "else" | "switch" | "case" | "default" | "for" | "while" | "do" | "break"
        | "continue" | "return" | "try" | "catch" | "finally" | "throw" | "throws" | "assert" => {
            "control"
        }
        "public" | "private" | "protected" | "static" | "final" | "abstract" | "synchronized"
        | "volatile" | "transient" | "native" | "strictfp" => "modifier",
        "boolean" | "byte" | "char" | "double" | "float" | "int" | "long" | "short" | "void" => {
            "primitive"
        }
        "true" | "false" => "boolean-lit",
        "null" => "null-lit",
        // Contextual keywords resolved by structural pass: only highlighted in syntactic positions!
        "var" | "yield" | "record" | "sealed" | "permits" | "when" => "ctx-keyword",
        _ => {
            if word.chars().next().is_some_and(|c| c.is_ascii_uppercase()) {
                if is_upper_constant(word) {
                    "constant"
                } else {
                    "class-type"
                }
            } else {
                "variable"
            }
        }
    }
}

impl AnalysisOutput {
    pub fn to_json(&self) -> JsonValue {
        let toks = self
            .tokens
            .iter()
            .map(|t| {
                JsonValue::Arr(vec![
                    JsonValue::Num(t.line as f64),
                    JsonValue::Num(t.ch_start as f64),
                    JsonValue::Num((t.ch_end - t.ch_start) as f64),
                    JsonValue::Str(t.kind.to_owned()),
                ])
            })
            .collect();
        let bkts = self
            .brackets
            .iter()
            .map(|b| {
                JsonValue::Arr(vec![
                    JsonValue::Num(b.line as f64),
                    JsonValue::Num(b.ch as f64),
                    JsonValue::Num(b.depth as f64),
                    JsonValue::Bool(b.unmatched),
                ])
            })
            .collect();
        let hdrs = self
            .sticky_headers
            .iter()
            .map(|h| {
                obj(vec![
                    ("startLine", JsonValue::Num(h.start_line as f64)),
                    ("endLine", JsonValue::Num(h.end_line as f64)),
                    ("depth", JsonValue::Num(h.depth as f64)),
                    ("label", JsonValue::Str(h.label.clone())),
                    ("kind", JsonValue::Str(h.kind.to_owned())),
                ])
            })
            .collect();
        let folds = self
            .folds
            .iter()
            .map(|f| {
                JsonValue::Arr(vec![
                    JsonValue::Num(f.start_line as f64),
                    JsonValue::Num(f.end_line as f64),
                ])
            })
            .collect();
        obj(vec![
            ("ok", JsonValue::Bool(true)),
            ("version", JsonValue::Num(self.version as f64)),
            ("totalLines", JsonValue::Num(self.total_lines as f64)),
            (
                "incrementalLinesReparsed",
                JsonValue::Num(self.incremental_lines_reparsed as f64),
            ),
            (
                "degradedLargeFile",
                JsonValue::Bool(self.degraded_large_file),
            ),
            ("tokens", JsonValue::Arr(toks)),
            ("brackets", JsonValue::Arr(bkts)),
            ("stickyHeaders", JsonValue::Arr(hdrs)),
            ("folds", JsonValue::Arr(folds)),
        ])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn incremental_edit_only_reparses_changed_lines_and_tracks_utf16_offsets() {
        let mut svc = IncrementalSyntaxService::new();
        let src = "\
public class Player {
    private static final int MAX_SCORE = 100;
    public void greet() {
        String s = \"hi \\\"😀\\\"\\n\";
        int record = 5;
    }
}
";
        let first = svc.update_document("Player.java", 1, src, None);
        assert_eq!(first.total_lines, 8);
        assert_eq!(first.incremental_lines_reparsed, 8);
        // Line 4 (0-based): `int record = 5;` -> `record` is contextual keyword used as variable!
        let rec_tok = first
            .tokens
            .iter()
            .find(|t| t.line == 4 && t.ch_start == 12)
            .unwrap();
        assert_eq!(rec_tok.kind, "variable");

        // Escape sequence inside string with UTF-16 surrogate pair 😀 (2 UTF-16 code units!)
        assert!(first
            .tokens
            .iter()
            .any(|t| t.line == 3 && t.kind == "escape"));

        // Incremental single-line edit on line 5 -> unchanged lines skipped cleanly!
        let edited = src.replace("int record = 5;", "int record = 9;");
        let second = svc.update_document("Player.java", 2, &edited, Some(4));
        assert!(
            second.incremental_lines_reparsed <= 2,
            "reparsed={}",
            second.incremental_lines_reparsed
        );

        // Clean close removes state
        svc.close_doc("Player.java");
        assert_eq!(svc.cached_doc_count(), 0);
    }

    #[test]
    fn ignores_brackets_inside_strings_and_comments_and_extracts_sticky_headers() {
        let mut svc = IncrementalSyntaxService::new();
        let src = "\
public class Demo {
    public void run() {
        String a = \"{{{(\";
        // ))))
    }
}
";
        let out = svc.update_document("Demo.java", 1, src, None);
        assert_eq!(out.brackets.len(), 6); // 3 pairs: Demo{ }, run(), run{ }
        assert!(out.brackets.iter().all(|b| !b.unmatched));
        assert_eq!(out.sticky_headers.len(), 2);
        assert_eq!(out.sticky_headers[0].label, "class Demo");
    }
}
