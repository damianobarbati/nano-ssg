import babel from "@rolldown/plugin-babel";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { sharedConfig } from "./sharedConfig.ts";

export default sharedConfig("react", [
	react(),
	babel({ presets: [reactCompilerPreset()] }),
]);
