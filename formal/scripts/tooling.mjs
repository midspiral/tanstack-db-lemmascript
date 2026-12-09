import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DB_ROOT = path.resolve(__dirname, "../..");

export function resolveLsRoot() {
  const candidates = [
    process.env.LEMMASCRIPT_ROOT,
    process.env.LEMMASCRIPT,
    path.resolve(DB_ROOT, "../LemmaScript"),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "tools/dist/lsc.js"))) {
      return path.resolve(dir);
    }
  }
  throw new Error(
    "Cannot find built LemmaScript checkout (tools/dist/lsc.js). Set LEMMASCRIPT_ROOT or clone ../LemmaScript.",
  );
}

export function resolveLscCli() {
  return path.join(resolveLsRoot(), "tools/dist/lsc.js");
}

export function resolveLsqRoot() {
  const candidates = [
    process.env.LEMMASCRIPT_QUINT_ROOT,
    path.resolve(DB_ROOT, "../lemmascript-quint"),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "dist/cli.js"))) {
      return path.resolve(dir);
    }
  }
  throw new Error(
    "Cannot find built lemmascript-quint checkout (dist/cli.js). Set LEMMASCRIPT_QUINT_ROOT or clone ../lemmascript-quint.",
  );
}

export function resolveLsqCli() {
  return path.join(resolveLsqRoot(), "dist/cli.js");
}

export function resolveLsqConnect() {
  return path.join(resolveLsqRoot(), "dist/connect.js");
}
