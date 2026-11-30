import {
  closeSync,
  constants as fsConstants,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  writeSync,
} from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";

export class WorkspacePathError extends Error {
  constructor(
    public readonly requested: string,
    public readonly rootDir: string,
    reason?: string,
  ) {
    super(
      reason ??
        `Path "${requested}" resolves outside the server working directory "${rootDir}". Pass a relative or absolute path inside the workspace.`,
    );
    this.name = "WorkspacePathError";
  }
}

function canonicalizeRoot(rootDir: string): string {
  const abs = resolve(rootDir);
  return existsSync(abs) ? realpathSync(abs) : abs;
}

/**
 * Find the nearest existing ancestor of `absPath` and resolve symlinks on it,
 * re-appending the remaining non-existent tail segments.
 */
function canonicalizeTarget(absPath: string): string {
  if (existsSync(absPath)) return realpathSync(absPath);
  const tail: string[] = [];
  let cur = absPath;
  while (!existsSync(cur)) {
    const parent = dirname(cur);
    if (parent === cur) return absPath;
    tail.unshift(cur.slice(parent.length).replace(/^[/\\]+/, ""));
    cur = parent;
  }
  const realBase = realpathSync(cur);
  return tail.length ? resolve(realBase, ...tail) : realBase;
}

function isWithinRoot(canonicalRoot: string, canonicalCandidate: string): boolean {
  const rel = relative(canonicalRoot, canonicalCandidate);
  if (rel === "") return true;
  if (isAbsolute(rel)) return false;
  // Compare the exact first path component so ordinary filenames like "..draft.wisp.json" are allowed.
  const firstComponent = rel.split(/[\\/]/)[0];
  return firstComponent !== "..";
}

/**
 * Resolve a user-supplied path against `rootDir`, rejecting any traversal or
 * symlink escape outside `rootDir`.
 */
export function resolveWorkspacePath(rootDir: string, userPath: string): string {
  if (!userPath || typeof userPath !== "string" || userPath.includes("\0")) {
    throw new WorkspacePathError(String(userPath), rootDir, "Path must be a non-empty string.");
  }
  const canonicalRoot = canonicalizeRoot(rootDir);
  const abs = resolve(canonicalRoot, userPath);
  const canonicalCandidate = canonicalizeTarget(abs);
  if (!isWithinRoot(canonicalRoot, canonicalCandidate)) {
    throw new WorkspacePathError(userPath, canonicalRoot);
  }
  return canonicalCandidate;
}

/**
 * Read a file inside `rootDir` with `O_NOFOLLOW` on the final component and
 * canonical verification at open time to close check-then-open races.
 */
export function readWorkspaceFileUtf8(rootDir: string, userPath: string): { path: string; text: string } {
  const { path, bytes } = readWorkspaceFile(rootDir, userPath);
  return { path, text: bytes.toString("utf8") };
}

/** Bytes of a file inside `rootDir`, with the same `O_NOFOLLOW` guarantees (fonts, PNGs). */
export function readWorkspaceFile(rootDir: string, userPath: string): { path: string; bytes: Buffer } {
  const safePath = resolveWorkspacePath(rootDir, userPath);
  const noFollow = fsConstants.O_NOFOLLOW ?? 0;
  let fd: number;
  try {
    fd = openSync(safePath, fsConstants.O_RDONLY | noFollow);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "ELOOP") {
      throw new WorkspacePathError(userPath, rootDir, `Refusing to follow symlink at "${userPath}".`);
    }
    throw err;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) {
      throw new WorkspacePathError(userPath, rootDir, `Path "${userPath}" is not a regular file.`);
    }
    return { path: safePath, bytes: readFileSync(fd) };
  } finally {
    closeSync(fd);
  }
}

/**
 * Write output bytes inside `rootDir` safely: verifies every parent directory
 * stays inside `rootDir` and opens the final destination with `O_NOFOLLOW` so
 * a swapped leaf symlink cannot redirect writes outside the workspace.
 */
export function writeWorkspaceFile(
  rootDir: string,
  userPath: string,
  data: Uint8Array | string,
  opts?: { exclusive?: boolean },
): string {
  const safePath = resolveWorkspacePath(rootDir, userPath);
  const parentDir = dirname(safePath);
  mkdirSync(parentDir, { recursive: true });
  const canonicalRoot = canonicalizeRoot(rootDir);
  const realParent = realpathSync(parentDir);
  if (!isWithinRoot(canonicalRoot, realParent)) {
    throw new WorkspacePathError(userPath, canonicalRoot);
  }

  const finalPath = resolve(realParent, safePath.slice(parentDir.length).replace(/^[/\\]+/, ""));
  if (!isWithinRoot(canonicalRoot, finalPath)) {
    throw new WorkspacePathError(userPath, canonicalRoot);
  }

  const noFollow = fsConstants.O_NOFOLLOW ?? 0;
  const flags =
    fsConstants.O_WRONLY |
    fsConstants.O_CREAT |
    (opts?.exclusive ? fsConstants.O_EXCL : fsConstants.O_TRUNC) |
    noFollow;

  let fd: number;
  try {
    fd = openSync(finalPath, flags, 0o666);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "ELOOP") {
      throw new WorkspacePathError(userPath, canonicalRoot, `Refusing to write through symlink "${userPath}".`);
    }
    throw err;
  }
  try {
    const buf = typeof data === "string" ? Buffer.from(data, "utf8") : data;
    let offset = 0;
    while (offset < buf.length) {
      offset += writeSync(fd, buf, offset, buf.length - offset);
    }
  } finally {
    closeSync(fd);
  }
  return finalPath;
}
