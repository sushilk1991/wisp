import { existsSync, readFileSync, realpathSync, watch, type FSWatcher } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import type { Plugin, ViteDevServer } from "vite";

const CLI_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(CLI_DIR, "..", "..");
const STUDIO_CONFIG = join(REPO_ROOT, "studio", "vite.config.ts");

export interface DevServerOptions {
  port?: number;
  host?: string;
}

export interface DevServerHandle {
  url: string;
  baseUrl: string;
  port: number;
  docParam: string;
  file: string;
  close(): Promise<void>;
}

function isInsideDir(rootDir: string, candidate: string): boolean {
  const rel = relative(rootDir, candidate);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function createDevDocPlugin(absFile: string, docParam: string, external: boolean): Plugin {
  let externalWatcher: FSWatcher | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  const virtualUrl = `/${docParam}`;

  return {
    name: "wisp-dev-target",
    enforce: "pre",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const rawUrl = req.url ?? "";
        const pathname = rawUrl.split("?")[0] ?? "";

        // Redirect bare "/" straight to Studio opened on the target document
        if (pathname === "/") {
          res.statusCode = 302;
          res.setHeader("Location", `/studio/?doc=${encodeURIComponent(docParam)}`);
          res.end();
          return;
        }

        // Serve external .wisp.json files from disk with no-store caching
        if (external && pathname === virtualUrl) {
          try {
            const text = readFileSync(absFile, "utf8");
            res.statusCode = 200;
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.setHeader("Cache-Control", "no-store");
            res.end(text);
          } catch (err) {
            res.statusCode = 404;
            res.setHeader("Content-Type", "text/plain; charset=utf-8");
            res.end(`Failed to read ${absFile}: ${(err as Error).message}`);
          }
          return;
        }

        next();
      });

      if (external) {
        const notify = () => {
          if (debounceTimer) clearTimeout(debounceTimer);
          debounceTimer = setTimeout(() => {
            server.ws.send("wisp:doc-changed", { path: docParam });
          }, 40);
        };
        try {
          externalWatcher = watch(dirname(absFile), (_event, filename) => {
            if (!filename || filename === basename(absFile)) notify();
          });
        } catch {
          // Studio's built-in 1200ms polling still acts as a fallback if fs.watch is unavailable.
        }
        server.httpServer?.once("close", () => {
          if (debounceTimer) clearTimeout(debounceTimer);
          externalWatcher?.close();
          externalWatcher = null;
        });
      }
    },
  };
}

/**
 * Start Wisp Studio (reusing `studio/vite.config.ts`) focused on `filePath`
 * with live reload over Vite WebSocket.
 */
export async function startDevServer(
  filePath: string,
  opts: DevServerOptions = {},
): Promise<DevServerHandle> {
  const absRaw = resolve(filePath);
  if (!existsSync(absRaw)) {
    throw new Error(`Cannot start wisp dev: file "${filePath}" does not exist.`);
  }
  const absFile = realpathSync(absRaw);
  const realRoot = realpathSync(REPO_ROOT);
  const insideRepo = isInsideDir(realRoot, absFile);
  const docParam = insideRepo
    ? relative(realRoot, absFile).split(sep).join("/")
    : `__wisp_dev__/${basename(absFile)}`;

  const host = opts.host ?? "127.0.0.1";
  const requestedPort = opts.port ?? 5173;

  if (!existsSync(STUDIO_CONFIG)) {
    throw new Error("Cannot start wisp dev: run it from the Wisp checkout with pnpm dependencies installed.");
  }
  const { createServer } = await import("vite");
  const server: ViteDevServer = await createServer({
    configFile: STUDIO_CONFIG,
    logLevel: "silent",
    plugins: [createDevDocPlugin(absFile, docParam, !insideRepo)],
    server: {
      host,
      port: requestedPort,
      strictPort: false,
      open: false,
    },
  });

  await server.listen();
  const addr = server.httpServer?.address() as AddressInfo | null;
  const actualPort = addr?.port ?? requestedPort;
  const baseUrl = `http://${host}:${actualPort}`;
  const url = `${baseUrl}/studio/?doc=${encodeURIComponent(docParam)}`;

  return {
    url,
    baseUrl,
    port: actualPort,
    docParam,
    file: absFile,
    async close(): Promise<void> {
      await server.close();
    },
  };
}

export async function runDevCommand(
  filePath: string,
  opts: DevServerOptions,
  write: (s: string) => void,
  json: boolean,
): Promise<number> {
  const handle = await startDevServer(filePath, opts);
  if (json) {
    write(
      JSON.stringify({
        ok: true,
        command: "dev",
        url: handle.url,
        baseUrl: handle.baseUrl,
        port: handle.port,
        file: handle.file,
      }),
    );
  } else {
    write(`Wisp Studio live on ${handle.url}`);
    write(`Watching ${handle.file} (press Ctrl+C to stop)`);
  }

  await new Promise<void>((resolveStop) => {
    const shutdown = () => {
      process.off("SIGINT", shutdown);
      process.off("SIGTERM", shutdown);
      void handle.close().finally(resolveStop);
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  });

  return 0;
}
