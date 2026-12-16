import assert from "node:assert/strict";
import { chromium } from "playwright";

const baseUrl = (process.env.PREVIEW_BASE_URL || "").replace(/\/$/, "");
if (!baseUrl.startsWith("https://")) throw new Error("PREVIEW_BASE_URL must be an HTTPS Cloudflare Preview URL.");

const routes = [
  { path: "/cnc-process-workflows.html", selector: "#workflow-diagram svg" },
  { path: "/cnc-workspace.html", selector: ".workspace-canvas" },
  { path: "/mechanical-assembly.html", selector: ".assembly-stage svg" }
];

let ready = false;
let lastError;
for (let attempt = 1; attempt <= 30; attempt += 1) {
  try {
    const response = await fetch(baseUrl + routes[0].path);
    if (response.ok) { ready = true; break; }
    lastError = new Error("Preview returned HTTP " + response.status);
  } catch (error) { lastError = error; }
  console.log("Preview not ready (" + attempt + "/30): " + String(lastError));
  await new Promise((resolve) => setTimeout(resolve, 10_000));
}
if (!ready) throw new Error("Cloudflare Preview did not become available within five minutes: " + String(lastError));

const browser = await chromium.launch({ headless: true });
const results = [];
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1365, height: 900 }, deviceScaleFactor: 1 });
  page.on("pageerror", (error) => errors.push(error.message));

  for (const route of routes) {
    const response = await page.goto(baseUrl + route.path, { waitUntil: "networkidle", timeout: 45_000 });
    assert.equal(response?.status(), 200, route.path + " must return HTTP 200");
    await page.locator(route.selector).waitFor({ state: "visible", timeout: 20_000 });
    if (route.path === "/cnc-workspace.html") {
      await page.locator("#spindle-profile svg").waitFor({ state: "visible" });
      await page.locator("#motion-preview canvas").waitFor({ state: "visible" });
    }
    const desktop = await page.evaluate(() => ({
      viewport: innerWidth,
      document: document.documentElement.scrollWidth,
      visualWidth: [...document.querySelectorAll(".workflow-stage svg,.workspace-stage svg,.workspace-canvas,.spindle-profile,.assembly-stage svg")]
        .filter((el) => el.getBoundingClientRect().width > 0)
        .map((el) => ({ width: Math.round(el.getBoundingClientRect().width), minWidth: getComputedStyle(el).minWidth }))
    }));
    assert.ok(desktop.document <= desktop.viewport + 1, route.path + " must not overflow horizontally on desktop");
    results.push({ route: route.path, status: response.status(), desktop });
  }

  await page.goto(baseUrl + "/cnc-workspace.html", { waitUntil: "networkidle" });
  for (const width of [320, 360, 390, 430, 768]) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForTimeout(100);
    const metrics = await page.evaluate(() => {
      const canvas = document.querySelector(".workspace-canvas");
      const spindle = document.querySelector("#spindle-profile");
      const stage = document.querySelector(".workspace-stage");
      let nonBackgroundPixels = 0;
      if (canvas && canvas.width && canvas.height) {
        const ctx = canvas.getContext("2d");
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        for (let i = 0; i < data.length; i += 4 * 64) {
          if (data[i] > 35 || data[i + 1] > 55 || data[i + 2] > 75) nonBackgroundPixels++;
        }
      }
      return {
        viewport: innerWidth,
        document: document.documentElement.scrollWidth,
        canvasWidth: canvas?.getBoundingClientRect().width ?? 0,
        canvasHeight: canvas?.getBoundingClientRect().height ?? 0,
        canvasBitmapWidth: canvas?.width ?? 0,
        nonBackgroundPixels,
        workspaceStageWidth: stage?.clientWidth ?? 0,
        spindleWidth: spindle?.clientWidth ?? 0,
        spindleScrollWidth: spindle?.scrollWidth ?? 0
      };
    });
    assert.ok(metrics.document <= width + 1, "CNC workspace document must fit viewport " + width + "px");
    assert.ok(metrics.canvasWidth > 0 && metrics.canvasHeight >= 200, "3D workspace canvas must remain visible at " + width + "px");
    assert.ok(metrics.canvasBitmapWidth > 0 && metrics.nonBackgroundPixels > 0, "3D workspace canvas must contain a rendered visualization");
    assert.ok(metrics.workspaceStageWidth > 0 && metrics.spindleWidth > 0, "workspace and spindle panels must remain visible at " + width + "px");
    results.push({ route: "/cnc-workspace.html", mobile: metrics });
  }

  for (const route of ["/cnc-process-workflows.html", "/mechanical-assembly.html"]) {
    await page.goto(baseUrl + route, { waitUntil: "networkidle" });
    for (const width of [320, 360, 390, 430]) {
      await page.setViewportSize({ width, height: 844 });
      await page.waitForTimeout(80);
      const metrics = await page.evaluate(() => ({
        viewport: innerWidth,
        document: document.documentElement.scrollWidth,
        svg: [...document.querySelectorAll(".workflow-stage svg,.assembly-stage svg")].map((el) => ({
          width: el.getBoundingClientRect().width,
          parentWidth: el.parentElement.getBoundingClientRect().width,
          minWidth: getComputedStyle(el).minWidth
        }))
      }));
      assert.ok(metrics.document <= width + 1, route + " must not overflow at " + width + "px");
      assert.ok(metrics.svg.length > 0 && metrics.svg.every((svg) => svg.width <= svg.parentWidth + 1),
        route + " diagram must fit its container at " + width + "px");
      results.push({ route, mobile: metrics });
    }
  }

  assert.deepEqual(errors, [], "no uncaught browser JavaScript errors");
  console.log(JSON.stringify({ preview: baseUrl, results, browserErrors: errors }, null, 2));
} finally {
  await browser.close();
}
