/**
 * Build-time parts of the embedding page (site/embed.html): every code block is written into the HTML
 * from the same strings site/embed.ts runs (site/embed-snippets.ts), so the code reads the same with
 * JavaScript off. The phone recordings appear only when their files are in site/media/.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import * as S from "./embed-snippets.ts";
import { keepTokens } from "./static-html.ts";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A phone recording, when one has been copied into site/media/ (with its poster). */
function recording(siteDir: string, platform: "ios" | "android", name: string, caption: string): string {
  const video = `media/${platform}-${name}.mp4`;
  const poster = `media/${platform}-${name}.jpg`;
  if (!existsSync(path.join(siteDir, video))) return "";
  const frame = platform === "ios" ? "iPhone" : "Android phone";
  return `
              <figure class="phone phone-${platform}">
                <div class="phone-screen">
                  <video src="./${video}"${existsSync(path.join(siteDir, poster)) ? ` poster="./${poster}"` : ""} muted loop playsinline preload="none" width="393" height="852" aria-label="${esc(`The ${name === "recap" ? "year-in-review" : name} animation in an ${frame}. ${caption}`)}"></video>
                </div>
                <figcaption>${esc(caption)}</figcaption>
              </figure>`;
}

/** Replaces every `<!--@name-->` marker; throws on a marker it does not know, so none ships. */
export function fillEmbedHtml(html: string, repoRoot: string): string {
  const siteDir = path.join(repoRoot, "site");
  const react = S.forPackage(readFileSync(path.join(siteDir, "embed", "WispAnimation.jsx"), "utf8").trimEnd());
  const parts: Record<string, () => string> = {
    "get-player": () => esc(S.GET_PLAYER),
    "code-tag": () => keepTokens(esc(S.TAG)),
    "code-script": () => keepTokens(esc(S.SCRIPT)),
    "code-react": () => keepTokens(esc(react)),
    "code-export-cmd": () => keepTokens(esc(S.EXPORT_COMMAND)),
    "code-export-iframe": () => keepTokens(esc(S.EXPORT_IFRAME)),
    "export-iframe": () => S.EXPORT_IFRAME.replace("<iframe ", '<iframe loading="lazy" id="live-export" '),
    "code-swiftui": () => keepTokens(esc(S.SWIFTUI)),
    "code-compose": () => keepTokens(esc(S.COMPOSE)),
    "phone-today": () => esc(S.PHONE_TODAY),
    "ios-recording": () => recording(siteDir, "ios", "onboarding", "Recorded on the iOS simulator, in the demo app"),
    "android-recording": () => recording(siteDir, "android", "recap", "Recorded on an Android emulator, in the demo app"),
  };
  return html.replace(/<!--@([a-z-]+)-->/g, (_m, name: string) => {
    const fill = parts[name];
    if (!fill) throw new Error(`site/embed.html: unknown marker <!--@${name}-->`);
    return fill();
  });
}
