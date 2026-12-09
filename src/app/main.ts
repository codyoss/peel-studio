import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";

interface DetectedObject {
  id: string;
  title: string;
  description: string;
  kind?: "object" | "text" | "background";
  hotspot: { x: number; y: number };
  bbox: { x: number; y: number; w: number; h: number };
  colors: string[];
}

interface ExtractedLayer {
  id: string;
  name: string;
  imagePath: string;
  sourceObjectId?: string;
  visible: boolean;
  opacity: number;
  x: number;
  y: number;
  scale: number;
}

interface RevisionSummary {
  id: string;
  index: number;
  title: string;
  editSummary: string;
  imagePath: string;
  createdAt: string;
  objectCount: number;
  objectsAnalyzed: boolean;
  layerCount: number;
}

interface ActiveRevision {
  id: string;
  title: string;
  editSummary: string;
  imagePath: string;
  createdAt: string;
  objects: DetectedObject[];
  objectsAnalyzed: boolean;
  layers: ExtractedLayer[];
}

interface CanvasStatePayload {
  version: number;
  status: "idle" | "analyzing" | "editing";
  statusMessage: string;
  activeIndex: number;
  canUndo: boolean;
  canRedo: boolean;
  revisions: RevisionSummary[];
  activeRevision: ActiveRevision | null;
  activeImageDataUrl?: string | null;
  layerDataUrls?: Record<string, string>;
}

type ToolMode = "prompt" | "restyle" | "select" | "resize" | "erase" | "layers";

const RESTYLE_GROUPS: Array<{
  heading: string;
  items: Array<{ name: string; prompt: string; bg: string; tag: string }>;
}> = [
  {
    heading: "For You",
    items: [
      {
        name: "Warm minimalism",
        prompt: "Warm minimalist editorial photography with soft sunlit plaster tones, clean negative space, and calm natural lighting",
        bg: "linear-gradient(135deg, #c7b198 0%, #6f5b43 100%)",
        tag: "MINIMAL",
      },
      {
        name: "Mid-century",
        prompt: "Mid-century modern aesthetic with warm walnut wood, muted mustard and teal accents, and vintage magazine color grading",
        bg: "linear-gradient(135deg, #d89b3c 0%, #2d6268 100%)",
        tag: "RETRO",
      },
      {
        name: "Golden hour",
        prompt: "Rich golden hour sunlight streaming diagonally with long warm shadows and gentle amber lens glow",
        bg: "linear-gradient(135deg, #f59e0b 0%, #7c2d12 100%)",
        tag: "SUNLIT",
      },
      {
        name: "Blueprint",
        prompt: "Crisp architectural cyanotype blueprint technical drawing with fine white linework and annotations on deep Prussian blue paper",
        bg: "linear-gradient(135deg, #1d4ed8 0%, #0f172a 100%)",
        tag: "TECH",
      },
    ],
  },
  {
    heading: "Effect & Film",
    items: [
      {
        name: "Cyanotype",
        prompt: "Artistic monochrome Prussian blue cyanotype botanical print on textured cotton paper",
        bg: "linear-gradient(135deg, #0369a1 0%, #082f49 100%)",
        tag: "PRINT",
      },
      {
        name: "Instant camera",
        prompt: "Nostalgic instant film photograph with subtle halation, warm faded shadows, soft grain, and natural flash falloff",
        bg: "linear-gradient(135deg, #a8a29e 0%, #44403c 100%)",
        tag: "FILM",
      },
      {
        name: "Low poly 3D",
        prompt: "Stylized faceted low-poly 3D miniature render with crisp geometric planes and soft studio global illumination",
        bg: "linear-gradient(135deg, #8b5cf6 0%, #ec4899 100%)",
        tag: "3D",
      },
      {
        name: "Neon noir",
        prompt: "Moody rainy cyberpunk neon noir night lighting with electric cyan and magenta reflections on damp surfaces",
        bg: "linear-gradient(135deg, #06b6d4 0%, #9d174d 100%)",
        tag: "NEON",
      },
    ],
  },
  {
    heading: "Camera angle",
    items: [
      {
        name: "Bird's-eye view",
        prompt: "Reframe the exact same scene from a direct top-down bird's-eye overhead flat-lay perspective",
        bg: "linear-gradient(135deg, #475569 0%, #1e293b 100%)",
        tag: "TOP",
      },
      {
        name: "Close-up macro",
        prompt: "Intimate macro close-up shot of the main subject with creamy shallow depth of field and tactile surface detail",
        bg: "linear-gradient(135deg, #65a30d 0%, #1a2e05 100%)",
        tag: "MACRO",
      },
    ],
  },
];

const RESIZE_RATIOS: Array<{ ratio: string; w: number; h: number }> = [
  { ratio: "16:9", w: 24, h: 14 },
  { ratio: "4:3", w: 22, h: 17 },
  { ratio: "1:1", w: 18, h: 18 },
  { ratio: "3:4", w: 16, h: 21 },
  { ratio: "9:16", w: 13, h: 23 },
];

const COLOR_PRESETS = [
  "#EA4335",
  "#F57C00",
  "#FDD835",
  "#34A853",
  "#1A73E8",
  "#8E24AA",
  "#E91E63",
  "#FFFFFF",
  "#000000",
];

const TOOL_LABELS: Record<ToolMode, string> = {
  prompt: "Describe edit",
  restyle: "Restyle",
  select: "Select objects",
  resize: "Resize",
  erase: "Erase",
  layers: "Cutout layers",
};

// ---- DOM elements ----
const appEl = document.getElementById("app") as HTMLDivElement;
const btnNewCanvas = document.getElementById("btn-new-canvas") as HTMLButtonElement;
const btnHistory = document.getElementById("btn-history") as HTMLButtonElement;
const statusDot = document.getElementById("status-dot") as HTMLSpanElement;
const revLabel = document.getElementById("rev-label") as HTMLSpanElement;
const btnUndo = document.getElementById("btn-undo") as HTMLButtonElement;
const btnRedo = document.getElementById("btn-redo") as HTMLButtonElement;
const btnMore = document.getElementById("btn-more") as HTMLButtonElement;
const drawer = document.getElementById("drawer") as HTMLElement;
const drawerInner = document.getElementById("drawer-inner") as HTMLDivElement;
const stageWrap = document.getElementById("stage-wrap") as HTMLDivElement;
const emptyState = document.getElementById("empty-state") as HTMLDivElement;
const emptyTitle = document.getElementById("empty-title") as HTMLHeadingElement;
const emptyDesc = document.getElementById("empty-desc") as HTMLParagraphElement;
const canvasFrame = document.getElementById("canvas-frame") as HTMLDivElement;
const mainImage = document.getElementById("main-image") as HTMLImageElement;
const layersOverlay = document.getElementById("layers-overlay") as HTMLDivElement;
const hotspotLayer = document.getElementById("hotspot-layer") as HTMLDivElement;
const maskCanvas = document.getElementById("mask-canvas") as HTMLCanvasElement;
const busyOverlay = document.getElementById("busy-overlay") as HTMLDivElement;
const busyText = document.getElementById("busy-text") as HTMLDivElement;
const btnBusyCancel = document.getElementById("btn-busy-cancel") as HTMLButtonElement;
const confirmOverlay = document.getElementById("confirm-overlay") as HTMLDivElement;
const confirmTitle = document.getElementById("confirm-title") as HTMLDivElement;
const confirmSub = document.getElementById("confirm-sub") as HTMLDivElement;
const btnConfirmCancel = document.getElementById("btn-confirm-cancel") as HTMLButtonElement;
const btnConfirmReplace = document.getElementById("btn-confirm-replace") as HTMLButtonElement;
const brushCursor = document.getElementById("brush-cursor") as HTMLDivElement;
const promptBarWrap = document.getElementById("prompt-bar-wrap") as HTMLDivElement;
const previewPillWrap = document.getElementById("preview-pill-wrap") as HTMLDivElement;
const previewDraftForm = document.getElementById("preview-draft-form") as HTMLFormElement;
const previewDraftInput = document.getElementById("preview-draft-input") as HTMLInputElement;
const btnCopyDraft = document.getElementById("btn-copy-draft") as HTMLButtonElement;
const previewPill = document.getElementById("preview-pill") as HTMLDivElement;
const promptForm = document.getElementById("prompt-form") as HTMLFormElement;
const promptInput = document.getElementById("prompt-input") as HTMLInputElement;
const btnPromptSubmit = document.getElementById("btn-prompt-submit") as HTMLButtonElement;
const btnAttachRef = document.getElementById("btn-attach-ref") as HTMLButtonElement;
const refChipSlot = document.getElementById("ref-chip-slot") as HTMLDivElement;
const layersBadge = document.getElementById("layers-badge") as HTMLSpanElement;
const fileInput = document.getElementById("file-input") as HTMLInputElement;
const refInput = document.getElementById("ref-input") as HTMLInputElement;
const moreMenu = document.getElementById("more-menu") as HTMLDivElement;
const historyMenu = document.getElementById("history-menu") as HTMLDivElement;
const toastEl = document.getElementById("toast") as HTMLDivElement;

// Color picker popover elements
const colorPopover = document.getElementById("color-popover") as HTMLDivElement;
const btnClosePicker = document.getElementById("btn-close-picker") as HTMLButtonElement;
const svWrap = document.getElementById("sv-wrap") as HTMLDivElement;
const svCanvas = document.getElementById("sv-canvas") as HTMLCanvasElement;
const svHandle = document.getElementById("sv-handle") as HTMLDivElement;
const hueSlider = document.getElementById("hue-slider") as HTMLInputElement;
const hexPreview = document.getElementById("hex-preview") as HTMLDivElement;
const hexInput = document.getElementById("hex-input") as HTMLInputElement;
const presetRow = document.getElementById("preset-row") as HTMLDivElement;
const btnApplyColor = document.getElementById("btn-apply-color") as HTMLButtonElement;
const applyColorDot = document.getElementById("apply-color-dot") as HTMLSpanElement;

// ---- App State ----
let state: CanvasStatePayload = {
  version: 0,
  status: "idle",
  statusMessage: "",
  activeIndex: -1,
  canUndo: false,
  canRedo: false,
  revisions: [],
  activeRevision: null,
  activeImageDataUrl: null,
  layerDataUrls: {},
};

let activeTool: ToolMode = "prompt";
let selectedObjectId: string | null = null;
let hoveredObjectId: string | null = null;
let activeLayerId: string | null = null;
let attachedRef: { name: string; path: string } | null = null;
let pendingUploadFile: File | null = null;
let pendingConfirmAction: "upload" | "new_canvas" | null = null;
let brushSize = 32;
let hasMaskStrokes = false;
let isPaintingMask = false;
let isApplyingMask = false;
let lastMaskPoint: { x: number; y: number } | null = null;
let lastLoadedRevisionId: string | null = null;
let imageLoadToken = 0;
let thumbCache = new Map<string, string>();
let pollTimer: number | null = null;
let isPolling = false;
let inFlightStateFetch: Promise<void> | null = null;
let hasFetchedFullState = false;
let hostCapabilitiesReady = false;
let canSendMessage = false;
let isDraggingDrawerControl = false;
let isDraggingCanvasLayer = false;
let lastNarrowLayout = window.innerWidth <= 680;
// Cutout Layers view state: default to hiding base image so transparent cutouts pop on checkerboard!
let showBaseInLayers = false;
let baseLayerOpacity = 1;

// Color picker HSV state
let pickerH = 4;
let pickerS = 0.77;
let pickerV = 0.92;
let pickerTargetObject: DetectedObject | null = null;
let draggingSv = false;

const mcpApp = new App({ name: "Peel Studio", version: "1.0.0" }, {});

// ---- Helpers ----
let toastTimeout: number | null = null;
function showToast(msg: string) {
  toastEl.textContent = msg;
  toastEl.classList.add("show");
  if (toastTimeout) window.clearTimeout(toastTimeout);
  toastTimeout = window.setTimeout(() => toastEl.classList.remove("show"), 2600);
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function hsvToHex(h: number, s: number, v: number): string {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toHex = (n: number) =>
    Math.round((n + m) * 255)
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function normalizeHex(hex: string): string | null {
  const clean = hex.replace(/^#/, "").trim();
  if (/^[0-9a-fA-F]{6}$/.test(clean)) return `#${clean.toUpperCase()}`;
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return `#${clean
      .split("")
      .map((c) => c + c)
      .join("")
      .toUpperCase()}`;
  }
  return null;
}

function hexToHsv(hex: string): { h: number; s: number; v: number } | null {
  const norm = normalizeHex(hex);
  if (!norm) return null;
  const clean = norm.slice(1);
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  if (h < 0) h += 360;
  const s = max === 0 ? 0 : d / max;
  return { h, s, v: max };
}

function extFromDataUrl(dataUrl: string): string {
  const match = dataUrl.match(/^data:([^;]+);/i);
  const mime = (match?.[1] || "").toLowerCase();
  if (mime.includes("jpeg") || mime.includes("jpg")) return "jpg";
  if (mime.includes("webp")) return "webp";
  if (mime.includes("gif")) return "gif";
  if (mime.includes("svg")) return "svg";
  return "png";
}

function isInteractingWithDrawer(): boolean {
  if (isDraggingDrawerControl) return true;
  const active = document.activeElement;
  if (active && drawerInner.contains(active)) {
    return active.tagName === "TEXTAREA" || active.tagName === "INPUT";
  }
  return false;
}

function extractAmbientColor(img: HTMLImageElement) {
  try {
    const c = document.createElement("canvas");
    c.width = 24;
    c.height = 24;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(img, 0, 0, 24, 24);
    const data = ctx.getImageData(0, 0, 24, 24).data;
    let r = 0, g = 0, b = 0, wSum = 0;
    for (let i = 0; i < data.length; i += 4) {
      const pr = data[i], pg = data[i + 1], pb = data[i + 2];
      const max = Math.max(pr, pg, pb);
      const min = Math.min(pr, pg, pb);
      const sat = max === 0 ? 0 : (max - min) / max;
      const weight = 0.25 + sat * 1.6;
      r += pr * weight;
      g += pg * weight;
      b += pb * weight;
      wSum += weight;
    }
    if (wSum > 0) {
      appEl.style.setProperty("--ambient-r", String(Math.round(r / wSum)));
      appEl.style.setProperty("--ambient-g", String(Math.round(g / wSum)));
      appEl.style.setProperty("--ambient-b", String(Math.round(b / wSum)));
    }
  } catch {
    // ignore
  }
}

function generateObjectThumb(obj: DetectedObject): string {
  const key = `${state.activeRevision?.id}:${obj.id}`;
  if (thumbCache.has(key)) return thumbCache.get(key)!;
  if (!mainImage.complete || mainImage.naturalWidth === 0) return "";
  try {
    const nw = mainImage.naturalWidth;
    const nh = mainImage.naturalHeight;
    const padX = obj.bbox.w * 0.12;
    const padY = obj.bbox.h * 0.12;
    const sx = Math.max(0, (obj.bbox.x - padX) * nw);
    const sy = Math.max(0, (obj.bbox.y - padY) * nh);
    const sw = Math.min(nw - sx, (obj.bbox.w + padX * 2) * nw);
    const sh = Math.min(nh - sy, (obj.bbox.h + padY * 2) * nh);
    const side = Math.min(Math.max(sw, sh, 20), nw, nh);
    const cx = sx + sw / 2;
    const cy = sy + sh / 2;
    const cropX = Math.max(0, Math.min(nw - side, cx - side / 2));
    const cropY = Math.max(0, Math.min(nh - side, cy - side / 2));
    const cropSide = Math.min(side, nw - cropX, nh - cropY);

    const c = document.createElement("canvas");
    c.width = 96;
    c.height = 96;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(mainImage, cropX, cropY, cropSide, cropSide, 0, 0, 96, 96);
    const url = c.toDataURL("image/jpeg", 0.85);
    thumbCache.set(key, url);
    return url;
  } catch {
    return "";
  }
}

// ---- Server RPC wrappers ----
async function callAppTool<T = any>(name: string, args: Record<string, unknown> = {}): Promise<T | null> {
  try {
    const res = await mcpApp.callServerTool({ name, arguments: args });
    if (res?.isError) {
      console.error(`callServerTool(${name}) returned error:`, res);
      return null;
    }
    return (res?.structuredContent as T) ?? null;
  } catch (err) {
    console.error(`callServerTool(${name}) failed`, err);
    return null;
  }
}

function adoptMutationVersion(
  res: { version?: number; activeRevision?: ActiveRevision | null } | null
) {
  if (!res || typeof res.version !== "number") return;
  if (
    res.activeRevision !== undefined &&
    (res.activeRevision?.id || null) !== (state.activeRevision?.id || null)
  ) {
    applyState(res as CanvasStatePayload);
    return;
  }
  if (res.version === state.version + 1) {
    state.version = res.version;
  } else if (res.version !== state.version) {
    void fetchFullState();
  }
}

function fetchFullState(): Promise<void> {
  if (inFlightStateFetch) return inFlightStateFetch;
  inFlightStateFetch = (async () => {
    try {
      const data = await callAppTool<CanvasStatePayload>("app_get_state");
      if (data) {
        hasFetchedFullState = true;
        applyState(data);
      }
    } finally {
      inFlightStateFetch = null;
    }
  })();
  return inFlightStateFetch;
}

function startLiveSync() {
  if (pollTimer !== null) return;
  pollTimer = window.setInterval(async () => {
    if (document.visibilityState === "hidden" || isPolling) return;
    isPolling = true;
    try {
      const poll = await callAppTool<{
        version: number;
        status: "idle" | "analyzing" | "editing";
        statusMessage: string;
      }>("app_poll_version");
      if (!poll) return;
      if (poll.version !== state.version) {
        await fetchFullState();
      }
    } finally {
      isPolling = false;
    }
  }, 1500);
}

function stopPolling() {
  // Keep lightweight version polling running so external agent edits sync live
}

const MAX_ACTION_SUMMARY_LEN = 500;

function toSingleLine(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
}

function truncateWithEllipsis(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  if (maxLen <= 1) return "…".slice(0, Math.max(0, maxLen));
  let cut = maxLen - 1;
  const code = text.charCodeAt(cut - 1);
  if (code >= 0xd800 && code <= 0xdbff) {
    cut -= 1;
  }
  return `${text.slice(0, cut).trimEnd()}…`;
}

function formatActionChatMessage(
  actionType: string,
  payload: Record<string, unknown>,
  statusLabel: string
): string {
  let text: string;
  switch (actionType) {
    case "generate_new":
    case "prompt_edit": {
      const verb = actionType === "generate_new" ? "Generate" : "Edit";
      const prompt = toSingleLine(payload.prompt);
      const hasRef =
        typeof payload.reference_image_path === "string" &&
        payload.reference_image_path.trim().length > 0;
      const suffix = hasRef ? " (with reference image)" : "";
      if (!prompt) {
        text = `[Peel Studio] ${verb}${suffix}`;
      } else {
        const prefix = `[Peel Studio] ${verb}: `;
        const maxPromptLen = MAX_ACTION_SUMMARY_LEN - prefix.length - suffix.length;
        text = `${prefix}${truncateWithEllipsis(prompt, maxPromptLen)}${suffix}`;
      }
      break;
    }
    case "analyze_objects":
      text = "[Peel Studio] Analyze objects";
      break;
    case "recolor_object": {
      const title = toSingleLine(payload.object_title) || "object";
      const hex = toSingleLine(payload.target_hex);
      text = hex
        ? `[Peel Studio] Recolor ${title} to ${hex}`
        : `[Peel Studio] Recolor ${title}`;
      break;
    }
    case "edit_object": {
      const title = toSingleLine(payload.object_title) || "object";
      const edit = toSingleLine(payload.new_description_or_edit);
      text = edit
        ? `[Peel Studio] Edit ${title}: ${edit}`
        : `[Peel Studio] Edit ${title}`;
      break;
    }
    case "delete_object": {
      const title = toSingleLine(payload.object_title) || "object";
      text = `[Peel Studio] Remove ${title}`;
      break;
    }
    case "restyle": {
      const styleName = toSingleLine(payload.style_name) || "new style";
      text = `[Peel Studio] Restyle as ${styleName}`;
      break;
    }
    case "resize": {
      const ratio = toSingleLine(payload.aspect_ratio);
      text = ratio ? `[Peel Studio] Resize to ${ratio}` : "[Peel Studio] Resize";
      break;
    }
    case "erase_region":
      text = "[Peel Studio] Erase painted region";
      break;
    case "extract_layer": {
      const title = toSingleLine(payload.object_title) || "object";
      text = `[Peel Studio] Extract cutout: ${title}`;
      break;
    }
    default: {
      const fallback = toSingleLine(statusLabel) || toSingleLine(actionType) || "Action";
      text = `[Peel Studio] ${fallback}`;
      break;
    }
  }
  return truncateWithEllipsis(toSingleLine(text), MAX_ACTION_SUMMARY_LEN);
}

async function resetStatusToIdle() {
  const resetRes = await callAppTool<{ version?: number }>("app_set_status", {
    status: "idle",
    message: "",
  });
  adoptMutationVersion(resetRes);
  state.status = "idle";
  state.statusMessage = "";
  renderAll();
}

async function dispatchAgentAction(
  actionType: string,
  payload: Record<string, unknown>,
  statusMode: "analyzing" | "editing",
  statusLabel: string
): Promise<boolean> {
  if (!canSendMessage) {
    showToast("Open Peel Studio inside a conversation side pane to run AI edits.");
    return false;
  }
  if (state.status !== "idle") return false;

  const rev = state.activeRevision;
  const chatText = formatActionChatMessage(actionType, payload, statusLabel);

  state.status = statusMode;
  state.statusMessage = statusLabel;
  renderAll();
  startLiveSync();

  const statusRes = await callAppTool<{ version?: number }>("app_set_status", {
    status: statusMode,
    message: statusLabel,
  });
  adoptMutationVersion(statusRes);

  const queueRes = await callAppTool<{ actionId?: string }>("app_queue_action", {
    action: actionType,
    summary: chatText,
    image_path: rev ? rev.imagePath : null,
    revision_id: rev ? rev.id : null,
    payload,
  });
  const actionId =
    typeof queueRes?.actionId === "string" && queueRes.actionId.trim()
      ? queueRes.actionId
      : null;
  if (!actionId) {
    await resetStatusToIdle();
    showToast("Could not queue edit request.");
    return false;
  }

  try {
    const sendRes = await mcpApp.sendMessage({
      role: "user",
      content: [{ type: "text", text: chatText }],
    });
    if (sendRes?.isError) {
      throw new Error("Host rejected edit request message.");
    }
    return true;
  } catch (err) {
    console.error("sendMessage failed", err);
    await callAppTool("app_cancel_action", { action_id: actionId });
    await resetStatusToIdle();
    showToast("Could not send edit request to conversation.");
    return false;
  }
}

// ---- Apply incoming state ----
function applyState(next: CanvasStatePayload) {
  const prevRev = state.activeRevision;
  const prevRevId = prevRev?.id || null;
  const prevStatus = state.status;
  const prevHasImage = Boolean(prevRev && state.activeImageDataUrl);
  const prevObjectsSig = prevRev
    ? `${prevRev.objectsAnalyzed}:${prevRev.objects.map((o) => o.id).join(",")}`
    : "";
  const prevLayersSig = prevRev ? prevRev.layers.map((l) => l.id).join(",") : "";

  const mergedImage =
    next.activeImageDataUrl !== undefined
      ? next.activeImageDataUrl
      : state.activeImageDataUrl;
  const mergedLayers =
    next.layerDataUrls !== undefined ? next.layerDataUrls : state.layerDataUrls;

  state = {
    ...next,
    activeImageDataUrl: mergedImage,
    layerDataUrls: mergedLayers,
  };

  const nextRev = state.activeRevision;
  const newRevId = nextRev?.id || null;
  const missingLayerData = Boolean(
    nextRev?.layers?.some((l) => !state.layerDataUrls?.[l.id])
  );
  if (newRevId !== prevRevId) {
    selectedObjectId = null;
    hoveredObjectId = null;
    activeLayerId = null;
    closeColorPopover();
    clearMaskCanvas();
    if (next.activeImageDataUrl === undefined && newRevId) {
      // Model tool result only sends light metadata; fetch full image bytes
      fetchFullState();
      return;
    }
  } else if (missingLayerData && next.layerDataUrls === undefined) {
    fetchFullState();
    return;
  }

  const nextHasImage = Boolean(nextRev && state.activeImageDataUrl);
  const nextObjectsSig = nextRev
    ? `${nextRev.objectsAnalyzed}:${nextRev.objects.map((o) => o.id).join(",")}`
    : "";
  const nextLayersSig = nextRev ? nextRev.layers.map((l) => l.id).join(",") : "";

  const structureUnchanged =
    newRevId === prevRevId &&
    state.status === prevStatus &&
    nextHasImage === prevHasImage &&
    nextObjectsSig === prevObjectsSig &&
    nextLayersSig === prevLayersSig;

  startLiveSync();

  renderAll({
    skipDrawer: structureUnchanged && isInteractingWithDrawer(),
    skipLayersOverlay:
      structureUnchanged && (isDraggingCanvasLayer || isDraggingDrawerControl),
  });
}

// ---- Rendering ----
function renderAll(opts?: { skipDrawer?: boolean; skipLayersOverlay?: boolean }) {
  const rev = state.activeRevision;
  const hasActiveImage = Boolean(rev && state.activeImageDataUrl);
  const isBusy = state.status !== "idle";
  const isPreviewMode = hostCapabilitiesReady && !canSendMessage;

  if (
    isPreviewMode &&
    (activeTool === "restyle" || activeTool === "resize" || activeTool === "erase")
  ) {
    activeTool = "prompt";
  }

  if (isBusy && !confirmOverlay.classList.contains("hidden")) {
    closeConfirmOverlay();
  }

  // Topbar
  btnNewCanvas.disabled = isBusy;
  btnHistory.disabled = isBusy || !state.revisions.length;
  btnUndo.disabled = !state.canUndo || isBusy;
  btnRedo.disabled = !state.canRedo || isBusy;
  statusDot.classList.toggle("busy", isBusy);

  if (rev) {
    revLabel.textContent = isBusy
      ? state.statusMessage || (state.status === "analyzing" ? "Analyzing…" : "Editing…")
      : `v${state.activeIndex + 1} · ${rev.editSummary}`;
  } else {
    revLabel.textContent = isBusy ? state.statusMessage || "Generating…" : "Peel Studio";
  }

  // Layers badge
  const layerCount = rev?.layers?.length || 0;
  layersBadge.textContent = String(layerCount);
  layersBadge.style.display = layerCount > 0 ? "flex" : "none";

  // Tool rail active, disabled, and ARIA state
  document.querySelectorAll<HTMLButtonElement>(".rail-btn").forEach((btn) => {
    const tool = btn.dataset.tool as ToolMode | undefined;
    if (!tool) return;
    const isAiOnlyTool = tool === "restyle" || tool === "resize" || tool === "erase";
    const disabled = isPreviewMode && isAiOnlyTool;
    const isActive = tool === activeTool;
    btn.disabled = disabled;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-pressed", String(isActive));

    const baseLabel = tool === "prompt" && isPreviewMode ? "Canvas view" : TOOL_LABELS[tool];
    const label = disabled ? `${baseLabel} (connect an active chat first)` : baseLabel;
    btn.dataset.tooltip = label;
    btn.setAttribute("aria-label", label);
  });

  // Main stage
  if (!hasActiveImage) {
    emptyState.style.display = "flex";
    canvasFrame.style.display = "none";
    lastLoadedRevisionId = null;
    if (rev && !state.activeImageDataUrl) {
      emptyTitle.textContent = "Missing image file";
      emptyDesc.textContent =
        "Image file not found on disk — upload a new image or switch revision.";
    } else if (isPreviewMode) {
      emptyTitle.textContent = "Start a chat to generate, or drop an image";
      emptyDesc.textContent =
        'Send a first message in chat (like "Open Peel Studio") to connect AI generation & edits, or click / drag an image here to inspect and export layers.';
    } else {
      emptyTitle.textContent = "Drop an image or generate one";
      emptyDesc.textContent =
        "Click to pick a file, drag & drop an image here, or describe a scene below to create one with Nano Banana 3.";
    }
    promptInput.placeholder = "Describe an image to generate…";
  } else {
    emptyState.style.display = "none";
    canvasFrame.style.display = "inline-block";
    promptInput.placeholder = "Describe your edit";

    const dataUrl = state.activeImageDataUrl!;
    if (lastLoadedRevisionId !== rev!.id || mainImage.src !== dataUrl) {
      const sameSrc = mainImage.src === dataUrl;
      lastLoadedRevisionId = rev!.id;
      const token = ++imageLoadToken;
      let handled = false;
      const onReady = () => {
        if (handled || token !== imageLoadToken) return;
        handled = true;
        extractAmbientColor(mainImage);
        syncMaskCanvasSize();
        thumbCache.clear();
        if (activeTool === "select" || activeTool === "resize") renderDrawer();
      };
      if (sameSrc && mainImage.complete && mainImage.naturalWidth > 0) {
        onReady();
      } else {
        mainImage.onload = onReady;
        mainImage.src = dataUrl;
      }
    }
  }

  // Checkerboard & base image visibility when in Cutout Layers mode
  const inLayersMode = activeTool === "layers" && hasActiveImage;
  canvasFrame.classList.toggle("checkerboard", inLayersMode);
  if (inLayersMode) {
    mainImage.style.opacity = showBaseInLayers ? String(baseLayerOpacity) : "0";
  } else {
    mainImage.style.opacity = "1";
  }

  // Busy overlay on canvas
  busyOverlay.classList.toggle("hidden", !isBusy);
  busyText.textContent =
    state.statusMessage ||
    (state.status === "analyzing" ? "Analyzing your image…" : "Editing…");

  // Preview mode bar vs active prompt bar
  previewPillWrap.classList.toggle("hidden", !isPreviewMode);
  if (isPreviewMode) {
    previewDraftForm.classList.toggle("hidden", hasActiveImage);
    previewPill.textContent = hasActiveImage
      ? 'Read-only preview — send a message in chat or open Peel Studio in an active conversation side pane for AI edits.'
      : 'No active chat connected yet — paste into chat on the left (or send "Open Peel Studio") to unlock AI edits.';
    updatePreviewCopyButton();
  }
  const hidePromptBar =
    isPreviewMode ||
    (Boolean(rev) && !hasActiveImage) ||
    (activeTool !== "prompt" && hasActiveImage);
  promptBarWrap.classList.toggle("hidden", hidePromptBar);

  // Mask canvas active only in erase mode
  const eraseActive = activeTool === "erase" && hasActiveImage && !isBusy && canSendMessage;
  maskCanvas.classList.toggle("active", eraseActive);
  if (eraseActive) {
    syncMaskCanvasSize();
  } else {
    brushCursor.classList.remove("visible");
  }

  if (!opts?.skipLayersOverlay) {
    renderExtractedLayersOverlay();
  }
  renderHotspots();
  if (!opts?.skipDrawer) {
    renderDrawer();
  }
  renderRefChip();
  updatePromptSubmitBtn();
}

function getEffectiveActiveLayerId(rev: ActiveRevision): string | null {
  const visibleLayers = rev.layers.filter((l) => l.visible && state.layerDataUrls?.[l.id]);
  if (!visibleLayers.length) return null;
  if (activeLayerId && visibleLayers.some((l) => l.id === activeLayerId)) {
    return activeLayerId;
  }
  return visibleLayers[visibleLayers.length - 1].id;
}

function syncActiveLayerVisuals() {
  const rev = state.activeRevision;
  if (!rev) return;
  const effectiveId = getEffectiveActiveLayerId(rev);
  drawerInner.querySelectorAll<HTMLElement>(".layer-card[data-layer-id]").forEach((card) => {
    card.classList.toggle("active", card.dataset.layerId === effectiveId);
  });
  layersOverlay.querySelectorAll<HTMLImageElement>(".layer-overlay-img").forEach((img) => {
    const isActive = img.dataset.layerId === effectiveId;
    img.classList.toggle("active-layer", isActive);
    img.style.zIndex = isActive ? "2" : "1";
  });
}

function renderExtractedLayersOverlay() {
  layersOverlay.innerHTML = "";
  const rev = state.activeRevision;
  if (!rev || !state.activeImageDataUrl || activeTool !== "layers") return;
  const effectiveActiveId = getEffectiveActiveLayerId(rev);

  for (const layer of rev.layers) {
    if (!layer.visible) continue;
    const url = state.layerDataUrls?.[layer.id];
    if (!url) continue;
    const isActive = layer.id === effectiveActiveId;
    const img = document.createElement("img");
    img.src = url;
    img.dataset.layerId = layer.id;
    img.className = "layer-overlay-img" + (isActive ? " active-layer" : "");
    img.draggable = false;
    img.style.opacity = String(layer.opacity);
    img.style.transform = `translate(${layer.x}%, ${layer.y}%) scale(${layer.scale})`;
    img.style.zIndex = isActive ? "2" : "1";
    img.title = `Drag to move ${layer.name}`;

    // Interactive drag-to-move right on the canvas (clamped to [-85, 85]%)
    let dragging = false;
    let startClientX = 0;
    let startClientY = 0;
    let origX = layer.x;
    let origY = layer.y;

    img.addEventListener("pointerdown", (e) => {
      if (!img.classList.contains("active-layer")) return;
      e.preventDefault();
      img.setPointerCapture(e.pointerId);
      dragging = true;
      isDraggingCanvasLayer = true;
      startClientX = e.clientX;
      startClientY = e.clientY;
      origX = layer.x;
      origY = layer.y;
    });
    img.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const rect = canvasFrame.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dxPct = ((e.clientX - startClientX) / rect.width) * 100;
      const dyPct = ((e.clientY - startClientY) / rect.height) * 100;
      const clampedX = Math.max(-85, Math.min(85, origX + dxPct));
      const clampedY = Math.max(-85, Math.min(85, origY + dyPct));
      layer.x = Math.round(clampedX * 10) / 10;
      layer.y = Math.round(clampedY * 10) / 10;
      img.style.transform = `translate(${layer.x}%, ${layer.y}%) scale(${layer.scale})`;
    });
    const finishDrag = async (commit: boolean) => {
      if (!dragging) return;
      dragging = false;
      isDraggingCanvasLayer = false;
      if (!commit) {
        layer.x = origX;
        layer.y = origY;
        img.style.transform = `translate(${layer.x}%, ${layer.y}%) scale(${layer.scale})`;
        return;
      }
      const res = await callAppTool<CanvasStatePayload>("app_update_layer", {
        layer_id: layer.id,
        x: layer.x,
        y: layer.y,
      });
      adoptMutationVersion(res);
    };
    img.addEventListener("pointerup", () => {
      void finishDrag(true);
    });
    img.addEventListener("pointercancel", () => {
      void finishDrag(false);
    });

    layersOverlay.appendChild(img);
  }
}

function renderHotspots() {
  hotspotLayer.innerHTML = "";
  const rev = state.activeRevision;
  if (
    !rev ||
    !state.activeImageDataUrl ||
    activeTool !== "select" ||
    state.status !== "idle" ||
    !rev.objects.length
  ) {
    return;
  }

  for (const obj of rev.objects) {
    const dot = document.createElement("button");
    dot.type = "button";
    dot.className = "hotspot-dot";
    dot.dataset.id = obj.id;
    dot.style.left = `${obj.hotspot.x * 100}%`;
    dot.style.top = `${obj.hotspot.y * 100}%`;
    dot.setAttribute("aria-label", obj.title);

    if (obj.hotspot.y < 0.16) dot.classList.add("label-below");
    if (obj.hotspot.x < 0.2) dot.classList.add("label-left");
    else if (obj.hotspot.x > 0.8) dot.classList.add("label-right");

    if (selectedObjectId) {
      if (selectedObjectId === obj.id) dot.classList.add("highlighted");
      else dot.classList.add("dimmed");
    } else if (hoveredObjectId === obj.id) {
      dot.classList.add("highlighted");
    }

    const label = document.createElement("span");
    label.className = "hotspot-label";
    label.textContent = obj.title;
    dot.appendChild(label);

    dot.addEventListener("mouseenter", () => {
      hoveredObjectId = obj.id;
      syncHoverVisuals();
    });
    dot.addEventListener("mouseleave", () => {
      hoveredObjectId = null;
      syncHoverVisuals();
    });
    dot.addEventListener("click", (e) => {
      e.stopPropagation();
      selectedObjectId = obj.id;
      closeColorPopover();
      renderAll();
    });

    hotspotLayer.appendChild(dot);
  }
}

function syncHoverVisuals() {
  document.querySelectorAll<HTMLElement>(".object-card").forEach((el) => {
    el.classList.toggle("hovered", el.dataset.id === hoveredObjectId);
  });
  // Update hotspot classes in place — NEVER destroy/recreate DOM nodes on hover!
  hotspotLayer.querySelectorAll<HTMLElement>(".hotspot-dot").forEach((dot) => {
    const id = dot.dataset.id;
    if (selectedObjectId) {
      dot.classList.toggle("highlighted", id === selectedObjectId);
      dot.classList.toggle("dimmed", id !== selectedObjectId);
    } else {
      dot.classList.toggle("highlighted", id === hoveredObjectId);
      dot.classList.remove("dimmed");
    }
  });
}

function renderDrawer() {
  const rev = state.activeRevision;
  if (activeTool === "prompt" || !rev || !state.activeImageDataUrl) {
    drawer.classList.add("hidden");
    drawer.classList.remove("narrow");
    canvasFrame.classList.remove("has-drawer");
    return;
  }

  drawer.classList.remove("hidden");
  canvasFrame.classList.add("has-drawer");
  drawer.classList.toggle("narrow", activeTool === "resize" || activeTool === "erase");
  drawerInner.innerHTML = "";

  if (activeTool === "select") {
    renderSelectDrawer(rev);
  } else if (activeTool === "restyle") {
    renderRestyleDrawer();
  } else if (activeTool === "resize") {
    renderResizeDrawer();
  } else if (activeTool === "erase") {
    renderEraseDrawer();
  } else if (activeTool === "layers") {
    renderLayersDrawer(rev);
  }
}

function renderSelectDrawer(rev: ActiveRevision) {
  const isBusy = state.status !== "idle";
  const aiDisabled = isBusy || !canSendMessage;

  // Analyzing skeleton state (just like Gemini!)
  if (state.status === "analyzing") {
    drawerInner.innerHTML = `
      <div class="drawer-title"><span>Analyzing your image…</span></div>
      <div class="skeleton-card"></div>
      <div class="skeleton-card"></div>
      <div class="skeleton-card"></div>
      <div class="skeleton-card"></div>
    `;
    return;
  }

  // Object Detail sub-panel
  const selected = rev.objects.find((o) => o.id === selectedObjectId) || null;
  if (selected) {
    const header = document.createElement("div");
    header.className = "detail-header";
    header.innerHTML = `
      <button id="btn-back-select" class="icon-btn" type="button" title="Back to objects" aria-label="Back to objects">
        <svg viewBox="0 0 24 24"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
      </button>
      <h2>${escapeHtml(selected.title)}</h2>
      <button id="btn-delete-obj" class="icon-btn ghost" type="button" title="Delete ${escapeHtml(selected.title)}" aria-label="Delete ${escapeHtml(selected.title)}" ${aiDisabled ? "disabled" : ""}>
        <svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
      </button>
    `;
    drawerInner.appendChild(header);

    header.querySelector("#btn-back-select")?.addEventListener("click", () => {
      selectedObjectId = null;
      closeColorPopover();
      renderAll();
    });
    header.querySelector("#btn-delete-obj")?.addEventListener("click", () => {
      closeColorPopover();
      dispatchAgentAction(
        "delete_object",
        {
          object_title: selected.title,
          object_description: selected.description,
          hotspot: selected.hotspot,
        },
        "editing",
        `Removing ${selected.title}…`
      );
    });

    // RECOLOR section
    const recLabel = document.createElement("div");
    recLabel.className = "section-label";
    recLabel.textContent = "Recolor";
    drawerInner.appendChild(recLabel);

    const recRow = document.createElement("div");
    recRow.className = "recolor-row";
    const swatches = selected.colors.length ? selected.colors : ["#F5CC13", "#1A1A1A"];
    for (const hex of swatches) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "recolor-swatch";
      btn.style.background = hex;
      btn.title = `Recolor from ${hex}`;
      btn.setAttribute("aria-label", `Recolor from ${hex}`);
      btn.disabled = aiDisabled;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        openColorPopover(selected, hex, e.currentTarget as HTMLElement);
      });
      recRow.appendChild(btn);
    }

    const wheelBtn = document.createElement("button");
    wheelBtn.type = "button";
    wheelBtn.className = "recolor-wheel";
    wheelBtn.title = "Choose a custom color";
    wheelBtn.setAttribute("aria-label", "Choose a custom color");
    wheelBtn.disabled = aiDisabled;
    wheelBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openColorPopover(selected, swatches[0] || "#EA4335", e.currentTarget as HTMLElement);
    });
    recRow.appendChild(wheelBtn);
    drawerInner.appendChild(recRow);

    // TYPE YOUR EDITS section (prefilled with object description, just like Gemini!)
    const editLabel = document.createElement("div");
    editLabel.className = "section-label";
    editLabel.textContent = "Type your edits";
    drawerInner.appendChild(editLabel);

    const editBox = document.createElement("div");
    editBox.className = "edit-box";
    const ta = document.createElement("textarea");
    ta.value = selected.description;
    ta.placeholder = `Edit ${selected.title}…`;
    ta.setAttribute("aria-label", `Edit ${selected.title}`);
    ta.disabled = aiDisabled;

    const sendBtn = document.createElement("button");
    sendBtn.type = "button";
    sendBtn.className = "icon-btn";
    sendBtn.title = "Apply object edit";
    sendBtn.setAttribute("aria-label", "Apply object edit");
    sendBtn.disabled = true;
    sendBtn.innerHTML = `<svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></svg>`;

    const updateSendEnabled = () => {
      sendBtn.disabled =
        aiDisabled ||
        ta.value.trim().length === 0 ||
        ta.value.trim() === selected.description.trim();
    };
    ta.addEventListener("input", updateSendEnabled);
    ta.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        if (!sendBtn.disabled) sendBtn.click();
      }
    });
    sendBtn.addEventListener("click", () => {
      const instruction = ta.value.trim();
      if (!instruction || aiDisabled) return;
      closeColorPopover();
      dispatchAgentAction(
        "edit_object",
        {
          object_title: selected.title,
          original_description: selected.description,
          new_description_or_edit: instruction,
          hotspot: selected.hotspot,
        },
        "editing",
        `Editing ${selected.title}…`
      );
    });

    editBox.appendChild(ta);
    editBox.appendChild(sendBtn);
    drawerInner.appendChild(editBox);

    // Auto-focus prefilled description with cursor at end (matching Gemini)
    if (!aiDisabled) {
      requestAnimationFrame(() => {
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
      });
    }

    // Bonus Antigravity action: Isolate as transparent PNG layer
    const isolateBtn = document.createElement("button");
    isolateBtn.type = "button";
    isolateBtn.className = "pill-action-btn";
    isolateBtn.disabled = aiDisabled;
    isolateBtn.innerHTML = `
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><polygon points="12 3 21 8 12 13 3 8 12 3"/><polyline points="3 13 12 18 21 13"/></svg>
      <span>Extract transparent PNG layer</span>
    `;
    isolateBtn.addEventListener("click", () => {
      closeColorPopover();
      dispatchAgentAction(
        "extract_layer",
        {
          object_id: selected.id,
          object_title: selected.title,
          object_description: selected.description,
        },
        "editing",
        `Extracting ${selected.title} cutout…`
      );
    });
    drawerInner.appendChild(isolateBtn);
    return;
  }

  // Top-level Select objects list
  const titleRow = document.createElement("div");
  titleRow.className = "drawer-title";
  titleRow.innerHTML = `
    <span>Select</span>
    <button id="btn-reanalyze" class="icon-btn ghost" type="button" style="width:28px;height:28px" title="Re-analyze objects" aria-label="Re-analyze objects" ${aiDisabled ? "disabled" : ""}>
      <svg viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>
    </button>
  `;
  drawerInner.appendChild(titleRow);
  titleRow.querySelector("#btn-reanalyze")?.addEventListener("click", () => {
    triggerObjectAnalysis();
  });

  if (!rev.objects.length) {
    const emptyNote = document.createElement("button");
    emptyNote.type = "button";
    emptyNote.className = "pill-action-btn";
    emptyNote.disabled = aiDisabled;
    emptyNote.textContent = canSendMessage
      ? "Detect selectable objects"
      : "Open in side pane to detect objects";
    emptyNote.addEventListener("click", () => triggerObjectAnalysis());
    drawerInner.appendChild(emptyNote);
    return;
  }

  for (const obj of rev.objects) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "object-card";
    card.dataset.id = obj.id;
    if (hoveredObjectId === obj.id) card.classList.add("hovered");

    const thumbUrl = generateObjectThumb(obj);
    const dotsHtml = (obj.colors || [])
      .slice(0, 3)
      .map((c) => `<span class="swatch-dot-xs" style="background:${escapeHtml(c)}"></span>`)
      .join("");

    card.innerHTML = `
      <img class="object-thumb" src="${thumbUrl}" alt="${escapeHtml(obj.title)}" />
      <div class="object-meta">
        <div class="object-name">${escapeHtml(obj.title)}</div>
        <div class="object-desc">${escapeHtml(obj.description)}</div>
        ${dotsHtml ? `<div class="swatch-dots">${dotsHtml}</div>` : ""}
      </div>
      <svg class="chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>
    `;

    card.addEventListener("mouseenter", () => {
      hoveredObjectId = obj.id;
      syncHoverVisuals();
    });
    card.addEventListener("mouseleave", () => {
      hoveredObjectId = null;
      syncHoverVisuals();
    });
    card.addEventListener("click", () => {
      selectedObjectId = obj.id;
      renderAll();
    });

    drawerInner.appendChild(card);
  }
}

function renderRestyleDrawer() {
  const isBusy = state.status !== "idle";
  const aiDisabled = isBusy || !canSendMessage;
  const heading = document.createElement("div");
  heading.className = "drawer-title";
  heading.textContent = "Restyle";
  drawerInner.appendChild(heading);

  for (const group of RESTYLE_GROUPS) {
    const gt = document.createElement("div");
    gt.className = "restyle-group-title";
    gt.textContent = group.heading;
    drawerInner.appendChild(gt);

    const grid = document.createElement("div");
    grid.className = "restyle-grid";

    for (const item of group.items) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "restyle-card";
      card.disabled = aiDisabled;
      card.innerHTML = `
        <div class="restyle-swatch" style="background:${item.bg}">${item.tag}</div>
        <div class="restyle-name">${escapeHtml(item.name)}</div>
      `;
      card.addEventListener("click", () => {
        dispatchAgentAction(
          "restyle",
          { style_name: item.name, style_prompt: item.prompt },
          "editing",
          `Restyling to ${item.name}…`
        );
      });
      grid.appendChild(card);
    }
    drawerInner.appendChild(grid);
  }
}

function detectCurrentAspectRatio(): string | null {
  if (!mainImage.naturalWidth || !mainImage.naturalHeight) return null;
  const r = mainImage.naturalWidth / mainImage.naturalHeight;
  const targets: Array<{ ratio: string; val: number }> = [
    { ratio: "16:9", val: 16 / 9 },
    { ratio: "4:3", val: 4 / 3 },
    { ratio: "1:1", val: 1 },
    { ratio: "3:4", val: 3 / 4 },
    { ratio: "9:16", val: 9 / 16 },
  ];
  let best = targets[0];
  let bestDiff = Math.abs(r - best.val);
  for (const t of targets.slice(1)) {
    const d = Math.abs(r - t.val);
    if (d < bestDiff) {
      best = t;
      bestDiff = d;
    }
  }
  return bestDiff < 0.16 ? best.ratio : null;
}

function renderResizeDrawer() {
  const isBusy = state.status !== "idle";
  const aiDisabled = isBusy || !canSendMessage;
  const heading = document.createElement("div");
  heading.className = "drawer-title-sm";
  heading.textContent = "Resize";
  drawerInner.appendChild(heading);

  const list = document.createElement("div");
  list.className = "resize-list";
  const currentRatio = detectCurrentAspectRatio();

  for (const r of RESIZE_RATIOS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "resize-pill" + (currentRatio === r.ratio ? " active" : "");
    btn.disabled = aiDisabled;
    btn.innerHTML = `
      <span class="ratio-box-wrap"><span class="ratio-box" style="width:${r.w}px;height:${r.h}px"></span></span>
      <span>${r.ratio}</span>
    `;
    btn.addEventListener("click", () => {
      if (currentRatio === r.ratio) {
        showToast(`Already ${r.ratio}`);
        return;
      }
      dispatchAgentAction(
        "resize",
        { aspect_ratio: r.ratio },
        "editing",
        `Reframing to ${r.ratio}…`
      );
    });
    list.appendChild(btn);
  }
  drawerInner.appendChild(list);
}

function renderEraseDrawer() {
  const isBusy = state.status !== "idle";
  const canConfirm = hasMaskStrokes && !isBusy && !isApplyingMask && canSendMessage;
  const heading = document.createElement("div");
  heading.className = "drawer-title-sm";
  heading.textContent = "Erase";
  drawerInner.appendChild(heading);

  const strip = document.createElement("div");
  strip.className = "erase-strip";

  const confirmBtn = document.createElement("button");
  confirmBtn.type = "button";
  confirmBtn.className = "icon-btn" + (canConfirm ? " erase-ready" : "");
  confirmBtn.title = hasMaskStrokes ? "Apply Erase" : "Paint an area to erase first";
  confirmBtn.setAttribute("aria-label", "Apply erase");
  confirmBtn.disabled = !canConfirm;
  confirmBtn.innerHTML = `<svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>`;
  confirmBtn.addEventListener("click", () => applyEraseMask());

  // Signature tapered vertical slider (wide at top = large brush, narrow at bottom = small brush)
  const sliderWrap = document.createElement("div");
  sliderWrap.className = "tapered-slider-wrap";
  sliderWrap.title = `Brush size: ${brushSize}px`;
  sliderWrap.setAttribute("role", "slider");
  sliderWrap.setAttribute("tabindex", "0");
  sliderWrap.setAttribute("aria-label", "Erase brush size");
  sliderWrap.setAttribute("aria-valuemin", "8");
  sliderWrap.setAttribute("aria-valuemax", "80");
  sliderWrap.setAttribute("aria-valuenow", String(brushSize));
  sliderWrap.setAttribute("aria-orientation", window.innerWidth <= 680 ? "horizontal" : "vertical");

  const pct = (brushSize - 8) / (80 - 8); // 0 = bottom (small), 1 = top (large)
  const track = document.createElement("div");
  track.className = "tapered-track";
  const fill = document.createElement("div");
  fill.className = "tapered-fill";
  const thumb = document.createElement("div");
  thumb.className = "tapered-thumb";

  const applySliderVisual = (t: number) => {
    const isHorizontal = window.innerWidth <= 680;
    sliderWrap.setAttribute("aria-orientation", isHorizontal ? "horizontal" : "vertical");
    if (isHorizontal) {
      fill.style.width = `${Math.round(t * 100)}%`;
      fill.style.height = "100%";
      fill.style.top = "0";
      fill.style.bottom = "0";
      thumb.style.left = `${Math.round(t * 100)}%`;
      thumb.style.top = "50%";
    } else {
      fill.style.width = "100%";
      fill.style.height = `${Math.round(t * 100)}%`;
      fill.style.top = "auto";
      fill.style.bottom = "0";
      thumb.style.left = "50%";
      thumb.style.top = `${Math.round((1 - t) * 100)}%`;
    }
    sliderWrap.title = `Brush size: ${brushSize}px`;
    sliderWrap.setAttribute("aria-valuenow", String(brushSize));
  };
  applySliderVisual(pct);

  track.appendChild(fill);
  sliderWrap.appendChild(track);
  sliderWrap.appendChild(thumb);

  let draggingSlider = false;
  const updateBrushFromPointer = (e: PointerEvent) => {
    const rect = sliderWrap.getBoundingClientRect();
    const isHorizontal = rect.width > rect.height;
    let t = isHorizontal
      ? (e.clientX - rect.left) / Math.max(rect.width, 1)
      : 1 - (e.clientY - rect.top) / Math.max(rect.height, 1);
    t = Math.max(0, Math.min(1, t));
    brushSize = Math.round(8 + t * (80 - 8));
    applySliderVisual(t);
  };

  sliderWrap.addEventListener("pointerdown", (e) => {
    draggingSlider = true;
    isDraggingDrawerControl = true;
    sliderWrap.setPointerCapture(e.pointerId);
    updateBrushFromPointer(e);
  });
  sliderWrap.addEventListener("pointermove", (e) => {
    if (draggingSlider) updateBrushFromPointer(e);
  });
  const endSliderDrag = () => {
    draggingSlider = false;
    isDraggingDrawerControl = false;
  };
  sliderWrap.addEventListener("pointerup", endSliderDrag);
  sliderWrap.addEventListener("pointercancel", endSliderDrag);
  sliderWrap.addEventListener("keydown", (e) => {
    let next = brushSize;
    if (e.key === "ArrowUp" || e.key === "ArrowRight") next = Math.min(80, brushSize + 4);
    else if (e.key === "ArrowDown" || e.key === "ArrowLeft") next = Math.max(8, brushSize - 4);
    else if (e.key === "Home") next = 8;
    else if (e.key === "End") next = 80;
    else return;
    e.preventDefault();
    brushSize = next;
    applySliderVisual((brushSize - 8) / (80 - 8));
  });

  const cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.className = "icon-btn";
  cancelBtn.title = "Clear erase strokes";
  cancelBtn.setAttribute("aria-label", "Clear erase strokes");
  cancelBtn.innerHTML = `<svg viewBox="0 0 24 24"><path d="M18 6L6 18M6 6l12 12"/></svg>`;
  cancelBtn.addEventListener("click", () => {
    clearMaskCanvas();
    renderDrawer();
  });

  strip.appendChild(confirmBtn);
  strip.appendChild(sliderWrap);
  strip.appendChild(cancelBtn);
  drawerInner.appendChild(strip);
}

const EYE_OPEN_SVG =
  '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>';
const EYE_OFF_SVG =
  '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/>';

async function exportImage(baseName: string, dataUrl: string) {
  const ext = extFromDataUrl(dataUrl);
  const cleanBase = baseName.replace(/\.[^.]+$/, "");
  const filename = `${cleanBase}.${ext}`;
  // Always persist to plugin exports folder (reliable inside sandboxed iframes)
  const saved = await callAppTool<{ savedPath: string; mimeType?: string; ext?: string }>(
    "app_save_export",
    {
      filename,
      data_url: dataUrl,
    }
  );
  // Also trigger browser download where supported
  try {
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } catch {
    // ignore if sandbox blocks anchor download
  }
  const savedExt = (saved?.ext || ext).replace(/^\./, "").toUpperCase();
  if (saved?.savedPath) {
    showToast(`Saved ${savedExt} → ${saved.savedPath.split("/").slice(-2).join("/")}`);
  } else {
    showToast(`Downloaded ${filename}`);
  }
}

function renderLayersDrawer(rev: ActiveRevision) {
  const heading = document.createElement("div");
  heading.className = "drawer-title";
  heading.innerHTML = `<span>Cutout Layers</span>`;
  drawerInner.appendChild(heading);

  if (!rev.layers.length) {
    const note = document.createElement("p");
    note.style.color = "var(--text-secondary)";
    note.style.fontSize = "12px";
    note.style.lineHeight = "1.45";
    note.textContent =
      "No transparent cutout layers extracted yet. Open the Select tool, click any object, and choose \"Extract transparent PNG layer\".";
    drawerInner.appendChild(note);
    return;
  }

  // Segmented view mode toggle: Cutout Only (checkerboard) vs Over Base
  const seg = document.createElement("div");
  seg.className = "seg-toggle";
  seg.innerHTML = `
    <button type="button" class="seg-btn ${!showBaseInLayers ? "active" : ""}" data-mode="solo">Cutout Only</button>
    <button type="button" class="seg-btn ${showBaseInLayers ? "active" : ""}" data-mode="base">Over Base</button>
  `;
  seg.querySelectorAll<HTMLButtonElement>(".seg-btn").forEach((b) => {
    b.addEventListener("click", () => {
      showBaseInLayers = b.dataset.mode === "base";
      renderAll();
    });
  });
  drawerInner.appendChild(seg);

  const hint = document.createElement("div");
  hint.className = "layer-hint";
  hint.textContent = "Click a layer to select it, then drag on the canvas.";
  drawerInner.appendChild(hint);

  const effectiveActiveId = getEffectiveActiveLayerId(rev);

  for (const layer of rev.layers) {
    const url = state.layerDataUrls?.[layer.id] || "";
    const card = document.createElement("div");
    card.className = "layer-card" + (layer.id === effectiveActiveId ? " active" : "");
    card.dataset.layerId = layer.id;
    card.innerHTML = `
      <div class="layer-card-top">
        <img class="layer-thumb" src="${url}" alt="${escapeHtml(layer.name)}" />
        <div class="object-meta">
          <div class="object-name">${escapeHtml(layer.name)}</div>
          <div class="object-desc">Transparent PNG</div>
        </div>
      </div>
      <div class="layer-slider-row">
        <span style="width:44px">Opacity</span>
        <input class="slider-opacity" type="range" min="0" max="100" value="${Math.round(layer.opacity * 100)}" aria-label="${escapeHtml(layer.name)} opacity" />
        <span style="width:32px;text-align:right">${Math.round(layer.opacity * 100)}%</span>
      </div>
      <div class="layer-slider-row">
        <span style="width:44px">Scale</span>
        <input class="slider-scale" type="range" min="40" max="180" value="${Math.round(layer.scale * 100)}" aria-label="${escapeHtml(layer.name)} scale" />
        <span style="width:32px;text-align:right">${Math.round(layer.scale * 100)}%</span>
      </div>
      <div class="layer-card-actions">
        <button type="button" class="icon-btn ghost btn-vis" style="width:28px;height:28px" title="${layer.visible ? "Hide layer" : "Show layer"}" aria-label="${layer.visible ? "Hide layer" : "Show layer"}">
          <svg viewBox="0 0 24 24">${layer.visible ? EYE_OPEN_SVG : EYE_OFF_SVG}</svg>
        </button>
        <button type="button" class="icon-btn ghost btn-reset" style="width:28px;height:28px" title="Reset position & scale" aria-label="Reset position and scale">
          <svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><polyline points="3 3 3 8 8 8"/></svg>
        </button>
        <button type="button" class="icon-btn ghost btn-dl" style="width:28px;height:28px" title="Save transparent PNG" aria-label="Save transparent PNG">
          <svg viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
        </button>
        <button type="button" class="icon-btn ghost btn-del" style="width:28px;height:28px" title="Remove layer" aria-label="Remove layer">
          <svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
        </button>
      </div>
    `;

    card.addEventListener("pointerdown", () => {
      if (layer.visible) {
        activeLayerId = layer.id;
        syncActiveLayerVisuals();
      }
    });

    card.querySelector(".btn-vis")?.addEventListener("click", async (e) => {
      e.stopPropagation();
      layer.visible = !layer.visible;
      if (layer.visible) activeLayerId = layer.id;
      const res = await callAppTool<CanvasStatePayload>("app_update_layer", {
        layer_id: layer.id,
        visible: layer.visible,
      });
      adoptMutationVersion(res);
      renderAll();
    });

    card.querySelector(".btn-reset")?.addEventListener("click", async (e) => {
      e.stopPropagation();
      layer.x = 0;
      layer.y = 0;
      layer.scale = 1;
      layer.opacity = 1;
      layer.visible = true;
      activeLayerId = layer.id;
      const res = await callAppTool<CanvasStatePayload>("app_update_layer", {
        layer_id: layer.id,
        x: 0,
        y: 0,
        scale: 1,
        opacity: 1,
        visible: true,
      });
      adoptMutationVersion(res);
      renderAll();
      showToast("Reset layer transform");
    });

    card.querySelector(".btn-dl")?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!url) return;
      const base = layer.name.toLowerCase().replace(/[^a-z0-9]+/g, "_");
      exportImage(base, url);
    });

    card.querySelector(".btn-del")?.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (activeLayerId === layer.id) activeLayerId = null;
      const updated = await callAppTool<CanvasStatePayload>("app_update_layer", {
        layer_id: layer.id,
        remove: true,
      });
      if (updated) applyState(updated);
      showToast(`Removed ${layer.name}`);
    });

    const opSlider = card.querySelector<HTMLInputElement>(".slider-opacity");
    opSlider?.addEventListener("pointerdown", () => {
      isDraggingDrawerControl = true;
    });
    opSlider?.addEventListener("input", () => {
      layer.opacity = Number(opSlider.value) / 100;
      const overlayImg = layersOverlay.querySelector<HTMLImageElement>(
        `img[data-layer-id="${CSS.escape(layer.id)}"]`
      );
      if (overlayImg) {
        overlayImg.style.opacity = String(layer.opacity);
      }
      const valSpan = opSlider.nextElementSibling;
      if (valSpan) valSpan.textContent = `${opSlider.value}%`;
    });
    opSlider?.addEventListener("change", async () => {
      isDraggingDrawerControl = false;
      const res = await callAppTool<CanvasStatePayload>("app_update_layer", {
        layer_id: layer.id,
        opacity: layer.opacity,
      });
      adoptMutationVersion(res);
    });

    const scSlider = card.querySelector<HTMLInputElement>(".slider-scale");
    scSlider?.addEventListener("pointerdown", () => {
      isDraggingDrawerControl = true;
    });
    scSlider?.addEventListener("input", () => {
      layer.scale = Number(scSlider.value) / 100;
      const overlayImg = layersOverlay.querySelector<HTMLImageElement>(
        `img[data-layer-id="${CSS.escape(layer.id)}"]`
      );
      if (overlayImg) {
        overlayImg.style.transform = `translate(${layer.x}%, ${layer.y}%) scale(${layer.scale})`;
      }
      const valSpan = scSlider.nextElementSibling;
      if (valSpan) valSpan.textContent = `${scSlider.value}%`;
    });
    scSlider?.addEventListener("change", async () => {
      isDraggingDrawerControl = false;
      const res = await callAppTool<CanvasStatePayload>("app_update_layer", {
        layer_id: layer.id,
        scale: layer.scale,
      });
      adoptMutationVersion(res);
    });

    drawerInner.appendChild(card);
  }

  // Base Image layer row (so user can toggle/fade the underlying background too!)
  const baseCard = document.createElement("div");
  baseCard.className = "layer-card base-card";
  baseCard.innerHTML = `
    <div class="layer-card-top">
      <img class="layer-thumb" src="${state.activeImageDataUrl || ""}" alt="Base image" style="object-fit:cover" />
      <div class="object-meta">
        <div class="object-name">Base Image</div>
        <div class="object-desc">${showBaseInLayers ? "Visible behind cutouts" : "Hidden (checkerboard)"}</div>
      </div>
      <button type="button" class="icon-btn ghost btn-base-vis" style="width:28px;height:28px" title="Toggle base image" aria-label="Toggle base image">
        <svg viewBox="0 0 24 24">${showBaseInLayers ? EYE_OPEN_SVG : EYE_OFF_SVG}</svg>
      </button>
    </div>
    ${
      showBaseInLayers
        ? `<div class="layer-slider-row">
            <span style="width:44px">Opacity</span>
            <input class="slider-base-opacity" type="range" min="0" max="100" value="${Math.round(baseLayerOpacity * 100)}" aria-label="Base image opacity" />
            <span style="width:32px;text-align:right">${Math.round(baseLayerOpacity * 100)}%</span>
          </div>`
        : ""
    }
  `;
  baseCard.querySelector(".btn-base-vis")?.addEventListener("click", () => {
    showBaseInLayers = !showBaseInLayers;
    renderAll();
  });
  const baseOp = baseCard.querySelector<HTMLInputElement>(".slider-base-opacity");
  baseOp?.addEventListener("pointerdown", () => {
    isDraggingDrawerControl = true;
  });
  baseOp?.addEventListener("input", () => {
    baseLayerOpacity = Number(baseOp.value) / 100;
    mainImage.style.opacity = String(baseLayerOpacity);
    const valSpan = baseOp.nextElementSibling;
    if (valSpan) valSpan.textContent = `${baseOp.value}%`;
  });
  baseOp?.addEventListener("change", () => {
    isDraggingDrawerControl = false;
  });
  drawerInner.appendChild(baseCard);
}

// ---- Trigger Object Analysis ----
function triggerObjectAnalysis() {
  if (!state.activeRevision) return;
  dispatchAgentAction(
    "analyze_objects",
    { note: "Inspect the image and call set_detected_objects with 4-7 distinct objects/text elements, normalized hotspot (x,y), bbox (x,y,w,h), and 1-2 dominant hex colors." },
    "analyzing",
    "Analyzing your image…"
  );
}

// ---- Color Picker Popover ----
function drawSvCanvas() {
  const ctx = svCanvas.getContext("2d")!;
  const w = svCanvas.width;
  const h = svCanvas.height;
  ctx.fillStyle = hsvToHex(pickerH, 1, 1);
  ctx.fillRect(0, 0, w, h);

  const whiteGrad = ctx.createLinearGradient(0, 0, w, 0);
  whiteGrad.addColorStop(0, "#ffffff");
  whiteGrad.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = whiteGrad;
  ctx.fillRect(0, 0, w, h);

  const blackGrad = ctx.createLinearGradient(0, 0, 0, h);
  blackGrad.addColorStop(0, "rgba(0,0,0,0)");
  blackGrad.addColorStop(1, "#000000");
  ctx.fillStyle = blackGrad;
  ctx.fillRect(0, 0, w, h);

  svHandle.style.left = `${pickerS * 100}%`;
  svHandle.style.top = `${(1 - pickerV) * 100}%`;

  const hex = hsvToHex(pickerH, pickerS, pickerV);
  hexPreview.style.background = hex;
  applyColorDot.style.background = hex;
  if (document.activeElement !== hexInput) {
    hexInput.value = hex;
  }
  presetRow.querySelectorAll<HTMLButtonElement>(".preset-swatch").forEach((b) => {
    b.classList.toggle("selected", b.dataset.hex === hex);
  });
}

function openColorPopover(obj: DetectedObject, initialHex: string, anchor: HTMLElement) {
  pickerTargetObject = obj;
  const parsed = hexToHsv(initialHex) || { h: 4, s: 0.77, v: 0.92 };
  pickerH = parsed.h;
  pickerS = parsed.s;
  pickerV = parsed.v;
  hueSlider.value = String(Math.round(pickerH));
  hexInput.value = hsvToHex(pickerH, pickerS, pickerV);
  drawSvCanvas();

  colorPopover.classList.remove("hidden");
  const rect = anchor.getBoundingClientRect();
  const popW = 242;
  const popH = 310;
  let left = rect.right + 10;
  let top = rect.top - 20;
  if (left + popW > window.innerWidth - 8) left = window.innerWidth - popW - 8;
  left = Math.max(8, left);
  if (top + popH > window.innerHeight - 8) top = window.innerHeight - popH - 8;
  top = Math.max(8, top);
  colorPopover.style.left = `${left}px`;
  colorPopover.style.top = `${top}px`;
}

function closeColorPopover() {
  colorPopover.classList.add("hidden");
  pickerTargetObject = null;
  draggingSv = false;
}

// Build preset swatches once
for (const hex of COLOR_PRESETS) {
  const sw = document.createElement("button");
  sw.type = "button";
  sw.className = "preset-swatch";
  sw.style.background = hex;
  sw.dataset.hex = hex;
  sw.title = hex;
  sw.setAttribute("aria-label", `Select color ${hex}`);
  sw.addEventListener("click", () => {
    const hsv = hexToHsv(hex);
    if (!hsv) return;
    pickerH = hsv.h;
    pickerS = hsv.s;
    pickerV = hsv.v;
    hueSlider.value = String(Math.round(pickerH));
    hexInput.value = hex;
    drawSvCanvas();
  });
  presetRow.appendChild(sw);
}

function pickSv(e: PointerEvent) {
  const rect = svWrap.getBoundingClientRect();
  pickerS = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(rect.width, 1)));
  pickerV = Math.max(0, Math.min(1, 1 - (e.clientY - rect.top) / Math.max(rect.height, 1)));
  drawSvCanvas();
}

svWrap.addEventListener("pointerdown", (e) => {
  if (document.activeElement === hexInput) hexInput.blur();
  draggingSv = true;
  svWrap.setPointerCapture(e.pointerId);
  pickSv(e);
});
svWrap.addEventListener("pointermove", (e) => {
  if (draggingSv) pickSv(e);
});
svWrap.addEventListener("pointerup", () => {
  draggingSv = false;
});
svWrap.addEventListener("pointercancel", () => {
  draggingSv = false;
});

hueSlider.addEventListener("input", () => {
  if (document.activeElement === hexInput) hexInput.blur();
  pickerH = Number(hueSlider.value);
  drawSvCanvas();
});

hexInput.addEventListener("input", () => {
  const hsv = hexToHsv(hexInput.value);
  if (hsv) {
    pickerH = hsv.h;
    pickerS = hsv.s;
    pickerV = hsv.v;
    hueSlider.value = String(Math.round(pickerH));
    drawSvCanvas();
  }
});

hexInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    btnApplyColor.click();
  }
});

btnClosePicker.addEventListener("click", closeColorPopover);

btnApplyColor.addEventListener("click", () => {
  if (!pickerTargetObject) return;
  const norm = normalizeHex(hexInput.value);
  const parsed = norm ? hexToHsv(norm) : null;
  if (!norm || !parsed) {
    showToast("Enter a valid hex color (e.g. #EA4335).");
    hexInput.focus();
    return;
  }
  pickerH = parsed.h;
  pickerS = parsed.s;
  pickerV = parsed.v;
  const targetObj = pickerTargetObject;
  const targetHex = norm;
  closeColorPopover();
  dispatchAgentAction(
    "recolor_object",
    {
      object_title: targetObj.title,
      object_description: targetObj.description,
      target_hex: targetHex,
      hotspot: targetObj.hotspot,
    },
    "editing",
    `Recoloring ${targetObj.title} → ${targetHex}…`
  );
});

// ---- Erase Brush Mask Canvas ----
function syncMaskCanvasSize() {
  if (!mainImage.naturalWidth || !mainImage.naturalHeight) return;
  if (
    maskCanvas.width === mainImage.naturalWidth &&
    maskCanvas.height === mainImage.naturalHeight
  ) {
    return;
  }
  maskCanvas.width = mainImage.naturalWidth;
  maskCanvas.height = mainImage.naturalHeight;
}

function clearMaskCanvas() {
  const ctx = maskCanvas.getContext("2d");
  if (ctx) ctx.clearRect(0, 0, maskCanvas.width, maskCanvas.height);
  hasMaskStrokes = false;
  lastMaskPoint = null;
}

function canvasPointFromEvent(e: PointerEvent): { x: number; y: number } {
  const rect = maskCanvas.getBoundingClientRect();
  return {
    x: ((e.clientX - rect.left) / Math.max(rect.width, 1)) * maskCanvas.width,
    y: ((e.clientY - rect.top) / Math.max(rect.height, 1)) * maskCanvas.height,
  };
}

function strokeMask(from: { x: number; y: number }, to: { x: number; y: number }) {
  const ctx = maskCanvas.getContext("2d");
  if (!ctx) return;
  const scaleRatio = maskCanvas.width / Math.max(maskCanvas.getBoundingClientRect().width, 1);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = "rgb(255, 82, 82)";
  ctx.lineWidth = brushSize * scaleRatio;
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.stroke();
}

maskCanvas.addEventListener("pointerdown", (e) => {
  if (activeTool !== "erase" || state.status !== "idle" || !canSendMessage) return;
  maskCanvas.setPointerCapture(e.pointerId);
  isPaintingMask = true;
  const pt = canvasPointFromEvent(e);
  lastMaskPoint = pt;
  strokeMask(pt, { x: pt.x + 0.1, y: pt.y + 0.1 });
  if (!hasMaskStrokes) {
    hasMaskStrokes = true;
    renderDrawer();
  }
});

maskCanvas.addEventListener("pointermove", (e) => {
  if (activeTool === "erase" && state.status === "idle" && canSendMessage) {
    brushCursor.style.width = `${brushSize}px`;
    brushCursor.style.height = `${brushSize}px`;
    brushCursor.style.left = `${e.clientX}px`;
    brushCursor.style.top = `${e.clientY}px`;
    brushCursor.classList.add("visible");
  }
  if (!isPaintingMask || !lastMaskPoint) return;
  const pt = canvasPointFromEvent(e);
  strokeMask(lastMaskPoint, pt);
  lastMaskPoint = pt;
});

maskCanvas.addEventListener("pointerleave", () => {
  brushCursor.classList.remove("visible");
});

maskCanvas.addEventListener("pointerup", () => {
  isPaintingMask = false;
  lastMaskPoint = null;
});

maskCanvas.addEventListener("pointercancel", () => {
  isPaintingMask = false;
  lastMaskPoint = null;
  brushCursor.classList.remove("visible");
});

btnBusyCancel.addEventListener("click", async () => {
  const resetRes = await callAppTool<{ version?: number }>("app_set_status", {
    status: "idle",
    message: "",
  });
  adoptMutationVersion(resetRes);
  state.status = "idle";
  state.statusMessage = "";
  stopPolling();
  renderAll();
  showToast("Dismissed loading overlay");
});

async function applyEraseMask() {
  if (isApplyingMask || !hasMaskStrokes || !state.activeRevision || state.status !== "idle") return;
  if (!canSendMessage) {
    showToast("Open Peel Studio inside a conversation side pane to run AI edits.");
    return;
  }

  isApplyingMask = true;
  renderDrawer();
  try {
    // Build binary white-on-black mask AND visual overlay PNG
    const w = maskCanvas.width;
    const h = maskCanvas.height;

    const overlayC = document.createElement("canvas");
    overlayC.width = w;
    overlayC.height = h;
    const octx = overlayC.getContext("2d")!;
    octx.drawImage(mainImage, 0, 0, w, h);
    octx.save();
    octx.globalAlpha = 0.58;
    octx.drawImage(maskCanvas, 0, 0, w, h);
    octx.restore();

    const binC = document.createElement("canvas");
    binC.width = w;
    binC.height = h;
    const bctx = binC.getContext("2d")!;
    bctx.fillStyle = "#000000";
    bctx.fillRect(0, 0, w, h);
    const srcData = maskCanvas.getContext("2d")!.getImageData(0, 0, w, h);
    const dstData = bctx.getImageData(0, 0, w, h);
    for (let i = 0; i < srcData.data.length; i += 4) {
      if (srcData.data[i + 3] > 10) {
        dstData.data[i] = 255;
        dstData.data[i + 1] = 255;
        dstData.data[i + 2] = 255;
        dstData.data[i + 3] = 255;
      }
    }
    bctx.putImageData(dstData, 0, 0);

    const saved = await callAppTool<{ maskPath: string; overlayPath: string }>("app_save_mask", {
      mask_data_url: binC.toDataURL("image/png"),
      overlay_data_url: overlayC.toDataURL("image/png"),
    });
    if (!saved) {
      showToast("Failed to save erase mask.");
      return;
    }

    const ok = await dispatchAgentAction(
      "erase_region",
      {
        overlay_image_path: saved.overlayPath,
        mask_image_path: saved.maskPath,
        note: "Remove everything painted with the bright red brush highlight in overlay_image_path and seamlessly inpaint the background behind it while keeping the rest of the image untouched.",
      },
      "editing",
      "Erasing painted area…"
    );
    if (ok) {
      clearMaskCanvas();
    }
  } finally {
    isApplyingMask = false;
    renderDrawer();
  }
}

// ---- Tool Rail Switching ----
document.querySelectorAll<HTMLButtonElement>(".rail-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (btn.disabled) return;
    const tool = btn.dataset.tool as ToolMode;
    if (!tool) return;
    closeColorPopover();
    closeMenus();
    activeTool = tool;
    if (tool !== "select") {
      selectedObjectId = null;
      hoveredObjectId = null;
    }
    renderAll();

    // Match Gemini: switching to Select automatically analyzes objects if not done yet!
    if (
      tool === "select" &&
      canSendMessage &&
      state.activeRevision &&
      state.activeImageDataUrl &&
      !state.activeRevision.objectsAnalyzed &&
      state.status === "idle"
    ) {
      triggerObjectAnalysis();
    }
  });
});

// ---- Prompt Bar & Reference Attachment ----
function updatePromptSubmitBtn() {
  btnPromptSubmit.disabled =
    !canSendMessage || state.status !== "idle" || promptInput.value.trim().length === 0;
}

function updatePreviewCopyButton() {
  btnCopyDraft.textContent = previewDraftInput.value.trim()
    ? "Copy for chat"
    : 'Copy "Open Peel Studio"';
}

async function copyTextWithFallback(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const tmp = document.createElement("textarea");
    tmp.value = text;
    tmp.style.position = "fixed";
    tmp.style.opacity = "0";
    document.body.appendChild(tmp);
    tmp.focus();
    tmp.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    tmp.remove();
    return ok;
  }
}

previewDraftInput.addEventListener("input", updatePreviewCopyButton);
previewDraftForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const raw = previewDraftInput.value.trim();
  const toCopy = raw
    ? `Generate ${raw} and open it in Peel Studio`
    : "Open Peel Studio";
  const copied = await copyTextWithFallback(toCopy);
  if (copied) {
    showToast("Copied! Paste into chat on the left to start.");
  } else {
    previewDraftInput.value = toCopy;
    previewDraftInput.focus();
    previewDraftInput.select();
    showToast("Press Ctrl/Cmd+C, then paste into chat on the left.");
  }
});

promptInput.addEventListener("input", updatePromptSubmitBtn);

promptForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = promptInput.value.trim();
  if (!text || state.status !== "idle") return;
  if (!canSendMessage) {
    showToast("Open Peel Studio inside a conversation side pane to run AI edits.");
    return;
  }

  const ref = attachedRef;
  promptInput.value = "";
  attachedRef = null;
  renderRefChip();
  updatePromptSubmitBtn();

  const ok = !state.activeRevision
    ? await dispatchAgentAction(
        "generate_new",
        { prompt: text, ...(ref ? { reference_image_path: ref.path } : {}) },
        "editing",
        "Generating image…"
      )
    : await dispatchAgentAction(
        "prompt_edit",
        { prompt: text, ...(ref ? { reference_image_path: ref.path } : {}) },
        "editing",
        "Applying edit…"
      );

  if (!ok) {
    promptInput.value = text;
    attachedRef = ref;
    renderRefChip();
    updatePromptSubmitBtn();
  }
});

function renderRefChip() {
  refChipSlot.innerHTML = "";
  if (!attachedRef) return;
  const chip = document.createElement("span");
  chip.className = "ref-chip";
  chip.innerHTML = `<span>${escapeHtml(attachedRef.name)}</span><button type="button" title="Remove" aria-label="Remove reference">×</button>`;
  chip.querySelector("button")?.addEventListener("click", () => {
    attachedRef = null;
    renderRefChip();
  });
  refChipSlot.appendChild(chip);
}

btnAttachRef.addEventListener("click", () => {
  if (!canSendMessage || state.status !== "idle") return;
  refInput.click();
});
refInput.addEventListener("change", () => {
  const file = refInput.files?.[0];
  refInput.value = "";
  if (!file) return;
  if (!file.type.startsWith("image/")) {
    showToast("Please choose an image file for the reference.");
    return;
  }
  const reader = new FileReader();
  reader.onload = async () => {
    const res = await callAppTool<{ refPath: string }>("app_save_reference", {
      filename: file.name,
      data_url: String(reader.result),
    });
    if (res?.refPath) {
      attachedRef = { name: file.name, path: res.refPath };
      renderRefChip();
      showToast(`Attached reference: ${file.name}`);
    } else {
      showToast("Failed to attach reference image.");
    }
  };
  reader.onerror = () => {
    showToast("Failed to read reference image.");
  };
  reader.readAsDataURL(file);
});

// ---- New Canvas, Upload, Replace-History Confirmation & Drag-and-Drop ----
function closeConfirmOverlay() {
  pendingUploadFile = null;
  pendingConfirmAction = null;
  confirmOverlay.classList.add("hidden");
}

function openUploadConfirm(file: File) {
  pendingUploadFile = file;
  pendingConfirmAction = "upload";
  const count = state.revisions.length;
  confirmTitle.textContent = "Replace current history?";
  confirmSub.textContent = `Loading "${file.name}" will replace ${count} existing revision${count === 1 ? "" : "s"}.`;
  btnConfirmReplace.textContent = "Replace";
  confirmOverlay.classList.remove("hidden");
  btnConfirmReplace.focus();
}

function openNewCanvasConfirm() {
  pendingUploadFile = null;
  pendingConfirmAction = "new_canvas";
  const count = state.revisions.length;
  confirmTitle.textContent = "Start a new image?";
  confirmSub.textContent = `This clears the current canvas and ${count} revision${count === 1 ? "" : "s"}. Saved exports stay on disk.`;
  btnConfirmReplace.textContent = "New image";
  confirmOverlay.classList.remove("hidden");
  btnConfirmReplace.focus();
}

async function performClearCanvas() {
  if (state.status !== "idle") return;
  const res = await callAppTool<CanvasStatePayload>("app_clear_canvas");
  if (res) {
    activeTool = "prompt";
    selectedObjectId = null;
    hoveredObjectId = null;
    activeLayerId = null;
    attachedRef = null;
    lastLoadedRevisionId = null;
    thumbCache.clear();
    clearMaskCanvas();
    closeColorPopover();
    closeMenus();
    appEl.style.setProperty("--ambient-r", "92");
    appEl.style.setProperty("--ambient-g", "74");
    appEl.style.setProperty("--ambient-b", "32");
    applyState(res);
    showToast("Ready for a new image");
    if (canSendMessage) {
      requestAnimationFrame(() => promptInput.focus());
    }
  } else {
    showToast("Could not clear canvas.");
  }
}

function requestNewCanvas() {
  if (state.status !== "idle") return;
  closeColorPopover();
  closeMenus();
  if (state.revisions.length === 0) {
    activeTool = "prompt";
    attachedRef = null;
    renderAll();
    if (canSendMessage) promptInput.focus();
    return;
  }
  openNewCanvasConfirm();
}

function performImageUpload(file: File) {
  if (state.status !== "idle") return;
  const reader = new FileReader();
  reader.onload = async () => {
    const res = await callAppTool<CanvasStatePayload>("app_upload_image", {
      filename: file.name,
      data_url: String(reader.result),
    });
    if (res) {
      activeTool = "prompt";
      selectedObjectId = null;
      activeLayerId = null;
      applyState(res);
      showToast(`Loaded ${file.name}`);
    } else {
      showToast("Failed to upload image.");
    }
  };
  reader.onerror = () => {
    showToast("Failed to read image file.");
  };
  reader.readAsDataURL(file);
}

function handleImageFile(file: File) {
  if (state.status !== "idle") return;
  if (!file.type.startsWith("image/")) {
    showToast("Please choose an image file.");
    return;
  }
  if (state.revisions.length > 0) {
    openUploadConfirm(file);
    return;
  }
  performImageUpload(file);
}

btnConfirmCancel.addEventListener("click", closeConfirmOverlay);
btnConfirmReplace.addEventListener("click", () => {
  const action = pendingConfirmAction;
  const file = pendingUploadFile;
  closeConfirmOverlay();
  if (state.status !== "idle") return;
  if (action === "upload" && file) {
    performImageUpload(file);
  } else if (action === "new_canvas") {
    performClearCanvas();
  }
});

btnNewCanvas.addEventListener("click", () => {
  requestNewCanvas();
});
emptyState.addEventListener("click", () => {
  if (state.status !== "idle") return;
  fileInput.click();
});
emptyState.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    if (state.status === "idle") fileInput.click();
  }
});
fileInput.addEventListener("change", () => {
  const f = fileInput.files?.[0];
  fileInput.value = "";
  if (f) handleImageFile(f);
});

stageWrap.addEventListener("dragover", (e) => {
  e.preventDefault();
  if (state.status !== "idle") return;
  emptyState.classList.add("dragover");
});
stageWrap.addEventListener("dragleave", () => emptyState.classList.remove("dragover"));
stageWrap.addEventListener("drop", (e) => {
  e.preventDefault();
  emptyState.classList.remove("dragover");
  if (state.status !== "idle") return;
  const f = e.dataTransfer?.files?.[0];
  if (f) handleImageFile(f);
});

// ---- Undo / Redo ----
btnUndo.addEventListener("click", async () => {
  if (btnUndo.disabled) return;
  closeConfirmOverlay();
  const res = await callAppTool<CanvasStatePayload>("app_undo");
  if (res) applyState(res);
});

btnRedo.addEventListener("click", async () => {
  if (btnRedo.disabled) return;
  closeConfirmOverlay();
  const res = await callAppTool<CanvasStatePayload>("app_redo");
  if (res) applyState(res);
});

// ---- Dropdown Menus (More & History) ----
function closeMenus() {
  moreMenu.classList.add("hidden");
  historyMenu.classList.add("hidden");
}

btnMore.addEventListener("click", (e) => {
  e.stopPropagation();
  const wasHidden = moreMenu.classList.contains("hidden");
  closeColorPopover();
  closeMenus();
  if (!wasHidden) return;

  const rev = state.activeRevision;
  const isBusy = state.status !== "idle";
  moreMenu.innerHTML = "";
  const items: Array<{ label: string; action: () => void; disabled?: boolean }> = [
    {
      label: "New image",
      disabled: isBusy || !state.revisions.length,
      action: () => requestNewCanvas(),
    },
    {
      label: "Upload image from disk…",
      disabled: isBusy,
      action: () => fileInput.click(),
    },
    {
      label: "Analyze / Detect objects",
      disabled: !canSendMessage || !rev || !state.activeImageDataUrl || isBusy,
      action: () => {
        activeTool = "select";
        selectedObjectId = null;
        renderAll();
        triggerObjectAnalysis();
      },
    },
    {
      label: "Download / Save image",
      disabled: !rev || !state.activeImageDataUrl,
      action: () => {
        if (!state.activeImageDataUrl || !rev) return;
        const base = `${rev.title.replace(/[^a-z0-9_-]+/gi, "_")}_v${state.activeIndex + 1}`;
        exportImage(base, state.activeImageDataUrl);
      },
    },
    {
      label: "Copy image path",
      disabled: !rev,
      action: async () => {
        if (!rev) return;
        try {
          await navigator.clipboard.writeText(rev.imagePath);
          showToast("Copied file path to clipboard");
        } catch {
          showToast(rev.imagePath);
        }
      },
    },
  ];

  for (const item of items) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "dropdown-item";
    b.textContent = item.label;
    b.disabled = Boolean(item.disabled);
    b.style.opacity = item.disabled ? "0.4" : "1";
    b.addEventListener("click", () => {
      closeMenus();
      item.action();
    });
    moreMenu.appendChild(b);
  }

  const rect = btnMore.getBoundingClientRect();
  moreMenu.style.top = `${rect.bottom + 6}px`;
  moreMenu.style.right = `${window.innerWidth - rect.right}px`;
  moreMenu.style.left = "auto";
  moreMenu.classList.remove("hidden");
});

btnHistory.addEventListener("click", (e) => {
  e.stopPropagation();
  if (state.status !== "idle" || !state.revisions.length) return;
  const wasHidden = historyMenu.classList.contains("hidden");
  closeColorPopover();
  closeMenus();
  if (!wasHidden) return;

  historyMenu.innerHTML = "";
  for (let i = state.revisions.length - 1; i >= 0; i--) {
    const r = state.revisions[i];
    const b = document.createElement("button");
    b.type = "button";
    b.className = "dropdown-item" + (i === state.activeIndex ? " active" : "");
    b.textContent = `v${i + 1} · ${r.editSummary}`;
    b.addEventListener("click", async () => {
      closeMenus();
      closeConfirmOverlay();
      const res = await callAppTool<CanvasStatePayload>("app_select_revision", { index: i });
      if (res) applyState(res);
    });
    historyMenu.appendChild(b);
  }

  const rect = btnHistory.getBoundingClientRect();
  historyMenu.style.top = `${rect.bottom + 6}px`;
  historyMenu.style.left = `${rect.left}px`;
  historyMenu.classList.remove("hidden");
});

document.addEventListener("click", (e) => {
  const target = e.target as HTMLElement;
  if (!moreMenu.contains(target) && target !== btnMore) moreMenu.classList.add("hidden");
  if (!historyMenu.contains(target) && target !== btnHistory) historyMenu.classList.add("hidden");
  if (
    !colorPopover.contains(target) &&
    !target.classList.contains("recolor-wheel") &&
    !target.classList.contains("recolor-swatch")
  ) {
    closeColorPopover();
  }
});

// ---- Keyboard Shortcuts & Window Events ----
document.addEventListener("keydown", (e) => {
  const target = e.target as HTMLElement | null;
  const isTyping =
    Boolean(target) &&
    (target!.tagName === "INPUT" ||
      target!.tagName === "TEXTAREA" ||
      target!.isContentEditable);

  if (e.key === "Escape") {
    if (!confirmOverlay.classList.contains("hidden")) {
      e.preventDefault();
      closeConfirmOverlay();
      return;
    }
    if (!colorPopover.classList.contains("hidden")) {
      e.preventDefault();
      closeColorPopover();
      return;
    }
    if (
      !moreMenu.classList.contains("hidden") ||
      !historyMenu.classList.contains("hidden")
    ) {
      e.preventDefault();
      closeMenus();
      return;
    }
    if (activeTool === "select" && selectedObjectId) {
      e.preventDefault();
      selectedObjectId = null;
      renderAll();
      return;
    }
    if (activeTool === "erase" && hasMaskStrokes) {
      e.preventDefault();
      clearMaskCanvas();
      renderDrawer();
      return;
    }
    return;
  }

  if (isTyping) return;
  const mod = e.metaKey || e.ctrlKey;
  if (!mod || e.altKey) return;

  const key = e.key.toLowerCase();
  if (key === "z" && !e.shiftKey) {
    if (!btnUndo.disabled) {
      e.preventDefault();
      btnUndo.click();
    }
  } else if ((key === "z" && e.shiftKey) || (key === "y" && !e.shiftKey)) {
    if (!btnRedo.disabled) {
      e.preventDefault();
      btnRedo.click();
    }
  }
});

window.addEventListener("pointerup", () => {
  isDraggingDrawerControl = false;
  isDraggingCanvasLayer = false;
});
window.addEventListener("pointercancel", () => {
  isDraggingDrawerControl = false;
  isDraggingCanvasLayer = false;
});

window.addEventListener("resize", () => {
  const isNarrow = window.innerWidth <= 680;
  if (isNarrow !== lastNarrowLayout) {
    lastNarrowLayout = isNarrow;
    if (activeTool === "erase") {
      renderDrawer();
    }
  }
});

function applyHostLayout(ctx?: {
  displayMode?: string;
  containerDimensions?: { height?: number; maxHeight?: number };
}) {
  const cd = ctx?.containerDimensions;
  const isInline =
    Boolean(cd) &&
    typeof cd?.maxHeight === "number" &&
    typeof cd?.height !== "number";
  document.documentElement.classList.toggle("is-inline", isInline);
  appEl.classList.toggle("is-inline", isInline);
}

// ---- MCP Apps Lifecycle (register handlers BEFORE connect!) ----
mcpApp.ontoolinput = () => {
  // Incoming tool call from agent
};

mcpApp.ontoolresult = (result) => {
  const sc = result?.structuredContent as CanvasStatePayload | undefined;
  if (sc && typeof sc.version === "number") {
    applyState(sc);
    if (sc.activeRevision && !state.activeImageDataUrl) {
      fetchFullState();
    }
  } else {
    fetchFullState();
  }
};

mcpApp.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  applyHostLayout(
    ctx as { displayMode?: string; containerDimensions?: { height?: number; maxHeight?: number } }
  );
};

async function init() {
  try {
    await mcpApp.connect();
    const ctx = mcpApp.getHostContext();
    if (ctx?.theme) applyDocumentTheme(ctx.theme);
    if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    applyHostLayout(
      ctx as
        | { displayMode?: string; containerDimensions?: { height?: number; maxHeight?: number } }
        | undefined
    );
    const caps = mcpApp.getHostCapabilities() as Record<string, unknown> | undefined;
    canSendMessage = Boolean(caps && caps.message);
    hostCapabilitiesReady = true;

    if (inFlightStateFetch) {
      await inFlightStateFetch;
      renderAll();
    } else if (!hasFetchedFullState) {
      await fetchFullState();
      if (!hasFetchedFullState) renderAll();
    } else {
      renderAll();
    }
  } catch (err) {
    console.error("Peel Studio connect failed:", err);
    hostCapabilitiesReady = true;
    renderAll();
  }
}

init();
