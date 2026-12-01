import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "wisp-hearts-"));
try {
  const imported = join(scratch, "hearts.wisp.json");
  execFileSync(process.execPath, ["bin/wisp.mjs", "import", "lottie", "test/lottie-spike/two-hearts.lottie.json", "-o", imported], { cwd: root });
  const doc = JSON.parse(readFileSync(imported, "utf8"));
  doc.name = "Two Hearts, interactive";
  doc.description = "Move over the artboard to lift the hearts and press to tuck them in. The pointer adds spring-damped tilt. The imported animation loops on its own layer. No host inputs are required.";
  doc.artboard.background = "#fff3f4";
  doc.nodes = [
    { id: "halo", type: "ellipse", cx: 512, cy: 512, rx: 344, ry: 344, opacity: 0.2, fill: "#f6b4c8" },
    { id: "stage", type: "group", origin: [512, 512], scaleX: 0.8, scaleY: 0.8, children: [
      { id: "reaction", type: "group", origin: [512, 512], children: doc.nodes },
    ] },
  ];
  doc.clips.playback.loop = "loop";
  doc.poses = {
    rest: { "reaction.scaleX": 0.95, "reaction.scaleY": 0.95, "reaction.y": 0, "halo.opacity": 0.2 },
    hover: { "reaction.scaleX": 1.1, "reaction.scaleY": 1.1, "reaction.y": -24, "halo.opacity": 0.53 },
    pressed: { "reaction.scaleX": 0.88, "reaction.scaleY": 0.88, "reaction.y": 19, "halo.opacity": 0.9 },
  };
  doc.machine.layers.push({
    name: "reaction", initial: "rest",
    states: Object.fromEntries(Object.keys(doc.poses).map((pose) => [pose, { pose }])),
    transitions: [
      { from: "*", to: "rest", when: "!pointer.inside", duration: 0.22 },
      { from: "*", to: "pressed", when: "pointer.inside && pointer.down", duration: 0.14 },
      { from: "*", to: "hover", when: "pointer.inside && !pointer.down", duration: 0.20 },
    ],
  });
  doc.bindings = [{
    target: "reaction.rotation", mode: "set", expr: "pointer.inside ? clamp((pointer.x - 512) / 70, -6, 6) : 0",
    spring: { smooth: 0.12 }, note: "Tilt toward the pointer independently of playback.",
  }];
  writeFileSync(new URL("two-hearts.wisp.json", import.meta.url), JSON.stringify(doc, null, 2) + "\n");
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
