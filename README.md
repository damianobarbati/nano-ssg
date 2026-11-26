# nano-ssg

Static site generation for React or Preact applications with Vite.

## Quick start

In an existing Vite 8 React app, use this preset in `vite.config.ts`:

```ts
export { default } from 'nano-ssg/react';
```

To switch to Preact, install `preact@11` in the app and change the preset import:

```ts
export { default } from 'nano-ssg/preact';
```

The Preact preset maps React imports to `preact/compat`, which ships with Preact.
Keep existing React imports and TypeScript settings in React-authored apps.
For a new project, install Vite and nano-ssg as development dependencies and install
the runtime for your chosen preset (`react` and `react-dom`, or `preact`).

Create `src/views/docs/Setup.page.tsx`.

```tsx
export const Page = () => (
  <main>
    <h1>Setup</h1>
  </main>
);

export const route = { metadata: { title: 'Setup' } };
```

Run `npx -y vite --port 3000` to serve dev mode with hot reload.     
Run `npx -y vite build && npx -y fotone --port 3000 ./dist` to serve production build.

`nano-ssg` generates `dist/docs/setup.html`.

Open <localhost:3000/docs/setup> to see the result.

## How routing works

The plugin discovers `*.page.tsx` files under the Vite root.  
In the quick start, the Vite root is `src/`. Each folder adds a URL segment.  
Names use kebab case in URLs.  
Use folders for nesting.

| File under `src/views/` | URL           | File under `dist/` |
|-------------------------|---------------|--------------------|
| `Home.page.tsx`         | `/`           | `index.html`       |
| `SignIn.page.tsx`       | `/sign-in`    | `sign-in.html`     |
| `docs/Home.page.tsx`    | `/docs`       | `docs.html`        |
| `docs/Setup.page.tsx`   | `/docs/setup` | `docs/setup.html`  |
| `NotFound.page.tsx`     | Unmatched URL | `404.html`         |

Every page must export `Page`.  
The optional `route` export controls metadata, URLs, and rendering.
Import `PageProps`, `PageRoute`, and navigation helpers from `virtual:ssg/router`.  
If your app has a separate TypeScript project for browser code, add `nano-ssg/types` to its `compilerOptions.types`.

## One page with several URLs

Use `entries[].path` when your content already has final URLs. Each entry can supply its own metadata and parameters.

```tsx
import type { PageProps, PageRoute } from 'virtual:ssg/router';

export const route = {
  entries: [
    { path: '/guides/install', metadata: { title: 'Install' } },
    { path: '/reference/config', metadata: { title: 'Configuration' } },
  ],
} satisfies PageRoute;

export const Page = ({ metadata = {} }: PageProps) => (
  <main>
    <h1>{metadata.title}</h1>
  </main>
);
```

Use `pattern` and `entries[].params` when your content has slugs. This example generates `/docs` and `/docs/setup`.  
A trailing `?` marks an optional parameter.

```ts
import type { PageRoute } from 'virtual:ssg/router';

export const route = {
  pattern: '/docs/:slug?',
  entries: [{ params: {} }, { params: { slug: 'setup' } }],
} satisfies PageRoute;
```

## Project files

```text
vite.config.ts
ssg.config.ts         Optional site and runtime settings
src/                  Vite root in the quick start
  views/              Page components
  index.tsx           Optional shared layout
  index.html          Optional HTML template
  content/excerpts.ts Optional custom excerpt function
```

Export the layout as the default component from `index.tsx`. It receives `children` and the current `pathname`. A named
`Layout` export also works. The default export takes precedence.

To customize the HTML, place `<!--route-metadata-->` in the head and `<!--route-ssg-->` inside `#root`, each exactly
once. Link global styles in the head. Include `<script type="module">import 'virtual:ssg/client';</script>` for
hydration. Omit the script for a static-only site.

## Navigation and rendering

Use `Link` and `NavLink` with an `href`. An exact pathname match gives `NavLink` the attribute `aria-current="page"`.
Use `navigate(href)` in event handlers, `Redirect` for a component redirect, and `usePathname()` or `useSearch()` to
read the current URL. The page receives `pathname`, `params`, and `metadata`. Use `routeFor(pathname)` for a lookup and
`virtual:ssg/routes` for the full route table.

Set `route.render` to `'shell'` for a page that renders in the browser. A custom browser entry can hydrate with
`<Router ssrPath={window.location.pathname} />` or mount an empty shell with `<Router />`. Advanced integrations can
use `await preloadPage(window.location.pathname)` from `virtual:ssg/router` before hydrating a custom Preact entry. You can also
supply custom routes or rendering in `entry-server.tsx` beside the Vite config.

## Configuration

Place `ssg.config.ts` beside `vite.config.ts`, or in the Vite root when there is no Vite config file. Options passed to
`ssg()` override the matching top-level settings.

```ts
import type { SsgOptions } from 'nano-ssg';

export default {
  site: { name: 'Example', url: 'https://example.com' },
  publicEnv: ['PUBLIC_API_URL'],
} satisfies SsgOptions;
```

- `site` supplies metadata defaults and enables sitemap generation. Page metadata overrides site defaults. Entry
  metadata overrides page metadata.
- `publicEnv` lists environment variables that anyone can read as JSON at `/env` in development and preview. Each listed
  variable must have a value. Production hosting must provide the endpoint if your app uses it. The previous option name
  `env` remains supported.
- `locales: ['en', 'it']` expands inferred routes and patterns for each language. An explicit localized entry must
  include both the prefixed path and its locale. Give translations the same `metadata.contentId` for alternate links.
  Set `route.locales: false` to keep a page unprefixed.
- `redirects` accepts entries such as `{ from: '/old', to: '/new', status: 301 }`. Development and preview serve these
  redirects. The build records them in `routes.json` for your production server.
- `route.metadata.llms.content: true` includes a prerendered page in `llms-index.json`. The default excerpt uses the
  first main element or the rendered body. Set `excerpts: '/content/excerpts.ts'` to load a named
  `excerpts({ route, html })` export relative to the Vite root. It returns an array of `{ title, href, text }` records.
  A callback in the config also works.

## Optional Vite preset

To use the shared preset, put `export { default } from 'nano-ssg/react';` in `vite.config.ts`. It sets the Vite root to
`src`, writes to `dist`, loads environment files from the workspace root, and serves on port 3000 on all interfaces with
all hostnames allowed. It enables Tailwind CSS, Brotli compression, and a bundle report at
`.report/bundle.html` in the workspace root.

For Preact, use `export { default } from 'nano-ssg/preact';` with the Preact dependencies listed above. Both presets insert the rendered HTML into the template during development and production builds. The React preset also enables React Compiler.

When upgrading, replace `nano-ssg/config` with `nano-ssg/react` and `nano-ssg/config/preact` with `nano-ssg/preact`.

## Extend the Vite preset

You can extend the default preset as you need:

```ts
import preset from "nano-ssg/preact";
import { mergeConfig } from "vite";

export default mergeConfig(preset, {
  root: import.meta.dirname,
  base: "/nano-ux/",
  build: { outDir: "dist" },
});
```
