import type { Clip, WispDoc } from "../src/core/types.ts";
import { parsePropPath } from "../src/core/props.ts";
import { formatPropValue } from "./analysis.ts";

export interface TimelineCallbacks {
  onSelectClip(clipName: string): void;
  onScrub(clipName: string, time: number): void;
  onSelectNode(nodeId: string): void;
}

export interface TimelineController {
  setDoc(doc: WispDoc | null): void;
  selectClip(clipName: string | null): void;
  setPlayhead(time: number, scrubbing: boolean): void;
  getSelectedClip(): string | null;
}

export function createTimeline(
  pickerEl: HTMLSelectElement,
  metaEl: HTMLElement,
  readoutEl: HTMLElement,
  bodyEl: HTMLElement,
  cbs: TimelineCallbacks,
): TimelineController {
  let currentDoc: WispDoc | null = null;
  let selectedClip: string | null = null;
  let playheadEl: HTMLDivElement | null = null;
  let lanesContainerEl: HTMLElement | null = null;
  let currentDuration = 1;

  pickerEl.addEventListener("change", () => {
    selectedClip = pickerEl.value || null;
    renderClip();
    if (selectedClip) cbs.onSelectClip(selectedClip);
  });

  const timeFromClientX = (clientX: number): number => {
    if (!lanesContainerEl) return 0;
    const rect = lanesContainerEl.getBoundingClientRect();
    const innerLeft = rect.left + 8;
    const innerWidth = Math.max(1, rect.width - 16);
    const frac = Math.max(0, Math.min(1, (clientX - innerLeft) / innerWidth));
    return frac * currentDuration;
  };

  const startScrub = (ev: PointerEvent): void => {
    if (!selectedClip) return;
    ev.preventDefault();
    const target = ev.currentTarget as HTMLElement;
    target.setPointerCapture?.(ev.pointerId);
    const apply = (e: PointerEvent) => {
      if (!selectedClip) return;
      const t = timeFromClientX(e.clientX);
      cbs.onScrub(selectedClip, t);
    };
    apply(ev);
    const onMove = (e: PointerEvent) => apply(e);
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const renderClip = (): void => {
    bodyEl.innerHTML = "";
    playheadEl = null;
    lanesContainerEl = null;

    if (!currentDoc || !selectedClip || !currentDoc.clips?.[selectedClip]) {
      metaEl.textContent = "";
      readoutEl.textContent = "—";
      bodyEl.innerHTML = `<div class="empty-note">No clips in this document.</div>`;
      return;
    }

    const clip: Clip = currentDoc.clips[selectedClip];
    currentDuration = Math.max(0.001, clip.duration);
    metaEl.textContent = `${clip.duration.toFixed(2)}s · ${clip.loop ?? "loop"}`;

    const grid = document.createElement("div");
    grid.className = "tl-grid";

    // Ruler header
    const rulerLabel = document.createElement("div");
    rulerLabel.className = "tl-ruler-label mono";
    rulerLabel.textContent = "Property";

    const rulerTrack = document.createElement("div");
    rulerTrack.className = "tl-ruler-track";
    rulerTrack.addEventListener("pointerdown", startScrub);
    lanesContainerEl = rulerTrack;

    const rulerInner = document.createElement("div");
    rulerInner.className = "tl-lane-inner";
    const tickCount = clip.duration <= 0.5 ? 5 : clip.duration <= 2 ? 8 : 10;
    for (let i = 0; i <= tickCount; i++) {
      const frac = i / tickCount;
      const tick = document.createElement("div");
      tick.className = "tl-tick mono";
      tick.style.left = `${frac * 100}%`;
      if (i < tickCount) {
        tick.textContent = `${(frac * clip.duration).toFixed(2)}s`;
      }
      rulerInner.appendChild(tick);
    }
    rulerTrack.appendChild(rulerInner);

    grid.append(rulerLabel, rulerTrack);

    const addRow = (
      label: string,
      kindBadge: string,
      nodeIdForClick: string | null,
      populateLane: (laneInner: HTMLElement) => void,
    ): void => {
      const lbl = document.createElement("div");
      lbl.className = "tl-row-label";
      const nameSpan = document.createElement("span");
      nameSpan.className = "tl-row-label-name mono";
      nameSpan.textContent = label;
      nameSpan.title = label;
      const badge = document.createElement("span");
      badge.className = "tl-row-kind mono";
      badge.textContent = kindBadge;
      lbl.append(nameSpan, badge);
      if (nodeIdForClick) {
        lbl.addEventListener("click", () => cbs.onSelectNode(nodeIdForClick));
      }

      const lane = document.createElement("div");
      lane.className = "tl-row-lane";
      lane.addEventListener("pointerdown", startScrub);
      const inner = document.createElement("div");
      inner.className = "tl-lane-inner";
      populateLane(inner);
      lane.appendChild(inner);

      grid.append(lbl, lane);
    };

    // 1. Events row (if any)
    if (clip.events && clip.events.length > 0) {
      addRow("events", "ev", null, (lane) => {
        for (const ev of clip.events!) {
          const flag = document.createElement("div");
          flag.className = "tl-event-flag mono";
          flag.style.left = `${(ev.t / currentDuration) * 100}%`;
          flag.textContent = ev.name;
          flag.title = `Event "${ev.name}" at ${ev.t.toFixed(3)}s`;
          lane.appendChild(flag);
        }
      });
    }

    // 2. Pose keys row (if any) — crisp markers + non-overlapping labels
    if (clip.poses && clip.poses.length > 0) {
      addRow("poses", `${clip.poses.length}p`, null, (lane) => {
        let lastLabelPct = -100;
        for (let idx = 0; idx < clip.poses!.length; idx++) {
          const pk = clip.poses![idx];
          const pct = (pk.t / currentDuration) * 100;
          const dot = document.createElement("div");
          dot.className = "tl-pose-dot";
          dot.style.left = `${pct}%`;
          dot.title = `Pose "${pk.pose}" at ${pk.t.toFixed(3)}s (${Array.isArray(pk.ease) ? "bezier" : (pk.ease ?? "inOutSine")})`;
          lane.appendChild(dot);

          // Show text pill only when spaced far enough from previous label
          if (pct - lastLabelPct >= 14) {
            const tag = document.createElement("div");
            tag.className = "tl-pose-tag mono";
            if (pct > 82) {
              tag.style.right = `${100 - pct}%`;
              tag.style.marginRight = "7px";
            } else {
              tag.style.left = `${pct}%`;
              tag.style.marginLeft = "7px";
            }
            tag.textContent = pk.pose;
            lane.appendChild(tag);
            lastLabelPct = pct;
          }
        }
      });
    }

    // 3. Keyframe tracks
    if (clip.tracks) {
      for (const [propPath, rawTrack] of Object.entries(clip.tracks)) {
        const parsed = parsePropPath(propPath);
        const keys = Array.isArray(rawTrack)
          ? rawTrack
          : [{ t: 0, v: rawTrack, ease: "hold" as const }];
        addRow(propPath, `${keys.length}k`, parsed?.nodeId ?? null, (lane) => {
          for (const kf of keys) {
            const dot = document.createElement("div");
            dot.className = kf.ease === "hold" ? "tl-kf hold" : "tl-kf";
            dot.style.left = `${(kf.t / currentDuration) * 100}%`;
            dot.title = `${propPath} = ${formatPropValue(kf.v)} @ ${kf.t.toFixed(3)}s (${Array.isArray(kf.ease) ? "bezier" : (kf.ease ?? "inOutSine")})`;
            lane.appendChild(dot);
          }
        });
      }
    }

    // 4. Oscillators
    if (clip.osc) {
      for (const [propPath, rawOsc] of Object.entries(clip.osc)) {
        const parsed = parsePropPath(propPath);
        const list = Array.isArray(rawOsc) ? rawOsc : [rawOsc];
        const summary = list
          .map((o) => `${o.wave ?? "sine"} ${o.freq}Hz ±${o.amp}`)
          .join(" + ");
        addRow(propPath, "osc", parsed?.nodeId ?? null, (lane) => {
          const bar = document.createElement("div");
          bar.className = "tl-osc-bar mono";
          bar.innerHTML = `<svg width="16" height="10" viewBox="0 0 16 10" aria-hidden="true"><path d="M 1 5 Q 4 0.5 8 5 T 15 5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg><span>${summary}</span>`;
          bar.title = `Oscillator on ${propPath}: ${summary}`;
          lane.appendChild(bar);
        });
      }
    }

    if (
      !clip.events?.length &&
      !clip.poses?.length &&
      (!clip.tracks || Object.keys(clip.tracks).length === 0) &&
      (!clip.osc || Object.keys(clip.osc).length === 0)
    ) {
      const empty = document.createElement("div");
      empty.className = "empty-note";
      empty.style.gridColumn = "1 / -1";
      empty.textContent = "This clip has no tracks, poses, or oscillators.";
      grid.appendChild(empty);
    }

    // Playhead positioned across the inner lane column (185px label + 8px left/right padding)
    const phOverlay = document.createElement("div");
    phOverlay.style.cssText =
      "position:absolute; top:0; bottom:0; left:193px; right:8px; pointer-events:none;";
    const ph = document.createElement("div");
    ph.className = "tl-playhead";
    ph.style.left = "0%";
    phOverlay.appendChild(ph);
    grid.appendChild(phOverlay);
    playheadEl = ph;

    bodyEl.appendChild(grid);
    // The readout must never keep the previous clip's clock: reset it to
    // this clip's zero until the live loop (or a scrub) moves it.
    readoutEl.textContent = `Clip 0.00s / ${currentDuration.toFixed(2)}s`;
  };

  return {
    setDoc(doc: WispDoc | null) {
      currentDoc = doc;
      const clipNames = doc?.clips ? Object.keys(doc.clips) : [];
      pickerEl.innerHTML = "";
      if (clipNames.length === 0) {
        const opt = document.createElement("option");
        opt.value = "";
        opt.textContent = "(no clips)";
        pickerEl.appendChild(opt);
        pickerEl.disabled = true;
        selectedClip = null;
      } else {
        pickerEl.disabled = false;
        for (const name of clipNames) {
          const opt = document.createElement("option");
          opt.value = name;
          opt.textContent = name;
          pickerEl.appendChild(opt);
        }
        if (!selectedClip || !clipNames.includes(selectedClip)) {
          selectedClip = clipNames[0];
        }
        pickerEl.value = selectedClip;
      }
      renderClip();
    },
    selectClip(clipName: string | null) {
      if (!clipName || !currentDoc?.clips?.[clipName]) return;
      if (selectedClip === clipName) return;
      selectedClip = clipName;
      pickerEl.value = clipName;
      renderClip();
    },
    setPlayhead(time: number, scrubbing: boolean) {
      readoutEl.textContent = `${scrubbing ? "Scrub" : "Clip"} ${time.toFixed(2)}s / ${currentDuration.toFixed(2)}s`;
      if (!playheadEl) return;
      const pct = Math.max(0, Math.min(100, (time / currentDuration) * 100));
      playheadEl.style.left = `${pct}%`;
      playheadEl.classList.toggle("scrubbing", scrubbing);
    },
    getSelectedClip() {
      return selectedClip;
    },
  };
}
