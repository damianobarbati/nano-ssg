import { resolveMetadata } from "./metadata.ts";
import { compileRedirects } from "./redirects.ts";
export type Params = Record<string, string>;

type JsonValue = string | number | boolean | null | JsonValue[] | JsonObject;
type JsonObject = { [key: string]: JsonValue };

type LlmLink = {
  group: string;
  anchor?: string;
  title?: string;
  description?: string;
};

type LlmContent = {
  group?: string;
  anchor?: string;
  title?: string;
  description?: string;
};

export type PageMetadata = {
  title?: string;
  description?: string;
  favicon?: string;
  canonical?: string;
  last_modified?: string;
  robots_crawl?: boolean;
  robots_index?: boolean;
  robots_follow?: boolean;
  sitemap?: boolean;
  og_type?: string;
  og_image?: string;
  json_ld?: false | JsonObject | JsonObject[];
  language?: string;
  direction?: "ltr" | "rtl";
  content_id?: string;
  llms_links?: false | LlmLink[];
  llms_content?: false | LlmContent;
};

export type Site = {
  url: string;
  name: string;
  summary?: string;
  locale?: string;
  titleTemplate?: string;
};

export type Metadata = {
  documentTitle?: string;
  follow?: boolean;
  sitemap?: boolean;
  openGraph?: { type: string; image?: string; width?: number; height?: number };
  siteName?: string;
  title?: string;
  description?: string;
  favicon?: string;
  canonical?: string;
  indexable?: boolean;
  jsonLd?: JsonObject | JsonObject[];
  lastModified?: string;
  contentId?: string;
  language?: string;
  direction?: "ltr" | "rtl";
  llms?: {
    group: string;
    anchor?: string;
    title?: string;
    description?: string;
  }[];
  llmsContent?: {
    group: string;
    anchor?: string;
    title?: string;
    description?: string;
  };
};

export type Route = {
  pathname: string;
  params: Params;
  locale?: string;
  page?: string;
  status?: 404;
  render?: "client";
  robots?: "disallow";
  metadata?: Metadata;
};

type Entry = PageMetadata & {
  path?: string;
  params?: Params;
  route_locale?: string;
};

export type PageProps = Pick<Route, "pathname" | "params" | "metadata">;

export type PageRoute = PageMetadata & {
  locales?: false | string[];
  render?: "client";
  resolve_metadata?: (route: Route) => PageMetadata;
} & ({ pattern?: never; entries?: Entry[] } | { pattern: string; entries?: (Entry & { path?: never })[] });

type DiscoverRoutesInput = {
  pagesDir?: string;
  site?: Site;
  metadata?: PageMetadata;
  timestamp?: string;
  pages: string[];
  options: Record<string, PageRoute | undefined>;
  locales: string[];
};

const segment = /^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u;
const parameter = /^:([a-zA-Z][a-zA-Z0-9_]*)(\?)?$/;

const kebab = (value: string) => {
  const result = value
    .replace(/([A-Z])([A-Z][a-z])/g, "$1-$2")
    .replace(/([a-z\d])([A-Z])/g, "$1-$2")
    .toLowerCase();

  return result;
};

const renderPattern = ({ pattern, params, source }: { pattern: string; params: Params; source: string }) => {
  if (pattern === "/") return "/";

  if (!pattern.startsWith("/")) throw new Error(`Expected absolute route pattern in ${source}.`);

  const parts = pattern
    .slice(1)
    .split("/")
    .flatMap((part) => {
      const token = parameter.exec(part);
      const value = token ? params[token[1]] : part;
      if (value === undefined && token && token[2]) return [];

      if (!value || !segment.test(value)) throw new Error(`Invalid or missing segment "${part}" in ${source}.`);
      return [encodeURIComponent(value)];
    });

  const result = `/${parts.join("/")}`;
  return result;
};

export const validateLocales = (locales: string[]) => {
  const normalized = new Set<string>();

  for (const locale of locales) {
    let tag: string;

    try {
      [tag] = Intl.getCanonicalLocales(locale);
    } catch {
      throw new Error(`Invalid locale "${locale}".`);
    }

    if (!tag || normalized.has(tag)) throw new Error(`Invalid or duplicate locale "${locale}".`);

    normalized.add(tag);
  }
};

type EntryPathInput = {
  path?: string;
  pattern: string;
  params: Params;
  locale?: string;
  page: string;
};

const entryPath = ({ path, pattern, params, locale, page }: EntryPathInput) => {
  if (path !== undefined) {
    if (locale && path !== `/${locale}` && !path.startsWith(`/${locale}/`)) {
      throw new Error(`Expected locale prefix in "${path}" in ${page}.`);
    }

    return path;
  }

  const pathname = renderPattern({ pattern, params, source: page });
  const hasPrefix = pattern === "/:lang" || pattern.startsWith("/:lang/");

  const result = locale && !hasPrefix ? `/${locale}${pathname === "/" ? "" : pathname}` : pathname;
  return result;
};

type InferredPageRoute = {
  relativeName: string;
  fallback: boolean;
  pattern: string;
};

const inferPageRoute = ({ page, pagesDir }: { page: string; pagesDir: string }): InferredPageRoute => {
  const relativeName = page.slice(pagesDir.length + 2, -".page.tsx".length);
  const parts = relativeName.split("/");
  const filename = parts[parts.length - 1];
  const folders = parts.slice(0, -1);

  if (filename.includes(".")) {
    const names = filename.split(".");

    const suggestion = [...folders, ...names.slice(0, -1).map(kebab), names.at(-1)].join("/");

    throw new Error(`Move ${page} to /${pagesDir}/${suggestion}.page.tsx. Use folders for nested routes.`);
  }

  const fallback = !folders.length && filename === "NotFound";

  if (filename !== "Home") folders.push(fallback ? "404" : filename);

  const pattern = `/${folders.map(kebab).join("/")}`;
  const result = { relativeName, fallback, pattern };
  return result;
};

type ApplyRouteMetadataInput = {
  route: Route;
  settings: PageRoute;
  entry: Entry;
  site?: Site;
  timestamp: string;
  defaultContentId?: string;
  metadata?: PageMetadata;
};

const applyRouteMetadata = ({
  route,
  settings,
  entry,
  site,
  timestamp,
  defaultContentId,
  metadata,
}: ApplyRouteMetadataInput) => {
  const input = {
    ...metadata,
    ...settings,
    ...settings.resolve_metadata?.(route),
    ...entry,
  };

  route.metadata = resolveMetadata(route, input, timestamp, site);

  if (input.robots_crawl === false) route.robots = "disallow";

  if (defaultContentId !== undefined && !route.metadata.contentId) {
    route.metadata.contentId = defaultContentId;
  }
};

export const discoverRoutes = ({
  pages,
  pagesDir = "views",
  metadata,
  options,
  locales,
  site,
  timestamp = new Date().toISOString(),
}: DiscoverRoutesInput): Route[] => {
  validateLocales(locales);

  const routes: Route[] = [];

  for (const page of pages) {
    const inferred = inferPageRoute({ page, pagesDir });
    const settings = options[page] ?? {};
    const pattern = settings.pattern ?? inferred.pattern;
    const entries = settings.entries ?? [{}];

    const pageLocales = settings.locales || [];

    validateLocales(pageLocales);

    for (const locale of pageLocales) {
      if (!locales.includes(locale)) throw new Error(`Unknown locale "${locale}" in ${page}.`);
    }

    for (const entry of entries) {
      if (entry.path !== undefined && settings.pattern !== undefined)
        throw new Error(`Choose a path or pattern in ${page}.`);

      if (entry.route_locale !== undefined && !pageLocales.includes(entry.route_locale))
        throw new Error(`Unknown or disabled locale "${entry.route_locale}" in ${page}.`);

      const languages = entry.route_locale ? [entry.route_locale] : pageLocales;

      if (entry.path !== undefined && languages.length && !entry.route_locale)
        throw new Error(`Specify locale for localized path "${entry.path}" in ${page}.`);

      for (const locale of languages.length ? languages : [undefined]) {
        const params = { ...entry.params };

        if (locale) params.lang = locale;

        const pathname = entryPath({
          path: entry.path,
          pattern,
          params,
          locale,
          page,
        });

        const route: Route = {
          pathname,
          params,
          locale,
          page,
          render: settings.render,
        };

        if (inferred.fallback) route.status = 404;

        applyRouteMetadata({
          route,
          settings,
          entry,
          site,
          metadata,
          timestamp,
          defaultContentId: locale && !settings.entries ? inferred.relativeName : undefined,
        });

        routes.push(route);
      }
    }
  }

  return routes;
};

export const routeFile = (route: Route) => {
  if (route.status === 404) {
    const result = `${route.locale ? `${route.locale}/` : ""}404.html`;
    return result;
  }

  if (route.pathname === "/") return "index.html";

  const result = `${decodeURIComponent(route.pathname.slice(1))}.html`;
  return result;
};

export const validateRoutes = ({ routes, locales }: { routes: Route[]; locales: string[] }) => {
  const paths = new Map<string, Route>();
  const files = new Map<string, Route>();

  for (const route of routes) {
    const { pathname } = route;
    const segments = pathname.slice(1).split("/");

    if (
      !pathname.startsWith("/") ||
      (pathname !== "/" &&
        segments.some((part) => {
          try {
            const decoded = decodeURIComponent(part);
            return !segment.test(decoded) || encodeURIComponent(decoded) !== part;
          } catch {
            return true;
          }
        })) ||
      (route.locale && !locales.includes(route.locale))
    ) {
      throw new Error(`Invalid SSG route "${pathname}" in ${route.page ?? "server entry"}.`);
    }

    const file = routeFile(route);

    if (file === "index.html" && pathname !== "/") {
      throw new Error(`SSG route "${pathname}" conflicts with the root index.html.`);
    }

    const previous = paths.get(pathname) ?? files.get(file);

    if (previous) {
      throw new Error(
        `Duplicate SSG route or output "${pathname}" between ${previous.page ?? previous.pathname} and ${route.page ?? pathname}.`,
      );
    }

    paths.set(pathname, route);
    files.set(file, route);
  }
};

export const finalizeRoutes = ({
  routes: input,
  locales,
  redirects,
}: {
  routes: Route[];
  locales: string[];
  redirects?: { source: string; destination?: string }[];
}) => {
  const redirect = compileRedirects({ redirects, locales });
  const languages = locales.length ? locales : [""];

  const routes = input.filter(({ pathname }) => languages.some((locale) => !redirect(pathname, () => locale)));

  if (!routes.some((route) => route.status === 404)) {
    routes.push({ pathname: "/404", status: 404, params: {} });
  }

  validateRoutes({ routes, locales });
  return routes;
};

export const localizedHomeLocales = ({
  routes,
  locales,
}: {
  routes: { pathname: string; status?: number }[];
  locales: string[];
}) => {
  if (routes.some(({ pathname }) => pathname === "/")) return [];

  const result = locales.filter((locale) =>
    routes.some(({ pathname, status }) => pathname === `/${locale}` && (status === undefined || status === 200)),
  );

  return result;
};

export const findRoute = <T extends { pathname: string; locale?: string; status?: number }>({
  pathname,
  routes,
  locales,
}: {
  pathname: string;
  routes: T[];
  locales: string[];
}) => {
  const exact = routes.find((route) => route.pathname === pathname);
  if (exact) return exact;

  if (pathname.endsWith(".html")) {
    const canonical = pathname === "/index.html" ? "/" : pathname.slice(0, -5);
    const generated = routes.find((route) => route.pathname === canonical);
    if (generated) return generated;
  }

  const locale = pathname.split("/")[1];
  const language = locales.includes(locale) ? locale : locales[0];

  const result =
    routes.find((route) => route.status === 404 && route.locale === language) ??
    routes.find((route) => route.status === 404 && !route.locale);

  return result;
};
