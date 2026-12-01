// Writes documents from the repository's differential fuzzer (test/fuzz/gen.ts) as JSON
// lines, {seed, doc, script}, for crates/wisp-vello/examples/fuzz_docs.rs:
//
//   node bench/vello-fuzz-corpus.mjs <count> [first-seed] > corpus.jsonl
import { generateCase } from "../test/fuzz/gen.ts";
import { featuresForRevision } from "../test/fuzz/features.ts";

const count = Number(process.argv[2] ?? 2000);
const first = Number(process.argv[3] ?? 1);
const features = featuresForRevision("0.2.2");
for (let seed = first; seed < first + count; seed++) {
  const { doc, script } = generateCase(seed, features);
  process.stdout.write(JSON.stringify({ seed, doc, script }) + "\n");
}
