import assert from "node:assert/strict";
import { transform } from "lightningcss";

// Check the shipped selectors after minification. A scope buried in :is()
// cannot establish the product boundary for the platform artifact checker.
function anchored(selector) {
  const relation = selector.find(part => part.type === "combinator");
  if (relation && !["child", "descendant", "pseudo-element"].includes(relation.value)) return false;
  for (const part of selector) {
    if (part.type === "combinator") break;
    if (part.type === "attribute" && part.name === "data-od-product" && !part.namespace &&
        part.operation?.operator === "equal" && part.operation.value === "game" &&
        part.operation.caseSensitivity !== "ascii-case-insensitive") return true;
    if (part.type === "pseudo-class" && part.kind === "where" &&
        part.selectors.length && part.selectors.every(anchored)) return true;
  }
  return false;
}

export function checkBuiltStyles(filename, css) {
  assert.doesNotMatch(css, /@layer\s+properties\b|--lightningcss-(?:light|dark)\b/, filename);
  transform({
    filename, code: Buffer.from(css),
    visitor: {
      Rule: {
        style({ value }) {
          assert.ok(value.selectors.every(anchored),
            `globals.styles in ${filename} at ${value.loc.line + 1}:${value.loc.column} needs an outer Game anchor`);
        },
      },
    },
  });
}
