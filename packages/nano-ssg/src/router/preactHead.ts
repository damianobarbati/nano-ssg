import { createContext, createElement, createPortal, options, type VNode } from "preact";

import { useContext } from "preact/hooks";

type Target = VNode[] | HTMLElement | null;
const key = Symbol.for("nano-ssg.preact.headTarget");

const runtime = options as typeof options & {
  [key]?: ReturnType<typeof createContext<Target>>;
};

export const HeadTarget = runtime[key] ?? createContext<Target>(null);

const original = options.vnode;
let creatingElement = false;

const wrapTag = (tag: string) => (props: Record<string, unknown>) => {
  const target = useContext(HeadTarget);
  let element: VNode;

  creatingElement = true;

  try {
    element = createElement(tag, props);
  } finally {
    creatingElement = false;
  }

  if (!target) return element;

  if (tag === "svg" || tag === "template" || tag === "noscript") {
    const scoped = createElement(HeadTarget.Provider, { value: null }, element);
    return scoped;
  }

  if (Array.isArray(target)) {
    target.push(element);
    return null;
  }

  const portal = createPortal(element, target);
  return portal;
};

const tags = new Map(["title", "meta", "link", "svg", "template", "noscript"].map((tag) => [tag, wrapTag(tag)]));

if (!runtime[key]) {
  runtime[key] = HeadTarget;

  options.vnode = (vnode) => {
    original?.(vnode);

    if (creatingElement || typeof vnode.type !== "string") return;

    const wrapper = tags.get(vnode.type);
    if (wrapper && !("itemProp" in vnode.props || "itemprop" in vnode.props)) vnode.type = wrapper;
  };
}
