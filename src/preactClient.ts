import { createElement } from "preact";
import { hydrate, render } from "preact/compat";
import { preloadPage, Router } from "./router/preactRouter.ts";

const root = document.getElementById("root");
if (!root) throw new Error("Missing root element.");

const start = async (root: HTMLElement) => {
	const pathname = window.location.pathname;
	const prerendered = root.hasChildNodes();

	await preloadPage(pathname);

	const app = createElement(Router, {
		ssrPath: prerendered ? pathname : undefined,
	});

	if (prerendered) hydrate(app, root);
	else render(app, root);
};

void start(root);
