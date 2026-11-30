import { existsSync, readFileSync, realpathSync, watch, type FSWatcher } from "node:fs";
import { readFile, realpath } from "node:fs/promises";
import { once } from "node:events";
import { createServer as createHttpServer } from "node:http";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import type { Plugin, ViteDevServer } from "vite";
import { usage } from "./common.ts";

const CLI_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(CLI_DIR, "..", "..");
const STUDIO_CONFIG = join(REPO_ROOT, "studio", "vite.config.ts");
const STATIC_STUDIO_DIRS = [join(REPO_ROOT, "studio-dist"), join(REPO_ROOT, "dist", "studio-static")];
const STUDIO_TYPES = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".woff2", "font/woff2"],
]);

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

async function startStaticDevServer(absFile: string, host: string, requestedPort: number): Promise<DevServerHandle> {
  const staticDir = STATIC_STUDIO_DIRS.find((dir) => existsSync(join(dir, "studio", "index.html")));
  if (!staticDir) {
    throw usage(
      "This installation is missing the prebuilt Wisp Studio.",
      "Reinstall wisp-anim, or from a checkout run pnpm install and pnpm build:studio.",
    );
  }
  const staticRoot = realpathSync(staticDir);
  const docParam = `__wisp_dev__/${encodeURIComponent(basename(absFile))}`;
  const studioUrl = `/studio/?doc=${encodeURIComponent(docParam)}`;
  const manifest = JSON.stringify({ docs: [docParam], sims: { [docParam]: [] } });
  const server = createHttpServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const head = req.method === "HEAD";
    if (req.method !== "GET" && !head) {
      res.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }
    try {
      const { pathname, search } = new URL(req.url ?? "/", "http://localhost");
      if (pathname === "/" || pathname === "/studio") {
        const location = pathname === "/studio" && search ? `/studio/${search}` : studioUrl;
        res.writeHead(302, { Location: location }).end();
        return;
      }
      if (pathname === "/studio/studio-manifest.json") {
        res.writeHead(200, { "Content-Type": STUDIO_TYPES.get(".json")! }).end(head ? undefined : manifest);
        return;
      }
      if (pathname === `/${docParam}`) {
        const doc = await readFile(absFile);
        res.writeHead(200, { "Content-Type": STUDIO_TYPES.get(".json")! }).end(head ? undefined : doc);
        return;
      }
      const asset = pathname === "/studio/" ? "/studio/index.html" : decodeURIComponent(pathname);
      const candidate = resolve(staticRoot, `.${asset}`);
      if (!isInsideDir(staticRoot, candidate)) {
        res.writeHead(404).end();
        return;
      }
      const file = await realpath(candidate);
      if (!isInsideDir(staticRoot, file)) {
        res.writeHead(404).end();
        return;
      }
      const content = await readFile(file);
      const type = STUDIO_TYPES.get(extname(file)) ?? "application/octet-stream";
      res.writeHead(200, { "Content-Type": type }).end(head ? undefined : content);
    } catch {
      res.writeHead(404).end();
    }
  });
  try {
    await once(server.listen(requestedPort, host), "listening");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
    await once(server.listen(0, host), "listening");
  }
  const { port } = server.address() as AddressInfo;
  const urlHost = host.includes(":") ? `[${host}]` : host;
  const baseUrl = `http://${urlHost}:${port}`;
  return {
    url: baseUrl + studioUrl,
    baseUrl,
    port,
    docParam,
    file: absFile,
    close: () => new Promise<void>((resolveClose, reject) => {
      server.close((error) => error ? reject(error) : resolveClose());
    }),
  };
}

/**
 * Start Wisp Studio focused on `filePath`. The checkout uses Vite's WebSocket
 * and the installed build polls the document URL for updates.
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
  const host = opts.host ?? "127.0.0.1";
  const requestedPort = opts.port ?? 5173;
  if (!existsSync(STUDIO_CONFIG)) {
    return startStaticDevServer(absFile, host, requestedPort);
  }

  let vite: typeof import("vite");
  try {
    vite = await import("vite");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ERR_MODULE_NOT_FOUND" ||
        !(error as Error).message.startsWith("Cannot find package 'vite'")) throw error;
    return startStaticDevServer(absFile, host, requestedPort);
  }
  const realRoot = realpathSync(REPO_ROOT);
  const insideRepo = isInsideDir(realRoot, absFile);
  const docParam = insideRepo
    ? relative(realRoot, absFile).split(sep).join("/")
    : `__wisp_dev__/${basename(absFile)}`;

  const server: ViteDevServer = await vite.createServer({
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
