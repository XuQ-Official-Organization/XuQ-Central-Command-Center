import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Script } from "node:vm";

const root = new URL("../", import.meta.url);
const [html, js, publicJs, css, canonicalCss, indexSource, serviceWorker] = await Promise.all([
  readFile(new URL("public/index.html", root), "utf8"),
  readFile(new URL("src/assets/app.js.txt", root), "utf8"),
  readFile(new URL("public/app.js", root), "utf8"),
  readFile(new URL("public/styles.css", root), "utf8"),
  readFile(new URL("src/assets/styles.css.txt", root), "utf8"),\n  readFile(new URL("src/index.ts", root), "utf8"),\n  readFile(new URL("src/assets/sw.js.txt", root), "utf8")
]);

test("mobile More menu exposes every desktop destination outside the primary tabs", () => {
  const desktopViews = new Set(
    [...html.matchAll(/<button class="nav-item(?: active)?" data-view="([^"]+)"/g)].map((match) => match[1])
  );
  const dialog = html.match(/<dialog id="mobile-more-dialog"[\s\S]*?<\/dialog>/)?.[0];
  assert.ok(dialog, "mobile all-modules dialog exists");
  const mobileViews = new Set([...dialog.matchAll(/data-view="([^"]+)"/g)].map((match) => match[1]));
  const expected = [...desktopViews].filter((view) => !["all", "favorites", "recent"].includes(view)).sort();
  assert.deepEqual([...mobileViews].sort(), expected);
});

test("mobile More menu has accessible controls and closes after a destination is selected", () => {
  assert.match(html, /id="mobile-more-toggle"[^>]*aria-haspopup="dialog"[^>]*aria-controls="mobile-more-dialog"[^>]*aria-expanded="false"/);
  assert.match(html, /<dialog id="mobile-more-dialog"[^>]*aria-labelledby="mobile-more-title"/);
  assert.match(js, /mobileMoreToggle\.addEventListener\("click",\s*\(\)\s*=>\s*\{[\s\S]*?mobileMoreDialog\.showModal\(\)/);
  assert.match(js, /mobileMoreDialog\.querySelectorAll\("\[data-view\]"\)[\s\S]*?closeMobileMore/);
  assert.match(js, /mobileMoreDialog\.addEventListener\("close"/);
});

test("mobile More menu receives a compact responsive bottom-sheet layout", () => {
  assert.match(css, /\.mobile-more-dialog\s*\{/);
  assert.match(css, /@media\s*\(max-width:\s*640px\)[\s\S]*?\.mobile-more-dialog\s*\{/);
  assert.match(css, /@media\s*\(max-width:\s*360px\)[\s\S]*?\.mobile-more-grid\s*\{/);
});

test("browser JavaScript source parses without syntax errors", () => {
  assert.doesNotThrow(() => new Script(js, { filename: "src/assets/app.js.txt" }));
});

test("canonical and public stylesheets remain byte-for-byte synchronized", () => {
  assert.equal(canonicalCss, css);
});

test("the More tab indicates when a secondary module is active", () => {
  assert.match(js, /#mobile-more-toggle.*classList\.toggle\("active"/);
  assert.match(css, /\.mobile-nav-item\.active\{color:#c4b5fd;background:#a78bfa18\}/);
});

test("module views hide dashboard-only hero, overview, operations, and portfolio sections", () => {
  assert.match(js, /const portfolioView = \["all", "favorites", "recent"\]\.includes\(view\);/);
  for (const selector of [".hero", ".overview", ".operations-section", ".projects-section"]) {
    assert.ok(js.includes('$(".' + selector.slice(1) + '").hidden = !portfolioView;'), selector + " follows portfolio view visibility");
  }
});

test("public browser bundle stays synchronized with its canonical source", () => {
  assert.equal(publicJs, js);
});

test("GitHub App callback feedback runs only after showNotice is initialized", () => {
  const showNoticeIndex = js.indexOf('const showNotice =');
  const callbackIndex = js.indexOf('if (initialGitHubInstall) {');
  assert.ok(showNoticeIndex >= 0, "showNotice declaration exists");
  assert.ok(callbackIndex > showNoticeIndex, "GitHub callback runs after showNotice initialization");
});


test("touch navigation remains visible and tappable for Android desktop-site viewports", () => {
  assert.ok(css.includes("@media (max-width:900px), (pointer:coarse) and (max-width:1100px)"));
  assert.ok(css.includes(".mobile-nav{position:fixed!important;z-index:1000!important"));
  assert.ok(css.includes(".mobile-nav-item{position:relative;z-index:1;"));
  assert.ok(css.includes("min-height:48px"));
  assert.ok(css.includes("touch-action:manipulation"));
});

test("PWA shell never caches authenticated API responses", () => {
  assert.ok(html.includes('rel="manifest" href="/manifest.webmanifest"'));
  assert.ok(indexSource.includes('pathname === "/sw.js"'));
  assert.ok(serviceWorker.includes('url.pathname.startsWith("/api/")'));
  assert.ok(!serviceWorker.includes('cache.put("/api/'));
  assert.ok(js.includes('navigator.serviceWorker.register("/sw.js"'));
});
