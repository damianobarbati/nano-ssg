import { type ComponentType, createElement } from "preact";
import { Suspense } from "preact/compat";
import { useLayoutEffect } from "preact/hooks";
import { HeadTarget } from "./preactHead.ts";
import { Router as SharedRouter } from "./Router.tsx";

export * from "./reactRouter.ts";

type RouterProps = { ssrPath?: string };

export const Router = (props: RouterProps) => {
  const router = createElement(SharedRouter as ComponentType<RouterProps>, props);

  useLayoutEffect(() => {
    const links = document.head.querySelectorAll("link[data-ssg-head]");

    for (const link of links) link.remove();
  }, []);

  const target = typeof document === "undefined" ? null : document.head;

  const result = createElement(
    HeadTarget.Provider,
    { value: target },
    createElement(Suspense, { fallback: null }, router),
  );

  return result;
};
