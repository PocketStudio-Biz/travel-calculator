import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkSiteInvariants } from "../scripts/check-site-invariants.mjs";

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);

function makeValidZips(count = 30000) {
  const obj = {};
  for (let i = 0; i < count; i++) {
    const key = String(10000 + i).padStart(5, "0");
    obj[key] = [30 + (i % 10), -100 - (i % 10)];
  }
  return obj;
}

function makeValidHtml(body = "", extraHead = "") {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Test</title>
<link rel="stylesheet" href="style.css">
${extraHead}
</head>
<body>
${body}
<script src="calc.js"></script>
</body>
</html>`;
}

function makeSite(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "site-invariants-"));
  const files = {
    "zips.json": JSON.stringify(makeValidZips()),
    "calc.js": "const x = 1;\n",
    "style.css": "body { margin: 0; }\n",
    "index.html": makeValidHtml("<h1>Home</h1>"),
    "embed.html": makeValidHtml("<h1>Embed</h1>"),
    "quote.html": makeValidHtml("<h1>Quote</h1>"),
    "setup.html": makeValidHtml("<h1>Setup</h1>"),
    "sitemap.xml": `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://example.com/</loc></url>
  <url><loc>https://example.com/setup.html</loc></url>
</urlset>
`,
    "robots.txt": "User-agent: *\nAllow: /\n",
    ...overrides,
  };
  for (const [name, content] of Object.entries(files)) {
    if (content === null) continue;
    fs.writeFileSync(path.join(dir, name), content);
  }
  return dir;
}

function withTempSite(overrides, fn) {
  const dir = makeSite(overrides);
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("real repo passes site invariant checks", () => {
  const result = checkSiteInvariants(repoRoot);
  assert.deepEqual(result.errors, []);
  assert.equal(result.ok, true);
});

test("baseline synthetic site passes", () => {
  withTempSite({}, (dir) => {
    const result = checkSiteInvariants(dir);
    assert.deepEqual(result.errors, []);
    assert.equal(result.ok, true);
  });
});

test("catches invalid ZIP coordinates", () => {
  const zips = makeValidZips();
  zips["12345"] = [95, 0]; // latitude out of bounds
  zips["12346"] = [0, 200]; // longitude out of bounds
  withTempSite({ "zips.json": JSON.stringify(zips) }, (dir) => {
    const result = checkSiteInvariants(dir);
    assert.equal(result.ok, false);
    assert.ok(
      result.errors.some((e) => e.includes("12345") && /latitude/i.test(e)),
      result.errors.join("\n")
    );
    assert.ok(
      result.errors.some((e) => e.includes("12346") && /longitude/i.test(e)),
      result.errors.join("\n")
    );
  });
});

test("catches missing local asset reference", () => {
  withTempSite(
    {
      "index.html": makeValidHtml('<img src="missing-logo.png" alt="logo">'),
    },
    (dir) => {
      const result = checkSiteInvariants(dir);
      assert.equal(result.ok, false);
      assert.ok(
        result.errors.some(
          (e) => e.includes("index.html") && e.includes("missing-logo.png")
        ),
        result.errors.join("\n")
      );
    }
  );
});

test("catches broken inline script syntax", () => {
  withTempSite(
    {
      "quote.html": makeValidHtml(
        "",
        "<script>const broken = (;</script>"
      ),
    },
    (dir) => {
      const result = checkSiteInvariants(dir);
      assert.equal(result.ok, false);
      assert.ok(
        result.errors.some(
          (e) => e.includes("quote.html") && /inline script syntax/i.test(e)
        ),
        result.errors.join("\n")
      );
    }
  );
});

test("catches forbidden eval( usage", () => {
  withTempSite(
    {
      "embed.html": makeValidHtml(
        "",
        "<script>eval('1 + 1');</script>"
      ),
    },
    (dir) => {
      const result = checkSiteInvariants(dir);
      assert.equal(result.ok, false);
      assert.ok(
        result.errors.some(
          (e) => e.includes("embed.html") && e.includes("eval(")
        ),
        result.errors.join("\n")
      );
    }
  );
});

test("catches forbidden document.write( usage", () => {
  withTempSite(
    {
      "setup.html": makeValidHtml(
        "",
        "<script>document.write('hi');</script>"
      ),
    },
    (dir) => {
      const result = checkSiteInvariants(dir);
      assert.equal(result.ok, false);
      assert.ok(
        result.errors.some(
          (e) => e.includes("setup.html") && e.includes("document.write(")
        ),
        result.errors.join("\n")
      );
    }
  );
});
