import test from "node:test";
import assert from "node:assert/strict";
import { applyPreviewIndexingPolicy } from "../scripts/preview-indexing-policy.mjs";

function response() {
  return new Response("<html>ok</html>", {
    headers: { "Content-Type": "text/html", "Cache-Control": "public, max-age=60" }
  });
}

test("preview deployment host receives HTTP noindex and nofollow", () => {
  const result = applyPreviewIndexingPolicy(
    new Request("https://558bfdb2.roboscopia-dpw.pages.dev/"),
    response()
  );
  assert.equal(result.headers.get("X-Robots-Tag"), "noindex, nofollow");
  assert.equal(result.headers.get("Content-Type"), "text/html");
  assert.equal(result.headers.get("Cache-Control"), "public, max-age=60");
});

test("base pages.dev project hostname is also noindex", () => {
  const result = applyPreviewIndexingPolicy(
    new Request("https://roboscopia-dpw.pages.dev/"),
    response()
  );
  assert.equal(result.headers.get("X-Robots-Tag"), "noindex, nofollow");
});

test("production custom domain remains indexable", () => {
  const original = response();
  const result = applyPreviewIndexingPolicy(
    new Request("https://roboscopia.com/"),
    original
  );
  assert.equal(result, original);
  assert.equal(result.headers.get("X-Robots-Tag"), null);
});

test("suffix lookalike host is not treated as a Preview host", () => {
  const original = response();
  const result = applyPreviewIndexingPolicy(
    new Request("https://roboscopia-dpw.pages.dev.attacker.example/"),
    original
  );
  assert.equal(result, original);
  assert.equal(result.headers.get("X-Robots-Tag"), null);
});
