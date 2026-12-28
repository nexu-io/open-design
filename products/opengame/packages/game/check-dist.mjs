import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { productBasePath } from "@opendesignai/contracts";
import { checkBuiltStyles } from "./build/check-styles.mjs";
import { checkProduct } from "@opendesignai/contracts/testing";
import { Window } from "happy-dom";
import { parseAst } from "vite";
import manifest from "./open-design.json" with { type: "json" };
import pkg from "./package.json" with { type: "json" };

const stylesheet = /\.css$/i;
// Vite library mode ignores assetsInlineLimit. Check emitted payloads in every
// chunk, allowing runtime data URL prefixes and the URL-encoded SVG masks.
const embeddedMedia = /data:(?:image|audio|video)\/[\w.+-]+(?:;[\w.-]+=[\w.-]+)*;base64,[\w+/]/i;
const webStorage = /\b(?:localStorage|sessionStorage)\b/;
const otherBrowserApis = /\b(?:indexedDB|serviceWorker|BroadcastChannel)\b|\bdocument\s*(?:(?:\?\.|\.)\s*cookie\b|(?:\?\.)?\[\s*["']cookie["']\s*\])/;
const bundledReact = /react\.transitional\.element|Minified React error #|__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE|useNavigate\(\) may be used only in the context of a <Router>/;
// Rolldown 1.3.4 emits this diagnostic in its virtual runtime for dynamic require.
const requireDiagnostic = "in an environment that doesn't expose the `require` function. See https://rolldown.rs/in-depth/bundling-cjs#require-external-modules";
const requiresPeer = /\b(?:__)?require\s*\(\s*["'](?:react(?:-dom|-router)?|@opendesignai\/(?:contracts|shell-sdk))(?=[/"'])/;

const storageName = /^(localStorage|sessionStorage)$/;
const blockTypes = new Set(["BlockStatement", "ForStatement", "ForInStatement", "ForOfStatement", "CatchClause", "SwitchStatement"]);
const functionTypes = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);

function unwrap(node) {
  while (node?.type === "ChainExpression" || node?.type === "SequenceExpression") {
    node = node.expression ?? node.expressions.at(-1);
  }
  return node;
}

function nameOf(node) {
  const value = unwrap(node);
  if (value?.type === "MemberExpression") return nameOf(value.property);
  return value?.name ?? value?.value;
}

function declare(scope, name, value) {
  if (Object.hasOwn(scope, name)) scope[name].push(value);
  else scope[name] = [value];
}

// Each minified function can reuse the same identifier for unrelated values.
// Record declarations before checking reads, including references in closures.
function usesWebStorage(program, source, file) {
  const scopes = new WeakMap();
  const calls = [], properties = [], writes = [];
  const stack = [[program, null, null, null]];
  while (stack.length) {
    const [node, outer, parent, enclosing] = stack.pop();
    if (node.type === "ImportExpression") assert.equal(node.source.type, "Literal", "Computed import in " + file);
    if (node.type === "Identifier" && storageName.test(node.name)) return true;
    const fn = functionTypes.has(node.type);
    const boundary = fn || node.type === "Program";
    const scope = boundary || blockTypes.has(node.type) ? Object.create(outer) : outer;
    const functionScope = boundary ? scope : enclosing;
    if (node.type === "CatchClause" && node.param?.type === "Identifier") declare(scope, node.param.name, null);
    if (node.type === "Identifier") scopes.set(node, scope);
    if (node.type === "FunctionDeclaration" && node.id) declare(outer, node.id.name, node);
    if (fn) {
      const executor = parent.type === "NewExpression" && nameOf(parent.callee) === "Promise";
      for (const param of node.params) {
        if (param.type === "Identifier") declare(scope, param.name, executor ? node : null);
      }
    }
    if (node.type === "ImportSpecifier" && parent.source.value === "react") declare(scope, node.local.name, node);
    if (node.type === "VariableDeclarator") {
      const target = parent.kind === "var" ? functionScope : scope;
      if (node.id.type === "Identifier") declare(target, node.id.name, node.init);
      if (node.id.type === "ArrayPattern" && node.init?.type === "ArrayExpression") {
        for (const [index, item] of node.id.elements.entries()) {
          if (item?.type === "Identifier") declare(target, item.name, node.init.elements[index]);
        }
      }
    }
    if (node.type === "AssignmentPattern" && node.left.type === "Identifier") declare(scope, node.left.name, node.right);
    if (node.type === "AssignmentExpression" && node.left.type === "Identifier") writes.push([scope, node]);
    if (node.type === "MemberExpression" && node.computed) properties.push(node.property);
    if (node.type === "Property" && (node.computed || parent.type === "ObjectPattern")) properties.push(node.key);
    if (node.type === "BinaryExpression" && node.operator === "in") properties.push(node.left);
    if (node.type === "CallExpression" || node.type === "NewExpression") calls.push(node);
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) {
        for (const item of child) if (item?.type) stack.push([item, scope, node, functionScope]);
      } else if (child?.type) stack.push([child, scope, node, functionScope]);
    }
  }
  for (const [scope, node] of writes) {
    (scope[node.left.name] ??= []).push(node.operator === "=" ? node.right : null);
  }

  // Only proven function callbacks and literal code may be executed. An
  // imported value, member read or compound write cannot establish that.
  function safeArgument(node, timer, active = new Set()) {
    if (!node || active.has(node) || active.size >= 16) return false;
    if (timer && functionTypes.has(node.type)) return true;
    if (node.type === "Literal") return typeof node.value === "string" && !webStorage.test(node.value);
    if (node.type === "TemplateLiteral" && !node.expressions.length) return !webStorage.test(node.quasis[0].value.cooked);
    const next = new Set(active).add(node);
    if (node.type === "Identifier") {
      const bindings = scopes.get(node)?.[node.name];
      return Boolean(bindings?.length) && bindings.every(value => safeArgument(value, timer, next));
    }
    if (timer && node.type === "CallExpression" && node.callee.type === "Identifier" &&
        scopes.get(node.callee)?.[node.callee.name]?.[0]?.imported?.name === "useCallback") {
      return safeArgument(node.arguments[0], true, next);
    }
    return false;
  }

  function alternatives(items) {
    const unique = new Set(items);
    if (unique.size > 32) throw new Error("Too many computed key alternatives in Game artifact");
    return unique.size ? [...unique] : [undefined];
  }

  function joinValues(left, right, suffix = "") {
    return alternatives(left.flatMap(a => right.map(b =>
      typeof a === "string" && typeof b === "string" ? a + b + suffix : undefined)));
  }

  // Key expressions can refer back to themselves. Bound both the active
  // dependency chain and the number of alternatives before concatenation.
  function values(node, active = new Set()) {
    if (!node || active.has(node) || active.size >= 16) return [undefined];
    const next = new Set(active).add(node);
    const read = expr => values(expr, next);
    return alternatives(resolveValues(node, read));
  }

  function resolveValues(node, read) {
    if (node.type === "Identifier") {
      const bindings = scopes.get(node)?.[node.name];
      return bindings ? bindings.flatMap(read) : [undefined];
    }
    if (node.type === "Literal") return [typeof node.value === "string" ? node.value : undefined];
    if (node.type === "ConditionalExpression") return [...read(node.consequent), ...read(node.alternate)];
    if (node.type === "LogicalExpression") return [...read(node.left), ...read(node.right)];
    if (node.type === "BinaryExpression" && node.operator === "+") {
      return joinValues(read(node.left), read(node.right));
    }
    if (node.type === "TemplateLiteral") {
      let parts = [node.quasis[0].value.cooked];
      for (const [index, expression] of node.expressions.entries()) {
        parts = joinValues(parts, read(expression), node.quasis[index + 1].value.cooked);
      }
      return parts;
    }
    if (node.type === "MemberExpression" && node.object.type === "Identifier") {
      const key = nameOf(node.property);
      const bindings = scopes.get(node.object)?.[node.object.name];
      if (!bindings?.length || key === undefined) return [undefined];
      return bindings.flatMap(binding => {
        if (binding?.type !== "ObjectExpression") return [undefined];
        const field = binding.properties.find(entry => nameOf(entry.key) === key);
        return read(field?.value);
      });
    }
    return unwrap(node) !== node ? read(unwrap(node)) : [undefined];
  }

  // A computed method name is a string expression. A local function alias
  // instead points at another callee, including through indirect calls.
  function calleeNames(input, seen = new Set()) {
    const node = unwrap(input);
    if (!node || seen.has(node)) return [];
    seen.add(node);
    if (node.type === "Identifier") {
      const bindings = scopes.get(node)?.[node.name] ?? [];
      return [node.name, ...bindings.flatMap(binding => calleeNames(binding, seen))];
    }
    if (node.type === "MemberExpression") return node.computed ? values(node.property) : [node.property.name];
    if (node.type === "ConditionalExpression" || node.type === "LogicalExpression") {
      return [...calleeNames(node.consequent ?? node.left, seen), ...calleeNames(node.alternate ?? node.right, seen)];
    }
    return [];
  }

  for (const call of calls) {
    let callee = unwrap(call.callee);
    let args = call.arguments;
    if (nameOf(callee) === "call") {
      callee = unwrap(callee.object);
      args = args.slice(1);
    }
    const receiver = unwrap(callee?.object);
    for (const method of calleeNames(callee)) {
      if (["Reflect", "Object"].includes(nameOf(receiver)) &&
          ["get", "set", "has", "hasOwn", "deleteProperty", "getOwnPropertyDescriptor", "defineProperty"].includes(method)) {
        properties.push(args[1]);
      }
      const timer = method === "setTimeout" || method === "setInterval";
      const constructor = method === "Function" || (method === "constructor" && functionTypes.has(receiver?.type));
      if (timer || constructor || method === "eval") {
        const inputs = constructor ? args : args.slice(0, 1);
        if (inputs.some(code => !safeArgument(code, timer))) return true;
      }
    }
  }
  return properties.some(property => {
    if (!property) return false;
    const keys = values(property);
    return keys.some(key => storageName.test(key)) ||
      (keys.includes(undefined) && webStorage.test(source.slice(property.start, property.end)));
  });
}

async function checkCssScope(stylesheets) {
  if (!stylesheets.size) return;

  const window = new Window({ url: new URL(productBasePath(manifest.name), "http://localhost").href });
  const { document } = window;
  try {
    const styles = [...stylesheets.values()].map((source) => {
      const style = document.createElement("style");
      style.textContent = source;
      Object.defineProperty(style, "sheet", { value: null });
      return style;
    });
    const report = await checkProduct({
      manifest,
      document,
      mount(element) {
        document.head.append(...styles);
        const content = element.appendChild(document.createElement("main"));
        return {
          unmount() {
            for (const style of styles) style.remove();
            content.remove();
          },
        };
      },
    });
    const checks = report.checks.filter(({ id }) => id === "globals.styles");
    assert.ok(checks.length, "The contract did not run globals.styles");
    for (const check of checks) {
      assert.equal(check.status, "pass", `globals.styles in ${[...stylesheets.keys()].join(", ")}\n${check.details.join("\n")}`);
    }
  } finally {
    await window.close();
  }
}

export async function checkDist(directory, entryStyles = []) {
  directory = resolve(directory);
  const entry = basename(pkg.exports["./App"]);
  const files = readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((file) => file.isFile() && (stylesheet.test(file.name) || /\.(?:[cm]?js|html)$/.test(file.name)))
    .map((file) => join(file.parentPath, file.name));
  assert.ok(files.includes(join(directory, entry)), "Missing built mount entry");

  const imports = new Set();
  const cssImports = new Set(entryStyles.map(file => resolve(directory, file)));
  const stylesheets = new Map();
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    assert.ok(!embeddedMedia.test(source), "Inline Base64 media in " + file + ". Use the Game media lock or remove the sample.");
    const message = file + " uses a raw browser storage or messaging API";
    assert.doesNotMatch(source, otherBrowserApis, message);
    assert.doesNotMatch(source, /__OM_SOURCE_PRODUCT__|__OM_IP_COUNTRY__|openmotion-preview-origin/,
      file + " reads standalone product settings");
    if (stylesheet.test(file)) stylesheets.set(file, source);
    if (!/\.[cm]?js$/.test(file)) {
      assert.doesNotMatch(source, webStorage, message);
      continue;
    }
    const program = parseAst(source);
    assert.ok(!usesWebStorage(program, source, file), message);
    assert.doesNotMatch(source, bundledReact, file + " embeds a React or React Router runtime");
    const commonJS = file + " loads a host peer through CommonJS";
    assert.doesNotMatch(source, requiresPeer, commonJS);
    assert.ok(!source.includes(requireDiagnostic), commonJS);
    for (const node of program.body) {
      if (node.type !== "ImportDeclaration") continue;
      const id = node.source.value;
      imports.add(id);
      if (!stylesheet.test(id)) continue;
      assert.match(id, /^\.\.?\//, `Stylesheet import must be relative in ${file}: ${id}`);
      cssImports.add(resolve(dirname(file), id));
    }
  }
  for (const id of ["react", "react/jsx-runtime", "react-dom/client", "react-router", "@opendesignai/shell-sdk"]) {
    assert.ok(imports.has(id), "Missing external ESM import for " + id);
  }
  for (const css of cssImports) assert.ok(stylesheets.has(css), "Missing stylesheet " + css);
  for (const css of stylesheets.keys()) assert.ok(cssImports.has(css), "Unreferenced stylesheet " + css);
  for (const [file, css] of stylesheets) checkBuiltStyles(file, css);
  await checkCssScope(stylesheets);
  return files.length;
}

if (import.meta.main) {
  const count = await checkDist(join(import.meta.dirname, "dist"));
  console.log("Checked " + count + " Game artifact file(s) for host peers, browser isolation, and stylesheet references and scope.");
}
