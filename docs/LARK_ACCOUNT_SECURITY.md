# Lark Account, Sync & Friends — Security & Privacy Architecture

## Authentication & Session Storage
- **Password Hashing:** Server-side Argon2id with per-account random salts (`argon2` crate).
- **Desktop Browser OAuth:** Uses RFC 7636 PKCE (`S256` code challenge via SHA-256) with a single-use loopback listener (`http://127.0.0.1:<ephemeral>/lark-oauth-callback`) and `state` CSRF verification.
- **OS-Native Credential Storage (`crates/account/src/credentials.rs`):**
  - Windows: Windows Credential Manager (`CredWriteW` / `CredReadW` / `CredDeleteW` via `advapi32.dll`).
  - macOS: macOS Keychain (`security` generic password).
  - Linux: Secret Service (`secret-tool`), with `0600` fallback if headless.
- **Never Stored in Plaintext / Sync:** Access tokens, refresh tokens, GitHub tokens, SSH keys, and environment variables are never written to `settings.json`, `account-state.json`, browser `localStorage`, or synchronized payloads.
- **Server-Side Token Storage:** Only SHA-256 hashes of bearer and refresh tokens are stored in `sessions`.

## Privacy & Data Minimization
- **Explicit Allowlist:** Only portable IDE preferences (`crates/account/src/sync_schema.rs`) can be synchronized. Source code, project files, recent project paths, terminal history, clipboard contents, and absolute file paths are blocked at both key-level and value-level sanitization.
- **Presence Sharing:** Disabled by default (`sharePresence: false`). Only accepted friends can view shared presence, and Lark never exposes currently opened files, project names, IP addresses, or location.
- **Account & Data Deletion:** `POST /v1/account/delete` requires exact username confirmation and cascades deletion across `accounts`, `sessions`, `devices`, `sync_configs`, `sync_revisions`, `friendships`, `friend_requests`, `blocked_accounts`, `presence`, and `collab_invitations`.

## Network & Abuse Protections
- HTTPS enforced for all non-localhost origins.
- Per-IP rate limiting (`RATE_LIMIT_PER_MIN`), 512 KiB sync payload cap, and strict account ownership checks on every authenticated route.
- Bearer tokens and secret prefixes are redacted from all client error messages (`http_client::redact_tokens`).
