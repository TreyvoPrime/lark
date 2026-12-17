# Official language extensions (initial implementation)

Open Extensions from the activity rail and enable a language. Open or create its source file. Run uses the active non-Java file; Java continues to use SmartBuild. Python, Node.js, Lua, Ruby and Go run using tools on PATH. C, C++ and Rust compile one source file into a temporary executable. HTML and CSS provide isolated static previews, without scripts or remote assets. TypeScript and SQL are editing-only. Language highlighting is basic.

Install enables a bundled declarative pack; it does not download runtimes or external plugins. Removing a pack does not delete files. This version uses the existing Java runner, not a new Rust engine. No LSP, DAP, Quick Fix, Smart Explain, marketplace, browser JavaScript, or multi-file native build integration yet.

Native execution is local-only, uses fixed executable names and project-contained source paths, and does not invoke a shell. Project code itself is not sandboxed; run only trusted code. Runtime and desktop smoke tests are required before shipping.
