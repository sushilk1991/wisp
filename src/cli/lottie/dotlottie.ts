import { inflateRawSync } from "node:zlib";
import { MAX_DOC_BYTES } from "../../core/limits.ts";
import { array, at, ImportContext, invalid, object, type Finding, type Site } from "./source.ts";

export const MAX_ARCHIVE_BYTES = 16 * 1024 * 1024;
const MAX_EXPANDED = 64 * 1024 * 1024;
const MAX_ENTRIES = 2048;
const utf8 = new TextDecoder("utf-8", { fatal: true });
const crcTable = Array.from({ length: 256 }, (_, byte) => {
  for (let bit = 0; bit < 8; bit++) byte = (byte >>> 1) ^ (byte & 1 ? 0xedb88320 : 0);
  return byte;
});

export function archiveCrc(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

type Entry = { start: number; size: number; expanded: number; crc: number; method: number };

function zipEntries(bytes: Buffer): Map<string, Entry> {
  const site = { path: "archive" };
  const fail = (msg: string): never => invalid(site, msg);
  const u16 = (p: number) => bytes.readUInt16LE(p);
  const u32 = (p: number) => bytes.readUInt32LE(p);
  if (bytes.length > MAX_ARCHIVE_BYTES || bytes.length < 22) fail("archive exceeds the input budget or has no ZIP directory");
  let end = bytes.length - 22;
  const lower = Math.max(0, end - 65535);
  while (end >= lower && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)) end--;
  if (end < lower) fail("archive has no ZIP end-of-directory record");
  const count = u16(end + 10), size = u32(end + 12), dir = u32(end + 16);
  if (u16(end + 4) || u16(end + 6) || u16(end + 8) !== count || count < 1 || count > MAX_ENTRIES || dir + size !== end) {
    fail("archive has unsupported multi-disk, ZIP64 or directory metadata");
  }
  let p = dir, total = 0;
  const entries = new Map<string, Entry>();
  const ranges: { start: number; end: number }[] = [];
  for (let i = 0; i < count; i++) {
    if (p + 46 > end || u32(p) !== 0x02014b50) fail("invalid ZIP directory entry");
    const flags = u16(p + 8), method = u16(p + 10), crc = u32(p + 16), compressed = u32(p + 20), expanded = u32(p + 24);
    const nameLen = u16(p + 28), next = p + 46 + nameLen + u16(p + 30) + u16(p + 32);
    const mode = (u32(p + 38) >>> 16) & 0xf000, local = u32(p + 42);
    if (next > end || !nameLen || nameLen > 512 || u16(p + 34) || (flags & ~0x080e) || (method !== 0 && method !== 8) ||
      (mode !== 0 && mode !== 0x8000 && mode !== 0x4000) || (method === 0 && compressed !== expanded)) fail("unsupported ZIP entry metadata");
    const encoded = bytes.subarray(p + 46, p + 46 + nameLen);
    let name: string;
    try { name = utf8.decode(encoded); } catch { fail("invalid UTF-8 ZIP entry name"); }
    const path = name!.endsWith("/") ? name!.slice(0, -1) : name!;
    const directory = name!.endsWith("/");
    if (/[\\:\u0000-\u001f\u007f]/.test(path) || path.split("/").some((part) => !part || part === "." || part === "..") || entries.has(path) ||
      (directory && expanded !== 0) || (mode === 0x4000 && !directory)) fail("unsafe or duplicate ZIP entry name");
    total += expanded;
    if (total > MAX_EXPANDED || local + 30 > dir || u32(local) !== 0x04034b50) fail("ZIP entry exceeds the expanded budget or local header is invalid");
    const localName = u16(local + 26), start = local + 30 + localName + u16(local + 28);
    let finish = start + compressed;
    if (finish > dir || flags !== u16(local + 6) || method !== u16(local + 8) || nameLen !== localName ||
      !encoded.equals(bytes.subarray(local + 30, local + 30 + localName))) fail("ZIP local and central metadata disagree");
    if (flags & 8) {
      if ([u32(local + 14), u32(local + 18), u32(local + 22)].some((v, j) => v !== 0 && v !== [crc, compressed, expanded][j])) fail("ZIP local and central size metadata disagree");
      const matches = (q: number) => q + 12 <= dir && u32(q) === crc && u32(q + 4) === compressed && u32(q + 8) === expanded;
      if (finish + 4 <= dir && u32(finish) === 0x08074b50 && matches(finish + 4)) finish += 4;
      if (!matches(finish)) fail("ZIP entry has an invalid data descriptor");
      finish += 12;
    } else if (u32(local + 14) !== crc || u32(local + 18) !== compressed || u32(local + 22) !== expanded) fail("ZIP local and central size metadata disagree");
    entries.set(path, { start, size: compressed, expanded, crc, method });
    ranges.push({ start: local, end: finish });
    p = next;
  }
  if (p !== end) fail("ZIP directory size does not match its entries");
  ranges.sort((a, b) => a.start - b.start);
  if (ranges.some((range, i) => i > 0 && range.start < ranges[i - 1].end)) fail("overlapping ZIP entries");
  return entries;
}

function entryText(bytes: Buffer, entry: Entry | undefined, site: Site, limit: number): string {
  if (!entry || !entry.expanded || entry.expanded > limit) invalid(site, "missing ZIP JSON entry or expanded size exceeds the limit");
  const data = bytes.subarray(entry.start, entry.start + entry.size);
  let decoded: Buffer;
  try { decoded = entry.method === 0 ? data : inflateRawSync(data, { maxOutputLength: entry.expanded }); }
  catch { return invalid(site, "invalid or oversized compressed ZIP entry"); }
  if (decoded.length !== entry.expanded || archiveCrc(decoded) !== entry.crc) invalid(site, "ZIP entry size or checksum mismatch");
  try { return utf8.decode(decoded); } catch { return invalid(site, "ZIP entry is not UTF-8"); }
}

export function unpackLottie(bytes: Buffer, selected?: string): { source: string; animationId: string; warnings: Finding[] } {
  const entries = zipEntries(bytes);
  const site = { path: "manifest.json" };
  const raw = entryText(bytes, entries.get("manifest.json"), site, 256 * 1024);
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { invalid(site, "invalid manifest JSON"); }
  const manifest = object(parsed, site);
  const version = String(manifest.version ?? "");
  if (version !== "1" && version !== "2") invalid(at(site, "version"), "expected dotLottie manifest version 1 or 2");
  const known = new Map<string, number>();
  const animations = array(manifest.animations, at(site, "animations"), MAX_ENTRIES);
  for (const [i, raw] of animations.entries()) {
    const loc = at(at(site, "animations"), i);
    const a = object(raw, loc);
    if (typeof a.id !== "string" || !/^[A-Za-z0-9_.-]{1,128}$/.test(a.id) || known.has(a.id)) invalid(at(loc, "id"), "animation id must be unique and safe in a ZIP filename");
    known.set(a.id, i);
  }
  const initial = version === "2" && manifest.initial !== undefined ? object(manifest.initial, at(site, "initial")) : undefined;
  const key = selected ?? (version === "1" ? manifest.activeAnimationId : initial?.animation) ?? known.keys().next().value;
  if (typeof key !== "string" || !known.has(key)) invalid(at(site, "animations"), "selected animation is not listed in the manifest");
  const ctx = new ImportContext();
  for (const [id, index] of known.entries()) if (id !== key) ctx.loss(at(at(site, "animations"), index), "PACKAGE_ANIMATION", `animation ${id} was not selected`);
  for (const field of ["themes", "stateMachines"]) {
    if (manifest[field] !== undefined && array(manifest[field], at(site, field)).length) ctx.loss(at(site, field), "PACKAGE_METADATA", `package ${field} omitted`);
  }
  if (initial?.stateMachine !== undefined) ctx.loss(at(at(site, "initial"), "stateMachine"), "PACKAGE_METADATA", "initial state machine omitted");
  const selectedSite = at(at(site, "animations"), known.get(key)!);
  const entry = object(animations[known.get(key)!], selectedSite);
  for (const field of ["autoplay", "loop", "speed", "direction", "mode", "playMode", "loopCount", "background", "initialTheme", "themes", "segment"]) {
    if (entry[field] !== undefined) ctx.loss(at(selectedSite, field), "PACKAGE_METADATA", `animation ${field} setting omitted`);
  }
  const path = `${version === "1" ? "animations" : "a"}/${key}.json`;
  const source = entryText(bytes, entries.get(path), { path }, MAX_DOC_BYTES);
  return { source, animationId: key, warnings: ctx.findings };
}
