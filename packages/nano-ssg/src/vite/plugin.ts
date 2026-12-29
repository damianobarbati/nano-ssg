import { statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ComponentType, ReactNode } from "react";

import {
  type Connect,
  createServer,
  loadConfigFromFile,
  loadEnv,
  normalizePath,
  type Plugin,
  type PluginOption,
  type ResolvedConfig,
  searchForWorkspaceRoot,
  type UserConfig,
  type ViteDevServer,
} from "vite";

import {
  finalizeRoutes,
  findRoute,
  localizedHomeLocales,
  type PageMetadata,
  type Route,
  routeFile,
  validateLocales,
} from "../routing/routes.ts";

import type { Rendered, Site } from "../server/files.ts";
import { imageDimensions } from "../server/imageDimensions.ts";
import { htmlToMarkdown } from "../server/markdown.ts";
import { rangeMiddleware } from "../server/rangeMiddleware.ts";
import { enrichRobots, readRobots } from "../server/robots.ts";

import { type RuntimeOptions, runtimeMiddleware, validateRedirects, withinBase } from "../server/runtime.ts";

import { entryId, virtualRoutes } from "./virtualRoutes.ts";

type Awaitable<T> = T | Promise<T>;

type Entry = {
  routes: Route[];
  Layout?: ComponentType<{ pathname: string; children: ReactNode }>;
  render: (route: Route, Layout?: Entry["Layout"]) => Awaitable<Rendered>;
  routeRobots?: (route: Route) => Awaitable<Route["robots"]>;
};

export type SsgOptions = RuntimeOptions & {
  site?: Site;
  pagesDir?: string;
  metadata?: PageMetadata;
};

const loadFiles = async (server: ViteDevServer) => {
  const extension = import.meta.url.endsWith(".js") ? "js" : "ts";

  const path = fileURLToPath(new URL(`../server/files.${extension}`, import.meta.url));

  const result = (await server.ssrLoadModule(`/@fs/${path}`)) as typeof import("../server/files.ts");
  return result;
};

const htmlType = "text/html; charset=utf-8";

type LoadEntryInput = {
  server: ViteDevServer;
  entry?: string;
  runtime: RuntimeOptions;
};

const loadEntry = async ({ server, entry, runtime }: LoadEntryInput) => {
  const project: Partial<Entry> = entry ? await server.ssrLoadModule(entry) : {};

  const defaults = project.routes && project.render ? undefined : ((await server.ssrLoadModule(entryId)) as Entry);

  const app = { ...defaults, ...project } as Entry;

  const routes = project.routes
    ? finalizeRoutes({
        routes: project.routes,
        locales: runtime.locales ?? [],
        redirects: runtime.redirects,
      })
    : app.routes;

  const routeRobots = project.routeRobots;
  const projectRoot = await server.ssrLoadModule("virtual:ssg/layout");
  const Layout = projectRoot.Layout ?? app.Layout;

  const result = { ...app, routes, routeRobots, Layout };
  return result;
};

const renderPage = async ({ app, route }: { app: Entry; route: Route }) => {
  const rendered = await app.render(route, app.Layout);
  const result = route.render === "client" ? { head: rendered.head } : rendered;
  return result;
};

const llmsMarkdown = async ({ rendered }: { rendered: Rendered }) => {
  if (rendered.llmsContent) return rendered.llmsContent;

  if (!rendered.body) return "";

  const result = htmlToMarkdown(rendered.body);
  return result;
};

const llmsContent = async ({ app, path }: { app: Entry; path: string }) => {
  const content = new Map<string, string>();

  if (path !== "/llms-full.txt") return content;

  for (const route of app.routes) {
    if (!route.metadata?.llmsContent) continue;

    const rendered = await renderPage({ app, route });

    content.set(route.pathname, await llmsMarkdown({ rendered }));
  }

  return content;
};

const robotsFile = async ({ app, source, site, base }: { app: Entry; source: string; site?: Site; base: string }) => {
  const mount = base === "./" ? "" : base.replace(/\/$/, "");
  const paths: string[] = [];

  for (const route of app.routes) {
    if (route.status) continue;

    const rule = route.robots ?? (app.routeRobots ? await app.routeRobots(route) : undefined);
    if (rule === "disallow") paths.push(`${mount}${route.pathname}`);
  }

  const sitemap = site ? new URL("/sitemap.xml", site.url).href : undefined;
  const result = enrichRobots({ source, paths, sitemap });
  return result;
};

const htmlRequestPath = ({ request, pathname }: { request: Connect.IncomingMessage; pathname: string }) => {
  const accept = request.headers.accept;

  const acceptsHtml =
    (request.method === "GET" || request.method === "HEAD") &&
    (!accept || accept.includes("text/html") || accept.includes("*/*")) &&
    !pathname.startsWith("/@") &&
    !pathname.startsWith("/__vite") &&
    (!extname(pathname) || pathname.endsWith(".html"));

  if (!acceptsHtml) return;

  if (pathname === "/index.html") return "/";

  const result = pathname.replace(/\/+$/, "") || "/";
  return result;
};

const readOptions = async (config: ResolvedConfig, path: string, overrides: SsgOptions) => {
  let file: SsgOptions = {};

  config.configFileDependencies.push(path);

  if (statSync(path, { throwIfNoEntry: false })) {
    try {
      const loaded = await loadConfigFromFile(config, path, config.root, config.logLevel, config.logger);
      if (!loaded) throw new Error("Missing configuration.");

      file = loaded.config as SsgOptions;

      for (const dependency of loaded.dependencies) {
        const absolute = normalizePath(resolve(dependency));
        if (!config.configFileDependencies.includes(absolute)) config.configFileDependencies.push(absolute);
      }
    } catch (cause) {
      throw new Error(`Cannot read ${path}: ${cause instanceof Error ? cause.message : cause}`, { cause });
    }
  }

  const { locales = [], publicEnv = [], redirects = [], pagesDir = "views", ...options } = { ...file, ...overrides };

  if ("layout" in options)
    throw new Error("Export the layout as default from index.tsx in the Vite root and remove the layout option.");

  if ("env" in options) throw new Error("Replace env with publicEnv in the SSG configuration.");

  if (!Array.isArray(publicEnv) || publicEnv.some((name) => typeof name !== "string"))
    throw new Error("publicEnv requires an array of strings.");

  validateLocales(locales);
  validateRedirects({ locales, redirects });

  if ("pages" in options)
    throw new Error("Remove the pages option. SSG discovers *.page.tsx files under views/ in the Vite root.");

  if (typeof pagesDir !== "string" || !/^[\p{L}\p{N}_-]+(?:\/[\p{L}\p{N}_-]+)*$/u.test(pagesDir))
    throw new Error(
      "pagesDir must be a directory path relative to the Vite root, without leading or trailing slashes.",
    );

  const site = options.site;
  const metadata = { ...file.metadata, ...overrides.metadata };

  if (site && !metadata.og_image && config.publicDir) {
    const logo = statSync(resolve(config.publicDir, "logo.png"), {
      throwIfNoEntry: false,
    });

    if (logo?.isFile()) metadata.og_image = new URL("logo.png", new URL(config.base, site.url)).href;
  }

  const result = {
    ...options,
    pagesDir,
    metadata,
    runtime: { locales, publicEnv, redirects },
  };

  return result;
};

const templatePath = (index: string) => {
  const result = statSync(index, { throwIfNoEntry: false }) ? index : new URL("./template.html", import.meta.url);
  return result;
};

const readTemplate = async ({ index }: { index: string }) => {
  const source = templatePath(index);
  const html = await readFile(source, "utf8");
  const stylesheet = resolve(dirname(index), "index.css");
  const stats = statSync(stylesheet, { throwIfNoEntry: false });

  if (source === index || !stats || !stats.isFile()) {
    return html;
  }

  const result = html.replace("</head>", '<link rel="stylesheet" href="/index.css">\n  </head>');
  return result;
};

const collectRendererPlugins = async (options: PluginOption[], ssgPlugins: Plugin[]) => {
  const plugins: Plugin[] = [];

  for (const option of options) {
    const value = await option;

    if (Array.isArray(value)) {
      plugins.push(...(await collectRendererPlugins(value, ssgPlugins)));
    } else if (value && !ssgPlugins.includes(value)) {
      plugins.push(value);
    }
  }

  return plugins;
};

export const createSsg = (overrides: SsgOptions, framework?: "react" | "preact"): Plugin[] => {
  const timestamp = new Date().toISOString();
  let preact = false;
  let rendererConfig: Pick<UserConfig, "ssr" | "environments">;
  let options: Awaited<ReturnType<typeof readOptions>>;
  let indexPath: string;
  let entry: string | undefined;
  let publicDir = "";
  let renderer: ViteDevServer;
  let buildEntry: Entry;
  let rendererPlugins: Plugin[] = [];

  const plugin: Plugin = {
    name: "ssg",
    enforce: "post",
    async config(config, { command }) {
      if (command === "build") rendererPlugins = await collectRendererPlugins(config.plugins ?? [], result);

      rendererConfig = {
        ssr: config.ssr,
        environments: { ssr: config.environments?.ssr ?? {} },
      };

      const aliases = config.resolve?.alias ?? {};

      const preactAlias = Array.isArray(aliases)
        ? aliases.some(({ find, replacement }) => find === "react" && replacement === "preact/compat")
        : "react" in aliases && aliases.react === "preact/compat";

      preact = framework ? framework === "preact" : preactAlias;

      const resolution = {
        dedupe: preact ? ["preact"] : ["react", "react-dom"],
      };

      if (command !== "serve") return { resolve: resolution };

      const allow = [fileURLToPath(new URL("../", import.meta.url))];

      if (!config.server?.fs?.allow) allow.push(searchForWorkspaceRoot(resolve(config.root ?? ".")));

      const result2 = {
        resolve: resolution,
        optimizeDeps: {
          include: [preact ? "preact/compat/client" : "react-dom/client"],
        },
        server: { fs: { allow } },
      };

      return result2;
    },
    async configResolved(config) {
      if (config.command === "build") {
        const active = new Set(config.plugins);

        rendererPlugins = rendererPlugins
          .filter((plugin) => active.has(plugin))
          .map((plugin) => ({ ...plugin, apply: undefined }));
      }

      const directory = config.configFile ? dirname(config.configFile) : config.root;

      const settingsPath = normalizePath(resolve(directory, "nano-ssg.ts"));

      indexPath = normalizePath(resolve(config.root, "index.html"));
      options = await readOptions(config, settingsPath, overrides);

      const entries = [`${options.pagesDir}/**/*.page.tsx`];

      if (statSync(resolve(config.root, "index.tsx"), { throwIfNoEntry: false })) entries.push("index.tsx");

      if (
        config.command === "serve" &&
        !config.environments.client.optimizeDeps.entries &&
        !config.build.rolldownOptions.input
      ) {
        const clientEntries = [...entries];

        if (statSync(indexPath, { throwIfNoEntry: false })) clientEntries.push("index.html");

        config.environments.client.optimizeDeps.entries = clientEntries;
      }

      const ssrEnvironment = config.environments.ssr;

      if (
        preact &&
        ssrEnvironment &&
        ssrEnvironment.optimizeDeps.noDiscovery === false &&
        !ssrEnvironment.optimizeDeps.entries
      ) {
        ssrEnvironment.optimizeDeps.entries = entries;

        rendererConfig = {
          ...rendererConfig,
          environments: {
            ssr: {
              ...rendererConfig.environments?.ssr,
              optimizeDeps: {
                ...rendererConfig.environments?.ssr?.optimizeDeps,
                entries,
              },
            },
          },
        };
      }

      const path = resolve(directory, "entry-server.tsx");
      const file = statSync(path, { throwIfNoEntry: false });

      entry = file ? `/@fs/${path}` : undefined;
      publicDir = config.publicDir;
    },
    applyToEnvironment(environment) {
      return environment.name === "client";
    },
    async buildStart() {
      if (this.environment.config.command !== "build") return;

      const { base, root, mode, resolve: resolution } = this.environment.config;

      const {
        site,
        metadata,
        runtime: { locales, redirects },
      } = options;

      renderer = await createServer({
        configFile: false,
        ...rendererConfig,
        root,
        mode,
        base,
        resolve: { alias: resolution.alias, dedupe: resolution.dedupe },
        oxc: {
          jsx: {
            runtime: "automatic",
            importSource: preact ? "preact" : "react",
          },
        },
        appType: "custom",
        server: { middlewareMode: true, watch: null, ws: false },
        optimizeDeps: { noDiscovery: true, include: [] },
        plugins: [
          {
            name: "ssg:skip-global-css",
            enforce: "pre",
            load(id) {
              if (id.endsWith(".css") && !id.endsWith(".module.css") && !id.includes("?")) return "";
            },
          },
          virtualRoutes(() => ({
            pagesDir: options.pagesDir,
            preact,
            locales,
            site,
            metadata,
            timestamp,
            redirects,
          })),
          ...rendererPlugins,
        ],
      });

      buildEntry = await loadEntry({
        server: renderer,
        entry,
        runtime: options.runtime,
      });

      const imageSizes = new Map<string, Awaited<ReturnType<typeof imageDimensions>>>();

      for (const route of buildEntry.routes) {
        const graph = route.metadata?.openGraph;

        if (site && publicDir && graph?.image) {
          const image = graph.image;

          if (!imageSizes.has(image))
            imageSizes.set(
              image,
              await imageDimensions({
                image,
                siteUrl: site.url,
                publicDir,
                base,
              }),
            );

          Object.assign(graph, imageSizes.get(image));
        }
      }
    },
    async closeBundle() {
      if (this.environment.config.command === "build" && renderer) await renderer.close();
    },
    async configureServer(server) {
      const { renderDocument, siteFiles } = await loadFiles(server);

      renderer = server;

      const { runtime, site } = options;
      const { locales, publicEnv } = runtime;

      const { base, mode, envDir } = server.config;
      const values = loadEnv(mode, envDir, publicEnv);

      server.middlewares.use(
        rangeMiddleware({
          base,
          root: server.config.root,
          publicDir: server.config.publicDir,
          headers: server.config.server.headers,
        }),
      );

      server.middlewares.use(
        runtimeMiddleware({
          options: runtime,
          values,
          base,
          homeLocales: async () => {
            const app = await loadEntry({ server, entry, runtime });

            const result = localizedHomeLocales({
              routes: app.routes,
              locales,
            });

            return result;
          },
        }),
      );

      server.middlewares.use(async (request, response, next) => {
        const url = new URL(request.url ?? "/", "http://localhost");
        const path = withinBase({ pathname: url.pathname, base });

        if (!path || url.searchParams.has("html-proxy") || path.startsWith("/@") || path.startsWith("/__vite"))
          return next();

        try {
          if (
            (request.method === "GET" || request.method === "HEAD") &&
            ["/routes.json", "/sitemap.xml", "/robots.txt", "/llms.txt", "/llms-full.txt"].includes(path)
          ) {
            const robots = path === "/robots.txt" ? await readRobots(publicDir) : undefined;

            const app = await loadEntry({ server, entry, runtime });

            const content = await llmsContent({
              app,
              path,
            });

            const files = siteFiles({
              routes: app.routes,
              site,
              runtime,
              base,
              content,
            });

            let file = files[path.slice(1)];

            if (path === "/robots.txt")
              file = {
                body: await robotsFile({
                  app,
                  source: robots ?? "",
                  site,
                  base,
                }),
                type: "text/plain",
              };

            if (!file || file.body === undefined) return next();

            response.writeHead(200, {
              "Content-Type": `${file.type}; charset=utf-8`,
            });

            response.end(request.method === "HEAD" ? undefined : file.body);
            return;
          }

          const pathname = htmlRequestPath({ request, pathname: path });
          if (!pathname) return next();

          const app = await loadEntry({ server, entry, runtime });
          const route = findRoute({ pathname, routes: app.routes, locales });

          if (!route || (pathname.endsWith(".html") && route.status === 404 && !pathname.endsWith("/404.html")))
            return next();

          const template = await readTemplate({ index: indexPath });

          const transformed = await server.transformIndexHtml(request.url ?? "/", template);

          const rendered = await renderPage({ app, route });

          const source = renderDocument({
            template: transformed,
            route,
            routes: app.routes,
            rendered,
            site,
          });

          response.writeHead(route.status ?? 200, { "Content-Type": htmlType });
          response.end(request.method === "HEAD" ? undefined : source);
        } catch (error) {
          next(error);
        }
      });
    },
    async configurePreviewServer(server) {
      const { runtime } = options;
      const { locales, publicEnv } = runtime;
      const { base, root, build, mode, envDir } = server.config;
      const values = loadEnv(mode, envDir, publicEnv);
      const outDir = resolve(root, build.outDir);

      const manifest = JSON.parse(await readFile(resolve(outDir, "routes.json"), "utf8")) as {
        routes: {
          pathname: string;
          file: string;
          status: number;
          locale?: string;
        }[];
      };

      server.middlewares.use(
        runtimeMiddleware({
          options: runtime,
          values,
          base,
          homeLocales: () => {
            const result = localizedHomeLocales({
              routes: manifest.routes,
              locales,
            });

            return result;
          },
        }),
      );

      server.middlewares.use(async (request, response, next) => {
        const url = new URL(request.url ?? "/", "http://localhost");
        const path = withinBase({ pathname: url.pathname, base });
        if (!path) return next();

        const pathname = htmlRequestPath({ request, pathname: path });
        if (!pathname) return next();

        const route = findRoute({ pathname, routes: manifest.routes, locales });

        if (!route || (pathname.endsWith(".html") && route.status === 404 && !pathname.endsWith("/404.html")))
          return next();

        if (
          route.status === 404 &&
          statSync(resolve(outDir, "." + pathname, "index.html"), {
            throwIfNoEntry: false,
          })?.isFile()
        )
          return next();

        try {
          const source = await readFile(resolve(outDir, route.file));

          response.writeHead(route.status, { "Content-Type": htmlType });
          response.end(request.method === "HEAD" ? undefined : source);
        } catch (error) {
          next(error);
        }
      });
    },
    generateBundle: {
      order: "post",
      async handler(_output, bundle) {
        const { renderDocument, siteFiles } = await loadFiles(renderer);

        const { runtime, site } = options;
        const index = bundle["index.html"];
        if (index?.type !== "asset") throw new Error("Missing index.html for SSG.");

        const template = Buffer.from(index.source).toString();
        const { base } = this.environment.config;

        const app = buildEntry;

        const content = new Map<string, string>();

        for (const route of app.routes) {
          const rendered = await renderPage({ app, route });

          if (route.metadata?.llmsContent) content.set(route.pathname, await llmsMarkdown({ rendered }));

          const source = renderDocument({
            template,
            route,
            routes: app.routes,
            rendered,
            site,
          });

          if (route.pathname === "/" && !route.status) index.source = source;
          else
            this.emitFile({
              type: "asset",
              fileName: routeFile(route),
              source,
            });
        }

        if (!app.routes.some((route) => route.pathname === "/")) {
          const route: Route = { pathname: "/", params: {}, render: "client" };

          index.source = renderDocument({
            template,
            route,
            routes: app.routes,
            rendered: {},
            site,
          });
        }

        const files = siteFiles({
          routes: app.routes,
          site,
          runtime,
          base,
          content,
        });

        for (const [fileName, { body }] of Object.entries(files)) {
          this.emitFile({ type: "asset", fileName, source: body });
        }

        const robots = await readRobots(publicDir);

        {
          const source = await robotsFile({
            app,
            source: robots ?? "",
            site,
            base,
          });

          this.emitFile({ type: "asset", fileName: "robots.txt", source });
        }
      },
    },
  };

  const result: Plugin[] = [
    {
      name: "ssg:html-entry",
      apply: "build",
      enforce: "pre",
      resolveId(id) {
        if (id === indexPath) return indexPath;
      },
      async load(id) {
        if (id !== indexPath) return;

        const source = templatePath(indexPath);
        if (source === indexPath) return;

        this.addWatchFile(resolve(dirname(indexPath), "index.css"));

        const html = await readTemplate({ index: indexPath });
        return html;
      },
    },
    virtualRoutes(() => ({
      pagesDir: options.pagesDir,
      preact,
      locales: options.runtime.locales,
      redirects: options.runtime.redirects,
      site: options.site,
      metadata: options.metadata,
      timestamp,
      renderer: () => renderer,
      buildRoutes: buildEntry?.routes,
    })),
    plugin,
  ];

  return result;
};
