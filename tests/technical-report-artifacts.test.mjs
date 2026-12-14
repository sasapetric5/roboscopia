import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  buildTechnicalInfographicSvg,
  buildTechnicalReportPdf,
} from "../adapters/technical-report-artifacts.mjs";

const base = {
  id: "cnc-haas-vf-2ss",
  model: "Haas VF-2SS",
  configurationId: "haas-vf-2ss",
  publicationRights: {
    decisionRef: "rights-public-display-001",
    permissions: { PUBLIC_DISPLAY: true },
  },
  specifications: [
    {
      name: "X-axis travel",
      value: 762,
      unit: "mm",
      sourceId: "src-0021",
      locator: "manufacturer product specification",
      provenance: { verificationStatus: "source_linked_unverified" },
    },
    {
      name: "Spindle speed",
      value: 12000,
      unit: "rpm",
      sourceId: "src-0021",
      locator: "manufacturer product specification",
      provenance: { verificationStatus: "source_linked_unverified" },
    },
  ],
};

test("PDF and SVG generators fail closed without explicit PUBLIC_DISPLAY rights", () => {
  const data = { ...base, publicationRights: { decisionRef: "rights-1", permissions: { PROCESS: true, DOWNLOAD: true } } };
  assert.throws(() => buildTechnicalReportPdf({ data }), /PUBLIC_DISPLAY_RIGHTS_REQUIRED/);
  assert.throws(() => buildTechnicalInfographicSvg({ data }), /PUBLIC_DISPLAY_RIGHTS_REQUIRED/);
  assert.throws(() => buildTechnicalReportPdf({ data: { ...base, publicationRights: { permissions: { PUBLIC_DISPLAY: true } } } }), /PUBLIC_DISPLAY_RIGHTS_REQUIRED/);
});

test("every claim must carry its own source and verification status", () => {
  const missingSource = { ...base, specifications: [{ ...base.specifications[0], sourceId: undefined }] };
  assert.throws(() => buildTechnicalReportPdf({ data: missingSource }), /REPORT_CLAIM_PROVENANCE_REQUIRED/);
  const missingStatus = { ...base, specifications: [{ ...base.specifications[0], provenance: {} }] };
  assert.throws(() => buildTechnicalInfographicSvg({ data: missingStatus }), /REPORT_CLAIM_PROVENANCE_REQUIRED/);
});

test("SVG infographic escapes untrusted text and retains source, locator, unit and verification", () => {
  const result = buildTechnicalInfographicSvg({
    data: { ...base, model: "Haas <VF-2SS>", specifications: [
      { ...base.specifications[0], name: "X <axis>", locator: "page 4 & table 2" },
    ] },
    generatedAt: "2026-12-14T00:00:00.000Z",
  });
  assert.equal(result.contentType, "image/svg+xml");
  assert.match(result.content, /Haas &lt;VF-2SS&gt;/);
  assert.match(result.content, /X &lt;axis&gt;/);
  assert.match(result.content, /page 4 &amp; table 2/);
  assert.match(result.content, /762 mm/);
  assert.match(result.content, /src-0021/);
  assert.match(result.content, /source_linked_unverified/);
  assert.match(result.content, /rights-public-display-001/);
  assert.equal(result.sha256, createHash("sha256").update(result.content).digest("hex"));
  assert.equal(result.manifest.sha256, result.sha256);
  assert.equal(result.manifest.policy.factualVerificationPerformed, false);
});

test("PDF is a valid multi-page vector/text document with a reproducible SHA-256 manifest", () => {
  const result = buildTechnicalReportPdf({
    data: base,
    generatedAt: "2026-12-14T00:00:00.000Z",
  });
  assert.equal(result.contentType, "application/pdf");
  assert.ok(Buffer.isBuffer(result.content));
  assert.equal(result.content.subarray(0, 8).toString("ascii"), "%PDF-1.4");
  assert.match(result.content.toString("ascii"), /startxref/);
  assert.match(result.content.toString("ascii"), /%%EOF/);
  assert.match(result.content.toString("ascii"), /\/Type \/Page /);
  assert.ok(result.content.toString("ascii").includes(Buffer.from("src-0021").toString("hex").toUpperCase()));
  assert.ok(result.content.toString("ascii").includes(Buffer.from("source_linked_unverified").toString("hex").toUpperCase()));
  assert.equal(result.sha256, createHash("sha256").update(result.content).digest("hex"));
  assert.equal(result.manifest.sha256, result.sha256);
  assert.equal(result.manifest.configurationId, "haas-vf-2ss");
  assert.equal(result.manifest.claimVerificationStates.length, 2);
});

test("large reports paginate without dropping claim provenance", () => {
  const specifications = Array.from({ length: 75 }, (_, index) => ({
    name: "Specification " + (index + 1),
    value: index + 1,
    unit: "mm",
    sourceId: "src-" + String(index + 1).padStart(4, "0"),
    provenance: { verificationStatus: "source_linked_unverified" },
  }));
  const result = buildTechnicalReportPdf({
    data: { ...base, specifications },
    generatedAt: "2026-12-14T00:00:00.000Z",
  });
  const pdf = result.content.toString("ascii");
  const pageCount = (pdf.match(/\/Type \/Page /g) ?? []).length;
  assert.ok(pageCount > 1);
  assert.ok(pdf.includes(Buffer.from("Specification 75").toString("hex").toUpperCase()));
  assert.ok(pdf.includes(Buffer.from("src-0075").toString("hex").toUpperCase()));
});

test("missing units are labelled rather than inferred or silently converted", () => {
  const result = buildTechnicalInfographicSvg({
    data: { ...base, specifications: [{ ...base.specifications[0], unit: undefined }] },
  });
  assert.match(result.content, /unit_not_specified/);
});

test("generated PDF is readable by Poppler and preserves claim provenance as selectable text", async () => {
  const directory = await mkdtemp(join(tmpdir(), "roboscopia-report-"));
  const path = join(directory, "technical-report.pdf");
  try {
    const result = buildTechnicalReportPdf({ data: base, generatedAt: "2026-12-14T00:00:00.000Z" });
    await writeFile(path, result.content);
    const info = spawnSync("pdfinfo", [path], { encoding: "utf8" });
    assert.equal(info.status, 0, info.stderr || "pdfinfo must parse the generated PDF");
    assert.match(info.stdout, /Pages:\s+1/);
    const extracted = spawnSync("pdftotext", [path, "-"], { encoding: "utf8" });
    assert.equal(extracted.status, 0, extracted.stderr || "pdftotext must extract the generated PDF");
    assert.match(extracted.stdout, /Haas VF-2SS/);
    assert.match(extracted.stdout, /X-axis travel/);
    assert.match(extracted.stdout, /src-0021/);
    assert.match(extracted.stdout, /source_linked_unverified/);
    assert.match(extracted.stdout, /PUBLIC_DISPLAY decision/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
