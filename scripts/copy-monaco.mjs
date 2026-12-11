// Copies Monaco Editor's browser build into public/monaco/vs so the exam
// editor is served from this app, not from a CDN (a lab network may block
// CDNs, and the exam page should not depend on a third-party host).
// Runs on postinstall (also on Vercel) and before dev/build.
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const src = path.join(root, "node_modules", "monaco-editor", "min", "vs");
const destDir = path.join(root, "public", "monaco");
const dest = path.join(destDir, "vs");
const stamp = path.join(destDir, "VERSION");

if (!existsSync(src)) {
  console.warn("[copy-monaco] monaco-editor is not installed; skipped");
  process.exit(0);
}
const version = JSON.parse(readFileSync(path.join(root, "node_modules", "monaco-editor", "package.json"), "utf8")).version;
if (existsSync(stamp) && readFileSync(stamp, "utf8").trim() === version && existsSync(dest)) {
  process.exit(0);
}
rmSync(destDir, { recursive: true, force: true });
mkdirSync(destDir, { recursive: true });
cpSync(src, dest, { recursive: true });
writeFileSync(stamp, `${version}\n`);
console.log(`[copy-monaco] monaco-editor ${version} -> public/monaco/vs`);
