export type ByteRange = {
  start: number;
  end: number;
};

export type RangeResult = ByteRange | "invalid" | "ignore";

export const parseRange = ({ header, size }: { header: string | undefined; size: number }): RangeResult => {
  if (header === undefined) return "ignore";

  const match = /^\s*bytes\s*=\s*(.+)$/i.exec(header);
  if (!match) return "ignore";

  const specs = match[1].split(",");
  if (specs.length !== 1) return "ignore";

  const spec = specs[0].trim();
  const separator = spec.indexOf("-");
  if (separator < 0) return "ignore";

  const from = spec.slice(0, separator).trim();
  const to = spec.slice(separator + 1).trim();

  if (from === "") {
    const length = Number(to);
    if (!Number.isInteger(length) || length <= 0) return "ignore";

    if (size === 0) return "invalid";

    const result: ByteRange = {
      start: Math.max(size - length, 0),
      end: size - 1,
    };

    return result;
  }

  const start = Number(from);
  if (!Number.isInteger(start) || start < 0) return "ignore";

  if (start >= size) return "invalid";

  let end = size - 1;

  if (to !== "") {
    const value = Number(to);
    if (!Number.isInteger(value) || value < start) return "ignore";

    end = Math.min(value, size - 1);
  }

  const result: ByteRange = { start, end };
  return result;
};
