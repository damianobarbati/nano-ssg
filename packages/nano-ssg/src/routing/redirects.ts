type Redirect = {
  source: string;
  destination?: string;
  status?: number;
};

const languageReference = /:lang\b/;
const parameter = /^:([A-Za-z_][A-Za-z0-9_]*)(\*)?$/;

export const negotiatesLanguage = ({ source, destination = "" }: Redirect) => {
  const result = languageReference.test(destination) && !/\/:lang(?:\/|\*?$)/.test(source);
  return result;
};

const compileSource = (source: string, target = false) => {
  const parts = source.split("/");
  const names = new Set<string>();

  const pattern = parts
    .map((part, index) => {
      const match = parameter.exec(part);
      if (!match) return (index ? "/" : "") + RegExp.escape(part);

      const [, name, wildcard] = match;
      if (target && names.has(name)) return "/[^/]+";

      if (names.has(name) || (wildcard && index !== parts.length - 1))
        throw new Error(`Invalid redirect source: ${source}.`);

      names.add(name);
      return wildcard ? `(?:/(?<${name}>.*))?` : `/(?<${name}>[^/]+)`;
    })
    .join("");

  if (!names.size) return;

  const result = new RegExp(`^${pattern}$`);
  return result;
};

const compileRedirect = ({ source, destination = "", status = 302 }: Redirect, locales: string[]) => {
  const negotiate = negotiatesLanguage({ source, destination });
  const usesLanguage = languageReference.test(destination);
  const matcher = compileSource(source);
  const wildcard = /\/:([A-Za-z_][A-Za-z0-9_]*)\*$/.exec(source);
  const target = destination.split(/[?#]/, 1)[0];

  const localizedTarget =
    negotiate && wildcard && target.endsWith(`/:${wildcard[1]}`) ? compileSource(target + "*", true) : undefined;

  const resolve = (pathname: string, language: () => string) => {
    const match = matcher && matcher.exec(pathname);
    if (matcher ? !match : pathname !== source) return;

    if (!negotiate && !match) return destination;

    if (localizedTarget) {
      const localized = localizedTarget.exec(pathname);
      if (localized && localized.groups && locales.includes(localized.groups.lang)) return;
    }

    const captures = match && match.groups;
    const locale = negotiate ? language() : undefined;

    const location = destination.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, (reference, name) => {
      if (name === "lang" && locale) return locale;

      if (!captures || !Object.hasOwn(captures, name)) return reference;

      return captures[name] ?? "";
    });

    if (usesLanguage && location.split(/[?#]/, 1)[0].replace(/\/$/, "") === pathname.replace(/\/$/, "")) return;

    return location;
  };

  const result = { negotiate, resolve, status };
  return result;
};

export const compileRedirects = ({ redirects = [], locales }: { redirects?: Redirect[]; locales: string[] }) => {
  const rules = redirects.map((rule) => compileRedirect(rule, locales));

  const resolve = (pathname: string, language: () => string) => {
    for (const rule of rules) {
      const location = rule.resolve(pathname, language);

      if (location !== undefined) {
        const result = { rule, location };
        return result;
      }
    }
  };

  const redirect = (pathname: string, language: () => string) => {
    const first = resolve(pathname, language);
    if (!first) return;

    if (first.rule.negotiate) {
      const visited = new Set([first.rule]);
      let target = first.location;

      while (target.startsWith("/")) {
        const next = resolve(target.split(/[?#]/, 1)[0], language);
        if (!next) break;

        if (visited.has(next.rule)) return;

        visited.add(next.rule);
        target = next.location;
      }
    }

    const result = {
      location: first.location,
      status: first.rule.status,
      negotiate: first.rule.negotiate,
    };

    return result;
  };

  return redirect;
};
