import type { WispDoc } from "../src/core/types.ts";

const docs = import.meta.glob<WispDoc>(
  "/examples/{cookbook,hello,mochi,proof/*,ui-kit}/*.wisp.json",
  { eager: true, import: "default" },
);
const sourceUrls = import.meta.glob<string>(
  "/examples/{cookbook,hello,mochi,proof/*,ui-kit}/*.wisp.json",
  { eager: true, import: "default", query: "?url&no-inline" },
);
const findingsUrls = import.meta.glob<string>(
  "/examples/proof/*/FINDINGS.md",
  { eager: true, import: "default", query: "?url&no-inline" },
);
const kitSimUrls = import.meta.glob<string>(
  "/examples/ui-kit/sim/*.sim.json",
  { eager: true, import: "default", query: "?url&no-inline" },
);

export interface GalleryEntry {
  slug: string;
  title: string;
  doc: WispDoc;
  srcPath: string;
  sourceUrl: string;
  blurb?: string;
  note?: string;
  extraLink?: { href: string; label: string };
}

function entry(path: string, title: string, copy?: Pick<GalleryEntry, "blurb" | "note">): GalleryEntry {
  const srcPath = `examples/${path}.wisp.json`;
  return {
    slug: path.split("/").at(-1)!,
    title,
    doc: docs[`/${srcPath}`]!,
    srcPath,
    sourceUrl: sourceUrls[`/${srcPath}`]!,
    ...copy,
  };
}

function proof(slug: string, title: string, iterations: number): GalleryEntry {
  return {
    ...entry(`proof/${slug}/${slug}`, title, { note: `An agent that had never seen Wisp built this from the docs alone in ${iterations} iterations.` }),
    extraLink: { href: findingsUrls[`/examples/proof/${slug}/FINDINGS.md`]!, label: "FINDINGS.md" },
  };
}

// Add one entry for each example to feature.
export const GALLERY = [
  proof("login-buddy", "Login buddy", 9),
  proof("weather", "Weather widget", 2),
  entry("mochi/mochi", "Mochi the cat", { blurb: "Mochi watches and bats at the yarn. Click to pounce.", note: "Move your cursor to guide the ball of yarn." }),
  entry("cookbook/check-draw", "Check draw (stroke trim)"),
  entry("cookbook/spinner", "Spinner (stroke trim)"),
  entry("cookbook/progress-ring-trim", "Progress ring (stroke trim)"),
  entry("cookbook/text-stagger", "Text stagger", { note: "Glyph outlines baked by wisp text, then animated like any shapes." }),
  entry("cookbook/ghost-wave", "Ghost wave"),
  entry("cookbook/heart-burst", "Heart burst"),
  entry("cookbook/sleepy-cat", "Sleepy cat"),
  entry("cookbook/eyes-follow", "Eyes follow"),
  entry("cookbook/toggle-lamp", "Toggle lamp"),
  entry("cookbook/pulse-button", "Pulse button"),
  entry("cookbook/progress-ring", "Progress ring"),
  entry("cookbook/tab-bar", "Tab bar"),
  entry("cookbook/loader", "Loader"),
  entry("hello/ball", "Hello: bouncing ball"),
  entry("hello/toggle", "Hello: toggle switch"),
  entry("hello/eyes", "Hello: eyes"),
];

function kitEntry(slug: string, title: string, blurb: string): GalleryEntry {
  return {
    ...entry(`ui-kit/${slug}`, title, { blurb }),
    slug: `kit-${slug}`,
    extraLink: { href: kitSimUrls[`/examples/ui-kit/sim/${slug}.sim.json`]!, label: "Sim script" },
  };
}

export const UI_KIT = [
  kitEntry("like-button", "Like button", "Tap the heart to like or unlike."),
  kitEntry("toggle", "Toggle", "Switch from sun to moon."),
  kitEntry("checkbox", "Checkbox", "Try checked, unchecked or indeterminate."),
  kitEntry("download-button", "Download button", "Start a download, then set its progress."),
  kitEntry("slider", "Slider", "Drag the thumb along the track."),
  kitEntry("tab-bar", "Tab bar", "Select a tab to see its icon animate."),
  kitEntry("bell", "Notification bell", "Tap the bell to ring it and add a notification."),
  kitEntry("loaders", "Loaders", "Tap to cycle through three loading animations."),
  kitEntry("menu-toggle", "Menu toggle", "Tap to open or close the menu."),
];
