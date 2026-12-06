# Lark Sync — Schema & Conflict Resolution

## Envelope Format (`schemaVersion: 1`)
```json
{
  "schemaVersion": 1,
  "settings": {
    "theme": "obsidian",
    "fontFamily": "jetbrains",
    "fontSize": 14
  }
}
```

## Synchronized Categories
- **Enabled by default:** `theme`, `customThemes`, `syntax`, `keywordColors`, `editorFont`, `shortcuts`, `editorBehavior`, `interface`, `toolbar`, `quickFix`, `smartBuild` (portable flags only), `birdCompanion`, `profileAvatar`.
- **Optional (disabled by default):** `extensions`, `bookmarks` (portable labels only, never absolute paths).
- **Never synchronized:** `recentProjects`, `lastProject`, `sourceCode`, `projectFiles`, `githubToken`, `githubRefreshToken`, `terminalShell`, `jdkPath`, `javaHome`, `windowBounds`, `scaleFiles`, `scaleOutline`, `scaleConsole`, `scaleAssist`, `zoom`, `updateFeed`.

## Conflict Resolution & Compatibility
- **Revision-Aware Concurrency:** Every `PUT /v1/sync` carries `baseRevision`. If the server has a newer revision (`409`), the client fetches remote settings and runs a deterministic 3-way field-level merge against `basePortable`.
- **Recoverable Conflict Copies:** Conflicting `customThemeJson` and `customKeybindings` preserve local customizations in `conflictCopies` (`customThemeJsonLocalBackup`, `customKeybindingsLocalBackup`).
- **Automatic Local Backup:** Before applying any remote configuration (`Use synced settings` or `Merge settings`), `~/.lark/settings.backup.json` is written atomically and can be restored from Settings → Account & Sync.
- **Forward Compatibility:** Unknown keys from newer Lark versions are preserved in `unknownRemoteFields` and re-emitted untouched without executing or applying them.
