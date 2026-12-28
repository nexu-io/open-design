import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { validateManifest } from "@opendesignai/contracts";
import { getMimeType } from "hono/utils/mime";
import postcss from "postcss";
import valueParser from "postcss-value-parser";
import { satisfies } from "semver";
import { parseAst } from "vite";
import { sharedRange } from "./build/hosted.ts";
import { checkDist } from "./check-dist.mjs";
import media from "./media.lock.json" with { type: "json" };
import manifest from "./open-design.json" with { type: "json" };
import pkg from "./package.json" with { type: "json" };

const mediaUrls = new Set(media.files.map(file => file.url));
const metadata = [".vite/manifest.json", ".vite/game.json"];
const releaseFile = /^(?:[A-Za-z0-9_-][\w.-]*\/)*[A-Za-z0-9_-][\w.-]*\.[A-Za-z0-9]+$/;

// Match the platform's public tree, release file and gateway MIME checks.
function publicFiles(directory) {
  const files = new Set();
  function visit(dir) {
    for (const item of readdirSync(join(directory, dir), { withFileTypes: true })) {
      const file = posix.join(dir, item.name);
      assert.ok(!item.isSymbolicLink() && !/\.map$/i.test(file), "Invalid hosted path: " + file);
      if (item.isDirectory()) {
        assert.ok((dir === "" && file === ".vite") || !item.name.startsWith("."), "Hidden directory: " + file);
        visit(file);
        continue;
      }
      assert.ok(item.isFile(), "Unexpected hosted path: " + file);
      if (metadata.includes(file)) continue;
      // The gateway supplies an explicit type for M4A in asset-headers.ts.
      const mime = file.endsWith(".m4a") ? "audio/mp4" : getMimeType(file);
      assert.ok(file.length <= 512 && releaseFile.test(file) && !/\.d\.[cm]?ts$/i.test(file) &&
        mime && !/^(?:text\/(?:html|xml)|application\/(?:xhtml|xml))/i.test(mime), "Unsupported hosted asset: " + file);
      files.add(file);
    }
  }
  visit("");
  assert.ok(files.size <= 5000, "Too many hosted files");
  return files;
}

function resource(files, file, id) {
  assert.ok(typeof id === "string" && !/^(?:\/|[a-z]+:)|[\\?#%]/i.test(id), "Non-relative hosted resource: " + id);
  const target = posix.join(posix.dirname(file), id);
  assert.ok(files.has(target), "Missing hosted resource: " + target);
  return target;
}

function checkStyles(files, file, source) {
  const css = postcss.parse(source);
  css.walkAtRules("import", () => assert.fail("Unbundled hosted CSS import"));
  css.walkDecls(decl => valueParser(decl.value).walk(node => {
    if (node.type !== "function" || node.value.toLowerCase() !== "url") return;
    const url = node.nodes[0]?.value;
    if (/^background(?:-image)?$/i.test(decl.prop) && mediaUrls.has(url)) return;
    if (!url?.startsWith("data:") && !url?.startsWith("#")) resource(files, file, url);
  }));
}

function checkModule(files, file, source, shared, scripts, classic = false) {
  const program = parseAst(source);
  if (file === "App.js") {
    assert.ok(program.body.some(node => node.type === "ExportNamedDeclaration" &&
      (node.declaration?.id?.name === "mount" || node.specifiers.some(specifier => specifier.exported.name === "mount"))),
      "Missing hosted mount export");
  }
  const imports = new Set();
  const dynamicImports = new Set();
  function dependency(id, list) {
    assert.equal(typeof id, "string", "Non-literal module import in " + file);
    if (id.startsWith("./") || id.startsWith("../")) {
      assert.ok(id.endsWith(".js"), "Expected a browser JS import: " + id);
      list.add(resource(files, file, id));
    } else {
      shared[id] = sharedRange(id);
    }
  }
  const stack = [program];
  while (stack.length) {
    const node = stack.pop();
    // Classic URL scripts cannot rely on the entry's import map or module syntax.
    if (classic && (node.type === "ImportDeclaration" || node.type === "ImportExpression" ||
        node.type.startsWith("Export") || (node.type === "MetaProperty" && node.meta.name === "import"))) {
      assert.fail("Module syntax in standalone script: " + file);
    }
    if (node.type === "ImportExpression") {
      assert.equal(node.source.type, "Literal", "Unexpected computed module import in " + file);
      dependency(node.source.value, dynamicImports);
    }
    if (["ExportAllDeclaration", "ExportNamedDeclaration", "ImportDeclaration"].includes(node.type) && node.source) {
      dependency(node.source.value, imports);
    }
    if (node.type === "NewExpression" && node.callee.name === "URL" &&
        node.arguments[1]?.object?.type === "MetaProperty") {
      const [arg] = node.arguments;
      const url = arg.type === "TemplateLiteral" && !arg.expressions.length ? arg.quasis[0].value.cooked : arg.value;
      if (typeof url === "string") {
        const asset = resource(files, file, url);
        if (asset.endsWith(".js")) scripts.add(asset);
      } else {
        // Vite emits a URL.href variable for an imported resource. The
        // initializer itself is visited and checked below.
        assert.ok(arg.type === "Identifier" && program.body.some(statement =>
          statement.type === "VariableDeclaration" && statement.declarations.some(({ id, init }) =>
            id.name === arg.name && init?.type === "MemberExpression" && init.property.name === "href" &&
            init.object.type === "NewExpression" && init.object.callee.name === "URL" &&
            init.object.arguments[0]?.type === "Literal" && init.object.arguments[1]?.object?.type === "MetaProperty")),
        "Unknown hosted asset URL in " + file);
      }
    }
    // The shared SPA classifier reserves the literal prefix "/editor-assets".
    // An actual asset below that prefix must not be fetched by a hosted build.
    if (node.type === "Literal" || node.type === "TemplateElement") {
      const text = node.type === "Literal" ? node.value : node.value.cooked;
      if (typeof text === "string") assert.ok(!text.includes("/editor-assets/"), "Legacy asset URL in " + file);
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) {
        for (const item of child) if (item?.type) stack.push(item);
      } else if (child?.type) stack.push(child);
    }
  }
  return { imports, dynamicImports };
}

export async function checkHosted(directory) {
  const files = publicFiles(directory);
  const read = file => readFileSync(join(directory, file), "utf8");
  const chunks = JSON.parse(read(metadata[0]));
  const game = JSON.parse(read(metadata[1]));
  assert.deepEqual(game.manifest, manifest);
  assert.deepEqual(validateManifest(game.manifest), []);
  const entries = Object.values(chunks).filter(chunk => chunk.isEntry);
  assert.equal(entries.length, 1, "Expected one Game entry");
  const [entry] = entries;
  assert.equal(entry.file, "App.js");
  assert.ok(Array.isArray(entry.css) && entry.css.length === 1, "Expected one hosted entry stylesheet");
  const styles = [...files].filter(file => file.endsWith(".css"));
  assert.deepEqual(entry.css, styles);
  for (const file of styles) checkStyles(files, file, read(file));
  const shared = {};
  const scripts = new Set();
  const visited = new Set([entry.file]);
  for (const file of visited) {
    assert.ok(files.has(file) && chunks[file]?.file === file, "Missing hosted chunk: " + file);
    if (file !== entry.file) assert.ok(!chunks[file].css?.length, "Unexpected lazy stylesheet in " + file);
    const graph = checkModule(files, file, read(file), shared, scripts);
    for (const [kind, dependencies] of Object.entries(graph)) {
      assert.deepEqual([...dependencies].sort(), [...chunks[file][kind]].sort(), file + " " + kind);
      for (const target of dependencies) visited.add(target);
    }
  }
  for (const script of scripts) checkModule(files, script, read(script), shared, scripts, true);
  for (const file of files) {
    if (file.endsWith(".js")) assert.ok(visited.has(file) || scripts.has(file), "Unreferenced script: " + file);
  }
  assert.deepEqual(visited, new Set(Object.keys(chunks)), "Unreachable hosted chunks");
  assert.ok(entry.dynamicImports.length, "Missing lazy Game workspace");
  assert.deepEqual(game.shared, shared, "Hosted shared imports do not match the modules");
  for (const id of ["react", "react-dom/client"]) assert.ok(shared[id], "Missing shared import " + id);
  for (const [id, range] of Object.entries(shared)) {
    const name = id.split("/").slice(0, id.startsWith("@") ? 2 : 1).join("/");
    assert.ok(satisfies(pkg.devDependencies[name], range), "Invalid shared range for " + id);
  }
  await checkDist(directory, entry.css);
  return { files: [...files].sort(), modules: visited.size, shared: Object.keys(shared).length };
}

if (import.meta.main) {
  const result = await checkHosted(join(import.meta.dirname, "out/hosted/dist"));
  console.log(`Verified ${result.files.length} hosted files, ${result.modules} modules and ${result.shared} shared imports.`);
}
