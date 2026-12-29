import { Fragment, createElement as h, type ReactNode } from "react";
import { isIndexable } from "./metadata.ts";
import type { Route } from "./routes.ts";

type PageMetaProps = {
  route: Route;
  alternates: { locale: string; url: string }[];
};

export const PageMeta = ({ route, alternates }: PageMetaProps) => {
  const metadata = route.metadata ?? {};
  const { openGraph, canonical, language } = metadata;
  const tags: ReactNode[] = [];
  const directives: string[] = [];

  if (!isIndexable(route)) directives.push("noindex");

  if (metadata.follow === false) directives.push("nofollow");

  if (metadata.title) tags.push(h("title", { key: "title" }, metadata.documentTitle ?? metadata.title));

  if (metadata.favicon) tags.push(h("link", { key: "favicon", rel: "icon", href: metadata.favicon }));

  if (metadata.description)
    tags.push(
      h("meta", {
        key: "description",
        name: "description",
        content: metadata.description,
      }),
    );

  if (directives.length)
    tags.push(
      h("meta", {
        key: "robots",
        name: "robots",
        content: directives.join(", "),
      }),
    );

  if (canonical) tags.push(h("link", { key: "canonical", rel: "canonical", href: canonical }));

  for (const { locale, url } of alternates) {
    tags.push(h("link", { key: locale, rel: "alternate", hrefLang: locale, href: url }));
  }

  if (openGraph) {
    const { image, type, width, height } = openGraph;

    const properties = {
      "og:type": type,
      "og:site_name": metadata.siteName,
      "og:title": metadata.title,
      "og:description": metadata.description,
      "og:url": canonical,
      "og:image": image,
      "og:image:alt": image ? metadata.title : undefined,
      "og:image:width": width,
      "og:image:height": height,
      "og:locale": language?.includes("-") ? language.replaceAll("-", "_") : undefined,
    };

    for (const [property, content] of Object.entries(properties)) {
      if (content !== undefined) tags.push(h("meta", { key: property, property, content: String(content) }));
    }

    for (const { locale } of alternates) {
      if (locale !== language && locale.includes("-"))
        tags.push(
          h("meta", {
            key: `og:${locale}`,
            property: "og:locale:alternate",
            content: locale.replaceAll("-", "_"),
          }),
        );
    }
  }

  if (metadata.jsonLd) {
    const json = JSON.stringify(metadata.jsonLd).replaceAll("<", "\\u003c");

    tags.push(
      h("script", {
        key: "jsonLd",
        type: "application/ld+json",
        dangerouslySetInnerHTML: { __html: json },
      }),
    );
  }

  const result = h(Fragment, null, ...tags);
  return result;
};
