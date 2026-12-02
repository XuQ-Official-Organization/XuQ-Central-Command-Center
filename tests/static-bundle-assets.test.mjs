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
