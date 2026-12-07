//! Authoritative Lark settings registry, schema migration, validation, and atomic persistence.

use std::collections::BTreeMap;
use std::env;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use lark_chromatic::{migrate_theme_id, validate_custom_theme_json, CURATED_THEME_IDS};

use crate::json_lite::{self, obj, JsonValue};

pub const CURRENT_SETTINGS_SCHEMA_VERSION: i64 = 2;
pub const DEFAULT_SHARE_RELAY: &str = "https://larrk-relay.onrender.com";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ControlKind {
    Toggle,
    Select,
    Number,
    Slider,
    Text,
    Accent,
    Theme,
}

impl ControlKind {
    pub fn as_str(self) -> &'static str {
        match self {
            ControlKind::Toggle => "toggle",
            ControlKind::Select => "select",
            ControlKind::Number => "number",
            ControlKind::Slider => "slider",
            ControlKind::Text => "text",
            ControlKind::Accent => "accent",
            ControlKind::Theme => "theme",
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct OptionItem {
    pub value: &'static str,
    pub label: &'static str,
}

#[derive(Debug, Clone, Copy)]
pub struct SettingMeta {
    pub id: &'static str,
    pub key: &'static str,
    pub category: &'static str,
    pub section: &'static str,
    pub label: &'static str,
    pub description: &'static str,
    pub kind: ControlKind,
    pub aliases: &'static str,
    pub unit: &'static str,
    pub min: Option<i64>,
    pub max: Option<i64>,
    pub step: Option<i64>,
    pub options: &'static [OptionItem],
    pub requires_restart: bool,
    pub scope: &'static str,
}

#[derive(Debug, Clone, Copy)]
pub struct CategoryMeta {
    pub id: &'static str,
    pub label: &'static str,
    pub description: &'static str,
}

pub const CATEGORIES: &[CategoryMeta] = &[
    CategoryMeta {
        id: "general",
        label: "General",
        description: "Workspace behavior, startup preferences, and window layout.",
    },
    CategoryMeta {
        id: "appearance",
        label: "Appearance",
        description: "Color themes, accents, scaling, and interface density.",
    },
    CategoryMeta {
        id: "editor",
        label: "Editor",
        description: "Typography, indentation, navigation aids, and minimap.",
    },
    CategoryMeta {
        id: "java",
        label: "Java",
        description: "Build mode, compiler output, JDK status, and runtime arguments.",
    },
    CategoryMeta {
        id: "intel",
        label: "Code Intelligence",
        description: "Diagnostics, Quick Fix behavior, and Smart Explain.",
    },
    CategoryMeta {
        id: "shortcuts",
        label: "Keyboard Shortcuts",
        description: "Customize keybindings with two-key maximum enforcement.",
    },
    CategoryMeta {
        id: "terminal",
        label: "Terminal",
        description: "Shell selection, terminal typography, and scrollback history.",
    },
    CategoryMeta {
        id: "collab",
        label: "Collaboration",
        description: "GitHub session and Lark Share collaboration preferences.",
    },
    CategoryMeta {
        id: "save",
        label: "Save & Updates",
        description: "Autosave cadence, formatting on save, and application updates.",
    },
    CategoryMeta {
        id: "advanced",
        label: "Advanced",
        description: "Caches, diagnostics, and internal service status.",
    },
];

const WORKSPACE_MODES: &[OptionItem] = &[
    OptionItem {
        value: "essential",
        label: "Essential (clean starter)",
    },
    OptionItem {
        value: "developer",
        label: "Developer (standard IDE)",
    },
    OptionItem {
        value: "focus",
        label: "Focus (distraction-free)",
    },
];

const THEME_OPTIONS: &[OptionItem] = &[
    OptionItem {
        value: "lark-dark",
        label: "Lark Dark",
    },
    OptionItem {
        value: "lark-light",
        label: "Lark Light",
    },
    OptionItem {
        value: "midnight",
        label: "Midnight",
    },
    OptionItem {
        value: "obsidian",
        label: "Obsidian",
    },
    OptionItem {
        value: "arctic",
        label: "Arctic",
    },
    OptionItem {
        value: "ember",
        label: "Ember",
    },
    OptionItem {
        value: "aurora",
        label: "Aurora",
    },
    OptionItem {
        value: "graphite",
        label: "Graphite",
    },
    OptionItem {
        value: "flamingo",
        label: "Flamingo",
    },
    OptionItem {
        value: "kingfisher",
        label: "Kingfisher",
    },
    OptionItem {
        value: "toucan",
        label: "Toucan",
    },
    OptionItem {
        value: "peacock",
        label: "Peacock",
    },
    OptionItem {
        value: "cockatiel",
        label: "Cockatiel",
    },
    OptionItem {
        value: "custom",
        label: "Custom Theme",
    },
];

const SYNTAX_OPTIONS: &[OptionItem] = &[
    OptionItem {
        value: "match",
        label: "Match UI Theme",
    },
    OptionItem {
        value: "lark-dark",
        label: "Lark Dark Syntax",
    },
    OptionItem {
        value: "lark-light",
        label: "Lark Light Syntax",
    },
    OptionItem {
        value: "midnight",
        label: "Midnight Syntax",
    },
    OptionItem {
        value: "obsidian",
        label: "Obsidian Syntax",
    },
    OptionItem {
        value: "arctic",
        label: "Arctic Syntax",
    },
    OptionItem {
        value: "ember",
        label: "Ember Syntax",
    },
    OptionItem {
        value: "aurora",
        label: "Aurora Syntax",
    },
    OptionItem {
        value: "graphite",
        label: "Graphite Syntax",
    },
    OptionItem {
        value: "flamingo",
        label: "Flamingo Syntax",
    },
    OptionItem {
        value: "kingfisher",
        label: "Kingfisher Syntax",
    },
    OptionItem {
        value: "toucan",
        label: "Toucan Syntax",
    },
    OptionItem {
        value: "peacock",
        label: "Peacock Syntax",
    },
    OptionItem {
        value: "cockatiel",
        label: "Cockatiel Syntax",
    },
];

const SYNC_OPTIONS: &[OptionItem] = &[
    OptionItem {
        value: "manual",
        label: "Manual theme",
    },
    OptionItem {
        value: "system",
        label: "Follow system appearance",
    },
];

const CURATED_LIGHT_OPTIONS: &[OptionItem] = &[
    OptionItem {
        value: "lark-light",
        label: "Lark Light",
    },
    OptionItem {
        value: "arctic",
        label: "Arctic",
    },
    OptionItem {
        value: "cockatiel",
        label: "Cockatiel",
    },
];

const CURATED_DARK_OPTIONS: &[OptionItem] = &[
    OptionItem {
        value: "lark-dark",
        label: "Lark Dark",
    },
    OptionItem {
        value: "midnight",
        label: "Midnight",
    },
    OptionItem {
        value: "obsidian",
        label: "Obsidian",
    },
    OptionItem {
        value: "ember",
        label: "Ember",
    },
    OptionItem {
        value: "aurora",
        label: "Aurora",
    },
    OptionItem {
        value: "graphite",
        label: "Graphite",
    },
    OptionItem {
        value: "flamingo",
        label: "Flamingo",
    },
    OptionItem {
        value: "kingfisher",
        label: "Kingfisher",
    },
    OptionItem {
        value: "toucan",
        label: "Toucan",
    },
    OptionItem {
        value: "peacock",
        label: "Peacock",
    },
];

const DENSITY_OPTIONS: &[OptionItem] = &[
    OptionItem {
        value: "compact",
        label: "Compact",
    },
    OptionItem {
        value: "comfortable",
        label: "Comfortable",
    },
    OptionItem {
        value: "spacious",
        label: "Spacious",
    },
];

const FONT_FAMILY_OPTIONS: &[OptionItem] = &[
    OptionItem {
        value: "jetbrains",
        label: "JetBrains Mono",
    },
    OptionItem {
        value: "fira",
        label: "Fira Code",
    },
    OptionItem {
        value: "source",
        label: "Source Code Pro",
    },
    OptionItem {
        value: "plex",
        label: "IBM Plex Mono",
    },
    OptionItem {
        value: "roboto",
        label: "Roboto Mono",
    },
    OptionItem {
        value: "space",
        label: "Space Mono",
    },
    OptionItem {
        value: "inconsolata",
        label: "Inconsolata",
    },
    OptionItem {
        value: "ubuntu",
        label: "Ubuntu Mono",
    },
    OptionItem {
        value: "cousine",
        label: "Cousine",
    },
    OptionItem {
        value: "sharetech",
        label: "Share Tech Mono",
    },
    OptionItem {
        value: "vt323",
        label: "VT323 (Retro)",
    },
    OptionItem {
        value: "cascadia",
        label: "Cascadia Code",
    },
    OptionItem {
        value: "aptos",
        label: "Aptos Mono",
    },
    OptionItem {
        value: "lucida",
        label: "Lucida Console",
    },
    OptionItem {
        value: "consolas",
        label: "Consolas / Menlo",
    },
    OptionItem {
        value: "system",
        label: "System Monospace",
    },
];

const LINE_HEIGHT_OPTIONS: &[OptionItem] = &[
    OptionItem {
        value: "tight",
        label: "Tight (1.45)",
    },
    OptionItem {
        value: "balanced",
        label: "Balanced (1.60)",
    },
    OptionItem {
        value: "relaxed",
        label: "Relaxed (1.78)",
    },
];

const INDENT_SIZE_OPTIONS: &[OptionItem] = &[
    OptionItem {
        value: "2",
        label: "2 spaces",
    },
    OptionItem {
        value: "4",
        label: "4 spaces",
    },
    OptionItem {
        value: "8",
        label: "8 spaces",
    },
];

const WHITESPACE_OPTIONS: &[OptionItem] = &[
    OptionItem {
        value: "none",
        label: "Hidden",
    },
    OptionItem {
        value: "selection",
        label: "Selection only",
    },
    OptionItem {
        value: "all",
        label: "Show all",
    },
];

const MINIMAP_WIDTH_OPTIONS: &[OptionItem] = &[
    OptionItem {
        value: "64",
        label: "Compact (64 px)",
    },
    OptionItem {
        value: "96",
        label: "Normal (96 px)",
    },
    OptionItem {
        value: "128",
        label: "Wide (128 px)",
    },
];

const MINIMAP_SIDE_OPTIONS: &[OptionItem] = &[
    OptionItem {
        value: "right",
        label: "Right",
    },
    OptionItem {
        value: "left",
        label: "Left",
    },
];

const BUILD_MODE_OPTIONS: &[OptionItem] = &[
    OptionItem {
        value: "smartbuild",
        label: "Auto Build (Automatic setup)",
    },
    OptionItem {
        value: "standard",
        label: "Standard Java (Strict javac)",
    },
];

const QF_STRENGTH_OPTIONS: &[OptionItem] = &[
    OptionItem {
        value: "conservative",
        label: "Safe only (syntax & imports)",
    },
    OptionItem {
        value: "balanced",
        label: "Balanced (safe + reviewable)",
    },
    OptionItem {
        value: "aggressive",
        label: "Aggressive (all structural fixes)",
    },
];

const SHELL_OPTIONS: &[OptionItem] = &[
    OptionItem {
        value: "auto",
        label: "System default",
    },
    OptionItem {
        value: "powershell",
        label: "Windows PowerShell",
    },
    OptionItem {
        value: "pwsh",
        label: "PowerShell 7 (pwsh)",
    },
    OptionItem {
        value: "cmd",
        label: "Command Prompt (cmd.exe)",
    },
    OptionItem {
        value: "bash",
        label: "Bash",
    },
    OptionItem {
        value: "sh",
        label: "POSIX sh",
    },
];

const BIRD_OPTIONS: &[OptionItem] = &[
    OptionItem {
        value: "classic",
        label: "Classic Lark",
    },
    OptionItem {
        value: "blue-jay",
        label: "Blue Jay",
    },
    OptionItem {
        value: "cardinal",
        label: "Cardinal",
    },
    OptionItem {
        value: "goldfinch",
        label: "Goldfinch",
    },
    OptionItem {
        value: "robin",
        label: "Robin",
    },
    OptionItem {
        value: "snow-owl",
        label: "Snow Owl",
    },
    OptionItem {
        value: "hummingbird",
        label: "Hummingbird",
    },
    OptionItem {
        value: "raven",
        label: "Raven",
    },
    OptionItem {
        value: "eagle",
        label: "Eagle",
    },
    OptionItem {
        value: "falcon",
        label: "Falcon",
    },
    OptionItem {
        value: "parrot",
        label: "Parrot",
    },
    OptionItem {
        value: "puffin",
        label: "Puffin",
    },
    OptionItem {
        value: "kingfisher",
        label: "Kingfisher",
    },
    OptionItem {
        value: "flamingo",
        label: "Flamingo",
    },
    OptionItem {
        value: "woodpecker",
        label: "Woodpecker",
    },
    OptionItem {
        value: "toucan",
        label: "Toucan",
    },
    OptionItem {
        value: "penguin",
        label: "Penguin",
    },
    OptionItem {
        value: "peacock",
        label: "Peacock",
    },
    OptionItem {
        value: "cockatiel",
        label: "Cockatiel",
    },
    OptionItem {
        value: "bluebird",
        label: "Bluebird",
    },
];

const AUTOSAVE_DELAY_OPTIONS: &[OptionItem] = &[
    OptionItem {
        value: "300",
        label: "Fast (0.3s)",
    },
    OptionItem {
        value: "800",
        label: "Normal (0.8s)",
    },
    OptionItem {
        value: "1500",
        label: "Relaxed (1.5s)",
    },
];

pub const SETTINGS_REGISTRY: &[SettingMeta] = &[
    // General
    SettingMeta {
        id: "workspace.mode",
        key: "workspaceMode",
        category: "general",
        section: "Workspace",
        label: "Workspace mode",
        description: "Controls visible panels and chrome across Essential, Developer, and Focus layouts.",
        kind: ControlKind::Select,
        aliases: "mode essential developer focus layout beginner ui",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: WORKSPACE_MODES,
        requires_restart: false,
        scope: "workspace",
    },
    SettingMeta {
        id: "general.restoreLastSession",
        key: "restoreLastSession",
        category: "general",
        section: "Startup",
        label: "Reopen last project on launch",
        description: "Automatically opens your most recent project instead of showing the Welcome page.",
        kind: ControlKind::Toggle,
        aliases: "startup launch session reopen recent welcome home",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    // Appearance
    SettingMeta {
        id: "appearance.theme",
        key: "theme",
        category: "appearance",
        section: "Theme",
        label: "Color theme",
        description: "Overall interface surfaces, editor canvas, and contrast palette.",
        kind: ControlKind::Theme,
        aliases: "theme dark light color palette appearance obsidian arctic ember aurora pink flamingo kingfisher toucan peacock cockatiel colorful",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: THEME_OPTIONS,
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "appearance.syntaxTheme",
        key: "syntaxTheme",
        category: "appearance",
        section: "Theme",
        label: "Syntax palette",
        description: "Optional independent syntax highlighting palette decoupled from the chrome theme.",
        kind: ControlKind::Select,
        aliases: "syntax color highlight token palette independent",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: SYNTAX_OPTIONS,
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "appearance.accentColor",
        key: "accentColor",
        category: "appearance",
        section: "Theme",
        label: "Accent color",
        description: "Highlight color for active tabs, focus outlines, switches, and primary controls.",
        kind: ControlKind::Accent,
        aliases: "accent tint highlight primary blue teal violet emerald rose amber",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "appearance.themeSync",
        key: "themeSync",
        category: "appearance",
        section: "Theme",
        label: "System theme sync",
        description: "Switch automatically between preferred light and dark themes when OS appearance changes.",
        kind: ControlKind::Select,
        aliases: "system os appearance follow dark mode light mode sync",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: SYNC_OPTIONS,
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "appearance.lightThemePref",
        key: "lightThemePref",
        category: "appearance",
        section: "Theme",
        label: "Preferred light theme",
        description: "Used when System theme sync switches to light mode.",
        kind: ControlKind::Select,
        aliases: "light theme sync",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: CURATED_LIGHT_OPTIONS,
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "appearance.darkThemePref",
        key: "darkThemePref",
        category: "appearance",
        section: "Theme",
        label: "Preferred dark theme",
        description: "Used when System theme sync switches to dark mode.",
        kind: ControlKind::Select,
        aliases: "dark theme sync",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: CURATED_DARK_OPTIONS,
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "appearance.uiDensity",
        key: "uiDensity",
        category: "appearance",
        section: "Interface & Scaling",
        label: "Interface density",
        description: "Adjusts spacing in menus, toolbars, sidebars, and panels.",
        kind: ControlKind::Select,
        aliases: "density compact comfortable spacious padding spacing",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: DENSITY_OPTIONS,
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "appearance.uiFontSize",
        key: "uiFontSize",
        category: "appearance",
        section: "Interface & Scaling",
        label: "Interface font size",
        description: "Base typography size for tabs, panels, menus, and buttons.",
        kind: ControlKind::Number,
        aliases: "ui font text size base interface scale",
        unit: "px",
        min: Some(12),
        max: Some(20),
        step: Some(1),
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "appearance.zoom",
        key: "zoom",
        category: "appearance",
        section: "Interface & Scaling",
        label: "Editor zoom",
        description: "Proportional zoom factor applied inside code editors.",
        kind: ControlKind::Slider,
        aliases: "zoom magnification scale percent",
        unit: "%",
        min: Some(80),
        max: Some(160),
        step: Some(5),
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "appearance.scaleFiles",
        key: "scaleFiles",
        category: "appearance",
        section: "Panel Scaling",
        label: "Explorer panel scale",
        description: "Scales the project tree text and row spacing.",
        kind: ControlKind::Slider,
        aliases: "explorer sidebar tree scale size",
        unit: "%",
        min: Some(80),
        max: Some(140),
        step: Some(10),
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "appearance.scaleOutline",
        key: "scaleOutline",
        category: "appearance",
        section: "Panel Scaling",
        label: "Outline panel scale",
        description: "Scales the file structure and symbol outline view.",
        kind: ControlKind::Slider,
        aliases: "outline structure scale size",
        unit: "%",
        min: Some(80),
        max: Some(140),
        step: Some(10),
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "appearance.scaleConsole",
        key: "scaleConsole",
        category: "appearance",
        section: "Panel Scaling",
        label: "Bottom panel scale",
        description: "Scales Output, Problems, Debug, and Tests panels.",
        kind: ControlKind::Slider,
        aliases: "console output problems scale size",
        unit: "%",
        min: Some(80),
        max: Some(140),
        step: Some(10),
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "appearance.scaleAssist",
        key: "scaleAssist",
        category: "appearance",
        section: "Panel Scaling",
        label: "Code menu scale",
        description: "Scales the Code blocks and Java actions popover.",
        kind: ControlKind::Slider,
        aliases: "assist code blocks scale size",
        unit: "%",
        min: Some(80),
        max: Some(140),
        step: Some(10),
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "appearance.trayOutlines",
        key: "trayOutlines",
        category: "appearance",
        section: "Panel Styling",
        label: "Outlined file tiles",
        description: "Shows subtle borders around individual file entries in the Explorer.",
        kind: ControlKind::Toggle,
        aliases: "explorer tile borders outlines tree",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    // Editor
    SettingMeta {
        id: "editor.fontFamily",
        key: "fontFamily",
        category: "editor",
        section: "Typography",
        label: "Editor font family",
        description: "Monospace typeface used in source editors and code previews.",
        kind: ControlKind::Select,
        aliases: "font family jetbrains fira cascadia consolas monospace typography",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: FONT_FAMILY_OPTIONS,
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "editor.fontSize",
        key: "fontSize",
        category: "editor",
        section: "Typography",
        label: "Editor font size",
        description: "Controls the size of source code text in pixels.",
        kind: ControlKind::Number,
        aliases: "font size text size code size px",
        unit: "px",
        min: Some(10),
        max: Some(40),
        step: Some(1),
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "editor.lineHeight",
        key: "editorLineHeight",
        category: "editor",
        section: "Typography",
        label: "Line spacing",
        description: "Vertical breathing room between consecutive code lines.",
        kind: ControlKind::Select,
        aliases: "line height spacing leading editor",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: LINE_HEIGHT_OPTIONS,
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "editor.ligatures",
        key: "ligatures",
        category: "editor",
        section: "Typography",
        label: "Font ligatures",
        description: "Renders programming glyphs such as ->, >=, and != using font ligatures.",
        kind: ControlKind::Toggle,
        aliases: "ligatures arrows operators font",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "editor.indentSize",
        key: "indentSize",
        category: "editor",
        section: "Indentation & Wrapping",
        label: "Tab size",
        description: "Number of columns per indentation level.",
        kind: ControlKind::Select,
        aliases: "indent tab size spaces 2 4 8",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: INDENT_SIZE_OPTIONS,
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "editor.indentWithTabs",
        key: "indentWithTabs",
        category: "editor",
        section: "Indentation & Wrapping",
        label: "Indent using tabs",
        description: "Inserts hard tab characters instead of spaces when indenting.",
        kind: ControlKind::Toggle,
        aliases: "tabs spaces indentation",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "editor.lineWrapping",
        key: "lineWrapping",
        category: "editor",
        section: "Indentation & Wrapping",
        label: "Word wrap",
        description: "Wraps long lines within the editor viewport instead of scrolling horizontally.",
        kind: ControlKind::Toggle,
        aliases: "wrap word line wrapping",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "editor.lineNumbers",
        key: "lineNumbers",
        category: "editor",
        section: "Guides & Annotations",
        label: "Show line numbers",
        description: "Displays line numbers in the editor gutter.",
        kind: ControlKind::Toggle,
        aliases: "gutter line numbers",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "editor.relativeLineNumbers",
        key: "relativeLineNumbers",
        category: "editor",
        section: "Guides & Annotations",
        label: "Relative line numbers",
        description: "Displays distance from the cursor line for quick line navigation.",
        kind: ControlKind::Toggle,
        aliases: "relative lines distance vim",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "editor.breadcrumbs",
        key: "breadcrumbs",
        category: "editor",
        section: "Guides & Annotations",
        label: "Editor breadcrumbs",
        description: "Displays the active file path and enclosing class or method above the editor.",
        kind: ControlKind::Toggle,
        aliases: "breadcrumbs path bar symbol header",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "editor.rainbowBrackets",
        key: "rainbowBrackets",
        category: "editor",
        section: "Guides & Annotations",
        label: "Rainbow brackets",
        description: "Colors matching parentheses, braces, and brackets by nesting depth.",
        kind: ControlKind::Toggle,
        aliases: "brackets braces parens rainbow color",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "editor.indentGuides",
        key: "indentGuides",
        category: "editor",
        section: "Guides & Annotations",
        label: "Indentation guides",
        description: "Shows subtle vertical alignment lines across nested blocks.",
        kind: ControlKind::Toggle,
        aliases: "guides indent rules",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "editor.stickyScroll",
        key: "stickyScroll",
        category: "editor",
        section: "Guides & Annotations",
        label: "Sticky scroll headers",
        description: "Pins enclosing class or method headers at the top while scrolling.",
        kind: ControlKind::Toggle,
        aliases: "sticky scroll header pin",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "editor.whitespaceMode",
        key: "whitespaceMode",
        category: "editor",
        section: "Guides & Annotations",
        label: "Whitespace markers",
        description: "Controls when space and tab glyphs are drawn.",
        kind: ControlKind::Select,
        aliases: "whitespace spaces tabs dots invisibles",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: WHITESPACE_OPTIONS,
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "editor.commentItalics",
        key: "commentItalics",
        category: "editor",
        section: "Syntax Style",
        label: "Italic comments & Javadoc",
        description: "Renders comments and doc blocks in italic style.",
        kind: ControlKind::Toggle,
        aliases: "italic comments javadoc",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "editor.paramItalics",
        key: "paramItalics",
        category: "editor",
        section: "Syntax Style",
        label: "Italic parameters",
        description: "Distinguishes method and lambda parameters with italics.",
        kind: ControlKind::Toggle,
        aliases: "italic parameters",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "editor.minimapEnabled",
        key: "minimapEnabled",
        category: "editor",
        section: "Minimap",
        label: "Show minimap",
        description: "Displays a high-level overview strip next to the editor scrollbar.",
        kind: ControlKind::Toggle,
        aliases: "minimap overview scrollbar map",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "editor.minimapWidth",
        key: "minimapWidth",
        category: "editor",
        section: "Minimap",
        label: "Minimap width",
        description: "Width of the code overview strip.",
        kind: ControlKind::Select,
        aliases: "minimap width size",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: MINIMAP_WIDTH_OPTIONS,
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "editor.minimapSide",
        key: "minimapSide",
        category: "editor",
        section: "Minimap",
        label: "Minimap position",
        description: "Which side of the editor displays the minimap.",
        kind: ControlKind::Select,
        aliases: "minimap position left right",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: MINIMAP_SIDE_OPTIONS,
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "editor.minimapSyntax",
        key: "minimapSyntax",
        category: "editor",
        section: "Minimap",
        label: "Minimap syntax colors",
        description: "Draws theme syntax colors inside the minimap.",
        kind: ControlKind::Toggle,
        aliases: "minimap syntax colors",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "editor.minimapMarkers",
        key: "minimapMarkers",
        category: "editor",
        section: "Minimap",
        label: "Minimap problem markers",
        description: "Highlights error and warning locations on the minimap strip.",
        kind: ControlKind::Toggle,
        aliases: "minimap errors warnings markers",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    // Java
    SettingMeta {
        id: "java.defaultBuildMode",
        key: "defaultBuildMode",
        category: "java",
        section: "Build & Compilation",
        label: "Default project build mode",
        description: "Used for new projects. Auto Build resolves mismatched filenames and packages safely.",
        kind: ControlKind::Select,
        aliases: "java auto build standard compiler build mode",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: BUILD_MODE_OPTIONS,
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "java.simplifyCompilerOutput",
        key: "simplifyCompilerOutput",
        category: "java",
        section: "Compiler Output",
        label: "Simplified compiler output by default",
        description: "Defaults the Output pane to beginner-friendly compiler summaries instead of raw javac output.",
        kind: ControlKind::Toggle,
        aliases: "java compiler simple raw output errors",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "java.defaultJvmArgs",
        key: "defaultJvmArgs",
        category: "java",
        section: "Execution",
        label: "Default program arguments",
        description: "Prefills the Arguments bar when opening a project whose Arguments box is empty.",
        kind: ControlKind::Text,
        aliases: "java args arguments runtime command line",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    // Code Intelligence
    SettingMeta {
        id: "intel.enabled",
        key: "intelEnabled",
        category: "intel",
        section: "Live Analysis",
        label: "Enable live Java intelligence",
        description: "Runs background javac diagnostics, symbol tracking, and semantic highlighting while editing.",
        kind: ControlKind::Toggle,
        aliases: "java intelligence analysis diagnostics semantic",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "intel.delayMs",
        key: "intelDelayMs",
        category: "intel",
        section: "Live Analysis",
        label: "Analysis delay",
        description: "Quiet pause after typing before re-running live Java analysis.",
        kind: ControlKind::Number,
        aliases: "intel delay debounce latency ms",
        unit: "ms",
        min: Some(150),
        max: Some(2000),
        step: Some(50),
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "intel.qualitySuggestions",
        key: "intelQualitySuggestions",
        category: "intel",
        section: "Diagnostics",
        label: "Code quality warnings",
        description: "Reports common pitfalls such as comparing Strings with ==.",
        kind: ControlKind::Toggle,
        aliases: "quality warnings string equals lint",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "intel.unusedImports",
        key: "intelUnusedImports",
        category: "intel",
        section: "Diagnostics",
        label: "Unused & duplicate imports",
        description: "Flags unused or redundant import statements with automatic removal fixes.",
        kind: ControlKind::Toggle,
        aliases: "unused duplicate imports lint cleanup",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "intel.quickFixEnabled",
        key: "quickFixEnabled",
        category: "intel",
        section: "Quick Fix & Explain",
        label: "Enable Quick Fix suggestions",
        description: "Generates verified code actions and imports for compiler diagnostics.",
        kind: ControlKind::Toggle,
        aliases: "quick fix actions repairs imports",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "intel.quickFixStrength",
        key: "quickFixStrength",
        category: "intel",
        section: "Quick Fix & Explain",
        label: "Quick Fix safety level",
        description: "Safe only limits fixes to syntax and imports; Aggressive unlocks signature changes.",
        kind: ControlKind::Select,
        aliases: "quick fix strength conservative balanced aggressive safety",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: QF_STRENGTH_OPTIONS,
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "intel.explainEnabled",
        key: "intelExplainEnabled",
        category: "intel",
        section: "Quick Fix & Explain",
        label: "Smart Explain guidance",
        description: "Shows beginner-friendly explanations of Java compiler rules alongside diagnostics.",
        kind: ControlKind::Toggle,
        aliases: "smart explain help diagnostics guide",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "intel.lightbulbs",
        key: "intelLightbulbs",
        category: "intel",
        section: "Quick Fix & Explain",
        label: "Editor lightbulbs",
        description: "Displays the Quick Fix lightbulb indicator next to lines with automatic fixes.",
        kind: ControlKind::Toggle,
        aliases: "lightbulb gutter indicator quick fix",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "intel.inlineDiagnostics",
        key: "intelInlineDiagnostics",
        category: "intel",
        section: "Quick Fix & Explain",
        label: "Inline diagnostic hovers",
        description: "Shows error details and Quick Fix triggers when hovering underlined code.",
        kind: ControlKind::Toggle,
        aliases: "hover tooltip diagnostics underline",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "intel.previews",
        key: "intelPreviews",
        category: "intel",
        section: "Quick Fix & Explain",
        label: "Diff previews before applying",
        description: "Shows exact before-and-after code changes inside the Quick Fix picker.",
        kind: ControlKind::Toggle,
        aliases: "diff preview quick fix changes",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "intel.backgroundValidation",
        key: "intelBackgroundValidation",
        category: "intel",
        section: "Quick Fix & Explain",
        label: "Validate fixes in memory",
        description: "Re-compiles candidate edits in memory to filter out fixes that introduce errors.",
        kind: ControlKind::Toggle,
        aliases: "validate verify candidate safety quick fix",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    // Terminal
    SettingMeta {
        id: "terminal.shell",
        key: "terminalShell",
        category: "terminal",
        section: "Shell & Session",
        label: "Default shell",
        description: "Shell launched when starting a new integrated Terminal session.",
        kind: ControlKind::Select,
        aliases: "terminal shell powershell cmd pwsh bash sh console",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: SHELL_OPTIONS,
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "terminal.fontSize",
        key: "terminalFontSize",
        category: "terminal",
        section: "Appearance",
        label: "Terminal font size",
        description: "Text size inside the integrated Terminal output area.",
        kind: ControlKind::Number,
        aliases: "terminal font size text",
        unit: "px",
        min: Some(10),
        max: Some(26),
        step: Some(1),
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "terminal.scrollback",
        key: "terminalScrollback",
        category: "terminal",
        section: "Buffer",
        label: "Scrollback line limit",
        description: "Maximum lines retained in the integrated terminal output view.",
        kind: ControlKind::Number,
        aliases: "terminal scrollback buffer history lines",
        unit: "lines",
        min: Some(500),
        max: Some(20000),
        step: Some(500),
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "terminal.privateDefault",
        key: "terminalPrivateDefault",
        category: "terminal",
        section: "Shell & Session",
        label: "Private input by default",
        description: "Pre-enables masked Private input when opening new terminal tabs.",
        kind: ControlKind::Toggle,
        aliases: "terminal private mask password history",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    // Collaboration
    SettingMeta {
        id: "collab.shareDisplayName",
        key: "shareDisplayName",
        category: "collab",
        section: "Lark Share",
        label: "Default Share display name",
        description: "Name shown to team members when hosting or joining a Share session.",
        kind: ControlKind::Text,
        aliases: "share name display author profile",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "collab.shareBird",
        key: "shareBird",
        category: "collab",
        section: "Lark Share",
        label: "Share bird avatar",
        description: "Portrait badge shown alongside your presence cursor in Lark Share.",
        kind: ControlKind::Select,
        aliases: "share bird avatar icon badge",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: BIRD_OPTIONS,
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "collab.shareShowPositions",
        key: "shareShowPositions",
        category: "collab",
        section: "Lark Share",
        label: "Show team member positions",
        description: "Displays live cursors and follow indicators for collaborators in Lark Share.",
        kind: ControlKind::Toggle,
        aliases: "share cursors positions presence",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "collab.shareRelayUrl",
        key: "shareRelayUrl",
        category: "collab",
        section: "Lark Share",
        label: "Share relay URL",
        description: "HTTPS relay service address used for remote internet Share sessions.",
        kind: ControlKind::Text,
        aliases: "share relay server https url network",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    // Save & Updates
    SettingMeta {
        id: "save.autoSave",
        key: "autoSave",
        category: "save",
        section: "Saving",
        label: "Autosave as you type",
        description: "Writes editor changes automatically after a short pause.",
        kind: ControlKind::Toggle,
        aliases: "autosave save file disk automatic",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "save.autoSaveDelayMs",
        key: "autoSaveDelayMs",
        category: "save",
        section: "Saving",
        label: "Autosave delay",
        description: "How long to wait after your last edit before autosaving.",
        kind: ControlKind::Select,
        aliases: "autosave delay interval timing",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: AUTOSAVE_DELAY_OPTIONS,
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "save.formatOnSave",
        key: "formatOnSave",
        category: "save",
        section: "Saving",
        label: "Format on save (Beautify)",
        description: "Formats Java indentation automatically whenever you save manually.",
        kind: ControlKind::Toggle,
        aliases: "format save beautify indent",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
    SettingMeta {
        id: "save.updateFeed",
        key: "updateFeed",
        category: "save",
        section: "Updates",
        label: "Custom update feed URL",
        description: "Optional GitHub release JSON feed URL (leave blank for official Lark releases).",
        kind: ControlKind::Text,
        aliases: "update feed release channel github url",
        unit: "",
        min: None,
        max: None,
        step: None,
        options: &[],
        requires_restart: false,
        scope: "global",
    },
];

pub fn default_settings_path() -> PathBuf {
    if let Some(dir) = env::var_os("LARK_HOME").filter(|v| !v.is_empty()) {
        return PathBuf::from(dir).join("settings.json");
    }
    let home = env::var_os("USERPROFILE")
        .or_else(|| env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    home.join(".lark").join("settings.json")
}

#[derive(Debug, Clone)]
pub struct RecoveryWarning {
    pub key: String,
    pub reason: String,
}

#[derive(Debug, Clone)]
pub struct SettingsState {
    pub schema_version: i64,
    pub restore_last_session: bool,
    pub theme: String,
    pub syntax_theme: String,
    pub accent_color: String,
    pub theme_sync: String,
    pub light_theme_pref: String,
    pub dark_theme_pref: String,
    pub custom_theme_json: String,
    pub ui_density: String,
    pub ui_font_size: i64,
    pub zoom: i64,
    pub scale_files: i64,
    pub scale_outline: i64,
    pub scale_console: i64,
    pub scale_assist: i64,
    pub tray_outlines: bool,
    pub font_family: String,
    pub font_size: i64,
    pub editor_line_height: String,
    pub ligatures: bool,
    pub indent_size: i64,
    pub indent_with_tabs: bool,
    pub line_wrapping: bool,
    pub line_numbers: bool,
    pub relative_line_numbers: bool,
    pub breadcrumbs: bool,
    pub rainbow_brackets: bool,
    pub indent_guides: bool,
    pub sticky_scroll: bool,
    pub whitespace_mode: String,
    pub comment_italics: bool,
    pub param_italics: bool,
    pub minimap_enabled: bool,
    pub minimap_width: i64,
    pub minimap_side: String,
    pub minimap_syntax: bool,
    pub minimap_markers: bool,
    pub default_build_mode: String,
    pub simplify_compiler_output: bool,
    pub default_jvm_args: String,
    pub intel_enabled: bool,
    pub quick_fix_enabled: bool,
    pub quick_fix_strength: String,
    pub intel_explain_enabled: bool,
    pub intel_lightbulbs: bool,
    pub intel_inline_diagnostics: bool,
    pub intel_previews: bool,
    pub intel_background_validation: bool,
    pub intel_quality_suggestions: bool,
    pub intel_unused_imports: bool,
    pub intel_delay_ms: i64,
    pub terminal_shell: String,
    pub terminal_font_size: i64,
    pub terminal_scrollback: i64,
    pub terminal_private_default: bool,
    pub share_display_name: String,
    pub share_bird: String,
    pub share_show_positions: bool,
    pub share_relay_url: String,
    pub share_relay_configured: bool,
    pub auto_save: bool,
    pub auto_save_delay_ms: i64,
    pub format_on_save: bool,
    pub update_feed: String,
    // Non-preference session/credentials preserved verbatim across resets and migrations
    pub github_token: String,
    pub github_refresh_token: String,
    pub github_token_expires_at: i64,
    pub github_login: String,
    pub github_client_id: String,
    pub github_client_secret: String,
    pub github_app_slug: String,
    pub github_app_origin: String,
    pub github_sync_gist_id: String,
    pub github_sync_at: i64,
    pub github_friends: String,
    pub last_project: String,
    pub skipped_update: String,
    pub last_update_check: i64,
    pub initialized: bool,
}

impl Default for SettingsState {
    fn default() -> Self {
        Self {
            schema_version: CURRENT_SETTINGS_SCHEMA_VERSION,
            restore_last_session: true,
            theme: "lark-dark".to_owned(),
            syntax_theme: "match".to_owned(),
            accent_color: "match".to_owned(),
            theme_sync: "manual".to_owned(),
            light_theme_pref: "lark-light".to_owned(),
            dark_theme_pref: "lark-dark".to_owned(),
            custom_theme_json: String::new(),
            ui_density: "comfortable".to_owned(),
            ui_font_size: 16,
            zoom: 100,
            scale_files: 100,
            scale_outline: 100,
            scale_console: 100,
            scale_assist: 100,
            tray_outlines: true,
            font_family: "jetbrains".to_owned(),
            font_size: 14,
            editor_line_height: "balanced".to_owned(),
            ligatures: true,
            indent_size: 4,
            indent_with_tabs: false,
            line_wrapping: false,
            line_numbers: true,
            relative_line_numbers: false,
            breadcrumbs: true,
            rainbow_brackets: true,
            indent_guides: true,
            sticky_scroll: false,
            whitespace_mode: "selection".to_owned(),
            comment_italics: true,
            param_italics: false,
            minimap_enabled: true,
            minimap_width: 96,
            minimap_side: "right".to_owned(),
            minimap_syntax: true,
            minimap_markers: true,
            default_build_mode: "smartbuild".to_owned(),
            simplify_compiler_output: false,
            default_jvm_args: String::new(),
            intel_enabled: true,
            quick_fix_enabled: true,
            quick_fix_strength: "balanced".to_owned(),
            intel_explain_enabled: true,
            intel_lightbulbs: true,
            intel_inline_diagnostics: true,
            intel_previews: true,
            intel_background_validation: true,
            intel_quality_suggestions: true,
            intel_unused_imports: true,
            intel_delay_ms: 450,
            terminal_shell: "auto".to_owned(),
            terminal_font_size: 13,
            terminal_scrollback: 5000,
            terminal_private_default: false,
            share_display_name: String::new(),
            share_bird: "classic".to_owned(),
            share_show_positions: true,
            share_relay_url: DEFAULT_SHARE_RELAY.to_owned(),
            share_relay_configured: false,
            auto_save: true,
            auto_save_delay_ms: 800,
            format_on_save: false,
            update_feed: String::new(),
            github_token: String::new(),
            github_refresh_token: String::new(),
            github_token_expires_at: 0,
            github_login: String::new(),
            github_client_id: String::new(),
            github_client_secret: String::new(),
            github_app_slug: String::new(),
            github_app_origin: String::new(),
            github_sync_gist_id: String::new(),
            github_sync_at: 0,
            github_friends: String::new(),
            last_project: String::new(),
            skipped_update: String::new(),
            last_update_check: 0,
            initialized: false,
        }
    }
}

pub fn normalize_accent(raw: &str) -> Option<String> {
    let clean = raw.trim();
    if clean.is_empty() {
        return Some("match".to_owned());
    }
    let low = clean.to_ascii_lowercase();
    if matches!(
        low.as_str(),
        "match" | "teal" | "blue" | "violet" | "emerald" | "rose" | "amber" | "neutral"
    ) {
        return Some(low);
    }
    if clean.len() == 7
        && clean.starts_with('#')
        && clean[1..].bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Some(clean.to_ascii_uppercase());
    }
    None
}

fn is_valid_option(options: &[OptionItem], val: &str) -> bool {
    options.iter().any(|o| o.value == val)
}

fn is_safe_share_relay(url: &str) -> bool {
    let t = url.trim();
    if t.is_empty() {
        return true;
    }
    let Some(rest) = t.strip_prefix("https://") else {
        return false;
    };
    !rest.is_empty()
        && !rest.contains('@')
        && !rest.contains('?')
        && !rest.contains('#')
        && !rest.contains(char::is_whitespace)
}

fn read_bool_recover(
    obj: &BTreeMap<String, JsonValue>,
    key: &str,
    default: bool,
    warnings: &mut Vec<RecoveryWarning>,
) -> bool {
    match obj.get(key) {
        None | Some(JsonValue::Null) => default,
        Some(JsonValue::Bool(b)) => *b,
        Some(_) => {
            warnings.push(RecoveryWarning {
                key: key.to_owned(),
                reason: format!("Expected boolean for '{key}', recovered default {default}"),
            });
            default
        }
    }
}

fn read_int_clamped(
    obj: &BTreeMap<String, JsonValue>,
    key: &str,
    default: i64,
    min: i64,
    max: i64,
    warnings: &mut Vec<RecoveryWarning>,
) -> i64 {
    let Some(val) = obj.get(key) else {
        return default;
    };
    let parsed = match val {
        JsonValue::Num(n) if n.is_finite() => Some(n.round() as i64),
        JsonValue::Str(s) => s.trim().parse::<i64>().ok(),
        JsonValue::Null => return default,
        _ => None,
    };
    match parsed {
        Some(n) if (min..=max).contains(&n) => n,
        Some(n) => {
            let clamped = n.clamp(min, max);
            warnings.push(RecoveryWarning {
                key: key.to_owned(),
                reason: format!("Out-of-range '{key}' ({n}), clamped to {clamped}"),
            });
            clamped
        }
        None => {
            warnings.push(RecoveryWarning {
                key: key.to_owned(),
                reason: format!("Invalid number for '{key}', recovered default {default}"),
            });
            default
        }
    }
}

fn read_discrete_int_recover(
    obj: &BTreeMap<String, JsonValue>,
    key: &str,
    default: i64,
    allowed: &[i64],
    warnings: &mut Vec<RecoveryWarning>,
) -> i64 {
    let Some(val) = obj.get(key) else {
        return default;
    };
    let parsed = match val {
        JsonValue::Num(n) if n.is_finite() => Some(n.round() as i64),
        JsonValue::Str(s) => s.trim().parse::<i64>().ok(),
        JsonValue::Null => return default,
        _ => None,
    };
    match parsed {
        Some(n) if allowed.contains(&n) => n,
        Some(n) => {
            warnings.push(RecoveryWarning {
                key: key.to_owned(),
                reason: format!("Unsupported value {n} for '{key}', recovered default {default}"),
            });
            default
        }
        None => {
            warnings.push(RecoveryWarning {
                key: key.to_owned(),
                reason: format!("Invalid number for '{key}', recovered default {default}"),
            });
            default
        }
    }
}

fn read_str_recover(obj: &BTreeMap<String, JsonValue>, key: &str, default: &str) -> String {
    match obj.get(key).and_then(JsonValue::as_str) {
        Some(s) => s.to_owned(),
        None => default.to_owned(),
    }
}

fn read_enum_recover(
    obj: &BTreeMap<String, JsonValue>,
    key: &str,
    default: &str,
    options: &[OptionItem],
    warnings: &mut Vec<RecoveryWarning>,
) -> String {
    match obj.get(key) {
        None | Some(JsonValue::Null) => default.to_owned(),
        Some(JsonValue::Str(s)) => {
            let trimmed = s.trim();
            if is_valid_option(options, trimmed) {
                trimmed.to_owned()
            } else {
                warnings.push(RecoveryWarning {
                    key: key.to_owned(),
                    reason: format!(
                        "Unsupported value '{trimmed}' for '{key}', recovered default '{default}'"
                    ),
                });
                default.to_owned()
            }
        }
        Some(_) => {
            warnings.push(RecoveryWarning {
                key: key.to_owned(),
                reason: format!("Expected string for '{key}', recovered default '{default}'"),
            });
            default.to_owned()
        }
    }
}

impl SettingsState {
    /// Load and validate settings from a parsed JSON object while preserving existing
    /// legacy installations (`existing_file = true`) and recovering invalid fields individually.
    pub fn from_json_with_recovery(
        val: &JsonValue,
        existing_file: bool,
    ) -> (Self, Vec<RecoveryWarning>) {
        let mut st = Self::default();
        let mut warnings = Vec::new();
        let Some(obj) = val.as_obj() else {
            return (st, warnings);
        };

        st.restore_last_session = read_bool_recover(obj, "restoreLastSession", true, &mut warnings);

        let raw_theme = read_str_recover(obj, "theme", "lark-dark");
        st.theme = if raw_theme.eq_ignore_ascii_case("custom") {
            "custom".to_owned()
        } else {
            migrate_theme_id(&raw_theme).to_owned()
        };

        let raw_syn = read_str_recover(obj, "syntaxTheme", "match");
        st.syntax_theme = if raw_syn == "match" || CURATED_THEME_IDS.contains(&raw_syn.as_str()) {
            raw_syn
        } else {
            migrate_theme_id(&raw_syn).to_owned()
        };

        let raw_accent = read_str_recover(obj, "accentColor", "match");
        st.accent_color = match normalize_accent(&raw_accent) {
            Some(a) => a,
            None => {
                warnings.push(RecoveryWarning {
                    key: "accentColor".to_owned(),
                    reason: format!("Invalid accent '{raw_accent}', recovered 'match'"),
                });
                "match".to_owned()
            }
        };

        st.theme_sync = read_enum_recover(obj, "themeSync", "manual", SYNC_OPTIONS, &mut warnings);

        let lp = migrate_theme_id(&read_str_recover(obj, "lightThemePref", "lark-light"));
        st.light_theme_pref = if is_valid_option(CURATED_LIGHT_OPTIONS, lp) {
            lp.to_owned()
        } else {
            "lark-light".to_owned()
        };

        let dp = migrate_theme_id(&read_str_recover(obj, "darkThemePref", "lark-dark"));
        st.dark_theme_pref = if is_valid_option(CURATED_DARK_OPTIONS, dp) {
            dp.to_owned()
        } else {
            "lark-dark".to_owned()
        };

        let raw_custom = read_str_recover(obj, "customThemeJson", "");
        if !raw_custom.trim().is_empty() {
            match validate_custom_theme_json(&raw_custom) {
                Ok(_) => st.custom_theme_json = raw_custom,
                Err(msg) => {
                    warnings.push(RecoveryWarning {
                        key: "customThemeJson".to_owned(),
                        reason: format!("Invalid custom theme payload ({msg}), cleared"),
                    });
                    st.custom_theme_json = String::new();
                }
            }
        }

        st.ui_density = read_enum_recover(
            obj,
            "uiDensity",
            "comfortable",
            DENSITY_OPTIONS,
            &mut warnings,
        );
        st.ui_font_size = read_int_clamped(obj, "uiFontSize", 16, 12, 20, &mut warnings);
        st.zoom = read_int_clamped(obj, "zoom", 100, 80, 160, &mut warnings);
        st.scale_files = read_int_clamped(obj, "scaleFiles", 100, 80, 140, &mut warnings);
        st.scale_outline = read_int_clamped(obj, "scaleOutline", 100, 80, 140, &mut warnings);
        st.scale_console = read_int_clamped(obj, "scaleConsole", 100, 80, 140, &mut warnings);
        st.scale_assist = read_int_clamped(obj, "scaleAssist", 100, 80, 140, &mut warnings);
        st.tray_outlines = read_bool_recover(obj, "trayOutlines", true, &mut warnings);

        st.font_family = read_enum_recover(
            obj,
            "fontFamily",
            "jetbrains",
            FONT_FAMILY_OPTIONS,
            &mut warnings,
        );
        st.font_size = read_int_clamped(obj, "fontSize", 14, 10, 40, &mut warnings);
        st.editor_line_height = read_enum_recover(
            obj,
            "editorLineHeight",
            "balanced",
            LINE_HEIGHT_OPTIONS,
            &mut warnings,
        );
        st.ligatures = read_bool_recover(obj, "ligatures", true, &mut warnings);

        st.indent_size = read_discrete_int_recover(obj, "indentSize", 4, &[2, 4, 8], &mut warnings);
        st.indent_with_tabs = read_bool_recover(obj, "indentWithTabs", false, &mut warnings);
        st.line_wrapping = read_bool_recover(obj, "lineWrapping", false, &mut warnings);
        st.line_numbers = read_bool_recover(obj, "lineNumbers", true, &mut warnings);
        st.relative_line_numbers =
            read_bool_recover(obj, "relativeLineNumbers", false, &mut warnings);
        st.breadcrumbs = read_bool_recover(obj, "breadcrumbs", true, &mut warnings);
        st.rainbow_brackets = read_bool_recover(obj, "rainbowBrackets", true, &mut warnings);
        st.indent_guides = read_bool_recover(obj, "indentGuides", true, &mut warnings);
        st.sticky_scroll = read_bool_recover(obj, "stickyScroll", false, &mut warnings);
        st.whitespace_mode = read_enum_recover(
            obj,
            "whitespaceMode",
            "selection",
            WHITESPACE_OPTIONS,
            &mut warnings,
        );
        st.comment_italics = read_bool_recover(obj, "commentItalics", true, &mut warnings);
        st.param_italics = read_bool_recover(obj, "paramItalics", false, &mut warnings);

        // Preserve SettingsMinimapCheck contract: missing minimapEnabled in existing file -> false; new install -> true
        st.minimap_enabled = match obj.get("minimapEnabled") {
            Some(_) => read_bool_recover(obj, "minimapEnabled", !existing_file, &mut warnings),
            None => !existing_file,
        };
        st.minimap_width =
            read_discrete_int_recover(obj, "minimapWidth", 96, &[64, 96, 128], &mut warnings);
        st.minimap_side = read_enum_recover(
            obj,
            "minimapSide",
            "right",
            MINIMAP_SIDE_OPTIONS,
            &mut warnings,
        );
        st.minimap_syntax = read_bool_recover(obj, "minimapSyntax", true, &mut warnings);
        st.minimap_markers = read_bool_recover(obj, "minimapMarkers", true, &mut warnings);

        st.default_build_mode = read_enum_recover(
            obj,
            "defaultBuildMode",
            "smartbuild",
            BUILD_MODE_OPTIONS,
            &mut warnings,
        );
        st.simplify_compiler_output =
            read_bool_recover(obj, "simplifyCompilerOutput", false, &mut warnings);
        st.default_jvm_args = read_str_recover(obj, "defaultJvmArgs", "");
        if st.default_jvm_args.len() > 512 {
            st.default_jvm_args.truncate(512);
        }

        st.intel_enabled = read_bool_recover(obj, "intelEnabled", true, &mut warnings);
        st.quick_fix_enabled = read_bool_recover(obj, "quickFixEnabled", true, &mut warnings);
        st.quick_fix_strength = read_enum_recover(
            obj,
            "quickFixStrength",
            "balanced",
            QF_STRENGTH_OPTIONS,
            &mut warnings,
        );
        st.intel_explain_enabled =
            read_bool_recover(obj, "intelExplainEnabled", true, &mut warnings);
        st.intel_lightbulbs = read_bool_recover(obj, "intelLightbulbs", true, &mut warnings);
        st.intel_inline_diagnostics =
            read_bool_recover(obj, "intelInlineDiagnostics", true, &mut warnings);
        st.intel_previews = read_bool_recover(obj, "intelPreviews", true, &mut warnings);
        st.intel_background_validation =
            read_bool_recover(obj, "intelBackgroundValidation", true, &mut warnings);
        st.intel_quality_suggestions =
            read_bool_recover(obj, "intelQualitySuggestions", true, &mut warnings);
        st.intel_unused_imports = read_bool_recover(obj, "intelUnusedImports", true, &mut warnings);
        st.intel_delay_ms = read_int_clamped(obj, "intelDelayMs", 450, 150, 2000, &mut warnings);

        st.terminal_shell =
            read_enum_recover(obj, "terminalShell", "auto", SHELL_OPTIONS, &mut warnings);
        st.terminal_font_size =
            read_int_clamped(obj, "terminalFontSize", 13, 10, 26, &mut warnings);
        st.terminal_scrollback =
            read_int_clamped(obj, "terminalScrollback", 5000, 500, 20000, &mut warnings);
        st.terminal_private_default =
            read_bool_recover(obj, "terminalPrivateDefault", false, &mut warnings);

        st.share_display_name = read_str_recover(obj, "shareDisplayName", "");
        if st.share_display_name.len() > 64 {
            st.share_display_name.truncate(64);
        }
        st.share_bird = read_enum_recover(obj, "shareBird", "classic", BIRD_OPTIONS, &mut warnings);
        st.share_show_positions = read_bool_recover(obj, "shareShowPositions", true, &mut warnings);
        let configured_relay = obj
            .get("shareRelayConfigured")
            .and_then(JsonValue::as_bool)
            .unwrap_or(false);
        let raw_relay = read_str_recover(obj, "shareRelayUrl", "");
        if raw_relay.trim().is_empty() {
            st.share_relay_url = if configured_relay {
                String::new()
            } else {
                DEFAULT_SHARE_RELAY.to_owned()
            };
        } else if is_safe_share_relay(&raw_relay) {
            st.share_relay_url = raw_relay.trim().to_owned();
        } else {
            warnings.push(RecoveryWarning {
                key: "shareRelayUrl".to_owned(),
                reason: "Invalid share relay URL, recovered official default".to_owned(),
            });
            st.share_relay_url = DEFAULT_SHARE_RELAY.to_owned();
        }
        st.share_relay_configured = configured_relay;

        st.auto_save = read_bool_recover(obj, "autoSave", true, &mut warnings);
        st.auto_save_delay_ms = read_discrete_int_recover(
            obj,
            "autoSaveDelayMs",
            800,
            &[300, 800, 1500],
            &mut warnings,
        );
        st.format_on_save = read_bool_recover(obj, "formatOnSave", false, &mut warnings);
        let raw_feed = read_str_recover(obj, "updateFeed", "");
        st.update_feed = if raw_feed.trim()
            == "https://github.com/TreyvoPrime/lark/releases/latest/download/update.json"
        {
            String::new()
        } else {
            raw_feed.trim().to_owned()
        };

        st.github_token = read_str_recover(obj, "githubToken", "");
        st.github_refresh_token = read_str_recover(obj, "githubRefreshToken", "");
        st.github_token_expires_at = obj
            .get("githubTokenExpiresAt")
            .and_then(JsonValue::as_i64)
            .unwrap_or(0);
        st.github_login = read_str_recover(obj, "githubLogin", "");
        st.github_client_id = read_str_recover(obj, "githubClientId", "");
        st.github_client_secret = read_str_recover(obj, "githubClientSecret", "");
        st.github_app_slug = read_str_recover(obj, "githubAppSlug", "");
        st.github_app_origin = read_str_recover(obj, "githubAppOrigin", "");
        st.github_sync_gist_id = read_str_recover(obj, "githubSyncGistId", "")
            .chars()
            .filter(|c| c.is_ascii_alphanumeric())
            .collect();
        st.github_sync_at = obj.get("githubSyncAt").and_then(JsonValue::as_i64).unwrap_or(0);
        st.github_friends = read_str_recover(obj, "githubFriends", "");
        st.last_project = read_str_recover(obj, "lastProject", "");
        st.skipped_update = read_str_recover(obj, "skippedUpdate", "");
        st.last_update_check = obj
            .get("lastUpdateCheck")
            .and_then(JsonValue::as_i64)
            .unwrap_or(0);
        st.initialized = obj
            .get("initialized")
            .and_then(JsonValue::as_bool)
            .unwrap_or(false);

        (st, warnings)
    }

    pub fn value_for_key(&self, key: &str) -> Option<JsonValue> {
        Some(match key {
            "restoreLastSession" => JsonValue::Bool(self.restore_last_session),
            "theme" => JsonValue::Str(self.theme.clone()),
            "syntaxTheme" => JsonValue::Str(self.syntax_theme.clone()),
            "accentColor" => JsonValue::Str(self.accent_color.clone()),
            "themeSync" => JsonValue::Str(self.theme_sync.clone()),
            "lightThemePref" => JsonValue::Str(self.light_theme_pref.clone()),
            "darkThemePref" => JsonValue::Str(self.dark_theme_pref.clone()),
            "customThemeJson" => JsonValue::Str(self.custom_theme_json.clone()),
            "uiDensity" => JsonValue::Str(self.ui_density.clone()),
            "uiFontSize" => JsonValue::Num(self.ui_font_size as f64),
            "zoom" => JsonValue::Num(self.zoom as f64),
            "scaleFiles" => JsonValue::Num(self.scale_files as f64),
            "scaleOutline" => JsonValue::Num(self.scale_outline as f64),
            "scaleConsole" => JsonValue::Num(self.scale_console as f64),
            "scaleAssist" => JsonValue::Num(self.scale_assist as f64),
            "trayOutlines" => JsonValue::Bool(self.tray_outlines),
            "fontFamily" => JsonValue::Str(self.font_family.clone()),
            "fontSize" => JsonValue::Num(self.font_size as f64),
            "editorLineHeight" => JsonValue::Str(self.editor_line_height.clone()),
            "ligatures" => JsonValue::Bool(self.ligatures),
            "indentSize" => JsonValue::Num(self.indent_size as f64),
            "indentWithTabs" => JsonValue::Bool(self.indent_with_tabs),
            "lineWrapping" => JsonValue::Bool(self.line_wrapping),
            "lineNumbers" => JsonValue::Bool(self.line_numbers),
            "relativeLineNumbers" => JsonValue::Bool(self.relative_line_numbers),
            "breadcrumbs" => JsonValue::Bool(self.breadcrumbs),
            "rainbowBrackets" => JsonValue::Bool(self.rainbow_brackets),
            "indentGuides" => JsonValue::Bool(self.indent_guides),
            "stickyScroll" => JsonValue::Bool(self.sticky_scroll),
            "whitespaceMode" => JsonValue::Str(self.whitespace_mode.clone()),
            "commentItalics" => JsonValue::Bool(self.comment_italics),
            "paramItalics" => JsonValue::Bool(self.param_italics),
            "minimapEnabled" => JsonValue::Bool(self.minimap_enabled),
            "minimapWidth" => JsonValue::Num(self.minimap_width as f64),
            "minimapSide" => JsonValue::Str(self.minimap_side.clone()),
            "minimapSyntax" => JsonValue::Bool(self.minimap_syntax),
            "minimapMarkers" => JsonValue::Bool(self.minimap_markers),
            "defaultBuildMode" => JsonValue::Str(self.default_build_mode.clone()),
            "simplifyCompilerOutput" => JsonValue::Bool(self.simplify_compiler_output),
            "defaultJvmArgs" => JsonValue::Str(self.default_jvm_args.clone()),
            "intelEnabled" => JsonValue::Bool(self.intel_enabled),
            "quickFixEnabled" => JsonValue::Bool(self.quick_fix_enabled),
            "quickFixStrength" => JsonValue::Str(self.quick_fix_strength.clone()),
            "intelExplainEnabled" => JsonValue::Bool(self.intel_explain_enabled),
            "intelLightbulbs" => JsonValue::Bool(self.intel_lightbulbs),
            "intelInlineDiagnostics" => JsonValue::Bool(self.intel_inline_diagnostics),
            "intelPreviews" => JsonValue::Bool(self.intel_previews),
            "intelBackgroundValidation" => JsonValue::Bool(self.intel_background_validation),
            "intelQualitySuggestions" => JsonValue::Bool(self.intel_quality_suggestions),
            "intelUnusedImports" => JsonValue::Bool(self.intel_unused_imports),
            "intelDelayMs" => JsonValue::Num(self.intel_delay_ms as f64),
            "terminalShell" => JsonValue::Str(self.terminal_shell.clone()),
            "terminalFontSize" => JsonValue::Num(self.terminal_font_size as f64),
            "terminalScrollback" => JsonValue::Num(self.terminal_scrollback as f64),
            "terminalPrivateDefault" => JsonValue::Bool(self.terminal_private_default),
            "shareDisplayName" => JsonValue::Str(self.share_display_name.clone()),
            "shareBird" => JsonValue::Str(self.share_bird.clone()),
            "shareShowPositions" => JsonValue::Bool(self.share_show_positions),
            "shareRelayUrl" => JsonValue::Str(self.share_relay_url.clone()),
            "autoSave" => JsonValue::Bool(self.auto_save),
            "autoSaveDelayMs" => JsonValue::Num(self.auto_save_delay_ms as f64),
            "formatOnSave" => JsonValue::Bool(self.format_on_save),
            "updateFeed" => JsonValue::Str(self.update_feed.clone()),
            _ => return None,
        })
    }

    pub fn modified_keys(&self) -> Vec<String> {
        let def = Self::default();
        let mut modified = Vec::new();
        for meta in SETTINGS_REGISTRY {
            if meta.scope != "global" {
                continue;
            }
            if self.value_for_key(meta.key) != def.value_for_key(meta.key) {
                modified.push(meta.key.to_owned());
            }
        }
        modified
    }

    pub fn reset_key(&mut self, key: &str) -> bool {
        let def = Self::default();
        match key {
            "restoreLastSession" => self.restore_last_session = def.restore_last_session,
            "theme" => self.theme = def.theme,
            "syntaxTheme" => self.syntax_theme = def.syntax_theme,
            "accentColor" => self.accent_color = def.accent_color,
            "themeSync" => self.theme_sync = def.theme_sync,
            "lightThemePref" => self.light_theme_pref = def.light_theme_pref,
            "darkThemePref" => self.dark_theme_pref = def.dark_theme_pref,
            "customThemeJson" => self.custom_theme_json = def.custom_theme_json,
            "uiDensity" => self.ui_density = def.ui_density,
            "uiFontSize" => self.ui_font_size = def.ui_font_size,
            "zoom" => self.zoom = def.zoom,
            "scaleFiles" => self.scale_files = def.scale_files,
            "scaleOutline" => self.scale_outline = def.scale_outline,
            "scaleConsole" => self.scale_console = def.scale_console,
            "scaleAssist" => self.scale_assist = def.scale_assist,
            "trayOutlines" => self.tray_outlines = def.tray_outlines,
            "fontFamily" => self.font_family = def.font_family,
            "fontSize" => self.font_size = def.font_size,
            "editorLineHeight" => self.editor_line_height = def.editor_line_height,
            "ligatures" => self.ligatures = def.ligatures,
            "indentSize" => self.indent_size = def.indent_size,
            "indentWithTabs" => self.indent_with_tabs = def.indent_with_tabs,
            "lineWrapping" => self.line_wrapping = def.line_wrapping,
            "lineNumbers" => self.line_numbers = def.line_numbers,
            "relativeLineNumbers" => self.relative_line_numbers = def.relative_line_numbers,
            "breadcrumbs" => self.breadcrumbs = def.breadcrumbs,
            "rainbowBrackets" => self.rainbow_brackets = def.rainbow_brackets,
            "indentGuides" => self.indent_guides = def.indent_guides,
            "stickyScroll" => self.sticky_scroll = def.sticky_scroll,
            "whitespaceMode" => self.whitespace_mode = def.whitespace_mode,
            "commentItalics" => self.comment_italics = def.comment_italics,
            "paramItalics" => self.param_italics = def.param_italics,
            "minimapEnabled" => self.minimap_enabled = def.minimap_enabled,
            "minimapWidth" => self.minimap_width = def.minimap_width,
            "minimapSide" => self.minimap_side = def.minimap_side,
            "minimapSyntax" => self.minimap_syntax = def.minimap_syntax,
            "minimapMarkers" => self.minimap_markers = def.minimap_markers,
            "defaultBuildMode" => self.default_build_mode = def.default_build_mode,
            "simplifyCompilerOutput" => {
                self.simplify_compiler_output = def.simplify_compiler_output
            }
            "defaultJvmArgs" => self.default_jvm_args = def.default_jvm_args,
            "intelEnabled" => self.intel_enabled = def.intel_enabled,
            "quickFixEnabled" => self.quick_fix_enabled = def.quick_fix_enabled,
            "quickFixStrength" => self.quick_fix_strength = def.quick_fix_strength,
            "intelExplainEnabled" => self.intel_explain_enabled = def.intel_explain_enabled,
            "intelLightbulbs" => self.intel_lightbulbs = def.intel_lightbulbs,
            "intelInlineDiagnostics" => {
                self.intel_inline_diagnostics = def.intel_inline_diagnostics
            }
            "intelPreviews" => self.intel_previews = def.intel_previews,
            "intelBackgroundValidation" => {
                self.intel_background_validation = def.intel_background_validation
            }
            "intelQualitySuggestions" => {
                self.intel_quality_suggestions = def.intel_quality_suggestions
            }
            "intelUnusedImports" => self.intel_unused_imports = def.intel_unused_imports,
            "intelDelayMs" => self.intel_delay_ms = def.intel_delay_ms,
            "terminalShell" => self.terminal_shell = def.terminal_shell,
            "terminalFontSize" => self.terminal_font_size = def.terminal_font_size,
            "terminalScrollback" => self.terminal_scrollback = def.terminal_scrollback,
            "terminalPrivateDefault" => {
                self.terminal_private_default = def.terminal_private_default
            }
            "shareDisplayName" => self.share_display_name = def.share_display_name,
            "shareBird" => self.share_bird = def.share_bird,
            "shareShowPositions" => self.share_show_positions = def.share_show_positions,
            "shareRelayUrl" => self.share_relay_url = def.share_relay_url,
            "autoSave" => self.auto_save = def.auto_save,
            "autoSaveDelayMs" => self.auto_save_delay_ms = def.auto_save_delay_ms,
            "formatOnSave" => self.format_on_save = def.format_on_save,
            "updateFeed" => self.update_feed = def.update_feed,
            _ => return false,
        }
        true
    }

    pub fn reset_category(&mut self, category: &str) -> usize {
        let mut count = 0usize;
        for meta in SETTINGS_REGISTRY {
            if meta.scope == "global" && meta.category == category && self.reset_key(meta.key) {
                count += 1;
            }
        }
        count
    }

    /// Resets all preferences while intentionally preserving GitHub credentials,
    /// last opened project, and skipped update metadata.
    pub fn reset_all_preferences(&mut self) -> usize {
        let mut count = 0usize;
        for meta in SETTINGS_REGISTRY {
            if meta.scope == "global" && self.reset_key(meta.key) {
                count += 1;
            }
        }
        count
    }

    pub fn to_disk_json(&self) -> JsonValue {
        let mut map = BTreeMap::new();
        map.insert(
            "schemaVersion".to_owned(),
            JsonValue::Num(self.schema_version.max(CURRENT_SETTINGS_SCHEMA_VERSION) as f64),
        );
        for meta in SETTINGS_REGISTRY {
            if meta.scope == "global" {
                if let Some(val) = self.value_for_key(meta.key) {
                    map.insert(meta.key.to_owned(), val);
                }
            }
        }
        map.insert(
            "customThemeJson".to_owned(),
            JsonValue::Str(self.custom_theme_json.clone()),
        );
        map.insert(
            "shareRelayConfigured".to_owned(),
            JsonValue::Bool(self.share_relay_configured),
        );
        map.insert(
            "githubToken".to_owned(),
            JsonValue::Str(self.github_token.clone()),
        );
        map.insert(
            "githubRefreshToken".to_owned(),
            JsonValue::Str(self.github_refresh_token.clone()),
        );
        map.insert(
            "githubTokenExpiresAt".to_owned(),
            JsonValue::Num(self.github_token_expires_at as f64),
        );
        map.insert(
            "githubLogin".to_owned(),
            JsonValue::Str(self.github_login.clone()),
        );
        map.insert(
            "githubClientId".to_owned(),
            JsonValue::Str(self.github_client_id.clone()),
        );
        map.insert(
            "githubClientSecret".to_owned(),
            JsonValue::Str(self.github_client_secret.clone()),
        );
        map.insert(
            "githubAppSlug".to_owned(),
            JsonValue::Str(self.github_app_slug.clone()),
        );
        map.insert(
            "githubAppOrigin".to_owned(),
            JsonValue::Str(self.github_app_origin.clone()),
        );
        map.insert(
            "githubSyncGistId".to_owned(),
            JsonValue::Str(self.github_sync_gist_id.clone()),
        );
        map.insert(
            "githubSyncAt".to_owned(),
            JsonValue::Num(self.github_sync_at as f64),
        );
        map.insert(
            "githubFriends".to_owned(),
            JsonValue::Str(self.github_friends.clone()),
        );
        map.insert(
            "lastProject".to_owned(),
            JsonValue::Str(self.last_project.clone()),
        );
        map.insert(
            "skippedUpdate".to_owned(),
            JsonValue::Str(self.skipped_update.clone()),
        );
        map.insert(
            "lastUpdateCheck".to_owned(),
            JsonValue::Num(self.last_update_check as f64),
        );
        map.insert("initialized".to_owned(), JsonValue::Bool(self.initialized));
        JsonValue::Obj(map)
    }

    pub fn to_public_json(&self) -> JsonValue {
        let mut map = BTreeMap::new();
        map.insert(
            "schemaVersion".to_owned(),
            JsonValue::Num(self.schema_version.max(CURRENT_SETTINGS_SCHEMA_VERSION) as f64),
        );
        for meta in SETTINGS_REGISTRY {
            if meta.scope == "global" {
                if let Some(val) = self.value_for_key(meta.key) {
                    map.insert(meta.key.to_owned(), val);
                }
            }
        }
        map.insert(
            "customThemeJson".to_owned(),
            JsonValue::Str(self.custom_theme_json.clone()),
        );
        map.insert(
            "tokenSet".to_owned(),
            JsonValue::Bool(!self.github_token.trim().is_empty()),
        );
        map.insert(
            "githubLogin".to_owned(),
            JsonValue::Str(self.github_login.clone()),
        );
        map.insert(
            "lastProject".to_owned(),
            JsonValue::Str(self.last_project.clone()),
        );
        JsonValue::Obj(map)
    }
}

pub struct LoadedSettings {
    pub state: SettingsState,
    pub recovered_corrupt: bool,
    pub migrated_from: Option<i64>,
    pub warnings: Vec<RecoveryWarning>,
}

pub fn load_settings(path: &Path) -> io::Result<LoadedSettings> {
    match fs::read_to_string(path) {
        Ok(raw) => match json_lite::parse(&raw) {
            Ok(val) => {
                let raw_ver = val
                    .get("schemaVersion")
                    .and_then(JsonValue::as_i64)
                    .unwrap_or(1);
                let migrated_from = if raw_ver < CURRENT_SETTINGS_SCHEMA_VERSION {
                    Some(raw_ver)
                } else {
                    None
                };
                let (state, warnings) = SettingsState::from_json_with_recovery(&val, true);
                if migrated_from.is_some() {
                    let _ = save_settings(path, &state);
                }
                Ok(LoadedSettings {
                    state,
                    recovered_corrupt: false,
                    migrated_from,
                    warnings,
                })
            }
            Err(_) => {
                let mut backup = path.as_os_str().to_os_string();
                backup.push(".corrupt");
                let _ = fs::rename(path, PathBuf::from(backup));
                let state = SettingsState::default();
                let _ = save_settings(path, &state);
                Ok(LoadedSettings {
                    state,
                    recovered_corrupt: true,
                    migrated_from: None,
                    warnings: vec![RecoveryWarning {
                        key: "*".to_owned(),
                        reason: "Corrupt settings JSON quarantined to settings.json.corrupt"
                            .to_owned(),
                    }],
                })
            }
        },
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(LoadedSettings {
            state: SettingsState::default(),
            recovered_corrupt: false,
            migrated_from: None,
            warnings: Vec::new(),
        }),
        Err(e) => Err(e),
    }
}

pub fn save_settings(path: &Path, state: &SettingsState) -> io::Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "missing parent directory"))?;
    fs::create_dir_all(parent)?;
    let mut tmp = path.as_os_str().to_os_string();
    tmp.push(".larktmp");
    let tmp_path = PathBuf::from(tmp);
    let payload = state.to_disk_json().to_json_string();
    {
        use std::io::Write as _;
        let mut f = fs::File::create(&tmp_path)?;
        f.write_all(payload.as_bytes())?;
        f.write_all(b"\n")?;
        f.sync_all()?;
    }
    fs::rename(&tmp_path, path)
}

pub fn apply_patch(
    current: &SettingsState,
    patch: &JsonValue,
) -> (SettingsState, Vec<RecoveryWarning>) {
    let disk = current.to_disk_json();
    if let (Some(base_obj), Some(patch_obj)) = (disk.as_obj().cloned(), patch.as_obj()) {
        let mut merged = base_obj;
        for (k, v) in patch_obj {
            merged.insert(k.clone(), v.clone());
        }
        return SettingsState::from_json_with_recovery(&JsonValue::Obj(merged), true);
    }
    (current.clone(), Vec::new())
}

pub fn registry_json() -> JsonValue {
    let def = SettingsState::default();
    let cats: Vec<JsonValue> = CATEGORIES
        .iter()
        .map(|c| {
            obj(vec![
                ("id", JsonValue::Str(c.id.to_owned())),
                ("label", JsonValue::Str(c.label.to_owned())),
                ("description", JsonValue::Str(c.description.to_owned())),
            ])
        })
        .collect();

    let defs: Vec<JsonValue> = SETTINGS_REGISTRY
        .iter()
        .map(|m| {
            let mut fields: Vec<(&'static str, JsonValue)> = vec![
                ("id", JsonValue::Str(m.id.to_owned())),
                ("key", JsonValue::Str(m.key.to_owned())),
                ("category", JsonValue::Str(m.category.to_owned())),
                ("section", JsonValue::Str(m.section.to_owned())),
                ("label", JsonValue::Str(m.label.to_owned())),
                ("description", JsonValue::Str(m.description.to_owned())),
                ("kind", JsonValue::Str(m.kind.as_str().to_owned())),
                ("aliases", JsonValue::Str(m.aliases.to_owned())),
                ("unit", JsonValue::Str(m.unit.to_owned())),
                ("requiresRestart", JsonValue::Bool(m.requires_restart)),
                ("scope", JsonValue::Str(m.scope.to_owned())),
            ];
            let dval = if m.key == "workspaceMode" {
                JsonValue::Str("developer".to_owned())
            } else {
                def.value_for_key(m.key).unwrap_or(JsonValue::Null)
            };
            fields.push(("default", dval));
            if let Some(v) = m.min {
                fields.push(("min", JsonValue::Num(v as f64)));
            }
            if let Some(v) = m.max {
                fields.push(("max", JsonValue::Num(v as f64)));
            }
            if let Some(v) = m.step {
                fields.push(("step", JsonValue::Num(v as f64)));
            }
            if !m.options.is_empty() {
                let opts = m
                    .options
                    .iter()
                    .map(|o| {
                        obj(vec![
                            ("value", JsonValue::Str(o.value.to_owned())),
                            ("label", JsonValue::Str(o.label.to_owned())),
                        ])
                    })
                    .collect();
                fields.push(("options", JsonValue::Arr(opts)));
            }
            obj(fields)
        })
        .collect();

    obj(vec![
        ("categories", JsonValue::Arr(cats)),
        ("settings", JsonValue::Arr(defs)),
    ])
}

pub fn handle_serve_op(op: &str, req: &JsonValue, resp: &mut BTreeMap<String, JsonValue>) -> bool {
    let path = req
        .get("path")
        .and_then(JsonValue::as_str)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(default_settings_path);

    match op {
        "settings.load" => match load_settings(&path) {
            Ok(loaded) => {
                let warnings: Vec<JsonValue> = loaded
                    .warnings
                    .iter()
                    .map(|w| {
                        obj(vec![
                            ("key", JsonValue::Str(w.key.clone())),
                            ("reason", JsonValue::Str(w.reason.clone())),
                        ])
                    })
                    .collect();
                let modified: Vec<JsonValue> = loaded
                    .state
                    .modified_keys()
                    .into_iter()
                    .map(JsonValue::Str)
                    .collect();
                resp.insert("ok".to_owned(), JsonValue::Bool(true));
                resp.insert("values".to_owned(), loaded.state.to_public_json());
                resp.insert("disk".to_owned(), loaded.state.to_disk_json());
                resp.insert("registry".to_owned(), registry_json());
                resp.insert("modifiedKeys".to_owned(), JsonValue::Arr(modified));
                resp.insert("warnings".to_owned(), JsonValue::Arr(warnings));
                resp.insert(
                    "recoveredCorrupt".to_owned(),
                    JsonValue::Bool(loaded.recovered_corrupt),
                );
                if let Some(v) = loaded.migrated_from {
                    resp.insert("migratedFrom".to_owned(), JsonValue::Num(v as f64));
                }
                true
            }
            Err(e) => {
                resp.insert("ok".to_owned(), JsonValue::Bool(false));
                resp.insert("error".to_owned(), JsonValue::Str(e.to_string()));
                true
            }
        },
        "settings.update" => match load_settings(&path) {
            Ok(loaded) => {
                let patch = req.get("patch").cloned().unwrap_or(JsonValue::Null);
                let (next, warnings) = apply_patch(&loaded.state, &patch);
                match save_settings(&path, &next) {
                    Ok(()) => {
                        let wjson: Vec<JsonValue> = warnings
                            .iter()
                            .map(|w| {
                                obj(vec![
                                    ("key", JsonValue::Str(w.key.clone())),
                                    ("reason", JsonValue::Str(w.reason.clone())),
                                ])
                            })
                            .collect();
                        let modified: Vec<JsonValue> = next
                            .modified_keys()
                            .into_iter()
                            .map(JsonValue::Str)
                            .collect();
                        resp.insert("ok".to_owned(), JsonValue::Bool(true));
                        resp.insert("values".to_owned(), next.to_public_json());
                        resp.insert("disk".to_owned(), next.to_disk_json());
                        resp.insert("modifiedKeys".to_owned(), JsonValue::Arr(modified));
                        resp.insert("warnings".to_owned(), JsonValue::Arr(wjson));
                        true
                    }
                    Err(e) => {
                        resp.insert("ok".to_owned(), JsonValue::Bool(false));
                        resp.insert("error".to_owned(), JsonValue::Str(e.to_string()));
                        true
                    }
                }
            }
            Err(e) => {
                resp.insert("ok".to_owned(), JsonValue::Bool(false));
                resp.insert("error".to_owned(), JsonValue::Str(e.to_string()));
                true
            }
        },
        "settings.reset" => match load_settings(&path) {
            Ok(mut loaded) => {
                let scope = req
                    .get("scope")
                    .and_then(JsonValue::as_str)
                    .unwrap_or("single");
                let target = req.get("target").and_then(JsonValue::as_str).unwrap_or("");
                let count = match scope {
                    "category" => loaded.state.reset_category(target),
                    "all" => loaded.state.reset_all_preferences(),
                    _ => usize::from(loaded.state.reset_key(target)),
                };
                match save_settings(&path, &loaded.state) {
                    Ok(()) => {
                        let modified: Vec<JsonValue> = loaded
                            .state
                            .modified_keys()
                            .into_iter()
                            .map(JsonValue::Str)
                            .collect();
                        resp.insert("ok".to_owned(), JsonValue::Bool(true));
                        resp.insert("resetCount".to_owned(), JsonValue::Num(count as f64));
                        resp.insert("values".to_owned(), loaded.state.to_public_json());
                        resp.insert("disk".to_owned(), loaded.state.to_disk_json());
                        resp.insert("modifiedKeys".to_owned(), JsonValue::Arr(modified));
                        true
                    }
                    Err(e) => {
                        resp.insert("ok".to_owned(), JsonValue::Bool(false));
                        resp.insert("error".to_owned(), JsonValue::Str(e.to_string()));
                        true
                    }
                }
            }
            Err(e) => {
                resp.insert("ok".to_owned(), JsonValue::Bool(false));
                resp.insert("error".to_owned(), JsonValue::Str(e.to_string()));
                true
            }
        },
        "settings.registry" => {
            resp.insert("ok".to_owned(), JsonValue::Bool(true));
            resp.insert("registry".to_owned(), registry_json());
            true
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_settings_path(name: &str) -> PathBuf {
        let dir = env::temp_dir().join(format!(
            "lark-settings-test-{}-{}",
            std::process::id(),
            name
        ));
        let _ = fs::remove_dir_all(&dir);
        dir.join("settings.json")
    }

    #[test]
    fn registry_has_valid_categories_and_unique_keys() {
        let mut seen = BTreeMap::new();
        for m in SETTINGS_REGISTRY {
            assert!(
                CATEGORIES.iter().any(|c| c.id == m.category),
                "unknown category {}",
                m.category
            );
            assert!(
                seen.insert(m.key, m.id).is_none(),
                "duplicate setting key {}",
                m.key
            );
        }
        // Advanced must never carry "& Rust" in category label
        let adv = CATEGORIES.iter().find(|c| c.id == "advanced").unwrap();
        assert_eq!(adv.label, "Advanced");
    }

    #[test]
    fn recovers_individual_invalid_fields_without_resetting_valid_ones() {
        let path = temp_settings_path("partial-recovery");
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(
            &path,
            r#"{
              "theme": "obsidian",
              "fontSize": 999,
              "uiFontSize": "not-a-number",
              "indentSize": 5,
              "terminalShell": "invalid-shell",
              "githubToken": "ghp_keep_me_safe",
              "lastProject": "my-proj"
            }"#,
        )
        .unwrap();

        let loaded = load_settings(&path).unwrap();
        assert!(!loaded.recovered_corrupt);
        assert_eq!(loaded.migrated_from, Some(1));
        assert_eq!(loaded.state.theme, "obsidian");
        assert_eq!(loaded.state.font_size, 40);
        assert_eq!(loaded.state.ui_font_size, 16);
        assert_eq!(loaded.state.indent_size, 4);
        assert_eq!(loaded.state.terminal_shell, "auto");
        assert_eq!(loaded.state.github_token, "ghp_keep_me_safe");
        assert_eq!(loaded.state.last_project, "my-proj");
        assert!(loaded.warnings.len() >= 3);
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn quarantines_corrupt_json_and_resets_safely_preserving_auth() {
        let path = temp_settings_path("corrupt-and-reset");
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, "{broken json").unwrap();
        let corrupt = load_settings(&path).unwrap();
        assert!(corrupt.recovered_corrupt);
        assert!(path.with_file_name("settings.json.corrupt").exists());

        let mut st = corrupt.state;
        st.github_token = "tok_123".to_owned();
        st.github_login = "octocat".to_owned();
        st.last_project = "demo".to_owned();
        st.font_size = 20;
        st.terminal_font_size = 18;
        st.theme = "ember".to_owned();
        save_settings(&path, &st).unwrap();

        let mods = st.modified_keys();
        assert!(mods.contains(&"fontSize".to_owned()));
        assert!(mods.contains(&"terminalFontSize".to_owned()));
        assert!(mods.contains(&"theme".to_owned()));

        // Reset category 'terminal' leaves editor fontSize & credentials alone
        st.reset_category("terminal");
        assert_eq!(st.terminal_font_size, 13);
        assert_eq!(st.font_size, 20);

        // Reset all preferences keeps GitHub token & lastProject intact
        st.reset_all_preferences();
        assert_eq!(st.font_size, 14);
        assert_eq!(st.theme, "lark-dark");
        assert_eq!(st.github_token, "tok_123");
        assert_eq!(st.github_login, "octocat");
        assert_eq!(st.last_project, "demo");
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn keeps_github_account_sync_fields_across_save_and_load() {
        let path = temp_settings_path("github-account-501");
        let mut st = load_settings(&path).unwrap().state;
        st.github_sync_gist_id = "abc123".to_owned();
        st.github_sync_at = 1_700_000_000_000;
        st.github_friends = "octocat,hubot".to_owned();
        save_settings(&path, &st).unwrap();
        let loaded = load_settings(&path).unwrap().state;
        assert_eq!(loaded.github_sync_gist_id, "abc123");
        assert_eq!(loaded.github_sync_at, 1_700_000_000_000);
        assert_eq!(loaded.github_friends, "octocat,hubot");
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn migrates_legacy_themes_and_respects_legacy_minimap_absence() {
        let path = temp_settings_path("minimap-legacy");
        let fresh = load_settings(&path).unwrap();
        assert!(fresh.state.minimap_enabled);

        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, r#"{"theme":"lark-twilight"}"#).unwrap();
        let legacy = load_settings(&path).unwrap();
        assert!(!legacy.state.minimap_enabled);
        assert_eq!(legacy.state.theme, "midnight");
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }
}
