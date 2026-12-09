import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  registerAppTool,
  registerAppResource,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_URI = "ui://peel-studio/app.html";

function parseDataDir(): string {
  const idx = process.argv.indexOf("--data-dir");
  if (idx !== -1 && process.argv[idx + 1]) {
    return process.argv[idx + 1];
  }
  if (process.env.PEEL_STUDIO_DATA_DIR) {
    return process.env.PEEL_STUDIO_DATA_DIR;
  }
  return path.resolve(__dirname, "..", "data");
}

const DATA_DIR = parseDataDir();
const STATE_FILE = path.join(DATA_DIR, "state.json");
const ACTIONS_FILE = path.join(DATA_DIR, "actions.json");
const UPLOADS_DIR = path.join(DATA_DIR, "uploads");
const MASKS_DIR = path.join(DATA_DIR, "masks");
const REFS_DIR = path.join(DATA_DIR, "refs");
const EXPORTS_DIR = path.join(DATA_DIR, "exports");
const HTML_PATH =
  process.env.PEEL_STUDIO_APP_HTML || path.resolve(__dirname, "app.html");

for (const dir of [DATA_DIR, UPLOADS_DIR, MASKS_DIR, REFS_DIR, EXPORTS_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

export interface DetectedObject {
  id: string;
  title: string;
  description: string;
  kind?: "object" | "text" | "background";
  hotspot: { x: number; y: number };
  bbox: { x: number; y: number; w: number; h: number };
  colors: string[];
}

export interface ExtractedLayer {
  id: string;
  name: string;
  imagePath: string;
  sourceObjectId?: string;
  visible: boolean;
  opacity: number;
  x: number;
  y: number;
  scale: number;
  createdAt: string;
}

export interface Revision {
  id: string;
  imagePath: string;
  title: string;
  editSummary: string;
  createdAt: string;
  objects: DetectedObject[];
  objectsAnalyzed: boolean;
  layers: ExtractedLayer[];
}

export interface CanvasState {
  version: number;
  revisions: Revision[];
  activeIndex: number;
  status: "idle" | "analyzing" | "editing";
  statusMessage: string;
}

const ACTION_TYPES = [
  "analyze_objects",
  "recolor_object",
  "edit_object",
  "delete_object",
  "prompt_edit",
  "restyle",
  "resize",
  "erase_region",
  "generate_new",
  "extract_layer",
] as const;

export type PeelActionType = (typeof ACTION_TYPES)[number];
export type QueuedActionStatus = "pending" | "consumed" | "cancelled";

export interface QueuedAction {
  id: string;
  action: PeelActionType;
  summary: string;
  imagePath: string | null;
  revisionId: string | null;
  payload: Record<string, unknown>;
  status: QueuedActionStatus;
  createdAt: string;
  consumedAt?: string;
}

const MAX_QUEUED_ACTIONS = 50;
const ACTION_TYPE_SET = new Set<string>(ACTION_TYPES);

const ALLOWED_IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"]);
const MAX_IMAGE_BYTES = 25 * 1024 * 1024; // 25 MiB
const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function sanitizeColors(colors: unknown): string[] {
  if (!Array.isArray(colors)) return [];
  const valid: string[] = [];
  for (const item of colors) {
    if (typeof item === "string") {
      const trimmed = item.trim();
      if (HEX_COLOR_RE.test(trimmed)) {
        valid.push(trimmed);
        if (valid.length >= 4) break;
      }
    }
  }
  return valid;
}

function validateImagePath(filePath: string): string | null {
  if (!filePath || !path.isAbsolute(filePath)) {
    return `image_path must be an absolute path: ${filePath}`;
  }
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return `Image file not found: ${filePath}`;
  }
  if (!stat.isFile()) {
    return `image_path must point to a regular file: ${filePath}`;
  }
  const ext = path.extname(filePath).toLowerCase();
  if (!ALLOWED_IMAGE_EXTS.has(ext)) {
    return `Unsupported image file extension "${ext || "(none)"}": ${filePath}. Allowed: ${[...ALLOWED_IMAGE_EXTS].join(", ")}.`;
  }
  if (stat.size > MAX_IMAGE_BYTES) {
    const sizeMiB = (stat.size / (1024 * 1024)).toFixed(1);
    return `Image file exceeds 25 MiB limit (${sizeMiB} MiB): ${filePath}`;
  }
  return null;
}

function defaultState(): CanvasState {
  return {
    version: 1,
    revisions: [],
    activeIndex: -1,
    status: "idle",
    statusMessage: "",
  };
}

function sanitizeStoredObject(raw: unknown, idx: number): DetectedObject | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.title !== "string" || !o.title.trim()) return null;
  if (!o.hotspot || typeof o.hotspot !== "object" || Array.isArray(o.hotspot)) return null;
  if (!o.bbox || typeof o.bbox !== "object" || Array.isArray(o.bbox)) return null;

  const hs = o.hotspot as Record<string, unknown>;
  const bb = o.bbox as Record<string, unknown>;
  if (
    typeof hs.x !== "number" ||
    !Number.isFinite(hs.x) ||
    typeof hs.y !== "number" ||
    !Number.isFinite(hs.y) ||
    typeof bb.x !== "number" ||
    !Number.isFinite(bb.x) ||
    typeof bb.y !== "number" ||
    !Number.isFinite(bb.y) ||
    typeof bb.w !== "number" ||
    !Number.isFinite(bb.w) ||
    typeof bb.h !== "number" ||
    !Number.isFinite(bb.h)
  ) {
    return null;
  }

  const bx = clampNumber(bb.x, 0, 0.98, 0);
  const by = clampNumber(bb.y, 0, 0.98, 0);
  const bw = clampNumber(bb.w, 0.02, 1 - bx, 0.2);
  const bh = clampNumber(bb.h, 0.02, 1 - by, 0.2);
  const kind =
    o.kind === "object" || o.kind === "text" || o.kind === "background"
      ? o.kind
      : "object";

  return {
    id:
      typeof o.id === "string" && o.id.trim()
        ? o.id
        : `obj_${idx + 1}_${crypto.randomBytes(2).toString("hex")}`,
    title: o.title,
    description: typeof o.description === "string" ? o.description : "",
    kind,
    hotspot: {
      x: clampNumber(hs.x, 0.02, 0.98, 0.5),
      y: clampNumber(hs.y, 0.02, 0.98, 0.5),
    },
    bbox: { x: bx, y: by, w: bw, h: bh },
    colors: sanitizeColors(o.colors),
  };
}

function sanitizeStoredLayer(raw: unknown): ExtractedLayer | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const l = raw as Record<string, unknown>;
  if (
    typeof l.id !== "string" ||
    !l.id.trim() ||
    typeof l.name !== "string" ||
    !l.name.trim() ||
    typeof l.imagePath !== "string" ||
    !l.imagePath.trim()
  ) {
    return null;
  }
  return {
    id: l.id,
    name: l.name,
    imagePath: l.imagePath,
    sourceObjectId: typeof l.sourceObjectId === "string" ? l.sourceObjectId : undefined,
    visible: typeof l.visible === "boolean" ? l.visible : true,
    opacity: clampNumber(l.opacity, 0, 1, 1),
    x: clampNumber(l.x, -100, 100, 0),
    y: clampNumber(l.y, -100, 100, 0),
    scale: clampNumber(l.scale, 0.1, 3, 1),
    createdAt: typeof l.createdAt === "string" ? l.createdAt : new Date(0).toISOString(),
  };
}

function sanitizeStoredRevision(raw: unknown): Revision | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (
    typeof r.id !== "string" ||
    !r.id.trim() ||
    typeof r.imagePath !== "string" ||
    !r.imagePath.trim()
  ) {
    return null;
  }

  const objects: DetectedObject[] = [];
  if (Array.isArray(r.objects)) {
    r.objects.forEach((entry, idx) => {
      const clean = sanitizeStoredObject(entry, idx);
      if (clean) objects.push(clean);
    });
  }

  const layers: ExtractedLayer[] = [];
  if (Array.isArray(r.layers)) {
    for (const entry of r.layers) {
      const clean = sanitizeStoredLayer(entry);
      if (clean) layers.push(clean);
    }
  }

  return {
    id: r.id,
    imagePath: r.imagePath,
    title:
      typeof r.title === "string" && r.title.trim()
        ? r.title
        : path.basename(r.imagePath),
    editSummary: typeof r.editSummary === "string" ? r.editSummary : "Revision",
    createdAt: typeof r.createdAt === "string" ? r.createdAt : new Date(0).toISOString(),
    objects,
    objectsAnalyzed:
      typeof r.objectsAnalyzed === "boolean" ? r.objectsAnalyzed : objects.length > 0,
    layers,
  };
}

function writeStateFileAtomic(state: CanvasState): void {
  const tmp = `${STATE_FILE}.tmp.${process.pid}.${crypto.randomBytes(3).toString("hex")}`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf-8");
  fs.renameSync(tmp, STATE_FILE);
}

function backupAndResetCorruptState(): CanvasState {
  try {
    fs.copyFileSync(STATE_FILE, `${STATE_FILE}.bak`);
  } catch {
    // ignore backup failures
  }
  const fresh = defaultState();
  try {
    writeStateFileAtomic(fresh);
  } catch {
    // ignore reset write failures
  }
  return fresh;
}

function loadState(): CanvasState {
  if (!fs.existsSync(STATE_FILE)) {
    return defaultState();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(STATE_FILE, "utf-8"));
  } catch {
    return backupAndResetCorruptState();
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return backupAndResetCorruptState();
  }

  const raw = parsed as Record<string, unknown>;
  const revisions: Revision[] = [];
  if (Array.isArray(raw.revisions)) {
    for (const item of raw.revisions) {
      const clean = sanitizeStoredRevision(item);
      if (clean) revisions.push(clean);
    }
  }

  let activeIndex = -1;
  if (revisions.length > 0) {
    if (typeof raw.activeIndex === "number" && Number.isFinite(raw.activeIndex)) {
      activeIndex = Math.max(0, Math.min(revisions.length - 1, Math.trunc(raw.activeIndex)));
    } else {
      activeIndex = revisions.length - 1;
    }
  }

  const status: CanvasState["status"] =
    raw.status === "idle" || raw.status === "analyzing" || raw.status === "editing"
      ? raw.status
      : "idle";

  return {
    version:
      typeof raw.version === "number" && Number.isFinite(raw.version) && raw.version >= 1
        ? Math.trunc(raw.version)
        : 1,
    revisions,
    activeIndex,
    status,
    statusMessage: typeof raw.statusMessage === "string" ? raw.statusMessage : "",
  };
}

function saveState(state: CanvasState): void {
  state.version += 1;
  writeStateFileAtomic(state);
}

function sanitizeStoredAction(raw: unknown): QueuedAction | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const a = raw as Record<string, unknown>;
  if (typeof a.id !== "string" || !a.id.trim()) return null;
  if (typeof a.action !== "string" || !ACTION_TYPE_SET.has(a.action)) return null;
  if (typeof a.summary !== "string" || a.summary.length === 0) return null;
  if (a.status !== "pending" && a.status !== "consumed" && a.status !== "cancelled") {
    return null;
  }

  const payload: Record<string, unknown> =
    a.payload && typeof a.payload === "object" && !Array.isArray(a.payload)
      ? (a.payload as Record<string, unknown>)
      : {};

  const record: QueuedAction = {
    id: a.id,
    action: a.action as PeelActionType,
    summary: a.summary.slice(0, 500),
    imagePath: typeof a.imagePath === "string" ? a.imagePath : null,
    revisionId: typeof a.revisionId === "string" ? a.revisionId : null,
    payload,
    status: a.status,
    createdAt:
      typeof a.createdAt === "string" && a.createdAt.trim()
        ? a.createdAt
        : new Date(0).toISOString(),
  };

  if (typeof a.consumedAt === "string" && a.consumedAt.trim()) {
    record.consumedAt = a.consumedAt;
  }

  return record;
}

function writeActionsFileAtomic(actions: QueuedAction[]): void {
  const trimmed =
    actions.length > MAX_QUEUED_ACTIONS
      ? actions.slice(actions.length - MAX_QUEUED_ACTIONS)
      : actions;
  const tmp = `${ACTIONS_FILE}.tmp.${process.pid}.${crypto.randomBytes(3).toString("hex")}`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(trimmed, null, 2), "utf-8");
    fs.renameSync(tmp, ACTIONS_FILE);
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // ignore cleanup failures
    }
    throw err;
  }
}

function backupAndResetCorruptActions(): QueuedAction[] {
  try {
    fs.copyFileSync(ACTIONS_FILE, `${ACTIONS_FILE}.bak`);
  } catch {
    // ignore backup failures
  }
  const fresh: QueuedAction[] = [];
  try {
    writeActionsFileAtomic(fresh);
  } catch {
    // ignore reset write failures
  }
  return fresh;
}

function loadActions(): QueuedAction[] {
  if (!fs.existsSync(ACTIONS_FILE)) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(ACTIONS_FILE, "utf-8"));
  } catch {
    return backupAndResetCorruptActions();
  }
  if (!Array.isArray(parsed)) {
    return backupAndResetCorruptActions();
  }

  const actions: QueuedAction[] = [];
  for (const item of parsed) {
    const clean = sanitizeStoredAction(item);
    if (clean) actions.push(clean);
  }
  return actions.length > MAX_QUEUED_ACTIONS
    ? actions.slice(actions.length - MAX_QUEUED_ACTIONS)
    : actions;
}

function saveActions(actions: QueuedAction[]): void {
  writeActionsFileAtomic(actions);
}

function mimeFromPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".webp":
      return "image/webp";
    case ".gif":
      return "image/gif";
    case ".svg":
      return "image/svg+xml";
    default:
      return "image/png";
  }
}

function fileToDataUrl(filePath: string): string | null {
  try {
    if (validateImagePath(filePath) !== null) return null;
    const buf = fs.readFileSync(filePath);
    return `data:${mimeFromPath(filePath)};base64,${buf.toString("base64")}`;
  } catch {
    return null;
  }
}

function normalizeImageMime(rawMime: string): { mimeType: string; ext: string } {
  const lower = rawMime.trim().toLowerCase();
  if (lower === "image/png" || lower === "image/x-png") {
    return { mimeType: "image/png", ext: ".png" };
  }
  if (lower === "image/jpeg" || lower === "image/jpg") {
    return { mimeType: "image/jpeg", ext: ".jpg" };
  }
  if (lower === "image/webp") {
    return { mimeType: "image/webp", ext: ".webp" };
  }
  if (lower === "image/gif") {
    return { mimeType: "image/gif", ext: ".gif" };
  }
  if (lower === "image/svg+xml" || lower === "image/svg") {
    return { mimeType: "image/svg+xml", ext: ".svg" };
  }
  throw new Error(`Unsupported image MIME type: ${rawMime}`);
}

function saveDataUrlToDir(
  dir: string,
  prefix: string,
  dataUrl: string,
  fallbackName?: string
): { savedPath: string; mimeType: string; ext: string } {
  if (!dataUrl.startsWith("data:")) {
    throw new Error("Invalid base64 data URL");
  }
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx === -1) {
    throw new Error("Invalid base64 data URL");
  }
  const header = dataUrl.slice(5, commaIdx);
  if (!header.toLowerCase().endsWith(";base64")) {
    throw new Error("Invalid base64 data URL");
  }
  const semiIdx = header.indexOf(";");
  const rawMime = semiIdx === -1 ? header : header.slice(0, semiIdx);
  const { mimeType, ext } = normalizeImageMime(rawMime);

  const b64 = dataUrl.slice(commaIdx + 1);
  if (!b64) {
    throw new Error("Empty base64 data URL");
  }
  const buf = Buffer.from(b64, "base64");
  if (buf.length === 0) {
    throw new Error("Empty base64 image data");
  }
  if (buf.length > MAX_IMAGE_BYTES) {
    const sizeMiB = (buf.length / (1024 * 1024)).toFixed(1);
    throw new Error(`Image exceeds 25 MiB limit (${sizeMiB} MiB)`);
  }

  const safeBase = fallbackName
    ? path
        .basename(fallbackName, path.extname(fallbackName))
        .replace(/[^a-zA-Z0-9_-]/g, "_")
        .slice(0, 40) || prefix
    : prefix;
  const filename = `${safeBase}_${Date.now()}_${crypto.randomBytes(3).toString("hex")}${ext}`;
  const outPath = path.join(dir, filename);
  fs.writeFileSync(outPath, buf);
  return { savedPath: outPath, mimeType, ext };
}

function getActiveRevision(state: CanvasState): Revision | null {
  if (state.activeIndex < 0 || state.activeIndex >= state.revisions.length) {
    return null;
  }
  return state.revisions[state.activeIndex];
}

function buildLightSummary(state: CanvasState) {
  const active = getActiveRevision(state);
  return {
    version: state.version,
    status: state.status,
    statusMessage: state.statusMessage,
    activeIndex: state.activeIndex,
    canUndo: state.activeIndex > 0,
    canRedo: state.activeIndex >= 0 && state.activeIndex < state.revisions.length - 1,
    revisions: state.revisions.map((r, i) => ({
      id: r.id,
      index: i,
      title: r.title,
      editSummary: r.editSummary,
      imagePath: r.imagePath,
      createdAt: r.createdAt,
      objectCount: r.objects.length,
      objectsAnalyzed: r.objectsAnalyzed,
      layerCount: r.layers.length,
    })),
    activeRevision: active
      ? {
          id: active.id,
          title: active.title,
          editSummary: active.editSummary,
          imagePath: active.imagePath,
          createdAt: active.createdAt,
          objects: active.objects,
          objectsAnalyzed: active.objectsAnalyzed,
          layers: active.layers,
        }
      : null,
  };
}

const DetectedObjectSchema = z.object({
  id: z.string().optional(),
  title: z.string().describe("Short object title, e.g. 'Yellow Desk Lamp' or 'Hello Text'"),
  description: z
    .string()
    .describe("Concise visual description used to prefill the edit prompt"),
  kind: z.enum(["object", "text", "background"]).optional(),
  hotspot: z.object({
    x: z.number(),
    y: z.number(),
  }),
  bbox: z.object({
    x: z.number(),
    y: z.number(),
    w: z.number(),
    h: z.number(),
  }),
  colors: z.array(z.string()).default([]),
});

function normalizeObjects(
  raw: Array<z.infer<typeof DetectedObjectSchema>>
): DetectedObject[] {
  return raw.map((o, idx) => {
    const bx = clampNumber(o.bbox.x, 0, 0.98, 0);
    const by = clampNumber(o.bbox.y, 0, 0.98, 0);
    const bw = clampNumber(o.bbox.w, 0.02, 1 - bx, 0.2);
    const bh = clampNumber(o.bbox.h, 0.02, 1 - by, 0.2);
    return {
      id: o.id || `obj_${idx + 1}_${crypto.randomBytes(2).toString("hex")}`,
      title: o.title,
      description: o.description,
      kind: o.kind || "object",
      hotspot: {
        x: clampNumber(o.hotspot.x, 0.02, 0.98, 0.5),
        y: clampNumber(o.hotspot.y, 0.02, 0.98, 0.5),
      },
      bbox: { x: bx, y: by, w: bw, h: bh },
      colors: sanitizeColors(o.colors),
    };
  });
}

const server = new McpServer({
  name: "peel-studio",
  version: "1.0.0",
});

registerAppResource(
  server,
  "Peel Studio App",
  APP_URI,
  {
    description: "Interactive side-pane image & cutout-layer studio",
    _meta: { ui: { prefersBorder: false } },
  },
  async () => {
    const html = fs.existsSync(HTML_PATH)
      ? fs.readFileSync(HTML_PATH, "utf-8")
      : "<!doctype html><html><body><p>Peel Studio UI not built yet. Run npm run build.</p></body></html>";
    return {
      contents: [
        {
          uri: APP_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: html,
          _meta: { ui: { prefersBorder: false } },
        },
      ],
    };
  }
);

const PANE_ENTRYPOINTS_META = {
  ui: { resourceUri: APP_URI },
  "com.google.antigravity/ui": {
    entrypoints: [
      { type: "aux_pane", title: "Peel Studio" },
      { type: "global", title: "Peel Studio" },
    ],
  },
};

const APP_ONLY_META = {
  ui: { resourceUri: APP_URI, visibility: ["app" as const] },
};

// 1. Open or update the Peel Studio side pane
registerAppTool(
  server,
  "open_peel_studio",
  {
    title: "Peel Studio",
    description:
      "Open the interactive Peel Studio side pane. Optionally load an image file path and pre-detected selectable objects.",
    inputSchema: {
      image_path: z
        .string()
        .optional()
        .describe("Optional absolute path to an image file to load into the canvas"),
      title: z.string().optional().describe("Optional short title for the image"),
      edit_summary: z
        .string()
        .optional()
        .describe("Short label for this revision in history, e.g. 'Original'"),
      objects: z
        .array(DetectedObjectSchema)
        .optional()
        .describe("Optional semantic objects detected in the image for hotspot selection"),
      reset_history: z
        .boolean()
        .optional()
        .describe("If true, starts a fresh revision stack with this image"),
    },
    _meta: PANE_ENTRYPOINTS_META,
  },
  async (args) => {
    const state = loadState();
    if (args?.image_path) {
      const pathErr = validateImagePath(args.image_path);
      if (pathErr) {
        return {
          isError: true,
          content: [{ type: "text", text: pathErr }],
        };
      }
      const normalizedObjs = args.objects ? normalizeObjects(args.objects) : [];
      const rev: Revision = {
        id: `rev_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`,
        imagePath: args.image_path,
        title: args.title || path.basename(args.image_path),
        editSummary: args.edit_summary || "Original",
        createdAt: new Date().toISOString(),
        objects: normalizedObjs,
        objectsAnalyzed: normalizedObjs.length > 0,
        layers: [],
      };
      if (args.reset_history || state.revisions.length === 0) {
        state.revisions = [rev];
        state.activeIndex = 0;
      } else {
        // Truncate redo branch if pushing from an earlier revision
        state.revisions = state.revisions.slice(0, state.activeIndex + 1);
        state.revisions.push(rev);
        state.activeIndex = state.revisions.length - 1;
      }
      state.status = "idle";
      state.statusMessage = "";
      saveState(state);
    } else if (args?.objects) {
      const active = getActiveRevision(state);
      if (active) {
        active.objects = normalizeObjects(args.objects);
        active.objectsAnalyzed = true;
        state.status = "idle";
        state.statusMessage = "";
        saveState(state);
      }
    }

    const summary = buildLightSummary(state);
    return {
      content: [
        {
          type: "text",
          text: summary.activeRevision
            ? `Peel Studio ready: "${summary.activeRevision.title}" (${summary.activeRevision.editSummary}, ${summary.activeRevision.objects.length} detected objects, ${summary.activeRevision.layers.length} extracted layers).`
            : "Peel Studio opened (no image loaded yet — drop an image onto the canvas or ask the agent to generate/open one).",
        },
      ],
      structuredContent: summary,
    };
  }
);

// 2. Set detected selectable objects on the active revision (plain tool — no inline chat clutter)
server.registerTool(
  "set_detected_objects",
  {
    title: "Set Detected Objects",
    description:
      "Populate the Peel Studio Select panel and glowing canvas hotspot dots with detected objects, bounding boxes, and dominant hex colors for the current image.",
    inputSchema: {
      objects: z
        .array(DetectedObjectSchema)
        .describe("Detected objects/text/regions with normalized 0..1 hotspot and bbox"),
      revision_id: z
        .string()
        .optional()
        .describe("Optional target revision ID; defaults to the active revision"),
    },
  },
  async (args) => {
    const state = loadState();
    let target: Revision | null;
    if (args.revision_id !== undefined) {
      target = state.revisions.find((r) => r.id === args.revision_id) ?? null;
      if (!target) {
        return {
          isError: true,
          content: [{ type: "text", text: `Revision not found: ${args.revision_id}` }],
        };
      }
    } else {
      target = getActiveRevision(state);
      if (!target) {
        return {
          isError: true,
          content: [{ type: "text", text: "No active image in Peel Studio." }],
        };
      }
    }
    target.objects = normalizeObjects(args.objects);
    target.objectsAnalyzed = true;
    state.status = "idle";
    state.statusMessage = "";
    saveState(state);

    const summary = buildLightSummary(state);
    return {
      content: [
        {
          type: "text",
          text: `Detected ${target.objects.length} selectable objects on "${target.title}": ${target.objects.map((o) => o.title).join(", ")}.`,
        },
      ],
      structuredContent: summary,
    };
  }
);

// 3. Push a new edited image revision onto undo/redo history (plain tool — updates open side pane cleanly)
server.registerTool(
  "push_revision",
  {
    title: "Push Edited Revision",
    description:
      "Add a newly generated or edited image as the latest revision in Peel Studio (enabling Undo/Redo), optionally with updated detected objects.",
    inputSchema: {
      image_path: z.string().describe("Absolute path to the newly edited image file"),
      edit_summary: z
        .string()
        .describe("Short description of the edit, e.g. 'Recolored Lamp to #EA4335'"),
      title: z.string().optional().describe("Optional updated title"),
      objects: z
        .array(DetectedObjectSchema)
        .optional()
        .describe("Updated selectable objects for the new revision"),
      base_revision_id: z
        .string()
        .optional()
        .describe(
          "Optional revision ID this edit was based on; branches history from that revision instead of the currently active one"
        ),
      revision_id: z
        .string()
        .optional()
        .describe("Alias for base_revision_id"),
    },
  },
  async (args) => {
    const pathErr = validateImagePath(args.image_path);
    if (pathErr) {
      return {
        isError: true,
        content: [{ type: "text", text: pathErr }],
      };
    }
    const state = loadState();
    const requestedBaseId = args.base_revision_id ?? args.revision_id;
    let baseIndex: number;
    let prev: Revision | null;
    if (requestedBaseId !== undefined) {
      baseIndex = state.revisions.findIndex((r) => r.id === requestedBaseId);
      if (baseIndex === -1) {
        return {
          isError: true,
          content: [{ type: "text", text: `Base revision not found: ${requestedBaseId}` }],
        };
      }
      prev = state.revisions[baseIndex];
    } else {
      baseIndex = state.activeIndex;
      prev = getActiveRevision(state);
    }

    const normalizedObjs = args.objects ? normalizeObjects(args.objects) : [];
    const rev: Revision = {
      id: `rev_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`,
      imagePath: args.image_path,
      title: args.title || prev?.title || path.basename(args.image_path),
      editSummary: args.edit_summary,
      createdAt: new Date().toISOString(),
      objects: normalizedObjs,
      objectsAnalyzed: normalizedObjs.length > 0,
      layers: prev ? prev.layers.map((l) => ({ ...l })) : [],
    };
    state.revisions = baseIndex >= 0 ? state.revisions.slice(0, baseIndex + 1) : [];
    state.revisions.push(rev);
    state.activeIndex = state.revisions.length - 1;
    state.status = "idle";
    state.statusMessage = "";
    saveState(state);

    const summary = buildLightSummary(state);
    return {
      content: [
        {
          type: "text",
          text: `Pushed revision #${state.activeIndex + 1} (${args.edit_summary}) to Peel Studio with ${rev.objects.length} detected objects.`,
        },
      ],
      structuredContent: summary,
    };
  }
);

// 4. Add an extracted transparent PNG layer cutout (plain tool — no inline chat clutter)
server.registerTool(
  "add_extracted_layer",
  {
    title: "Add Extracted Layer",
    description:
      "Attach an isolated transparent PNG cutout layer to the current image in Peel Studio so the user can toggle, drag, inspect, and download it.",
    inputSchema: {
      name: z.string().describe("Layer name, e.g. 'Yellow Desk Lamp (Cutout)'"),
      image_path: z.string().describe("Absolute path to the transparent PNG cutout"),
      source_object_id: z.string().optional(),
      revision_id: z
        .string()
        .optional()
        .describe("Optional target revision ID to attach the layer to; defaults to the active revision"),
      base_revision_id: z
        .string()
        .optional()
        .describe("Alias for revision_id"),
    },
  },
  async (args) => {
    const pathErr = validateImagePath(args.image_path);
    if (pathErr) {
      return {
        isError: true,
        content: [{ type: "text", text: pathErr }],
      };
    }
    const state = loadState();
    const targetRevId = args.revision_id ?? args.base_revision_id;
    let target: Revision | null;
    if (targetRevId !== undefined) {
      target = state.revisions.find((r) => r.id === targetRevId) ?? null;
      if (!target) {
        return {
          isError: true,
          content: [{ type: "text", text: `Revision not found: ${targetRevId}` }],
        };
      }
    } else {
      target = getActiveRevision(state);
      if (!target) {
        return {
          isError: true,
          content: [{ type: "text", text: "No active image in Peel Studio." }],
        };
      }
    }
    const layer: ExtractedLayer = {
      id: `layer_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`,
      name: args.name,
      imagePath: args.image_path,
      sourceObjectId: args.source_object_id,
      visible: true,
      opacity: 1,
      x: 0,
      y: 0,
      scale: 1,
      createdAt: new Date().toISOString(),
    };
    target.layers.push(layer);
    state.status = "idle";
    state.statusMessage = "";
    saveState(state);

    const summary = buildLightSummary(state);
    return {
      content: [
        {
          type: "text",
          text: `Added extracted transparent layer "${layer.name}" to Peel Studio.`,
        },
      ],
      structuredContent: summary,
    };
  }
);

// 5. Update status banner ("analyzing" | "editing" | "idle") (plain tool)
server.registerTool(
  "set_canvas_status",
  {
    title: "Set Canvas Status",
    description:
      "Show or clear a live loading state ('analyzing', 'editing', or 'idle') inside the Peel Studio side pane.",
    inputSchema: {
      status: z.enum(["idle", "analyzing", "editing"]),
      message: z.string().optional(),
    },
  },
  async (args) => {
    const state = loadState();
    state.status = args.status;
    state.statusMessage = args.message || "";
    saveState(state);
    const summary = buildLightSummary(state);
    return {
      content: [{ type: "text", text: `Canvas status set to ${args.status}.` }],
      structuredContent: summary,
    };
  }
);

// 6. Retrieve and consume a queued Peel Studio UI action (plain tool — never renders an inline widget)
server.registerTool(
  "get_pending_action",
  {
    title: "Get Pending Action",
    description:
      "Retrieve and consume a pending Peel Studio UI action (by action_id or the latest pending action) along with its structured payload.",
    inputSchema: {
      action_id: z
        .string()
        .optional()
        .describe("Optional action ID; defaults to the latest pending Peel Studio action."),
    },
  },
  async (args) => {
    const actions = loadActions();
    const requestedId = args?.action_id?.trim();
    let target: QueuedAction | null = null;
    if (requestedId) {
      target = actions.find((a) => a.id === requestedId && a.status === "pending") ?? null;
    } else {
      for (let i = actions.length - 1; i >= 0; i -= 1) {
        if (actions[i].status === "pending") {
          target = actions[i];
          break;
        }
      }
    }

    if (!target) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: "No pending Peel Studio action found. Ask the user to retry from Peel Studio.",
          },
        ],
      };
    }

    target.status = "consumed";
    target.consumedAt = new Date().toISOString();
    saveActions(actions);

    const result = {
      action_id: target.id,
      action: target.action,
      summary: target.summary,
      image_path: target.imagePath,
      revision_id: target.revisionId,
      payload: target.payload,
      created_at: target.createdAt,
    };

    return {
      content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      structuredContent: result,
    };
  }
);

function buildFullAppPayload(state: CanvasState) {
  const active = getActiveRevision(state);
  const summary = buildLightSummary(state);
  const activeImageDataUrl = active ? fileToDataUrl(active.imagePath) : null;
  const layerDataUrls: Record<string, string> = {};
  if (active) {
    for (const layer of active.layers) {
      const d = fileToDataUrl(layer.imagePath);
      if (d) layerDataUrls[layer.id] = d;
    }
  }
  return {
    ...summary,
    activeImageDataUrl,
    layerDataUrls,
  };
}

// ================= APP-ONLY TOOLS (hidden from model) =================

registerAppTool(
  server,
  "app_get_state",
  {
    description: "Fetch full Peel Studio state including the active image data URL.",
    inputSchema: {},
    _meta: APP_ONLY_META,
  },
  async () => {
    const state = loadState();
    return {
      content: [{ type: "text", text: "ok" }],
      structuredContent: buildFullAppPayload(state),
    };
  }
);

registerAppTool(
  server,
  "app_poll_version",
  {
    description: "Lightweight state version poll for live UI refresh.",
    inputSchema: {},
    _meta: APP_ONLY_META,
  },
  async () => {
    const state = loadState();
    const active = getActiveRevision(state);
    return {
      content: [{ type: "text", text: "ok" }],
      structuredContent: {
        version: state.version,
        status: state.status,
        statusMessage: state.statusMessage,
        activeRevisionId: active?.id || null,
      },
    };
  }
);

registerAppTool(
  server,
  "app_undo",
  {
    description: "Step back one revision in Peel Studio history.",
    inputSchema: {},
    _meta: APP_ONLY_META,
  },
  async () => {
    const state = loadState();
    if (state.activeIndex > 0) {
      state.activeIndex -= 1;
      saveState(state);
    }
    return {
      content: [{ type: "text", text: "ok" }],
      structuredContent: buildFullAppPayload(state),
    };
  }
);

registerAppTool(
  server,
  "app_redo",
  {
    description: "Step forward one revision in Peel Studio history.",
    inputSchema: {},
    _meta: APP_ONLY_META,
  },
  async () => {
    const state = loadState();
    if (state.activeIndex >= 0 && state.activeIndex < state.revisions.length - 1) {
      state.activeIndex += 1;
      saveState(state);
    }
    return {
      content: [{ type: "text", text: "ok" }],
      structuredContent: buildFullAppPayload(state),
    };
  }
);

registerAppTool(
  server,
  "app_select_revision",
  {
    description: "Switch to a specific revision index.",
    inputSchema: { index: z.number().int().min(0) },
    _meta: APP_ONLY_META,
  },
  async ({ index }) => {
    const state = loadState();
    if (index >= 0 && index < state.revisions.length) {
      state.activeIndex = index;
      saveState(state);
    }
    return {
      content: [{ type: "text", text: "ok" }],
      structuredContent: buildFullAppPayload(state),
    };
  }
);

registerAppTool(
  server,
  "app_clear_canvas",
  {
    description: "Clear the active image and revision history to start a fresh canvas.",
    inputSchema: {},
    _meta: APP_ONLY_META,
  },
  async () => {
    const state = loadState();
    state.revisions = [];
    state.activeIndex = -1;
    state.status = "idle";
    state.statusMessage = "";
    saveState(state);
    return {
      content: [{ type: "text", text: "ok" }],
      structuredContent: buildFullAppPayload(state),
    };
  }
);

registerAppTool(
  server,
  "app_upload_image",
  {
    description: "Upload a local image from the UI into Peel Studio.",
    inputSchema: {
      filename: z.string(),
      data_url: z.string(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ filename, data_url }) => {
    let savedPath: string;
    try {
      savedPath = saveDataUrlToDir(UPLOADS_DIR, "upload", data_url, filename).savedPath;
    } catch (err) {
      return {
        isError: true,
        content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
      };
    }
    const state = loadState();
    const rev: Revision = {
      id: `rev_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`,
      imagePath: savedPath,
      title: filename.replace(/\.[^.]+$/, "") || "Uploaded Image",
      editSummary: "Uploaded",
      createdAt: new Date().toISOString(),
      objects: [],
      objectsAnalyzed: false,
      layers: [],
    };
    state.revisions = [rev];
    state.activeIndex = 0;
    state.status = "idle";
    state.statusMessage = "";
    saveState(state);
    return {
      content: [{ type: "text", text: "ok" }],
      structuredContent: {
        ...buildFullAppPayload(state),
        savedPath,
      },
    };
  }
);

registerAppTool(
  server,
  "app_save_export",
  {
    description: "Save an exported image or cutout layer to disk.",
    inputSchema: {
      filename: z.string(),
      data_url: z.string(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ filename, data_url }) => {
    try {
      const { savedPath, mimeType, ext } = saveDataUrlToDir(
        EXPORTS_DIR,
        "export",
        data_url,
        filename
      );
      return {
        content: [{ type: "text", text: "ok" }],
        structuredContent: { savedPath, mimeType, ext },
      };
    } catch (err) {
      return {
        isError: true,
        content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
      };
    }
  }
);

registerAppTool(
  server,
  "app_save_mask",
  {
    description: "Persist painted erase mask and annotated overlay PNGs.",
    inputSchema: {
      mask_data_url: z.string(),
      overlay_data_url: z.string(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ mask_data_url, overlay_data_url }) => {
    try {
      const maskPath = saveDataUrlToDir(MASKS_DIR, "mask", mask_data_url).savedPath;
      const overlayPath = saveDataUrlToDir(MASKS_DIR, "overlay", overlay_data_url).savedPath;
      return {
        content: [{ type: "text", text: "ok" }],
        structuredContent: { maskPath, overlayPath },
      };
    } catch (err) {
      return {
        isError: true,
        content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
      };
    }
  }
);

registerAppTool(
  server,
  "app_save_reference",
  {
    description: "Persist an attached reference image for a prompt edit.",
    inputSchema: {
      filename: z.string(),
      data_url: z.string(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ filename, data_url }) => {
    try {
      const refPath = saveDataUrlToDir(REFS_DIR, "ref", data_url, filename).savedPath;
      return {
        content: [{ type: "text", text: "ok" }],
        structuredContent: { refPath },
      };
    } catch (err) {
      return {
        isError: true,
        content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
      };
    }
  }
);

registerAppTool(
  server,
  "app_set_status",
  {
    description: "Set UI status eagerly before triggering an agent message.",
    inputSchema: {
      status: z.enum(["idle", "analyzing", "editing"]),
      message: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ status, message }) => {
    const state = loadState();
    state.status = status;
    state.statusMessage = message || "";
    saveState(state);
    return {
      content: [{ type: "text", text: "ok" }],
      structuredContent: { version: state.version, status, statusMessage: state.statusMessage },
    };
  }
);

registerAppTool(
  server,
  "app_update_layer",
  {
    description: "Update extracted layer visibility, opacity, or position.",
    inputSchema: {
      layer_id: z.string(),
      visible: z.boolean().optional(),
      opacity: z.number().min(0).max(1).optional(),
      x: z.number().optional(),
      y: z.number().optional(),
      scale: z.number().min(0.1).max(3).optional(),
      remove: z.boolean().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const state = loadState();
    const active = getActiveRevision(state);
    if (active) {
      let changed = false;
      if (args.remove) {
        const before = active.layers.length;
        active.layers = active.layers.filter((l) => l.id !== args.layer_id);
        changed = active.layers.length !== before;
      } else {
        const layer = active.layers.find((l) => l.id === args.layer_id);
        if (layer) {
          if (args.visible !== undefined) layer.visible = args.visible;
          if (args.opacity !== undefined) layer.opacity = clampNumber(args.opacity, 0, 1, layer.opacity);
          if (args.x !== undefined) layer.x = clampNumber(args.x, -100, 100, layer.x);
          if (args.y !== undefined) layer.y = clampNumber(args.y, -100, 100, layer.y);
          if (args.scale !== undefined) layer.scale = clampNumber(args.scale, 0.1, 3, layer.scale);
          changed = true;
        }
      }
      if (changed) {
        saveState(state);
      }
    }
    return {
      content: [{ type: "text", text: "ok" }],
      structuredContent: buildLightSummary(state),
    };
  }
);

registerAppTool(
  server,
  "app_queue_action",
  {
    description: "Queue a structured UI action for the agent to retrieve via get_pending_action.",
    inputSchema: {
      action: z.enum(ACTION_TYPES),
      summary: z.string().min(1).max(500),
      image_path: z.string().nullable().optional(),
      revision_id: z.string().nullable().optional(),
      payload: z.record(z.string(), z.unknown()).optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const actions = loadActions();
    const record: QueuedAction = {
      id: `act_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      action: args.action,
      summary: args.summary,
      imagePath: args.image_path ?? null,
      revisionId: args.revision_id ?? null,
      payload: args.payload ?? {},
      status: "pending",
      createdAt: new Date().toISOString(),
    };
    actions.push(record);
    const pruned =
      actions.length > MAX_QUEUED_ACTIONS
        ? actions.slice(actions.length - MAX_QUEUED_ACTIONS)
        : actions;
    saveActions(pruned);
    return {
      content: [{ type: "text", text: "ok" }],
      structuredContent: { actionId: record.id },
    };
  }
);

registerAppTool(
  server,
  "app_cancel_action",
  {
    description: "Cancel a previously queued pending UI action if chat dispatch fails.",
    inputSchema: {
      action_id: z.string().min(1),
    },
    _meta: APP_ONLY_META,
  },
  async ({ action_id }) => {
    const actions = loadActions();
    const target = actions.find((a) => a.id === action_id);
    let cancelled = false;
    if (target && target.status === "pending") {
      target.status = "cancelled";
      saveActions(actions);
      cancelled = true;
    }
    return {
      content: [{ type: "text", text: "ok" }],
      structuredContent: { ok: true, cancelled },
    };
  }
);

async function main() {
  const state = loadState();
  if (state.status !== "idle" || state.statusMessage !== "") {
    state.status = "idle";
    state.statusMessage = "";
    saveState(state);
  }
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("Peel Studio MCP server error:", err);
  process.exit(1);
});
