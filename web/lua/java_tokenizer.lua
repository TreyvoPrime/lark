--[[
  Lark Chromatic Java syntax tokenizer (Lua Stage-1).

  Pure Lua 5.3/5.4 — zero JS deps. Drives instant keystroke-zero highlighting
  in CodeMirror while Rust Chromatic CST and javac semantic tokens layer smoothly on top.

  API:
    JavaTokenizer.start_state() -> state table
    JavaTokenizer.next_token(line, pos, state) -> style|nil, new_pos, state
    JavaTokenizer.tokenize_line(line, state) -> { {style, text}, ... }, state
]]

local JavaTokenizer = {}

local DECL_KEYWORDS = {
  class = true, interface = true, enum = true, record = true,
  extends = true, implements = true, package = true, import = true,
  new = true, this = true, super = true, instanceof = true,
  throws = true, module = true, open = true, opens = true,
  requires = true, exports = true, uses = true, provides = true,
  to = true, ["with"] = true, transitive = true, when = true,
  const = true, ["goto"] = true,
}

local CONTROL_KEYWORDS = {
  ["if"] = true, ["else"] = true, ["for"] = true, ["while"] = true,
  ["do"] = true, switch = true, case = true, ["default"] = true,
  ["break"] = true, continue = true, ["return"] = true, ["throw"] = true,
  try = true, catch = true, finally = true, assert = true,
}

local MODIFIER_KEYWORDS = {
  public = true, private = true, protected = true, static = true,
  final = true, abstract = true, synchronized = true, native = true,
  strictfp = true, transient = true, volatile = true, sealed = true,
  permits = true,
}

local PRIMITIVES = {
  boolean = true, byte = true, char = true, double = true,
  float = true, int = true, long = true, short = true, void = true,
}

local BOOLS = { ["true"] = true, ["false"] = true }

local function is_alpha_byte(b)
  return b and ((b >= 65 and b <= 90) or (b >= 97 and b <= 122) or b == 95 or b == 36)
end

local function is_digit_byte(b)
  return b and b >= 48 and b <= 57
end

local function is_alnum_byte(b)
  return is_alpha_byte(b) or is_digit_byte(b)
end

local function is_hex_byte(b)
  return is_digit_byte(b)
      or (b and b >= 97 and b <= 102)
      or (b and b >= 65 and b <= 70)
end

local function is_all_caps(word)
  local saw_alpha = false
  for i = 1, #word do
    local b = word:byte(i)
    if b >= 97 and b <= 122 then return false end
    if b >= 65 and b <= 90 then saw_alpha = true end
  end
  return saw_alpha and #word > 1
end

local function peek(line, i) return line:sub(i, i) end
local function peek_byte(line, i) return line:byte(i) end
local function starts_with(line, i, s) return line:sub(i, i + #s - 1) == s end

function JavaTokenizer.start_state()
  return {
    mode = "code", -- "code" | "block_comment" | "javadoc" | "string" | "char" | "text_block"
    quote = "",
    last_word = "",
    after_dot = false,
  }
end

local function copy_state(state)
  return {
    mode = state.mode or "code",
    quote = state.quote or "",
    last_word = state.last_word or "",
    after_dot = state.after_dot == true,
  }
end

local function skip_escape(line, i)
  local n = #line
  if i > n or peek(line, i) ~= "\\" then return i end
  i = i + 1
  if i > n then return i end
  local b = peek_byte(line, i)
  if b and b >= 48 and b <= 55 then
    i = i + 1
    for _ = 1, 2 do
      local d = peek_byte(line, i)
      if not (d and d >= 48 and d <= 55) then break end
      i = i + 1
    end
    return i
  end
  if peek(line, i) == "u" then
    i = i + 1
    while peek(line, i) == "u" do i = i + 1 end
    for _ = 1, 4 do
      if not is_hex_byte(peek_byte(line, i)) then break end
      i = i + 1
    end
    return i
  end
  return i + 1
end

local function finish_block_comment(line, pos, state)
  local n = #line
  local is_doc = (state.mode == "javadoc")
  local base_style = is_doc and "doc" or "comment"
  if is_doc and peek(line, pos) == "@" and is_alpha_byte(peek_byte(line, pos + 1)) then
    local j = pos + 1
    while j <= n and is_alnum_byte(peek_byte(line, j)) do j = j + 1 end
    return "doc-tag", j, state
  end
  local i = pos
  while i <= n do
    if starts_with(line, i, "*/") then
      state.mode = "code"
      return base_style, i + 2, state
    end
    if is_doc and peek(line, i) == "@" and is_alpha_byte(peek_byte(line, i + 1)) then
      if i > pos then return base_style, i, state end
    end
    i = i + 1
  end
  return base_style, n + 1, state
end

local function finish_string(line, pos, state)
  local n = #line
  local q = state.quote
  if pos <= n and peek(line, pos) == "\\" then
    local end_esc = skip_escape(line, pos)
    return "string-2", end_esc, state
  end
  local i = pos
  while i <= n do
    local c = peek(line, i)
    if c == "\\" then
      if i > pos then return "string", i, state end
      return "string-2", skip_escape(line, i), state
    elseif c == q then
      state.mode = "code"
      state.quote = ""
      return "string", i + 1, state
    end
    i = i + 1
  end
  state.mode = "code"
  state.quote = ""
  return "string", n + 1, state
end

local function finish_text_block(line, pos, state)
  local n = #line
  if pos <= n and peek(line, pos) == "\\" then
    return "string-2", skip_escape(line, pos), state
  end
  local i = pos
  while i <= n do
    if starts_with(line, i, '"""') then
      state.mode = "code"
      state.quote = ""
      return "string", i + 3, state
    end
    if peek(line, i) == "\\" then
      if i > pos then return "string", i, state end
      return "string-2", skip_escape(line, i), state
    end
    i = i + 1
  end
  return "string", n + 1, state
end

local function scan_number(line, pos)
  local n = #line
  local i = pos
  local c0 = peek(line, i)
  if c0 == "0" then
    local nx = peek(line, i + 1)
    if nx == "x" or nx == "X" then
      i = i + 2
      local saw = false
      while i <= n do
        local c = peek(line, i)
        if c == "_" then i = i + 1
        elseif is_hex_byte(peek_byte(line, i)) then saw = true; i = i + 1
        else break end
      end
      if not saw then return pos + 1 end
    elseif nx == "b" or nx == "B" then
      i = i + 2
      local saw = false
      while i <= n do
        local c = peek(line, i)
        if c == "_" then i = i + 1
        elseif c == "0" or c == "1" then saw = true; i = i + 1
        else break end
      end
      if not saw then return pos + 1 end
    else
      i = i + 1
      while i <= n do
        local c = peek(line, i)
        if c == "_" then i = i + 1
        elseif is_digit_byte(peek_byte(line, i)) then i = i + 1
        else break end
      end
    end
  else
    while i <= n do
      local c = peek(line, i)
      if c == "_" then i = i + 1
      elseif is_digit_byte(peek_byte(line, i)) then i = i + 1
      else break end
    end
  end

  if peek(line, i) == "." and is_digit_byte(peek_byte(line, i + 1)) then
    i = i + 1
    while i <= n do
      local c = peek(line, i)
      if c == "_" then i = i + 1
      elseif is_digit_byte(peek_byte(line, i)) then i = i + 1
      else break end
    end
  end

  local e = peek(line, i)
  if e == "e" or e == "E" or e == "p" or e == "P" then
    local j = i + 1
    local s = peek(line, j)
    if s == "+" or s == "-" then j = j + 1 end
    if is_digit_byte(peek_byte(line, j)) then
      i = j
      while i <= n do
        local c = peek(line, i)
        if c == "_" then i = i + 1
        elseif is_digit_byte(peek_byte(line, i)) then i = i + 1
        else break end
      end
    end
  end

  local suf = peek(line, i)
  if suf == "f" or suf == "F" or suf == "d" or suf == "D"
      or suf == "l" or suf == "L" then
    i = i + 1
  end
  return i
end

local function scan_operator(line, pos)
  local multi = {
    ">>>=", ">>=", "<<=", "...", "::", "->",
    "==", "!=", "<=", ">=", "&&", "||", "++", "--",
    "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=",
    "<<", ">>", ">>>",
  }
  for _, op in ipairs(multi) do
    if starts_with(line, pos, op) then return pos + #op end
  end
  local c = peek(line, pos)
  if c == "." then return pos + 1 end
  local singles = "+-*/%<>=!&|^~?:."
  if c ~= "" and singles:find(c, 1, true) then return pos + 1 end
  return pos
end

local function next_non_ws_char(line, idx)
  local n = #line
  local j = idx
  while j <= n do
    local c = peek(line, j)
    if c ~= " " and c ~= "\t" then return c end
    j = j + 1
  end
  return ""
end

local function style_for_word(word, line, end_pos, state)
  if CONTROL_KEYWORDS[word] then return "control" end
  if MODIFIER_KEYWORDS[word] then return "modifier" end
  if PRIMITIVES[word] then return "primitive" end
  if DECL_KEYWORDS[word] then return "keyword" end
  if BOOLS[word] then return "atom" end
  if word == "null" then return "null" end

  local nch = next_non_ws_char(line, end_pos)
  if word == "yield" then
    return (nch == "=" or state.after_dot) and "variable" or "control"
  end
  if word == "var" then
    return (is_alpha_byte(nch:byte(1)) and not state.after_dot) and "keyword" or "variable"
  end
  if word == "record" or word == "sealed" or word == "permits" then
    return (is_alpha_byte(nch:byte(1)) and not state.after_dot) and (word == "record" and "keyword" or "modifier") or "variable"
  end

  if state.last_word == "new" and is_alpha_byte(word:byte(1)) then
    local b0 = word:byte(1)
    if b0 and b0 >= 65 and b0 <= 90 then return "constructor" end
  end
  if is_all_caps(word) then return "constant" end
  if nch == "(" then return "def" end
  local first = word:byte(1)
  if first and first >= 65 and first <= 90 then return "variable-3" end
  if state.after_dot then return "property" end
  return "variable"
end

function JavaTokenizer.next_token(line, pos, state)
  state = copy_state(state or JavaTokenizer.start_state())
  if type(line) ~= "string" then line = tostring(line or "") end
  pos = math.floor(tonumber(pos) or 1)
  if pos < 1 then pos = 1 end
  local n = #line
  if pos > n then return nil, pos, state end

  if state.mode == "block_comment" or state.mode == "javadoc" then
    return finish_block_comment(line, pos, state)
  end
  if state.mode == "string" or state.mode == "char" then
    return finish_string(line, pos, state)
  end
  if state.mode == "text_block" then
    return finish_text_block(line, pos, state)
  end

  local c = peek(line, pos)
  local b = peek_byte(line, pos)

  if c == " " or c == "\t" or c == "\r" or c == "\f" then
    local i = pos + 1
    while i <= n do
      local w = peek(line, i)
      if w ~= " " and w ~= "\t" and w ~= "\r" and w ~= "\f" then break end
      i = i + 1
    end
    return nil, i, state
  end

  if starts_with(line, pos, "//") then
    state.last_word = ""
    state.after_dot = false
    return "comment", n + 1, state
  end

  if starts_with(line, pos, "/**") and not starts_with(line, pos, "/***") then
    state.mode = "javadoc"
    state.last_word = ""
    state.after_dot = false
    return "doc", pos + 3, state
  end

  if starts_with(line, pos, "/*") then
    state.mode = "block_comment"
    state.last_word = ""
    state.after_dot = false
    return finish_block_comment(line, pos + 2, state)
  end

  if starts_with(line, pos, '"""') then
    state.mode = "text_block"
    state.last_word = ""
    state.after_dot = false
    return finish_text_block(line, pos + 3, state)
  end

  if c == '"' or c == "'" then
    state.mode = (c == "'") and "char" or "string"
    state.quote = c
    state.last_word = ""
    state.after_dot = false
    return finish_string(line, pos + 1, state)
  end

  if c == "@" then
    state.last_word = ""
    state.after_dot = false
    local i = pos + 1
    if is_alpha_byte(peek_byte(line, i)) then
      i = i + 1
      while i <= n and is_alnum_byte(peek_byte(line, i)) do i = i + 1 end
      return "meta", i, state
    end
    return "meta", pos + 1, state
  end

  if starts_with(line, pos, "non-sealed") then
    local after_b = peek_byte(line, pos + #"non-sealed")
    if not after_b or not is_alnum_byte(after_b) then
      state.last_word = "non-sealed"
      state.after_dot = false
      return "modifier", pos + #"non-sealed", state
    end
  end

  if is_alpha_byte(b) then
    local i = pos + 1
    while i <= n and is_alnum_byte(peek_byte(line, i)) do i = i + 1 end
    local word = line:sub(pos, i - 1)
    local style = style_for_word(word, line, i, state)
    state.last_word = word
    state.after_dot = false
    return style, i, state
  end

  if is_digit_byte(b) or (c == "." and is_digit_byte(peek_byte(line, pos + 1))) then
    state.last_word = ""
    state.after_dot = false
    return "number", scan_number(line, pos), state
  end

  if c == "." then
    state.after_dot = true
    return "operator", pos + 1, state
  end

  local op_end = scan_operator(line, pos)
  if op_end > pos then
    state.last_word = ""
    state.after_dot = false
    return "operator", op_end, state
  end

  state.last_word = ""
  state.after_dot = false
  if c == "(" or c == ")" or c == "{" or c == "}" or c == "[" or c == "]" or c == ";" or c == "," then
    return "punctuation", pos + 1, state
  end
  return nil, pos + 1, state
end

function JavaTokenizer.tokenize_line(line, state)
  state = copy_state(state or JavaTokenizer.start_state())
  line = line or ""
  local tokens = {}
  local pos = 1
  local n = #line
  while pos <= n do
    local style, next_pos, new_state = JavaTokenizer.next_token(line, pos, state)
    if next_pos <= pos then next_pos = pos + 1 end
    tokens[#tokens + 1] = {
      style = style,
      text = line:sub(pos, next_pos - 1),
    }
    state = new_state
    pos = next_pos
  end
  return tokens, state
end

_G.JavaTokenizer = JavaTokenizer
return JavaTokenizer
