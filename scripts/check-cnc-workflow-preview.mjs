import assert from "node:assert/strict";
import { chromium } from "playwright";

const baseUrl = (process.env.PREVIEW_BASE_URL || "").replace(/\/$/, "");
if (!baseUrl.startsWith("https://")) {
  throw new Error("PREVIEW_BASE_URL must be an HTTPS Cloudflare Preview URL.");
}

async function waitForPreview() {
  const url = baseUrl + "/cnc-process-workflows.html";
  let lastError;
  for (let attempt = 1; attempt <= 30; attempt += 1) {
    try {
      const response = await fetch(url, { redirect: "follow" });
      if (response.ok) return;
      lastError = new Error("Preview returned HTTP " + response.status);
    } catch (error) {
      lastError = error;
    }
    console.log("Preview not ready (" + attempt + "/30): " + String(lastError));
    await new Promise((resolve) => setTimeout(resolve, 10_000));
  }
  throw new Error("Cloudflare Preview did not become available within five minutes: " + String(lastError));
}

await waitForPreview();

const dataResponse = await fetch(baseUrl + "/data/cnc-process-workflows.json");
assert.equal(dataResponse.status, 200, "workflow JSON route must return HTTP 200");
const data = await dataResponse.json();
assert.equal(data.status, "illustrative_only");
assert.equal(data.steps.length, 5);
assert.equal(data.transitions.length, 4);
assert.deepEqual(data.sources, []);

const browser = await chromium.launch({ headless: true });
const failures = [];
try {
  const page = await browser.newPage({ viewport: { width: 1365, height: 900 } });
  page.on("pageerror", (error) => failures.push("pageerror: " + error.message));
  page.on("console", (message) => {
    if (message.type() === "error") failures.push("console: " + message.text());
  });

  const response = await page.goto(baseUrl + "/cnc-process-workflows.html", { waitUntil: "networkidle", timeout: 45_000 });
  assert.equal(response?.status(), 200, "workflow page must return HTTP 200");
  assert.match(await page.title(), /CNC Process Workflow Explorer/);
  await page.locator("#workflow-diagram svg").waitFor({ state: "visible", timeout: 15_000 });
  assert.equal(await page.locator("#workflow-diagram svg g[id^='step-']").count(), 5);
  assert.equal(await page.locator("#workflow-diagram svg g[id^='transition-']").count(), 4);
  assert.match(await page.locator("#workflow-notice").innerText(), /ILLUSTRATIVE ONLY/);
  assert.match(await page.locator("#workflow-diagram svg title").textContent(), /Illustrative CNC planning lifecycle/);

  await page.locator("#languageToggle").click();
  await page.waitForFunction(() => document.documentElement.lang === "sr");
  assert.match(await page.locator("#workflow-notice").innerText(), /SAMO ILUSTRATIVNO/);
  assert.match(await page.locator("#workflow-diagram svg title").textContent(), /Ilustrativni tok planiranja CNC procesa/);
  assert.match(await page.locator("#sources-heading").innerText(), /Izvori i poreklo podataka/);
  await page.locator("#languageToggle").click();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  assert.match(await page.locator("#workflow-notice").innerText(), /ILLUSTRATIVE ONLY/);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(150);
  const mobileLayout = await page.evaluate(() => {
    const stage = document.querySelector(".workflow-stage");
    return {
      viewportWidth: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      stageClientWidth: stage?.clientWidth ?? 0,
      stageScrollWidth: stage?.scrollWidth ?? 0,
      svgWidth: stage?.querySelector("svg")?.getBoundingClientRect().width ?? 0
    };
  });
  assert.ok(mobileLayout.stageClientWidth > 0, "workflow diagram container must remain visible on mobile");
  assert.ok(mobileLayout.stageScrollWidth >= mobileLayout.stageClientWidth, "diagram must remain scrollable inside its own container");
  assert.ok(mobileLayout.documentWidth <= mobileLayout.viewportWidth + 1, "page itself must not overflow horizontally on mobile");
  assert.equal(await page.locator("#languageToggle").isVisible(), true);
  assert.deepEqual(failures, [], "browser must not report page or console errors");

  console.log(JSON.stringify({
    page: baseUrl + "/cnc-process-workflows.html",
    pageHttpStatus: response.status(),
    workflowJsonHttpStatus: dataResponse.status,
    steps: data.steps.length,
    transitions: data.transitions.length,
    languageToggle: "English <-> Serbian passed",
    mobileViewport: mobileLayout,
    browserErrors: failures
  }, null, 2));
} finally {
  await browser.close();
}
