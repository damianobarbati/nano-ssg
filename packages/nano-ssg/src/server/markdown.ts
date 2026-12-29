const entities: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
};

const decode = (value: string) => {
  const result = value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity: string) => {
    if (entity.startsWith("#")) {
      const code =
        entity.startsWith("#x") || entity.startsWith("#X")
          ? Number.parseInt(entity.slice(2), 16)
          : Number.parseInt(entity.slice(1), 10);

      return Number.isNaN(code) ? match : String.fromCodePoint(code);
    }

    return entities[entity.toLowerCase()] ?? match;
  });

  return result;
};

const drop = (html: string, names: string[]) =>
  names.reduce((result, name) => {
    const pattern = new RegExp(
      `<${name}\\b(?:[^>"']|"[^"]*"|'[^']*')*>[\\s\\S]*?<\\/${name}\\s*>|<${name}\\b(?:[^>"']|"[^"]*"|'[^']*')*\\/?>`,
      "gi",
    );

    return result.replace(pattern, "");
  }, html);

const container = (html: string) => {
  for (const name of ["main", "article", "body"]) {
    const match = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*)<\\/${name}\\s*>`, "i").exec(html);
    if (match) return match[1];
  }

  return html;
};

const text = (value: string) => {
  const result = decode(value)
    .replace(/\s+/g, " ")
    .replace(/\s*\n\s*/g, " ")
    .trim();

  return result;
};

const collapse = (value: string) => {
  const result = value
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return result;
};

const blocks = (html: string): string[] => {
  const result: string[] = [];
  let rest = html;

  const consume = (pattern: RegExp, build: (match: RegExpExecArray) => string) => {
    const match = pattern.exec(rest);
    if (!match) return false;

    if (match.index > 0) result.push(...blocks(rest.slice(0, match.index)));

    result.push(build(match));
    rest = rest.slice(match.index + match[0].length);
    return true;
  };

  while (rest.trim()) {
    if (
      consume(
        /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/i,
        (match) => `${"#".repeat(Number(match[1]))} ${inline(match[2])}`,
      )
    )
      continue;

    if (consume(/<pre\b[^>]*>([\s\S]*?)<\/pre\s*>/i, (match) => fence(match[1]))) continue;

    if (
      consume(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote\s*>/i, (match) =>
        blocks(match[1])
          .join("\n\n")
          .split("\n")
          .map((line) => `> ${line}`)
          .join("\n"),
      )
    )
      continue;

    if (consume(/<table\b[^>]*>([\s\S]*?)<\/table\s*>/i, (match) => table(match[1]))) continue;

    if (consume(/<(ul|ol)\b[^>]*>([\s\S]*?)<\/\1\s*>/i, (match) => list(match[2], match[1].toLowerCase() === "ol")))
      continue;

    if (consume(/<p\b[^>]*>([\s\S]*?)<\/p\s*>/i, (match) => inline(match[1]))) continue;

    if (consume(/<hr\b[^>]*\/?>/i, () => "---")) continue;

    if (consume(/<(div|section|article|main)\b[^>]*>([\s\S]*?)<\/\1\s*>/i, (match) => blocks(match[2]).join("\n\n")))
      continue;

    const before = rest.match(/^[\s\S]*?(?=<[a-z][\w:-]*\b)/i)?.[0];

    if (before) {
      const inlineText = inline(before);
      if (inlineText) result.push(inlineText);

      rest = rest.slice(before.length);
      continue;
    }

    result.push(inline(rest));
    rest = "";
  }

  return result.filter(Boolean);
};

const inline = (html: string): string => {
  let result = html;

  result = result.replace(
    /<code\b[^>]*>([\s\S]*?)<\/code\s*>/gi,
    (_match, code: string) => `\`${text(code).replace(/`/g, "\\`")}\``,
  );

  result = result.replace(
    /<a\b[^>]*href=(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a\s*>/gi,
    (_match, dq: string, sq: string, bare: string, label: string) => {
      const href = decode(dq ?? sq ?? bare ?? "");
      const body = inline(label);
      if (!body) return "";

      return href ? `[${body}](${href})` : body;
    },
  );

  result = result.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi, "**$2**");
  result = result.replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi, "_$2_");
  result = result.replace(/<br\b[^>]*\/?>/gi, "\n");
  result = result.replace(/<[^>]+>/g, "");
  return text(result);
};

const fence = (html: string) => {
  const body = decode(html.replace(/<[^>]+>/g, ""))
    .replace(/^\n+|\n+$/g, "")
    .replace(/\n{3,}/g, "\n\n");

  return ["```", body, "```"].join("\n");
};

const list = (html: string, ordered: boolean): string => {
  const items: string[] = [];
  let index = 0;

  for (const item of splitItems(html)) {
    index += 1;

    const marker = ordered ? `${index}.` : "-";
    const body = inline(item);

    items.push(`${marker} ${body}`);
  }

  return items.join("\n");
};

const splitItems = (html: string): string[] => {
  const result: string[] = [];
  const pattern = /<li\b[^>]*>([\s\S]*?)(?=<li\b|$)/gi;

  for (const match of html.matchAll(pattern)) {
    const body = match[1].replace(/<\/li\s*>/gi, "").trim();
    if (body) result.push(body);
  }

  return result;
};

const cells = (row: string) =>
  Array.from(row.matchAll(/<(td|th)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi), (match) => inline(match[2]) || " ");

const table = (html: string) => {
  const rows = Array.from(html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi));
  if (!rows.length) return "";

  const [head, ...body] = rows;
  const headCells = cells(head[1]);
  const width = headCells.length;
  const lines = [`| ${headCells.join(" | ")} |`];
  lines.push(`| ${Array.from({ length: width }, () => "---").join(" | ")} |`);

  for (const row of body) {
    const values = cells(row[1]);

    while (values.length < width) values.push(" ");

    lines.push(`| ${values.slice(0, width).join(" | ")} |`);
  }

  return lines.join("\n");
};

export const htmlToMarkdown = (html: string) => {
  const isolated = container(html);

  const cleaned = drop(isolated, [
    "script",
    "style",
    "nav",
    "header",
    "footer",
    "aside",
    "svg",
    "template",
    "noscript",
  ]);

  const hidden = cleaned.replace(
    /<([a-z][\w:-]*)\b[^>]*\b(data-ssg-no-llms|aria-hidden=(?:"true"|'true'))[^>]*>[\s\S]*?<\/\1\s*>/gi,
    "",
  );

  const result = collapse(blocks(hidden).join("\n\n"));
  return result;
};
