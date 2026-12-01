import type {
  Color,
  Diagnostic,
  DisplayList,
  LinearGradient,
  Node,
  Paint,
  RadialGradient,
  WispDoc,
  WispEvent,
  WispInstance,
} from "../src/core/types.ts";
import { createInstance, lint, parse } from "../src/core/index.ts";
import { mapClipTime } from "../src/core/compile.ts";
import { drawDisplayList, fitTransform, type CtxLike } from "../src/canvas/draw.ts";
import { drawBones } from "../src/canvas/bones.ts";
import { load, type WispPlayer } from "../src/player/index.ts";
import {
  buildClipPreviewDoc,
  buildNodeLookup,
  clipDrivenProps,
  computeLiveWorldOrigin,
  flattenTree,
  formatPropValue,
  getActiveDrivers,
  getCurrentlyDrivenNodeIds,
  inspectablePropsForNode,
  resolveDiagnosticTarget,
  restValueForDisplay,
} from "./analysis.ts";
import { createLayerGraph, type LayerGraphController } from "./graph.ts";
import { createTimeline } from "./timeline.ts";
import {
  analyzeScenario,
  ScenarioRunner,
  type ScenarioTrace,
  type SimScript,
} from "./scenario.ts";
import { createScenarioPanel, type ScenarioSimOption } from "./scenario-panel.ts";
import {
  agentNote,
  netChanges,
  paletteUsage,
  refusalMessage,
  setJsonValue,
  targetKey,
  type EditTarget,
  type NetChange,
} from "./edit.ts";
import { buildNodeEditor, renderTweaks, setFieldWarnings, type EditHost } from "./edit-ui.ts";
import "./styles.css";

declare global {
  interface Window {
    __studio?: {
      instance: WispInstance | null;
      player: WispPlayer | null;
      setBottomTab?: (tab: "timeline" | "scenario") => void;
      loadScenarioScript?: (script: SimScript, label?: string) => void;
      seekScenario?: (frame: number) => void;
      setShowContinuity?: (show: boolean) => void;
      selectNode?: (id: string) => void;
      getScenarioTrace?: () => ScenarioTrace | null;
      openText?: (text: string, label?: string) => Promise<boolean>;
      docs?: () => string[];
      /** The working (edited) document text, exactly what Download writes. */
      editedText?: () => string;
      /** The opened text that edits are measured against. */
      baseText?: () => string;
      agentNote?: () => string;
      editCount?: () => number;
      undo?: () => void;
      redo?: () => void;
    };
  }
}

// ─────────────────────────── DOM References ───────────────────────────

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const docPicker = $<HTMLSelectElement>("doc-picker");
const btnOpenFile = $<HTMLButtonElement>("btn-open-file");
const fileInput = $<HTMLInputElement>("file-input");
const liveBadge = $("live-badge");
const liveText = $("live-text");
const docMeta = $("doc-meta");
const btnTheme = $<HTMLButtonElement>("btn-theme");
const themeLabel = $("theme-label");
const btnShortcuts = $<HTMLButtonElement>("btn-shortcuts");

const paneTree = $("pane-tree");
const treeCount = $("tree-count");
const treeSearch = $<HTMLInputElement>("tree-search");
const treeList = $("tree-list");

const btnPlay = $<HTMLButtonElement>("btn-play");
const btnStep = $<HTMLButtonElement>("btn-step");
const btnRestart = $<HTMLButtonElement>("btn-restart");
const speedSelect = $<HTMLSelectElement>("speed-select");
const btnZoomFit = $<HTMLButtonElement>("btn-zoom-fit");
const btnZoom100 = $<HTMLButtonElement>("btn-zoom-100");
const btnBg = $<HTMLButtonElement>("btn-bg");
const btnPtrReal = $<HTMLButtonElement>("btn-ptr-real");
const btnPtrPin = $<HTMLButtonElement>("btn-ptr-pin");
const btnPtrSelect = $<HTMLButtonElement>("btn-ptr-select");
const btnOverlay = $<HTMLButtonElement>("btn-overlay");
const statTime = $("stat-time");
const statFps = $("stat-fps");
const statMs = $("stat-ms");

const stageViewport = $("stage-viewport");
const stageFrame = $("stage-frame");
const stageCanvas = $<HTMLCanvasElement>("stage-canvas");
const overlayCanvas = $<HTMLCanvasElement>("overlay-canvas");
const pinHandle = $("pin-handle");
const stageState = $("stage-state");
const stageStateTitle = $("stage-state-title");
const stageStateBody = $("stage-state-body");
const stageStateActions = $("stage-state-actions");
const stageFailBanner = $("stage-fail-banner");

const paneTimeline = $("pane-timeline");
const tabTimeline = $<HTMLButtonElement>("tab-timeline");
const tabScenario = $<HTMLButtonElement>("tab-scenario");
const scenarioTabBadge = $("scenario-tab-badge");
const timelineHeaderControls = $("timeline-header-controls");
const scenarioHeaderMeta = $("scenario-header-meta");
const panelTimeline = $("panel-timeline");
const panelScenario = $("panel-scenario");
const scenarioRoot = $("scenario-root");
const simFileInput = $<HTMLInputElement>("sim-file-input");

const clipPicker = $<HTMLSelectElement>("clip-picker");
const clipMeta = $("clip-meta");
const scrubBanner = $("scrub-banner");
const btnExitScrub = $<HTMLButtonElement>("btn-exit-scrub");
const timelineReadout = $("timeline-readout");
const timelineBody = $("timeline-body");

const rightCol = $("right-col");
const paneRightTop = $("pane-right-top");
const tabInspector = $<HTMLButtonElement>("tab-inspector");
const tabProblems = $<HTMLButtonElement>("tab-problems");
const tabTweaks = $<HTMLButtonElement>("tab-tweaks");
const problemsBadge = $("problems-badge");
const panelInspector = $("panel-inspector");
const panelProblems = $("panel-problems");
const panelTweaks = $("panel-tweaks");

const btnUndo = $<HTMLButtonElement>("btn-undo");
const btnRedo = $<HTMLButtonElement>("btn-redo");
const editPill = $("edit-pill");
const editPillText = $("edit-pill-text");
const btnRevert = $<HTMLButtonElement>("btn-revert");
const btnExport = $<HTMLButtonElement>("btn-export");
const exportMenu = $("export-menu");
const miDownload = $<HTMLButtonElement>("mi-download");
const miCopyJson = $<HTMLButtonElement>("mi-copy-json");
const miCopyNote = $<HTMLButtonElement>("mi-copy-note");
const choiceModal = $("choice-modal");
const choiceTitle = $("choice-title");
const choiceBody = $("choice-body");
const choiceOptions = $("choice-options");
const toastEl = $("toast");

const tabMachine = $<HTMLButtonElement>("tab-machine");
const tabEvents = $<HTMLButtonElement>("tab-events");
const eventsBadge = $("events-badge");
const btnClearEvents = $<HTMLButtonElement>("btn-clear-events");
const panelMachine = $("panel-machine");
const panelEvents = $("panel-events");

const dropOverlay = $("drop-overlay");
const btnPaste = $<HTMLButtonElement>("btn-paste");
const pasteModal = $("paste-modal");
const pasteText = $<HTMLTextAreaElement>("paste-text");
const btnClosePaste = $<HTMLButtonElement>("btn-close-paste");
const btnOpenPasted = $<HTMLButtonElement>("btn-open-pasted");
const btnCancelPaste = $<HTMLButtonElement>("btn-cancel-paste");
const shortcutsModal = $("shortcuts-modal");
const btnCloseShortcuts = $<HTMLButtonElement>("btn-close-shortcuts");

// ─────────────────────────── Studio State ───────────────────────────

let currentDocPath: string | null = null;
/** The working text: the opened document plus every applied edit. What Restart and Download use. */
let currentSourceText = "";
let currentDoc: WispDoc | null = null;
let currentPlayer: WispPlayer | null = null;
let currentInstance: WispInstance | null = null;
let currentDiagnostics: Diagnostic[] = [];
/** True while the problems panel shows the LAST FAILED open (not the live doc). */
let diagnosticsAreStale = false;

let nodeById = new Map<string, Node>();
let parentById = new Map<string, string | null>();
let collapsedGroups = new Set<string>();
let selectedNodeId: string | null = null;
let hoveredNodeId: string | null = null;

let playing = !(
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches
);
let playbackSpeed = 1;
let zoomMode: "fit" | "100" = "fit";
let showArtboardBg = true;
let pointerMode: "real" | "pin" | "select" = "real";
let showOverlay = true;
let pinPos: [number, number] = [200, 200];

// Scrub preview state
let scrubbingClip: string | null = null;
let scrubTime = 0;
let scrubPreviewInstance: WispInstance | null = null;
let scrubPreviewClipName: string | null = null;

// Bottom tab & Scenario state
let bottomTab: "timeline" | "scenario" = "timeline";
let discoveredSims: string[] = [];
const localSims = new Map<string, { label: string; script: SimScript }>();
let currentSimKey: string | null = null;
let currentSimText = "";
let simDiscoverySeq = 0;
let activeScenarioRunner: ScenarioRunner | null = null;
let scenarioPlaying = false;
let scenarioSpeed = 1;
let scenarioFrameAccum = 0;

// Machine UI & Events
let layerGraphs: { name: string; ctrl: LayerGraphController }[] = [];
let triggerNames: string[] = [];
const inputControlSyncers = new Map<string, (v: number | boolean | string) => void>();
const smoothedInputUpdaters: Array<(inst: WispInstance) => void> = [];
let internalInputsEl: HTMLElement | null = null;
let internalInputsList: [string, NonNullable<NonNullable<WispDoc["machine"]>["inputs"]>[string]][] = [];
const eventsLog: WispEvent[] = [];
let unsubscribeEvents: (() => void) | null = null;

// Live stats
let lastRafTs = 0;
let smoothedMs = 0;
let smoothedFps = 60;
let uiSyncCounter = 0;

// ─────────────────────────── Web mode vs dev server ───────────────────────────

/** True under `wisp dev` / `pnpm studio`; false in the static web build. */
const IS_DEV_SERVER = import.meta.env.DEV === true;
interface WebManifest { docs: string[]; sims: Record<string, string[]> }
let webManifest: WebManifest | null = null;

/** This page's directory (…/studio/), wherever the site is mounted. */
function pageDirUrl(): URL { return new URL("./", window.location.href); }
/** The site root Studio was built into (parent of studio/). */
function siteRootUrl(): URL { return new URL("../", pageDirUrl()); }
function isExternalUrl(value: string): boolean { return /^https?:\/\//i.test(value) || value.startsWith("//"); }
function resolveSiteUrl(relPath: string): string {
  if (isExternalUrl(relPath)) return relPath;
  if (relPath.startsWith("/")) return new URL(relPath.slice(1), siteRootUrl()).href;
  return new URL(relPath.replace(/^\/+/, ""), siteRootUrl()).href;
}
function cacheBusted(url: string): string {
  if (!IS_DEV_SERVER) return url;
  const u = new URL(url, window.location.href);
  u.searchParams.set("t", String(Date.now()));
  return u.href;
}

// ─────────────────────────── Theme ───────────────────────────

function setTheme(theme: "dark" | "light"): void {
  document.documentElement.setAttribute("data-theme", theme);
  themeLabel.textContent = theme === "dark" ? "Light" : "Dark";
  try {
    localStorage.setItem("wisp-studio-theme", theme);
  } catch {
    // ignore storage errors
  }
}

function initTheme(): void {
  const qs = new URLSearchParams(window.location.search);
  const qTheme = qs.get("theme");
  if (qTheme === "light" || qTheme === "dark") {
    setTheme(qTheme);
    return;
  }
  try {
    const saved = localStorage.getItem("wisp-studio-theme");
    if (saved === "light" || saved === "dark") {
      setTheme(saved);
      return;
    }
  } catch {
    // ignore
  }
  setTheme("dark");
}

btnTheme.addEventListener("click", () => {
  const cur = document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
  setTheme(cur === "dark" ? "light" : "dark");
});

// ─────────────────────────── Tabs & Modals ───────────────────────────

function setRightTopTab(tab: "inspector" | "tweaks" | "problems"): void {
  const tabs: [HTMLButtonElement, HTMLElement, string][] = [
    [tabInspector, panelInspector, "inspector"],
    [tabTweaks, panelTweaks, "tweaks"],
    [tabProblems, panelProblems, "problems"],
  ];
  for (const [btn, panel, name] of tabs) {
    const on = name === tab;
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-selected", String(on));
    btn.tabIndex = on ? 0 : -1;
    panel.classList.toggle("hidden", !on);
  }
}

function setRightBottomTab(tab: "machine" | "events"): void {
  const isMach = tab === "machine";
  tabMachine.classList.toggle("active", isMach);
  tabMachine.setAttribute("aria-selected", String(isMach));
  panelMachine.classList.toggle("hidden", !isMach);

  tabEvents.classList.toggle("active", !isMach);
  tabEvents.setAttribute("aria-selected", String(!isMach));
  panelEvents.classList.toggle("hidden", isMach);
  btnClearEvents.classList.toggle("hidden", isMach);
}

tabInspector.addEventListener("click", () => setRightTopTab("inspector"));
tabTweaks.addEventListener("click", () => setRightTopTab("tweaks"));
tabProblems.addEventListener("click", () => setRightTopTab("problems"));
// Arrow keys move between the three tabs (WAI-ARIA tabs pattern).
for (const btn of [tabInspector, tabTweaks, tabProblems]) {
  btn.addEventListener("keydown", (ev) => {
    if (ev.key !== "ArrowRight" && ev.key !== "ArrowLeft") return;
    const order = [tabInspector, tabTweaks, tabProblems];
    const i = order.indexOf(btn);
    const next = order[(i + (ev.key === "ArrowRight" ? 1 : order.length - 1)) % order.length]!;
    ev.preventDefault();
    next.click();
    next.focus();
  });
}
tabMachine.addEventListener("click", () => setRightBottomTab("machine"));
tabEvents.addEventListener("click", () => setRightBottomTab("events"));

btnClearEvents.addEventListener("click", () => {
  eventsLog.length = 0;
  renderEventsLog();
});

const toggleShortcutsModal = (open?: boolean): void => {
  const next = open ?? shortcutsModal.classList.contains("hidden");
  shortcutsModal.classList.toggle("hidden", !next);
};

btnShortcuts.addEventListener("click", () => toggleShortcutsModal());
btnCloseShortcuts.addEventListener("click", () => toggleShortcutsModal(false));
shortcutsModal.addEventListener("click", (ev) => {
  if (ev.target === shortcutsModal) toggleShortcutsModal(false);
});

// ─────────────────────────── Timeline ───────────────────────────

const timeline = createTimeline(clipPicker, clipMeta, timelineReadout, timelineBody, {
  onSelectClip() {
    exitScrub();
  },
  onScrub(clipName, time) {
    enterScrub(clipName, time);
  },
  onSelectNode(nodeId) {
    selectNode(nodeId);
  },
});

function enterScrub(clipName: string, time: number): void {
  if (!currentDoc || !currentDoc.clips?.[clipName]) return;
  scrubbingClip = clipName;
  scrubTime = Math.max(0, Math.min(currentDoc.clips[clipName].duration, time));
  playing = false;
  syncPlayButton();
  scrubBanner.classList.remove("hidden");

  if (scrubPreviewClipName !== clipName || !scrubPreviewInstance) {
    scrubPreviewClipName = clipName;
    scrubPreviewInstance = createInstance(buildClipPreviewDoc(currentDoc, clipName), { seed: 1 });
  } else {
    scrubPreviewInstance.forceState("preview", "play");
  }
  // Step deterministically to scrubTime so oscillators and tracks match exact playback
  const dtStep = 1 / 60;
  let rem = scrubTime;
  while (rem > dtStep) {
    scrubPreviewInstance.advance(dtStep);
    rem -= dtStep;
  }
  if (rem > 1e-6) scrubPreviewInstance.advance(rem);
  else scrubPreviewInstance.advance(0);

  timeline.setPlayhead(scrubTime, true);
  drawStageFrame();
  updateInspectorLiveValues();
}

function exitScrub(): void {
  if (!scrubbingClip) return;
  scrubbingClip = null;
  scrubPreviewInstance = null;
  scrubPreviewClipName = null;
  scrubBanner.classList.add("hidden");
  drawStageFrame();
  updateInspectorLiveValues();
}

btnExitScrub.addEventListener("click", () => exitScrub());

// ─────────────────────────── Scenario Panel & Playback ───────────────────────────

function isScenarioActive(): boolean {
  return bottomTab === "scenario" && activeScenarioRunner !== null;
}

function updateScenarioTabBadge(): void {
  const trace = activeScenarioRunner?.trace;
  if (trace && trace.failedCount > 0) {
    scenarioTabBadge.textContent = `${trace.failedCount} FAIL`;
    scenarioTabBadge.classList.add("has-errors");
    scenarioTabBadge.classList.remove("has-pass");
    return;
  }
  scenarioTabBadge.classList.remove("has-errors");
  if (trace && trace.expects.length > 0 && trace.failedCount === 0) {
    scenarioTabBadge.textContent = `✓ ${trace.passedCount}`;
    scenarioTabBadge.classList.add("has-pass");
    return;
  }
  scenarioTabBadge.classList.remove("has-pass");
  scenarioTabBadge.textContent = String(discoveredSims.length + localSims.size);
}

function updateStageFailBanner(): void {
  if (!isScenarioActive() || !activeScenarioRunner) {
    stageFailBanner.classList.add("hidden");
    stageFailBanner.innerHTML = "";
    return;
  }
  const trace = activeScenarioRunner.trace;
  if (trace.failedCount === 0) {
    stageFailBanner.classList.add("hidden");
    stageFailBanner.innerHTML = "";
    return;
  }
  const frame = activeScenarioRunner.frame;
  const failingHere = trace.expects.find((e) => !e.passed && Math.abs(e.frame - frame) <= 2);
  if (!failingHere) {
    stageFailBanner.classList.add("hidden");
    stageFailBanner.innerHTML = "";
    return;
  }
  const failedChecks = failingHere.checks.filter((c) => !c.passed);
  const first = failedChecks[0];
  const extra = failedChecks.length > 1 ? ` (+${failedChecks.length - 1} more)` : "";
  stageFailBanner.innerHTML = "";
  const icon = document.createElement("span");
  icon.className = "sfb-icon";
  icon.textContent = "✕";
  const text = document.createElement("span");
  text.className = "sfb-text mono";
  text.textContent = first
    ? `EXPECT FAILED @ ${failingHere.time.toFixed(2)}s — ${first.label}: expected ${first.expected}, got ${first.actual}${extra}`
    : `EXPECT FAILED @ ${failingHere.time.toFixed(2)}s`;
  stageFailBanner.append(icon, text);
  stageFailBanner.classList.remove("hidden");
}

function syncScenarioOptions(): void {
  const opts: ScenarioSimOption[] = [];
  for (const [key, entry] of localSims) {
    opts.push({ value: key, label: `${entry.label} (local)` });
  }
  for (const p of discoveredSims) {
    opts.push({ value: p, label: p.replace(/^examples\/[^/]+\//, "") });
  }
  scenarioPanel.setSimOptions(opts, currentSimKey);
  updateScenarioTabBadge();
}

function loadScenarioFromScript(script: SimScript, label: string, simKey: string): void {
  if (!currentDoc) return;
  const trace = analyzeScenario(currentDoc, script);
  activeScenarioRunner = new ScenarioRunner(currentDoc, trace);
  currentSimKey = simKey;
  scenarioPlaying = false;
  scenarioFrameAccum = 0;

  // If the scenario has failures, seek right to the first failing expect so it's impossible to miss
  const firstFail = trace.expects.find((e) => !e.passed);
  if (firstFail) {
    activeScenarioRunner.seek(firstFail.frame);
  }

  scenarioPanel.setTrace(trace, label, null);
  scenarioPanel.setPlaying(false);
  scenarioPanel.setFrame(activeScenarioRunner.frame);
  syncScenarioOptions();
  updateStageFailBanner();
  if (bottomTab === "scenario") {
    const minH = trace.failedCount > 0 ? 315 : 285;
    if (paneTimeline.getBoundingClientRect().height < minH) {
      paneTimeline.style.height = `${minH}px`;
      layoutStageFrame();
    }
    syncPlayButton();
    drawStageFrame();
    updateHudAndPanels();
    renderTree();
  }
}

async function fetchAndLoadSim(relPath: string, isReload = false): Promise<void> {
  if (!currentDoc) return;
  const clean = relPath.replace(/^\/+/, "");
  try {
    const resp = await fetch(cacheBusted(resolveSiteUrl(clean)), { cache: "no-store" });
    if (!resp.ok) throw new Error(`Scenario not found: /${clean} (HTTP ${resp.status})`);
    const text = await resp.text();
    const contentType = resp.headers.get("content-type") ?? "";
    if (contentType.includes("text/html") || text.trimStart().startsWith("<")) {
      throw new Error(`Scenario not found: /${clean}`);
    }
    if (isReload && text === currentSimText && currentSimKey === clean) return;
    const script = JSON.parse(text) as SimScript;
    if (!script || typeof script !== "object") throw new Error("Invalid scenario JSON");
    currentSimText = text;
    loadScenarioFromScript(script, clean, clean);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    activeScenarioRunner = null;
    scenarioPlaying = false;
    scenarioPanel.setTrace(null, clean, msg);
    updateScenarioTabBadge();
    updateStageFailBanner();
  }
}

async function refreshDiscoveredSims(docPath: string | null, requestedSim?: string | null): Promise<void> {
  const seq = ++simDiscoverySeq;
  discoveredSims = [];
  currentSimKey = null;
  currentSimText = "";
  activeScenarioRunner = null;
  scenarioPlaying = false;
  scenarioFrameAccum = 0;
  scenarioPanel.setPlaying(false);
  scenarioPanel.setTrace(null, null, null);
  updateStageFailBanner();

  let found: string[] = [];
  if (docPath && webManifest?.sims[docPath]) {
    found = [...webManifest.sims[docPath]];
  } else if (docPath) {
    try {
      const res = await fetch(`${resolveSiteUrl("api/sims")}?doc=${encodeURIComponent(docPath)}`, { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as { sims?: Array<string | { path: string; name: string }> };
        found = (data.sims ?? []).map((item) => (typeof item === "string" ? item : item.path));
      }
    } catch {
      found = [];
    }
  }
  if (seq !== simDiscoverySeq) return;
  discoveredSims = found;

  if (requestedSim && !discoveredSims.includes(requestedSim)) {
    discoveredSims.unshift(requestedSim);
  }
  syncScenarioOptions();

  const targetSim = requestedSim ?? (bottomTab === "scenario" ? discoveredSims[0] ?? null : null);
  if (targetSim) {
    await fetchAndLoadSim(targetSim, false);
  }
}

function seekScenarioToFrame(frame: number, pause = true): void {
  if (!activeScenarioRunner) return;
  if (pause) {
    scenarioPlaying = false;
    scenarioPanel.setPlaying(false);
  }
  activeScenarioRunner.seek(frame);
  scenarioPanel.setFrame(activeScenarioRunner.frame);
  updateStageFailBanner();
  if (bottomTab === "scenario") {
    syncPlayButton();
    drawStageFrame();
    updateHudAndPanels();
    renderTree();
  }
}

function setBottomTab(tab: "timeline" | "scenario"): void {
  bottomTab = tab;
  const isTl = tab === "timeline";
  tabTimeline.classList.toggle("active", isTl);
  tabTimeline.setAttribute("aria-selected", String(isTl));
  panelTimeline.classList.toggle("hidden", !isTl);
  timelineHeaderControls.classList.toggle("hidden", !isTl);

  tabScenario.classList.toggle("active", !isTl);
  tabScenario.setAttribute("aria-selected", String(!isTl));
  panelScenario.classList.toggle("hidden", isTl);
  scenarioHeaderMeta.classList.toggle("hidden", isTl);

  if (!isTl) {
    exitScrub();
    const minH = activeScenarioRunner && activeScenarioRunner.trace.failedCount > 0 ? 315 : 285;
    if (paneTimeline.getBoundingClientRect().height < minH) {
      paneTimeline.style.height = `${minH}px`;
      layoutStageFrame();
    }
    if (!activeScenarioRunner) {
      const firstSim = currentSimKey ?? discoveredSims[0] ?? [...localSims.keys()][0] ?? null;
      if (firstSim) {
        const local = localSims.get(firstSim);
        if (local) loadScenarioFromScript(local.script, local.label, firstSim);
        else void fetchAndLoadSim(firstSim, false);
      }
    }
  } else {
    scenarioPlaying = false;
    scenarioPanel.setPlaying(false);
  }

  updateStageFailBanner();
  syncPlayButton();
  drawStageFrame();
  updateHudAndPanels();
  renderTree();
}

const scenarioPanel = createScenarioPanel(scenarioRoot, {
  onPickSim(path) {
    const local = localSims.get(path);
    if (local) {
      loadScenarioFromScript(local.script, local.label, path);
    } else {
      void fetchAndLoadSim(path, false);
    }
  },
  onRequestOpenLocalSim() {
    simFileInput.click();
  },
  onTogglePlay() {
    if (!activeScenarioRunner) return;
    if (activeScenarioRunner.frame >= activeScenarioRunner.trace.totalFrames && !scenarioPlaying) {
      activeScenarioRunner.seek(0);
      scenarioPanel.setFrame(0);
    }
    scenarioPlaying = !scenarioPlaying;
    scenarioFrameAccum = 0;
    scenarioPanel.setPlaying(scenarioPlaying);
    syncPlayButton();
    if (!scenarioPlaying) {
      drawStageFrame();
      updateHudAndPanels();
    }
  },
  onStepFrame(delta) {
    if (!activeScenarioRunner) return;
    seekScenarioToFrame(activeScenarioRunner.frame + delta, true);
  },
  onSpeedChange(speed) {
    scenarioSpeed = speed;
  },
  onSeekFrame(frame) {
    seekScenarioToFrame(frame, true);
  },
  onToggleContinuity() {
    drawOverlay();
  },
});

tabTimeline.addEventListener("click", () => setBottomTab("timeline"));
tabScenario.addEventListener("click", () => setBottomTab("scenario"));

simFileInput.addEventListener("change", async () => {
  const file = simFileInput.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const script = JSON.parse(text) as SimScript;
    const key = `local-sim:${file.name}`;
    localSims.set(key, { label: file.name, script });
    setBottomTab("scenario");
    loadScenarioFromScript(script, file.name, key);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    setBottomTab("scenario");
    scenarioPanel.setTrace(null, file.name, `Failed to parse ${file.name}: ${msg}`);
  }
  simFileInput.value = "";
});

// ─────────────────────────── Stage Rendering & Overlay ───────────────────────────

function activeRenderInstance(): WispInstance | null {
  if (isScenarioActive()) return activeScenarioRunner!.instance;
  return scrubbingClip && scrubPreviewInstance ? scrubPreviewInstance : currentInstance;
}

function layoutStageFrame(): void {
  if (!currentDoc) return;
  if (zoomMode === "100") {
    stageFrame.classList.add("zoom-100");
    stageFrame.style.width = `${currentDoc.artboard.width}px`;
    stageFrame.style.height = `${currentDoc.artboard.height}px`;
  } else {
    stageFrame.classList.remove("zoom-100");
    stageFrame.style.width = "100%";
    stageFrame.style.height = "100%";
  }
  const dpr = window.devicePixelRatio || 1;
  const cssW = Math.max(1, Math.round(stageFrame.clientWidth));
  const cssH = Math.max(1, Math.round(stageFrame.clientHeight));
  const pxW = Math.max(1, Math.round(cssW * dpr));
  const pxH = Math.max(1, Math.round(cssH * dpr));

  if (stageCanvas.width !== pxW) stageCanvas.width = pxW;
  if (stageCanvas.height !== pxH) stageCanvas.height = pxH;
  if (overlayCanvas.width !== pxW) overlayCanvas.width = pxW;
  if (overlayCanvas.height !== pxH) overlayCanvas.height = pxH;

  updatePinHandleDom();
}

function getStageViewTransform(): [number, number, number, number, number, number] {
  const inst = activeRenderInstance();
  if (!inst) return [1, 0, 0, 1, 0, 0];
  const dl = inst.displayList();
  return fitTransform(dl.width, dl.height, stageCanvas.width, stageCanvas.height, "contain");
}

function clientToArtboard(clientX: number, clientY: number): [number, number] {
  const rect = stageCanvas.getBoundingClientRect();
  const px = ((clientX - rect.left) / (rect.width || 1)) * stageCanvas.width;
  const py = ((clientY - rect.top) / (rect.height || 1)) * stageCanvas.height;
  const [a, , , d, e, f] = getStageViewTransform();
  return [(px - e) / (a || 1), (py - f) / (d || 1)];
}

function artboardToFrameCss(ax: number, ay: number): [number, number] {
  const [a, , , d, e, f] = getStageViewTransform();
  const px = a * ax + e;
  const py = d * ay + f;
  const dpr = stageCanvas.width / (stageFrame.clientWidth || 1);
  return [px / (dpr || 1), py / (dpr || 1)];
}

function updatePinHandleDom(): void {
  if (pointerMode !== "pin" || !currentDoc) {
    pinHandle.classList.add("hidden");
    return;
  }
  pinHandle.classList.remove("hidden");
  const [cx, cy] = artboardToFrameCss(pinPos[0], pinPos[1]);
  pinHandle.style.left = `${cx}px`;
  pinHandle.style.top = `${cy}px`;
}

function drawOverlay(): void {
  const octx = overlayCanvas.getContext("2d");
  if (!octx) return;
  octx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
  const inst = activeRenderInstance();
  if (!inst || !currentDoc) return;

  const [a, , , d, e, f] = getStageViewTransform();
  const dpr = window.devicePixelRatio || 1;
  const mapX = (x: number) => a * x + e;
  const mapY = (y: number) => d * y + f;

  // Draw artboard hairline frame
  octx.save();
  octx.strokeStyle =
    document.documentElement.getAttribute("data-theme") === "light"
      ? "rgba(22, 26, 36, 0.16)"
      : "rgba(230, 233, 242, 0.14)";
  octx.lineWidth = 1 * dpr;
  octx.strokeRect(
    Math.round(mapX(0)) + 0.5,
    Math.round(mapY(0)) + 0.5,
    Math.round(currentDoc.artboard.width * a),
    Math.round(currentDoc.artboard.height * d),
  );

  // Bones, from pivot to tip (SPEC §22), with the Bounds overlay
  if (showOverlay) {
    const bones = inst.bones?.() ?? [];
    if (bones.length > 0) {
      drawBones(octx, bones, getStageViewTransform(), {
        unit: dpr,
        highlight: new Set(selectedNodeId ? [selectedNodeId] : []),
        constraints: inst.constraints?.(),
      });
    }
  }

  // Hovered node outline (always shown on hover)
  if (hoveredNodeId && hoveredNodeId !== selectedNodeId) {
    const hb = inst.worldBounds(hoveredNodeId);
    if (hb) {
      octx.strokeStyle = "rgba(91, 140, 255, 0.7)";
      octx.lineWidth = 1.5 * dpr;
      octx.setLineDash([4 * dpr, 3 * dpr]);
      octx.strokeRect(mapX(hb.x), mapY(hb.y), hb.width * a, hb.height * d);
      octx.setLineDash([]);
    }
  }

  // Selected node bounds + origin crosshair (when Bounds overlay is toggled on)
  if (showOverlay && selectedNodeId) {
    const sb = inst.worldBounds(selectedNodeId);
    if (sb) {
      const rx = mapX(sb.x);
      const ry = mapY(sb.y);
      const rw = sb.width * a;
      const rh = sb.height * d;
      octx.strokeStyle = "#5b8cff";
      octx.lineWidth = 1.5 * dpr;
      octx.strokeRect(rx, ry, rw, rh);

      // Corner ticks
      const tick = 5 * dpr;
      octx.fillStyle = "#5b8cff";
      octx.fillRect(rx - tick / 2, ry - tick / 2, tick, tick);
      octx.fillRect(rx + rw - tick / 2, ry - tick / 2, tick, tick);
      octx.fillRect(rx - tick / 2, ry + rh - tick / 2, tick, tick);
      octx.fillRect(rx + rw - tick / 2, ry + rh - tick / 2, tick, tick);
    }

    const origin = computeLiveWorldOrigin(selectedNodeId, inst, nodeById, parentById);
    if (origin) {
      const ox = mapX(origin[0]);
      const oy = mapY(origin[1]);
      const arm = 7 * dpr;
      octx.strokeStyle = "#ebb347";
      octx.lineWidth = 1.5 * dpr;
      octx.beginPath();
      octx.moveTo(ox - arm, oy);
      octx.lineTo(ox + arm, oy);
      octx.moveTo(ox, oy - arm);
      octx.lineTo(ox, oy + arm);
      octx.stroke();
      octx.beginPath();
      octx.arc(ox, oy, 3 * dpr, 0, Math.PI * 2);
      octx.fillStyle = "#ebb347";
      octx.fill();
    }
  }

  // Scenario pointer trail, current pointer dot, and click ripples
  if (isScenarioActive() && activeScenarioRunner) {
    const trace = activeScenarioRunner.trace;
    const frame = activeScenarioRunner.frame;

    // 1. Click / down ripples
    for (const r of trace.ripples) {
      const age = frame - r.frame;
      if (age < 0 || age > 24) continue;
      const prog = age / 24;
      const alpha = Math.max(0, 1 - prog);
      const rx = mapX(r.x);
      const ry = mapY(r.y);
      const radius = (6 + prog * 28) * dpr;

      octx.save();
      octx.strokeStyle = `rgba(91, 140, 255, ${(alpha * 0.9).toFixed(3)})`;
      octx.lineWidth = (2.4 - prog * 1.4) * dpr;
      octx.beginPath();
      octx.arc(rx, ry, radius, 0, Math.PI * 2);
      octx.stroke();

      if (age <= 14) {
        const innerProg = age / 14;
        octx.strokeStyle = `rgba(255, 255, 255, ${((1 - innerProg) * 0.7).toFixed(3)})`;
        octx.lineWidth = 1.4 * dpr;
        octx.beginPath();
        octx.arc(rx, ry, (3 + innerProg * 14) * dpr, 0, Math.PI * 2);
        octx.stroke();
      }
      octx.restore();
    }

    // 2. Pointer trail (last 22 frames)
    const trailLen = 22;
    const startF = Math.max(0, frame - trailLen);
    let prevPt: [number, number] | null = null;
    for (let f = startF; f <= frame; f++) {
      const pt = trace.pointerByFrame[f];
      if (pt && prevPt) {
        const frac = (f - startF) / Math.max(1, frame - startF);
        octx.strokeStyle = `rgba(91, 140, 255, ${(0.12 + frac * 0.65).toFixed(3)})`;
        octx.lineWidth = (1.2 + frac * 3.0) * dpr;
        octx.lineCap = "round";
        octx.beginPath();
        octx.moveTo(mapX(prevPt[0]), mapY(prevPt[1]));
        octx.lineTo(mapX(pt[0]), mapY(pt[1]));
        octx.stroke();
      }
      prevPt = pt;
    }

    // 3. Current pointer dot
    const curPtr = trace.pointerByFrame[frame];
    if (curPtr) {
      const px = mapX(curPtr[0]);
      const py = mapY(curPtr[1]);
      octx.save();
      octx.beginPath();
      octx.arc(px, py, 8.5 * dpr, 0, Math.PI * 2);
      octx.fillStyle = "rgba(91, 140, 255, 0.24)";
      octx.fill();
      octx.lineWidth = 1.8 * dpr;
      octx.strokeStyle = "#5b8cff";
      octx.stroke();

      octx.beginPath();
      octx.arc(px, py, 3.4 * dpr, 0, Math.PI * 2);
      octx.fillStyle = "#ffffff";
      octx.fill();
      octx.strokeStyle = "#2b5ce0";
      octx.lineWidth = 1.2 * dpr;
      octx.stroke();
      octx.restore();
    }
  }

  octx.restore();
}

function drawStageFrame(): void {
  const inst = activeRenderInstance();
  const ctx = stageCanvas.getContext("2d") as unknown as CtxLike | null;
  if (!ctx || !inst) return;
  const list = inst.displayList();
  const view = fitTransform(list.width, list.height, stageCanvas.width, stageCanvas.height, "contain");
  (ctx as unknown as CanvasRenderingContext2D).clearRect(0, 0, stageCanvas.width, stageCanvas.height);
  drawDisplayList(ctx, showArtboardBg ? list : { ...list, background: null }, view);
  drawOverlay();
}

// ─────────────────────────── Pointer Interaction on Stage ───────────────────────────

stageFrame.addEventListener("pointermove", (ev) => {
  if (!currentInstance || pointerMode !== "real" || scrubbingClip || isScenarioActive()) return;
  const [x, y] = clientToArtboard(ev.clientX, ev.clientY);
  currentInstance.pointerMove(x, y);
});
stageFrame.addEventListener("pointerdown", (ev) => {
  if (!currentInstance || scrubbingClip) return;
  const [x, y] = clientToArtboard(ev.clientX, ev.clientY);
  if (pointerMode === "select") {
    const inst = activeRenderInstance() ?? currentInstance;
    const hit = inst.hitTest(x, y)[0];
    if (hit) selectNode(hit);
    return;
  }
  if (pointerMode !== "real" || isScenarioActive()) return;
  currentInstance.pointerDown(x, y);
});
stageFrame.addEventListener("pointerup", (ev) => {
  if (!currentInstance || pointerMode !== "real" || scrubbingClip || isScenarioActive()) return;
  const [x, y] = clientToArtboard(ev.clientX, ev.clientY);
  currentInstance.pointerUp(x, y);
});
stageFrame.addEventListener("pointerleave", () => {
  if (!currentInstance || pointerMode !== "real" || scrubbingClip || isScenarioActive()) return;
  currentInstance.pointerLeave();
});

// Pinned pointer handle drag
pinHandle.addEventListener("pointerdown", (ev) => {
  if (!currentInstance || pointerMode !== "pin") return;
  ev.preventDefault();
  ev.stopPropagation();
  pinHandle.setPointerCapture?.(ev.pointerId);
  const movePin = (e: PointerEvent) => {
    const [ax, ay] = clientToArtboard(e.clientX, e.clientY);
    pinPos = [ax, ay];
    updatePinHandleDom();
    currentInstance?.pointerMove(ax, ay);
  };
  const onUp = () => {
    window.removeEventListener("pointermove", movePin);
    window.removeEventListener("pointerup", onUp);
  };
  window.addEventListener("pointermove", movePin);
  window.addEventListener("pointerup", onUp);
});

// ─────────────────────────── Tree Panel ───────────────────────────

function nodeTypeIconSvg(type: Node["type"]): string {
  switch (type) {
    case "group":
      return `<svg class="tree-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M2 4.5h4l1.5 1.5H14v6.5H2z"/></svg>`;
    case "path":
      return `<svg class="tree-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M3 12 C 4 4, 12 12, 13 4"/><circle cx="3" cy="12" r="1.4" fill="currentColor"/><circle cx="13" cy="4" r="1.4" fill="currentColor"/></svg>`;
    case "ellipse":
      return `<svg class="tree-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><ellipse cx="8" cy="8" rx="5.5" ry="4.2"/></svg>`;
    case "rect":
      return `<svg class="tree-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="2.5" y="3.5" width="11" height="9" rx="1.5"/></svg>`;
    case "emitter":
      return `<svg class="tree-icon" viewBox="0 0 16 16" fill="currentColor"><circle cx="8" cy="8" r="1.6"/><circle cx="4" cy="5" r="1.1"/><circle cx="12" cy="5.5" r="1.2"/><circle cx="5" cy="11.5" r="1"/><circle cx="11.5" cy="11" r="1.1"/></svg>`;
    case "text":
      return `<svg class="tree-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M3.5 3.5h9M8 3.5v9.5M5.8 13h4.4"/></svg>`;
    case "instance":
      return `<svg class="tree-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="2.5" y="2.5" width="7" height="7" rx="1"/><path d="M6.5 13.5h6a1 1 0 0 0 1-1v-6"/></svg>`;
    case "bone":
    case "bones":
      return `<svg class="tree-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M3.5 3.5 6 5l7 8-8-7z"/><circle cx="3.5" cy="3.5" r="1.4" fill="currentColor"/></svg>`;
    default:
      return `<svg class="tree-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="8" cy="8" r="4.5"/></svg>`;
  }
}

function renderTree(): void {
  treeList.innerHTML = "";
  if (!currentDoc) {
    treeCount.textContent = "0";
    treeList.innerHTML = `<div class="empty-note">No document loaded.</div>`;
    return;
  }

  const flat = flattenTree(currentDoc.nodes, currentDoc.components);
  treeCount.textContent = String(flat.length);
  const query = treeSearch.value.trim().toLowerCase();
  const liveInst = activeRenderInstance();
  const drivenNodes = liveInst ? getCurrentlyDrivenNodeIds(currentDoc, liveInst) : new Set<string>();

  // If searching, show matching nodes plus ancestors
  let allowedIds: Set<string> | null = null;
  if (query.length > 0) {
    allowedIds = new Set<string>();
    for (const item of flat) {
      if (item.node.id.toLowerCase().includes(query) || item.node.type.includes(query)) {
        allowedIds.add(item.node.id);
        let p = item.parentId;
        while (p) {
          allowedIds.add(p);
          p = parentById.get(p) ?? null;
        }
      }
    }
  }

  let shown = 0;
  for (const item of flat) {
    if (allowedIds && !allowedIds.has(item.node.id)) continue;

    // Skip descendants of collapsed groups (unless filtering)
    if (!query) {
      let ancestor = item.parentId;
      let skip = false;
      while (ancestor) {
        if (collapsedGroups.has(ancestor)) {
          skip = true;
          break;
        }
        ancestor = parentById.get(ancestor) ?? null;
      }
      if (skip) continue;
    }

    shown++;
    const liveVis = liveInst
      ? (liveInst.value(`${item.node.id}.visible`) as boolean | undefined) ?? (item.node.visible ?? true)
      : (item.node.visible ?? true);

    const row = document.createElement("div");
    row.className = "tree-row";
    if (item.node.id === selectedNodeId) row.classList.add("selected");
    if (!liveVis) row.classList.add("is-hidden");
    row.style.paddingLeft = `${6 + item.depth * 13}px`;
    row.setAttribute("role", "treeitem");
    row.setAttribute("aria-selected", String(item.node.id === selectedNodeId));
    row.dataset.nodeId = item.node.id;

    const twist = document.createElement("button");
    twist.type = "button";
    twist.className = "tree-twist";
    if (item.hasChildren) {
      const isCol = collapsedGroups.has(item.node.id);
      twist.textContent = isCol ? "▸" : "▾";
      twist.setAttribute("aria-label", isCol ? `Expand ${item.node.id}` : `Collapse ${item.node.id}`);
      twist.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (collapsedGroups.has(item.node.id)) collapsedGroups.delete(item.node.id);
        else collapsedGroups.add(item.node.id);
        renderTree();
      });
    } else {
      twist.tabIndex = -1;
      twist.disabled = true;
    }

    const iconWrap = document.createElement("span");
    iconWrap.innerHTML = nodeTypeIconSvg(item.node.type);

    const label = document.createElement("span");
    label.className = "tree-label mono";
    label.textContent = item.node.id;
    label.title = `${item.node.id} (${item.node.type})`;

    row.append(twist, iconWrap.firstElementChild!, label);

    if (drivenNodes.has(item.node.id)) {
      const dDot = document.createElement("span");
      dDot.className = "tree-driven-dot";
      dDot.title = "Actively driven";
      row.appendChild(dDot);
    }

    const visDot = document.createElement("span");
    visDot.className = liveVis ? "tree-vis-dot" : "tree-vis-dot off";
    visDot.title = liveVis ? "Visible" : "Hidden";
    row.appendChild(visDot);

    row.addEventListener("mouseenter", () => {
      hoveredNodeId = item.node.id;
      drawOverlay();
    });
    row.addEventListener("mouseleave", () => {
      if (hoveredNodeId === item.node.id) {
        hoveredNodeId = null;
        drawOverlay();
      }
    });
    row.addEventListener("click", () => selectNode(item.node.id));

    treeList.appendChild(row);
  }

  if (shown === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-note";
    empty.textContent = `No nodes matching "${treeSearch.value}".`;
    treeList.replaceChildren(empty);
  }
}

treeSearch.addEventListener("input", () => renderTree());
treeSearch.addEventListener("keydown", (ev) => {
  // Chrome clears a search input on Escape natively without firing
  // "input", which used to leave the tree filtered under an empty box.
  if (ev.key === "Escape") {
    treeSearch.value = "";
    renderTree();
  }
});

function selectNode(nodeId: string | null): void {
  selectedNodeId = nodeId;
  // Expand ancestors so selected node is visible in tree
  if (nodeId) {
    let p = parentById.get(nodeId) ?? null;
    while (p) {
      collapsedGroups.delete(p);
      p = parentById.get(p) ?? null;
    }
    setRightTopTab("inspector");
  }
  renderTree();
  treeList.querySelector(".tree-row.selected")?.scrollIntoView({ block: "nearest" });
  renderInspectorStructure();
  updateInspectorLiveValues();
  drawOverlay();
}

// ─────────────────────────── Inspector Panel ───────────────────────────

interface InspectorRowDom {
  propPath: string;
  prop: string;
  tr: HTMLTableRowElement;
  liveTd: HTMLTableCellElement;
  driversTd: HTMLTableCellElement;
}

let inspectorRows: InspectorRowDom[] = [];
let inspectorBoundsEl: HTMLElement | null = null;
let inspectorCardUpdaters: Array<(inst: WispInstance, dl: DisplayList | null) => void> = [];

function rgbaToCss(c: [number, number, number, number]): string {
  const r = Math.round(Math.max(0, Math.min(1, c[0])) * 255);
  const g = Math.round(Math.max(0, Math.min(1, c[1])) * 255);
  const b = Math.round(Math.max(0, Math.min(1, c[2])) * 255);
  const a = Math.max(0, Math.min(1, c[3]));
  return a >= 0.999 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${a.toFixed(2)})`;
}

function rgbaToHexLabel(c: [number, number, number, number]): string {
  const hex = (n: number) =>
    Math.round(Math.max(0, Math.min(1, n)) * 255)
      .toString(16)
      .padStart(2, "0");
  const base = `#${hex(c[0])}${hex(c[1])}${hex(c[2])}`;
  return c[3] < 0.999 ? `${base}${hex(c[3])}` : base;
}

function colorLikeToCss(c: Color): string {
  if (typeof c === "string") return c;
  return rgbaToCss([c[0], c[1], c[2], c[3] ?? 1]);
}

type GradientPaint = LinearGradient | RadialGradient;

function isGradientPaint(p: Paint | null | undefined): p is GradientPaint {
  return !!p && typeof p === "object" && !Array.isArray(p) && (p.type === "linear" || p.type === "radial");
}

function trimSegments(start: number, end: number, offset: number): [number, number][] {
  const s = Math.max(0, Math.min(1, start));
  const e = Math.max(0, Math.min(1, end));
  if (e <= s) return [];
  if (e - s >= 1 - 1e-6) return [[0, 1]];
  const mod1 = (v: number) => ((v % 1) + 1) % 1;
  const a = mod1(s + offset);
  const len = e - s;
  if (a + len <= 1) return [[a, a + len]];
  return [
    [a, 1],
    [0, a + len - 1],
  ];
}

function renderInspectorStructure(): void {
  panelInspector.innerHTML = "";
  inspectorRows = [];
  inspectorBoundsEl = null;
  inspectorCardUpdaters = [];

  if (!currentDoc || !selectedNodeId || !nodeById.has(selectedNodeId)) {
    panelInspector.innerHTML = `<div class="empty-note">Select a node in the Tree to inspect its live values and active drivers.</div>`;
    return;
  }

  const node = nodeById.get(selectedNodeId)!;
  const wrap = document.createElement("div");
  wrap.className = "inspector-wrap";

  const head = document.createElement("div");
  head.className = "inspector-node-head";
  const idEl = document.createElement("span");
  idEl.className = "inspector-node-id mono";
  idEl.textContent = node.id;
  const typeEl = document.createElement("span");
  typeEl.className = "inspector-node-type mono";
  typeEl.textContent = node.type;
  head.append(idEl, typeEl);
  wrap.appendChild(head);

  // Static metadata + live world bounds
  const meta = document.createElement("div");
  meta.className = "inspector-meta-grid mono";
  const addMeta = (k: string, v: string): HTMLElement => {
    const kEl = document.createElement("span");
    kEl.textContent = k;
    const vEl = document.createElement("span");
    vEl.style.color = "var(--text)";
    vEl.textContent = v;
    meta.append(kEl, vEl);
    return vEl;
  };
  const effOrigin: [number, number] =
    node.origin ?? (node.type === "text" ? (node.at ?? [0, 0]) : [0, 0]);
  const originSuffix = !node.origin && node.type === "text" ? " (at)" : "";
  addMeta("origin", `[${effOrigin[0].toFixed(1)}, ${effOrigin[1].toFixed(1)}]${originSuffix}`);
  if (node.clip) addMeta("clip", node.clip);
  if (node.blend) addMeta("blend", node.blend);
  inspectorBoundsEl = addMeta("bounds", "—");
  wrap.appendChild(meta);

  const editor = buildNodeEditor(editHost, node.id);
  if (editor) wrap.appendChild(editor);

  // Specialized Card 1: Text node (template + live resolved string + typography)
  if (node.type === "text") {
    const card = document.createElement("div");
    card.className = "insp-card";
    const hdr = document.createElement("div");
    hdr.className = "insp-card-head";
    hdr.innerHTML = `<span>Text</span><span class="mono">${node.font} · ${node.align ?? "left"}</span>`;

    const resRow = document.createElement("div");
    resRow.className = "insp-text-row";
    const resLbl = document.createElement("span");
    resLbl.className = "insp-sub-label";
    resLbl.textContent = "Resolved";
    const resVal = document.createElement("code");
    resVal.className = "insp-text-box is-live mono";
    resVal.textContent = node.text;
    resRow.append(resLbl, resVal);

    const typoRow = document.createElement("div");
    typoRow.className = "insp-kv-line mono";
    const at = node.at ?? [0, 0];
    typoRow.textContent = `at [${at[0]}, ${at[1]}] · lh ${(node.lineHeight ?? 1.2).toFixed(2)}`;

    // The template itself is edited in the Edit card above; this card shows what it resolves to.
    card.append(hdr, resRow, typoRow);
    wrap.appendChild(card);

    inspectorCardUpdaters.push((inst) => {
      const liveText = inst.value(`${node.id}.text`);
      const liveSize = inst.value(`${node.id}.size`);
      const liveSpacing = inst.value(`${node.id}.letterSpacing`);
      resVal.textContent = typeof liveText === "string" ? liveText : node.text;
      const sz = typeof liveSize === "number" ? liveSize.toFixed(1) : String(node.size);
      const ls = typeof liveSpacing === "number" ? liveSpacing.toFixed(1) : String(node.letterSpacing ?? 0);
      typoRow.textContent = `at [${at[0]}, ${at[1]}] · size ${sz} · ls ${ls} · lh ${(node.lineHeight ?? 1.2).toFixed(2)}`;
    });
  }

  // Specialized Card 2: Gradient fill (live preview bar + coords + live stops)
  if ("fill" in node && isGradientPaint(node.fill)) {
    const grad = node.fill;
    const card = document.createElement("div");
    card.className = "insp-card";
    const hdr = document.createElement("div");
    hdr.className = "insp-card-head";
    const coordSpan = document.createElement("span");
    coordSpan.className = "mono";
    hdr.innerHTML = `<span>${grad.type === "linear" ? "Linear Gradient" : "Radial Gradient"}</span>`;
    hdr.appendChild(coordSpan);

    const bar = document.createElement("div");
    bar.className = "insp-grad-bar";

    const stopsList = document.createElement("div");
    stopsList.className = "insp-grad-stops mono";

    card.append(hdr, bar, stopsList);
    wrap.appendChild(card);

    inspectorCardUpdaters.push((_inst, dl) => {
      const op = dl?.ops.find((o) => o.op === "path" && o.id === node.id);
      const liveFill = op && op.op === "path" ? op.fill : undefined;
      if (liveFill && (liveFill.type === "linear" || liveFill.type === "radial")) {
        if (liveFill.type === "linear") {
          coordSpan.textContent = `(${liveFill.x1.toFixed(0)},${liveFill.y1.toFixed(0)}) → (${liveFill.x2.toFixed(0)},${liveFill.y2.toFixed(0)})`;
        } else {
          coordSpan.textContent = `c(${liveFill.cx.toFixed(0)},${liveFill.cy.toFixed(0)}) r=${liveFill.r.toFixed(0)}`;
        }
        const cssStops = liveFill.stops
          .map((s) => `${rgbaToCss(s.color)} ${(Math.max(0, Math.min(1, s.offset)) * 100).toFixed(1)}%`)
          .join(", ");
        bar.style.background = `linear-gradient(90deg, ${cssStops})`;
        stopsList.innerHTML = "";
        liveFill.stops.forEach((s, idx) => {
          const row = document.createElement("div");
          row.className = "insp-grad-stop-row";
          const sw = document.createElement("span");
          sw.className = "color-swatch";
          sw.style.background = rgbaToCss(s.color);
          const idxEl = document.createElement("span");
          idxEl.className = "insp-stop-idx";
          idxEl.textContent = `#${idx}`;
          const offEl = document.createElement("span");
          offEl.className = "insp-stop-off";
          offEl.textContent = `${(s.offset * 100).toFixed(1)}%`;
          const colEl = document.createElement("span");
          colEl.className = "insp-stop-col";
          colEl.textContent = rgbaToHexLabel(s.color);
          row.append(sw, idxEl, offEl, colEl);
          stopsList.appendChild(row);
        });
      } else {
        // Fallback to authored gradient when node is currently hidden
        coordSpan.textContent =
          grad.type === "linear"
            ? `(${grad.x1},${grad.y1}) → (${grad.x2},${grad.y2})`
            : `c(${grad.cx},${grad.cy}) r=${grad.r}`;
        const cssStops = grad.stops
          .map((s) => `${colorLikeToCss(s.color)} ${(s.offset * 100).toFixed(1)}%`)
          .join(", ");
        bar.style.background = `linear-gradient(90deg, ${cssStops})`;
        stopsList.innerHTML = "";
        grad.stops.forEach((s, idx) => {
          const row = document.createElement("div");
          row.className = "insp-grad-stop-row";
          const sw = document.createElement("span");
          sw.className = "color-swatch";
          sw.style.background = colorLikeToCss(s.color);
          const idxEl = document.createElement("span");
          idxEl.className = "insp-stop-idx";
          idxEl.textContent = `#${idx}`;
          const offEl = document.createElement("span");
          offEl.className = "insp-stop-off";
          offEl.textContent = `${(s.offset * 100).toFixed(1)}%`;
          const colEl = document.createElement("span");
          colEl.className = "insp-stop-col";
          colEl.textContent = formatPropValue(s.color);
          row.append(sw, idxEl, offEl, colEl);
          stopsList.appendChild(row);
        });
      }
    });
  }

  // Specialized Card 3: Stroke Trim (visual [0..1] span bar + live start/end/offset)
  if ("stroke" in node && node.stroke) {
    const strokeDef = node.stroke;
    const card = document.createElement("div");
    card.className = "insp-card";
    const hdr = document.createElement("div");
    hdr.className = "insp-card-head";
    const trimStatus = document.createElement("span");
    trimStatus.className = "mono";
    hdr.innerHTML = `<span>Stroke Trim</span>`;
    hdr.appendChild(trimStatus);

    const track = document.createElement("div");
    track.className = "insp-trim-track";

    const vals = document.createElement("div");
    vals.className = "insp-kv-line mono";

    card.append(hdr, track, vals);
    wrap.appendChild(card);

    inspectorCardUpdaters.push((inst) => {
      const start = Number(inst.value(`${node.id}.stroke.trimStart`) ?? strokeDef.trimStart ?? 0);
      const end = Number(inst.value(`${node.id}.stroke.trimEnd`) ?? strokeDef.trimEnd ?? 1);
      const offset = Number(inst.value(`${node.id}.stroke.trimOffset`) ?? strokeDef.trimOffset ?? 0);
      const segs = trimSegments(start, end, offset);
      const isFull = end - start >= 1 - 1e-6;
      const isEmpty = segs.length === 0;
      trimStatus.textContent = isEmpty ? "empty" : isFull ? "full" : `${Math.round((end - start) * 100)}%`;

      track.innerHTML = "";
      for (const [a, b] of segs) {
        const segEl = document.createElement("div");
        segEl.className = "insp-trim-seg";
        segEl.style.left = `${a * 100}%`;
        segEl.style.width = `${Math.max(0.8, (b - a) * 100)}%`;
        track.appendChild(segEl);
      }

      const dashOff = inst.value(`${node.id}.stroke.dashOffset`);
      const dashPart =
        strokeDef.dash && strokeDef.dash.length > 0 && typeof dashOff === "number"
          ? ` · dashOff ${dashOff.toFixed(1)}`
          : "";
      vals.textContent = `start ${start.toFixed(2)} · end ${end.toFixed(2)} · off ${offset.toFixed(2)}${dashPart}`;
    });
  }

  // Specialized Card 4: Emitter (live particle count / max + live rate + palette swatches)
  if (node.type === "emitter") {
    const card = document.createElement("div");
    card.className = "insp-card";
    const hdr = document.createElement("div");
    hdr.className = "insp-card-head";
    const countSpan = document.createElement("span");
    countSpan.className = "mono insp-em-count";
    hdr.innerHTML = `<span>Emitter</span>`;
    hdr.appendChild(countSpan);

    const meter = document.createElement("div");
    meter.className = "insp-meter";
    const fillBar = document.createElement("div");
    fillBar.className = "insp-meter-fill";
    meter.appendChild(fillBar);

    const infoLine = document.createElement("div");
    infoLine.className = "insp-kv-line mono";

    card.append(hdr, meter, infoLine);

    if (node.colors && node.colors.length > 0) {
      const palette = document.createElement("div");
      palette.className = "insp-palette";
      const lbl = document.createElement("span");
      lbl.className = "insp-sub-label";
      lbl.textContent = "Colors";
      palette.appendChild(lbl);
      for (const c of node.colors) {
        const sw = document.createElement("span");
        sw.className = "color-swatch insp-palette-swatch";
        sw.style.background = colorLikeToCss(c);
        sw.title = formatPropValue(c);
        palette.appendChild(sw);
      }
      card.appendChild(palette);
    }

    wrap.appendChild(card);

    const maxParticles = node.max ?? 40;
    const prefix = `${node.id}#`;
    inspectorCardUpdaters.push((inst, dl) => {
      let liveCount = 0;
      if (dl) {
        for (const op of dl.ops) {
          if (op.op === "path" && op.id.startsWith(prefix)) liveCount++;
        }
      }
      const liveRate = Number(inst.value(`${node.id}.rate`) ?? node.rate ?? 0);
      countSpan.textContent = `${liveCount} / ${maxParticles} live`;
      fillBar.style.width = `${Math.min(100, (liveCount / Math.max(1, maxParticles)) * 100)}%`;
      infoLine.textContent = `rate ${liveRate.toFixed(1)}/s · life ${Array.isArray(node.life) ? `${node.life[0]}–${node.life[1]}s` : `${node.life}s`}`;
    });
  }

  const table = document.createElement("table");
  table.className = "prop-table";
  table.innerHTML = `<thead><tr><th>Prop</th><th>Rest</th><th>Live</th><th>Driven by</th></tr></thead>`;
  const tbody = document.createElement("tbody");

  for (const prop of inspectablePropsForNode(node)) {
    const propPath = `${node.id}.${prop}`;
    const restVal = restValueForDisplay(node, prop);

    const tr = document.createElement("tr");
    tr.className = "prop-row";

    const nameTd = document.createElement("td");
    nameTd.className = "prop-name mono";
    nameTd.textContent = prop;

    const restTd = document.createElement("td");
    restTd.className = "prop-rest mono";
    restTd.textContent = formatPropValue(restVal);

    const liveTd = document.createElement("td");
    liveTd.className = "prop-live mono";
    liveTd.textContent = "—";

    const driversTd = document.createElement("td");
    driversTd.className = "prop-drivers";

    tr.append(nameTd, restTd, liveTd, driversTd);
    tbody.appendChild(tr);
    inspectorRows.push({ propPath, prop, tr, liveTd, driversTd });
  }

  table.appendChild(tbody);
  wrap.appendChild(table);
  panelInspector.appendChild(wrap);
}

function updateInspectorLiveValues(): void {
  const inst = activeRenderInstance();
  if (!currentDoc || !inst || !selectedNodeId) return;

  if (inspectorBoundsEl) {
    const b = inst.worldBounds(selectedNodeId);
    inspectorBoundsEl.textContent = b
      ? `${b.x.toFixed(0)}, ${b.y.toFixed(0)} · ${b.width.toFixed(0)}×${b.height.toFixed(0)}`
      : "hidden / empty";
  }

  const dl = inspectorCardUpdaters.length > 0 ? inst.displayList() : null;
  for (const fn of inspectorCardUpdaters) {
    fn(inst, dl);
  }

  const scrubDriven = scrubbingClip ? clipDrivenProps(currentDoc, scrubbingClip).all : null;
  for (const row of inspectorRows) {
    const liveVal = inst.value(row.propPath);
    const isColorProp =
      row.prop === "fill" ||
      row.prop === "stroke.color" ||
      (row.prop.startsWith("fill.stops.") && row.prop.endsWith(".color"));
    if (isColorProp && typeof liveVal === "string") {
      row.liveTd.innerHTML = `<span class="color-swatch" style="background:${liveVal}"></span>${formatPropValue(liveVal)}`;
    } else {
      row.liveTd.textContent = formatPropValue(liveVal);
    }

    const drivers = scrubDriven
      ? scrubDriven.has(row.propPath)
        ? [{ kind: "layer" as const, label: `scrub:${scrubbingClip}`, detail: `Driven by clip "${scrubbingClip}"` }]
        : []
      : getActiveDrivers(currentDoc, inst, row.propPath);

    row.tr.classList.toggle("is-driven", drivers.length > 0);
    row.driversTd.innerHTML = "";
    for (const d of drivers) {
      const chip = document.createElement("span");
      chip.className = `driver-chip ${d.kind} mono`;
      chip.textContent = d.label;
      chip.title = d.detail;
      row.driversTd.appendChild(chip);
    }
  }
}

// ─────────────────────────── Problems Panel ───────────────────────────

function renderProblems(): void {
  panelProblems.innerHTML = "";
  const errCount = currentDiagnostics.filter((d) => d.severity === "error").length;
  const warnCount = currentDiagnostics.filter((d) => d.severity === "warning").length;

  problemsBadge.textContent = String(currentDiagnostics.length);
  problemsBadge.classList.toggle("has-errors", errCount > 0);
  problemsBadge.classList.toggle("has-warnings", errCount === 0 && warnCount > 0);

  if (currentDiagnostics.length === 0) {
    panelProblems.innerHTML = `<div class="empty-note">No validation errors or lint warnings.</div>`;
    return;
  }

  const list = document.createElement("div");
  list.className = "problems-list";

  for (const diag of currentDiagnostics) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "problem-item";

    const top = document.createElement("div");
    top.className = "problem-top";
    const sev = document.createElement("span");
    sev.className = `sev-pill sev-${diag.severity} mono`;
    sev.textContent = diag.code;
    const pth = document.createElement("span");
    pth.className = "problem-path mono";
    pth.textContent = diag.path || "/";
    pth.title = diag.path || "/";
    top.append(sev, pth);

    const msg = document.createElement("div");
    msg.className = "problem-msg";
    msg.textContent = diag.message;
    btn.append(top, msg);

    if (diag.hint) {
      const hint = document.createElement("div");
      hint.className = "problem-hint";
      hint.textContent = diag.hint;
      btn.appendChild(hint);
    }

    btn.addEventListener("click", () => {
      // After a failed open, diagnostics describe the file that did NOT
      // load; jumping into the still-live document would land wrong.
      if (diagnosticsAreStale) return;
      const target = resolveDiagnosticTarget(currentDoc, diag.path);
      if (target.nodeId) selectNode(target.nodeId);
      if (target.clipName) timeline.selectClip(target.clipName);
      if (target.layerName) {
        setRightBottomTab("machine");
        const card = panelMachine.querySelector<HTMLElement>(`[data-layer="${CSS.escape(target.layerName)}"]`);
        if (card) {
          card.scrollIntoView({ block: "nearest", behavior: "smooth" });
          card.classList.add("flash-highlight");
          setTimeout(() => card.classList.remove("flash-highlight"), 1400);
        }
      }
    });

    list.appendChild(btn);
  }
  panelProblems.appendChild(list);
}

// ─────────────────────────── Machine Panel & Events Log ───────────────────────────

function renderMachinePanel(): void {
  panelMachine.innerHTML = "";
  layerGraphs = [];
  triggerNames = [];
  inputControlSyncers.clear();
  smoothedInputUpdaters.length = 0;
  internalInputsEl = null;
  internalInputsList = [];

  if (!currentDoc?.machine) {
    panelMachine.innerHTML = `<div class="empty-note">This document has no state machine.</div>`;
    return;
  }

  const wrap = document.createElement("div");
  wrap.className = "machine-wrap";

  // 1. Inputs section
  const inputs = currentDoc.machine.inputs ? Object.entries(currentDoc.machine.inputs) : [];
  if (inputs.length > 0) {
    const sec = document.createElement("div");
    const lbl = document.createElement("div");
    lbl.className = "section-label";
    lbl.innerHTML = `<span>Inputs</span><span class="mono">1–9 triggers</span>`;
    sec.appendChild(lbl);

    const grid = document.createElement("div");
    grid.className = "inputs-grid";

    const publicInputs = inputs.filter(([name]) => !name.startsWith("_"));
    const internalInputs = inputs.filter(([name]) => name.startsWith("_"));

    // Triggers first in a crisp button row
    const triggers = publicInputs.filter(([, def]) => def.type === "trigger");
    if (triggers.length > 0) {
      const row = document.createElement("div");
      row.className = "triggers-row";
      triggers.forEach(([name], idx) => {
        triggerNames.push(name);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn trigger-btn";
        btn.innerHTML = `${idx < 9 ? `<span class="kbd-mini mono">${idx + 1}</span>` : ""}<span>${name}</span>`;
        btn.title = idx < 9 ? `Fire "${name}" (key ${idx + 1})` : `Fire "${name}"`;
        btn.addEventListener("click", () => {
          if (bottomTab === "scenario") setBottomTab("timeline");
          exitScrub();
          currentInstance?.fire(name);
          if (!playing) stepOneFrame();
        });
        row.appendChild(btn);
      });
      grid.appendChild(row);
    }

    // Booleans & numbers
    for (const [name, def] of publicInputs) {
      if (def.type === "trigger") continue;
      if (def.type === "bool") {
        const row = document.createElement("label");
        row.className = "input-row";
        const nSpan = document.createElement("span");
        nSpan.className = "input-name mono";
        nSpan.textContent = name;
        nSpan.title = name;
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = Boolean(currentInstance?.getInput(name) ?? def.default ?? false);
        const vSpan = document.createElement("span");
        vSpan.className = "input-val mono";
        vSpan.textContent = cb.checked ? "true" : "false";
        cb.addEventListener("change", () => {
          if (bottomTab === "scenario") setBottomTab("timeline");
          exitScrub();
          currentInstance?.setInput(name, cb.checked);
          vSpan.textContent = cb.checked ? "true" : "false";
          if (!playing) {
            currentInstance?.advance(0);
            drawStageFrame();
            updateInspectorLiveValues();
          }
        });
        inputControlSyncers.set(name, (val) => {
          cb.checked = Boolean(val);
          vSpan.textContent = cb.checked ? "true" : "false";
        });
        row.append(nSpan, cb, vSpan);
        grid.appendChild(row);
      } else if (def.type === "number") {
        const min = def.min ?? 0;
        const max = def.max ?? 1;
        const stepAttr = max - min <= 2 ? "0.01" : max - min <= 20 ? "0.1" : "1";
        const curTarget = Number(currentInstance?.getInput(name) ?? def.default ?? 0);
        const hasSmooth = typeof def.smooth === "number" && def.smooth > 0;

        const block = document.createElement("div");
        block.className = hasSmooth ? "input-block is-smoothed" : "input-block";

        const row = document.createElement("label");
        row.className = "input-row";
        const nSpan = document.createElement("span");
        nSpan.className = "input-name mono";
        nSpan.textContent = name;
        nSpan.title = hasSmooth ? `${name} (smooth ${def.smooth}s)` : name;

        const slider = document.createElement("input");
        slider.type = "range";
        slider.className = "input-slider";
        slider.min = String(min);
        slider.max = String(max);
        slider.step = stepAttr;
        slider.value = String(curTarget);
        const vSpan = document.createElement("span");
        vSpan.className = "input-val mono";
        vSpan.textContent = curTarget.toFixed(2);
        slider.addEventListener("input", () => {
          if (bottomTab === "scenario") setBottomTab("timeline");
          exitScrub();
          const num = Number(slider.value);
          currentInstance?.setInput(name, num);
          vSpan.textContent = num.toFixed(2);
          if (!playing) {
            currentInstance?.advance(0);
            drawStageFrame();
            updateInspectorLiveValues();
            updateMachineGraphs();
          }
        });
        inputControlSyncers.set(name, (val) => {
          const num = Number(val);
          slider.value = String(num);
          vSpan.textContent = num.toFixed(2);
        });
        row.append(nSpan, slider, vSpan);
        block.appendChild(row);

        if (hasSmooth) {
          const smoothRow = document.createElement("div");
          smoothRow.className = "input-smooth-row mono";

          const badge = document.createElement("span");
          badge.className = "smooth-badge";
          badge.textContent = `smooth ${def.smooth}s`;

          const track = document.createElement("div");
          track.className = "smooth-track";
          const fill = document.createElement("div");
          fill.className = "smooth-fill";
          const targetPin = document.createElement("div");
          targetPin.className = "smooth-target-pin";
          track.append(fill, targetPin);

          const readout = document.createElement("span");
          readout.className = "smooth-readout";

          smoothRow.append(badge, track, readout);
          block.appendChild(smoothRow);

          const span = Math.max(1e-6, max - min);
          smoothedInputUpdaters.push((inst) => {
            const tgt = Number(inst.getInput(name) ?? def.default ?? 0);
            const cur = inst.smoothedInput?.(name) ?? tgt;
            const curPct = Math.max(0, Math.min(100, ((cur - min) / span) * 100));
            const tgtPct = Math.max(0, Math.min(100, ((tgt - min) / span) * 100));
            fill.style.width = `${curPct}%`;
            targetPin.style.left = `${tgtPct}%`;
            readout.textContent = `cur ${cur.toFixed(2)} → tgt ${tgt.toFixed(2)}`;
            slider.value = String(tgt);
            vSpan.textContent = tgt.toFixed(2);
          });
        }

        grid.appendChild(block);
      }
    }

    sec.appendChild(grid);
    if (internalInputs.length > 0) {
      const details = document.createElement("details");
      details.className = "internal-inputs";
      const summary = document.createElement("summary");
      summary.textContent = `Internal inputs (${internalInputs.length})`;
      const names = document.createElement("div");
      names.className = "meta-text mono";
      names.style.fontSize = "11px";
      names.style.whiteSpace = "normal";
      internalInputsEl = names;
      internalInputsList = internalInputs;
      details.append(summary, names);
      sec.appendChild(details);
    }
    wrap.appendChild(sec);
  }

  // 2. Layer State Graphs
  if (currentDoc.machine.layers.length > 0) {
    const sec = document.createElement("div");
    const lbl = document.createElement("div");
    lbl.className = "section-label";
    lbl.innerHTML = `<span>Layers</span><span>click state to force</span>`;
    sec.appendChild(lbl);

    const list = document.createElement("div");
    list.style.cssText = "display:flex; flex-direction:column; gap:8px;";

    for (const layer of currentDoc.machine.layers) {
      const ctrl = createLayerGraph(layer, (layerName, stateName) => {
        if (bottomTab === "scenario") setBottomTab("timeline");
        exitScrub();
        currentInstance?.forceState(layerName, stateName);
        // Sync timeline to the forced state's clip if it has one
        const st = layer.states[stateName];
        if (st?.clip) timeline.selectClip(st.clip);
        drawStageFrame();
        updateMachineGraphs();
        updateInspectorLiveValues();
        renderTree();
      });
      ctrl.element.dataset["layer"] = layer.name;
      layerGraphs.push({ name: layer.name, ctrl });
      list.appendChild(ctrl.element);
    }
    sec.appendChild(list);
    wrap.appendChild(sec);
  }

  panelMachine.appendChild(wrap);
  updateMachineGraphs();
}

function updateMachineGraphs(): void {
  const inst = activeRenderInstance();
  if (!inst) return;
  for (const lg of layerGraphs) {
    lg.ctrl.update(inst.layer(lg.name));
  }
  for (const fn of smoothedInputUpdaters) {
    fn(inst);
  }
  if (internalInputsEl && internalInputsList.length > 0) {
    internalInputsEl.textContent = internalInputsList
      .map(([n, d]) => `${n}: ${d.type} = ${String(inst.getInput(n) ?? ("default" in d ? d.default : undefined) ?? "")}`)
      .join(" · ");
  }
}

function renderEventsLog(): void {
  eventsBadge.textContent = String(eventsLog.length);
  panelEvents.innerHTML = "";
  if (eventsLog.length === 0) {
    panelEvents.innerHTML = `<div class="empty-note">No events emitted yet.</div>`;
    return;
  }
  const list = document.createElement("div");
  list.className = "events-list";
  // Most recent first
  for (let i = eventsLog.length - 1; i >= 0; i--) {
    const ev = eventsLog[i];
    const row = document.createElement("div");
    row.className = "event-row";
    const t = document.createElement("span");
    t.className = "event-time mono";
    t.textContent = `${ev.time.toFixed(2)}s`;
    const tag = document.createElement("span");
    tag.className = `event-tag ${ev.type} mono`;
    tag.textContent = ev.type === "statechange" ? "state" : ev.type;
    const det = document.createElement("span");
    det.className = "event-detail mono";
    if (ev.type === "statechange") {
      det.textContent = `${ev.layer}: ${ev.from} → ${ev.to}`;
    } else if (ev.type === "input") {
      det.textContent = `${ev.name} = ${String(ev.value)}`;
    } else {
      det.textContent =
        ev.data !== undefined ? `${ev.name} ${JSON.stringify(ev.data)}` : ev.name;
    }
    row.append(t, tag, det);
    list.appendChild(row);
  }
  panelEvents.appendChild(list);
}

// ─────────────────────────── Stage State Overlay ───────────────────────────

function showStageState(
  title: string,
  body: string,
  actionBtn?: { label: string; onClick: () => void } | Array<{ label: string; onClick: () => void }>,
): void {
  stageStateTitle.textContent = title;
  stageStateBody.textContent = body;
  stageStateActions.innerHTML = "";
  const actions = actionBtn ? (Array.isArray(actionBtn) ? actionBtn : [actionBtn]) : [];
  actions.forEach((action, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = i === 0 ? "btn btn-primary" : "btn";
    b.textContent = action.label;
    b.addEventListener("click", action.onClick);
    stageStateActions.appendChild(b);
  });
  stageState.classList.remove("hidden");
}

function showEmptyState(): void {
  showStageState(
    "Open a Wisp document",
    "Studio runs entirely in your browser — nothing is uploaded. Drag & drop a .wisp.json file anywhere on this page, paste its JSON, pick an example above, or link straight to a document with ?doc=<url>.",
    [
      { label: "Open a file…", onClick: () => fileInput.click() },
      { label: "Paste JSON…", onClick: () => togglePasteModal(true) },
    ],
  );
}

function hideStageState(): void {
  stageState.classList.add("hidden");
}

// ─────────────────────────── Editing: session, undo, take-away ───────────────────────────

/**
 * The edit session. `diskText` is the last version seen from the file (the live
 * reload poll compares against it, never against the working text, or the poll
 * would revert every edit). `history[0]` is the text as opened; each accepted
 * edit appends the new working text; `historyIndex` points at the current one.
 */
let diskText = "";
let history: string[] = [""];
let historyIndex = 0;
/** Every place edited this session, in first-edit order (the note and the count come from the net diff). */
const editTargets = new Map<string, EditTarget>();
let docFileName = "document.wisp.json";
let choiceOpen = false;
let rawCache: { text: string; raw: unknown } | null = null;

function rawOf(text: string): unknown {
  if (rawCache?.text !== text) rawCache = { text, raw: JSON.parse(text) as unknown };
  return rawCache.raw;
}

function baseText(): string {
  return history[0] ?? "";
}

function currentChanges(): NetChange[] {
  if (editTargets.size === 0 || currentSourceText === baseText()) return [];
  try {
    return netChanges(JSON.parse(baseText()) as unknown, rawOf(currentSourceText), editTargets.values());
  } catch {
    return [];
  }
}

function editCount(): number {
  return currentChanges().length;
}

function resetEditSession(text: string, fromDisk: boolean, fileName: string): void {
  setFieldWarnings(new Map());
  history = [text];
  historyIndex = 0;
  editTargets.clear();
  if (fromDisk) diskText = text;
  docFileName = fileName;
  syncEditBar();
}

function fileNameFor(sourceLabel: string, docPath: string | null, localName?: string): string {
  const raw = localName ?? docPath ?? sourceLabel;
  const name = raw.split("?")[0]!.split("/").filter(Boolean).at(-1) ?? "document.wisp.json";
  return name.endsWith(".json") ? name : `${name}.wisp.json`;
}

function syncEditBar(): void {
  const changes = currentChanges();
  const n = changes.length;
  editPill.classList.toggle("hidden", n === 0);
  btnRevert.classList.toggle("hidden", n === 0);
  editPillText.textContent = `Edited · ${n} change${n === 1 ? "" : "s"}`;
  editPill.title = n > 0 ? agentNote(docFileName, changes) : "";
  btnUndo.disabled = !currentDoc || historyIndex === 0;
  btnRedo.disabled = !currentDoc || historyIndex >= history.length - 1;
  btnExport.disabled = !currentDoc;
  btnExport.classList.toggle("btn-primary", n > 0);
  miCopyNote.disabled = n === 0;
}

// Transient previews (scrubbing, dragging in a colour picker): parse and swap
// the instance once per frame, without touching the panels or the history.
let previewText: string | null = null;
let previewRaf = 0;
let previewActive = false;

function captureRuntime(inst: WispInstance | null, doc: WispDoc | null): { inputs: Map<string, number | boolean | string>; states: Record<string, string> } {
  const inputs = new Map<string, number | boolean | string>();
  if (inst && doc?.machine?.inputs) {
    for (const [k, def] of Object.entries(doc.machine.inputs)) {
      if (def.type === "trigger") continue;
      const v = inst.getInput(k);
      if (v !== undefined) inputs.set(k, v);
    }
  }
  return { inputs, states: inst ? inst.states() : {} };
}

/** Put a fresh instance back where the old one was: same inputs, same layer states. */
function restoreRuntime(
  inst: WispInstance,
  oldDoc: WispDoc | null,
  doc: WispDoc,
  saved: { inputs: Map<string, number | boolean | string>; states: Record<string, string> },
): void {
  const defs = doc.machine?.inputs ?? {};
  const oldDefs = oldDoc?.machine?.inputs ?? {};
  for (const [k, def] of Object.entries(defs)) {
    if (def.type === "trigger") continue;
    const oldDef = oldDefs[k];
    const newDefault = "default" in def ? def.default : undefined;
    const oldDefault = oldDef && "default" in oldDef ? oldDef.default : undefined;
    // An edited default is what the person wants to see, so it beats the preserved live value.
    if (oldDef && newDefault !== undefined && newDefault !== oldDefault) inst.setInput(k, newDefault);
    else if (saved.inputs.has(k)) inst.setInput(k, saved.inputs.get(k)!);
  }
  inst.advance(0);
  let forced = false;
  for (const layer of doc.machine?.layers ?? []) {
    const want = saved.states[layer.name];
    if (want && layer.states[want] && inst.states()[layer.name] !== want) {
      inst.forceState(layer.name, want);
      forced = true;
    }
  }
  if (forced) inst.advance(0);
}

/** The Events log and the Machine panel's input controls follow whichever instance is live. */
function subscribeEvents(inst: WispInstance): void {
  if (unsubscribeEvents) unsubscribeEvents();
  unsubscribeEvents = inst.on("*", (ev) => {
    eventsLog.push(ev);
    if (eventsLog.length > 250) eventsLog.shift();
    if (ev.type === "input") {
      inputControlSyncers.get(ev.name)?.(ev.value);
    }
    renderEventsLog();
  });
}

function swapInstanceForPreview(doc: WispDoc): void {
  const saved = captureRuntime(currentInstance, currentDoc);
  const inst = createInstance(doc, { seed: 1 });
  restoreRuntime(inst, currentDoc, doc, saved);
  subscribeEvents(inst);
  currentDoc = doc;
  currentInstance = inst;
  previewActive = true;
  drawStageFrame();
  updateInspectorLiveValues();
}

function runPreview(): void {
  previewRaf = 0;
  const text = previewText;
  previewText = null;
  if (text === null) return;
  const parsed = parse(text);
  // An invalid intermediate value keeps the last good frame; the commit reports why.
  if (parsed.doc) swapInstanceForPreview(parsed.doc);
}

function schedulePreview(text: string): void {
  previewText = text;
  if (!previewRaf) previewRaf = requestAnimationFrame(runPreview);
}

function dropScheduledPreview(): void {
  if (previewRaf) cancelAnimationFrame(previewRaf);
  previewRaf = 0;
  previewText = null;
}

function cancelPreview(): void {
  dropScheduledPreview();
  if (!previewActive) return;
  previewActive = false;
  void commitWorkingText(currentSourceText);
}

function applyEdit(target: EditTarget, value: unknown, transient: boolean): string | null {
  if (!currentDoc) return "No document is open.";
  const text = setJsonValue(currentSourceText, target.path, value);
  if (text === null) return "Studio could not find this value in the document's source.";
  if (transient) {
    schedulePreview(text);
    return null;
  }
  dropScheduledPreview();
  if (text === currentSourceText) {
    if (previewActive) cancelPreview();
    return null;
  }
  const parsed = parse(text);
  if (!parsed.doc) {
    if (previewActive) cancelPreview();
    return refusalMessage(parsed.diagnostics, target.path);
  }
  const key = targetKey(target.path);
  if (!editTargets.has(key)) editTargets.set(key, target);
  // Valid but not necessarily good: show the lint findings this edit introduced on its field.
  const seen = new Set(currentDiagnostics.map((d) => `${d.code}|${d.path}|${d.message}`));
  const added = lint(parsed.doc).filter((d) => !seen.has(`${d.code}|${d.path}|${d.message}`));
  setFieldWarnings(
    target.fieldKey && added.length > 0 ? new Map([[target.fieldKey, added.map((d) => `${d.code}: ${d.message}`)]]) : new Map(),
  );
  history = history.slice(0, historyIndex + 1);
  history.push(text);
  historyIndex = history.length - 1;
  void commitWorkingText(text);
  return null;
}

/** Reload the stage from a working text, keeping inputs, layer states, selection, clip and focus. */
async function commitWorkingText(text: string): Promise<void> {
  previewActive = false;
  await loadDocumentFromText(text, currentDocPath ?? docFileName, {
    preserveState: true,
    docPath: currentDocPath,
    session: "edit",
  });
  syncEditBar();
}

function undoEdit(): void {
  if (historyIndex === 0) return;
  setFieldWarnings(new Map());
  historyIndex--;
  void commitWorkingText(history[historyIndex]!);
  showToast("Undone");
}

function redoEdit(): void {
  if (historyIndex >= history.length - 1) return;
  setFieldWarnings(new Map());
  historyIndex++;
  void commitWorkingText(history[historyIndex]!);
  showToast("Redone");
}

function revertAll(): void {
  if (historyIndex === 0) return;
  // A history step of its own, so Undo brings the edits back.
  history = [...history.slice(0, historyIndex + 1), baseText()];
  historyIndex = history.length - 1;
  void commitWorkingText(baseText());
  showToast("Reverted to the opened document");
}

const editHost: EditHost = {
  doc: () => currentDoc!,
  raw: () => rawOf(currentSourceText),
  apply: applyEdit,
  cancelPreview,
  paletteUsage: (name) => paletteUsage(rawOf(currentSourceText), name),
};

let toastTimer = 0;
function showToast(msg: string): void {
  toastEl.textContent = msg;
  toastEl.classList.remove("hidden");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.add("hidden"), 1800);
}

async function copyText(text: string, what: string): Promise<void> {
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.cssText = "position:fixed;left:-9999px;top:0";
    document.body.appendChild(ta);
    ta.select();
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    ta.remove();
  }
  showToast(ok ? `Copied ${what}` : `Could not reach the clipboard — ${what} not copied`);
}

function downloadEdited(): void {
  const blob = new Blob([currentSourceText], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = docFileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`Downloaded ${docFileName}`);
}

function setExportMenu(open: boolean): void {
  exportMenu.classList.toggle("hidden", !open);
  btnExport.setAttribute("aria-expanded", String(open));
  if (open) exportMenu.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
}

btnExport.addEventListener("click", () => setExportMenu(exportMenu.classList.contains("hidden")));
exportMenu.addEventListener("keydown", (ev) => {
  const items = [...exportMenu.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
  const i = items.indexOf(document.activeElement as HTMLButtonElement);
  if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
    ev.preventDefault();
    const next = (i + (ev.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  } else if (ev.key === "Escape") {
    ev.stopPropagation();
    setExportMenu(false);
    btnExport.focus();
  }
});
document.addEventListener("pointerdown", (ev) => {
  if (!exportMenu.classList.contains("hidden") && !(ev.target as HTMLElement).closest(".menu-wrap")) setExportMenu(false);
});
miDownload.addEventListener("click", () => {
  setExportMenu(false);
  downloadEdited();
});
miCopyJson.addEventListener("click", () => {
  setExportMenu(false);
  void copyText(currentSourceText, "JSON");
});
miCopyNote.addEventListener("click", () => {
  setExportMenu(false);
  void copyText(agentNote(docFileName, currentChanges()), "the note for your agent");
});
btnUndo.addEventListener("click", () => undoEdit());
btnRedo.addEventListener("click", () => redoEdit());
btnRevert.addEventListener("click", () => revertAll());

window.addEventListener("beforeunload", (ev) => {
  if (editCount() > 0) {
    ev.preventDefault();
    ev.returnValue = "";
  }
});

interface Choice {
  label: string;
  detail: string;
  primary?: boolean;
}

/** A modal with spelled-out choices. Resolves to the chosen index; Escape picks `safeIndex`. */
function askChoice(title: string, body: string, choices: Choice[], safeIndex: number): Promise<number> {
  choiceOpen = true;
  choiceTitle.textContent = title;
  choiceBody.textContent = body;
  choiceOptions.innerHTML = "";
  const prevFocus = document.activeElement as HTMLElement | null;
  return new Promise((resolve) => {
    const done = (i: number): void => {
      choiceModal.classList.add("hidden");
      choiceModal.removeEventListener("keydown", onKey);
      choiceOpen = false;
      prevFocus?.focus?.();
      resolve(i);
    };
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        done(safeIndex);
      }
    };
    choices.forEach((c, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = c.primary ? "choice-option is-primary" : "choice-option";
      const l = document.createElement("span");
      l.className = "choice-label";
      l.textContent = c.label;
      const d = document.createElement("span");
      d.className = "choice-detail";
      d.textContent = c.detail;
      b.append(l, d);
      b.addEventListener("click", () => done(i));
      choiceOptions.appendChild(b);
    });
    choiceModal.addEventListener("keydown", onKey);
    choiceModal.classList.remove("hidden");
    choiceOptions.querySelector<HTMLButtonElement>(".choice-option")?.focus();
  });
}

/** Before replacing the edited document with another one. Resolves true to go ahead. */
async function confirmDiscardEdits(what: string): Promise<boolean> {
  const n = editCount();
  if (n === 0) return true;
  const pick = await askChoice(
    `Discard ${n} unsaved change${n === 1 ? "" : "s"}?`,
    `Opening ${what} replaces ${docFileName}, which you changed in Studio. Use Export first to keep the changes.`,
    [
      { label: "Keep editing", detail: `Stay on ${docFileName} with your ${n} change${n === 1 ? "" : "s"}.`, primary: true },
      { label: `Discard and open ${what}`, detail: "Your changes are lost." },
    ],
    0,
  );
  return pick === 1;
}

/** The file changed on disk while there are unsaved edits: never overwrite silently. */
async function resolveDiskConflict(text: string, relPath: string): Promise<void> {
  const n = editCount();
  const pick = await askChoice(
    "The file changed on disk",
    `${relPath} was saved outside Studio while you have ${n} unsaved change${n === 1 ? "" : "s"} here.`,
    [
      {
        label: `Keep my ${n} change${n === 1 ? "" : "s"}`,
        detail: "Ignore the new version on disk. Export still gives you the edited file (it would replace the version on disk).",
        primary: true,
      },
      { label: "Load the version on disk", detail: `Discard my ${n} change${n === 1 ? "" : "s"} and show the file as it is now.` },
    ],
    0,
  );
  diskText = text;
  if (pick === 1) {
    await loadDocumentFromText(text, relPath, { preserveState: true, docPath: relPath });
  }
}

let loadSeq = 0;

function editApi(): Partial<NonNullable<Window["__studio"]>> {
  return {
    editedText: () => currentSourceText,
    baseText: () => baseText(),
    agentNote: () => agentNote(docFileName, currentChanges()),
    editCount: () => editCount(),
    undo: () => undoEdit(),
    redo: () => redoEdit(),
  };
}

interface EditFocus {
  key: string | null;
  cls: string | null;
  selStart: number | null;
  selEnd: number | null;
  scroll: [number, number];
}

/** Re-rendering the panels after an edit must not take the caret away from the person typing. */
function captureEditFocus(): EditFocus {
  const el = document.activeElement as HTMLElement | null;
  const row = el?.closest<HTMLElement>("[data-edit-key]") ?? null;
  const field = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el : null;
  let selStart: number | null = null;
  let selEnd: number | null = null;
  try {
    selStart = field?.selectionStart ?? null;
    selEnd = field?.selectionEnd ?? null;
  } catch {
    // colour and checkbox inputs have no selection
  }
  return {
    key: row?.dataset.editKey ?? null,
    cls: el ? ([...el.classList].find((c) => c.startsWith("ed-") && c !== "ed-input") ?? null) : null,
    selStart,
    selEnd,
    scroll: [panelInspector.scrollTop, panelTweaks.scrollTop],
  };
}

function restoreEditFocus(f: EditFocus): void {
  panelInspector.scrollTop = f.scroll[0];
  panelTweaks.scrollTop = f.scroll[1];
  if (!f.key) return;
  const rows = document.querySelectorAll<HTMLElement>(`[data-edit-key="${CSS.escape(f.key)}"]`);
  for (const row of rows) {
    if (row.offsetParent === null) continue;
    const el = f.cls ? row.querySelector<HTMLElement>(`.${f.cls}`) : row.querySelector<HTMLElement>("input, textarea");
    if (!el) continue;
    el.focus({ preventScroll: true });
    if ((el instanceof HTMLInputElement && el.type === "text") || el instanceof HTMLTextAreaElement) {
      if (f.selStart !== null && f.selEnd !== null) el.setSelectionRange(f.selStart, f.selEnd);
    }
    return;
  }
}

// ─────────────────────────── Loading & Live Reload ───────────────────────────

async function loadDocumentFromText(
  text: string,
  sourceLabel: string,
  opts?: {
    preserveState?: boolean;
    docPath?: string | null;
    localName?: string;
    /**
     * "open" (default): a new document or a new version from disk; starts a fresh edit session.
     * "edit": the working text after an edit, undo or redo; keeps the session, layer states, clip and focus.
     * "restart": the working text again from time 0; keeps the session.
     */
    session?: "open" | "edit" | "restart";
  },
): Promise<boolean> {
  const preserve = opts?.preserveState === true;
  const session = opts?.session ?? "open";
  const seq = ++loadSeq;
  const savedRuntime = session === "edit" ? captureRuntime(currentInstance, currentDoc) : null;
  const prevDoc = currentDoc;
  const savedClip = session === "edit" ? timeline.getSelectedClip() : null;

  // Capture existing inputs & selected node if hot-reloading
  const savedInputs = new Map<string, number | boolean | string>();
  if (preserve && currentInstance && currentDoc?.machine?.inputs) {
    for (const [k, def] of Object.entries(currentDoc.machine.inputs)) {
      if (def.type === "trigger") continue;
      const v = currentInstance.getInput(k);
      if (v !== undefined) savedInputs.set(k, v);
    }
  }
  const savedSelectedNode = preserve ? selectedNodeId : null;

  const parsed = parse(text);
  if (!parsed.doc) {
    currentDiagnostics = parsed.diagnostics;
    diagnosticsAreStale = !!(currentDoc && currentInstance);
    liveBadge.className = "status-pill status-error";
    liveText.textContent = `${parsed.diagnostics.length} error${parsed.diagnostics.length === 1 ? "" : "s"}`;
    renderProblems();
    setRightTopTab("problems");

    if (currentDoc && currentInstance) {
      // Keep the working document on stage; the failed file only replaces
      // the diagnostics. The picker and header stay with the live doc.
      docMeta.textContent = `${sourceLabel} · invalid — still showing ${currentDoc.name}`;
      showStageState(
        "Could not open that document",
        `${sourceLabel} failed validation with ${parsed.diagnostics.length} diagnostic(s), shown in Problems. The previous document is still loaded and playing underneath; dismiss this to keep working on it.`,
        { label: "Back to document", onClick: () => hideStageState() },
      );
      syncTransportEnabled();
      return false;
    }

    currentDoc = null;
    if (unsubscribeEvents) {
      unsubscribeEvents();
      unsubscribeEvents = null;
    }
    currentPlayer?.destroy();
    currentPlayer = null;
    currentInstance = null;
    window.__studio = { instance: null, player: null };

    const ctx = stageCanvas.getContext("2d");
    ctx?.clearRect(0, 0, stageCanvas.width, stageCanvas.height);
    drawOverlay();

    docMeta.textContent = `${sourceLabel} · invalid`;
    statTime.textContent = "0.00s";
    statFps.textContent = "— fps";
    statMs.textContent = "— ms";
    eventsLog.length = 0;

    renderTree();
    renderInspectorStructure();
    renderMachinePanel();
    renderEventsLog();
    panelTweaks.innerHTML = `<div class="empty-note">No document loaded.</div>`;
    timeline.setDoc(null);
    syncTransportEnabled();

    showStageState(
      "Document has validation errors",
      `${sourceLabel} failed validation with ${parsed.diagnostics.length} diagnostic(s). Inspect the Problems panel to jump to each issue.`,
      {
        label: "Show Problems",
        onClick: () => setRightTopTab("problems"),
      },
    );
    return false;
  }

  // Commit source/path only now that the document parsed: a failed open
  // must not clobber the live document's identity (picker, restart, reload).
  currentSourceText = text;
  exitScrub();
  if (opts && "docPath" in opts) currentDocPath = opts.docPath ?? null;
  if (opts?.localName) {
    const value = `local:${opts.localName}`;
    if (![...docPicker.options].some((o) => o.value === value)) {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = `${opts.localName} (local file)`;
      docPicker.prepend(opt);
    }
    docPicker.value = value;
  } else if (currentDocPath && [...docPicker.options].some((o) => o.value === currentDocPath)) {
    docPicker.value = currentDocPath;
  }

  const doc = parsed.doc;
  if (session === "open") {
    resetEditSession(text, true, fileNameFor(sourceLabel, currentDocPath, opts?.localName));
    if (!preserve) {
      // Instances start folded: five stars are five copies of the same parts.
      for (const item of flattenTree(doc.nodes, doc.components)) {
        if (item.node.type === "instance") collapsedGroups.add(item.node.id);
      }
    }
  }
  const lintDiags = lint(doc);
  currentDiagnostics = [...parsed.diagnostics, ...lintDiags];
  diagnosticsAreStale = false;
  currentDoc = doc;

  const lookup = buildNodeLookup(doc.nodes, doc.components);
  nodeById = lookup.byId;
  parentById = lookup.parentById;

  if (unsubscribeEvents) {
    unsubscribeEvents();
    unsubscribeEvents = null;
  }
  currentPlayer?.destroy();

  // Create player via src/player load() (zero second renderer!)
  const player = await load(doc, stageCanvas, {
    autoplay: false,
    fit: "contain",
    pointer: "none",
    seed: 1,
    reducedMotion: "ignore",
  });
  if (seq !== loadSeq) {
    // A newer load (a quicker edit, an undo) started while this one awaited; it wins.
    player.destroy();
    return false;
  }
  currentPlayer = player;
  currentInstance = player.instance;
  window.__studio = {
    // Getters: a scrub preview swaps the instance without rebuilding this object.
    get instance() {
      return currentInstance;
    },
    get player() {
      return currentPlayer;
    },
    setBottomTab,
    loadScenarioScript(script: SimScript, label = "custom.sim.json") {
      const key = `local-sim:${label}`;
      localSims.set(key, { label, script });
      setBottomTab("scenario");
      loadScenarioFromScript(script, label, key);
    },
    seekScenario(frame: number) {
      seekScenarioToFrame(frame, true);
    },
    setShowContinuity(show: boolean) {
      scenarioPanel.setShowContinuity(show);
      drawOverlay();
    },
    selectNode(id: string) {
      selectNode(id);
    },
    getScenarioTrace() {
      return activeScenarioRunner?.trace ?? null;
    },
    openText(text: string, label = "pasted.wisp.json") {
      return openPastedText(text, label);
    },
    docs() {
      return [...docPicker.options].map((o) => o.value).filter((v) => !v.startsWith("local:"));
    },
    ...editApi(),
  };

  // Restore inputs on live reload
  if (savedRuntime) {
    restoreRuntime(currentInstance, prevDoc, doc, savedRuntime);
  } else if (preserve) {
    for (const [k, v] of savedInputs) {
      if (doc.machine?.inputs?.[k] && doc.machine.inputs[k].type !== "trigger") {
        currentInstance.setInput(k, v);
      }
    }
    currentInstance.advance(0);
  } else {
    eventsLog.length = 0;
    pinPos = [doc.artboard.width * 0.5, doc.artboard.height * 0.5];
  }

  subscribeEvents(currentInstance);

  // Restore or pick a good default selected node
  if (savedSelectedNode && nodeById.has(savedSelectedNode)) {
    selectedNodeId = savedSelectedNode;
  } else {
    const flat = flattenTree(doc.nodes, doc.components);
    selectedNodeId = flat[0]?.node.id ?? null;
  }

  hideStageState();
  docMeta.textContent = `${doc.name} · ${doc.artboard.width}×${doc.artboard.height}`;
  liveBadge.className = currentDocPath && IS_DEV_SERVER ? "status-pill status-live" : "status-pill status-local";
  liveText.textContent = currentDocPath ? (IS_DEV_SERVER ? "Live" : "Web example") : "Local file";

  const focus = session === "edit" ? captureEditFocus() : null;
  layoutStageFrame();
  renderTree();
  renderInspectorStructure();
  renderProblems();
  renderMachinePanel();
  renderEventsLog();
  renderTweaks(panelTweaks, editHost);
  timeline.setDoc(doc);

  if (savedClip && doc.clips?.[savedClip]) {
    timeline.selectClip(savedClip);
  } else {
    // If the first layer's initial state plays a clip, focus that clip on the timeline
    const firstLayer = doc.machine?.layers[0];
    const initClip = firstLayer?.states[firstLayer.initial]?.clip;
    if (initClip) timeline.selectClip(initClip);
  }
  if (focus) restoreEditFocus(focus);
  syncEditBar();

  drawStageFrame();
  updateInspectorLiveValues();
  syncPlayButton();
  syncTransportEnabled();

  if (preserve && activeScenarioRunner) {
    // Re-analyze active scenario against hot-reloaded document, preserving current frame
    const prevFrame = activeScenarioRunner.frame;
    const prevScript = activeScenarioRunner.trace.script;
    const prevKey = currentSimKey ?? "reloaded";
    const trace = analyzeScenario(doc, prevScript);
    activeScenarioRunner = new ScenarioRunner(doc, trace);
    activeScenarioRunner.seek(Math.min(prevFrame, trace.totalFrames));
    scenarioPanel.setTrace(trace, prevKey, null);
    scenarioPanel.setFrame(activeScenarioRunner.frame);
    updateScenarioTabBadge();
    updateStageFailBanner();
    if (bottomTab === "scenario") {
      drawStageFrame();
      updateHudAndPanels();
    }
  } else if (!preserve) {
    void refreshDiscoveredSims(currentDocPath);
  }
  return true;
}

async function fetchAndLoadDoc(relPath: string, preserveState = false): Promise<void> {
  const external = isExternalUrl(relPath);
  const clean = external ? relPath : relPath.replace(/^\/+/, "");
  if (!preserveState) {
    showStageState("Loading document…", clean);
  }
  try {
    const resp = await fetch(cacheBusted(resolveSiteUrl(clean)), { cache: "no-store" });
    if (!resp.ok) {
      throw new Error(`Document not found: ${clean} (HTTP ${resp.status})`);
    }
    const text = await resp.text();
    // The dev server answers unknown paths with the app HTML (200).
    // That is "not found", not a JSON syntax error in the user's file.
    const contentType = resp.headers.get("content-type") ?? "";
    if (contentType.includes("text/html") || text.trimStart().startsWith("<")) {
      throw new Error(`Document not found: ${clean} (the server returned a web page instead of JSON — check the path)`);
    }
    // Compare with the last version seen on disk, never with the working text:
    // otherwise every edit would look like a change on disk and be reverted.
    if (preserveState && text === diskText) return;
    if (preserveState && choiceOpen) return;
    if (preserveState && text === currentSourceText) {
      // The edited text was saved over the file (Download, then replace): nothing is unsaved any more.
      resetEditSession(text, true, docFileName);
      return;
    }
    if (preserveState && editCount() > 0) {
      await resolveDiskConflict(text, clean);
      return;
    }
    if (external) {
      const label = clean.split("/").filter(Boolean).at(-1)?.split("?")[0] || "remote document";
      await loadDocumentFromText(text, label, { preserveState, docPath: null, localName: label });
    } else {
      await loadDocumentFromText(text, clean, { preserveState, docPath: clean });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    showStageState("Could not load document", msg, currentDoc ? { label: "Back to document", onClick: () => hideStageState() } : undefined);
  }
}

// ─────────────────────────── Playback Loop & Controls ───────────────────────────

function syncTransportEnabled(): void {
  const has = !!currentInstance;
  for (const el of [btnPlay, btnStep, btnRestart, speedSelect, btnZoomFit, btnZoom100, btnBg, btnPtrReal, btnPtrPin, btnPtrSelect, btnOverlay, clipPicker]) {
    (el as HTMLButtonElement).disabled = !has;
  }
}

function syncPlayButton(): void {
  const activePlaying = isScenarioActive() ? scenarioPlaying : playing;
  btnPlay.textContent = activePlaying ? "Pause" : "Play";
  btnPlay.classList.toggle("btn-primary", !activePlaying);
}

function stepOneFrame(): void {
  if (isScenarioActive() && activeScenarioRunner) {
    seekScenarioToFrame(activeScenarioRunner.frame + 1, true);
    return;
  }
  if (!currentInstance) return;
  exitScrub();
  playing = false;
  syncPlayButton();
  const t0 = performance.now();
  currentInstance.advance(1 / 60);
  drawStageFrame();
  const dtMs = performance.now() - t0;
  smoothedMs = dtMs;
  updateHudAndPanels();
}

function updateHudAndPanels(): void {
  const inst = activeRenderInstance();
  if (!inst || !currentDoc) return;
  if (isScenarioActive() && activeScenarioRunner) {
    const t = activeScenarioRunner.frame / activeScenarioRunner.trace.fps;
    statTime.textContent = `Scenario ${t.toFixed(2)}s`;
    statTime.title = "Scenario playback clock (60 fps deterministic)";
  } else {
    statTime.textContent = `Sim ${inst.time.toFixed(2)}s`;
    statTime.title = "Live simulation clock";
  }
  statFps.textContent = `${Math.round(smoothedFps)} fps`;
  statMs.textContent = `${smoothedMs.toFixed(2)} ms`;

  updateMachineGraphs();
  updateInspectorLiveValues();

  // Sync timeline playhead with currently playing clip when not scrubbing
  if (!scrubbingClip && !isScenarioActive() && currentInstance && currentDoc.machine) {
    const selClip = timeline.getSelectedClip();
    for (const layer of currentDoc.machine.layers) {
      const status = currentInstance.layer(layer.name);
      if (!status) continue;
      const st = layer.states[status.state];
      if (st?.clip && st.clip === selClip && currentDoc.clips?.[st.clip]) {
        const mapped = mapClipTime(currentDoc.clips[st.clip], status.time);
        timeline.setPlayhead(mapped.clipTime, false);
        break;
      }
    }
  }
}

function rafLoop(ts: number): void {
  requestAnimationFrame(rafLoop);
  if (!currentInstance || !currentDoc) {
    lastRafTs = ts;
    return;
  }

  const rawDt = lastRafTs ? Math.min(0.1, Math.max(0, (ts - lastRafTs) / 1000)) : 0;
  lastRafTs = ts;
  if (rawDt > 0) {
    const instFps = 1 / rawDt;
    smoothedFps = smoothedFps * 0.9 + Math.min(240, instFps) * 0.1;
  }

  if (isScenarioActive() && activeScenarioRunner) {
    if (scenarioPlaying) {
      scenarioFrameAccum += rawDt * activeScenarioRunner.trace.fps * scenarioSpeed;
      const steps = Math.floor(scenarioFrameAccum);
      if (steps > 0) {
        scenarioFrameAccum -= steps;
        const target = Math.min(
          activeScenarioRunner.trace.totalFrames,
          activeScenarioRunner.frame + Math.min(steps, 12),
        );
        const t0 = performance.now();
        activeScenarioRunner.seek(target);
        drawStageFrame();
        const frameMs = performance.now() - t0;
        smoothedMs = smoothedMs === 0 ? frameMs : smoothedMs * 0.85 + frameMs * 0.15;

        scenarioPanel.setFrame(activeScenarioRunner.frame);
        updateStageFailBanner();

        if (target >= activeScenarioRunner.trace.totalFrames) {
          scenarioPlaying = false;
          scenarioPanel.setPlaying(false);
          syncPlayButton();
          updateHudAndPanels();
        } else {
          uiSyncCounter++;
          if (uiSyncCounter % 3 === 0) {
            updateHudAndPanels();
          }
        }
      }
    }
    return;
  }

  if (playing && !scrubbingClip) {
    if (pointerMode === "pin") {
      currentInstance.pointerMove(pinPos[0], pinPos[1]);
    }
    const t0 = performance.now();
    currentInstance.advance(rawDt * playbackSpeed);
    drawStageFrame();
    const frameMs = performance.now() - t0;
    smoothedMs = smoothedMs === 0 ? frameMs : smoothedMs * 0.85 + frameMs * 0.15;

    uiSyncCounter++;
    if (uiSyncCounter % 3 === 0) {
      updateHudAndPanels();
    }
  }
}

btnPlay.addEventListener("click", () => {
  if (isScenarioActive() && activeScenarioRunner) {
    if (activeScenarioRunner.frame >= activeScenarioRunner.trace.totalFrames && !scenarioPlaying) {
      activeScenarioRunner.seek(0);
      scenarioPanel.setFrame(0);
    }
    scenarioPlaying = !scenarioPlaying;
    scenarioFrameAccum = 0;
    scenarioPanel.setPlaying(scenarioPlaying);
    syncPlayButton();
    if (!scenarioPlaying) {
      drawStageFrame();
      updateHudAndPanels();
    }
    return;
  }
  if (!currentInstance) return;
  if (scrubbingClip) exitScrub();
  playing = !playing;
  syncPlayButton();
  if (!playing) {
    drawStageFrame();
    updateHudAndPanels();
  }
});

btnStep.addEventListener("click", () => stepOneFrame());

btnRestart.addEventListener("click", () => {
  if (isScenarioActive() && activeScenarioRunner) {
    seekScenarioToFrame(0, false);
    return;
  }
  if (!currentSourceText) return;
  void loadDocumentFromText(currentSourceText, currentDocPath ?? "local", { preserveState: false, docPath: currentDocPath, session: "restart" });
});

speedSelect.addEventListener("change", () => {
  playbackSpeed = Number(speedSelect.value) || 1;
  if (isScenarioActive()) {
    scenarioSpeed = playbackSpeed;
    scenarioPanel.setSpeed(scenarioSpeed);
  }
});

btnZoomFit.addEventListener("click", () => {
  zoomMode = "fit";
  btnZoomFit.classList.add("active");
  btnZoom100.classList.remove("active");
  layoutStageFrame();
  drawStageFrame();
});

btnZoom100.addEventListener("click", () => {
  zoomMode = "100";
  btnZoom100.classList.add("active");
  btnZoomFit.classList.remove("active");
  layoutStageFrame();
  drawStageFrame();
});

btnBg.addEventListener("click", () => {
  showArtboardBg = !showArtboardBg;
  btnBg.textContent = showArtboardBg ? "Artboard" : "Checker";
  btnBg.setAttribute("aria-pressed", String(!showArtboardBg));
  drawStageFrame();
});

function setPointerMode(mode: "real" | "pin" | "select"): void {
  pointerMode = mode;
  btnPtrReal.classList.toggle("active", mode === "real");
  btnPtrPin.classList.toggle("active", mode === "pin");
  btnPtrSelect.classList.toggle("active", mode === "select");
  stageFrame.classList.toggle("stage-select-mode", mode === "select");
  updatePinHandleDom();
}
btnPtrReal.addEventListener("click", () => setPointerMode("real"));
btnPtrPin.addEventListener("click", () => {
  setPointerMode("pin");
  if (currentInstance) currentInstance.pointerMove(pinPos[0], pinPos[1]);
});
btnPtrSelect.addEventListener("click", () => setPointerMode("select"));

btnOverlay.addEventListener("click", () => {
  showOverlay = !showOverlay;
  btnOverlay.classList.toggle("active", showOverlay);
  btnOverlay.setAttribute("aria-pressed", String(showOverlay));
  drawOverlay();
});

// ─────────────────────────── File Open & Drag-and-Drop ───────────────────────────

docPicker.addEventListener("change", async () => {
  const path = docPicker.value;
  if (!path || path.startsWith("local:")) return;
  if (!(await confirmDiscardEdits(path.replace(/^examples\//, "")))) {
    const keep = currentDocPath ?? [...docPicker.options].find((o) => o.value.startsWith("local:"))?.value;
    if (keep) docPicker.value = keep;
    return;
  }
  const url = new URL(window.location.href);
  url.searchParams.set("doc", path);
  window.history.replaceState(null, "", url.toString());
  void fetchAndLoadDoc(path, false);
});

btnOpenFile.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", async () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  const text = await file.text();
  fileInput.value = "";
  if (!(await confirmDiscardEdits(file.name))) return;
  await loadDocumentFromText(text, file.name, { preserveState: false, docPath: null, localName: file.name });
});

let dragDepth = 0;
window.addEventListener("dragenter", (ev) => {
  ev.preventDefault();
  dragDepth++;
  dropOverlay.classList.remove("hidden");
});
window.addEventListener("dragover", (ev) => {
  ev.preventDefault();
});
window.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropOverlay.classList.add("hidden");
});
window.addEventListener("drop", async (ev) => {
  ev.preventDefault();
  dragDepth = 0;
  dropOverlay.classList.add("hidden");
  const file = ev.dataTransfer?.files?.[0];
  if (!file) return;
  const text = await file.text();
  let looksLikeSim = file.name.endsWith(".sim.json");
  if (!looksLikeSim) {
    try {
      const obj = JSON.parse(text) as Record<string, unknown>;
      if (obj && Array.isArray(obj.steps) && !("wisp" in obj) && !("artboard" in obj)) {
        looksLikeSim = true;
      }
    } catch {
      // let document parser report JSON syntax error
    }
  }
  if (looksLikeSim && currentDoc) {
    try {
      const script = JSON.parse(text) as SimScript;
      const key = `local-sim:${file.name}`;
      localSims.set(key, { label: file.name, script });
      setBottomTab("scenario");
      loadScenarioFromScript(script, file.name, key);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setBottomTab("scenario");
      scenarioPanel.setTrace(null, file.name, `Failed to parse ${file.name}: ${msg}`);
    }
    return;
  }
  if (!(await confirmDiscardEdits(file.name))) return;
  await loadDocumentFromText(text, file.name, { preserveState: false, docPath: null, localName: file.name });
});

// ─────────────────────────── Paste a document ───────────────────────────

function togglePasteModal(open?: boolean): void {
  const next = open ?? pasteModal.classList.contains("hidden");
  pasteModal.classList.toggle("hidden", !next);
  if (next) pasteText.focus();
}

async function openPastedText(text: string, label = "pasted.wisp.json"): Promise<boolean> {
  const trimmed = text.trim();
  if (!trimmed) return false;
  try {
    const obj = JSON.parse(trimmed) as Record<string, unknown>;
    if (obj && Array.isArray(obj.steps) && !("wisp" in obj) && !("artboard" in obj) && currentDoc) {
      const script = obj as unknown as SimScript;
      const key = `local-sim:${label}`;
      localSims.set(key, { label, script });
      setBottomTab("scenario");
      loadScenarioFromScript(script, label, key);
      return true;
    }
  } catch {
    // let the document parser report the JSON syntax error
  }
  if (!(await confirmDiscardEdits(label))) return false;
  return loadDocumentFromText(trimmed, label, { preserveState: false, docPath: null, localName: label });
}

btnPaste.addEventListener("click", () => togglePasteModal());
btnClosePaste.addEventListener("click", () => togglePasteModal(false));
btnCancelPaste.addEventListener("click", () => togglePasteModal(false));
btnOpenPasted.addEventListener("click", async () => {
  const opened = await openPastedText(pasteText.value);
  if (opened) { pasteText.value = ""; togglePasteModal(false); }
});
pasteModal.addEventListener("click", (ev) => { if (ev.target === pasteModal) togglePasteModal(false); });

window.addEventListener("paste", (ev) => {
  const target = ev.target as HTMLElement | null;
  if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
  const text = ev.clipboardData?.getData("text/plain") ?? "";
  const trimmed = text.trim();
  if (!trimmed.startsWith("{")) return;
  if (!trimmed.includes('"wisp"') && !trimmed.includes('"artboard"') && !trimmed.includes('"steps"')) return;
  ev.preventDefault();
  void openPastedText(trimmed);
});

// ─────────────────────────── Panel Splitters ───────────────────────────

document.querySelectorAll<HTMLElement>(".splitter").forEach((el) => {
  const kind = el.dataset.split;
  el.addEventListener("pointerdown", (ev) => {
    ev.preventDefault();
    el.classList.add("dragging");
    const startX = ev.clientX;
    const startY = ev.clientY;
    const startTreeW = paneTree.getBoundingClientRect().width;
    const startRightW = rightCol.getBoundingClientRect().width;
    const startTlH = paneTimeline.getBoundingClientRect().height;
    const startTopH = paneRightTop.getBoundingClientRect().height;
    const rightTotalH = rightCol.getBoundingClientRect().height || 1;

    const onMove = (e: PointerEvent) => {
      if (kind === "left") {
        const w = Math.max(170, Math.min(380, startTreeW + (e.clientX - startX)));
        paneTree.style.width = `${w}px`;
      } else if (kind === "right") {
        const w = Math.max(280, Math.min(520, startRightW - (e.clientX - startX)));
        rightCol.style.width = `${w}px`;
      } else if (kind === "bottom") {
        const h = Math.max(120, Math.min(420, startTlH - (e.clientY - startY)));
        paneTimeline.style.height = `${h}px`;
      } else if (kind === "rightSplit") {
        const h = Math.max(140, Math.min(rightTotalH - 180, startTopH + (e.clientY - startY)));
        paneRightTop.style.flex = `0 0 ${h}px`;
      }
      layoutStageFrame();
      drawStageFrame();
    };
    const onUp = () => {
      el.classList.remove("dragging");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  });
});

// ─────────────────────────── Keyboard Shortcuts ───────────────────────────

window.addEventListener("keydown", (ev) => {
  const target = ev.target as HTMLElement | null;
  // A prompt or the Export menu owns the keyboard (Space must press its buttons, not play).
  if (choiceOpen || target?.closest?.(".menu")) return;
  const isTyping =
    target &&
    (target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT" ||
      target.isContentEditable);

  const mod = ev.metaKey || ev.ctrlKey;
  const key = ev.key.toLowerCase();
  if (mod && !ev.altKey && (key === "z" || key === "y") && !choiceOpen) {
    // Inside an edit field with typing not yet applied, let the field undo its own text.
    const field = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ? target : null;
    const editField = field?.closest("[data-edit-key]") ? field : null;
    const textual = editField && (editField instanceof HTMLTextAreaElement || editField.type === "text");
    const fieldDirty = textual ? editField.value !== editField.defaultValue : false;
    if (!isTyping || (editField && !fieldDirty)) {
      ev.preventDefault();
      if (key === "y" || ev.shiftKey) redoEdit();
      else undoEdit();
      return;
    }
  }

  if (ev.key === "Escape") {
    if (!exportMenu.classList.contains("hidden")) {
      setExportMenu(false);
      return;
    }
    if (!pasteModal.classList.contains("hidden")) {
      togglePasteModal(false);
      return;
    }
    if (!shortcutsModal.classList.contains("hidden")) {
      toggleShortcutsModal(false);
      return;
    }
    if (scrubbingClip) {
      exitScrub();
      return;
    }
    if (isTyping) (target as HTMLElement).blur();
    return;
  }

  if (isTyping) return;

  if (ev.key === " ") {
    ev.preventDefault();
    btnPlay.click();
  } else if (ev.key === ".") {
    ev.preventDefault();
    stepOneFrame();
  } else if (ev.key === "/") {
    ev.preventDefault();
    treeSearch.focus();
    treeSearch.select();
  } else if (ev.key === "?") {
    ev.preventDefault();
    toggleShortcutsModal();
  } else if (ev.key >= "1" && ev.key <= "9") {
    const idx = Number(ev.key) - 1;
    const trig = triggerNames[idx];
    if (trig && currentInstance) {
      ev.preventDefault();
      exitScrub();
      currentInstance.fire(trig);
      if (!playing) stepOneFrame();
    }
  }
});

// ─────────────────────────── Resize & Live Reload ───────────────────────────

const stageResizeObs = new ResizeObserver(() => {
  layoutStageFrame();
  drawStageFrame();
});
stageResizeObs.observe(stageViewport);

// Vite HMR custom event for instant live reload
if (import.meta.hot) {
  import.meta.hot.on("wisp:doc-changed", (payload: { path?: string }) => {
    if (currentDocPath && payload?.path === currentDocPath) {
      void fetchAndLoadDoc(currentDocPath, true);
    }
  });
  import.meta.hot.on("wisp:sim-changed", (payload: { path?: string }) => {
    if (currentSimKey && payload?.path === currentSimKey) {
      void fetchAndLoadSim(currentSimKey, true);
    }
  });
}

// Lightweight polling fallback (every 1200ms) for external edits.
// Dev-server only: the static web build has no file on disk to watch.
if (IS_DEV_SERVER) {
  window.setInterval(() => {
    if (currentDocPath && !document.hidden) {
      void fetchAndLoadDoc(currentDocPath, true);
    }
  }, 1200);
}

// ─────────────────────────── Bootstrap ───────────────────────────

async function bootstrap(): Promise<void> {
  initTheme();
  syncPlayButton();

  let docs: string[] = [];
  try {
    const res = await fetch(new URL("studio-manifest.json", pageDirUrl()).href, { cache: "no-store" });
    if (res.ok && !(res.headers.get("content-type") ?? "").includes("text/html")) {
      webManifest = (await res.json()) as WebManifest;
      docs = webManifest.docs ?? [];
    }
  } catch {
    webManifest = null;
  }
  if (!webManifest) {
    try {
      const res = await fetch(resolveSiteUrl("api/docs"), { cache: "no-store" });
      if (res.ok) {
        const json = (await res.json()) as { docs?: string[] };
        docs = json.docs ?? [];
      }
    } catch {
      // No manifest and no dev server: the empty state below takes over.
    }
  }
  if (!IS_DEV_SERVER && !webManifest) {
    liveBadge.className = "status-pill status-local";
    liveText.textContent = "Web";
  }

  docPicker.innerHTML = "";
  for (const d of docs) {
    const opt = document.createElement("option");
    opt.value = d;
    opt.textContent = d.replace(/^examples\//, "");
    docPicker.appendChild(opt);
  }

  const qs = new URLSearchParams(window.location.search);
  const requested = qs.get("doc");
  const defaultDoc =
    requested ||
    (docs.includes("examples/baby/baby.wisp.json")
      ? "examples/baby/baby.wisp.json"
      : docs[0] ?? "examples/cookbook/sleepy-cat.wisp.json");

  if (requested && !isExternalUrl(requested) && ![...docPicker.options].some((o) => o.value === requested)) {
    const opt = document.createElement("option");
    opt.value = requested;
    opt.textContent = requested;
    docPicker.prepend(opt);
  }
  if (!requested && docs.length === 0) {
    window.__studio = {
      instance: null,
      player: null,
      openText: (text, label) => openPastedText(text, label),
      docs: () => [],
    };
    syncTransportEnabled();
    showEmptyState();
    requestAnimationFrame(rafLoop);
    return;
  }

  syncTransportEnabled();
  const requestedSim = qs.get("sim");
  if (requestedSim) {
    bottomTab = "scenario";
  }
  await fetchAndLoadDoc(defaultDoc, false);
  if (requestedSim) {
    setBottomTab("scenario");
    await refreshDiscoveredSims(currentDocPath, requestedSim);
  }
  requestAnimationFrame(rafLoop);
}

void bootstrap();
