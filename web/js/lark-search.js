/* Rust/WebAssembly project-search engine. The editor owns the unsaved text. */
(function (root) {
  'use strict';
  function create(engine) {
    const encode = new TextEncoder();
    let cached = null;
    return function matches(files, query) {
      const q = encode.encode(query.toLowerCase());
      const original = files.map(file => file.content || '');
      const unchanged = cached && cached.length === original.length && cached.every((content, i) => content === original[i]);
      const contents = unchanged ? [] : original.map(content => encode.encode(content.toLowerCase()));
      const size = unchanged ? Math.max(q.length, 1) : 8 + q.length + contents.reduce((total, content) => total + 4 + content.length, 0);
      if (!Number.isSafeInteger(size) || size > 0xffffffff) return null;
      let input = 0, output = 0, outSize = 0;
      try {
        input = engine.alloc(size);
        if (!input) return null;
        let bytes = new Uint8Array(engine.memory.buffer, input, size);
        let view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        let offset = 0;
        function number(value) { view.setUint32(offset, value, true); offset += 4; }
        if (unchanged) {
          bytes.set(q);
          output = engine.search_index(input, q.length);
        } else {
          number(q.length); bytes.set(q, offset); offset += q.length;
          number(contents.length);
          for (const content of contents) { number(content.length); bytes.set(content, offset); offset += content.length; }
          if (size <= 5_000_000 && engine.build_index(input, size)) {
            cached = original;
            // Index construction can grow WebAssembly memory and detach the old view.
            bytes = new Uint8Array(engine.memory.buffer, input, size);
            output = engine.search_index(input + 4, q.length);
          } else {
            cached = null;
            output = engine.search_matches(input, size);
          }
        }
        if (!output) return null;
        view = new DataView(engine.memory.buffer);
        outSize = view.getUint32(output, true);
        if (outSize < 4 || (outSize - 4) % 8 || output + outSize > view.byteLength) return null;
        const hits = [];
        for (let pos = output + 4; pos < output + outSize; pos += 8) {
          const file = view.getUint32(pos, true), line = view.getUint32(pos + 4, true);
          if (file >= files.length) return null;
          hits.push([file, line]);
        }
        return hits;
      } catch (_) { cached = null; return null; }
      finally {
        if (input) engine.free(input, size);
        if (output && outSize) engine.free(output, outSize);
      }
    };
  }
  function createHelpers(engine) {
    const encode = new TextEncoder();
    function scoreCommand(query, haystack) {
      if (!engine || typeof engine.score_command !== 'function') return null;
      const q = encode.encode(String(query || '').toLowerCase());
      const hay = encode.encode(String(haystack || '').toLowerCase());
      const total = q.length + hay.length;
      if (!total) return 100;
      let ptr = 0;
      try {
        ptr = engine.alloc(total);
        if (!ptr) return null;
        const view = new Uint8Array(engine.memory.buffer, ptr, total);
        view.set(q, 0);
        view.set(hay, q.length);
        return engine.score_command(ptr, q.length, ptr + q.length, hay.length);
      } catch (_) {
        return null;
      } finally {
        if (ptr) engine.free(ptr, total);
      }
    }
    function validateShortcut(chord) {
      if (!engine || typeof engine.validate_two_key_chord !== 'function') return null;
      const bytes = encode.encode(String(chord || ''));
      if (!bytes.length) return true;
      let ptr = 0;
      try {
        ptr = engine.alloc(bytes.length);
        if (!ptr) return null;
        new Uint8Array(engine.memory.buffer, ptr, bytes.length).set(bytes);
        return engine.validate_two_key_chord(ptr, bytes.length) === 1;
      } catch (_) {
        return null;
      } finally {
        if (ptr) engine.free(ptr, bytes.length);
      }
    }
    return { scoreCommand, validateShortcut };
  }
  const api = {
    create,
    createHelpers,
    matches: () => null,
    scoreCommand: null,
    validateShortcut: null,
    wasmLoaded: false
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root && typeof root.fetch === 'function' && typeof WebAssembly === 'object') {
    root.fetch('js/lark-search.wasm').then(r => {
      if (!r.ok) throw new Error('Search engine unavailable');
      return r.arrayBuffer();
    }).then(bytes => WebAssembly.instantiate(bytes)).then(result => {
      const exports = result.instance.exports;
      api.matches = create(exports);
      const helpers = createHelpers(exports);
      api.scoreCommand = helpers.scoreCommand;
      api.validateShortcut = helpers.validateShortcut;
      api.wasmLoaded = true;
    }).catch(() => {});
  }
  if (root) root.LarkSearch = api;
})(typeof window !== 'undefined' ? window : null);
