import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
const css = await readFile(new URL("../public/styles.css", import.meta.url), "utf8");

test("keyboard users can skip repeated navigation to the main landmark", () => {
  assert.match(html, /<a class="skip-link" href="#main-content">Skip to main content<\/a>/);
  assert.match(html, /<main id="main-content" class="main-content" tabindex="-1">/);
  assert.equal((html.match(/class="skip-link"/g) || []).length, 1);
  assert.equal((html.match(/id="main-content"/g) || []).length, 1);
});

test("skip navigation is visible on keyboard focus and respects reduced motion", () => {
  assert.match(css, /\.skip-link:focus,\.skip-link:focus-visible\s*\{/);
  assert.match(css, /\.skip-link:focus-visible\s*\{[^}]*outline:/s);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{\s*\.skip-link\s*\{\s*transition:\s*none/s);
});

test("touch-first navigation retains a minimum 48px target height", () => {
  assert.match(css, /\.mobile-nav-item\s*\{[^}]*min-height:\s*48px/s);
});
