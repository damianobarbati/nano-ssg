import { createElement, type VNode } from "preact";
import { renderToString, renderToStringAsync } from "preact-render-to-string";
import { HeadTarget } from "../router/preactHead.ts";

export { renderToString as renderHead } from "preact-render-to-string";

export const renderBody = async (routed: VNode) => {
  const tags: VNode[] = [];
  const tree = createElement(HeadTarget.Provider, { value: tags }, routed);
  const body = await renderToStringAsync(tree);
  const pageHead = tags.map((tag) => renderToString(tag)).join("");
  return { body, pageHead };
};
