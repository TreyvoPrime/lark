//! Lark Chromatic — Rust incremental Java syntax engine & theme validator.

pub mod syntax;
pub mod themes;

pub use syntax::IncrementalSyntaxService;
pub use themes::{
    contrasting_ink, is_curated_theme, migrate_theme_id, normalize_hex_color,
    validate_custom_theme_json, CURATED_THEME_IDS,
};
