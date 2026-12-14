import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chromium } from "playwright";

const baseUrl = (process.env.PREVIEW_BASE_URL || "").replace(/\/$/, "");
if (!baseUrl.startsWith("https://")) throw new Error("PREVIEW_BASE_URL must be an HTTPS Cloudflare Preview URL.");

const expectedSha256 = "b66b25aeb4df84e33199dc21694014d336d222cbd9deb0e5a7c14bd6aa0d0fd0";
const runtimeResponse = await fetch(baseUrl + "/vendor/echarts/echarts.min.js");
assert.equal(runtimeResponse.status, 200, "locally vendored ECharts runtime must be served");
const runtimeBytes = Buffer.from(await runtimeResponse.arrayBuffer());
assert.equal(createHash("sha256").update(runtimeBytes).digest("hex"), expectedSha256, "preview runtime must match pinned upstream bytes");

const catalogResponse = await fetch(baseUrl + "/data/cnc.json");
assert.equal(catalogResponse.status, 200, "CNC catalog must be served");
const catalog = await catalogResponse.json();
const machine = catalog.records.find((record) => record.id === "haas-vf-2ss");
assert.ok(machine, "expected CNC chart source record must exist");

const browser = await chromium.launch({ headless: true });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1365, height: 900 } });
  page.on("pageerror", (error) => errors.push(error.message));
  const response = await page.goto(baseUrl + "/cnc-workspace.html", { waitUntil: "networkidle", timeout: 45_000 });
  assert.equal(response?.status(), 200);
  await page.locator("#cnc-travel-chart svg").waitFor({ state: "visible", timeout: 15_000 });
  const chart = await page.evaluate(() => {
    const root = document.getElementById("cnc-travel-chart");
    const instance = window.echarts?.getInstanceByDom(root);
    return {
      version: window.echarts?.version,
      values: instance?.getOption()?.series?.[0]?.data,
      xLabels: instance?.getOption()?.xAxis?.[0]?.data
    };
  });
  assert.equal(chart.version, "6.1.0");
  assert.deepEqual(chart.values, [762, 406, 508]);
  assert.deepEqual(chart.xLabels, ["X-axis travel", "Y-axis travel", "Z-axis travel"]);
  const provenance = await page.locator("#travelChartProvenance").innerText();
  assert.match(provenance, /src-0021/);
  assert.match(provenance, /source_linked_unverified/);
  assert.match(provenance, /haas-vf-2ss/);
  assert.match(await page.locator("#travelChartNote").innerText(), /same machine configuration and unit/);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  const mobile = await page.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
    chart: document.getElementById("cnc-travel-chart").clientWidth
  }));
  assert.ok(mobile.chart > 0);
  assert.ok(mobile.document <= mobile.viewport + 1, "CNC page must not overflow horizontally on mobile");

  const fallbackPage = await browser.newPage();
  await fallbackPage.route("**/vendor/echarts/echarts.min.js", (route) => route.abort());
  await fallbackPage.goto(baseUrl + "/cnc-workspace.html", { waitUntil: "networkidle", timeout: 45_000 });
  await fallbackPage.locator("#cnc-travel-chart .roboscopia-chart-fallback table").waitFor({ state: "visible" });
  assert.match(await fallbackPage.locator("#cnc-travel-chart").innerText(), /Accessible data table shown instead/);
  await fallbackPage.close();

  assert.deepEqual(errors, [], "browser must not report JavaScript errors");
  console.log(JSON.stringify({
    page: baseUrl + "/cnc-workspace.html",
    runtimeVersion: chart.version,
    runtimeSha256: expectedSha256,
    chartValues: chart.values,
    chartLabels: chart.xLabels,
    provenance: provenance,
    mobile,
    offlineFallback: "accessible HTML table passed",
    browserErrors: errors
  }, null, 2));
} finally {
  await browser.close();
}
