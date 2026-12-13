import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const origins = [
  "https://roboscopia.com",
  "https://roboscopia-dpw.pages.dev",
];
const timeoutMs = 20_000;

function normalizeTitle(value) {
  return value
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&nbsp;/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function readExpectedTitle(path) {
  const html = readFileSync(path, "utf8");
  const match = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  if (!match) throw new Error(`Missing <title> in tracked HTML file: ${path}`);
  return normalizeTitle(match[1]);
}

async function checkPage(origin, path, expectedTitle) {
  const url = new URL(path.split("/").map(encodeURIComponent).join("/"), `${origin}/`);
  const response = await fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(timeoutMs),
    headers: { "user-agent": "Roboscopia-Pages-Production-Smoke/1.0" },
  });
  const contentType = response.headers.get("content-type") ?? "";
  const html = await response.text();
  const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const actualTitle = titleMatch ? normalizeTitle(titleMatch[1]) : "";

  const problems = [];
  if (!response.ok) problems.push(`HTTP ${response.status}`);
  if (!contentType.toLowerCase().includes("text/html")) {
    problems.push(`unexpected content-type: ${contentType || "(missing)"}`);
  }
  if (!actualTitle) problems.push("response has no HTML title");
  else if (actualTitle !== expectedTitle) {
    problems.push(`title mismatch (expected "${expectedTitle}", received "${actualTitle}")`);
  }

  const result = problems.length
    ? "FAIL"
    : "PASS";
  console.log(`[${result}] ${url} — ${problems.join("; ") || "page title matches main-branch source"}`);
  return problems.length === 0;
}

async function main() {
  const files = execFileSync("git", ["ls-files", "-z", "--", "*.html"], {
    encoding: "utf8",
  }).split("\0").filter(Boolean);

  if (files.length === 0) {
    throw new Error("No tracked HTML pages were found; refusing an empty smoke test.");
  }

  console.log(`Checking ${files.length} tracked HTML pages on ${origins.length} production hostnames.`);
  let passed = 0;
  let failed = 0;

  for (const path of files) {
    let expectedTitle;
    try {
      expectedTitle = readExpectedTitle(path);
    } catch (error) {
      console.error(`[FAIL] ${path} — ${error.message}`);
      failed += origins.length;
      continue;
    }

    for (const origin of origins) {
      try {
        if (await checkPage(origin, path, expectedTitle)) passed += 1;
        else failed += 1;
      } catch (error) {
        console.error(`[FAIL] ${origin}/${path} — ${error.message}`);
        failed += 1;
      }
    }
  }

  console.log(`Production Pages smoke result: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exitCode = 1;
}

await main();
