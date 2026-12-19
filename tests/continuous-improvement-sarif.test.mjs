import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { scanContinuousImprovementSource } from "../security/continuous-improvement-scan.mjs";

test("focused capability scanner produces a clean SARIF report matching the committed evidence", async () => {
  const source = await readFile(new URL("../agents/continuous-improvement.mjs", import.meta.url), "utf8");
  const committed = JSON.parse(await readFile(new URL("../security/continuous-improvement.sarif", import.meta.url), "utf8"));
  const generated = scanContinuousImprovementSource(source);
  assert.deepEqual(generated, committed);
  assert.equal(generated.runs[0].results.length, 0);
  assert.equal(generated.runs[0].tool.driver.name, "Roboscopia Focused Capability Boundary Scanner");
});
