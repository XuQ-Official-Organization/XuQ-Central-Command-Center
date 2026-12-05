import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import ts from "typescript";

async function collectTypeScript(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await collectTypeScript(path));
    else if (entry.isFile() && path.endsWith(".ts")) files.push(path);
  }
  return files;
}

function countSqlPlaceholders(sql) {
  let count = 0;
  let quote = null;
  let lineComment = false;
  let blockComment = false;
  for (let index = 0; index < sql.length; index += 1) {
    const current = sql[index];
    const next = sql[index + 1];
    if (lineComment) {
      if (current === "\n") lineComment = false;
      continue;
    }
    if (blockComment) {
      if (current === "*" && next === "/") { blockComment = false; index += 1; }
      continue;
    }
    if (quote) {
      if (current === quote && next === quote) { index += 1; continue; }
      if (current === quote) quote = null;
      continue;
    }
    if (current === "-" && next === "-") { lineComment = true; index += 1; continue; }
    if (current === "/" && next === "*") { blockComment = true; index += 1; continue; }
    if (current === "'" || current === '"' || current === "`") { quote = current; continue; }
    if (current === "?") count += 1;
  }
  return count;
}

test("static SQL prepare().bind() calls provide exactly one value per positional placeholder", async () => {
  const root = new URL("../src/", import.meta.url);
  const files = await collectTypeScript(root.pathname);
  const mismatches = [];

  for (const file of files) {
    const sourceText = await readFile(file, "utf8");
    const source = ts.createSourceFile(file, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const visit = (node) => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
          node.expression.name.text === "bind" && ts.isCallExpression(node.expression.expression)) {
        const prepare = node.expression.expression;
        if (ts.isPropertyAccessExpression(prepare.expression) && prepare.expression.name.text === "prepare") {
          const sqlNode = prepare.arguments[0];
          const staticSql = sqlNode && (
            ts.isStringLiteral(sqlNode) || ts.isNoSubstitutionTemplateLiteral(sqlNode)
          ) ? sqlNode.text : null;
          if (staticSql !== null && !node.arguments.some(ts.isSpreadElement)) {
            const expected = countSqlPlaceholders(staticSql);
            const actual = node.arguments.length;
            if (expected !== actual) {
              const location = source.getLineAndCharacterOfPosition(node.getStart(source));
              mismatches.push(relative(root.pathname, file) + ":" + (location.line + 1) +
                " expected " + expected + " bind values, received " + actual);
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }

  assert.deepEqual(mismatches, [], "SQL positional binding mismatches:\n" + mismatches.join("\n"));
});
