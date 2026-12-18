import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const HTML_FILES = ["index.html", "embed.html", "quote.html", "setup.html"];
const IGNORED_URL_PREFIXES = [
  "http://",
  "https://",
  "mailto:",
  "sms:",
  "#",
  "data:",
  "tel:",
  "javascript:",
];

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function readText(rootDir, rel, errors) {
  const full = path.join(rootDir, rel);
  if (!isFile(full)) {
    errors.push(`${rel}: file does not exist`);
    return null;
  }
  return fs.readFileSync(full, "utf8");
}

function checkZips(rootDir, errors) {
  const text = readText(rootDir, "zips.json", errors);
  if (text === null) return;

  let data;
  try {
    data = JSON.parse(text);
  } catch (err) {
    errors.push(`zips.json: invalid JSON (${err.message})`);
    return;
  }

  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    errors.push("zips.json: top-level value must be a JSON object");
    return;
  }

  const keys = Object.keys(data);
  if (keys.length < 30000) {
    errors.push(
      `zips.json: expected at least 30000 keys, found ${keys.length}`
    );
  }

  for (const key of keys) {
    if (!/^\d{5}$/.test(key)) {
      errors.push(`zips.json: invalid key "${key}" (must be 5 digits)`);
    }
    const value = data[key];
    if (!Array.isArray(value) || value.length !== 2) {
      errors.push(`zips.json: "${key}" must map to [lat, lng]`);
      continue;
    }
    const [lat, lng] = value;
    if (
      typeof lat !== "number" ||
      !Number.isFinite(lat) ||
      lat < -90 ||
      lat > 90
    ) {
      errors.push(`zips.json: "${key}" has invalid latitude ${String(lat)}`);
    }
    if (
      typeof lng !== "number" ||
      !Number.isFinite(lng) ||
      lng < -180 ||
      lng > 180
    ) {
      errors.push(`zips.json: "${key}" has invalid longitude ${String(lng)}`);
    }
  }
}

function checkCalcJs(rootDir, errors) {
  const code = readText(rootDir, "calc.js", errors);
  if (code === null) return;
  try {
    new vm.Script(code, { filename: "calc.js" });
  } catch (err) {
    errors.push(`calc.js: JavaScript syntax error (${err.message})`);
  }
}

function checkHtmlFile(rootDir, rel, errors) {
  const html = readText(rootDir, rel, errors);
  if (html === null) return;

  if (!/<!doctype\s+html/i.test(html)) {
    errors.push(`${rel}: missing <!doctype html>`);
  }

  if (!/<meta\b[^>]*\bname\s*=\s*["']?viewport["']?[^>]*>/i.test(html)) {
    errors.push(`${rel}: missing viewport meta tag`);
  }

  // Collect inline script blocks and strip script/style bodies before scanning
  // for asset references so template-literal markup inside JS is ignored.
  let stripped = html;
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  let match;
  while ((match = scriptRe.exec(html)) !== null) {
    const attrs = match[1] || "";
    const code = match[2] || "";
    if (!/\bsrc\s*=/i.test(attrs)) {
      try {
        new vm.Script(code, { filename: `${rel} (inline script)` });
      } catch (err) {
        errors.push(
          `${rel}: inline script syntax error (${err.message})`
        );
      }
    }
  }
  stripped = stripped
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, "");

  const attrRe = /\b(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
  while ((match = attrRe.exec(stripped)) !== null) {
    const raw = (match[1] ?? match[2] ?? match[3] ?? "").trim();
    if (!raw) continue;
    const lower = raw.toLowerCase();
    if (IGNORED_URL_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
      continue;
    }
    // Strip query/hash and decode basic entities/escapes
    const clean = raw.split("#")[0].split("?")[0].replace(/&amp;/g, "&");
    if (!clean) continue;
    if (/^[a-z][a-z0-9+.-]*:/i.test(clean)) continue; // other schemes
    let decoded = clean;
    try {
      decoded = decodeURIComponent(clean);
    } catch {
      // keep as-is
    }
    const target = path.resolve(rootDir, decoded.replace(/^\/+/, ""));
    const rootResolved = path.resolve(rootDir);
    const insideRoot =
      target === rootResolved ||
      target.startsWith(rootResolved + path.sep);
    if (!insideRoot || !isFile(target)) {
      errors.push(`${rel}: missing local asset "${raw}"`);
    }
  }

  // Security guards
  if (/\beval\s*\(/.test(html)) {
    errors.push(`${rel}: forbidden eval( usage`);
  }
  if (/\bdocument\s*\.\s*write\s*\(/.test(html)) {
    errors.push(`${rel}: forbidden document.write( usage`);
  }
  if (
    /\.innerHTML\s*=\s*[^;\n]*(?:location\s*\.\s*hash|window\s*\.\s*location\s*\.\s*hash)/.test(
      html
    ) ||
    /(?:location\s*\.\s*hash|window\s*\.\s*location\s*\.\s*hash)[^;\n]*\.innerHTML\s*=/.test(
      html
    )
  ) {
    errors.push(
      `${rel}: forbidden direct assignment of location.hash to innerHTML`
    );
  }
}

function checkSitemapAndRobots(rootDir, errors) {
  const robots = readText(rootDir, "robots.txt", errors);
  if (robots !== null && robots.trim().length === 0) {
    errors.push("robots.txt: file is empty");
  }

  const xml = readText(rootDir, "sitemap.xml", errors);
  if (xml === null) return;

  const locRe = /<loc>\s*([\s\S]*?)\s*<\/loc>/gi;
  const locs = [];
  let m;
  while ((m = locRe.exec(xml)) !== null) {
    locs.push(m[1].trim());
  }
  if (locs.length === 0) {
    errors.push("sitemap.xml: no <loc> URLs found");
  }

  const rootResolved = path.resolve(rootDir);
  for (const loc of locs) {
    let url;
    try {
      url = new URL(loc);
    } catch {
      errors.push(`sitemap.xml: invalid URL "${loc}"`);
      continue;
    }
    let pathname = url.pathname;
    try {
      pathname = decodeURIComponent(pathname);
    } catch {
      // keep as-is
    }
    let rel = pathname.replace(/^\/+/, "");
    if (rel === "") rel = "index.html";
    const target = path.resolve(rootResolved, rel);
    const insideRoot =
      target === rootResolved ||
      target.startsWith(rootResolved + path.sep);
    if (!insideRoot || !isFile(target)) {
      errors.push(`sitemap.xml: URL "${loc}" does not map to an existing file`);
    }
  }
}

export function checkSiteInvariants(rootDir) {
  const errors = [];
  const root = path.resolve(rootDir);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    return { ok: false, errors: [`root directory does not exist: ${root}`] };
  }

  checkZips(root, errors);
  checkCalcJs(root, errors);
  for (const file of HTML_FILES) {
    checkHtmlFile(root, file, errors);
  }
  checkSitemapAndRobots(root, errors);

  return { ok: errors.length === 0, errors };
}

const isCli =
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  const rootDir = process.argv[2]
    ? path.resolve(process.argv[2])
    : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const result = checkSiteInvariants(rootDir);
  if (!result.ok) {
    console.error(`Site invariant check FAILED (${result.errors.length} error(s)):`);
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
  console.log("Site invariant check passed.");
}
