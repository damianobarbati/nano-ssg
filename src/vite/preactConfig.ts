import preact from "@preact/preset-vite";
import type { UserConfig } from "vite";
import { sharedConfig } from "./sharedConfig.ts";

const config: UserConfig = {
	...sharedConfig("preact", [preact()]),
	environments: {
		ssr: {
			resolve: {
				noExternal: true,
				external: ["preact"],
			},
			optimizeDeps: {
				noDiscovery: false,
				entries: ["views/**/*.page.tsx", "index.tsx"],
				exclude: ["preact", "preact-render-to-string", "nano-ssg"],
			},
		},
	},
};

export default config;
