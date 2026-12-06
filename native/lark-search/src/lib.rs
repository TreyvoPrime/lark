// Search input is UTF-8 already case-folded by the browser to preserve its
// locale-independent JavaScript lowercase semantics. File boundaries and
// lengths use little-endian u32. Results contain pairs (file index, line index).
fn read_u32(input: &[u8], offset: &mut usize) -> Option<usize> {
    let end = offset.checked_add(4)?;
    let bytes: [u8; 4] = input.get(*offset..end)?.try_into().ok()?;
    *offset = end;
    Some(u32::from_le_bytes(bytes) as usize)
}
fn read_bytes<'a>(input: &'a [u8], offset: &mut usize, length: usize) -> Option<&'a [u8]> {
    let end = offset.checked_add(length)?;
    let value = input.get(*offset..end)?;
    *offset = end;
    Some(value)
}
fn search(input: &[u8]) -> Option<Vec<u32>> {
    let mut offset = 0;
    let query_len = read_u32(input, &mut offset)?;
    let query = read_bytes(input, &mut offset, query_len)?;
    let count = read_u32(input, &mut offset)?;
    if count > input.len() / 4 {
        return None;
    }
    let mut results = Vec::new();
    for file in 0..count {
        let len = read_u32(input, &mut offset)?;
        let content = read_bytes(input, &mut offset, len)?;
        if query.is_empty() {
            continue;
        }
        for (line, text) in content.split(|b| *b == b'\n').enumerate() {
            if text.windows(query.len()).any(|window| window == query) {
                results.push(u32::try_from(file).ok()?);
                results.push(u32::try_from(line).ok()?);
            }
        }
    }
    if offset != input.len() {
        return None;
    }
    Some(results)
}
struct Entry {
    file: u32,
    line: u32,
    text: Vec<u8>,
}
struct Index {
    entries: Vec<Entry>,
    grams: std::collections::HashMap<[u8; 3], Vec<usize>>,
}
impl Index {
    fn build(input: &[u8]) -> Option<Self> {
        let mut offset = 0;
        let query_len = read_u32(input, &mut offset)?;
        read_bytes(input, &mut offset, query_len)?;
        let count = read_u32(input, &mut offset)?;
        if count > input.len() / 4 {
            return None;
        }
        let mut index = Self {
            entries: Vec::new(),
            grams: std::collections::HashMap::new(),
        };
        let mut postings = 0usize;
        for file in 0..count {
            let len = read_u32(input, &mut offset)?;
            let content = read_bytes(input, &mut offset, len)?;
            for (line, text) in content.split(|b| *b == b'\n').enumerate() {
                if index.entries.len() >= 200_000 {
                    return None;
                }
                let id = index.entries.len();
                let mut seen = std::collections::HashSet::new();
                for gram in text.windows(3) {
                    let gram = [gram[0], gram[1], gram[2]];
                    if seen.insert(gram) {
                        postings += 1;
                        if postings > 1_000_000 {
                            return None;
                        }
                        index.grams.entry(gram).or_default().push(id);
                    }
                }
                index.entries.push(Entry {
                    file: u32::try_from(file).ok()?,
                    line: u32::try_from(line).ok()?,
                    text: text.to_vec(),
                });
            }
        }
        if offset != input.len() {
            return None;
        }
        Some(index)
    }
    fn find(&self, query: &[u8]) -> Vec<u32> {
        if query.is_empty() {
            return Vec::new();
        }
        let mut found = Vec::new();
        let mut check = |entry: &Entry| {
            if entry.text.windows(query.len()).any(|part| part == query) {
                found.push(entry.file);
                found.push(entry.line);
            }
        };
        if query.len() < 3 {
            for entry in &self.entries {
                check(entry);
            }
        } else {
            let mut smallest: Option<&Vec<usize>> = None;
            for gram in query.windows(3) {
                let Some(list) = self.grams.get(&[gram[0], gram[1], gram[2]]) else {
                    return found;
                };
                if smallest.is_none_or(|current| list.len() < current.len()) {
                    smallest = Some(list);
                }
            }
            if let Some(list) = smallest {
                for id in list {
                    check(&self.entries[*id]);
                }
            }
        }
        found
    }
}
thread_local! { static INDEX: std::cell::RefCell<Option<Index>> = const { std::cell::RefCell::new(None) }; }
/// Builds the persistent trigram index from WASM linear memory.
///
/// # Safety
/// `ptr` must be valid for `length` readable bytes within WASM memory.
#[no_mangle]
pub unsafe extern "C" fn build_index(ptr: *const u8, length: u32) -> u32 {
    if ptr.is_null() {
        return 0;
    }
    let index = Index::build(std::slice::from_raw_parts(ptr, length as usize));
    let success = index.is_some();
    INDEX.with(|slot| *slot.borrow_mut() = index);
    u32::from(success)
}
/// Searches the active trigram index for the UTF-8 query slice.
///
/// # Safety
/// `ptr` must be valid for `length` readable bytes within WASM memory.
#[no_mangle]
pub unsafe extern "C" fn search_index(ptr: *const u8, length: u32) -> *mut u8 {
    if ptr.is_null() {
        return std::ptr::null_mut();
    }
    let query = std::slice::from_raw_parts(ptr, length as usize);
    INDEX.with(|slot| {
        slot.borrow()
            .as_ref()
            .map_or(std::ptr::null_mut(), |index| {
                encode_results(index.find(query))
            })
    })
}
#[no_mangle]
pub extern "C" fn alloc(length: u32) -> *mut u8 {
    let mut bytes = vec![0u8; length as usize].into_boxed_slice();
    let ptr = bytes.as_mut_ptr();
    std::mem::forget(bytes);
    ptr
}
/// Frees a buffer previously returned or allocated in WASM memory.
///
/// # Safety
/// `ptr` and `length` must match an earlier `alloc` or result allocation.
#[no_mangle]
pub unsafe extern "C" fn free(ptr: *mut u8, length: u32) {
    if !ptr.is_null() {
        drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(
            ptr,
            length as usize,
        )));
    }
}

/// Performs an unindexed full scan over encoded project files.
///
/// # Safety
/// `ptr` must be valid for `length` readable bytes within WASM memory.
#[no_mangle]
pub unsafe extern "C" fn search_matches(ptr: *const u8, length: u32) -> *mut u8 {
    if ptr.is_null() {
        return std::ptr::null_mut();
    }
    let input = std::slice::from_raw_parts(ptr, length as usize);
    let matches = match search(input) {
        Some(value) => value,
        None => return std::ptr::null_mut(),
    };
    encode_results(matches)
}
fn encode_results(matches: Vec<u32>) -> *mut u8 {
    let byte_len = match matches
        .len()
        .checked_mul(4)
        .and_then(|n| n.checked_add(4))
        .and_then(|n| u32::try_from(n).ok())
    {
        Some(value) => value,
        None => return std::ptr::null_mut(),
    };
    let mut result = Vec::with_capacity(byte_len as usize);
    result.extend_from_slice(&byte_len.to_le_bytes());
    for value in matches {
        result.extend_from_slice(&value.to_le_bytes());
    }
    let mut result = result.into_boxed_slice();
    let output = result.as_mut_ptr();
    std::mem::forget(result);
    output
}

/// Scores a command candidate against a lowercase query string.
/// `hay_bytes` may contain `title\0aliases_and_category`. Returns `0` for no match.
pub fn score_command_bytes(query: &[u8], hay: &[u8]) -> u32 {
    if query.is_empty() {
        return 100;
    }
    let title = hay
        .iter()
        .position(|&b| b == 0)
        .map_or(hay, |idx| &hay[..idx]);

    if title == query {
        return 320;
    }
    if title.starts_with(query) {
        return 250;
    }
    if title.windows(query.len()).any(|w| w == query) {
        return 190;
    }
    if hay.windows(query.len()).any(|w| w == query) {
        return 140;
    }

    // Ordered fuzzy subsequence scoring with word-start and adjacency bonuses
    let mut qi = 0usize;
    let mut prev_match: Option<usize> = None;
    let mut bonus = 0u32;
    for (i, &b) in title.iter().enumerate() {
        if qi < query.len() && b == query[qi] {
            if i == 0 || title[i - 1] == b' ' || title[i - 1] == b'/' || title[i - 1] == b'-' {
                bonus += 12;
            }
            if prev_match.is_some_and(|p| p + 1 == i) {
                bonus += 8;
            }
            prev_match = Some(i);
            qi += 1;
        }
    }
    if qi == query.len() {
        (60 + bonus).min(135)
    } else {
        0
    }
}

/// Validates Lark's 2-key maximum shortcut policy for UTF-8 chord strings.
/// Returns `1` when valid (<= 2 simultaneous keys with 1 primary key), `0` otherwise.
pub fn validate_two_key_bytes(chord: &str) -> u32 {
    let trimmed = chord.trim();
    if trimmed.is_empty() {
        return 1;
    }
    // Reject multi-stage chords (space-separated strokes not adjacent to '+')
    let mut saw_plus_edge = false;
    let mut prev_ws = false;
    for ch in trimmed.chars() {
        if ch.is_whitespace() {
            prev_ws = true;
        } else {
            if prev_ws && ch != '+' && !saw_plus_edge {
                return 0;
            }
            prev_ws = false;
            saw_plus_edge = ch == '+';
        }
    }
    let parts: Vec<&str> = trimmed
        .split('+')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect();
    if parts.is_empty() || parts.len() > 2 {
        return 0;
    }
    let is_mod = |s: &str| {
        matches!(
            s.to_ascii_lowercase().as_str(),
            "ctrl" | "control" | "cmd" | "command" | "alt" | "option" | "shift" | "meta" | "super"
        )
    };
    let non_mods: Vec<&str> = parts.iter().copied().filter(|p| !is_mod(p)).collect();
    if non_mods.len() != 1 {
        return 0;
    }
    if parts.len() == 2
        && parts.iter().any(|p| p.eq_ignore_ascii_case("shift"))
        && non_mods[0].chars().count() == 1
    {
        return 0;
    }
    1
}

/// Scores a single command entry against a lowercase query slice.
///
/// # Safety
/// `q_ptr`/`q_len` and `hay_ptr`/`hay_len` must point to valid readable WASM memory slices.
#[no_mangle]
pub unsafe extern "C" fn score_command(
    q_ptr: *const u8,
    q_len: u32,
    hay_ptr: *const u8,
    hay_len: u32,
) -> u32 {
    if q_ptr.is_null() || hay_ptr.is_null() {
        return 0;
    }
    let q = std::slice::from_raw_parts(q_ptr, q_len as usize);
    let hay = std::slice::from_raw_parts(hay_ptr, hay_len as usize);
    score_command_bytes(q, hay)
}

/// Validates Lark's two-key shortcut rule on a UTF-8 chord buffer.
///
/// # Safety
/// `ptr` must be valid for `len` readable bytes within WASM memory.
#[no_mangle]
pub unsafe extern "C" fn validate_two_key_chord(ptr: *const u8, len: u32) -> u32 {
    if ptr.is_null() {
        return 0;
    }
    let bytes = std::slice::from_raw_parts(ptr, len as usize);
    match std::str::from_utf8(bytes) {
        Ok(s) => validate_two_key_bytes(s),
        Err(_) => 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn input(q: &str, files: &[&str]) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend_from_slice(&(q.len() as u32).to_le_bytes());
        out.extend_from_slice(q.as_bytes());
        out.extend_from_slice(&(files.len() as u32).to_le_bytes());
        for f in files {
            out.extend_from_slice(&(f.len() as u32).to_le_bytes());
            out.extend_from_slice(f.as_bytes());
        }
        out
    }
    #[test]
    fn finds_all_matching_lines() {
        assert_eq!(
            search(&input("é", &["é\nno\né", "xé"])),
            Some(vec![0, 0, 0, 2, 1, 0])
        );
    }
    #[test]
    fn malformed_input_is_rejected() {
        assert_eq!(search(&[255, 255, 255, 255]), None);
    }
    #[test]
    fn empty_query_has_no_results() {
        assert_eq!(search(&input("", &["a\nb"])), Some(vec![]));
    }
    #[test]
    fn command_scoring_ranks_exact_before_fuzzy_and_aliases() {
        let exact = score_command_bytes(b"quick fix", b"quick fix\0code intelligence repair");
        let prefix = score_command_bytes(b"quick", b"quick fix\0code intelligence repair");
        let alias = score_command_bytes(b"repair", b"quick fix\0code intelligence repair");
        let fuzzy = score_command_bytes(b"qf", b"quick fix\0code intelligence repair");
        assert!(exact > prefix);
        assert!(prefix > alias);
        assert!(alias > fuzzy);
        assert!(fuzzy > 0);
        assert_eq!(score_command_bytes(b"zzz", b"quick fix\0repair"), 0);
    }
    #[test]
    fn two_key_policy_matches_frontend_rules() {
        assert_eq!(validate_two_key_bytes("Ctrl+S"), 1);
        assert_eq!(validate_two_key_bytes("F12"), 1);
        assert_eq!(validate_two_key_bytes("Ctrl+Shift+P"), 0);
        assert_eq!(validate_two_key_bytes("Ctrl+K Ctrl+S"), 0);
        assert_eq!(validate_two_key_bytes("Shift+A"), 0);
    }
}
