import { access, readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function existing(url) {
  try { await access(fileURLToPath(url)); return url; } catch {}
  if (url.pathname.endsWith(".js")) {
    const tsCandidate = new URL(url.href);
    tsCandidate.pathname = tsCandidate.pathname.slice(0, -3) + ".ts";
    try { await access(fileURLToPath(tsCandidate)); return tsCandidate; } catch {}
  }
  for (const suffix of [".ts", ".tsx", ".js", ".mjs"]) {
    const candidate = new URL(url.href);
    candidate.pathname += suffix;
    try { await access(fileURLToPath(candidate)); return candidate; } catch {}
  }
  return null;
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "server-only") {
    return { url: "data:text/javascript,export default {};", shortCircuit: true };
  }
  if (specifier.startsWith("@/")) {
    const url = await existing(pathToFileURL(path.join(root, "src", specifier.slice(2))));
    if (url) return { url: url.href, shortCircuit: true };
  }
  if (specifier.startsWith(".") || specifier.startsWith("/")) {
    const base = new URL(specifier, context.parentURL);
    const url = await existing(base);
    if (url) return { url: url.href, shortCircuit: true };
  }
  try {
    return await nextResolve(specifier, context);
  } catch (error) {
    if (specifier.startsWith("next/")) {
      return nextResolve(`${specifier}.js`, context);
    }
    throw error;
  }
}

export async function load(url, context, nextLoad) {
  if (url.endsWith(".ts") || url.endsWith(".tsx")) {
    const source = await readFile(fileURLToPath(url), "utf8");
    const result = ts.transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        jsx: ts.JsxEmit.ReactJSX,
        sourceMap: false,
      },
      fileName: fileURLToPath(url),
    });
    return { format: "module", source: result.outputText, shortCircuit: true };
  }
  return nextLoad(url, context);
}
