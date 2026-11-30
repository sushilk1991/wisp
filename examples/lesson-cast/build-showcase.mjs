/**
 * Generate the walkthrough evidence from the playable document.
 * Uses the local Wisp CLI for every sample and the existing CLI canvas dependency to lay them out.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas, loadImage } from "@napi-rs/canvas";

const root = fileURLToPath(new URL("../../", import.meta.url));
const out = join(root, "site/assets/lesson-cast");
const source = "examples/lesson-cast/lesson-cast.wisp.json";
const scene = JSON.parse(readFileSync(join(root, source), "utf8"));
const temp = mkdtempSync(join(tmpdir(), "wisp-lesson-cast-evidence-"));
const files = [];
const temporary = (basename) => {
  const file = join(temp, basename);
  files.push(file);
  return file;
};
const cli = (...args) => execFileSync(process.execPath, ["bin/wisp.mjs", ...args], { cwd: root, encoding: "utf8" });

try {
  mkdirSync(out, { recursive: true });
  const component = scene.components.tillo;
  const projection = temporary("tillo.wisp.json");
  // describe emits Mermaid for document layers. Lift the unchanged component machine to the
  // root of this temporary view so the CLI can describe it and render its held states.
  writeFileSync(projection, JSON.stringify({
    ...component, wisp: scene.wisp, name: "Tillo",
    artboard: { width: 192, height: 196, background: "#f8e5c6" },
    nodes: [{ id: "frame", type: "group", x: 96, y: 183, children: component.nodes }],
  }));
  const { diagrams } = JSON.parse(cli("describe", projection, "--json"));
  const check = cli("check", source, "--strict", "--sheet", temporary("scene-states.png"));
  writeFileSync(join(out, "evidence.json"), JSON.stringify({
    diagrams, check: check.trimEnd().split("\n").slice(0, 5).join("\n"),
  }, null, 2) + "\n");

  const poses = [["idle", 0], ["talk", 0.18], ["cheer", 0.46], ["oops", 0.36], ["thinking", 0.62], ["wave", 0.46]];
  const tileHeight = 218;
  const sheet = createCanvas(3 * 192, 2 * tileHeight);
  const sheetCtx = sheet.getContext("2d");
  sheetCtx.fillStyle = "#f8e5c6";
  sheetCtx.fillRect(0, 0, sheet.width, sheet.height);
  for (const [i, [pose, t]] of poses.entries()) {
    const file = temporary(`${pose}.png`);
    cli("render", projection, "-o", file, "--scale", "1", "--state", `acting=${pose}`, "--t", String(t));
    sheetCtx.drawImage(await loadImage(file), (i % 3) * 192, Math.floor(i / 3) * tileHeight);
  }
  writeFileSync(join(out, "tillo-states.png"), sheet.toBuffer("image/png"));

  const mouths = createCanvas(4 * 136, 112);
  const mouthCtx = mouths.getContext("2d");
  for (const viseme of [0, 1, 2, 3]) {
    const file = temporary(`mouth-${viseme}.png`);
    cli("render", projection, "-o", file, "--scale", "2", "--state", "acting=talk", "--set", `viseme=${viseme}`, "--t", "0.25");
    mouthCtx.drawImage(await loadImage(file), 124, 202, 136, 112, viseme * 136, 0, 136, 112);
  }
  writeFileSync(join(out, "tillo-mouths.png"), mouths.toBuffer("image/png"));
} finally {
  for (const file of files) {
    try { unlinkSync(file); } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  rmdirSync(temp);
}
