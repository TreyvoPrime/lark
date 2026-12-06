# Lark 4.9.0 Release Notes

Lark **4.9.0** introduces optional cross-device **Lark Account & Sync**, **Lark Friends** inside Lark Share, a redesigned **Integrated Settings Workspace**, **Chromatic Studio** theming, **Quick Fix All**, and a major expansion of Lark's **Rust native subsystem**.

## Highlights

### 1. Lark Account & Lark Sync (Optional)
- **Local-First & Optional:** Every core IDE feature works offline without an account.
- **Rust-First Subsystem (`crates/account`):** Handles sync schema validation, deterministic 3-way merge, automatic local backups (`settings.backup.json`), offline queuing with exponential backoff, and OS-native credential storage (Windows Credential Manager, macOS Keychain, Linux Secret Service).
- **First-Time Sync Choice:** Signing in on a new computer with existing synced settings offers **Use synced settings**, **Keep local settings**, or **Merge settings** with recoverable conflict copies.
- **Privacy Allowlist:** Source code, project files, recent projects, GitHub tokens, terminal shells, and local machine paths are strictly excluded from sync.
- **Server-Side Backend (`server/lark-account-server`):** Production Rust + Axum + PostgreSQL API with Argon2id password hashing, SHA-256 session tokens, rate limiting, and full account/data deletion.

### 2. Lark Friends & Share Integration
- **Friends Tab in Lark Share:** Add friends by exact `@username`, manage incoming/outgoing requests, copy your `@username`, and remove/block/report accounts.
- **Direct Collaboration Invitations:** Invite accepted friends directly to a hosted Lark Share session without exchanging room codes, with explicit host approval and short-lived tokens.
- **Optional Presence:** Presence sharing (`Online`, `Away`, `Do Not Disturb`, `Invisible`, `Offline`) is disabled by default and never exposes open files, project names, or IP addresses.

### 3. Integrated Settings Workspace & Chromatic Studio
- Replaced the legacy floating Settings modal with a first-class **Settings** workspace tab (`Ctrl+,`).
- Added **Account & Sync** category alongside General, Appearance, Editor, Java, Code Intelligence, Keyboard Shortcuts, Terminal, Collaboration, Save & Updates, and Advanced.
- Unified **Chromatic Studio** with 8 curated themes, custom keyword colors, and live preview.

### 4. Quick Fix All, Network Hardening & GitHub OAuth
- Transactional **Quick Fix All** modal (`Select all`, `Safe only`, `Clear`) with rollback protection.
- Hardened `Server.java` thread pool & `LarkNet.fetch` automatic retries to eliminate transient `Failed to fetch` errors.
- Streamlined GitHub OAuth sign-in without manual personal access tokens.
- Cleaned up internal **Auto Build** and search exclusions (`.lark-smartbuild` hidden from Explorer and search).
