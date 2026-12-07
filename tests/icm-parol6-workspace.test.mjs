import test from "node:test";
import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateParol6ProcessingPreflight } from "../scripts/run-parol6-evidence-pipeline.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const workspace = resolve(repoRoot, "icm/parol6");
const stages = ["01_research", "02_extraction", "03_evidence", "04_rights", "05_review"];

async function read(relativePath) {
  return readFile(resolve(repoRoot, relativePath), "utf8");
}

test("PAROL6 ICM has a small entry point and all five ordered stage contracts", async () => {
  const entry = await read("icm/parol6/AGENTS.md");
  assert.ok(entry.split("\n").length <= 60, "AGENTS.md must remain a routing file under 60 lines");
  for (const [index, stage] of stages.entries()) {
    const contract = await read(`icm/parol6/${stage}/CONTEXT.md`);
    for (const section of ["## Inputs", "## Process", "## Output", "## Check"]) {
      assert.ok(contract.includes(section), `${stage} missing ${section}`);
    }
    if (index > 0) assert.ok(contract.includes(stages[index - 1]), `${stage} must name its upstream stage`);
  }
});

test("all local Markdown links in the ICM workspace resolve", async () => {
  const { readdir } = await import("node:fs/promises");
  async function walk(directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    const files = [];
    for (const entry of entries) {
      const full = resolve(directory, entry.name);
      if (entry.isDirectory()) files.push(...await walk(full));
      else if (entry.isFile() && entry.name.endsWith(".md")) files.push(full);
    }
    return files;
  }
  const markdownFiles = await walk(workspace);
  const broken = [];
  for (const file of markdownFiles) {
    const body = await readFile(file, "utf8");
    for (const match of body.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
      const target = match[1].split("#", 1)[0];
      if (!target || /^[a-z]+:\/\//i.test(target) || target.startsWith("#")) continue;
      const resolved = resolve(dirname(file), target);
      try { await access(resolved); } catch { broken.push(`${file.slice(repoRoot.length + 1)} -> ${target}`); }
    }
  }
  assert.deepEqual(broken, []);
});

test("ICM references canonical PAROL6 package and existing engines without inventing a catalogue record", async () => {
  const db = JSON.parse(await read("data/robots.json"));
  const pkg = JSON.parse(await read("data/evidence-packages/source-robotics-parol6-release1-2026-a.json"));
  assert.equal(db.sources.find((source) => source.id === "src-0020")?.rights?.processingPermitted, true);
  assert.equal(db.sources.find((source) => source.id === "src-0020")?.rights?.automatedAccessPermitted, false);
  assert.equal(db.records.some((record) => record.id === "parol6" || /parol6/i.test(JSON.stringify(record))), false);
  assert.equal(pkg.document.sourceId, "src-0020");
  assert.equal(pkg.extraction.claims.length, 21);
  assert.equal(pkg.review.factualVerification, "not_performed");
  assert.equal(pkg.review.humanClaimApproval, "pending");
});

test("ICM preserves no-autonomy, no-catalog-write, and stage-local context boundaries", async () => {
  const root = await read("icm/parol6/CONTEXT.md");
  const shared = await read("icm/_shared/ROBOSCOPIA_RULES.md");
  const metrics = await read("icm/parol6/METRICS.md");
  const review = await read("icm/parol6/05_review/CONTEXT.md");
  assert.match(root, /No autonomous human-review decision/);
  assert.match(root, /catalog mutation/i);
  assert.match(shared, /under 8,000 tokens per stage/);
  assert.match(metrics, /No quantitative baseline has yet been measured/);
  assert.match(review, /cannot submit a human decision/);
});

test("PAROL6 PROCESS rights are preflighted before pdftotext can run", async () => {
  const db = JSON.parse(await read("data/robots.json"));
  const pkg = JSON.parse(await read("data/evidence-packages/source-robotics-parol6-release1-2026-a.json"));
  const source = db.sources.find((item) => item.id === pkg.document.sourceId);
  const approved = evaluateParol6ProcessingPreflight({ evidencePackage: pkg, canonicalSource: source });
  assert.equal(approved.status, "APPROVED");
  assert.equal(approved.operation, "PROCESS");

  const deniedPackage = structuredClone(pkg);
  deniedPackage.rights.operationScope = ["REDISTRIBUTE"];
  const denied = evaluateParol6ProcessingPreflight({ evidencePackage: deniedPackage, canonicalSource: source });
  assert.equal(denied.status, "QUARANTINED");

  const runner = await read("scripts/run-parol6-evidence-pipeline.mjs");
  const gate = runner.indexOf("const rightsPreflight = evaluateParol6ProcessingPreflight");
  const extraction = runner.indexOf('await execFileAsync("pdftotext"');
  assert.ok(gate >= 0 && extraction > gate, "Rights preflight must precede PDF text extraction");
});
