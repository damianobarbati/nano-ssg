import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { visualizer } from "rollup-plugin-visualizer";
import { defineConfig, type PluginOption, searchForWorkspaceRoot } from "vite";
import { compression } from "vite-plugin-compression2";
import { createSsg } from "./plugin.ts";

const workspaceRoot = searchForWorkspaceRoot(process.cwd());

export const sharedConfig = (framework: "react" | "preact", plugins: PluginOption[]) => {
  const result = defineConfig({
    root: "./src",
    envDir: workspaceRoot,
    build: {
      outDir: "../dist",
      emptyOutDir: true,
      rolldownOptions: { output: { strictExecutionOrder: true } },
    },
    server: { host: true, allowedHosts: true, port: 3000, strictPort: true },
    plugins: [
      ...plugins,
      tailwindcss(),
      createSsg({}, framework),
      compression({ algorithms: ["br"] }),
      visualizer({
        filename: resolve(workspaceRoot, ".report/bundle.html"),
        brotliSize: true,
        open: false,
      }),
    ],
  });

  return result;
};
