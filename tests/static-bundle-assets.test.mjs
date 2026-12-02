import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("bundled UI text modules stay in sync with browser assets", async () => {
  const app = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  const bundledApp = await readFile(new URL("../src/assets/app.js.txt", import.meta.url), "utf8");
  const css = await readFile(new URL("../public/styles.css", import.meta.url), "utf8");
  const bundledCss = await readFile(new URL("../src/assets/styles.css.txt", import.meta.url), "utf8");
  assert.equal(bundledApp, app);
  assert.equal(bundledCss, css);
});

test("browser interface uses the official product identity", async () => {
  const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
  const workerConfig = await readFile(new URL("../wrangler.toml", import.meta.url), "utf8");
  const api = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  assert.match(html, /<title>XûQ Official Command Center<\/title>/);
  assert.match(html, /XûQ Official Command Center/);
  assert.match(workerConfig, /APP_NAME = "XûQ Official Command Center"/);
  assert.match(api, /XûQ Official Command Center/);
  assert.doesNotMatch(html, /XûQ Nexus|NEXUS/);
});

test("browser UI has no external font or stylesheet dependency", async () => {
  const css = await readFile(new URL("../public/styles.css", import.meta.url), "utf8");
  const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
  assert.doesNotMatch(css, /@import\s+url\(["']?https?:/i);
  assert.doesNotMatch(html, /<link[^>]+href=["']https?:/i);
});
