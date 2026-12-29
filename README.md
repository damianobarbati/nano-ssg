# nano-ssg

nano-ssg prerenders React and Preact pages to static HTML at build time with Vite. It generates SEO metadata, localized
alternate links, Open Graph previews, `robots.txt`, a sitemap, and optional `llms.txt` links.

## Quick start

In an existing Vite 8 React app, install nano-ssg.

```sh
npm add -D nano-ssg react react-dom
```

Use the React preset in `vite.config.ts`.

```ts
export { default } from "nano-ssg/react";
```

For Preact, install nano-ssg and Preact 11.

```sh
npm add -D nano-ssg preact@11
```

Use the Preact preset in `vite.config.ts`.

```ts
export { default } from "nano-ssg/preact";
```

Create `src/views/Home.page.tsx`.

```tsx
export const route = {
  title: "Welcome to nano-ssg",
  description: "Your first page prerendered with nano-ssg.",
};

export const Page = () => (
  <main>
    <h1>{route.title}</h1>
    <p>{route.description}</p>
  </main>
);
```

Run `npx vite` to start the development server with hot reload. Open <http://localhost:3000/>.

Stop the development server before serving the production build on the same port.

```sh
npx vite build
npx -y fotone --port 3000 ./dist
```

nano-ssg generates `dist/index.html`.  
Open <http://localhost:3000/> to see the production page.

## How routing works

The plugin discovers `*.page.tsx` files under the Vite root.  
In the quick start, the Vite root is `src/`. Each folder adds a URL segment.  
Names use kebab case in URLs. Use folders for nesting.

| File under `src/views/` | URL           | File under `dist/` |
| ----------------------- | ------------- | ------------------ |
| `Home.page.tsx`         | `/`           | `index.html`       |
| `SignIn.page.tsx`       | `/sign-in`    | `sign-in.html`     |
| `docs/Home.page.tsx`    | `/docs`       | `docs.html`        |
| `docs/Setup.page.tsx`   | `/docs/setup` | `docs/setup.html`  |
| `NotFound.page.tsx`     | Unmatched URL | `404.html`         |

Every page must export `Page`.  
The optional `route` export controls metadata, URLs, and rendering.
Import `PageProps`, `PageRoute`, and navigation helpers from `virtual:ssg/router`.  
If your app has a separate TypeScript project for browser code, add `nano-ssg/types` to its `compilerOptions.types`.

Use `entries[].path` when the final URLs are already known. For URLs that share a pattern, set `pattern` and
pass the segment values in `entries[].params`. A trailing `?` marks an optional segment, as in `/docs/:slug?`.

## Project files

```text
vite.config.ts
nano-ssg.config.ts    Optional site and runtime settings
src/                  Vite root in the quick start
  views/              Page components
  index.tsx           Optional shared layout
  index.html          Optional HTML template
```

Export the layout as the default component from `index.tsx`. It receives `children` and the current `pathname`. A named
`Layout` export also works. The default export takes precedence.

To customize the HTML, place `<!--route-metadata-->` in the head and `<!--route-ssg-->` inside `#root`, each exactly
once. Link global styles in the head. Include `<script type="module">import 'virtual:ssg/client';</script>` for
hydration. Omit the script for a static-only site.

## Navigation and rendering

nano-ssg exports `Link` and `NavLink` from `virtual:ssg/router` for both React and Preact.

```tsx
import { Link, NavLink } from "virtual:ssg/router";
```

Both components take an `href`. An exact pathname match gives `NavLink` the attribute `aria-current="page"`.
Use `navigate(href)` in event handlers, `Redirect` for a component redirect, and `usePathname()` or `useSearch()` to
read the current URL. The page receives `pathname`, `params`, and `metadata`. Use `routeFor(pathname)` for a lookup and
`virtual:ssg/routes` for the full route table.

Set `route.render` to `'client'` for a page that renders in the browser. A custom browser entry can hydrate with
`<Router ssrPath={window.location.pathname} />` or mount an empty shell with `<Router />`. Advanced integrations can
use `await preloadPage(window.location.pathname)` from `virtual:ssg/router` before hydrating a custom Preact entry. You
can also
supply custom routes or rendering in `entry-server.tsx` beside the Vite config.

## Configuration

Place `nano-ssg.config.ts` beside `vite.config.ts`, or in the Vite root when there is no Vite config file. Options
passed to `ssg()` override the matching top-level settings.

```ts
import type { SsgOptions } from "nano-ssg";

export default {
  site: { name: "Example", url: "https://example.com" },
  locales: ["en", "it"],
  metadata: {
    og_image: "/images/docs.webp",
  },
} satisfies SsgOptions;
```

- `site` supplies the public site URL and enables sitemap generation. Global `metadata` sets defaults.
  Flat fields on `route` override those defaults, and fields in `entries` override page values.
  Place the example image at `src/public/images/docs.webp` when using the Vite preset.
- `publicEnv` lists environment variables that anyone can read as JSON at `/env` in development and preview. Each listed
  variable must have a value. Production hosting must provide the endpoint if your app uses it.
- Global `locales` lists supported languages. Set a `route.locales` array to generate localized URLs for that page.
  An explicit localized path must include its prefix and `route_locale`. Give translations the same `content_id` for
  alternate links.
- `redirects` accepts entries such as `{ from: '/old', to: '/new', status: 301 }`. Development and preview serve these
  redirects. The build records them in `routes.json` for your production server.
- `llms_links` adds links to `llms.txt`. Set `group` on each link to choose its section heading. Link titles and
  descriptions default to the resolved page title and description.
- `llms_content` adds the page text to `llms-full.txt` so AI assistants can read the content. Set `group` on the page
  or on its first `llms_links` entry. The build extracts the text from the rendered HTML. `llms_links` and
  `llms_content` are independent. `llms-full.txt` exists only when at least one page sets `llms_content`.

To control the extracted text, export `LlmContent` from the page file. It receives the page props and returns Markdown:

```tsx
export const LlmContent = ({ metadata }: PageProps) => `# ${metadata?.title}\n\nInstall the library with npm.`;
```

## Localized page

With the `nano-ssg.config.ts` above, add the following `src/views/docs/Setup.page.tsx`.
The build writes `/en/docs/setup` and `/it/docs/installazione`. Both URLs use the same Open Graph image and appear
in the root `llms.txt` under their own section headings.

```tsx
import type { PageProps, PageRoute } from "virtual:ssg/router";

export const route = {
  content_id: "docs-setup",
  pattern: "/docs/:slug",
  locales: ["en", "it"],
  entries: [
    {
      route_locale: "en",
      params: { slug: "setup" },
      title: "Setup",
      description: "Set up nano-ssg.",
      llms_links: [{ group: "Documentation" }],
    },
    {
      route_locale: "it",
      params: { slug: "installazione" },
      title: "Installazione",
      description: "Configura nano-ssg.",
      llms_links: [{ group: "Documentazione" }],
    },
  ],
} satisfies PageRoute;

export const Page = ({ metadata = {} }: PageProps) => (
  <main>
    <h1>{metadata.title}</h1>
    <p>{metadata.description}</p>
  </main>
);
```

Use `params.lang` to select translated strings from your app's dictionary when a page has more text. Use
`resolve_metadata({ params })` on `route` to compute flat metadata fields for each generated URL.

## Vite preset

To use the shared preset, put `export { default } from 'nano-ssg/react';` in `vite.config.ts`. It sets the Vite root to
`src`, writes to `dist`, loads environment files from the workspace root, and serves on port 3000 on all interfaces with
all hostnames allowed. It enables Tailwind CSS, Brotli compression, and a bundle report at
`.report/bundle.html` in the workspace root.

For Preact, use `export { default } from 'nano-ssg/preact';` with the Preact dependencies listed above. Both presets
insert the rendered HTML into the template during development and production builds. The React preset also enables React
Compiler.

## Extend the Vite preset

You can extend the exported plugin as you need:

```ts
import xyzPlugin from "@vitejs/xyz-plugin";
import preset from "nano-ssg/react";
import { mergeConfig } from "vite";

export default mergeConfig(preset, {
  plugins: [xyzPlugin()],
});
```

## Development

Use pnpm 12.31.0 from the repository root.

| Command           | Purpose                           |
| ----------------- | --------------------------------- |
| `pnpm install`    | Install workspace dependencies.   |
| `pnpm dev`        | Start development.                |
| `pnpm build`      | Build all packages.               |
| `pnpm lint`       | Apply safe fixes and check types. |
| `pnpm test`       | Run the test suites.              |
| `pnpm bump patch` | Increment the patch version.      |
| `pnpm bump minor` | Increment the minor version.      |
| `pnpm bump major` | Increment the major version.      |
| `pnpm release`    | Publish to npm in GitHub Actions. |

Run `pnpm build` before the first check. CI fails if lint changes tracked files.

## Release

1. Start with a clean working tree. Run one `pnpm bump` command and check that the root and public package versions match.
2. Commit the changes and merge them into `main`.
3. On the merged commit, create and push the matching tag.

```sh
tag="v$(node -p 'JSON.parse(process.getBuiltinModule("fs").readFileSync("package.json")).version')"
git tag "$tag"
git push origin "$tag"
```

GitHub Actions runs `test`, checks the tag and runs `pnpm release`.
Set the repository secret `NPM_TOKEN` and set `NPM_PACKAGE_MANIFEST` to `packages/nano-ssg/package.json`.
