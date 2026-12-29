import type { Metadata, PageMetadata, Route, Site } from "./routes.ts";

export const textDirection = (language: string | undefined) => {
  if (!language) return;

  const result =
    /^(ar|dv|fa|he|ku-Arab|ps|sd|ug|ur|yi)(-|$)/i.test(language) ||
    /-(Arab|Hebr|Nkoo|Adlm|Rohg|Thaa)(-|$)/i.test(language)
      ? "rtl"
      : "ltr";

  return result;
};

const resolveLlmContent = (route: Route, input: PageMetadata): Metadata["llmsContent"] => {
  const content = input.llms_content;
  if (!content) return;

  const links = input.llms_links || [];
  const group = content.group ?? links[0]?.group;
  if (!group) throw new Error(`Missing llms group for ${route.pathname}. Set group on llms_content or llms_links.`);

  const fallback = links[0];

  const result: NonNullable<Metadata["llmsContent"]> = {
    group,
    anchor: content.anchor ?? fallback?.anchor,
    title: content.title ?? fallback?.title ?? input.title,
    description: content.description ?? fallback?.description ?? input.description,
  };

  return result;
};

export const resolveMetadata = (route: Route, input: PageMetadata, timestamp: string, site?: Site): Metadata => {
  const { title, description } = input;

  const indexable = !route.status && route.render !== "client" && input.robots_index !== false;

  const canonical = site ? new URL(input.canonical ?? route.pathname, site.url).href : input.canonical;

  const language = input.language ?? route.locale ?? site?.locale;

  const llmsContent = resolveLlmContent(route, input);

  const result: Metadata = {
    title,
    description,
    favicon: input.favicon,
    canonical,
    indexable,
    follow: input.robots_follow,
    sitemap: input.sitemap,
    llms: input.llms_links || [],
    llmsContent,
    lastModified: input.last_modified ?? timestamp,
    language,
    direction: input.direction ?? textDirection(language),
    contentId: input.content_id,
  };

  if (title && site?.titleTemplate) result.documentTitle = site.titleTemplate.replace("%s", () => title);

  if (input.json_ld) result.jsonLd = input.json_ld;
  else if (input.json_ld !== false && site && title && canonical && !route.status && route.render !== "client") {
    result.jsonLd = {
      "@context": "https://schema.org",
      "@type": "WebPage",
      name: title,
      url: canonical,
    };

    if (description) result.jsonLd.description = description;

    if (language) result.jsonLd.inLanguage = language;
  }

  if (site || title || description || input.og_type || input.og_image) {
    const image = input.og_image;

    result.openGraph = {
      type: input.og_type ?? "website",
      image: image && site ? new URL(image, site.url).href : image,
    };

    result.siteName = site?.name;
  }

  return result;
};

const absolute = ({ pathname, site }: { pathname: string; site: Site }) => {
  const result = new URL(pathname, site.url).href;
  return result;
};

export const canonical = ({ route, site }: { route: Route; site: Site }) => {
  const result = absolute({
    pathname: route.metadata?.canonical ?? route.pathname,
    site,
  });

  return result;
};

export const isIndexable = (route: Route) =>
  !route.status && route.render !== "client" && route.metadata?.indexable !== false;

export const isCanonical = ({ route, site }: { route: Route; site: Site }) =>
  canonical({ route, site }) === absolute({ pathname: route.pathname, site });

export const alternates = ({ route, routes, site }: { route: Route; routes: Route[]; site: Site }) => {
  const content = route.metadata?.contentId;
  if (!content || !route.locale || !isIndexable(route) || !isCanonical({ route, site })) return [];

  const result = routes.flatMap((candidate) => {
    if (
      candidate.metadata?.contentId !== content ||
      !candidate.locale ||
      !isIndexable(candidate) ||
      !isCanonical({ route: candidate, site })
    ) {
      return [];
    }

    return [{ locale: candidate.locale, url: canonical({ route: candidate, site }) }];
  });

  return result;
};
