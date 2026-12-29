import { fileURLToPath } from "node:url";
import type { Plugin, ViteDevServer } from "vite";
import type { PageMetadata, Route, Site } from "../routing/routes.ts";
import type { RuntimeOptions } from "../server/runtime.ts";

const routesId = "virtual:ssg/routes";
export const entryId = "virtual:ssg/entry";

type RoutePluginOptions = {
  pagesDir: string;
  preact: boolean;
  site?: Site;
  metadata?: PageMetadata;
  redirects?: RuntimeOptions["redirects"];
  timestamp: string;
  locales: string[];
  renderer?: () => ViteDevServer;
  buildRoutes?: Route[];
};

export const virtualRoutes = (getOptions: () => RoutePluginOptions): Plugin => {
  const compiled = import.meta.url.endsWith(".js");
  const extension = compiled ? "js" : "ts";
  const jsxExtension = compiled ? "js" : "tsx";
  let snapshot: string;

  const result: Plugin = {
    name: "ssg:routes",
    async hotUpdate({ type, modules, file, server }) {
      if (this.environment.name !== "client" || type !== "update" || !snapshot) return;

      const table = server.environments.client.moduleGraph.getModuleById(`\0${routesId}`);
      if (!table || !server.environments.ssr.moduleGraph.getModulesByFile(file)?.size) return;

      const { routes } = (await server.ssrLoadModule(routesId)) as {
        routes: Route[];
      };

      if (JSON.stringify(routes) === snapshot) return;

      return [...modules, table];
    },
    resolveId(id) {
      if (id === "virtual:ssg/render-body") {
        const name = getOptions().preact ? "preactDocument" : "reactDocument";
        return fileURLToPath(new URL(`../server/${name}.${extension}`, import.meta.url));
      }

      if (id === "virtual:ssg/client")
        return fileURLToPath(
          new URL(
            getOptions().preact ? `../preactClient.${extension}` : `../reactClient.${jsxExtension}`,
            import.meta.url,
          ),
        );

      if (id === "virtual:ssg/router")
        return fileURLToPath(
          new URL(`../router/${getOptions().preact ? "preactRouter" : "reactRouter"}.${extension}`, import.meta.url),
        );

      if (id === "virtual:ssg/layout") return "\0virtual:ssg/layout";

      if (id === entryId) return fileURLToPath(new URL(`../server/render.${extension}`, import.meta.url));

      if (id === routesId) return `\0${id}`;
    },
    async load(id) {
      if (id === "\0virtual:ssg/layout") {
        const result = `
          const modules = import.meta.glob('/index.tsx', { eager: true });
          const entry = modules['/index.tsx'];
          export const Layout = entry && (entry.default ?? entry.Layout);
          if (entry && !Layout) throw new Error('Expected a default export or a named Layout export in /index.tsx.');
        `;

        return result;
      }

      if (id === `\0${routesId}`) {
        const { pagesDir, locales, buildRoutes, renderer, site, metadata, timestamp, redirects, preact } = getOptions();

        const helper = fileURLToPath(new URL(`../routing/routes.${extension}`, import.meta.url));

        const pageGlob = JSON.stringify(`/${pagesDir}/**/*.page.tsx`);
        let table: string;

        if (this.environment.name === "client" && buildRoutes) {
          table = `export const routes = ${JSON.stringify(buildRoutes)};`;
        } else if (this.environment.name === "client" && renderer) {
          const server = renderer();

          const { routes } = (await server.ssrLoadModule(routesId)) as {
            routes: Route[];
          };

          const module = server.environments.ssr.moduleGraph.getModuleById(`\0${routesId}`);

          for (const dependency of module?.importedModules ?? []) {
            if (dependency.file) this.addWatchFile(dependency.file);
          }

          snapshot = JSON.stringify(routes);

          const refresh = preact
            ? ""
            : `
            const previous = window.__getReactRefreshIgnoredExports;
            window.__getReactRefreshIgnoredExports = (context) => {
              const ignored = previous?.(context) ?? [];
              return context.id.endsWith('.page.tsx') ? [...ignored, 'route'] : ignored;
            };
          `;

          table = `${refresh}\nexport const routes = ${snapshot};`;
        } else {
          table = `
          const modules = import.meta.glob(${pageGlob}, { eager: true });
          const options = Object.fromEntries(Object.entries(modules).map(([path, module]) => [path, module.route]));
          const discovered = discoverRoutes({ pages: Object.keys(pages), pagesDir: ${JSON.stringify(pagesDir)}, options, locales, site, metadata: ${JSON.stringify(metadata)}, timestamp: ${JSON.stringify(timestamp)} });
          export const routes = finalizeRoutes({routes: discovered, locales, redirects: ${JSON.stringify(redirects ?? [])}});
        `;
        }

        const result = `
        import { discoverRoutes, finalizeRoutes, findRoute } from ${JSON.stringify(`/@fs/${helper}`)};
        export const pages = import.meta.glob(${pageGlob});
        const locales = ${JSON.stringify(locales)};
        export const site = ${JSON.stringify(site)};
        ${table}
        export const routeFor = (pathname) => findRoute({ pathname, routes, locales });
      `;

        return result;
      }
    },
  };

  return result;
};
