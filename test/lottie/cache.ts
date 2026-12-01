import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import manifest from "./corpus.json";

export const cache = "out/lottie-corpus/cache";
export const rendererPath = join(cache, "lottie-web-light-5.13.0.min.js");
export const rendererHash = "9588432bec30c8ef8200bac4a67d8aaad881047bc2a6c9fa624d90ec96402410";
export const orientationRendererPath = join(cache, "lottie-web-svg-5.13.0.min.js");
export const orientationRendererHash = "ac64292815e1d96628a5c412f0b6f71a5134846e43b5b972ab85687bd7b53508";
export const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
export type Fixture = (typeof manifest)[number];
export const fixtures: Fixture[] = manifest;
export const fixturePath = (fixture: Fixture) => fixture.local ?? join(cache, `${fixture.id}.json`);

async function fetchBytes(url: string): Promise<Buffer> {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`${response.status} for ${url}`);
  return Buffer.from(await response.arrayBuffer());
}

async function setup() {
  mkdirSync(cache, { recursive: true });
  for (let i = 0; i < fixtures.length; i += 8) {
    await Promise.all(fixtures.slice(i, i + 8).map(async (fixture) => {
      const target = fixturePath(fixture);
      const local = fixture.local || existsSync(target);
      const bytes = local ? readFileSync(target) : await fetchBytes(fixture.url);
      if (sha256(bytes) !== fixture.sha256) throw new Error(`Fixture checksum changed for ${fixture.id}`);
      if (!local) writeFileSync(target, bytes);
    }));
  }
  const renderers = [[rendererPath, rendererHash, "lottie_light"], [orientationRendererPath, orientationRendererHash, "lottie_svg"]];
  const archive = renderers.some(([path]) => !existsSync(path)) ? await fetchBytes("https://registry.npmjs.org/lottie-web/-/lottie-web-5.13.0.tgz") : undefined;
  for (const [path, checksum, name] of renderers) {
    if (!existsSync(path)) {
      const result = spawnSync("tar", ["-xzOf", "-", `package/build/player/${name}.min.js`], { input: archive });
      if (result.status !== 0 || sha256(result.stdout) !== checksum) throw new Error(`Could not extract pinned renderer ${name}`);
      writeFileSync(path, result.stdout);
    }
    if (sha256(readFileSync(path)) !== checksum) throw new Error(`Reference renderer checksum mismatch for ${name}`);
  }
  console.log(`Verified ${fixtures.length} fixture checksums and both pinned renderers`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await setup();
