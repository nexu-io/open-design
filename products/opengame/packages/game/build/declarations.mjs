import { cpSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import ts from "typescript";

// The full graph has already passed tsc --noEmit. Emit the public boundary
// in isolation so no Studio paths or private adapter declarations are shipped.
const fileName = "src/App.tsx";
const result = ts.transpileDeclaration(readFileSync(fileName, "utf8"), {
  fileName,
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  // CSS is loaded by the emitted JavaScript. There is no source stylesheet
  // beside the declaration in the package.
  transformers: {
    afterDeclarations: [() => (source) => ts.factory.updateSourceFile(source,
      source.statements.filter(statement => !(ts.isImportDeclaration(statement) &&
        !statement.importClause && statement.moduleSpecifier.text.endsWith(".css"))))],
  },
  reportDiagnostics: true,
});
if (result.diagnostics?.length) {
  throw new Error(result.diagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n")).join("\n"));
}
writeFileSync("dist/App.d.ts", result.outputText);
rmSync("out/npm/dist", { recursive: true, force: true });
cpSync("dist", "out/npm/dist", { recursive: true });
