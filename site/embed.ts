/**
 * The embedding page. The code blocks were written into the HTML at build time from
 * site/embed-snippets.ts; this script runs those same strings beside them:
 *   - the HTML and JavaScript examples run verbatim in an iframe (srcdoc), which loads the player from
 *     ./dist/wisp.player.min.js exactly as the snippet says (copy-site-assets.mjs ships that file);
 *   - the React example is site/embed/WispAnimation.jsx, mounted here with React;
 *   - the export example's iframe is in the HTML already.
 * Nothing here draws by hand, and the page script does not load the player itself.
 */
import { SCRIPT, TAG } from "./embed-snippets.ts";

// The page sits at /site/ in the dev server and at the site root once built; data-root says which.
const siteRoot = new URL(document.documentElement.dataset["root"] ?? "./", window.location.href).href;

/**
 * A snippet as a whole document. Only a base URL (so its relative paths resolve from the site root, as
 * they would from the root of a clone) and plain styling are added around the snippet's own text.
 */
function frameDoc(snippet: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><base href="${siteRoot}">
<style>
  body { margin: 0; padding: 18px; font: 15px/1.5 system-ui, sans-serif; color: #2a1a14; background: #fff7ee; display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: center; min-height: calc(100vh - 36px); box-sizing: content-box; }
  canvas { display: block; flex-basis: 100%; }
  label { display: inline-flex; gap: 8px; align-items: center; font-weight: 700; }
  input[type=range] { accent-color: #f0643f; }
  button { font: inherit; font-weight: 800; padding: 8px 16px; min-height: 40px; border-radius: 999px; border: 1.5px solid #e6cdb2; background: #fff; cursor: pointer; }
  output { flex-basis: 100%; text-align: center; font-family: ui-monospace, Menlo, monospace; font-size: 13px; color: #5c4436; }
</style></head><body>
${snippet}
</body></html>`;
}

const frames: Record<string, string> = { "live-tag": TAG, "live-script": SCRIPT };

/** Starts each live example as it comes near the viewport. */
const observer = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    observer.unobserve(e.target);
    const el = e.target as HTMLElement;
    if (el.id === "live-react") {
      void import("./embed/mount-react.jsx").then(({ mountReact }) => mountReact(el)).catch((err) => {
        console.error("react example failed", err);
        el.textContent = "This example did not load. Reload the page to try again.";
      });
    } else {
      (el as HTMLIFrameElement).srcdoc = frameDoc(frames[el.id]!);
    }
  }
}, { rootMargin: "400px 0px" });
for (const id of [...Object.keys(frames), "live-react"]) observer.observe(document.getElementById(id)!);

// Phone recordings: play while on screen; with reduced motion, show the poster until pressed.
const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
const videoObserver = new IntersectionObserver((entries) => {
  for (const e of entries) {
    const v = e.target as HTMLVideoElement;
    if (e.isIntersecting && !reduced) void v.play().catch(() => {});
    else v.pause();
  }
}, { threshold: 0.25 });
for (const v of document.querySelectorAll<HTMLVideoElement>(".phone video")) {
  videoObserver.observe(v);
  if (reduced) {
    v.controls = true;
  }
}

// Copy buttons.
for (const b of document.querySelectorAll<HTMLButtonElement>("button[data-copy]")) {
  b.addEventListener("click", async () => {
    const text = document.getElementById(b.dataset["copy"]!)?.textContent ?? "";
    try {
      await navigator.clipboard.writeText(text);
      b.textContent = "Copied";
    } catch {
      b.textContent = "Select and copy";
    }
    setTimeout(() => { b.textContent = "Copy"; }, 1600);
  });
}
