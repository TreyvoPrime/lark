/* Lark Chromatic — Single Source of Truth Theme Engine (13 curated themes + schema + contrast + custom validator) */
(function (root) {
  "use strict";

  const CURATED_ORDER = [
    "lark-dark",
    "lark-light",
    "midnight",
    "obsidian",
    "arctic",
    "ember",
    "aurora",
    "graphite",
    "flamingo",
    "kingfisher",
    "toucan",
    "peacock",
    "cockatiel"
  ];

  const LEGACY_MIGRATIONS = {
    "lark-dark": "lark-dark",
    slate: "lark-dark",
    desk: "lark-dark",
    studio: "lark-dark",
    ink: "lark-dark",
    terminal: "lark-dark",
    forest: "lark-dark",
    monochrome: "lark-dark",
    amber: "lark-dark",
    canopy: "lark-dark",
    volt: "lark-dark",
    reef: "lark-dark",
    "carbon-rose": "lark-dark",
    "evergreen-gold": "lark-dark",
    "electric-charcoal": "lark-dark",
    "lark-light": "lark-light",
    daylight: "lark-light",
    paper: "lark-light",
    fog: "lark-light",
    chalk: "lark-light",
    parchment: "lark-light",
    "linen-ink": "lark-light",
    porcelain: "lark-light",
    "lark-paper": "lark-light",
    "lark-meadow": "lark-light",
    "glacier-mint": "lark-light",
    silverstone: "lark-light",
    pearl: "lark-light",
    sakura: "lark-light",
    blossom: "lark-light",
    kawaii: "lark-light",
    pink: "lark-light",
    "rose-quartz": "lark-light",
    citrus: "lark-light",
    solar: "lark-light",
    "lark-lavender": "lark-light",
    midnight: "midnight",
    navy: "midnight",
    "lark-twilight": "midnight",
    ocean: "midnight",
    inkwell: "midnight",
    atelier: "midnight",
    ultraviolet: "midnight",
    obsidian: "obsidian",
    nova: "obsidian",
    prism: "obsidian",
    magma: "obsidian",
    arctic: "arctic",
    "arctic-white": "arctic",
    glacier: "arctic",
    "cloud-blue": "arctic",
    "lark-snowfall": "arctic",
    "lark-mint": "arctic",
    ember: "ember",
    copper: "ember",
    hearth: "ember",
    cedar: "ember",
    espresso: "ember",
    flare: "ember",
    rosewood: "ember",
    aurora: "aurora",
    moss: "aurora",
    tide: "aurora",
    lagoon: "aurora",
    harbor: "aurora",
    lilac: "aurora",
    candy: "aurora",
    graphite: "graphite",
    flamingo: "flamingo",
    kingfisher: "kingfisher",
    toucan: "toucan",
    peacock: "peacock",
    cockatiel: "cockatiel"
  };

  const ACCENT_PRESETS = {
    match: { label: "Theme Default", hex: null },
    teal: { label: "Teal", hex: "#43BEB0" },
    blue: { label: "Blue", hex: "#3B82F6" },
    violet: { label: "Violet", hex: "#8B5CF6" },
    emerald: { label: "Emerald", hex: "#10B981" },
    rose: { label: "Rose", hex: "#E11D48" },
    amber: { label: "Amber", hex: "#D97706" },
    neutral: { label: "Steel", hex: "#64748B" }
  };

  function makeDarkSyntax(overrides) {
    return Object.assign({
      keyword: "#C996E8",
      control: "#DF7D98",
      modifier: "#E09768",
      primitive: "#56B6C2",
      type: "#E5C07B",
      classType: "#E6C17A",
      interfaceType: "#56D4C2",
      enumType: "#E8A76E",
      recordType: "#79C8F2",
      typeParam: "#5CCEE0",
      annotation: "#D4A4F4",
      constructor: "#79BAFF",
      method: "#6EB4FA",
      staticMethod: "#54A7FA",
      field: "#E07B7B",
      staticField: "#EC8C74",
      parameter: "#DFB07C",
      localVar: "#D9DFE9",
      constant: "#E89862",
      enumConstant: "#EE9F68",
      string: "#96CC78",
      escape: "#5CCDC4",
      number: "#E09E6B",
      booleanLit: "#E49A64",
      nullLit: "#DF7F8A",
      comment: "#6E788A",
      docComment: "#7E8C9E",
      docTag: "#64B8B0",
      operator: "#90C8D4",
      punctuation: "#8E99AA",
      namespace: "#8DA6C4",
      bracket1: "#E5C07B",
      bracket2: "#C996E8",
      bracket3: "#68B5FA",
      bracket4: "#56C7BA",
      bracket5: "#96CC78",
      bracket6: "#E08294"
    }, overrides || {});
  }

  function makeLightSyntax(overrides) {
    return Object.assign({
      keyword: "#7B38B8",
      control: "#B4285A",
      modifier: "#9B4A14",
      primitive: "#0A6C7A",
      type: "#8E5B08",
      classType: "#8E5B08",
      interfaceType: "#0B7062",
      enumType: "#9C5210",
      recordType: "#145D99",
      typeParam: "#0D7485",
      annotation: "#7D3CA8",
      constructor: "#1551A8",
      method: "#1959B8",
      staticMethod: "#11479B",
      field: "#B33232",
      staticField: "#B54422",
      parameter: "#8C4D14",
      localVar: "#232A35",
      constant: "#A14812",
      enumConstant: "#9D420D",
      string: "#1D6E2E",
      escape: "#0A7368",
      number: "#9C4F0F",
      booleanLit: "#9E4B0C",
      nullLit: "#B12B44",
      comment: "#626E82",
      docComment: "#536073",
      docTag: "#0B6E68",
      operator: "#2A5C75",
      punctuation: "#5A6577",
      namespace: "#395B85",
      bracket1: "#946200",
      bracket2: "#7B38B8",
      bracket3: "#1551A8",
      bracket4: "#0B7062",
      bracket5: "#1D6E2E",
      bracket6: "#B4285A"
    }, overrides || {});
  }

  const DARK_TERMINAL = {
    bg: "#13161B",
    fg: "#DCE2EC",
    cursor: "#5ED6C6",
    black: "#282D37",
    red: "#E06C75",
    green: "#8CC678",
    yellow: "#E5C07B",
    blue: "#61AFEF",
    magenta: "#C678DD",
    cyan: "#56B6C2",
    white: "#D4DAE4",
    brightBlack: "#5C6577",
    brightRed: "#F0838C",
    brightGreen: "#A1D88E",
    brightYellow: "#F0CF8E",
    brightBlue: "#7AC2FF",
    brightMagenta: "#D795EB",
    brightCyan: "#6FD0DC",
    brightWhite: "#F4F7FB"
  };

  const LIGHT_TERMINAL = {
    bg: "#F8F9FB",
    fg: "#1F242D",
    cursor: "#1F6FEB",
    black: "#24292F",
    red: "#C93338",
    green: "#1D6E2E",
    yellow: "#946200",
    blue: "#1551A8",
    magenta: "#7B38B8",
    cyan: "#0A6C7A",
    white: "#6E7781",
    brightBlack: "#57606A",
    brightRed: "#A40E26",
    brightGreen: "#116329",
    brightYellow: "#784E00",
    brightBlue: "#0550AE",
    brightMagenta: "#6639BA",
    brightCyan: "#1B7C83",
    brightWhite: "#24292F"
  };

  const DARK_DIAGNOSTICS = {
    errorFg: "#F47077",
    errorBg: "#3B1E23",
    warnFg: "#E5B45B",
    warnBg: "#362B1A",
    infoFg: "#66B5FF",
    infoBg: "#1A2B3F",
    hintFg: "#58C9BA",
    hintBg: "#19302E"
  };

  const LIGHT_DIAGNOSTICS = {
    errorFg: "#C92A33",
    errorBg: "#FCEBEC",
    warnFg: "#9A6300",
    warnBg: "#FDF5E4",
    infoFg: "#1558B0",
    infoBg: "#EBF3FE",
    hintFg: "#0A7368",
    hintBg: "#E8F6F4"
  };

  const DARK_GIT = {
    added: "#74C782",
    modified: "#72B0F5",
    deleted: "#E6727A",
    untracked: "#6EC7B7",
    ignored: "#687385",
    renamed: "#C792EA",
    conflict: "#E89B54"
  };

  const LIGHT_GIT = {
    added: "#1A7F37",
    modified: "#1158C7",
    deleted: "#CF222E",
    untracked: "#0E7469",
    ignored: "#8C959F",
    renamed: "#8250DF",
    conflict: "#BC4C00"
  };

  /** Themes added in 5.0.1; their text colours are tuned to WCAG AA (4.5:1). */
  const NEW_501_THEMES = new Set(["flamingo", "kingfisher", "toucan", "peacock", "cockatiel"]);

  const THEMES = {
    "lark-dark": {
      schemaVersion: 1,
      id: "lark-dark",
      name: "Lark Dark",
      tagline: "Neutral charcoal surfaces with calm, clear syntax",
      author: "Lark",
      mode: "dark",
      tokens: {
        application: {
          windowBg: "#121418",
          toolbarBg: "#171A1F",
          statusBarBg: "#15181D",
          railBg: "#15181D",
          fgPrimary: "#E3E7EF",
          fgSecondary: "#A2ACBC",
          fgMuted: "#6C7688",
          border: "#262C36",
          borderSubtle: "#1F242D",
          accent: "#4EC4B4",
          accentHover: "#5FD3C3",
          accentInk: "#091715"
        },
        workspace: {
          sidebarBg: "#171A20",
          sidebarRowHover: "#1F242C",
          sidebarRowActive: "#252C36",
          tabStripBg: "#14171C",
          tabInactiveBg: "#14171C",
          tabActiveBg: "#1C2027",
          panelBg: "#16191E",
          panelHeaderBg: "#181C22",
          modalBg: "#1C2027",
          dropdownBg: "#1E222A",
          cardBg: "#181C23",
          scrollbarThumb: "#2F3744",
          scrollbarHover: "#434E60"
        },
        editor: {
          editorBg: "#1B1F26",
          editorFg: "#DCE2EC",
          gutterBg: "#1B1F26",
          gutterFg: "#5A6475",
          gutterActiveFg: "#A8B3C5",
          caret: "#5ED6C6",
          lineHighlight: "#222730",
          selectionBg: "#284452",
          selectionInactiveBg: "#243540",
          indentGuide: "#272D38",
          indentGuideActive: "#3E4A5C",
          whitespace: "#323A48",
          stickyBg: "#191D24",
          bracketMatchBg: "#2E4352",
          bracketMatchFg: "#8DE6DA",
          minimapBg: "#181C22",
          foldMarker: "#788498"
        },
        syntax: makeDarkSyntax(),
        interaction: {
          controlBg: "#20252E",
          controlHoverBg: "#282E39",
          controlActiveBg: "#2F3745",
          focusRing: "#4EC4B4"
        },
        diagnostics: DARK_DIAGNOSTICS,
        terminal: DARK_TERMINAL,
        git: DARK_GIT
      }
    },

    "lark-light": {
      schemaVersion: 1,
      id: "lark-light",
      name: "Lark Light",
      tagline: "Crisp white paper editor over quiet light slate surfaces",
      author: "Lark",
      mode: "light",
      tokens: {
        application: {
          windowBg: "#ECEEF2",
          toolbarBg: "#ECEEF2",
          statusBarBg: "#E6E9EE",
          railBg: "#E7EAEF",
          fgPrimary: "#1E242E",
          fgSecondary: "#4B5566",
          fgMuted: "#687385",
          border: "#D2D7E0",
          borderSubtle: "#E1E4EB",
          accent: "#1F6FEB",
          accentHover: "#185CC7",
          accentInk: "#FFFFFF"
        },
        workspace: {
          sidebarBg: "#F4F5F8",
          sidebarRowHover: "#EAEDF3",
          sidebarRowActive: "#DFE6F2",
          tabStripBg: "#EBECEF",
          tabInactiveBg: "#EBECEF",
          tabActiveBg: "#FFFFFF",
          panelBg: "#F5F6F9",
          panelHeaderBg: "#EEF0F4",
          modalBg: "#FFFFFF",
          dropdownBg: "#FFFFFF",
          cardBg: "#FFFFFF",
          scrollbarThumb: "#C8CED8",
          scrollbarHover: "#A8B0BE"
        },
        editor: {
          editorBg: "#FFFFFF",
          editorFg: "#1F242D",
          gutterBg: "#FFFFFF",
          gutterFg: "#8B95A5",
          gutterActiveFg: "#2B3442",
          caret: "#1F6FEB",
          lineHighlight: "#F3F6FA",
          selectionBg: "#D4E4FC",
          selectionInactiveBg: "#E4ECFA",
          indentGuide: "#E5E8EE",
          indentGuideActive: "#BDC7D6",
          whitespace: "#CBD2DD",
          stickyBg: "#FAFBFD",
          bracketMatchBg: "#DCE8FC",
          bracketMatchFg: "#1551A8",
          minimapBg: "#F7F8FA",
          foldMarker: "#788498"
        },
        syntax: makeLightSyntax(),
        interaction: {
          controlBg: "#FFFFFF",
          controlHoverBg: "#F2F4F8",
          controlActiveBg: "#E5E9F0",
          focusRing: "#1F6FEB"
        },
        diagnostics: LIGHT_DIAGNOSTICS,
        terminal: LIGHT_TERMINAL,
        git: LIGHT_GIT
      }
    },

    midnight: {
      schemaVersion: 1,
      id: "midnight",
      name: "Midnight",
      tagline: "Deep navy studio ink with cool sapphire focus",
      author: "Lark",
      mode: "dark",
      tokens: {
        application: {
          windowBg: "#0E121B",
          toolbarBg: "#121722",
          statusBarBg: "#101520",
          railBg: "#101520",
          fgPrimary: "#E2E8F5",
          fgSecondary: "#9BA7C0",
          fgMuted: "#64708B",
          border: "#212A3C",
          borderSubtle: "#1A2130",
          accent: "#5E9BFF",
          accentHover: "#75ABFF",
          accentInk: "#071326"
        },
        workspace: {
          sidebarBg: "#121723",
          sidebarRowHover: "#1A2131",
          sidebarRowActive: "#212B40",
          tabStripBg: "#0F141E",
          tabInactiveBg: "#0F141E",
          tabActiveBg: "#161D2C",
          panelBg: "#111622",
          panelHeaderBg: "#141A28",
          modalBg: "#161D2C",
          dropdownBg: "#192131",
          cardBg: "#141A27",
          scrollbarThumb: "#2B364E",
          scrollbarHover: "#3E4D6E"
        },
        editor: {
          editorBg: "#161D2C",
          editorFg: "#DCE3F2",
          gutterBg: "#161D2C",
          gutterFg: "#54607A",
          gutterActiveFg: "#A4B2CC",
          caret: "#70A8FF",
          lineHighlight: "#1C2538",
          selectionBg: "#263F68",
          selectionInactiveBg: "#21324F",
          indentGuide: "#222C42",
          indentGuideActive: "#3A4B6E",
          whitespace: "#2C3852",
          stickyBg: "#131A28",
          bracketMatchBg: "#284066",
          bracketMatchFg: "#9BC2FF",
          minimapBg: "#131926",
          foldMarker: "#7080A0"
        },
        syntax: makeDarkSyntax({
          keyword: "#C594F9",
          control: "#F07B9C",
          classType: "#F2C97D",
          interfaceType: "#5AD8C7",
          method: "#73B8FF",
          staticMethod: "#5AA8FF",
          string: "#8AD186",
          comment: "#687694",
          docComment: "#7B8BAD"
        }),
        interaction: {
          controlBg: "#1B2334",
          controlHoverBg: "#232D42",
          controlActiveBg: "#2A3650",
          focusRing: "#5E9BFF"
        },
        diagnostics: DARK_DIAGNOSTICS,
        terminal: Object.assign({}, DARK_TERMINAL, { bg: "#101520" }),
        git: DARK_GIT
      }
    },

    obsidian: {
      schemaVersion: 1,
      id: "obsidian",
      name: "Obsidian",
      tagline: "True OLED dark charcoal with razor-sharp contrast",
      author: "Lark",
      mode: "dark",
      tokens: {
        application: {
          windowBg: "#0B0C0F",
          toolbarBg: "#101216",
          statusBarBg: "#0E1014",
          railBg: "#0E1014",
          fgPrimary: "#ECEFF5",
          fgSecondary: "#9CA4B2",
          fgMuted: "#656E7D",
          border: "#20242C",
          borderSubtle: "#181B22",
          accent: "#48C2F0",
          accentHover: "#64CEF5",
          accentInk: "#05171F"
        },
        workspace: {
          sidebarBg: "#0F1115",
          sidebarRowHover: "#171A20",
          sidebarRowActive: "#1E222B",
          tabStripBg: "#0C0E12",
          tabInactiveBg: "#0C0E12",
          tabActiveBg: "#13161B",
          panelBg: "#0E1014",
          panelHeaderBg: "#111419",
          modalBg: "#15181E",
          dropdownBg: "#171A21",
          cardBg: "#12151A",
          scrollbarThumb: "#282D37",
          scrollbarHover: "#3B4250"
        },
        editor: {
          editorBg: "#13161B",
          editorFg: "#E4E8F0",
          gutterBg: "#13161B",
          gutterFg: "#525A68",
          gutterActiveFg: "#A4ADBC",
          caret: "#48C2F0",
          lineHighlight: "#1A1E25",
          selectionBg: "#1E4257",
          selectionInactiveBg: "#1C3240",
          indentGuide: "#20242C",
          indentGuideActive: "#363E4D",
          whitespace: "#2B313D",
          stickyBg: "#101318",
          bracketMatchBg: "#233F52",
          bracketMatchFg: "#8DE0FF",
          minimapBg: "#101317",
          foldMarker: "#717A8A"
        },
        syntax: makeDarkSyntax({
          keyword: "#D29BFF",
          control: "#F27996",
          modifier: "#EB9B66",
          classType: "#ECC67B",
          method: "#68BEFF",
          string: "#8BD47D",
          comment: "#687180",
          docComment: "#7A8496"
        }),
        interaction: {
          controlBg: "#181B22",
          controlHoverBg: "#20242D",
          controlActiveBg: "#282D38",
          focusRing: "#48C2F0"
        },
        diagnostics: DARK_DIAGNOSTICS,
        terminal: Object.assign({}, DARK_TERMINAL, { bg: "#0D0F13" }),
        git: DARK_GIT
      }
    },

    arctic: {
      schemaVersion: 1,
      id: "arctic",
      name: "Arctic",
      tagline: "Cool frost white surfaces with crisp cobalt & spruce",
      author: "Lark",
      mode: "light",
      tokens: {
        application: {
          windowBg: "#E6ECF3",
          toolbarBg: "#EAEFF6",
          statusBarBg: "#E1E8F0",
          railBg: "#E3EAF2",
          fgPrimary: "#182230",
          fgSecondary: "#45556A",
          fgMuted: "#627389",
          border: "#C9D4E2",
          borderSubtle: "#DCE4EE",
          accent: "#1364A8",
          accentHover: "#0E528B",
          accentInk: "#FFFFFF"
        },
        workspace: {
          sidebarBg: "#F1F5FA",
          sidebarRowHover: "#E5ECF5",
          sidebarRowActive: "#D6E3F3",
          tabStripBg: "#E8EEF5",
          tabInactiveBg: "#E8EEF5",
          tabActiveBg: "#FAFCFF",
          panelBg: "#F2F6FB",
          panelHeaderBg: "#EBF0F7",
          modalBg: "#FFFFFF",
          dropdownBg: "#FFFFFF",
          cardBg: "#FAFBFD",
          scrollbarThumb: "#BFCAD8",
          scrollbarHover: "#9BA9BC"
        },
        editor: {
          editorBg: "#FAFCFF",
          editorFg: "#192330",
          gutterBg: "#FAFCFF",
          gutterFg: "#8090A6",
          gutterActiveFg: "#213044",
          caret: "#1364A8",
          lineHighlight: "#EFF4FA",
          selectionBg: "#CCE0F7",
          selectionInactiveBg: "#DFECF9",
          indentGuide: "#E0E8F2",
          indentGuideActive: "#B0C2D9",
          whitespace: "#C3D0E0",
          stickyBg: "#F4F8FD",
          bracketMatchBg: "#D4E5FA",
          bracketMatchFg: "#0E528B",
          minimapBg: "#F2F6FB",
          foldMarker: "#6D7E96"
        },
        syntax: makeLightSyntax({
          keyword: "#6935A8",
          control: "#AE2355",
          classType: "#8A5404",
          interfaceType: "#0B6E75",
          method: "#1358A6",
          string: "#156B45",
          comment: "#5E6E82",
          docComment: "#4F5F73"
        }),
        interaction: {
          controlBg: "#FAFCFF",
          controlHoverBg: "#EDF2F8",
          controlActiveBg: "#DFE8F3",
          focusRing: "#1364A8"
        },
        diagnostics: LIGHT_DIAGNOSTICS,
        terminal: Object.assign({}, LIGHT_TERMINAL, { bg: "#F4F8FC" }),
        git: LIGHT_GIT
      }
    },

    ember: {
      schemaVersion: 1,
      id: "ember",
      name: "Ember",
      tagline: "Warm espresso slate with copper & amber syntax accents",
      author: "Lark",
      mode: "dark",
      tokens: {
        application: {
          windowBg: "#151211",
          toolbarBg: "#1A1615",
          statusBarBg: "#181413",
          railBg: "#171413",
          fgPrimary: "#ECE5DF",
          fgSecondary: "#AFA39A",
          fgMuted: "#796E66",
          border: "#2C2522",
          borderSubtle: "#221D1B",
          accent: "#E38554",
          accentHover: "#EE986B",
          accentInk: "#1B0D05"
        },
        workspace: {
          sidebarBg: "#1A1615",
          sidebarRowHover: "#241F1D",
          sidebarRowActive: "#2D2624",
          tabStripBg: "#171312",
          tabInactiveBg: "#171312",
          tabActiveBg: "#1F1B19",
          panelBg: "#181514",
          panelHeaderBg: "#1C1817",
          modalBg: "#201C1A",
          dropdownBg: "#221D1B",
          cardBg: "#1D1917",
          scrollbarThumb: "#38302C",
          scrollbarHover: "#4E433E"
        },
        editor: {
          editorBg: "#1F1B19",
          editorFg: "#E7DFD8",
          gutterBg: "#1F1B19",
          gutterFg: "#6C6058",
          gutterActiveFg: "#BCAE9F",
          caret: "#EE9464",
          lineHighlight: "#26211E",
          selectionBg: "#493228",
          selectionInactiveBg: "#372720",
          indentGuide: "#2C2623",
          indentGuideActive: "#4A3F3A",
          whitespace: "#39312D",
          stickyBg: "#1C1816",
          bracketMatchBg: "#47352B",
          bracketMatchFg: "#F5B48E",
          minimapBg: "#1B1715",
          foldMarker: "#8A7B71"
        },
        syntax: makeDarkSyntax({
          keyword: "#D595D8",
          control: "#EC7A84",
          modifier: "#E8A260",
          classType: "#ECC67B",
          interfaceType: "#66CEB8",
          method: "#7BB8EE",
          staticMethod: "#63A6E2",
          field: "#EA8877",
          string: "#A6CC74",
          comment: "#7E726A",
          docComment: "#91847A"
        }),
        interaction: {
          controlBg: "#25201D",
          controlHoverBg: "#2E2724",
          controlActiveBg: "#382F2B",
          focusRing: "#E38554"
        },
        diagnostics: DARK_DIAGNOSTICS,
        terminal: Object.assign({}, DARK_TERMINAL, { bg: "#171413" }),
        git: DARK_GIT
      }
    },

    aurora: {
      schemaVersion: 1,
      id: "aurora",
      name: "Aurora",
      tagline: "Nordic twilight slate with glacial teal and sage hues",
      author: "Lark",
      mode: "dark",
      tokens: {
        application: {
          windowBg: "#151920",
          toolbarBg: "#191E26",
          statusBarBg: "#171C24",
          railBg: "#171C24",
          fgPrimary: "#E2E8F0",
          fgSecondary: "#9AA7B8",
          fgMuted: "#687689",
          border: "#262E3B",
          borderSubtle: "#1F2631",
          accent: "#65C6BA",
          accentHover: "#7BD4C9",
          accentInk: "#071B18"
        },
        workspace: {
          sidebarBg: "#191F27",
          sidebarRowHover: "#212934",
          sidebarRowActive: "#283240",
          tabStripBg: "#161B23",
          tabInactiveBg: "#161B23",
          tabActiveBg: "#1E252F",
          panelBg: "#181D25",
          panelHeaderBg: "#1B212A",
          modalBg: "#1E252F",
          dropdownBg: "#202732",
          cardBg: "#1B212A",
          scrollbarThumb: "#313B4B",
          scrollbarHover: "#455368"
        },
        editor: {
          editorBg: "#1E242E",
          editorFg: "#DCE3EC",
          gutterBg: "#1E242E",
          gutterFg: "#5B687A",
          gutterActiveFg: "#A8B6C8",
          caret: "#6AD0C4",
          lineHighlight: "#242B37",
          selectionBg: "#2A4652",
          selectionInactiveBg: "#253944",
          indentGuide: "#28313F",
          indentGuideActive: "#404E63",
          whitespace: "#333E50",
          stickyBg: "#1B212B",
          bracketMatchBg: "#2E4856",
          bracketMatchFg: "#93E6DB",
          minimapBg: "#1A2029",
          foldMarker: "#758599"
        },
        syntax: makeDarkSyntax({
          keyword: "#B79AE6",
          control: "#DC8298",
          classType: "#E8C782",
          interfaceType: "#6CD4C4",
          method: "#74B8EE",
          string: "#9BCC82",
          comment: "#6D7C90",
          docComment: "#7E8FA6"
        }),
        interaction: {
          controlBg: "#232A36",
          controlHoverBg: "#2B3341",
          controlActiveBg: "#333D4E",
          focusRing: "#65C6BA"
        },
        diagnostics: DARK_DIAGNOSTICS,
        terminal: Object.assign({}, DARK_TERMINAL, { bg: "#171C24" }),
        git: DARK_GIT
      }
    },

    graphite: {
      schemaVersion: 1,
      id: "graphite",
      name: "Graphite",
      tagline: "Matte monochrome carbon with restrained color hierarchy",
      author: "Lark",
      mode: "dark",
      tokens: {
        application: {
          windowBg: "#161719",
          toolbarBg: "#1B1D20",
          statusBarBg: "#191B1E",
          railBg: "#181A1D",
          fgPrimary: "#E5E7EB",
          fgSecondary: "#A0A5AE",
          fgMuted: "#6E747E",
          border: "#2A2D32",
          borderSubtle: "#22252A",
          accent: "#82A6CC",
          accentHover: "#97B8DA",
          accentInk: "#0C151E"
        },
        workspace: {
          sidebarBg: "#1B1D20",
          sidebarRowHover: "#24272B",
          sidebarRowActive: "#2B2F34",
          tabStripBg: "#181A1C",
          tabInactiveBg: "#181A1C",
          tabActiveBg: "#212327",
          panelBg: "#1A1C1F",
          panelHeaderBg: "#1E2024",
          modalBg: "#212327",
          dropdownBg: "#24272C",
          cardBg: "#1E2024",
          scrollbarThumb: "#34383F",
          scrollbarHover: "#4B5059"
        },
        editor: {
          editorBg: "#202226",
          editorFg: "#DFE2E7",
          gutterBg: "#202226",
          gutterFg: "#616670",
          gutterActiveFg: "#B2B7C0",
          caret: "#8CB0D6",
          lineHighlight: "#272A2F",
          selectionBg: "#314357",
          selectionInactiveBg: "#2B3744",
          indentGuide: "#2B2E34",
          indentGuideActive: "#454A54",
          whitespace: "#373B42",
          stickyBg: "#1D1F23",
          bracketMatchBg: "#344659",
          bracketMatchFg: "#B0CFF0",
          minimapBg: "#1D1F23",
          foldMarker: "#7E848F"
        },
        syntax: makeDarkSyntax({
          keyword: "#C2A1DC",
          control: "#D68A98",
          modifier: "#D89E74",
          primitive: "#68B4BE",
          classType: "#DFBF84",
          interfaceType: "#6CC6B8",
          method: "#7FB0E0",
          staticMethod: "#689FD6",
          field: "#D88989",
          string: "#9AC284",
          comment: "#727882",
          docComment: "#838B96"
        }),
        interaction: {
          controlBg: "#25282D",
          controlHoverBg: "#2D3137",
          controlActiveBg: "#363B42",
          focusRing: "#82A6CC"
        },
        diagnostics: DARK_DIAGNOSTICS,
        terminal: Object.assign({}, DARK_TERMINAL, { bg: "#181A1D" }),
        git: DARK_GIT
      }
    },

    flamingo: {
      schemaVersion: 1,
      id: "flamingo",
      name: "Flamingo",
      tagline: "Deep berry plum surfaces with bright flamingo-pink accents",
      author: "Lark",
      mode: "dark",
      tokens: {
        application: {
          windowBg: "#1A1218",
          toolbarBg: "#21161E",
          statusBarBg: "#1E141B",
          railBg: "#1D141B",
          fgPrimary: "#F6E6EF",
          fgSecondary: "#C9A9BB",
          fgMuted: "#B498AA",
          border: "#3A2533",
          borderSubtle: "#2B1C26",
          accent: "#FF6FAE",
          accentHover: "#FF8BBF",
          accentInk: "#2A0616"
        },
        workspace: {
          sidebarBg: "#21161E",
          sidebarRowHover: "#2C1D28",
          sidebarRowActive: "#3A2333",
          tabStripBg: "#1C131A",
          tabInactiveBg: "#1C131A",
          tabActiveBg: "#271A24",
          panelBg: "#1F151D",
          panelHeaderBg: "#241822",
          modalBg: "#291B26",
          dropdownBg: "#2C1D29",
          cardBg: "#251922",
          scrollbarThumb: "#47303F",
          scrollbarHover: "#62445A"
        },
        editor: {
          editorBg: "#251923",
          editorFg: "#F3E3EC",
          gutterBg: "#251923",
          gutterFg: "#96818F",
          gutterActiveFg: "#D7B6C9",
          caret: "#FF7BB5",
          lineHighlight: "#2E1F2B",
          selectionBg: "#5A2C48",
          selectionInactiveBg: "#43243A",
          indentGuide: "#35242F",
          indentGuideActive: "#5A3E50",
          whitespace: "#46303F",
          stickyBg: "#221720",
          bracketMatchBg: "#5C2B49",
          bracketMatchFg: "#FFB3D6",
          minimapBg: "#211620",
          foldMarker: "#A27F95"
        },
        syntax: makeDarkSyntax({
          keyword: "#FF7EB9",
          control: "#FF8FA3",
          modifier: "#F2A0D0",
          primitive: "#7FD8E0",
          type: "#FFC58A",
          classType: "#FFC58A",
          interfaceType: "#8FE3CF",
          annotation: "#E7A8FF",
          constructor: "#A9B8FF",
          method: "#9CC4FF",
          staticMethod: "#86B2FF",
          field: "#FF9B9B",
          parameter: "#F7C38E",
          localVar: "#EADCE5",
          string: "#B6E38C",
          number: "#FFB36B",
          comment: "#A28397",
          docComment: "#AC8CA1",
          bracket1: "#FFC58A",
          bracket2: "#FF7EB9",
          bracket3: "#9CC4FF",
          bracket4: "#8FE3CF",
          bracket5: "#B6E38C",
          bracket6: "#E7A8FF"
        }),
        interaction: {
          controlBg: "#2D1E2A",
          controlHoverBg: "#382635",
          controlActiveBg: "#452E41",
          focusRing: "#FF6FAE"
        },
        diagnostics: DARK_DIAGNOSTICS,
        terminal: Object.assign({}, DARK_TERMINAL, { bg: "#1D141B", fg: "#F3E3EC", cursor: "#FF7BB5", magenta: "#FF7EB9", brightMagenta: "#FF9FCB" }),
        git: Object.assign({}, DARK_GIT, { modified: "#7BB6F5", deleted: "#E7A2A7", ignored: "#ADB5BB", renamed: "#CFA2EA", conflict: "#E8A563" })
      }
    },

    kingfisher: {
      schemaVersion: 1,
      id: "kingfisher",
      name: "Kingfisher",
      tagline: "Deep river navy with electric blue and kingfisher orange",
      author: "Lark",
      mode: "dark",
      tokens: {
        application: {
          windowBg: "#0D1626",
          toolbarBg: "#111C2F",
          statusBarBg: "#0F192B",
          railBg: "#0F192A",
          fgPrimary: "#E4EEFB",
          fgSecondary: "#9DB3D1",
          fgMuted: "#97A7BE",
          border: "#1F3150",
          borderSubtle: "#17253D",
          accent: "#43ABFF",
          accentHover: "#63BAFF",
          accentInk: "#04162B"
        },
        workspace: {
          sidebarBg: "#111C2F",
          sidebarRowHover: "#18263E",
          sidebarRowActive: "#1F3252",
          tabStripBg: "#0E1829",
          tabInactiveBg: "#0E1829",
          tabActiveBg: "#142238",
          panelBg: "#101A2C",
          panelHeaderBg: "#132035",
          modalBg: "#16243B",
          dropdownBg: "#18273F",
          cardBg: "#142137",
          scrollbarThumb: "#263B5E",
          scrollbarHover: "#36507B"
        },
        editor: {
          editorBg: "#132036",
          editorFg: "#E0EBF9",
          gutterBg: "#132036",
          gutterFg: "#778AA2",
          gutterActiveFg: "#A9C0E0",
          caret: "#FF9A3C",
          lineHighlight: "#18283F",
          selectionBg: "#1E4570",
          selectionInactiveBg: "#1A3655",
          indentGuide: "#1C2D47",
          indentGuideActive: "#33496C",
          whitespace: "#263955",
          stickyBg: "#111D31",
          bracketMatchBg: "#24476F",
          bracketMatchFg: "#9FD3FF",
          minimapBg: "#111D31",
          foldMarker: "#7890B2"
        },
        syntax: makeDarkSyntax({
          keyword: "#FF9A3C",
          control: "#FF7A6B",
          modifier: "#FFB46B",
          primitive: "#4FD6E8",
          type: "#FFD36B",
          classType: "#FFD36B",
          interfaceType: "#5CE0C6",
          annotation: "#C9A2FF",
          constructor: "#7CC4FF",
          method: "#63B7FF",
          staticMethod: "#4FA6F5",
          field: "#FF8E8E",
          parameter: "#F5C58A",
          localVar: "#DCE7F6",
          string: "#9EE07A",
          number: "#FFB870",
          comment: "#8090B0",
          docComment: "#8698B6",
          bracket1: "#FFD36B",
          bracket2: "#FF9A3C",
          bracket3: "#63B7FF",
          bracket4: "#5CE0C6",
          bracket5: "#9EE07A",
          bracket6: "#C9A2FF"
        }),
        interaction: {
          controlBg: "#172741",
          controlHoverBg: "#1D304E",
          controlActiveBg: "#243A5D",
          focusRing: "#3FA9FF"
        },
        diagnostics: DARK_DIAGNOSTICS,
        terminal: Object.assign({}, DARK_TERMINAL, { bg: "#0F192A", fg: "#E0EBF9", cursor: "#FF9A3C", blue: "#3FA9FF", brightBlue: "#7CC4FF" }),
        git: Object.assign({}, DARK_GIT, { added: "#7DCA89", modified: "#8EBEF5", deleted: "#E7A8AD", untracked: "#74C9B9", ignored: "#B5B9BF", renamed: "#D3AAEA", conflict: "#E8AD6F" })
      }
    },

    toucan: {
      schemaVersion: 1,
      id: "toucan",
      name: "Toucan",
      tagline: "Rainforest green-black with tropical mango and lime",
      author: "Lark",
      mode: "dark",
      tokens: {
        application: {
          windowBg: "#0F1712",
          toolbarBg: "#131D17",
          statusBarBg: "#121B15",
          railBg: "#121A15",
          fgPrimary: "#EAF3E6",
          fgSecondary: "#A7BCA6",
          fgMuted: "#9AAC9A",
          border: "#23362A",
          borderSubtle: "#1A291F",
          accent: "#FFA63D",
          accentHover: "#FFB75F",
          accentInk: "#2A1500"
        },
        workspace: {
          sidebarBg: "#131D17",
          sidebarRowHover: "#1A281F",
          sidebarRowActive: "#22352A",
          tabStripBg: "#101914",
          tabInactiveBg: "#101914",
          tabActiveBg: "#16231B",
          panelBg: "#121C16",
          panelHeaderBg: "#15211A",
          modalBg: "#18261D",
          dropdownBg: "#1A2920",
          cardBg: "#16231B",
          scrollbarThumb: "#2A4033",
          scrollbarHover: "#3B5847"
        },
        editor: {
          editorBg: "#16221B",
          editorFg: "#E5EFE1",
          gutterBg: "#16221B",
          gutterFg: "#7A8D7D",
          gutterActiveFg: "#B0C6AC",
          caret: "#FFB240",
          lineHighlight: "#1B2A21",
          selectionBg: "#32502E",
          selectionInactiveBg: "#2A3F29",
          indentGuide: "#203126",
          indentGuideActive: "#38513F",
          whitespace: "#2B3F31",
          stickyBg: "#14201A",
          bracketMatchBg: "#3D5A2E",
          bracketMatchFg: "#D8F59A",
          minimapBg: "#14201A",
          foldMarker: "#82A083"
        },
        syntax: makeDarkSyntax({
          keyword: "#FFA63D",
          control: "#FF7B6B",
          modifier: "#FFC15E",
          primitive: "#56D8C8",
          type: "#F5E26B",
          classType: "#F5E26B",
          interfaceType: "#62E0B4",
          annotation: "#E3A6F0",
          constructor: "#84C8FF",
          method: "#7EC2FF",
          staticMethod: "#69B2F5",
          field: "#FF9C8A",
          parameter: "#F2C98E",
          localVar: "#DFEADB",
          string: "#C5EB6B",
          number: "#FFBE6E",
          comment: "#7F967E",
          docComment: "#8DA48B",
          bracket1: "#F5E26B",
          bracket2: "#FFA63D",
          bracket3: "#7EC2FF",
          bracket4: "#62E0B4",
          bracket5: "#C5EB6B",
          bracket6: "#E3A6F0"
        }),
        interaction: {
          controlBg: "#1A2A20",
          controlHoverBg: "#213427",
          controlActiveBg: "#284030",
          focusRing: "#FFA63D"
        },
        diagnostics: DARK_DIAGNOSTICS,
        terminal: Object.assign({}, DARK_TERMINAL, { bg: "#121A15", fg: "#E5EFE1", cursor: "#FFB240", yellow: "#F5E26B", green: "#C5EB6B" }),
        git: Object.assign({}, DARK_GIT, { added: "#83CC8D", modified: "#90BFF5", deleted: "#E7ACB1", untracked: "#7ACBBB", ignored: "#B8BCC2", renamed: "#D4ACEA", conflict: "#E8AF72" })
      }
    },

    peacock: {
      schemaVersion: 1,
      id: "peacock",
      name: "Peacock",
      tagline: "Jewel-tone teal and sapphire with violet and gold plumage",
      author: "Lark",
      mode: "dark",
      tokens: {
        application: {
          windowBg: "#0D1719",
          toolbarBg: "#111D20",
          statusBarBg: "#101B1E",
          railBg: "#101B1D",
          fgPrimary: "#E3F3F1",
          fgSecondary: "#9DBDBA",
          fgMuted: "#96AFAC",
          border: "#1F3A3D",
          borderSubtle: "#172C2E",
          accent: "#2FD3BE",
          accentHover: "#52E0CE",
          accentInk: "#032420"
        },
        workspace: {
          sidebarBg: "#111D20",
          sidebarRowHover: "#172A2D",
          sidebarRowActive: "#1E373B",
          tabStripBg: "#0E191B",
          tabInactiveBg: "#0E191B",
          tabActiveBg: "#142427",
          panelBg: "#101C1E",
          panelHeaderBg: "#132124",
          modalBg: "#16272A",
          dropdownBg: "#182A2D",
          cardBg: "#142427",
          scrollbarThumb: "#264346",
          scrollbarHover: "#355D61"
        },
        editor: {
          editorBg: "#132326",
          editorFg: "#DFF0EE",
          gutterBg: "#132326",
          gutterFg: "#738E90",
          gutterActiveFg: "#A6C8C5",
          caret: "#F2C14E",
          lineHighlight: "#182B2E",
          selectionBg: "#1F4D55",
          selectionInactiveBg: "#1B3D43",
          indentGuide: "#1C3235",
          indentGuideActive: "#34555A",
          whitespace: "#27434A",
          stickyBg: "#112023",
          bracketMatchBg: "#264F5A",
          bracketMatchFg: "#9FF0E4",
          minimapBg: "#112023",
          foldMarker: "#76999A"
        },
        syntax: makeDarkSyntax({
          keyword: "#B794FF",
          control: "#F08BC8",
          modifier: "#F2C14E",
          primitive: "#4FD8E8",
          type: "#F2C14E",
          classType: "#F2C14E",
          interfaceType: "#3FE0C5",
          annotation: "#D7A2FF",
          constructor: "#79B8FF",
          method: "#6FB3FF",
          staticMethod: "#5AA3F2",
          field: "#FF9AA8",
          parameter: "#EDC98B",
          localVar: "#D9ECEA",
          string: "#8EE3A0",
          number: "#FFB774",
          comment: "#789896",
          docComment: "#81A3A0",
          bracket1: "#F2C14E",
          bracket2: "#B794FF",
          bracket3: "#6FB3FF",
          bracket4: "#3FE0C5",
          bracket5: "#8EE3A0",
          bracket6: "#F08BC8"
        }),
        interaction: {
          controlBg: "#172B2E",
          controlHoverBg: "#1D3539",
          controlActiveBg: "#244146",
          focusRing: "#2FD3BE"
        },
        diagnostics: DARK_DIAGNOSTICS,
        terminal: Object.assign({}, DARK_TERMINAL, { bg: "#101B1D", fg: "#DFF0EE", cursor: "#F2C14E", cyan: "#3FE0C5", magenta: "#B794FF" }),
        git: Object.assign({}, DARK_GIT, { added: "#87CE91", modified: "#94C1F5", deleted: "#E7AEB3", untracked: "#80CDBD", ignored: "#BABEC4", renamed: "#D6B0EA", conflict: "#E8B175" })
      }
    },

    cockatiel: {
      schemaVersion: 1,
      id: "cockatiel",
      name: "Cockatiel",
      tagline: "Sunny buttercream light with coral cheeks and bright syntax",
      author: "Lark",
      mode: "light",
      tokens: {
        application: {
          windowBg: "#F7EED9",
          toolbarBg: "#F7EED9",
          statusBarBg: "#F2E6CC",
          railBg: "#F3E8CF",
          fgPrimary: "#2B2317",
          fgSecondary: "#5C4E37",
          fgMuted: "#726249",
          border: "#E2D3B2",
          borderSubtle: "#ECE0C5",
          accent: "#B23D0C",
          accentHover: "#A8370A",
          accentInk: "#FFFFFF"
        },
        workspace: {
          sidebarBg: "#FBF4E4",
          sidebarRowHover: "#F5EAD2",
          sidebarRowActive: "#FCDCC7",
          tabStripBg: "#F4EAD3",
          tabInactiveBg: "#F4EAD3",
          tabActiveBg: "#FFFCF5",
          panelBg: "#FBF5E7",
          panelHeaderBg: "#F6EDD8",
          modalBg: "#FFFCF5",
          dropdownBg: "#FFFCF5",
          cardBg: "#FFFCF5",
          scrollbarThumb: "#DCCBA6",
          scrollbarHover: "#C3AF86"
        },
        editor: {
          editorBg: "#FFFCF5",
          editorFg: "#2A2216",
          gutterBg: "#FFFCF5",
          gutterFg: "#7F7258",
          gutterActiveFg: "#4A3D28",
          caret: "#D9480F",
          lineHighlight: "#FBF3E2",
          selectionBg: "#FFE0B8",
          selectionInactiveBg: "#FBEBD2",
          indentGuide: "#F0E6D0",
          indentGuideActive: "#D9C7A1",
          whitespace: "#E3D5B8",
          stickyBg: "#FFF8EA",
          bracketMatchBg: "#FFE3C4",
          bracketMatchFg: "#A8370A",
          minimapBg: "#FDF8EC",
          foldMarker: "#8C7A5A"
        },
        syntax: makeLightSyntax({
          keyword: "#B42F7E",
          control: "#C0262D",
          modifier: "#A84A00",
          primitive: "#00738A",
          type: "#8A5A00",
          classType: "#8A5A00",
          interfaceType: "#007A62",
          annotation: "#8A3FC0",
          constructor: "#1C58C9",
          method: "#1B5FD1",
          staticMethod: "#164CAB",
          field: "#C2410C",
          parameter: "#8F4A10",
          localVar: "#2A2216",
          string: "#2E7D16",
          number: "#B34700",
          comment: "#7A6A50",
          docComment: "#6A5A40",
          bracket1: "#8A5A00",
          bracket2: "#B42F7E",
          bracket3: "#1B5FD1",
          bracket4: "#007A62",
          bracket5: "#2E7D16",
          bracket6: "#C0262D"
        }),
        interaction: {
          controlBg: "#FFFCF5",
          controlHoverBg: "#F8EFDC",
          controlActiveBg: "#F0E3C8",
          focusRing: "#C2410C"
        },
        diagnostics: LIGHT_DIAGNOSTICS,
        terminal: Object.assign({}, LIGHT_TERMINAL, { bg: "#FFF9EC", fg: "#2A2216", cursor: "#C9440F", white: "#687179" }),
        git: Object.assign({}, LIGHT_GIT, { added: "#19662B", modified: "#1152BB", deleted: "#AC1925", untracked: "#0E6459", ignored: "#555B61", renamed: "#6A42B3", conflict: "#943F00" })
      }
    }

  };

  function migrateThemeId(raw) {
    if (!raw || typeof raw !== "string") return "lark-dark";
    const low = raw.trim().toLowerCase();
    if (low === "custom") return "custom";
    return LEGACY_MIGRATIONS[low] || "lark-dark";
  }

  function sanitizeHex(raw) {
    if (typeof raw !== "string") return null;
    const s = raw.trim();
    if (!/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(s)) return null;
    if (s.length === 4) {
      return ("#" + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]).toUpperCase();
    }
    return s.toUpperCase();
  }

  function parseRgb(hex) {
    const clean = sanitizeHex(hex);
    if (!clean) return null;
    return [
      parseInt(clean.slice(1, 3), 16),
      parseInt(clean.slice(3, 5), 16),
      parseInt(clean.slice(5, 7), 16)
    ];
  }

  function relLuminance(rgb) {
    const ch = (v) => {
      const s = v / 255;
      return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * ch(rgb[0]) + 0.7152 * ch(rgb[1]) + 0.0722 * ch(rgb[2]);
  }

  function contrastRatio(hexA, hexB) {
    const a = parseRgb(hexA);
    const b = parseRgb(hexB);
    if (!a || !b) return 1;
    const la = relLuminance(a);
    const lb = relLuminance(b);
    const hi = Math.max(la, lb);
    const lo = Math.min(la, lb);
    return (hi + 0.05) / (lo + 0.05);
  }

  function pickInk(bgHex) {
    return contrastRatio(bgHex, "#0B1117") >= contrastRatio(bgHex, "#FFFFFF")
      ? "#0B1117"
      : "#FFFFFF";
  }

  function adjustHex(hex, amount) {
    const rgb = parseRgb(hex);
    if (!rgb) return hex;
    const clamp = (n) => Math.max(0, Math.min(255, Math.round(n)));
    const next = rgb.map((v) => clamp(v + amount));
    return "#" + next.map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
  }

  function isUnsafeString(str) {
    if (typeof str !== "string") return false;
    const low = str.toLowerCase();
    return low.includes("<") || low.includes(">") || low.includes(";") ||
      low.includes("url(") || low.includes("javascript:") ||
      low.includes("data:") || low.includes("expression(");
  }

  function cloneDeep(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function validateCustomTheme(rawInput) {
    let parsed = rawInput;
    if (typeof rawInput === "string") {
      if (rawInput.length > 65536) return { ok: false, error: "Custom theme JSON exceeds 64 KB." };
      if (isUnsafeString(rawInput)) return { ok: false, error: "Custom theme rejected unsafe CSS/HTML/URL payload." };
      try {
        parsed = JSON.parse(rawInput);
      } catch (_) {
        return { ok: false, error: "Invalid JSON syntax in custom theme." };
      }
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, error: "Custom theme must be a JSON object." };
    }
    const name = String(parsed.name || "").trim();
    if (!name || name.length > 48 || isUnsafeString(name)) {
      return { ok: false, error: "Theme 'name' must be 1..48 safe characters." };
    }
    const author = String(parsed.author || "Custom").trim();
    if (author.length > 64 || isUnsafeString(author)) {
      return { ok: false, error: "Theme 'author' exceeds limit or contains unsafe characters." };
    }
    const schemaVersion = parsed.schemaVersion == null ? 1 : Number(parsed.schemaVersion);
    if (schemaVersion !== 1) {
      return { ok: false, error: "Unsupported theme schemaVersion; expected 1." };
    }
    const mode = String(parsed.mode || "dark").trim().toLowerCase();
    if (mode !== "light" && mode !== "dark") {
      return { ok: false, error: "Theme 'mode' must be 'light' or 'dark'." };
    }
    if (!parsed.tokens || typeof parsed.tokens !== "object" || Array.isArray(parsed.tokens)) {
      return { ok: false, error: "Theme requires a 'tokens' object." };
    }

    const base = cloneDeep(mode === "light" ? THEMES["lark-light"] : THEMES["lark-dark"]);
    const sections = ["application", "workspace", "editor", "syntax", "interaction", "diagnostics", "terminal", "git"];
    for (const sec of sections) {
      const incomingSec = parsed.tokens[sec];
      if (!incomingSec) continue;
      if (typeof incomingSec !== "object" || Array.isArray(incomingSec)) {
        return { ok: false, error: "Section '" + sec + "' must be an object." };
      }
      for (const [key, val] of Object.entries(incomingSec)) {
        const cleanHex = sanitizeHex(val);
        if (!cleanHex) {
          return { ok: false, error: "Token '" + sec + "." + key + "' must be a valid hex color." };
        }
        base.tokens[sec][key] = cleanHex;
      }
    }

    const warnings = [];
    const edRatio = contrastRatio(base.tokens.editor.editorFg, base.tokens.editor.editorBg);
    if (edRatio < 4.5) {
      warnings.push("Low editor text contrast (" + edRatio.toFixed(2) + ":1; recommended >= 4.5:1).");
    }
    if (!parsed.tokens.application || !parsed.tokens.application.accentInk) {
      base.tokens.application.accentInk = pickInk(base.tokens.application.accent);
    }

    return {
      ok: true,
      warnings,
      theme: {
        schemaVersion: 1,
        id: "custom",
        name,
        tagline: String(parsed.tagline || "Imported custom Chromatic theme").slice(0, 80),
        author,
        mode,
        tokens: base.tokens
      }
    };
  }

  function resolveTheme(opts) {
    const o = opts || {};
    let uiId = migrateThemeId(o.theme || "lark-dark");
    if (o.themeSync === "system" && typeof window !== "undefined" && window.matchMedia) {
      const sysDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
      uiId = migrateThemeId(sysDark ? (o.darkThemePref || "lark-dark") : (o.lightThemePref || "lark-light"));
    }

    let uiTheme = THEMES["lark-dark"];
    if (uiId === "custom" && o.customThemeJson) {
      const checked = validateCustomTheme(o.customThemeJson);
      if (checked.ok) uiTheme = checked.theme;
      else uiId = "lark-dark";
    } else {
      uiTheme = THEMES[uiId] || THEMES["lark-dark"];
    }

    const resolved = cloneDeep(uiTheme);
    resolved.id = uiId;

    // Optional independent syntax theme override
    const synPref = o.syntaxTheme && o.syntaxTheme !== "match" ? migrateThemeId(o.syntaxTheme) : null;
    if (synPref && THEMES[synPref]) {
      resolved.tokens.syntax = cloneDeep(THEMES[synPref].tokens.syntax);
      // Preserve editor background readability when pairing mismatched polarity?
      // Users explicitly requested decoupling UI & syntax; syntax token foregrounds apply cleanly,
      // and we keep editorBg/fg crisp from UI theme unless custom requested.
      resolved.syntaxThemeId = synPref;
    } else {
      resolved.syntaxThemeId = "match";
    }

    // Optional independent accent override
    const acc = String(o.accentColor || "match").trim();
    let accentHex = null;
    if (acc && acc !== "match") {
      const low = acc.toLowerCase();
      if (ACCENT_PRESETS[low] && ACCENT_PRESETS[low].hex) accentHex = ACCENT_PRESETS[low].hex;
      else accentHex = sanitizeHex(acc);
    }
    if (accentHex) {
      resolved.tokens.application.accent = accentHex;
      resolved.tokens.application.accentHover = adjustHex(accentHex, resolved.mode === "light" ? -16 : 16);
      resolved.tokens.application.accentInk = pickInk(accentHex);
      resolved.tokens.interaction.focusRing = accentHex;
      resolved.tokens.editor.caret = accentHex;
    }

    return resolved;
  }

  function themeToCssVars(resolved) {
    const t = resolved.tokens;
    const a = t.application;
    const w = t.workspace;
    const e = t.editor;
    const s = t.syntax;
    const i = t.interaction;
    const d = t.diagnostics;
    const tm = t.terminal;
    const g = t.git;
    return {
      // Canonical + legacy surface aliases (zero whole-app color cast!)
      "--bg": a.windowBg,
      "--bg-deep": a.railBg,
      "--bg-elev": w.cardBg,
      "--bg-sunken": e.editorBg,
      "--text": a.fgPrimary,
      "--ink": a.fgPrimary,
      "--ink-2": a.fgSecondary,
      "--fg-muted": a.fgMuted,
      "--muted": a.fgSecondary,
      "--faint": a.fgMuted,
      // 5.0.1: the five new themes keep placeholders at full strength so they meet WCAG AA.
      "--placeholder-opacity": NEW_501_THEMES.has(resolved.id) ? "1" : ".7",
      "--select": e.selectionBg,
      "--green": g.added,
      "--red": d.errorFg,
      "--shadow": resolved.mode === "light"
        ? "0 10px 28px rgba(15, 23, 42, 0.12)"
        : "0 14px 34px rgba(0, 0, 0, 0.48)",
      "--surface": w.sidebarBg,
      "--surface-2": i.controlBg,
      "--surface-hover": i.controlHoverBg,
      "--surface-rail": a.railBg,
      "--surface-topbar": a.toolbarBg,
      "--surface-statusbar": a.statusBarBg,
      "--surface-sidebar": w.sidebarBg,
      "--surface-tabbar": w.tabStripBg,
      "--surface-editor": e.editorBg,
      "--surface-panel": w.panelBg,
      "--surface-modal": w.modalBg,
      "--surface-control": i.controlBg,
      "--surface-control-hover": i.controlHoverBg,
      "--surface-active-row": w.sidebarRowActive,
      "--surface-row-hover": w.sidebarRowHover,
      "--surface-tab-active": w.tabActiveBg,
      "--surface-tab-inactive": w.tabInactiveBg,
      "--surface-card": w.cardBg,
      "--surface-dropdown": w.dropdownBg,

      "--border-subtle": a.borderSubtle,
      "--hover": w.sidebarRowHover,
      "--active-row": w.sidebarRowActive,
      "--scrollbar-thumb": w.scrollbarThumb,
      "--scrollbar-hover": w.scrollbarHover,

      "--accent": a.accent,
      "--accent-hover": a.accentHover,
      "--accent-ink": a.accentInk,
      "--focus-ring": i.focusRing,
      "--accent-soft": a.accent + "22",

      "--ed-bg": e.editorBg,
      "--ed-fg": e.editorFg,
      "--ed-gutter": e.gutterBg,
      "--ed-gutter-fg": e.gutterFg,
      "--ed-gutter-active": e.gutterActiveFg,
      "--ed-caret": e.caret,
      "--ed-line": e.lineHighlight,
      "--ed-sel": e.selectionBg,
      "--ed-sel-inactive": e.selectionInactiveBg,
      "--guide-indent": e.indentGuide,
      "--guide-active": e.indentGuideActive,
      "--ws-dot": e.whitespace,
      "--sticky-bg": e.stickyBg,
      "--match-bg": e.bracketMatchBg,
      "--match-fg": e.bracketMatchFg,
      "--minimap-bg": e.minimapBg,
      "--fold-marker": e.foldMarker,

      // All 31+ syntax tokens + Minimap/CodeMirror compatibility keys
      "--syn-keyword": s.keyword,
      "--syn-control": s.control,
      "--syn-modifier": s.modifier,
      "--syn-primitive": s.primitive,
      "--syn-type": s.classType || s.type,
      "--syn-class": s.classType || s.type,
      "--syn-interface": s.interfaceType || s.type,
      "--syn-enum": s.enumType || s.type,
      "--syn-record": s.recordType || s.type,
      "--syn-type-param": s.typeParam,
      "--syn-annotation": s.annotation,
      "--syn-constructor": s.constructor,
      "--syn-method": s.method,
      "--syn-def": s.method,
      "--syn-static-method": s.staticMethod,
      "--syn-field": s.field,
      "--syn-static-field": s.staticField,
      "--syn-param": s.parameter,
      "--syn-local": s.localVar,
      "--syn-constant": s.constant,
      "--syn-enum-constant": s.enumConstant,
      "--syn-string": s.string,
      "--syn-escape": s.escape,
      "--syn-number": s.number,
      "--syn-atom": s.booleanLit,
      "--syn-boolean": s.booleanLit,
      "--syn-null": s.nullLit,
      "--syn-comment": s.comment,
      "--syn-doc": s.docComment,
      "--syn-doc-tag": s.docTag,
      "--syn-operator": s.operator,
      "--syn-punct": s.punctuation,
      "--syn-namespace": s.namespace,
      "--bracket-1": s.bracket1,
      "--bracket-2": s.bracket2,
      "--bracket-3": s.bracket3,
      "--bracket-4": s.bracket4,
      "--bracket-5": s.bracket5,
      "--bracket-6": s.bracket6,

      // Diagnostics
      "--diag-error": d.errorFg,
      "--diag-error-bg": d.errorBg,
      "--diag-warn": d.warnFg,
      "--diag-warn-bg": d.warnBg,
      "--diag-info": d.infoFg,
      "--diag-info-bg": d.infoBg,
      "--diag-hint": d.hintFg,
      "--diag-hint-bg": d.hintBg,
      "--bad": d.errorFg,
      "--warn": d.warnFg,
      "--good": g.added,

      // Git & file status
      "--git-added": g.added,
      "--git-modified": g.modified,
      "--git-deleted": g.deleted,
      "--git-untracked": g.untracked,
      "--git-ignored": g.ignored,
      "--git-renamed": g.renamed,
      "--git-conflict": g.conflict,

      // Terminal (16 ANSI)
      "--term-bg": tm.bg,
      "--term-fg": tm.fg,
      "--term-cursor": tm.cursor,
      "--term-black": tm.black,
      "--term-red": tm.red,
      "--term-green": tm.green,
      "--term-yellow": tm.yellow,
      "--term-blue": tm.blue,
      "--term-magenta": tm.magenta,
      "--term-cyan": tm.cyan,
      "--term-white": tm.white,
      "--term-bright-black": tm.brightBlack,
      "--term-bright-red": tm.brightRed,
      "--term-bright-green": tm.brightGreen,
      "--term-bright-yellow": tm.brightYellow,
      "--term-bright-blue": tm.brightBlue,
      "--term-bright-magenta": tm.brightMagenta,
      "--term-bright-cyan": tm.brightCyan,
      "--term-bright-white": tm.brightWhite
    };
  }

  function applyToDocument(doc, opts) {
    if (!doc || !doc.documentElement) return null;
    const resolved = resolveTheme(opts);
    const vars = themeToCssVars(resolved);
    const rootEl = doc.documentElement;
    for (const [k, v] of Object.entries(vars)) {
      rootEl.style.setProperty(k, v);
    }
    rootEl.setAttribute("data-theme", resolved.id);
    rootEl.setAttribute("data-theme-mode", resolved.mode);
    rootEl.style.colorScheme = resolved.mode;

    // Typography & Density presentation variables
    const lhMap = { tight: "1.45", balanced: "1.6", relaxed: "1.78" };
    const lh = lhMap[(opts && opts.editorLineHeight) || "balanced"] || "1.6";
    rootEl.style.setProperty("--editor-line-height", lh);

    const density = (opts && opts.uiDensity) || "comfortable";
    rootEl.setAttribute("data-density", density);
    rootEl.classList.toggle("chr-italic-comments", !opts || opts.commentItalics !== false);
    rootEl.classList.toggle("chr-italic-params", Boolean(opts && opts.paramItalics));

    try {
      localStorage.setItem("lark-theme", resolved.id);
      localStorage.setItem("lark-chromatic-cache", JSON.stringify({
        theme: resolved.id,
        mode: resolved.mode,
        vars,
        density,
        lh,
        commentItalics: !opts || opts.commentItalics !== false,
        paramItalics: Boolean(opts && opts.paramItalics)
      }));
    } catch (_) {}

    return resolved;
  }

  const api = {
    CURATED_ORDER,
    THEMES,
    LEGACY_MIGRATIONS,
    ACCENT_PRESETS,
    migrateThemeId,
    sanitizeHex,
    contrastRatio,
    pickInk,
    validateCustomTheme,
    resolveTheme,
    themeToCssVars,
    applyToDocument
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.LarkThemes = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
