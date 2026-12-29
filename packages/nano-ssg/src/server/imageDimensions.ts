import { open } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { Metadata } from "../routing/routes.ts";

type ImageDimensions = Pick<NonNullable<Metadata["openGraph"]>, "width" | "height">;

const readDimensions = (header: Buffer): ImageDimensions | undefined => {
  if (
    header.length >= 24 &&
    header.toString("hex", 0, 8) === "89504e470d0a1a0a" &&
    header.toString("ascii", 12, 16) === "IHDR"
  ) {
    const dimensions = {
      width: header.readUInt32BE(16),
      height: header.readUInt32BE(20),
    };

    return dimensions;
  }

  if (header.length < 30 || header.toString("ascii", 0, 4) !== "RIFF" || header.toString("ascii", 8, 12) !== "WEBP")
    return;

  const format = header.toString("ascii", 12, 16);

  if (format === "VP8X") {
    const dimensions = {
      width: 1 + header.readUIntLE(24, 3),
      height: 1 + header.readUIntLE(27, 3),
    };

    return dimensions;
  }

  if (format === "VP8L" && header[20] === 0x2f) {
    const size = header.readUInt32LE(21);

    const dimensions = {
      width: 1 + (size & 0x3fff),
      height: 1 + ((size >>> 14) & 0x3fff),
    };

    return dimensions;
  }

  if (format === "VP8 " && header.toString("hex", 23, 26) === "9d012a") {
    const dimensions = {
      width: header.readUInt16LE(26) & 0x3fff,
      height: header.readUInt16LE(28) & 0x3fff,
    };

    return dimensions;
  }
};

export const imageDimensions = async ({
  image,
  siteUrl,
  publicDir,
  base,
}: {
  image: string;
  siteUrl: string;
  publicDir: string;
  base: string;
}) => {
  try {
    const site = new URL(siteUrl);
    const url = new URL(image, site);
    const prefix = new URL(base, site).pathname;
    if (url.origin !== site.origin || !url.pathname.startsWith(prefix)) return;

    const path = resolve(publicDir, decodeURIComponent(url.pathname.slice(prefix.length)));

    const local = relative(publicDir, path);
    if (!local || isAbsolute(local) || local === ".." || local.startsWith(`..${sep}`)) return;

    const file = await open(path, "r");

    try {
      const header = Buffer.alloc(30);
      const { bytesRead } = await file.read(header);
      const dimensions = readDimensions(header.subarray(0, bytesRead));
      return dimensions;
    } finally {
      await file.close();
    }
  } catch (error) {
    if (error instanceof URIError) return;

    if (error && typeof error === "object" && "code" in error) return;
    throw error;
  }
};
