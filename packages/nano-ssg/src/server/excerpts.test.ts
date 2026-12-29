import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { defaultExcerpts } from "./excerpts.ts";

describe("defaultExcerpts", () => {
  it("uses the page title and the main content", () => {
    const route = { pathname: "/guide", metadata: { title: "Guide" } };
    const html = "<nav>Home</nav><main><p>Setup &amp; use</p><script>hidden()</script></main>";
    const excerpts = defaultExcerpts({ route, html });
    assert.deepEqual(excerpts, [{ title: "Guide", href: "/guide", text: "Setup & use" }]);
  });

  it("skips pages with no text", () => {
    const excerpts = defaultExcerpts({ route: { pathname: "/" }, html: "<main></main>" });
    assert.deepEqual(excerpts, []);
  });
});
