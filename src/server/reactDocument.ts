import { createElement, type ReactElement } from "react";
import { prerender } from "react-dom/static";

export { renderToStaticMarkup as renderHead } from "react-dom/server";

export const renderBody = async (routed: ReactElement) => {
	const document = createElement(
		"html",
		null,
		createElement("body", null, routed),
	);

	const { prelude } = await prerender(document);
	const html = await new Response(prelude).text();
	const boundary = html.indexOf("</head><body>");

	const hydratedHead = html.slice(
		html.indexOf("<head>") + "<head>".length,
		boundary,
	);

	const body = html.slice(
		boundary + "</head><body>".length,
		html.lastIndexOf("</body>"),
	);

	return { hydratedHead, body };
};
