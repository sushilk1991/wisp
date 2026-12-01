/** Build fallback and cross-engine receipts. Update when reverified. */
export const NUMBERS = {
  // Web player, Brotli 11, decimal kB (39,767 B on 1 December 2026, with bones; 33,835 B before them).
  // A generated dist/SIZE.md takes precedence in the showcase after building the runtime.
  runtimeBrotliKB: 40,
  // Same figures as docs/VERIFICATION.md (conformance cases per engine; frames replayed through both
  // engines across every simulation script in examples/).
  conformanceTests: 392,
  parityFrames: 70273,
};

/**
 * What a browser downloads to play one animation: JavaScript plus any WebAssembly, Brotli at its
 * highest setting, decimal kilobytes. Same figures, packages and date as README "Wisp next to Rive and
 * Lottie" (the others measured 30 November 2026). Wisp's figure is `dist/wisp.player.min.js` from
 * `pnpm build:runtime` (39,767 bytes for 0.3.0, on 1 December 2026); `node build/size-report.mjs` prints it.
 */
export const PLAYER_SIZES: readonly { name: string; kb: number; note: string; href: string }[] = [
  { name: "Wisp", kb: 40, note: "the whole web player, no WebAssembly", href: "https://github.com/sushilk1991/wisp/blob/main/build/size-report.mjs" },
  { name: "lottie-web", kb: 64, note: "5.13.0, no interactivity", href: "https://www.npmjs.com/package/lottie-web" },
  { name: "Rive, smallest runtime", kb: 349, note: "@rive-app/canvas-lite 2.55.1", href: "https://www.npmjs.com/package/@rive-app/canvas-lite" },
  { name: "dotLottie", kb: 406, note: "@lottiefiles/dotlottie-web 0.83.2", href: "https://www.npmjs.com/package/@lottiefiles/dotlottie-web" },
  { name: "Rive, recommended runtime", kb: 910, note: "@rive-app/webgl2 2.55.1", href: "https://www.npmjs.com/package/@rive-app/webgl2" },
];

/**
 * The npm package. While `published` is false the site shows clone-the-repository steps and never an
 * npm command; flip it (and nothing else) once the package is on the registry.
 */
export const PACKAGE = { name: "wisp-anim", published: true } as const;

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
export const NATIVE_SIZES: { measured: string; methodHref: string; platforms: readonly NativeSize[] } | null = {
  // Same figures as README.md; measured by bench/native-size on unsigned builds, no physical phone.
  measured: "1 December 2026 for Wisp and 30 November 2026 for Rive",
  methodHref: "https://github.com/sushilk1991/wisp/tree/main/bench/native-size",
  platforms: [
    {
      platform: "iOS",
      wisp: { downloadBytes: 992_172, installedBytes: 2_169_144, version: "commit f0f43a5, arm64" },
      rive: { downloadBytes: 2_340_000, installedBytes: 5_790_000, version: "RiveRuntime 6.31.0, arm64", published: { bytes: 1_670_000, what: "iOS", href: "https://rive.app/docs/runtimes/runtime-sizes" } },
    },
    {
      platform: "Android",
      wisp: { downloadBytes: 1_137_604, installedBytes: 2_545_863, version: "commit f0f43a5, arm64-v8a" },
      rive: { downloadBytes: 3_260_000, installedBytes: 8_590_000, version: "rive-android 11.17.0, arm64-v8a", published: { bytes: 2_400_000, what: "Android", href: "https://rive.app/docs/runtimes/runtime-sizes" } },
    },
  ],
};
