import { createSsg, type SsgOptions } from "./plugin.ts";

export type { SsgOptions };

export const ssg = (overrides: SsgOptions = {}) => {
  const result = createSsg(overrides);
  return result;
};
