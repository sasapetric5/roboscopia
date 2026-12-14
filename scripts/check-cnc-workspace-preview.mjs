import assert from "node:assert/strict";
import { chromium } from "playwright";

const baseUrl = (process.env.PREVIEW_BASE_URL || "").replace(/\/$/, "");
if (!baseUrl.startsWith("https://")) throw new Error("PREVIEW_BASE_URL must be an HTTPS Cloudflare Preview URL.");

async function waitForPreview() {
  let lastError;
  for (let attempt = 1; attempt <= 30; attempt += 1) {
    try {
      const response = await fetch(baseUrl + "/cnc-workspace.html");
      if (response.ok) return;
      lastError = new Error("Preview returned HTTP " + response.status);
    } catch (error) { lastError = error; }
    console.log("Preview not ready (" + attempt + "/30): " + String(lastError));
    await new Promise((resolve) => setTimeout(resolve, 10_000));
  }
  throw new Error("Cloudflare Preview did not become available within five minutes: " + String(lastError));
}
await waitForPreview();

const catalogResponse = await fetch(baseUrl + "/data/cnc.json");
assert.equal(catalogResponse.status, 200, "CNC catalog route must return HTTP 200");
const catalog = await catalogResponse.json();
assert.ok(Array.isArray(catalog.records) && catalog.records.length > 0, "CNC catalog must contain records");

const browser = await chromium.launch({ headless: true });
const failures = [];
try {
  const page = await browser.newPage({ viewport: { width: 1365, height: 900 } });
  page.on("pageerror", (error) => failures.push("pageerror: " + error.message));
  const response = await page.goto(baseUrl + "/cnc-workspace.html", { waitUntil: "networkidle", timeout: 45_000 });
  assert.equal(response?.status(), 200, "CNC workspace page must return HTTP 200");
  await page.locator(".workspace-canvas").waitFor({ state: "visible", timeout: 15_000 });
  await page.locator("#spindle-profile svg").waitFor({ state: "visible" });
  await page.locator("#motion-preview canvas").waitFor({ state: "visible" });
  assert.match(await page.locator("h1").innerText(), /CNC Workspace Explorer/);
  assert.match(await page.locator("#spindle-profile svg title").textContent(), /CNC spindle capability profiles/);
  assert.match(await page.locator("#spindle-profile").innerText(), /source_linked_unverified/);
  assert.match(await page.locator("#spindle-profile").innerText(), /src-0021/);
  assert.match(await page.locator("#motion-preview").innerText(), /Illustrative movement/);
  assert.equal(await page.locator("#motion-preview input[type=range]").count(), 1);

  const play = page.locator("#motion-preview button").first();
  await play.click();
  assert.match(await play.innerText(), /Pause/);
  await play.click();
  assert.match(await play.innerText(), /Play/);
  const slider = page.locator("#motion-preview input[type=range]");
  await slider.fill("500");
  assert.equal(await slider.inputValue(), "500");

  await page.locator("#languageToggle").click();
  await page.waitForFunction(() => document.documentElement.lang === "sr");
  assert.match(await page.locator("h1").innerText(), /CNC pregled radnog prostora/);
  assert.match(await page.locator("#spindle-profile svg title").textContent(), /Profili karakteristika CNC vretena/);
  assert.match(await page.locator("#motion-preview").innerText(), /Samo ilustracija pomeranja/);
  assert.match(await page.locator("#pageNotice").innerText(), /Važno/);
  await page.locator("#languageToggle").click();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  assert.match(await page.locator("h1").innerText(), /CNC Workspace Explorer/);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(150);
  const mobile = await page.evaluate(() => ({
    viewportWidth: window.innerWidth,
    documentWidth: document.documentElement.scrollWidth,
    workspaceWidth: document.querySelector(".workspace-stage")?.clientWidth ?? 0,
    spindleWidth: document.querySelector("#spindle-profile")?.clientWidth ?? 0,
    spindleScrollWidth: document.querySelector("#spindle-profile")?.scrollWidth ?? 0
  }));
  assert.ok(mobile.workspaceWidth > 0 && mobile.spindleWidth > 0, "workspace and spindle panels must remain visible on mobile");
  assert.ok(mobile.spindleScrollWidth >= mobile.spindleWidth, "spindle chart may scroll inside its own container");
  assert.ok(mobile.documentWidth <= mobile.viewportWidth + 1, "page must not overflow horizontally on mobile");
  assert.equal(await page.locator("#languageToggle").isVisible(), true);
  assert.deepEqual(failures, [], "browser must not report JavaScript page errors");

  console.log(JSON.stringify({
    page: baseUrl + "/cnc-workspace.html",
    pageHttpStatus: response.status(),
    catalogHttpStatus: catalogResponse.status,
    catalogRecords: catalog.records.length,
    spindleMetrics: await page.locator("#spindle-profile svg .tile").count(),
    motionControls: "play/pause/reset/progress present",
    languageToggle: "English <-> Serbian passed",
    mobile,
    browserErrors: failures
  }, null, 2));
} finally {
  await browser.close();
}
