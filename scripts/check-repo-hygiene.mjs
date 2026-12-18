import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const TEXT_EXTENSIONS = new Set([
  ".js",
  ".mjs",
  ".html",
  ".css",
  ".xml",
  ".txt",
  ".yml",
  ".yaml",
]);

const SKIPPED_DIRECTORIES = new Set([".git", "node_modules", "tests"]);

const beginToken = ["BEGIN", ""].join(" ");
const privateKeyToken = ["PRIVATE", "KEY"].join(" ");
const SECRET_PATTERNS = [
  { label: "Stripe live secret", pattern: new RegExp(["sk", "live", "_"].join("")) },
  { label: "GitHub classic token", pattern: new RegExp(["gh", "p", "_"].join("")) },
  { label: "GitHub fine-grained token", pattern: new RegExp(["github", "_", "pat", "_"].join("")) },
  {
    label: "AWS access key",
    pattern: new RegExp(["AKI", "A", "[0-9A-Z]{16}"].join("")),
  },
  { label: "private key", pattern: new RegExp(`${beginToken}.*${privateKeyToken}`) },
];

const MERGE_CONFLICT_PATTERN = /^(?:<<<<<<<|=======|>>>>>>>)/m;
const LOCALHOST_URL_PATTERN = /\bhttps?:\/\/(?:localhost|127(?:\.0){2}\.1)(?::\d{1,5})?(?:[/?#][^\s"'`<>]*)?/gi;

function pushError(errors, message) {
  errors.push(message);
}

function parseCalculator(rootDir, errors) {
  const calcPath = path.join(rootDir, "calc.js");

  try {
    const source = fs.readFileSync(calcPath, "utf8");
    new vm.Script(source, { filename: calcPath });
  } catch (error) {
    pushError(errors, `calc.js must parse cleanly: ${error.message}`);
  }
}

function parseZips(rootDir, errors) {
  const zipsPath = path.join(rootDir, "zips.json");

  try {
    const value = JSON.parse(fs.readFileSync(zipsPath, "utf8"));
    if (
      value === null ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      Object.keys(value).length === 0
    ) {
      pushError(errors, "zips.json must contain a non-empty JSON object.");
    }
  } catch (error) {
    pushError(errors, `zips.json must parse cleanly: ${error.message}`);
  }
}

function collectTextFiles(rootDir, errors) {
  const files = [];

  function visit(directory) {
    let entries;

    try {
      entries = fs.readdirSync(directory, { withFileTypes: true });
    } catch (error) {
      pushError(errors, `Unable to scan ${directory}: ${error.message}`);
      return;
    }

    for (const entry of entries) {
      const entryPath = path.join(directory, entry.name);

      if (entry.isDirectory()) {
        if (!SKIPPED_DIRECTORIES.has(entry.name)) {
          visit(entryPath);
        }
      } else if (entry.isFile() && TEXT_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        files.push(entryPath);
      }
    }
  }

  visit(rootDir);
  return files;
}

function scanFile(filePath, rootDir, errors) {
  let content;

  try {
    content = fs.readFileSync(filePath, "utf8");
  } catch (error) {
    pushError(errors, `Unable to read ${path.relative(rootDir, filePath)}: ${error.message}`);
    return;
  }

  const relativePath = path.relative(rootDir, filePath);

  if (MERGE_CONFLICT_PATTERN.test(content)) {
    pushError(errors, `${relativePath} contains a merge conflict marker.`);
  }

  LOCALHOST_URL_PATTERN.lastIndex = 0;
  if (LOCALHOST_URL_PATTERN.test(content)) {
    pushError(errors, `${relativePath} contains a hardcoded localhost or loopback URL.`);
  }

  for (const { label, pattern } of SECRET_PATTERNS) {
    if (pattern.test(content)) {
      pushError(errors, `${relativePath} contains a possible ${label}.`);
    }
  }
}

function checkWorkflow(rootDir, errors) {
  const workflowPath = path.join(rootDir, ".github", "workflows", "ci.yml");

  if (!fs.existsSync(workflowPath)) {
    pushError(errors, "Missing .github/workflows/ci.yml.");
    return;
  }

  try {
    const workflow = fs.readFileSync(workflowPath, "utf8");
    if (!workflow.includes("contents: read")) {
      pushError(errors, ".github/workflows/ci.yml must contain 'contents: read'.");
    }
    if (!workflow.includes("pull_request")) {
      pushError(errors, ".github/workflows/ci.yml must contain 'pull_request'.");
    }
  } catch (error) {
    pushError(errors, `Unable to read .github/workflows/ci.yml: ${error.message}`);
  }
}

/**
 * Checks the repository for syntax errors, unsafe content, and CI configuration.
 *
 * @param {string} rootDir Repository root to inspect.
 * @returns {{ ok: boolean, errors: string[] }} The aggregate check result.
 */
export function checkRepoHygiene(rootDir) {
  const resolvedRoot = path.resolve(rootDir);
  const errors = [];

  if (!fs.existsSync(resolvedRoot) || !fs.statSync(resolvedRoot).isDirectory()) {
    pushError(errors, `Repository root does not exist or is not a directory: ${resolvedRoot}`);
    return { ok: false, errors };
  }

  parseCalculator(resolvedRoot, errors);
  parseZips(resolvedRoot, errors);
  checkWorkflow(resolvedRoot, errors);

  for (const filePath of collectTextFiles(resolvedRoot, errors)) {
    scanFile(filePath, resolvedRoot, errors);
  }

  return { ok: errors.length === 0, errors };
}

const scriptPath = fileURLToPath(import.meta.url);
const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";

if (invokedPath === scriptPath) {
  const repoRoot = path.dirname(path.dirname(scriptPath));
  const result = checkRepoHygiene(repoRoot);

  if (!result.ok) {
    for (const error of result.errors) {
      console.error(`Repository hygiene error: ${error}`);
    }
    process.exitCode = 1;
  } else {
    console.log("Repository hygiene checks passed.");
  }
}
