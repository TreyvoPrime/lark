const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadClassTemplate(settings = {}) {
  const source = fs.readFileSync(path.join(__dirname, "..", "web", "js", "app.js"), "utf8");
  const start = source.indexOf("  function classTemplate(");
  const end = source.indexOf("  async function createClass(", start);
  assert.ok(start >= 0 && end > start, "Expected classTemplate definition in web/js/app.js");
  const context = { state: { settings } };
  vm.createContext(context);
  vm.runInContext(source.slice(start, end) + "\nthis.classTemplate = classTemplate;", context);
  return context.classTemplate;
}

test("classTemplate generates public static void main(String[] args) for Main classes", () => {
  const tmpl = loadClassTemplate({ indentSize: 4, indentWithTabs: false });

  assert.equal(
    tmpl("class", "Main", ""),
    "public class Main {\n    public static void main(String[] args) {\n        \n    }\n}\n"
  );

  assert.equal(
    tmpl("class", "Main", "app.demo"),
    "package app.demo;\n\npublic class Main {\n    public static void main(String[] args) {\n        \n    }\n}\n"
  );

  // Case-insensitive main filename
  assert.ok(tmpl("class", "main", "").includes("public static void main(String[] args) {"));

  // Honors tab and custom indent preferences
  const tabTmpl = loadClassTemplate({ indentSize: 2, indentWithTabs: true });
  assert.equal(
    tabTmpl("class", "Main", ""),
    "public class Main {\n\tpublic static void main(String[] args) {\n\t\t\n\t}\n}\n"
  );

  // Regular classes and non-class kinds stay concise without main
  assert.equal(tmpl("class", "Book", ""), "public class Book {\n}\n");
  assert.equal(tmpl("interface", "Main", ""), "public interface Main {\n}\n");
  assert.equal(tmpl("record", "Main", ""), "public record Main() {\n}\n");
  assert.equal(tmpl("enum", "Main", ""), "public enum Main {\n}\n");
});
