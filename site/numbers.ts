/** Build fallback and cross-engine receipts. Update when reverified. */
export const NUMBERS = {
  // Web player, Brotli 11, decimal kB (33,835 B on 30 November 2026). A generated dist/SIZE.md takes
  // precedence in the showcase after building the runtime.
  runtimeBrotliKB: 34,
  // Same figures as docs/VERIFICATION.md (conformance cases per engine; frames replayed through both
  // engines across every simulation script in examples/).
  conformanceTests: 319,
  parityFrames: 52379,
};

/**
 * What a browser downloads to play one animation: JavaScript plus any WebAssembly, Brotli at its
 * highest setting, decimal kilobytes. Same figures, packages and date as README "Wisp next to Rive and
 * Lottie" (measured 30 November 2026). Wisp's figure is `dist/wisp.player.min.js` from
 * `pnpm build:runtime` (33,835 bytes); `node build/size-report.mjs` prints it.
 */
export const PLAYER_SIZES: readonly { name: string; kb: number; note: string; href: string }[] = [
  { name: "Wisp", kb: 34, note: "the whole web player, no WebAssembly", href: "https://github.com/sushilk1991/wisp/blob/main/build/size-report.mjs" },
  { name: "lottie-web", kb: 64, note: "5.13.0, no interactivity", href: "https://www.npmjs.com/package/lottie-web" },
  { name: "Rive, smallest runtime", kb: 349, note: "@rive-app/canvas-lite 2.55.1", href: "https://www.npmjs.com/package/@rive-app/canvas-lite" },
  { name: "dotLottie", kb: 406, note: "@lottiefiles/dotlottie-web 0.83.2", href: "https://www.npmjs.com/package/@lottiefiles/dotlottie-web" },
  { name: "Rive, recommended runtime", kb: 910, note: "@rive-app/webgl2 2.55.1", href: "https://www.npmjs.com/package/@rive-app/webgl2" },
];

/**
 * The npm package. While `published` is false the site shows clone-the-repository steps and never an
 * npm command; flip it (and nothing else) once the package is on the registry.
 */
export const PACKAGE = { name: "wisp-anim", published: false } as const;

export const REPO_URL = "https://github.com/sushilk1991/wisp";

/** One platform's size pair: what a store download grows by, and what the installed app grows by. */
export interface NativeSize {
  platform: "iOS" | "Android";
  /** Bytes, measured on an empty app with one method for both runtimes. */
  wisp: { downloadBytes: number; installedBytes: number; version: string };
  rive: {
    downloadBytes: number;
    installedBytes: number;
    version: string;
    /** The figure Rive publishes for this platform, when it publishes one, with its source. */
    published?: { bytes: number; what: string; href: string };
  };
}

/**
 * What Wisp and Rive each add to an empty iOS and Android app. `null` until the measurement is in: while
 * it is null the page shows nothing about phone sizes (site/static-html.ts). When filled, the comparison
 * shows one pair per platform, whichever way the numbers go.
 */
export const NATIVE_SIZES: { measured: string; methodHref: string; platforms: readonly NativeSize[] } | null = null;
