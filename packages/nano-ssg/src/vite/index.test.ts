import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout } from "node:timers/promises";
import preact from "@preact/preset-vite";
import react from "@vitejs/plugin-react";
import { build, createServer, type InlineConfig, preview } from "vite";

import { discoverRoutes, finalizeRoutes, validateRoutes } from "../routing/routes.ts";

import { htmlToMarkdown } from "../server/markdown.ts";
import { parseRange } from "../server/range.ts";
import { enrichRobots } from "../server/robots.ts";
import { fotoneFlags } from "../server/runtime.ts";
import { ssg } from "./index.ts";
import preactConfig from "./preactConfig.ts";

test("maps folders to URL segments and Home to the folder index", () => {
  const pages = ["/views/docs/Home.page.tsx", "/views/docs/Setup.page.tsx", "/views/account/Setup.page.tsx"];

  const routes = discoverRoutes({ pages, options: {}, locales: [] });

  assert.deepEqual(
    routes.map(({ pathname }) => pathname),
    ["/docs", "/docs/setup", "/account/setup"],
  );
});

test("rejects dotted filenames with a suggested location", () => {
  assert.throws(
    () =>
      discoverRoutes({
        pages: ["/views/Docs.Setup.page.tsx"],
        options: {},
        locales: [],
      }),
    /views\/docs\/Setup.page.tsx/,
  );
});

test("rejects pages that map to the same URL", () => {
  const pages = ["/views/Docs.page.tsx", "/views/docs/Home.page.tsx"];
  const routes = discoverRoutes({ pages, options: {}, locales: [] });

  assert.throws(() => validateRoutes({ routes, locales: [] }), /Duplicate SSG route/);
});

test("reserves index.html for the root document even without a home page", () => {
  const routes = discoverRoutes({
    pages: ["/views/Index.page.tsx"],
    options: {},
    locales: [],
  });

  assert.throws(() => validateRoutes({ routes, locales: [] }), /conflicts with the root index.html/);
});

test("resolves site, page and entry metadata independently for each URL", () => {
  const page = "/views/Guide.page.tsx";
  const timestamp = "2026-11-25T00:00:00.000Z";

  const routes = discoverRoutes({
    pages: [page],
    locales: [],
    timestamp,
    site: {
      url: "https://example.com",
      name: "Example",
      titleTemplate: "%s | Example",
    },
    metadata: { og_image: "/cover.webp" },
    options: {
      [page]: {
        title: "Guide",
        description: "Getting started",
        robots_follow: false,
        llms_links: [{ group: "Guides" }],
        pattern: "/guide/:slug?",
        entries: [
          { params: {} },
          {
            params: { slug: "setup" },
            title: "Setup",
            robots_crawl: false,
            robots_index: false,
            llms_links: false,
            og_image: "/setup.webp",
            last_modified: "2026-10-01",
            json_ld: false,
          },
        ],
      },
    },
  });

  const [overview, setup] = routes;

  assert.equal(overview.metadata?.lastModified, timestamp);
  assert.deepEqual(overview.metadata?.llms, [{ group: "Guides" }]);
  assert.equal(setup.robots, "disallow");
  assert.equal(setup.metadata?.indexable, false);
  assert.equal(setup.metadata?.follow, false);
  assert.deepEqual(setup.metadata?.llms, []);
  assert.equal(setup.metadata?.jsonLd, undefined);
  assert.equal(setup.metadata?.documentTitle, "Setup | Example");
  assert.equal(setup.metadata?.lastModified, "2026-10-01");

  assert.deepEqual(setup.metadata?.openGraph, {
    type: "website",
    image: "https://example.com/setup.webp",
  });
});

test("rejects ambiguous or incorrectly prefixed localized entries", () => {
  const page = "/views/Guide.page.tsx";

  const discover = (route: import("../routing/routes.ts").PageRoute) => {
    const routes = discoverRoutes({
      pages: [page],
      options: { [page]: route },
      locales: ["en", "it"],
    });

    return routes;
  };

  assert.throws(() => discover({ locales: ["en", "it"], entries: [{ path: "/help" }] }), /Specify locale/);

  assert.throws(
    () =>
      discover({
        locales: ["en", "it"],
        entries: [{ path: "/en/help", route_locale: "it" }],
      }),
    /Expected locale prefix/,
  );

  assert.throws(
    // @ts-expect-error JavaScript callers must receive the same validation.
    () => discover({ pattern: "/help", entries: [{ path: "/en/help" }] }),
    /Choose a path or pattern/,
  );
});

test("enriches crawler groups while preserving existing blocks", () => {
  const source = [
    "User-agent: *",
    "Allow: /",
    "Disallow: /account",
    "",
    "User-agent: SearchBot",
    "Allow: /account$ # Account rule",
    "Allow: /",
    "Disallow: /private/*",
    "",
  ].join("\n");

  const result = enrichRobots({
    source,
    paths: ["/account", "/private/settings"],
  });

  assert.equal(
    result,
    [
      "User-agent: *",
      "Allow: /",
      "Disallow: /account",
      "Disallow: /private/settings$",
      "",
      "User-agent: SearchBot",
      "Disallow: /account$ # Account rule",
      "Allow: /",
      "Disallow: /private/*",
      "",
    ].join("\n"),
  );
});

test("resolves llms content groups from llms_content or llms_links", () => {
  const page = "/views/Docs.page.tsx";

  const discover = (route: import("../routing/routes.ts").PageRoute) =>
    discoverRoutes({ pages: [page], options: { [page]: route }, locales: [] });

  const inherited = discover({
    llms_links: [{ group: "Docs" }],
    llms_content: {},
  });

  assert.equal(inherited[0].metadata?.llmsContent?.group, "Docs");

  const explicit = discover({
    llms_content: { group: "Guides", title: "Guide" },
  });

  assert.equal(explicit[0].metadata?.llmsContent?.group, "Guides");
  assert.equal(explicit[0].metadata?.llmsContent?.title, "Guide");

  assert.throws(() => discover({ llms_content: {} }), /Missing llms group/);
});

test("parses byte ranges for partial asset responses", () => {
  const size = 100;

  assert.deepEqual(parseRange({ header: "bytes=0-9", size }), {
    start: 0,
    end: 9,
  });

  assert.deepEqual(parseRange({ header: "bytes=10-", size }), {
    start: 10,
    end: 99,
  });

  assert.deepEqual(parseRange({ header: "bytes=-10", size }), {
    start: 90,
    end: 99,
  });

  assert.deepEqual(parseRange({ header: "bytes=-500", size }), {
    start: 0,
    end: 99,
  });

  assert.equal(parseRange({ header: "bytes=200-300", size }), "invalid");
  assert.equal(parseRange({ header: "bytes=0-9,20-29", size }), "ignore");
  assert.equal(parseRange({ header: "items=0-9", size }), "ignore");
  assert.equal(parseRange({ header: "bytes=-", size }), "ignore");
  assert.equal(parseRange({ header: undefined, size }), "ignore");
  assert.equal(parseRange({ header: "bytes=0-9", size: 0 }), "invalid");
});

test("converts rendered html to markdown", () => {
  const html = [
    '<nav><a href="/">Home</a></nav>',
    "<main>",
    "<h1>Setup</h1>",
    "<p>Install the <strong>library</strong> with <code>npm i</code>.</p>",
    "<ul><li>Fast</li><li>Small</li></ul>",
    "<pre><code>const a = 1;</code></pre>",
    '<a href="/docs">Docs</a>',
    "</main>",
    "<footer>Copyright</footer>",
  ].join("");

  const result = htmlToMarkdown(html);
  assert.match(result, /^# Setup/m);
  assert.match(result, /\*\*library\*\*/);
  assert.match(result, /`npm i`/);
  assert.match(result, /- Fast\n- Small/);
  assert.match(result, /```\nconst a = 1;\n```/);
  assert.match(result, /\[Docs\]\(\/docs\)/);
  assert.doesNotMatch(result, /Home|Copyright/);
});

const checkLanguageRedirects = async (origin: string) => {
  for (const [path, preference, status, location] of [
    ["/facekey", "it-IT", 302, "/it/product/facekey"],
    ["/facekey", "fr", 302, "/fr/product/facekey"],
    ["/facekey", "ja", 302, "/en/product/facekey"],
    ["/facekey", undefined, 302, "/en/product/facekey"],
    ["/facekey", "en;q=0.5,it;q=0.9", 302, "/it/product/facekey"],
    ["/facekey?ref=ads", "it", 302, "/it/product/facekey?ref=ads"],
    ["/documentation/sdk", "fr", 302, "/fr/documentation/sdk"],
    ["/old/sdk/a%20b?x=1&x=2", "it", 308, "/it/sdk/a%20b?via=old&x=1&x=2#top"],
    ["/it/product/facekey", "fr", 200, null],
    ["/it/account?ref=ads", "it", 200, null],
    ["/guide/sdk", "it", 302, "/guide/it/sdk"],
    ["/guide/it/sdk", "fr", 404, null],
    ["/cycle", "it", 404, null],
    ["/unknown", "it", 404, null],
    ["/it/legacy/sdk/intro", "fr", 307, "/it/docs/sdk/intro"],
  ] as const) {
    for (const method of ["GET", "HEAD"]) {
      const response = await fetch(origin + path, {
        method,
        headers: preference ? { "Accept-Language": preference } : {},
        redirect: "manual",
      });

      assert.equal(response.status, status, method + " " + path);
      assert.equal(response.headers.get("Location"), location);

      const vary = response.headers.get("Vary") ?? "";

      if (status === 302 || status === 308) {
        assert.match(vary, /(?:^|, *)Accept-Language(?:,|$)/i);
        assert.equal(response.headers.get("Cache-Control"), "no-store");
      } else {
        assert.doesNotMatch(vary, /Accept-Language/i);
      }

      if (method === "HEAD") assert.equal(await response.text(), "");
    }
  }
};

const checkRouteOutput = async (context: TestContext, framework: "react" | "preact", pagesDir?: string) => {
  const root = await mkdtemp(join(import.meta.dirname, ".ssg-test-"));

  context.after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const pageDirectory = pagesDir ?? "views";

  await mkdir(join(root, pageDirectory));
  await mkdir(join(root, pageDirectory, "legal"), { recursive: true });
  await mkdir(join(root, "public"));

  await writeFile(
    join(root, "public/logo.png"),
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7xkAAAAASUVORK5CYII=",
      "base64",
    ),
  );

  await writeFile(
    join(root, "public/cover.png"),
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAAAAACcgYFdAAAAC0lEQVR4nGNggAIAAAkAAftSuKkAAAAASUVORK5CYII=",
      "base64",
    ),
  );

  await writeFile(
    join(root, "public/robots.txt"),
    "User-agent: *\nAllow: /\nDisallow: /en/account\nSitemap: https://example.com/other.xml\n",
  );

  const template =
    '<!doctype html><html lang="en"><head><!--route-metadata--></head><body><div id="root"><!--route-ssg--></div><script type="module" src="/main.ts"></script></body></html>';

  await writeFile(join(root, "index.html"), template);

  await writeFile(join(root, ".env"), "SSG_PUBLIC_KEY=staging\nSSG_PRIVATE_KEY=internal\n");

  await writeFile(join(root, "main.ts"), 'import "virtual:ssg/client";');

  await writeFile(
    join(root, pageDirectory, "Home.page.tsx"),
    'export const route = { title: "Home", og_image: "/cover.png", locales: ["en", "it"] }; export const Page = () => <h1>Home</h1>;',
  );

  await writeFile(
    join(root, pageDirectory, "legal/Terms.page.tsx"),
    'export const Page = () => <h1>Terms</h1>; export const route = { title: "Legal terms" };',
  );

  await writeFile(
    join(root, pageDirectory, "Account.page.tsx"),
    'export const Page = () => <h1>Account</h1>; export const route = { title: "Account", locales: ["en", "it"], robots_crawl: false, render: "client" };',
  );

  await writeFile(
    join(root, pageDirectory, "NotFound.page.tsx"),
    'export const route = { locales: ["en", "it"] }; export const Page = ({ params }) => <h1>{params.lang + " missing page"}</h1>;',
  );

  const store = join(root, "node_modules", "fixture-store");

  await mkdir(store, { recursive: true });

  await writeFile(
    join(store, "package.json"),
    JSON.stringify({
      name: "fixture-store",
      type: "module",
      exports: "./index.js",
      peerDependencies: { react: "*" },
    }),
  );

  await writeFile(
    join(store, "index.js"),
    `import { useSyncExternalStore } from "react";
		 export const useValue = (value) => useSyncExternalStore(() => () => {}, () => value, () => value);`,
  );

  await writeFile(
    join(root, pageDirectory, "Solution.page.tsx"),
    `
    import { useValue } from "fixture-store";
    export const Page = ({ params }) => <><meta name="twitter:title" content={params.slug} /><h1>{useValue(params.slug)}</h1><small>PRERENDER_PLUGIN_MARKER</small></>;
    export const Head = ({ params }) => <meta property="og:title" content={params.slug} />;
    export const route = {
      locales: ['en', 'it'],
      entries: [
        { route_locale: 'en', path: '/en/solution/enterprise/hiring', params: { slug: 'hiring' } },
        { route_locale: 'en', path: '/en/solution/dating', params: { slug: 'dating' } },
        { route_locale: 'it', path: '/it/soluzioni/incontri', params: { slug: 'incontri' } },
      ],
      resolve_metadata: ({ params }) => ({
        content_id: params.slug === 'hiring' ? 'hiring' : 'dating',
        title: params.slug,
        description: 'Solution',
        json_ld: { '@context': 'https://schema.org', '@type': 'WebPage', name: params.slug + ' </script>' },
        llms_links: [{ group: params.lang === 'en' ? 'Solutions' : 'Soluzioni' }],
        llms_content: params.lang === 'en' ? { group: 'Solutions' } : false,
      }),
    };
  `,
  );

  await writeFile(
    join(root, pageDirectory, "Facekey.page.tsx"),
    'export const route = { pattern: "/product/facekey", locales: ["en", "it", "fr"] }; export const Page = () => <h1>Facekey</h1>;',
  );

  const runtime = {
    locales: ["en", "it", "fr"],
    publicEnv: ["SSG_PUBLIC_KEY"],
  };

  const redirects = [
    { source: "/facekey", destination: "/:lang/product/facekey" },
    {
      source: "/documentation/:path*",
      destination: "/:lang/documentation/:path",
    },
    {
      source: "/old/:section/:path*",
      destination: "/:lang/:section/:path?via=old#top",
      status: 308,
    },
    {
      source: "/:lang/legacy/:path*",
      destination: "/:lang/docs/:path",
      status: 307,
    },
    { source: "/it/account", destination: "/:lang/account" },
    { source: "/guide/:path*", destination: "/guide/:lang/:path" },
    { source: "/cycle", destination: "/:lang/cycle" },
    { source: "/it/cycle", destination: "/cycle" },
    { source: "/docs", destination: "/exact", status: 301 },
    { source: "/docs/:path*", destination: "/en/docs/:path" },
  ];

  const directory = join(root, "config");

  await mkdir(directory);

  const configFile = join(directory, "vite.config.ts");

  await writeFile(configFile, "export default {};");

  await writeFile(join(root, "runtime.ts"), `export const runtime = ${JSON.stringify(runtime)} as const;`);

  await writeFile(
    join(directory, "nano-ssg.ts"),
    `import { runtime } from '../runtime.ts';
     export default { pagesDir: ${JSON.stringify(pagesDir)}, redirects: ${JSON.stringify(redirects)}, locales: runtime.locales, publicEnv: runtime.publicEnv, site: { url: 'https://example.com', name: 'Example' } };`,
  );

  let browserRoutes: import("../routing/routes.ts").Route[] = [];

  const config: InlineConfig = {
    environments: framework === "preact" ? preactConfig.environments : undefined,
    configFile,
    root,
    cacheDir: join(root, ".vite"),
    logLevel: "silent",
    plugins: [
      framework === "preact" ? preact() : react(),
      {
        name: "prerender-test-transform",
        apply: "build",
        transform(source, id) {
          if (this.environment.name === "client" && id === "\0virtual:ssg/routes") {
            const snapshot = /export const routes = (\[.*\]);/.exec(source);
            assert.ok(snapshot);
            browserRoutes = JSON.parse(snapshot[1]);
          }

          if (!id.endsWith("/Solution.page.tsx")) return;

          const result = source.replace("PRERENDER_PLUGIN_MARKER", "Transformed by Vite");
          return result;
        },
      },
      ssg(),
    ],
  };

  const jsonLdScript = /<script data-ssg-head type="application\/ld\+json">([^<]*)<\/script>/;

  let devRobots: string;

  const server = await createServer({
    ...config,
    server: { host: "127.0.0.1", port: 0 },
  });

  try {
    await server.listen();
    assert.ok(server.httpServer);

    const { port } = server.httpServer.address() as AddressInfo;
    const origin = `http://127.0.0.1:${port}`;

    await checkLanguageRedirects(origin);

    const htmlAlias = await fetch(`${origin}/en/solution/dating.html`);

    assert.equal(htmlAlias.status, 200);
    assert.match(await htmlAlias.text(), /dating/i);

    const robots = await fetch(`${origin}/robots.txt`);

    assert.equal(robots.status, 200);
    devRobots = await robots.text();

    const logo = await readFile(join(root, "public/logo.png"));

    const partial = await fetch(`${origin}/logo.png`, {
      headers: { Range: "bytes=0-5" },
    });

    assert.equal(partial.status, 206);
    assert.equal(partial.headers.get("Accept-Ranges"), "bytes");
    assert.equal(partial.headers.get("Content-Range"), `bytes 0-5/${logo.length}`);

    assert.deepEqual(Buffer.from(await partial.arrayBuffer()), logo.subarray(0, 6));

    const suffix = await fetch(`${origin}/logo.png`, {
      headers: { Range: "bytes=-4" },
    });

    assert.equal(suffix.status, 206);
    assert.equal(suffix.headers.get("Content-Range"), `bytes ${logo.length - 4}-${logo.length - 1}/${logo.length}`);

    assert.deepEqual(Buffer.from(await suffix.arrayBuffer()), logo.subarray(logo.length - 4));

    const unsatisfiable = await fetch(`${origin}/logo.png`, {
      headers: { Range: "bytes=99999-" },
    });

    assert.equal(unsatisfiable.status, 416);
    assert.equal(unsatisfiable.headers.get("Content-Range"), `bytes */${logo.length}`);
    assert.equal((await fetch(`${origin}/logo.png`)).status, 200);

    const llmsFull = await fetch(`${origin}/llms-full.txt`);

    assert.equal(llmsFull.status, 200);
    assert.match(await llmsFull.text(), /## Solutions[\s\S]*### \[hiring\]/);

    for (const [path, location, status] of [
      ["/docs", "/exact", 301],
      ["/docs/", "/en/docs/", 302],
      ["/docs/facegate", "/en/docs/facegate", 302],
      ["/docs/facegate/a%20b", "/en/docs/facegate/a%20b", 302],
    ] as const) {
      const response = await fetch(origin + path, { redirect: "manual" });

      assert.equal(response.status, status);
      assert.equal(response.headers.get("Location"), location);
    }

    const redirect = await fetch(`${origin}/?ref=a%20b`, {
      headers: { "Accept-Language": "en;q=0.2, it-IT;q=0.8" },
      redirect: "manual",
    });

    assert.equal(redirect.status, 302);
    assert.equal(redirect.headers.get("Location"), "/it?ref=a%20b");

    assert.match(redirect.headers.get("Vary") ?? "", /(?:^|, )Accept-Language(?:,|$)/i);

    assert.deepEqual(await (await fetch(`${origin}/env`)).json(), {
      SSG_PUBLIC_KEY: "staging",
    });

    assert.equal(await (await fetch(`${origin}/env`, { method: "HEAD" })).text(), "");
    assert.equal((await fetch(`${origin}/env`, { method: "POST" })).status, 405);

    const page = await (await fetch(`${origin}/it/soluzioni/incontri`)).text();
    assert.match(page, /<head>[\s\S]*<title data-ssg-head>incontri<\/title>[\s\S]*og:title[\s\S]*<\/head>/);
    assert.match(page.split("</head>")[0], jsonLdScript);

    assert.match(
      page.split("</head>")[0],
      framework === "preact"
        ? /<meta data-ssg-head name="twitter:title" content="incontri"/
        : /<meta name="twitter:title" content="incontri"/,
    );

    assert.match(page, /<h1>incontri<\/h1>/);
    assert.match(page, /@vite\/client/);

    if (framework === "react") assert.match(page, /@react-refresh/);

    const missing = await fetch(`${origin}/it/soluzioni/hiring`);

    assert.equal(missing.status, 404);
    assert.match(await missing.text(), /it missing page/);
    assert.match(await (await fetch(`${origin}/legal/terms`)).text(), /<title data-ssg-head>Legal terms<\/title>/);
    assert.match(await (await fetch(`${origin}/en`)).text(), /<title data-ssg-head>Home<\/title>/);

    const clientRoutes = `${origin}/@id/__x00__virtual:ssg/routes`;

    assert.match(await (await fetch(clientRoutes)).text(), /Legal terms/);

    await writeFile(
      join(root, pageDirectory, "legal/Terms.page.tsx"),
      'export const Page = () => <h1>Terms</h1>; export const route = { title: "Updated terms" };',
    );

    let updated = "";

    for (let attempt = 0; attempt < 20; attempt += 1) {
      updated = await (await fetch(clientRoutes)).text();

      if (updated.includes("Updated terms")) break;
      await setTimeout(25);
    }

    assert.match(updated, /Updated terms/);

    await writeFile(
      join(root, pageDirectory, "About.page.tsx"),
      'export const route = { locales: ["en"] }; export const Page = () => <h1>About</h1>;',
    );

    let added = await fetch(`${origin}/en/about`);

    for (let attempt = 0; added.status === 404 && attempt < 20; attempt += 1) {
      await added.arrayBuffer();
      await setTimeout(25);
      added = await fetch(`${origin}/en/about`);
    }

    assert.match(await added.text(), /<h1>About<\/h1>/);
    assert.match(await (await fetch(clientRoutes)).text(), /"pathname":"\/en\/about"/);
  } finally {
    await server.close();
  }

  await build(config);

  for (const [pathname, width, height] of [
    ["/en", 2, 3],
    ["/it/soluzioni/incontri", 1, 1],
  ] as const) {
    const route = browserRoutes.find((item) => item.pathname === pathname);

    assert.equal(route?.metadata?.openGraph?.width, width);
    assert.equal(route?.metadata?.openGraph?.height, height);

    const html = await readFile(join(root, "dist", pathname + ".html"), "utf8");

    assert.ok(html.includes(`property="og:image:width" content="${width}"`));
    assert.ok(html.includes(`property="og:image:height" content="${height}"`));
  }

  const italian = await readFile(join(root, "dist/it/soluzioni/incontri.html"), "utf8");
  assert.match(italian, /property="og:image" content="https:\/\/example\.com\/logo\.png"/);
  assert.match(italian, /property="og:image:alt" content="incontri"/);
  assert.match(italian, /property="og:image:width" content="1"/);
  assert.match(italian, /property="og:image:height" content="1"/);
  assert.match(italian, /<small>Transformed by Vite<\/small>/);
  assert.doesNotMatch(italian, /twitter:image|twitter:card/);
  assert.doesNotMatch(italian, /<!--ssg-head-(?:start|end)-->/);

  const script = jsonLdScript.exec(italian.split("</head>")[0]);
  assert.ok(script);

  assert.deepEqual(JSON.parse(script[1]), {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: "incontri </script>",
  });

  assert.match(italian, /href[Ll]ang="en" href="https:\/\/example\.com\/en\/solution\/dating"/);
  assert.match(italian, /lang="it"/);
  assert.match(await readFile(join(root, "dist/en/solution/enterprise/hiring.html"), "utf8"), /<h1>hiring<\/h1>/);
  assert.match(await readFile(join(root, "dist/en/account.html"), "utf8"), /<div id="root"><\/div>/);

  assert.match(
    await readFile(join(root, "dist/legal/terms.html"), "utf8"),
    /<title data-ssg-head>Updated terms<\/title>/,
  );

  assert.match(await readFile(join(root, "dist/it/404.html"), "utf8"), /it missing page/);

  assert.doesNotMatch(await readFile(join(root, "dist/sitemap.xml"), "utf8"), /account|404/);

  assert.match(await readFile(join(root, "dist/llms.txt"), "utf8"), /## Solutions/);
  assert.match(await readFile(join(root, "dist/llms.txt"), "utf8"), /## Soluzioni[\s\S]*incontri/);

  const llmsFull = await readFile(join(root, "dist/llms-full.txt"), "utf8");
  assert.match(llmsFull, /## Solutions[\s\S]*### \[hiring\]/);
  assert.match(llmsFull, /Transformed by Vite/);
  assert.doesNotMatch(llmsFull, /## Soluzioni/);

  await assert.rejects(readFile(join(root, "dist/llms-index.json")), {
    code: "ENOENT",
  });

  const robots = await readFile(join(root, "dist/robots.txt"), "utf8");
  assert.equal(robots, devRobots);
  assert.match(robots, /^Disallow: \/it\/account\$$/m);
  assert.doesNotMatch(robots, /^Disallow: \/en\/account\$$/m);
  assert.match(robots, /Sitemap: https:\/\/example\.com\/sitemap\.xml/);
  assert.match(robots, /Sitemap: https:\/\/example\.com\/other\.xml/);

  assert.doesNotMatch(await readFile(join(root, "dist/routes.json"), "utf8"), /staging|internal|SSG_PRIVATE_KEY/);

  const manifest = JSON.parse(await readFile(join(root, "dist/routes.json"), "utf8"));

  assert.deepEqual(manifest.runtime.redirects, redirects);

  assert.deepEqual(fotoneFlags(manifest.runtime), [
    "--langs",
    "en,it,fr",
    "--public-env",
    "SSG_PUBLIC_KEY",
    ...redirects.flatMap(({ source, destination, status }) => [
      "--redirect",
      `${source}=${destination}=${status ?? 302}`,
    ]),
  ]);

  await mkdir(join(root, "dist/catalog"));

  await writeFile(join(root, "dist/catalog/index.html"), "<h1>Component catalog</h1>");

  const built = await preview({
    ...config,
    preview: { host: "127.0.0.1", port: 0 },
  });

  try {
    const { port } = built.httpServer.address() as AddressInfo;
    const origin = `http://127.0.0.1:${port}`;

    await checkLanguageRedirects(origin);

    assert.equal(await (await fetch(`${origin}/catalog/`)).text(), "<h1>Component catalog</h1>");
    assert.equal((await fetch(`${origin}/it/missing`)).status, 404);
    assert.equal((await fetch(`${origin}/en/solution/dating`)).status, 200);

    assert.deepEqual(await (await fetch(`${origin}/env`)).json(), {
      SSG_PUBLIC_KEY: "staging",
    });
  } finally {
    await built.close();
  }
};

for (const framework of ["react", "preact"] as const) {
  test(`generates ${framework} route output and serves matching dev and preview responses`, async (context) => {
    await checkRouteOutput(context, framework);
  });
}

test("discovers Preact pages from a custom directory", async (context) => {
  await checkRouteOutput(context, "preact", "demo");
});

test("uses built-in rendering and supports optional project overrides", async (context) => {
  const root = await mkdtemp(join(import.meta.dirname, ".ssg-test-"));

  context.after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  await mkdir(join(root, "views"));

  const supportText = "Support Windows machines inside customer networks";
  const supportMarkup = `<span class="block trim-ex">${supportText}</span>`;

  await writeFile(
    join(root, "views/About.page.tsx"),
    `
    import { NavLink } from "virtual:ssg/router";
    export const Page = () => <><header><NavLink href="/about">About</NavLink><NavLink href="/">Menu</NavLink></header><main>About us</main><span className="block trim-ex">${supportText}</span></>;
    export const route = { title: 'About' };
  `,
  );

  await writeFile(join(root, "views/Home.page.tsx"), "export const Page = () => <h1>Unlocalized home</h1>;");

  await writeFile(join(root, "nano-ssg.ts"), 'export default { locales: ["en", "it"], publicEnv: ["PATH"] };');

  const config: InlineConfig = {
    root,
    configFile: false,
    logLevel: "silent",
    oxc: { jsx: { runtime: "automatic" } },
  };

  const server = await createServer({
    ...config,
    plugins: [ssg({ publicEnv: [] })],
    optimizeDeps: { include: ["react"] },
    server: { host: "127.0.0.1", port: 0 },
  });

  try {
    await server.listen();

    const includes = server.environments.client.config.optimizeDeps.include;
    assert.ok(includes);
    assert.ok(includes.includes("react-dom/client"));
    assert.ok(includes.includes("react"));
    assert.ok(server.httpServer);

    const { port } = server.httpServer.address() as AddressInfo;
    const origin = `http://127.0.0.1:${port}`;

    const envResponse = await fetch(`${origin}/env`);

    assert.notEqual(envResponse.headers.get("content-type")?.split(";")[0], "application/json");

    const home = await fetch(`${origin}/`, {
      headers: { "Accept-Language": "it" },
      redirect: "manual",
    });

    assert.equal(home.status, 200);
    assert.match(await home.text(), /<h1>Unlocalized home<\/h1>/);

    const html = await (await fetch(`${origin}/about`)).text();

    assert.ok(html.includes(supportMarkup));

    const client = html.match(/src="([^"]+html-proxy[^"]+)"/);
    assert.ok(client);

    const script = await fetch(new URL(client[1].replaceAll("&amp;", "&"), origin));

    assert.match(await script.text(), /reactClient\.tsx/);
  } finally {
    await server.close();
  }

  await build({ ...config, plugins: [ssg()] });

  const built = await preview({
    ...config,
    plugins: [ssg()],
    preview: { host: "127.0.0.1", port: 0 },
  });

  try {
    const { port } = built.httpServer.address() as AddressInfo;

    const home = await fetch(`http://127.0.0.1:${port}/`, {
      headers: { "Accept-Language": "it" },
      redirect: "manual",
    });

    assert.equal(home.status, 200);
    assert.match(await home.text(), /<h1>Unlocalized home<\/h1>/);
  } finally {
    await built.close();
  }

  const about = await readFile(join(root, "dist/about.html"), "utf8");

  assert.ok(about.includes(supportMarkup));

  assert.match(about, /<a[^>]*aria-current="page"[^>]*>About<\/a\s*><a\s+href="\/"\s*>Menu<\/a\s*>/);

  await writeFile(
    join(root, "entry-server.tsx"),
    "export const Layout = ({children}) => <section>{children}</section>;",
  );

  await build({ ...config, plugins: [ssg()] });

  assert.match(await readFile(join(root, "dist/about.html"), "utf8"), /<section><header>/);

  await writeFile(join(root, "index.tsx"), "export const Layout = ({children}) => <article>{children}</article>;");

  await build({ ...config, plugins: [ssg()] });

  assert.match(await readFile(join(root, "dist/about.html"), "utf8"), /<article><header>/);

  const rootComponent = "export default function Shell({children}) { return <aside>{children}</aside>; }";

  await writeFile(join(root, "index.tsx"), rootComponent);
  await build({ ...config, plugins: [ssg()] });

  assert.match(await readFile(join(root, "dist/about.html"), "utf8"), /<aside><header>/);

  await writeFile(
    join(root, "index.tsx"),
    `${rootComponent}\nexport const Layout = ({children}) => <nav>{children}</nav>;`,
  );

  await build({ ...config, plugins: [ssg()] });

  assert.match(await readFile(join(root, "dist/about.html"), "utf8"), /<aside><header>/);

  await writeFile(join(root, "index.tsx"), "export const Shell = ({children}) => <aside>{children}</aside>;");

  await assert.rejects(
    build({ ...config, plugins: [ssg()] }),
    /Expected a default export or a named Layout export in \/index\.tsx/,
  );

  await writeFile(join(root, "nano-ssg.ts"), 'export default { env: ["PATH"] };');

  await assert.rejects(build({ ...config, plugins: [ssg()] }), /Replace env with publicEnv/);

  await writeFile(join(root, "nano-ssg.ts"), 'export default { publicEnv: "PATH" };');

  await assert.rejects(build({ ...config, plugins: [ssg()] }), /publicEnv requires an array of strings/);

  await writeFile(join(root, "nano-ssg.ts"), "{");

  await assert.rejects(build({ ...config, plugins: [ssg()] }), /Cannot read .*nano-ssg\.ts/);
});

test("rejects negotiated redirects without locales during build", async () => {
  await assert.rejects(
    build({
      configFile: false,
      logLevel: "silent",
      plugins: [ssg({ redirects: [{ source: "/old", destination: "/:lang/new" }] })],
    }),
    /:lang redirects require configured locales/,
  );
});

test("filters wildcard redirect sources from static routes", () => {
  const paths = ["/docs", "/docs/", "/docs/facegate/setup", "/docs-old"];

  const routes = finalizeRoutes({
    routes: paths.map((pathname) => ({ pathname, params: {} })),
    redirects: [{ source: "/docs/:path*" }],
    locales: [],
  });

  assert.deepEqual(
    routes.map((route) => route.pathname),
    ["/docs-old", "/404"],
  );
});

for (const framework of ["react", "preact"] as const) {
  for (const scenario of [
    { name: "default CSS", css: true, custom: false, base: "/" },
    {
      name: "default CSS under a base path",
      css: true,
      custom: false,
      base: "/site/",
    },
    { name: "missing CSS", css: false, custom: false, base: "/" },
    { name: "custom HTML", css: true, custom: true, base: "/" },
  ]) {
    test(`${framework} handles ${scenario.name} in development and production`, async (context) => {
      const root = await mkdtemp(join(import.meta.dirname, ".ssg-test-"));

      context.after(async () => {
        await rm(root, { recursive: true, force: true });
      });

      await mkdir(join(root, "views/docs"), { recursive: true });

      await writeFile(join(root, "views/Home.page.tsx"), "export const Page = () => <h1>Home</h1>;");

      await writeFile(join(root, "views/docs/Guide.page.tsx"), "export const Page = () => <h1>Guide</h1>;");

      if (scenario.css) {
        await writeFile(join(root, "index.css"), '@import "./theme.css";');

        await writeFile(join(root, "theme.css"), "body { --default-style: loaded; }");
      }

      if (scenario.custom) {
        await writeFile(
          join(root, "index.html"),
          '<!doctype html><html><head><!--route-metadata--></head><body><div id="root"><!--route-ssg--></div><script type="module">import "virtual:ssg/client";</script></body></html>',
        );
      }

      const config: InlineConfig = {
        root,
        base: scenario.base,
        configFile: false,
        cacheDir: join(root, ".vite"),
        logLevel: "silent",
        environments: framework === "preact" ? preactConfig.environments : undefined,
        plugins: [framework === "preact" ? preact() : react(), ssg()],
      };

      const expected = scenario.css && !scenario.custom;

      const server = await createServer({
        ...config,
        server: { host: "127.0.0.1", port: 0 },
      });

      try {
        await server.listen();
        assert.ok(server.httpServer);

        const { port } = server.httpServer.address() as AddressInfo;
        const origin = `http://127.0.0.1:${port}`;

        for (const route of ["", "docs/guide"]) {
          const response = await fetch(`${origin}${scenario.base}${route}`);
          const html = await response.text();

          const links = [...html.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g)];

          assert.equal(response.status, 200);
          assert.equal(links.length, expected ? 1 : 0);

          if (expected) {
            assert.equal(links[0][1], `${scenario.base}index.css`);

            const css = await fetch(new URL(links[0][1], origin));

            assert.equal(css.status, 200);
            assert.match(await css.text(), /--default-style:\s*loaded/);
          }
        }
      } finally {
        await server.close();
      }

      await build(config);

      for (const route of ["index.html", "docs/guide.html"]) {
        const html = await readFile(join(root, "dist", route), "utf8");

        const links = [...html.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g)];

        assert.equal(links.length, expected ? 1 : 0);

        if (expected) {
          assert.ok(links[0][1].startsWith(`${scenario.base}assets/`));

          const css = await readFile(join(root, "dist", links[0][1].slice(scenario.base.length)), "utf8");
          assert.match(css, /--default-style:\s*loaded/);
        }
      }
    });
  }
}
