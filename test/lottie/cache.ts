import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import manifest from "./corpus.json";

export const cache = "out/lottie-corpus/cache";
export const rendererPath = join(cache, "lottie-web-light-5.13.0.min.js");
export const rendererHash = "9588432bec30c8ef8200bac4a67d8aaad881047bc2a6c9fa624d90ec96402410";
export const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
export type Fixture = (typeof manifest)[number];
export const fixtures = manifest;

async function fetchBytes(url: string): Promise<Buffer> {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`${response.status} for ${url}`);
  return Buffer.from(await response.arrayBuffer());
}

async function setup() {
  mkdirSync(cache, { recursive: true });
  for (let i = 0; i < fixtures.length; i += 8) {
    await Promise.all(fixtures.slice(i, i + 8).map(async (fixture) => {
      const target = join(cache, `${fixture.id}.json`);
      const bytes = existsSync(target) ? readFileSync(target) : await fetchBytes(fixture.url);
      if (sha256(bytes) !== fixture.sha256) throw new Error(`Fixture checksum changed for ${fixture.id}`);
      if (!existsSync(target)) writeFileSync(target, bytes);
    }));
  }
  if (!existsSync(rendererPath)) {
    const archive = await fetchBytes("https://registry.npmjs.org/lottie-web/-/lottie-web-5.13.0.tgz");
    const result = spawnSync("tar", ["-xzOf", "-", "package/build/player/lottie_light.min.js"], { input: archive });
    if (result.status !== 0 || sha256(result.stdout) !== rendererHash) throw new Error("Could not extract the pinned Lottie renderer");
    writeFileSync(rendererPath, result.stdout);
  }
  if (sha256(readFileSync(rendererPath)) !== rendererHash) throw new Error("Reference renderer checksum mismatch");
  console.log(`Verified ${fixtures.length} fixture checksums and the pinned renderer`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await setup();
