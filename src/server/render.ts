import { renderBody, renderHead } from "virtual:ssg/render-body";
import { pages, routes } from "virtual:ssg/routes";
import { createElement } from "react";
import { ServerPath } from "../router/navigation.ts";

import { RoutePage } from "../router/RoutePage.tsx";

export { routes };

import type { ComponentType, ReactNode } from "react";
import type { Route } from "../routing/routes.ts";

export const render = async (
	route: Route,
	Layout?: ComponentType<{ pathname: string; children: ReactNode }>,
) => {
	if (!route.page) return { body: "<main><h1>Page not found</h1></main>" };

	const module = await pages[route.page]();
	const { Page, Head, LlmContent } = module;

	const props = {
		pathname: route.pathname,
		params: route.params,
		metadata: route.metadata,
	};

	const head = Head
		? renderHead(
				createElement(
					ServerPath,
					{ value: route.pathname },
					createElement(Head, props),
				),
			)
		: "";

	if (route.render === "client") return { head };

	if (!Page) throw new Error(`Missing Page export in ${route.page}`);

	const page = createElement(RoutePage, { route, module });

	const content = Layout
		? createElement(Layout, { pathname: route.pathname, children: page })
		: page;

	const routed = createElement(ServerPath, {
		value: route.pathname,
		children: content,
	});

	const rendered = await renderBody(routed);

	const llmsContent = LlmContent ? await LlmContent(props) : undefined;
	return { head, ...rendered, llmsContent };
};
