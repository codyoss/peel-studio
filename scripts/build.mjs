import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const distDir = path.join(root, "dist");
fs.mkdirSync(distDir, { recursive: true });

// 1. Bundle frontend JS for single-file MCP App HTML
const appJsResult = await esbuild.build({
  entryPoints: [path.join(root, "src/app/main.ts")],
  bundle: true,
  format: "esm",
  target: "es2022",
  minify: true,
  write: false,
});

const bundledJs = appJsResult.outputFiles[0].text;
const css = fs.readFileSync(path.join(root, "src/app/styles.css"), "utf-8");
const template = fs.readFileSync(path.join(root, "src/app/index.html"), "utf-8");

const finalHtml = template
  .replace("/* __INLINE_CSS__ */", () => css)
  .replace("/* __INLINE_JS__ */", () => bundledJs);

const htmlOut = path.join(distDir, "app.html");
fs.writeFileSync(htmlOut, finalHtml, "utf-8");

// 2. Bundle MCP stdio server (keep node built-ins external, bundle zod & MCP SDK)
await esbuild.build({
  entryPoints: [path.join(root, "src/server.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  outfile: path.join(distDir, "server.mjs"),
  banner: {
    js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
  },
});

console.log(`Built dist/app.html (${(Buffer.byteLength(finalHtml) / 1024).toFixed(1)} KB) and dist/server.mjs`);
