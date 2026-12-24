// Собирает vendor/anthropic.js. Само приложение остаётся без сборки: в репозитории лежит готовый файл.
import { build } from "esbuild";
import { readFileSync } from "node:fs";

const { version } = JSON.parse(readFileSync("node_modules/@anthropic-ai/sdk/package.json", "utf8"));
await build({
  entryPoints: ["vendor/anthropic-entry.mjs"],
  outfile: "vendor/anthropic.js",
  bundle: true, minify: true, format: "esm", platform: "browser", target: ["es2020", "safari15"], legalComments: "none",
  banner: { js: `/*! @anthropic-ai/sdk ${version}, Copyright 2023 Anthropic, PBC, Apache-2.0 (github.com/anthropics/anthropic-sdk-typescript). Built by npm run build:anthropic */` }
});
console.log("vendor/anthropic.js:", version);
