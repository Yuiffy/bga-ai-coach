import { resolve } from "node:path";

import { defineConfig, type Plugin } from "vite";

import packageJson from "./package.json";

const metadata = `// ==UserScript==
// @name         BGA AI Coach
// @namespace    https://github.com/Yuiffy/bga-ai-coach
// @version      ${packageJson.version}
// @description  Local-first rules tutor and learning assistant for Board Game Arena.
// @author       BGA AI Coach contributors
// @license      MIT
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
          output.code = `${metadata}\n${output.code}`;
        }
      }
    },
  };
}
