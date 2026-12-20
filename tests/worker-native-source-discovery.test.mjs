import test from "node:test";
import assert from "node:assert/strict";
import { discoverWorkerNativeSource, robotsAllowsPath } from "../adapters/worker-native-source-discovery.mjs";

const policy = { networkAutomation: true, scraping: true };
const source = {
  id: "src-test-0001",
  sourcePageUrl: "https://maker.example/product",
  officialHost: "maker.example",
  automatedAccessPermitted: true,
  reviewStatus: "verified",
  authorityTier: "manufacturer_primary",
  rights: {
    reviewedBy: "reviewer",
    reviewedAt: "2026-12-01T10:00:00.000Z",
    basis: "Explicit written automated access permission for this host",
  },
};

function response(body, contentType = "text/plain", status = 200, headers = {}) {
  return new Response(body, { status, headers: { "content-type": contentType, ...headers } });
}

test("global policy and exact source rights block all network access before fetch", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; throw new Error("must not fetch"); };
  const result = await discoverWorkerNativeSource({
    source, policy: { networkAutomation: false, scraping: true }, fetchImpl,
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "AUTOMATED_SOURCE_ACCESS_NOT_AUTHORIZED");
  assert.equal(result.fetched, 0);
  assert.equal(calls, 0);
});

test("discovers same-host HTML pages and PDF references without downloading documents", async () => {
  const calls = [];
  const fetchImpl = async raw => {
    const url = new URL(raw);
    calls.push(url.pathname);
    if (url.pathname === "/robots.txt") {
      return response("User-agent: *\nAllow: /\nSitemap: https://maker.example/sitemap.xml");
    }
    if (url.pathname === "/sitemap.xml") {
      return response("<urlset><url><loc>https://maker.example/specs</loc></url><url><loc>https://maker.example/manual.pdf</loc></url><url><loc>https://evil.example/steal</loc></url></urlset>", "application/xml");
    }
    if (url.pathname === "/product") {
      return response('<html><title>Maker Product</title><a href="/details">Details</a><a href="https://evil.example/x">external</a></html>', "text/html");
    }
    if (url.pathname === "/specs" || url.pathname === "/details") {
      return response("<html><title>Technical details</title></html>", "text/html");
    }
    throw new Error("unexpected fetch " + url.pathname);
  };
  const result = await discoverWorkerNativeSource({
    source, policy, fetchImpl, now: () => "2026-12-20T12:00:00.000Z", maxPages: 5, maxDepth: 1,
  });
  assert.equal(result.ok, true);
  assert.equal(result.status, "discovery_completed");
  assert.ok(result.pages.some(page => page.title === "Maker Product"));
  assert.ok(result.pages.some(page => page.url.endsWith("/specs")));
  assert.equal(result.documentCandidates.length, 1);
  assert.equal(result.documentCandidates[0].documentDownloadEligible, false);
  assert.equal(result.documentCandidates[0].reason, "DOCUMENT_SCOPED_DOWNLOAD_RIGHTS_REQUIRED");
  assert.ok(!calls.some(path => path.includes("manual.pdf")));
  assert.ok(result.pages.every(page => /^[a-f0-9]{64}$/.test(page.captureSha256)));
  assert.equal(result.policy.pageBodiesPersisted, false);
  assert.equal(result.policy.catalogMutation, false);
});

test("fails closed when robots.txt cannot be fetched", async () => {
  const result = await discoverWorkerNativeSource({
    source, policy, fetchImpl: async () => { throw new Error("offline"); },
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "ROBOTS_UNAVAILABLE_FAIL_CLOSED");
});

test("robots disallow prevents fetching a restricted path", async () => {
  const calls = [];
  const fetchImpl = async raw => {
    const url = new URL(raw);
    calls.push(url.pathname);
    if (url.pathname === "/robots.txt") return response("User-agent: *\nDisallow: /private/");
    if (url.pathname === "/product") return response('<a href="/private/specs">private</a>', "text/html");
    throw new Error("restricted path should not be fetched");
  };
  const result = await discoverWorkerNativeSource({ source, policy, fetchImpl, maxDepth: 1 });
  assert.equal(result.ok, true);
  assert.ok(result.rejected.some(item => item.reason === "ROBOTS_DISALLOWED"));
  assert.ok(!calls.includes("/private/specs"));
});

test("rejects cross-host redirects before following them", async () => {
  let calls = 0;
  const fetchImpl = async raw => {
    calls++;
    const url = new URL(raw);
    if (url.pathname === "/robots.txt") return response("User-agent: *\nAllow: /");
    if (url.pathname === "/product") return new Response(null, {
      status: 302, headers: { location: "https://evil.example/redirected" },
    });
    throw new Error("cross-host destination must not be fetched");
  };
  const result = await discoverWorkerNativeSource({ source, policy, fetchImpl });
  assert.equal(result.ok, true);
  assert.ok(result.rejected.some(item => item.reason === "PAGE_FETCH_FAILED"));
  assert.equal(calls, 2);
});

test("enforces response byte limits and page count bounds", async () => {
  assert.equal((await discoverWorkerNativeSource({
    source, policy, maxPages: 21, fetchImpl: async () => { throw new Error("must not fetch"); },
  })).code, "DISCOVERY_LIMIT_REJECTED");
  const fetchImpl = async raw => {
    const url = new URL(raw);
    if (url.pathname === "/robots.txt") return response("User-agent: *\nAllow: /");
    return response("x".repeat(1024 * 1024 + 1), "text/html");
  };
  const result = await discoverWorkerNativeSource({ source, policy, fetchImpl });
  assert.equal(result.ok, true);
  assert.equal(result.pages.length, 0);
  assert.ok(result.rejected.some(item => item.detail === "RESPONSE_TOO_LARGE"));
});

test("robots longest-match and allow tie rules are respected", () => {
  const rules = "User-agent: *\nDisallow: /private/\nAllow: /private/public/\nDisallow: /assets/*.pdf$";
  assert.equal(robotsAllowsPath(rules, "/private/secret"), false);
  assert.equal(robotsAllowsPath(rules, "/private/public/info"), true);
  assert.equal(robotsAllowsPath(rules, "/assets/manual.pdf"), false);
  assert.equal(robotsAllowsPath(rules, "/assets/manual.html"), true);
});

test("source host mismatch and missing reviewed rights block access", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; throw new Error("must not fetch"); };
  const mismatch = { ...source, officialHost: "other.example" };
  const result = await discoverWorkerNativeSource({ source: mismatch, policy, fetchImpl });
  assert.equal(result.code, "CANONICAL_SOURCE_RECORD_INVALID");
  const unreviewed = { ...source, rights: { ...source.rights, basis: "" } };
  const denied = await discoverWorkerNativeSource({ source: unreviewed, policy, fetchImpl });
  assert.equal(denied.code, "AUTOMATED_SOURCE_ACCESS_NOT_AUTHORIZED");
  assert.equal(calls, 0);
});
