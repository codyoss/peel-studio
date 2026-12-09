<p align="center">
  <img src="./assets/logo.png" alt="Peel Studio" width="128" height="128" />
</p>

<h1 align="center">Peel Studio</h1>

<p align="center">
  An interactive image and cutout-layer studio for <strong>Google Antigravity</strong>—running as a side-pane MCP App powered by Nano Banana 3 with zero API key setup.
</p>

---

## Install

### Antigravity CLI (Recommended — syncs to App & CLI)

```bash
agy plugin install https://github.com/codyoss/peel-studio
```

### Manual Local Install

```bash
git clone https://github.com/codyoss/peel-studio.git ~/.gemini/config/plugins/peel-studio
```

> **Prerequisite:** **Node.js 20+** on your `PATH`. Pre-built self-contained bundles (`dist/server.mjs` and `dist/app.html`) are committed in the repository, so no `npm install` or build step is required after installing.

### Optional: Allowlist Peel Studio MCP Tools

Under Antigravity's **Request Review** and **Auto** permission presets, MCP tools prompt for approval by default. To allow all Peel Studio tools at once instead of approving each one individually:

- On the first tool approval prompt, edit the target field from `peel-studio_studio/<tool>` to `peel-studio_studio/*` and select **Yes, and always allow**; or
- Add `mcp(peel-studio_studio/*)` under **Settings → Permission Grants → Allow**.

---

## Features

- **Select & Hotspots:** AI object and text detection with glowing white canvas hotspot dots, tight-cropped object cards, custom HSV/hex color recoloring, prefilled targeted edits, and one-click object removal.
- **Cutout Layers (Transparent RGBA PNGs):** Peel any detected object out onto a native transparent PNG layer—inspect solo on a checkerboard or toggle **Over Base**, drag to reposition directly on the canvas, adjust opacity/scale, and export.
- **Brush Erase:** Paint smooth multi-stroke masks directly onto the canvas with a tapered brush-size slider and live circular cursor ring to remove regions and seamlessly inpaint the background.
- **Restyle Presets:** One-click visual style and camera-angle transforms (Warm minimalism, Mid-century, Golden hour, Blueprint, Cyanotype, Instant camera, Low poly 3D, Neon noir, Bird's-eye view, Close-up macro).
- **Aspect-Ratio Resize:** Generatively reframe/outpaint images across `16:9`, `4:3`, `1:1`, `3:4`, and `9:16` with automatic active-ratio detection.
- **Prompt Bar & Reference Images:** Generate new images or run free-form prompt edits with optional reference image attachments (`+`).
- **Revision History & Shortcuts:** Non-destructive Undo/Redo (`Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z`), revision switcher dropdown, drag-and-drop local uploads with history-wipe confirmation, and format-aware export (`.png`, `.jpg`, `.webp`, `.gif`).

---

## Usage

1. **Side Pane (Full AI Editing):** Click **`+`** in the conversation side pane and choose **Peel Studio** (or ask your agent to *"Open my image in Peel Studio"*). Actions like Recolor, Erase, Restyle, Resize, and Extract Layer bridge automatically to Antigravity's built-in image generator and push updated revisions live back into the pane. *(Tip: on a brand-new empty conversation, send your first message in chat—such as `Open Peel Studio` or `Generate … in Peel Studio`—so Antigravity creates the conversation and connects AI editing.)*
2. **Global Sidebar (Preview Mode):** Click **Plugins → Peel Studio** in the left sidebar for a full-page view. Viewing, uploading, Undo/Redo, revision history, and inspecting/dragging/exporting transparent cutout layers work directly; AI editing actions require an active conversation side pane.

### Global State Model

Peel Studio persists a single shared `state.json` inside `${PLUGIN_DATA}` (defaulting to `./data/state.json` if `--data-dir` / `PEEL_STUDIO_DATA_DIR` is not set), alongside `uploads/`, `masks/`, `refs/`, and `exports/`. All conversations and Peel Studio views share this scratchpad.

---

## Development & Building

```bash
npm install
npm run build
agy plugin validate . --strict
```

`npm run build` runs `node scripts/build.mjs` via `esbuild` to produce two self-contained artifacts:

- `dist/app.html` — single-file MCP App frontend (`src/app/index.html`, `src/app/styles.css`, `src/app/main.ts`)
- `dist/server.mjs` — bundled stdio MCP server (`src/server.ts`)

---

## Disclaimer

This is not an officially supported Google product. Peel Studio is an independent personal project and is not affiliated with, endorsed by, or maintained by Google.

---

## License

[MIT](./LICENSE) © Cody Oss
