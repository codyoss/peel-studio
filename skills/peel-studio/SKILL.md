---
name: peel-studio
description: Open and drive the Peel Studio interactive side pane for AI object selection, hotspot overlays, custom hex recoloring, brush erase, restyle presets, aspect-ratio resize, and transparent PNG cutout layer peeling.
---

# Peel Studio

Use the `peel-studio` MCP tools to open images in the interactive side pane and keep it synchronized with AI image edits.

> **Global scratchpad model:** Peel Studio persists a single shared `state.json` across Antigravity (all conversations share the same active canvas and revision history). Opening Peel Studio from the global sidebar runs in preview/inspection mode; open it in a conversation side pane (`aux_pane`) to trigger AI edits.

## MCP Tools

- `get_pending_action`: Fetches and consumes the latest queued Peel Studio UI action triggered by a clean `[Peel Studio] ...` chat message, returning structured JSON (`action_id`, `action`, `summary`, `image_path`, `revision_id`, `payload`, `created_at`). Accepts an optional `action_id` (omit to fetch the latest pending action).
- `open_peel_studio`: Opens or focuses the **Peel Studio** side pane (`aux_pane`). Pass an absolute `image_path` (`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.svg`, up to 25 MiB), `title`, `edit_summary`, optional `reset_history`, and optional pre-detected `objects`.
- `set_detected_objects`: Populates the **Select** drawer and glowing white canvas hotspot dots (`hotspot: {x, y}`, `bbox: {x, y, w, h}`, valid hex `colors: ["#..."]`). Pass `revision_id` when targeting a specific revision.
- `push_revision`: Pushes a newly edited image onto the Undo/Redo stack along with updated detected objects. Pass `base_revision_id` (matching the action's `revision_id`) so history branches cleanly from the edited revision.
- `add_extracted_layer`: Attaches a transparent PNG cutout layer to the **Cutout Layers** drawer. Pass `name`, `image_path`, `source_object_id` (mapped from `payload.object_id`), and `revision_id`.
- `set_canvas_status`: Sets `"analyzing"`, `"editing"`, or `"idle"` loading feedback in the side pane. Always reset to `"idle"` if `get_pending_action` or an edit fails before updating state.

## Generating & Editing Images

- Prefer the `image-generator` subagent when available; if `image-generator` is unavailable in the current session, fall back directly to the `generate_image` tool.
- When opening any newly generated or edited image, inspect it with `read_file` first so you can pass accurate `objects` directly into `open_peel_studio` or `push_revision` — giving the user immediate clickable hotspots in the Select tool.
- UI actions arrive in chat as clean one-line `[Peel Studio] ...` messages: call `get_pending_action` (with no arguments) to retrieve the queued structured JSON (`action`, `image_path`, `revision_id`, and `payload`) rather than inferring parameters from the chat summary. (For backwards compatibility with legacy `[Peel Studio Action: <action>]` messages, parse inline `key: value` lines directly, JSON-decoding objects and multiline values.) Key action `payload` fields:
  - `restyle`: uses `style_name` and `style_prompt`.
  - `resize`: uses `aspect_ratio` (`16:9`, `4:3`, `1:1`, `3:4`, `9:16`).
  - `extract_layer`: sends `object_id` (pass as `source_object_id` to `add_extracted_layer`) alongside top-level `revision_id`. Verify the generated cutout PNG has a real RGBA alpha channel with transparent background pixels; if the generator outputs a solid opaque background, key/remove the background to true alpha (e.g., via Python Pillow or `rembg` if available) before calling `add_extracted_layer`, or note clearly to the user if transparency could not be preserved.
