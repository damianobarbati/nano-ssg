import type { IncomingMessage, ServerResponse } from "node:http";

import { compileRedirects, negotiatesLanguage } from "../routing/redirects.ts";

export type RuntimeOptions = {
  locales?: string[];
  publicEnv?: string[];
  redirects?: {
    source: string;
    destination: string;
    status?: 301 | 302 | 303 | 307 | 308;
  }[];
};

type RuntimeInput = {
  options: RuntimeOptions;
  values: Record<string, string | undefined>;
  base?: string;
  homeLocales?: () => string[] | Promise<string[]>;
};

export const validateRedirects = ({ locales = [], redirects = [] }: RuntimeOptions) => {
  if (!locales.length && redirects.some(negotiatesLanguage))
    throw new Error("Automatic :lang redirects require configured locales.");
};

export const fotoneFlags = ({ locales, publicEnv = [], redirects = [] }: RuntimeOptions) => {
  const flags: string[] = [];

  if (locales?.length) flags.push("--langs", locales.join(","));

  if (publicEnv.length) flags.push("--public-env", publicEnv.join(","));

  for (const { source, destination, status = 302 } of redirects)
    flags.push("--redirect", `${source}=${destination}=${status}`);

  return flags;
};

const language = ({ header, locales }: { header: string | undefined; locales: string[] }) => {
  const preferences = (header ?? "")
    .split(",")
    .flatMap((part) => {
      const match = /^([a-z]{1,8}(?:-[a-z0-9]{1,8})*)(?:[ \t]*;[ \t]*q=(0(?:\.[0-9]{0,3})?|1(?:\.0{0,3})?))?$/.exec(
        part.trim().toLowerCase(),
      );

      if (!match) return [];

      const [, tag, weight] = match;
      const quality = weight === undefined ? 1 : Number(weight);
      if (quality === 0) return [];

      return [{ tag, quality }];
    })
    .sort((left, right) => right.quality - left.quality);

  for (const { tag } of preferences) {
    let candidate = tag;

    while (candidate) {
      const match = locales.find((locale) => locale.toLowerCase() === candidate);
      if (match) return match;

      const separator = candidate.lastIndexOf("-");

      candidate = separator < 0 ? "" : candidate.slice(0, separator);
    }
  }

  return locales[0];
};

export const withinBase = ({ pathname, base }: { pathname: string; base: string }) => {
  const prefix = base === "./" ? "" : base.replace(/\/$/, "");
  if (pathname === prefix) return "/";

  if (!pathname.startsWith(`${prefix}/`)) return;

  const result = pathname.slice(prefix.length);
  return result;
};

const withQuery = (location: string, search: string) => {
  if (!search) return location;

  const hash = location.indexOf("#");
  const end = hash < 0 ? location.length : hash;
  const target = location.slice(0, end);
  const separator = target.includes("?") ? "&" : "?";
  const result = target + separator + search.slice(1) + location.slice(end);
  return result;
};

export const runtimeMiddleware = ({ options, values, base = "/", homeLocales }: RuntimeInput) => {
  const { locales = [], publicEnv = [], redirects = [] } = options;

  validateRedirects(options);

  const resolveRedirect = compileRedirects({ redirects, locales });

  const variables: [string, string][] = [];

  for (const name of publicEnv) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`Invalid environment variable name: ${name}.`);

    const value = values[name];
    if (value === undefined) throw new Error(`Missing environment variable: ${name}.`);

    variables.push([name, value]);
  }

  const payload = JSON.stringify(Object.fromEntries(variables));
  const prefix = base === "./" ? "" : base.replace(/\/$/, "");

  const middleware = async (request: IncomingMessage, response: ServerResponse, next: (error?: unknown) => void) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const path = withinBase({ pathname: url.pathname, base });

    if (path === undefined) {
      next();
      return;
    }

    const envRequest = path === "/env" && publicEnv.length > 0;
    const header = request.headers["accept-language"];
    let selected: string | undefined;

    const redirect = resolveRedirect(path, () => {
      selected ??= language({ header, locales });
      return selected;
    });

    let candidates: string[] = [];

    if (path === "/" && !redirect && locales.length) {
      try {
        candidates = homeLocales ? await homeLocales() : locales;
      } catch (error) {
        next(error);
        return;
      }
    }

    if (!envRequest && !redirect && !candidates.length) {
      next();
      return;
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }

    if (envRequest) {
      response.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      });

      response.end(request.method === "HEAD" ? undefined : payload);
      return;
    }

    if (redirect && !redirect.negotiate) {
      response.writeHead(redirect.status, { Location: redirect.location }).end();
      return;
    }

    const location = redirect ? redirect.location : `${prefix}/${language({ header, locales: candidates })}`;

    const vary = response.getHeader("Vary");

    const fields =
      vary === undefined
        ? []
        : String(vary)
            .split(",")
            .map((value) => value.trim());

    if (!fields.some((value) => value === "*" || value.toLowerCase() === "accept-language")) {
      fields.push("Accept-Language");
    }

    response
      .writeHead(redirect?.status ?? 302, {
        Location: withQuery(location, url.search),
        Vary: fields.join(", "),
        "Cache-Control": "no-store",
      })
      .end();
  };

  return middleware;
};
