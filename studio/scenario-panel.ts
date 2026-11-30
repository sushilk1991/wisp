import type {
  ScenarioContinuityFrame,
  ScenarioExpectRecord,
  ScenarioTrace,
} from "./scenario.ts";

export interface ScenarioPanelCallbacks {
  onPickSim(path: string): void;
  onRequestOpenLocalSim(): void;
  onTogglePlay(): void;
  onStepFrame(delta: number): void;
  onSpeedChange(speed: number): void;
  onSeekFrame(frame: number): void;
  onToggleContinuity(show: boolean): void;
}

export interface ScenarioSimOption {
  value: string;
  label: string;
}

export interface ScenarioPanelController {
  setSimOptions(options: ScenarioSimOption[], selectedValue: string | null): void;
  setTrace(trace: ScenarioTrace | null, simLabel: string | null, errorMsg?: string | null): void;
  setFrame(frame: number): void;
  setPlaying(playing: boolean): void;
  setSpeed(speed: number): void;
  setShowContinuity(show: boolean): void;
  getShowContinuity(): boolean;
  jumpNextExpect(onlyFailed?: boolean): void;
  getFocusedExpect(): ScenarioExpectRecord | null;
}

const BAND_HUES = [215, 160, 275, 34, 338, 192, 95, 14];

function stateColorIndex(stateName: string): number {
  let h = 2166136261;
  for (let i = 0; i < stateName.length; i++) {
    h ^= stateName.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) % BAND_HUES.length;
}

/** The number of L210 pops in a trace: what `wisp check` would report. */
function popCount(trace: ScenarioTrace): number {
  return trace.continuity.reduce((n, cf) => n + cf.violations.length, 0);
}

/** "in one frame" or "over 2 frames". */
function popSpan(frames: number): string {
  return frames === 1 ? "in one frame" : `over ${frames} frames`;
}

function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function firstFailureSummary(exp: ScenarioExpectRecord): string {
  const f = exp.checks.find((c) => !c.passed);
  if (!f) return "failed";
  return `${f.label}: exp ${f.expected}, got ${f.actual}`;
}

export function createScenarioPanel(
  rootEl: HTMLElement,
  cbs: ScenarioPanelCallbacks,
): ScenarioPanelController {
  let trace: ScenarioTrace | null = null;
  let simLabel: string | null = null;
  let errorMsg: string | null = null;
  let currentFrame = 0;
  let isPlaying = false;
  let currentSpeed = 1;
  let showContinuity = false;

  let hoveredExpect: ScenarioExpectRecord | null = null;
  let pinnedExpect: ScenarioExpectRecord | null = null;
  let hoveredContinuity: ScenarioContinuityFrame | null = null;

  // Build persistent shell
  rootEl.innerHTML = "";
  rootEl.className = "scenario-panel";

  const controlsBar = document.createElement("div");
  controlsBar.className = "scenario-controls";

  const leftGroup = document.createElement("div");
  leftGroup.className = "scenario-ctrl-group";

  const simPicker = document.createElement("select");
  simPicker.className = "select mono scenario-picker";
  simPicker.title = "Select scenario (.sim.json)";
  simPicker.setAttribute("aria-label", "Scenario script");
  simPicker.addEventListener("change", () => {
    if (simPicker.value) cbs.onPickSim(simPicker.value);
  });

  const btnOpenSim = document.createElement("button");
  btnOpenSim.type = "button";
  btnOpenSim.className = "btn btn-xs btn-ghost";
  btnOpenSim.textContent = "Open…";
  btnOpenSim.title = "Open a local .sim.json file";
  btnOpenSim.addEventListener("click", () => cbs.onRequestOpenLocalSim());

  const btnPlay = document.createElement("button");
  btnPlay.type = "button";
  btnPlay.className = "btn btn-xs btn-primary";
  btnPlay.textContent = "Play";
  btnPlay.title = "Play / Pause scenario (Space)";
  btnPlay.addEventListener("click", () => cbs.onTogglePlay());

  const btnPrevFrame = document.createElement("button");
  btnPrevFrame.type = "button";
  btnPrevFrame.className = "btn btn-xs mono";
  btnPrevFrame.textContent = "−1f";
  btnPrevFrame.title = "Step back 1 frame";
  btnPrevFrame.addEventListener("click", () => cbs.onStepFrame(-1));

  const btnNextFrame = document.createElement("button");
  btnNextFrame.type = "button";
  btnNextFrame.className = "btn btn-xs mono";
  btnNextFrame.textContent = "+1f";
  btnNextFrame.title = "Step forward 1 frame (.)";
  btnNextFrame.addEventListener("click", () => cbs.onStepFrame(1));

  const speedSel = document.createElement("select");
  speedSel.className = "select mono scenario-speed";
  speedSel.title = "Scenario playback speed";
  speedSel.setAttribute("aria-label", "Scenario speed");
  for (const s of [0.25, 0.5, 1, 2, 4]) {
    const opt = document.createElement("option");
    opt.value = String(s);
    opt.textContent = `${s}×`;
    if (s === 1) opt.selected = true;
    speedSel.appendChild(opt);
  }
  speedSel.addEventListener("change", () => {
    currentSpeed = Number(speedSel.value) || 1;
    cbs.onSpeedChange(currentSpeed);
  });

  const btnNextExpect = document.createElement("button");
  btnNextExpect.type = "button";
  btnNextExpect.className = "btn btn-xs";
  btnNextExpect.textContent = "Expect →";
  btnNextExpect.title = "Jump to next expectation";
  btnNextExpect.addEventListener("click", () => jumpNextExpect(false));

  const btnNextFail = document.createElement("button");
  btnNextFail.type = "button";
  btnNextFail.className = "btn btn-xs btn-danger hidden";
  btnNextFail.textContent = "Fail →";
  btnNextFail.title = "Jump to next failing expectation";
  btnNextFail.addEventListener("click", () => jumpNextExpect(true));

  leftGroup.append(
    simPicker,
    btnOpenSim,
    btnPlay,
    btnPrevFrame,
    btnNextFrame,
    speedSel,
    btnNextExpect,
    btnNextFail,
  );

  const rightGroup = document.createElement("div");
  rightGroup.className = "scenario-ctrl-group";

  const btnContinuity = document.createElement("button");
  btnContinuity.type = "button";
  btnContinuity.className = "btn btn-xs";
  btnContinuity.setAttribute("aria-pressed", "false");
  btnContinuity.title = "Highlight the pops `wisp check` reports (L210): a jump of one to three frames";
  btnContinuity.textContent = "Continuity";
  btnContinuity.addEventListener("click", () => {
    showContinuity = !showContinuity;
    syncContinuityButton();
    renderScrubber();
    renderDetailBar();
    cbs.onToggleContinuity(showContinuity);
  });

  const verdictPill = document.createElement("span");
  verdictPill.className = "scenario-verdict mono hidden";

  const clockEl = document.createElement("span");
  clockEl.className = "meta-text mono scenario-clock";
  clockEl.textContent = "—";

  rightGroup.append(btnContinuity, verdictPill, clockEl);
  controlsBar.append(leftGroup, rightGroup);

  const failBanner = document.createElement("div");
  failBanner.className = "scenario-fail-banner hidden";
  failBanner.setAttribute("role", "alert");

  const bodyEl = document.createElement("div");
  bodyEl.className = "scenario-body";

  const detailBar = document.createElement("div");
  detailBar.className = "scenario-detail hidden";

  rootEl.append(controlsBar, failBanner, bodyEl, detailBar);

  let playheadEl: HTMLDivElement | null = null;
  let rulerTrackEl: HTMLElement | null = null;

  const frameFromClientX = (clientX: number): number => {
    if (!rulerTrackEl || !trace) return 0;
    const rect = rulerTrackEl.getBoundingClientRect();
    const innerLeft = rect.left + 8;
    const innerWidth = Math.max(1, rect.width - 16);
    const frac = Math.max(0, Math.min(1, (clientX - innerLeft) / innerWidth));
    return Math.round(frac * trace.totalFrames);
  };

  const startScrub = (ev: PointerEvent): void => {
    if (!trace) return;
    // Let clicks on expectation ticks or continuity chips handle themselves
    const targetEl = ev.target as HTMLElement | null;
    if (targetEl?.closest("[data-no-scrub]")) return;
    ev.preventDefault();
    const target = ev.currentTarget as HTMLElement;
    target.setPointerCapture?.(ev.pointerId);
    const apply = (e: PointerEvent) => {
      cbs.onSeekFrame(frameFromClientX(e.clientX));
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

  function syncControlsEnabled(): void {
    const has = !!trace;
    btnPlay.disabled = !has;
    btnPrevFrame.disabled = !has;
    btnNextFrame.disabled = !has;
    speedSel.disabled = !has;
    btnNextExpect.disabled = !has || !trace || trace.expects.length === 0;
    btnContinuity.disabled = !has;
  }

  function syncContinuityButton(): void {
    btnContinuity.classList.toggle("active", showContinuity);
    btnContinuity.setAttribute("aria-pressed", String(showContinuity));
    const count = trace ? popCount(trace) : 0;
    btnContinuity.classList.toggle("has-warn", count > 0);
    btnContinuity.textContent = trace ? `Continuity (${count})` : "Continuity";
  }

  function syncPlayState(): void {
    btnPlay.textContent = isPlaying ? "Pause" : "Play";
    btnPlay.classList.toggle("btn-primary", !isPlaying);
  }

  function syncClockAndPlayhead(): void {
    if (!trace) {
      clockEl.textContent = "—";
      return;
    }
    const t = currentFrame / trace.fps;
    clockEl.textContent = `${t.toFixed(2)}s / ${trace.duration.toFixed(2)}s`;
    clockEl.title = `Frame ${currentFrame} of ${trace.totalFrames} (${trace.fps} fps)`;
    if (playheadEl) {
      const pct = trace.totalFrames > 0 ? (currentFrame / trace.totalFrames) * 100 : 0;
      playheadEl.style.left = `${Math.max(0, Math.min(100, pct))}%`;
    }
  }

  function getActiveExpectForDetail(): ScenarioExpectRecord | null {
    if (hoveredExpect) return hoveredExpect;
    if (pinnedExpect) return pinnedExpect;
    if (!trace) return null;
    // Auto-surface any expect on or very near the current frame (prioritizing failures)
    const nearby = trace.expects.filter((e) => Math.abs(e.frame - currentFrame) <= 2);
    if (nearby.length > 0) {
      return nearby.find((e) => !e.passed) ?? nearby[0];
    }
    return null;
  }

  function renderFailBanner(): void {
    if (!trace || trace.failedCount === 0) {
      failBanner.classList.add("hidden");
      failBanner.innerHTML = "";
      btnNextFail.classList.add("hidden");
      return;
    }

    const failed = trace.expects.filter((e) => !e.passed);
    btnNextFail.classList.remove("hidden");
    btnNextFail.textContent = `Fail (${failed.length}) →`;

    failBanner.classList.remove("hidden");
    failBanner.innerHTML = "";

    const title = document.createElement("div");
    title.className = "scenario-fail-title";
    title.innerHTML = `<span class="scenario-fail-icon">✕</span><span><strong>${trace.failedCount} of ${trace.expects.length} expectations failed</strong></span>`;

    const chips = document.createElement("div");
    chips.className = "scenario-fail-chips";
    for (const exp of failed) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "scenario-fail-chip mono";
      if (pinnedExpect?.id === exp.id) chip.classList.add("is-selected");
      chip.textContent = `t=${exp.time.toFixed(2)}s · ${firstFailureSummary(exp)}`;
      chip.title = `Jump to failing expect #${exp.id + 1} at ${exp.time.toFixed(2)}s`;
      chip.addEventListener("click", () => {
        pinnedExpect = exp;
        cbs.onSeekFrame(exp.frame);
        renderFailBanner();
        renderDetailBar();
      });
      chips.appendChild(chip);
    }

    failBanner.append(title, chips);
  }

  function renderDetailBar(): void {
    const exp = getActiveExpectForDetail();
    const contAtFrame =
      showContinuity && trace
        ? hoveredContinuity ?? trace.continuityByFrame.get(currentFrame) ?? null
        : null;

    if (!exp && !contAtFrame) {
      detailBar.classList.add("hidden");
      detailBar.innerHTML = "";
      return;
    }

    detailBar.classList.remove("hidden");
    detailBar.innerHTML = "";

    if (exp) {
      detailBar.classList.toggle("is-fail", !exp.passed);
      detailBar.classList.toggle("is-pass", exp.passed);
      detailBar.classList.remove("is-warn");

      const head = document.createElement("div");
      head.className = "scenario-detail-head mono";
      const pill = document.createElement("span");
      pill.className = exp.passed ? "sev-pill sev-ok" : "sev-pill sev-error";
      pill.textContent = exp.passed ? "PASS" : "FAIL";

      const info = document.createElement("span");
      info.className = "scenario-detail-meta";
      info.textContent = `Expect #${exp.id + 1} @ ${exp.time.toFixed(2)}s (frame ${exp.frame}) — ${exp.checks.filter((c) => c.passed).length}/${exp.checks.length} checks passed`;

      head.append(pill, info);

      if (pinnedExpect?.id === exp.id) {
        const unpin = document.createElement("button");
        unpin.type = "button";
        unpin.className = "btn btn-xs btn-ghost";
        unpin.textContent = "Close";
        unpin.addEventListener("click", () => {
          pinnedExpect = null;
          renderFailBanner();
          renderDetailBar();
        });
        head.appendChild(unpin);
      }

      const list = document.createElement("div");
      list.className = "scenario-checks-list mono";
      for (const ch of exp.checks) {
        const row = document.createElement("div");
        row.className = ch.passed ? "scenario-check-row pass" : "scenario-check-row fail";
        row.innerHTML = `<span class="sc-mark">${ch.passed ? "✓" : "✕"}</span><span class="sc-label">${escapeHtml(ch.label)}</span><span class="sc-exp">expected <b>${escapeHtml(ch.expected)}</b></span><span class="sc-act">actual <b>${escapeHtml(ch.actual)}</b></span>`;
        list.appendChild(row);
      }
      detailBar.append(head, list);
      return;
    }

    if (contAtFrame) {
      detailBar.classList.remove("is-fail", "is-pass");
      detailBar.classList.add("is-warn");

      const head = document.createElement("div");
      head.className = "scenario-detail-head mono";
      head.innerHTML = `<span class="sev-pill sev-warning">L210</span><span class="scenario-detail-meta">Pop at ${contAtFrame.time.toFixed(2)}s (frame ${contAtFrame.frame})</span>`;

      const list = document.createElement("div");
      list.className = "scenario-checks-list mono";
      for (const v of contAtFrame.violations) {
        const row = document.createElement("div");
        row.className = "scenario-check-row warn";
        row.innerHTML = `<span class="sc-mark">!</span><span class="sc-label">${escapeHtml(v.prop)}</span><span class="sc-exp">limit <b>${v.limit}</b>, neighbours <b>${v.neighbour.toFixed(2)}</b></span><span class="sc-act">jumped <b>${v.delta.toFixed(2)}</b> ${popSpan(v.frames)}</span>`;
        list.appendChild(row);
      }
      detailBar.append(head, list);
    }
  }

  function renderScrubber(): void {
    bodyEl.innerHTML = "";
    playheadEl = null;
    rulerTrackEl = null;

    if (errorMsg) {
      bodyEl.innerHTML = `<div class="empty-note scenario-error-note">${escapeHtml(errorMsg)}</div>`;
      return;
    }

    if (!trace) {
      bodyEl.innerHTML = `<div class="empty-note">No scenario loaded. Pick a discovered <code>*.sim.json</code> above or click <strong>Open .sim…</strong> (or drop a <code>.sim.json</code> file anywhere).</div>`;
      return;
    }

    const total = Math.max(1, trace.totalFrames);
    const pctOf = (frame: number) => `${(frame / total) * 100}%`;

    const grid = document.createElement("div");
    grid.className = "tl-grid sc-grid";

    // 1. Ruler + step markers
    const rulerLabel = document.createElement("div");
    rulerLabel.className = "tl-ruler-label mono";
    rulerLabel.textContent = simLabel ? simLabel.replace(/^examples\/[^/]+\//, "") : "Scenario";
    rulerLabel.title = simLabel ?? "Scenario timeline";

    const rulerTrack = document.createElement("div");
    rulerTrack.className = "tl-ruler-track sc-ruler-track";
    rulerTrack.addEventListener("pointerdown", startScrub);
    rulerTrackEl = rulerTrack;

    const rulerInner = document.createElement("div");
    rulerInner.className = "tl-lane-inner";

    const tickCount = trace.duration <= 2 ? 5 : trace.duration <= 15 ? 8 : 10;
    for (let i = 0; i <= tickCount; i++) {
      const frac = i / tickCount;
      const tick = document.createElement("div");
      tick.className = "tl-tick mono";
      tick.style.left = `${frac * 100}%`;
      if (i < tickCount) {
        tick.textContent = `${(frac * trace.duration).toFixed(trace.duration >= 10 ? 1 : 2)}s`;
      }
      rulerInner.appendChild(tick);
    }

    // Step markers along bottom of ruler
    for (const sm of trace.steps) {
      const m = document.createElement("div");
      m.className = "sc-step-marker";
      if (sm.hasClick) m.classList.add("kind-click");
      else if (sm.hasInput) m.classList.add("kind-input");
      else if (sm.hasExpect) m.classList.add("kind-expect");
      m.style.left = pctOf(sm.frame);
      m.title = `Step #${sm.index + 1} @ ${sm.time.toFixed(2)}s: ${sm.summary}`;
      rulerInner.appendChild(m);
    }

    rulerTrack.appendChild(rulerInner);
    grid.append(rulerLabel, rulerTrack);

    const addLaneRow = (
      label: string,
      badgeText: string,
      badgeClass: string,
      populate: (laneInner: HTMLElement) => void,
    ): void => {
      const lbl = document.createElement("div");
      lbl.className = "tl-row-label sc-row-label";
      const nameSpan = document.createElement("span");
      nameSpan.className = "tl-row-label-name mono";
      nameSpan.textContent = label;
      nameSpan.title = label;
      const badge = document.createElement("span");
      badge.className = `tl-row-kind mono ${badgeClass}`;
      badge.textContent = badgeText;
      lbl.append(nameSpan, badge);

      const lane = document.createElement("div");
      lane.className = "tl-row-lane sc-row-lane";
      lane.addEventListener("pointerdown", startScrub);
      const inner = document.createElement("div");
      inner.className = "tl-lane-inner";
      populate(inner);
      lane.appendChild(inner);

      grid.append(lbl, lane);
    };

    // 2. Expectations row
    const expBadgeText =
      trace.expects.length === 0
        ? "0"
        : trace.failedCount > 0
          ? `${trace.failedCount} fail`
          : `${trace.passedCount}/${trace.expects.length}`;
    const expBadgeCls =
      trace.failedCount > 0 ? "is-fail" : trace.expects.length > 0 ? "is-pass" : "";

    addLaneRow("expects", expBadgeText, expBadgeCls, (lane) => {
      if (trace!.expects.length === 0) {
        const note = document.createElement("span");
        note.className = "sc-lane-empty mono";
        note.textContent = "no expect steps";
        lane.appendChild(note);
        return;
      }
      for (const exp of trace!.expects) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.dataset.noScrub = "1";
        btn.className = exp.passed ? "sc-expect-tick pass" : "sc-expect-tick fail";
        if (pinnedExpect?.id === exp.id) btn.classList.add("is-pinned");
        btn.style.left = pctOf(exp.frame);
        const summaryLines = exp.checks
          .map((c) => `${c.passed ? "✓" : "✕"} ${c.label}: expected ${c.expected}, got ${c.actual}`)
          .join("\n");
        btn.title = `${exp.passed ? "PASS" : "FAIL"} @ ${exp.time.toFixed(2)}s\n${summaryLines}`;
        btn.setAttribute(
          "aria-label",
          `Expectation ${exp.id + 1} ${exp.passed ? "passed" : "failed"} at ${exp.time.toFixed(2)} seconds`,
        );
        btn.addEventListener("mouseenter", () => {
          hoveredExpect = exp;
          renderDetailBar();
        });
        btn.addEventListener("mouseleave", () => {
          if (hoveredExpect?.id === exp.id) {
            hoveredExpect = null;
            renderDetailBar();
          }
        });
        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          pinnedExpect = exp;
          cbs.onSeekFrame(exp.frame);
          renderFailBanner();
          renderScrubber();
          renderDetailBar();
        });
        lane.appendChild(btn);
      }
    });

    // 3. Continuity row (when toggled ON)
    if (showContinuity) {
      const cCount = popCount(trace);
      addLaneRow(
        "continuity",
        cCount > 0 ? `${cCount} pop${cCount === 1 ? "" : "s"}` : "clean",
        cCount > 0 ? "is-warn" : "is-pass",
        (lane) => {
          if (cCount === 0) {
            const okStrip = document.createElement("div");
            okStrip.className = "sc-cont-clean mono";
            okStrip.textContent = "L210 continuity clean across all frames";
            lane.appendChild(okStrip);
            return;
          }
          for (const cf of trace!.continuity) {
            const mk = document.createElement("button");
            mk.type = "button";
            mk.dataset.noScrub = "1";
            mk.className = "sc-cont-tick";
            mk.style.left = pctOf(cf.frame);
            mk.title =
              `Pop @ ${cf.time.toFixed(2)}s (f${cf.frame})\n` +
              cf.violations
                .map((v) => `${v.prop}: jumped ${v.delta.toFixed(2)} ${popSpan(v.frames)} (limit ${v.limit}, neighbours ${v.neighbour.toFixed(2)})`)
                .join("\n");
            mk.addEventListener("mouseenter", () => {
              hoveredContinuity = cf;
              renderDetailBar();
            });
            mk.addEventListener("mouseleave", () => {
              if (hoveredContinuity?.frame === cf.frame) {
                hoveredContinuity = null;
                renderDetailBar();
              }
            });
            mk.addEventListener("click", (ev) => {
              ev.stopPropagation();
              hoveredContinuity = cf;
              pinnedExpect = null;
              cbs.onSeekFrame(cf.frame);
              renderDetailBar();
            });
            lane.appendChild(mk);
          }
        },
      );
    }

    // 4. Layer state bands
    for (const layer of trace.layers) {
      addLaneRow(layer.layer, `${layer.bands.length}st`, "", (lane) => {
        for (const b of layer.bands) {
          const leftPct = (b.startFrame / total) * 100;
          const spanFrames = Math.max(1, b.endFrame - b.startFrame + 1);
          const widthPct = Math.max(0.4, (spanFrames / total) * 100);
          const band = document.createElement("div");
          band.className = `sc-state-band sc-hue-${stateColorIndex(b.state)} mono`;
          band.style.left = `${leftPct}%`;
          band.style.width = `${Math.min(100 - leftPct, widthPct)}%`;
          band.title = `${layer.layer}: ${b.state} (${b.startTime.toFixed(2)}s – ${b.endTime.toFixed(2)}s)`;
          if (widthPct >= 4.2) {
            const lbl = document.createElement("span");
            lbl.className = "sc-band-label";
            lbl.textContent = b.state;
            band.appendChild(lbl);
          }
          lane.appendChild(band);
        }
      });
    }

    // 5. Events lane
    const customEvents = trace.events.filter((e) => e.event.type === "event");
    const stateEvents = trace.events.filter((e) => e.event.type === "statechange");
    const laneEvents = customEvents.length > 0 ? customEvents : stateEvents;
    const evKindLabel =
      customEvents.length > 0
        ? `${customEvents.length} ev`
        : `${stateEvents.length} tr`;

    addLaneRow("events", evKindLabel, "", (lane) => {
      if (laneEvents.length === 0) {
        const note = document.createElement("span");
        note.className = "sc-lane-empty mono";
        note.textContent = "no events emitted";
        lane.appendChild(note);
        return;
      }
      let lastLabelPct = -100;
      for (const rec of laneEvents) {
        const pct = (rec.frame / total) * 100;
        const flag = document.createElement("div");
        flag.className =
          rec.event.type === "event" ? "sc-ev-flag is-custom mono" : "sc-ev-flag is-state mono";
        flag.style.left = `${pct}%`;
        const text =
          rec.event.type === "event"
            ? rec.event.name
            : rec.event.type === "statechange"
              ? `${rec.event.layer}:${rec.event.to}`
              : rec.event.name;
        flag.title = `${text} @ ${rec.time.toFixed(2)}s (f${rec.frame})`;
        if (pct - lastLabelPct >= 8.5 && pct < 92) {
          const span = document.createElement("span");
          span.className = "sc-ev-label";
          span.textContent = text;
          flag.appendChild(span);
          lastLabelPct = pct;
        }
        lane.appendChild(flag);
      }
    });

    // Overlay container aligned to the lane column (185px label + 8px inner margin)
    const overlayWrap = document.createElement("div");
    overlayWrap.className = "sc-overlay-wrap";

    // Full-height red hairlines for every failing expect (impossible to miss!)
    for (const exp of trace.expects) {
      if (!exp.passed) {
        const line = document.createElement("div");
        line.className = "sc-fail-guide";
        line.style.left = pctOf(exp.frame);
        overlayWrap.appendChild(line);
      }
    }

    // Full-height amber highlight columns when "Show continuity" is enabled
    // (one column per frame of a burst, so a two- or three-frame pop reads as a short band).
    if (showContinuity) {
      for (const cf of trace.continuity) {
        const longest = Math.max(...cf.violations.map((v) => v.frames));
        for (let f = cf.frame; f < cf.frame + longest; f++) {
          const col = document.createElement("div");
          col.className = "sc-cont-guide";
          col.style.left = pctOf(f);
          overlayWrap.appendChild(col);
        }
      }
    }

    const ph = document.createElement("div");
    ph.className = "tl-playhead sc-playhead";
    ph.style.left = pctOf(currentFrame);
    overlayWrap.appendChild(ph);
    playheadEl = ph;

    grid.appendChild(overlayWrap);
    bodyEl.appendChild(grid);
    syncClockAndPlayhead();
  }

  function jumpNextExpect(onlyFailed = false): void {
    if (!trace) return;
    const list = onlyFailed ? trace.expects.filter((e) => !e.passed) : trace.expects;
    if (list.length === 0) return;
    const next = list.find((e) => e.frame > currentFrame) ?? list[0];
    pinnedExpect = next;
    cbs.onSeekFrame(next.frame);
    renderFailBanner();
    renderScrubber();
    renderDetailBar();
  }

  syncControlsEnabled();
  renderScrubber();

  return {
    setSimOptions(options, selectedValue) {
      simPicker.innerHTML = "";
      if (options.length === 0) {
        const opt = document.createElement("option");
        opt.value = "";
        opt.textContent = "(no .sim.json found)";
        simPicker.appendChild(opt);
        simPicker.disabled = true;
      } else {
        simPicker.disabled = false;
        for (const o of options) {
          const opt = document.createElement("option");
          opt.value = o.value;
          opt.textContent = o.label;
          simPicker.appendChild(opt);
        }
        if (selectedValue && options.some((o) => o.value === selectedValue)) {
          simPicker.value = selectedValue;
        }
      }
    },
    setTrace(nextTrace, nextLabel, nextError = null) {
      trace = nextTrace;
      simLabel = nextLabel;
      errorMsg = nextError;
      currentFrame = 0;
      hoveredExpect = null;
      hoveredContinuity = null;
      // Auto-pin the first failing expect if there are failures so the detail breakdown is immediately visible
      pinnedExpect = nextTrace?.expects.find((e) => !e.passed) ?? null;

      if (!nextTrace) {
        verdictPill.className = "scenario-verdict mono hidden";
        verdictPill.textContent = "";
      } else if (nextTrace.failedCount > 0) {
        verdictPill.className = "scenario-verdict verdict-fail mono";
        verdictPill.textContent = `✕ ${nextTrace.failedCount} FAIL · ${nextTrace.passedCount}/${nextTrace.expects.length}`;
      } else if (nextTrace.expects.length > 0) {
        verdictPill.className = "scenario-verdict verdict-pass mono";
        verdictPill.textContent = `✓ ${nextTrace.passedCount}/${nextTrace.expects.length} PASS`;
      } else {
        verdictPill.className = "scenario-verdict verdict-neutral mono";
        verdictPill.textContent = `${nextTrace.steps.length} steps`;
      }

      syncControlsEnabled();
      syncContinuityButton();
      renderFailBanner();
      renderScrubber();
      renderDetailBar();
    },
    setFrame(frame) {
      currentFrame = frame;
      syncClockAndPlayhead();
      renderDetailBar();
    },
    setPlaying(nextPlaying) {
      isPlaying = nextPlaying;
      syncPlayState();
    },
    setSpeed(speed) {
      currentSpeed = speed;
      speedSel.value = String(speed);
    },
    setShowContinuity(show) {
      showContinuity = show;
      syncContinuityButton();
      renderScrubber();
      renderDetailBar();
    },
    getShowContinuity() {
      return showContinuity;
    },
    jumpNextExpect,
    getFocusedExpect() {
      return getActiveExpectForDetail();
    },
  };
}
