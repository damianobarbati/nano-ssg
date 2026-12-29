import { createReadStream, statSync } from "node:fs";
import type { OutgoingHttpHeaders, ServerResponse } from "node:http";
import { extname, isAbsolute, relative, resolve, sep } from "node:path";
import type { Connect } from "vite";
import { parseRange } from "./range.ts";
import { withinBase } from "./runtime.ts";

const contentTypes: Record<string, string> = {
  ".avif": "image/avif",
  ".bin": "application/octet-stream",
  ".bmp": "image/bmp",
  ".eot": "application/vnd.ms-fontobject",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".m4a": "audio/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".oga": "audio/ogg",
  ".ogg": "audio/ogg",
  ".ogv": "video/ogg",
  ".opus": "audio/ogg",
  ".otf": "font/otf",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".vtt": "text/vtt; charset=utf-8",
  ".wasm": "application/wasm",
  ".wav": "audio/wav",
  ".webm": "video/webm",
  ".webmanifest": "application/manifest+json",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".xml": "application/xml; charset=utf-8",
  ".zip": "application/zip",
};

const transformExtensions = new Set([
  ".cjs",
  ".css",
  ".cts",
  ".htm",
  ".html",
  ".js",
  ".json",
  ".jsx",
  ".map",
  ".mjs",
  ".mts",
  ".ts",
  ".tsx",
]);

const transformParams = ["import", "url", "raw", "inline", "direct", "worker", "html-proxy"];

const contentType = (path: string) => {
  const result = contentTypes[extname(path).toLowerCase()];
  const fallback = "application/octet-stream";
  return result ?? fallback;
};

const isWithin = ({ directory, path }: { directory: string; path: string }) => {
  const local = relative(directory, path);

  const result = local !== "" && !isAbsolute(local) && local !== ".." && !local.startsWith(`..${sep}`);
  return result;
};

const resolveAssetFile = ({ pathname, root, publicDir }: { pathname: string; root: string; publicDir: string }) => {
  let decoded: string;

  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return;
  }

  if (decoded.includes("\0")) return;

  const directories = publicDir ? [publicDir, root] : [root];

  for (const directory of directories) {
    const path = resolve(directory, `.${decoded}`);
    if (!isWithin({ directory, path })) continue;

    if (statSync(path, { throwIfNoEntry: false })?.isFile()) return path;
  }
};

export const rangeMiddleware = ({
  base,
  root,
  publicDir,
  headers,
}: {
  base: string;
  root: string;
  publicDir: string;
  headers: OutgoingHttpHeaders | undefined;
}) => {
  const middleware = (request: Connect.IncomingMessage, response: ServerResponse, next: Connect.NextFunction) => {
    const header = request.headers.range;
    if (header === undefined) return next();

    if (request.method !== "GET" && request.method !== "HEAD") return next();

    const url = new URL(request.url ?? "/", "http://localhost");
    const path = withinBase({ pathname: url.pathname, base });
    if (path === undefined) return next();

    if (path.startsWith("/@") || path.startsWith("/__vite")) return next();

    if (transformParams.some((name) => url.searchParams.has(name))) return next();

    if (transformExtensions.has(extname(path).toLowerCase())) return next();

    const file = resolveAssetFile({ pathname: path, root, publicDir });
    if (file === undefined) return next();

    const stat = statSync(file, { throwIfNoEntry: false });
    if (stat === undefined || !stat.isFile()) return next();

    const etag = `W/"${stat.size}-${stat.mtime.getTime()}"`;

    if (request.headers["if-none-match"] === etag) {
      response.writeHead(304).end();
      return;
    }

    const ifRange = request.headers["if-range"];
    if (ifRange !== undefined && ifRange !== etag) return next();

    const range = parseRange({ header, size: stat.size });
    if (range === "ignore") return next();

    if (range === "invalid") {
      response
        .writeHead(416, {
          "Accept-Ranges": "bytes",
          "Content-Range": `bytes */${stat.size}`,
        })
        .end();

      return;
    }

    const length = range.end - range.start + 1;

    response.writeHead(206, {
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-cache",
      "Content-Length": String(length),
      "Content-Range": `bytes ${range.start}-${range.end}/${stat.size}`,
      "Content-Type": contentType(file),
      ETag: etag,
      "Last-Modified": stat.mtime.toUTCString(),
      ...headers,
    });

    if (request.method === "HEAD") {
      response.end();
      return;
    }

    const stream = createReadStream(file, {
      start: range.start,
      end: range.end,
    });

    stream.on("error", () => response.destroy());
    stream.pipe(response);
  };

  return middleware;
};
