<p align="center">
  <img src="assets/icons/BidderIcon-Lookout-Architect.png" width="140" alt="Bidder App Icon" />
</p>

<h1 align="center">Bidder</h1>

<p align="center">
  <strong>An offline-first construction &amp; remodel estimating app with toggleable pricing, client proposals, reusable libraries, California code search, and Obsidian export.</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-1.0.0-37F499?style=flat-square&labelColor=161827" alt="Version 1.0.0" />
  <img src="https://img.shields.io/badge/runtime-Web%20%2B%20Tauri%20v2-04D1F9?style=flat-square&labelColor=161827" alt="Web and Tauri v2" />
  <img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square&labelColor=161827" alt="MIT License" />
</p>

---

## Features

### Estimating & Toggleable Pricing
- **Unified Pricing Waterfall (`pricing.js`)** — Every fee and percentage (**Markup %**, **Waste %**, **Labor**, **Overhead %**, **Profit %** as *Markup* or *True Margin*, **Discount** `%`/`$`, **Sales Tax %**, **Subcontractors**, **Equipment**, **Permits**, **Approved Change Orders**, and **Custom Fees**) is independently toggleable while preserving typed rates when switched off.
- **Materials Database & Room/Trade Grouping** — 230+ construction items across 14 categories with instant autocomplete, inline editing, room/trade grouping, and line undo.
- **Inline Calculators** — Basic arithmetic calculator plus Drywall, Concrete, Lumber (studs & plates), Paint, and Flooring calculators with decimal-safe rounding.
- **California Building Code Search** — Search 78 CA building code references (`CRC`, `CBC`, `CALGreen`, `CEBC`, `CPC`, `CMC`, `CEC`) and attach them to your estimate.

### Proposals, Libraries & Data Safety
- **Workspace Tabs** — Focused navigation across **Estimate**, **Scope & notes**, **Files**, **Changes**, **Library**, and **Proposal**.
- **Personal Library** — Save reusable **Price Book** materials, **Assemblies** (items + scaled labor hours), and **Templates**.
- **Client Proposal vs. Internal Worksheet** — Branded client quotes with estimate numbers, immutable revisions, validity dates, optional upgrades, payment schedules, acceptance signature, and selected photos—while keeping private notes, unit costs, margins, and actual expense variance strictly inside the watermarked Internal view.
- **Local Draft Recovery, Trash & Backups** — Automatic working-copy recovery, Save/Discard/Cancel draft protection, soft-delete Trash with restore, full `.json` backup/restore (estimates + library), and **Obsidian Markdown** export.

### Themes, Canvas & Desktop Craft
- **8 Diver-Aligned Themes** — *Dark:* Eldritch (default), Abyssal Diver, Catppuccin Mocha, Rosé Pine, E-Ink Night. *Light:* E-Ink Paper, Rosé Pine Dawn, Abyssal Daylight.
- **Per-Theme Animated Canvas (`canvas-bg.js`)** — Zero-stacking `clearRect`-per-frame ambient geometry unique to each theme, with *Subtle*, *Static*, *Off*, and `prefers-reduced-motion` support.
- **4 Lookout App Icons** — Switch live in **Settings (`⌘,`) → App Icon** between *Lookout · Architect*, *Lookout · Craftsman*, *Lookout · Foreman*, and *Lookout · Draftsman* (updates the macOS Dock icon live in the desktop app).
- **Keyboard-First** — `⌘K` Command Palette (materials, CA codes, themes, actions), `⌘,` Settings, `⌘S` Save, `⌘N` New, `⌘P` Print Preview, `⌘⇧E` Export.

---

## Getting Started

### Run in Browser

Requires **Python 3** (used by `npm run dev` to serve the static app locally).

```bash
git clone https://github.com/mumeez/Bidder.git
cd Bidder
npm run dev
```

Open **http://127.0.0.1:8080** in your browser.

[Project page](https://mumeez.org/bidder) · [Getting started guide](https://mumeez.org/docs#bidder-getting-started)

### Run Tests

```bash
npm test
```

### Build Desktop App (Tauri v2)

Requires Rust (`>= 1.85`), Node.js, and platform WebView dependencies (`Xcode Command Line Tools` on macOS, `webkit2gtk-4.1` on Linux):

```bash
npm install
npm run tauri:dev     # Run desktop app in development
npm run tauri:build   # Build standalone .app / .dmg / .deb / .rpm
```

On macOS, the built app and installer are output under `src-tauri/target/release/bundle/`.

---

## Project Structure

```text
Bidder/
├── index.html             # Application shell, toolbar, status bar, modals
├── styles.css             # Diver-aligned design tokens & 8 themes
├── app.js                 # Application controller & state orchestration
├── pricing.js             # Unified toggleable pricing waterfall & calculators
├── proposal.js            # Client/Internal HTML & Obsidian Markdown renderers
├── records.js             # Draft recovery, revisions & backup merging
├── workspace.js           # Tab navigation & responsive pricing inspector
├── library.js             # Price book, assemblies & templates
├── canvas-bg.js           # Zero-stacking per-theme ambient canvas engine
├── tauri-bridge.js        # Tauri v2 dialog/fs bridge with browser fallback
├── assets/icons/          # Lookout mascot icon variants
├── data/                  # materials.json & ca-codes.json
├── tests/                 # Node unit test suite (npm test)
└── src-tauri/             # Tauri v2 Rust backend, capabilities & bundle config
```

---

## License

MIT © [mumeez](https://github.com/mumeez)
