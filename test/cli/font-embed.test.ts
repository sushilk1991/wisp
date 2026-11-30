import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { run } from "../../src/cli/main.ts";

const font = fileURLToPath(new URL("../fixtures/fonts/WispTestSans-Regular.ttf", import.meta.url));
const counter = fileURLToPath(new URL("../../examples/cookbook/counter.wisp.json", import.meta.url));
async function cli(argv: string[]) {
  const lines: string[] = [];
  const status = await run(argv, (line) => lines.push(line));
  return { status, text: lines.join("\n") };
}

it("inspect reports the resolved text as rendered by the engine", async () => {
  const args = ["inspect", counter, "--set", "value=17", "--t", "0.2"];
  const json = await cli([...args, "--json"]);
  expect(json.status, json.text).toBe(0);
  expect(JSON.parse(json.text).tree.find((node: { id: string }) => node.id === "readout")).toMatchObject({
    resolvedText: "17", drawn: true, ops: 1, worldOrigin: [160, 140],
  });
  expect((await cli(args)).text).toContain('text="17"');
});

it("font embed subsets literals and template digits and preserves other document data", async () => {
  const dir = mkdtempSync(join(tmpdir(), "wisp-font-test-"));
  try {
    const path = join(dir, "doc.wisp.json");
    const doc = JSON.parse(readFileSync(counter, "utf8"));
    delete doc.fonts;
    doc.nodes[1].text = "${value:0}°";
    const original = JSON.stringify(doc, null, "\t").replaceAll("\n", "\r\n") + "\r\n\t";
    writeFileSync(path, original);
    const args = ["font", "embed", path, "--name", "counter", "--file", font, "--json"];
    expect((await cli([...args, "--chars", "a", "--from-doc"])).status).toBe(2);
    expect(JSON.parse(readFileSync(path, "utf8")).fonts).toBeUndefined();
    const result = await cli([...args, "--from-doc"]);
    expect(result.status, result.text).toBe(0);
    expect(JSON.parse(result.text).bytes).toBeLessThan(readFileSync(font).byteLength);
    const embedded = readFileSync(path, "utf8");
    const withoutFonts = embedded.replace(/,\r\n\t"fonts": \{"counter":\{"data":"[A-Za-z0-9+/=]+"\}\}/, "");
    expect(withoutFonts).toBe(original);
    expect(JSON.parse(embedded).nodes).toEqual(doc.nodes);
    const lint = await cli(["lint", path, "--json"]);
    expect(lint.status, lint.text).toBe(0);
    expect(lint.text).not.toContain("L215");
    const inspect = await cli(["inspect", path, "--set", "value=42", "--json"]);
    expect(JSON.parse(inspect.text).tree[1].resolvedText).toBe("42°");

    const exact = await cli(["font", "embed", path, "--name", "other", "--file", font, "--chars", "AV", "--json"]);
    expect(exact.status, exact.text).toBe(0);
    expect(Object.keys(JSON.parse(readFileSync(path, "utf8")).fonts)).toEqual(["counter", "other"]);
    expect(JSON.parse(exact.text).bytes).toBeLessThan(JSON.parse(result.text).bytes);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

it("font embed replaces just the named font data in a mixed-layout document", async () => {
  const dir = mkdtempSync(join(tmpdir(), "wisp-font-layout-"));
  try {
    const path = join(dir, "doc.wisp.json");
    const before = '{ "nodes" : [],\r\n\t"name":"a quote: \\"fonts\\" and a brace }",\r\n' +
      '\t"nested" : {"fonts":{"counter":{"data":"different"}}},\r\n' +
      '\t"f\\u006fnts": {\t"other" : {"data" : "keep"}, "counter" : {"data" : "old"} },\r\n' +
      '\t"last": 1.00e+3 }\r\n  ';
    writeFileSync(path, before);
    const result = await cli(["font", "embed", path, "--name", "counter", "--file", font, "--chars", "20", "--json"]);
    expect(result.status, result.text).toBe(0);
    const after = readFileSync(path, "utf8");
    const data = JSON.parse(after).fonts.counter.data;
    expect(data).not.toBe("old");
    expect(after).toBe(before.replace('"old"', JSON.stringify(data)));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
