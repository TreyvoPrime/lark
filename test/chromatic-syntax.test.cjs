const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");

function findNativeBinary() {
  const candidates = [
    path.join(root, "native", "lark-native", "target", "release", "lark-native.exe"),
    path.join(root, "native", "lark-native", "target", "debug", "lark-native.exe"),
    path.join(root, "release", "lark-native.exe"),
    path.join(root, "native", "lark-native", "target", "release", "lark-native")
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function createRpcClient(bin) {
  const proc = spawn(bin, ["serve"], { stdio: ["pipe", "pipe", "pipe"] });
  let buf = "";
  let nextId = 1;
  const pending = new Map();

  proc.stdout.setEncoding("utf8");
  proc.stdout.on("data", (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      const obj = JSON.parse(line);
      const cb = pending.get(obj.id);
      if (cb) {
        pending.delete(obj.id);
        cb(obj);
      }
    }
  });

  function call(op, payload) {
    return new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`RPC timeout on ${op}`));
      }, 4000);
      pending.set(id, (resp) => {
        clearTimeout(timer);
        resolve(resp);
      });
      proc.stdin.write(JSON.stringify(Object.assign({ id, op }, payload || {})) + "\n");
    });
  }

  async function close() {
    try { await call("shutdown", {}); } catch (_) {}
    try { proc.kill(); } catch (_) {}
  }

  return { call, close };
}

test("Rust Chromatic CST parser distinguishes modern Java constructs, contextual keywords, UTF-16 Unicode offsets, CRLF/LF, and rainbow brackets", async () => {
  const bin = findNativeBinary();
  assert.ok(bin, "lark-native binary must be built for Chromatic RPC tests");
  const client = createRpcClient(bin);
  try {
    const sampleLF = [
      "/** Sample doc @param args CLI arguments */",
      "public sealed class Demo implements Runnable {",
      "    private static final int MAX_COUNT = 10;",
      "    public record Point(int x, int y) {}",
      "    public enum Mode { FAST, SAFE }",
      "    @Override",
      "    public void run() {",
      '        var label = "hi \\"😀\\"\\n";',
      "        int record = 5;",
      "        int var = 7;",
      "        String tb = \"\"\"",
      "            line { not a bracket }",
      "            \"\"\";",
      "    }",
      "}"
    ].join("\n");

    const resLF = await client.call("chromatic.syntaxUpdate", {
      docId: "Demo.java",
      version: 1,
      text: sampleLF
    });
    assert.equal(resLF.ok, true);
    const out = resLF.result;
    assert.equal(out.totalLines, 15);
    assert.ok(out.tokens.length > 30);

    const tokAt = (ln, chPrefix) =>
      out.tokens.find((t) => t[0] === ln && sampleLF.split("\n")[ln].slice(t[1], t[1] + t[2]) === chPrefix);

    assert.equal(tokAt(0, "@param")[3], "doc-tag");
    assert.equal(tokAt(1, "sealed")[3], "modifier");
    assert.equal(tokAt(1, "Demo")[3], "class-type");
    assert.equal(tokAt(2, "MAX_COUNT")[3], "constant");
    assert.equal(tokAt(3, "record")[3], "keyword");
    assert.equal(tokAt(3, "Point")[3], "record-type");
    assert.equal(tokAt(4, "Mode")[3], "enum-type");
    assert.equal(tokAt(5, "@Override")[3], "annotation");
    // Contextual keywords used as variable names MUST NOT highlight as keywords!
    assert.equal(tokAt(7, "var")[3], "keyword");
    assert.equal(tokAt(8, "record")[3], "variable");
    assert.equal(tokAt(9, "var")[3], "variable");
    // Brackets inside text blocks must be ignored by rainbow bracket matcher
    assert.ok(out.brackets.every((b) => b[0] !== 11), "Braces inside text block must be ignored");
    // Sticky headers captured cleanly
    assert.ok(out.stickyHeaders.some((h) => h.label.includes("class Demo") && h.endLine === 14));
    assert.ok(out.folds.length >= 2);

    // Verify CRLF gives identical line/column tokens & brackets as LF
    const sampleCRLF = sampleLF.replaceAll("\n", "\r\n");
    const resCRLF = await client.call("chromatic.syntaxUpdate", {
      docId: "DemoCRLF.java",
      version: 1,
      text: sampleCRLF
    });
    assert.deepEqual(resCRLF.result.tokens, out.tokens);
    assert.deepEqual(resCRLF.result.brackets, out.brackets);

    // Verify incremental edit only reparses changed tail
    const lines = sampleLF.split("\n");
    lines[9] = "        int var = 99;";
    const incRes = await client.call("chromatic.syntaxUpdate", {
      docId: "Demo.java",
      version: 2,
      text: lines.join("\n"),
      changedFromLine: 9
    });
    assert.equal(incRes.result.incrementalLinesReparsed, 1);
    assert.equal(incRes.result.version, 2);

    // Reset flag clears prior higher session versions (e.g. after browser reload)
    const reloadRes = await client.call("chromatic.syntaxUpdate", {
      docId: "Demo.java",
      version: 1,
      text: "public class Reloaded { void f() { int a = ((1)); } }",
      reset: true
    });
    assert.equal(reloadRes.result.version, 1);
    assert.ok(reloadRes.result.brackets.length >= 6);

    // Incomplete / broken code must not crash or hang
    const broken = 'public class Broken { void f( { String unclosed = "oops\n/** unterminated';
    const brokenRes = await client.call("chromatic.syntaxUpdate", {
      docId: "Broken.java",
      version: 1,
      text: broken
    });
    assert.equal(brokenRes.ok, true);
    assert.ok(brokenRes.result.brackets.some((b) => b[3] === true), "unmatched bracket flagged cleanly");
  } finally {
    await client.close();
  }
});

test("Rust Chromatic incremental latency benchmark on 2500-line Java file meets interactive target", async () => {
  const bin = findNativeBinary();
  assert.ok(bin);
  const client = createRpcClient(bin);
  try {
    const bigLines = ["public class BigBenchmark {"];
    for (let i = 0; i < 620; i++) {
      bigLines.push(`    public int compute${i}(int a, int b) {`);
      bigLines.push(`        int sum = a + b + ${i};`);
      bigLines.push(`        return sum * 2;`);
      bigLines.push(`    }`);
    }
    bigLines.push("}");
    const bigText = bigLines.join("\n"); // 2,482 lines

    const t0 = performance.now();
    const initial = await client.call("chromatic.syntaxUpdate", {
      docId: "Big.java",
      version: 1,
      text: bigText
    });
    const coldMs = performance.now() - t0;
    assert.equal(initial.result.degradedLargeFile, false);

    // Incremental single-line edit near bottom
    bigLines[2470] = "        int sum = a + b + 999;";
    const t1 = performance.now();
    const incr = await client.call("chromatic.syntaxUpdate", {
      docId: "Big.java",
      version: 2,
      text: bigLines.join("\n"),
      changedFromLine: 2470
    });
    const warmMs = performance.now() - t1;
    assert.ok(incr.result.incrementalLinesReparsed < 20);
    console.log(`[Benchmark] 2482-line Java file: coldRustIpcMs=${coldMs.toFixed(2)}ms, incrementalEditMs=${warmMs.toFixed(2)}ms (linesReparsed=${incr.result.incrementalLinesReparsed})`);
    assert.ok(warmMs < 350, `Incremental RPC edit took ${warmMs}ms`);
  } finally {
    await client.close();
  }
});
