import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const stylesheet = readFileSync(new URL("../src/assets/styles.css.txt", import.meta.url), "utf8");

test("HTML hidden attribute always hides module sections despite component display rules", () => {
  assert.match(stylesheet, /(?:^|\n)\s*\[hidden\]\s*\{\s*display\s*:\s*none\s*!important\s*;?\s*\}/);
});
