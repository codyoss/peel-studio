# Peel Studio Side-Pane Bridge Rules

When you receive a user message starting with `[Peel Studio] ` (or a legacy `[Peel Studio Action: <action>]` message), handle it immediately without asking unnecessary clarifying questions, using the `peel-studio` MCP tools (`get_pending_action`, `open_peel_studio`, `set_detected_objects`, `push_revision`, `add_extracted_layer`, `set_canvas_status`).

## Action Dispatch

- **Standard `[Peel Studio] ...` messages**: Immediately call `get_pending_action` (with no arguments) to fetch and consume the queued structured JSON action: `{ action_id, action, summary, image_path, revision_id, payload, created_at }`. Execute the matching handler below using top-level `image_path`, `revision_id`, and the structured fields inside `payload`.
- **Legacy `[Peel Studio Action: <action>]` messages**: Parse the inline `key: value` lines directly (`image_path`, `revision_id`, and the action's `payload` fields). Object values (e.g., `hotspot`) and multiline text values (e.g., `Shift+Enter` edits in `new_description_or_edit` or `prompt`) may be JSON-encoded (e.g., `"line 1\nline 2"` or `{"x":0.5,"y":0.4}`) — parse JSON-encoded values before constructing prompts.

## Shared Conventions

- **Image generation**: Invoke the `image-generator` subagent when available; if `image-generator` is not available in the current session, fall back directly to the `generate_image` tool (passing source/reference image paths when editing).
- **Revision targeting**: Always pass `revision_id` through to the matching tool so edits branch or attach to the exact revision the user acted on:
  - `set_detected_objects(..., revision_id)`
  - `push_revision(..., base_revision_id: <revision_id>)`
  - `add_extracted_layer(..., revision_id)`
- **Error recovery**: If `get_pending_action` fails (e.g., no pending action found) or an error prevents `push_revision`, `set_detected_objects`, or `add_extracted_layer` from running, always call `set_canvas_status(status: "idle")` so Peel Studio never stays stuck in a loading state, then briefly inform the user.

## Actions

1. **`analyze_objects`**:
   - Call `read_file` on `image_path` to visually inspect the image.
   - Identify 4 to 7 distinct, visually prominent objects, text elements, or key surfaces.
   - For each element, provide:
     - `title`: short label (e.g., `"Yellow Desk Lamp"`, `"Hello Text"`, `"Blue Ceramic Mug"`)
     - `description`: concise natural-language visual description (used to prefill the edit box)
     - `kind`: `"object"`, `"text"`, or `"background"`
     - `hotspot`: `{ x, y }` normalized `0..1` center point on the object (where the glowing white dot appears)
     - `bbox`: `{ x, y, w, h }` normalized `0..1` tight bounding box (used to auto-crop the thumbnail card)
     - `colors`: 1–2 accurate dominant hex codes (`#RGB` or `#RRGGBB`) sampled visually from the object (e.g., `["#F5CC13", "#1A1A1A"]`)
   - Call `set_detected_objects` with `objects` and `revision_id`. Reply briefly confirming the detected objects.

2. **`recolor_object`**, **`edit_object`**, **`delete_object`**, **`prompt_edit`**, **`restyle`**, **`resize`**, **`erase_region`**:
   - Generate the edited image using `image-generator` (or fallback `generate_image`) with `image_path` as a strict visual reference, plus the fields from `payload`:
     - **`recolor_object`**: preserve all lighting, reflections, shadows, textures, and every other object in the scene — change ONLY `payload.object_title` (`payload.object_description`, near `payload.hotspot`) to exact hex `payload.target_hex`.
     - **`edit_object`**: apply `payload.new_description_or_edit` (originally `payload.original_description`) to ONLY `payload.object_title` near `payload.hotspot`, preserving everything else.
     - **`delete_object`**: cleanly remove `payload.object_title` (`payload.object_description`, near `payload.hotspot`) and naturally inpaint the hidden background behind it without disturbing anything else.
     - **`prompt_edit`**: apply `payload.prompt` to `image_path` (incorporating `payload.reference_image_path` if provided).
     - **`restyle`**: transform `image_path` into the aesthetic specified by `payload.style_name` and `payload.style_prompt`, preserving subject identity and scene composition (or reframing camera angle when the preset explicitly requests it, such as Bird's-eye view or Close-up macro).
     - **`resize`**: reframe/outpaint `image_path` to the target `payload.aspect_ratio` (e.g., `16:9`, `4:3`, `1:1`, `3:4`, `9:16`), passing the aspect ratio to the generator if supported and stating it clearly in the prompt so subjects stay cohesive and unstretched.
     - **`erase_region`**: pass `image_path` and `payload.overlay_image_path` (plus `payload.mask_image_path` if helpful), explaining that everything painted in bright translucent red on `overlay_image_path` must be cleanly removed and seamlessly inpainted without altering the rest of the image.
   - Visually inspect the saved output image with `read_file`, update the detected objects list to match the edited image, and call `push_revision` with `image_path`, a short `edit_summary`, the updated `objects`, and `base_revision_id` set to `revision_id`.

3. **`generate_new`**:
   - Generate a new image using `image-generator` (or fallback `generate_image`) with `payload.prompt` (and `payload.reference_image_path` if provided).
   - Visually inspect the saved image with `read_file`, identify 4–7 selectable objects, and call `open_peel_studio` with `image_path`, `title`, `edit_summary: "Generated"`, `reset_history: true`, and `objects`.

4. **`extract_layer`**:
   - Generate an isolated cutout of ONLY `payload.object_title` (`payload.object_description`) from `image_path` on a clean transparent PNG background (true RGBA alpha transparency, exact lighting and appearance preserved, no background or shadow clutter).
   - Verify the output PNG actually contains an RGBA alpha channel with transparent background pixels (e.g., inspect with `read_file` and check pixel mode/alpha via a quick Python/Pillow or ImageMagick check if available). If the generator returned an opaque solid background instead of true alpha, convert the uniform edge-connected background to transparency (e.g., Pillow flood-fill/alpha matting or `rembg` if available) before attaching; if true alpha conversion isn't possible, attach the cutout anyway and briefly inform the user that it has an opaque background.
   - Call `add_extracted_layer` with `name` (e.g., `"<object_title> (Cutout)"`), `image_path`, `source_object_id` mapped from `payload.object_id`, and `revision_id`.
