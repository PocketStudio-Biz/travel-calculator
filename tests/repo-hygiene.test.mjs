import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { checkRepoHygiene } from "../scripts/check-repo-hygiene.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function writeBaseline(rootDir, { includeWorkflow = true } = {}) {
  fs.writeFileSync(path.join(rootDir, "calc.js"), "const answer = 42;\n");
  fs.writeFileSync(path.join(rootDir, "zips.json"), '{"sample.zip":{}}\n');

  if (includeWorkflow) {
    const workflowDir = path.join(rootDir, ".github", "workflows");
    fs.mkdirSync(workflowDir, { recursive: true });
    fs.writeFileSync(
      path.join(workflowDir, "ci.yml"),
      [
        "name: CI",
        "on:",
        "  pull_request:",
        "permissions:",
        "  contents: read",
        "jobs:",
        "  test:",
        "    runs-on: ubuntu-latest",
        "",
      ].join("\n"),
    );
  }

  const fixtureDir = path.join(rootDir, "tests", "fixtures");
  fs.mkdirSync(fixtureDir, { recursive: true });
  fs.writeFileSync(
    path.join(fixtureDir, "ignored.txt"),
    `${["<".repeat(7), "HEAD"].join(" ")}\nhttp://localhost:3000\n`,
  );
}

function withTempDir(run) {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "travel-calc-hygiene-"));

  try {
    return run(rootDir);
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
}

test("the real repository passes repository hygiene checks", () => {
  const result = checkRepoHygiene(repoRoot);

  assert.deepEqual(result.errors, []);
  assert.equal(result.ok, true);
});

test("merge conflict markers are rejected", () => {
  withTempDir((rootDir) => {
    writeBaseline(rootDir);
    fs.writeFileSync(
      path.join(rootDir, "conflict.js"),
      `${["<".repeat(7), "HEAD"].join(" ")}\nconst answer = 42;\n`,
    );

    const result = checkRepoHygiene(rootDir);

    assert.equal(result.ok, false);
    assert.ok(
      result.errors.some((error) => error.includes("conflict.js") && error.includes("merge conflict")),
      result.errors.join("\n"),
    );
  });
});

test("hardcoded localhost and loopback URLs are rejected", () => {
  withTempDir((rootDir) => {
    writeBaseline(rootDir);
    fs.writeFileSync(path.join(rootDir, "local.js"), "const url = 'http://localhost:3000';\n");
    fs.writeFileSync(path.join(rootDir, "loopback.js"), "const url = 'https://127.0.0.1:8443';\n");

    const result = checkRepoHygiene(rootDir);

    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => error.includes("local.js")), result.errors.join("\n"));
    assert.ok(result.errors.some((error) => error.includes("loopback.js")), result.errors.join("\n"));
  });
});

test("common secret patterns are rejected", () => {
  withTempDir((rootDir) => {
    writeBaseline(rootDir);

    const stripePrefix = ["sk", "live", "_"].join("");
    const classicTokenPrefix = ["gh", "p", "_"].join("");
    const fineGrainedPrefix = ["github", "_", "pat", "_"].join("");
    const awsPrefix = ["AKI", "A"].join("");
    const privateKey = ["-----BEGIN ", "OPENSSH ", "PRIVATE KEY-----"].join("");

    fs.writeFileSync(
      path.join(rootDir, "secrets.js"),
      [
        `const stripe = "${stripePrefix}example";`,
        `const classic = "${classicTokenPrefix}example";`,
        `const fineGrained = "${fineGrainedPrefix}example";`,
        `const aws = "${awsPrefix}${"B".repeat(16)}";`,
        `const privateKey = "${privateKey}";`,
        "",
      ].join("\n"),
    );

    const result = checkRepoHygiene(rootDir);

    assert.equal(result.ok, false);
    for (const label of [
      "Stripe live secret",
      "GitHub classic token",
      "GitHub fine-grained token",
      "AWS access key",
      "private key",
    ]) {
      assert.ok(
        result.errors.some((error) => error.includes(label)),
        `Expected ${label} error. Got:\n${result.errors.join("\n")}`,
      );
    }
  });
});

test("a missing CI workflow is rejected", () => {
  withTempDir((rootDir) => {
    writeBaseline(rootDir, { includeWorkflow: false });

    const result = checkRepoHygiene(rootDir);

    assert.equal(result.ok, false);
    assert.ok(
      result.errors.some(
        (error) => error.includes(".github/workflows/ci.yml") && error.includes("Missing"),
      ),
      result.errors.join("\n"),
    );
  });
});
