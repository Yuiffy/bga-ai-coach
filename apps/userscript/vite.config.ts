import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { defineConfig, type Plugin } from "vite";

import packageJson from "./package.json";

const require = createRequire(import.meta.url);
const iconLicense = readFileSync(
  resolve(require.resolve("lucide/package.json"), "../LICENSE"),
  "utf8",
);

const metadata = `// ==UserScript==
// @name         BGA AI Coach
// @namespace    https://github.com/Yuiffy/bga-ai-coach
// @version      ${packageJson.version}
// @description  Local-first rules tutor and learning assistant for Board Game Arena.
// @author       BGA AI Coach contributors
// @license      MIT
// @updateURL    http://127.0.0.1:43127/userscript/bga-ai-coach.user.js
// @downloadURL  http://127.0.0.1:43127/userscript/bga-ai-coach.user.js
// @match        https://boardgamearena.com/*
// @match        https://*.boardgamearena.com/*
// @grant        GM.xmlHttpRequest
// @grant        unsafeWindow
// @connect      127.0.0.1
// @connect      localhost
// @run-at       document-start
// ==/UserScript==
`;

export default defineConfig({
  plugins: [userscriptMetadata()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    minify: false,
    sourcemap: true,
    lib: {
      entry: resolve(import.meta.dirname, "src/main.ts"),
      name: "BgaAiCoachUserscript",
      formats: ["iife"],
      fileName: () => "bga-ai-coach.user.js",
    },
  },
});

function userscriptMetadata(): Plugin {
  return {
    name: "bga-ai-coach-userscript-metadata",
    enforce: "post",
    generateBundle(_options, bundle) {
      for (const output of Object.values(bundle)) {
        if (output.type === "chunk" && output.fileName.endsWith(".user.js")) {
          output.code = `${metadata}\n/*\n${iconLicense}\n*/\n${output.code}`;
        }
      }
    },
  };
}
