import test from "node:test";
import assert from "node:assert/strict";
import {
  extractEvidenceCandidates,
  htmlToEvidenceText,
} from "../scripts/technical-evidence-extraction-engine.mjs";

const sha = "a".repeat(64);

test("extracts common robot specifications with exact page and line evidence", () => {
  const text = [
    "Spot Product Technical Specifications",
    "Mass with battery: 33.8 kg",
    "Maximum payload: 14 kg",
    "Maximum speed: 1.6 m/s",
    "Ingress protection: IP54",
  ].join("\n");
  const report = extractEvidenceCandidates({
    text,
    documentSha256: sha,
    documentName: "spot-manual.txt",
    documentId: "spot-rev-b-doc",
    sourceUrl: "https://bostondynamics.com/spot/manual.pdf",
    modelId: "spot",
    modelName: "Spot",
  });
  assert.equal(report.counts.candidates, 4);
  assert.equal(report.candidates.find((x) => x.field === "mass").extractedValue, 33.8);
  assert.equal(report.candidates.find((x) => x.field === "payload").unit, "kg");
  assert.equal(report.candidates.find((x) => x.field === "speed").unit, "m/s");
  assert.equal(report.candidates.find((x) => x.field === "ingress_protection").extractedValue, "IP54");
  assert.equal(report.candidates[0].evidenceLocator.page, 1);
  assert.equal(report.candidates[0].evidenceQuote, "Mass with battery: 33.8 kg");
  assert.equal(report.context.modelMentionStatus, "mention_found");
  assert.equal(report.document.sourceId, null);
  assert.equal(report.document.documentId, "spot-rev-b-doc");
  assert.equal(report.candidates[0].documentId, "spot-rev-b-doc");
});

test("preserves page boundaries and document hash in candidate IDs", () => {
  const text = "Payload: 10 kg\fPayload: 12 kg";
  const report = extractEvidenceCandidates({ text, documentSha256: sha });
  assert.equal(report.counts.pages, 2);
  assert.deepEqual(report.candidates.map((x) => x.evidenceLocator.page), [1, 2]);
  assert.notEqual(report.candidates[0].candidateId, report.candidates[1].candidateId);
  assert.equal(report.candidates[0].documentSha256, sha);
});

test("does not count pdftotext trailing form-feed as an extra PDF page", () => {
  const pages = Array.from({ length: 402 }, (_, index) => index === 52 ? "Payload: 1 kg" : index === 401 ? "End of document" : "Page content");
  const report = extractEvidenceCandidates({
    text: pages.join("\f") + "\f",
    documentSha256: sha,
    documentName: "parol6-manual.pdf",
    documentContentType: "application/pdf",
  });
  assert.equal(report.counts.pages, 402);
  assert.equal(report.document.pageCount, 402);
  assert.equal(report.candidates[0].evidenceLocator.page, 53);
});

test("does not classify an official-looking URL as verified evidence", () => {
  const report = extractEvidenceCandidates({
    text: "Payload: 10 kg",
    sourceUrl: "https://bostondynamics.com/spot.pdf",
  });
  assert.equal(report.candidates[0].reviewStatus, "extracted_unverified");
  assert.equal(report.candidates[0].factualVerification, "not_performed");
  assert.equal(report.policy.automaticApproval, false);
});

test("rejects non-HTTPS, credentialed and malformed source URLs", () => {
  for (const sourceUrl of [
    "http://example.com/manual.pdf",
    "https://user:password@example.com/manual.pdf",
    "not a URL",
  ]) {
    const report = extractEvidenceCandidates({ text: "Payload: 10 kg", sourceUrl });
    assert.equal(report.document.sourceUrl, null);
    assert.ok(report.document.sourceUrlIssue);
  }
});

test("matches configuration identifiers containing punctuation without accepting a different version", () => {
  const exact = extractEvidenceCandidates({
    text: "PAROL6 Robot Manual applies to PAROL6 control board v2.0\\nPayload: 1 kg",
    modelName: "PAROL6",
    configurationId: "control board v2.0",
  });
  assert.equal(exact.context.configurationMentionStatus, "mention_found");
  assert.equal(exact.candidates[0].configurationMentionStatus, "mention_found");

  const differentVersion = extractEvidenceCandidates({
    text: "PAROL6 Robot Manual applies to PAROL6 control board v2.01\\nPayload: 1 kg",
    modelName: "PAROL6",
    configurationId: "control board v2.0",
  });
  assert.equal(differentVersion.context.configurationMentionStatus, "not_found");
});

test("does not invent model or configuration matches", () => {
  const report = extractEvidenceCandidates({
    text: "Payload: 10 kg",
    modelName: "Spot",
    configurationId: "EDU-2025",
  });
  assert.equal(report.context.modelMentionStatus, "not_found");
  assert.equal(report.context.configurationMentionStatus, "not_found");
  assert.equal(report.candidates[0].modelMentionStatus, "not_found");
  assert.equal(report.candidates[0].configurationMentionStatus, "not_found");
});

test("supports common engineering units and decimal comma", () => {
  const report = extractEvidenceCandidates({
    text: [
      "Reach: 1,750 mm",
      "Rated payload: 1,5 kg",
      "Repeatability: ±0.03 mm",
      "Runtime: 90 min",
      "Battery capacity: 564 Wh",
      "Power consumption: 1.2 kW",
      "Degrees of freedom: 6 axes",
    ].join("\n"),
  });
  const fields = Object.fromEntries(report.candidates.map((x) => [x.field, x]));
  assert.equal(fields.reach.extractedValue, 1750);
  assert.equal(fields.payload.extractedValue, 1.5);
  assert.equal(fields.repeatability.extractedValue, 0.03);
  assert.equal(fields.runtime.extractedValue, 90);
  assert.equal(fields.battery_capacity.extractedValue, 564);
  assert.equal(fields.power.extractedValue, 1.2);
  assert.equal(fields.degrees_of_freedom.extractedValue, 6);
});

test("rejects empty and oversized extracted text", () => {
  assert.throws(() => extractEvidenceCandidates({ text: "  " }), /empty/);
  assert.throws(() => extractEvidenceCandidates({ text: "x".repeat(10 * 1024 * 1024 + 1) }), /size limit/);
});

test("candidate IDs are deterministic for unchanged evidence", () => {
  const input = { text: "Maximum payload: 10 kg", documentSha256: sha, modelId: "spot" };
  const first = extractEvidenceCandidates(input);
  const second = extractEvidenceCandidates(input);
  assert.equal(first.candidates[0].candidateId, second.candidates[0].candidateId);
});

test("report never claims it fetched or verified a PDF or source", () => {
  const report = extractEvidenceCandidates({ text: "Payload: 10 kg" });
  assert.equal(report.policy.pdfDownloaded, false);
  assert.equal(report.policy.sourcePageFetched, false);
  assert.equal(report.policy.factualVerificationPerformed, false);
  assert.equal(report.policy.catalogMutated, false);
  assert.equal(report.policy.scannedPageOcr, false);
});

test("extracts all additional catalog field families and keeps ranges non-scalar", () => {
  const text = [
    "Battery endurance: 2–4 h",
    "Maximum running speed: 5 m/s",
    "Moving speed: 3.3 m/s",
    "Maximum TCP speed: 5 m/s",
    "Robot arm mass: 20.7 kg",
    "Robot mass: 64 kg",
    "Maximum reach: 706.7 mm",
    "Reach to wrist: 950 mm",
    "Reach to flange: 1050 mm",
    "Pose repeatability: ±0.03 mm",
    "Axes: 6",
    "Height: 180 cm",
    "Standing dimensions: 70 × 31 × 40 cm",
    "Maximum joint torque: 360 N·m",
    "Payload: ≈7–8 kg",
  ].join("\n");
  const report = extractEvidenceCandidates({ text, modelId: "test", modelName: "Test" });
  const byField = Object.groupBy(report.candidates, (item) => item.field);
  assert.ok(byField.runtime?.some((x) => x.extractedValue === "2–4" && x.valueQualifier));
  assert.ok(byField.speed?.some((x) => x.extractedValue === 5));
  assert.ok(byField.mass?.some((x) => x.extractedValue === 20.7));
  assert.ok(byField.reach?.some((x) => x.extractedValue === 706.7));
  assert.ok(byField.repeatability?.some((x) => x.extractedValue === 0.03 && x.valueQualifier));
  assert.ok(byField.degrees_of_freedom?.some((x) => x.extractedValue === 6));
  assert.ok(byField.height?.some((x) => x.extractedValue === 180));
  assert.ok(byField.dimensions?.some((x) => x.extractedValue === "70 × 31 × 40"));
  assert.ok(byField.torque?.some((x) => x.extractedValue === 360));
  assert.ok(byField.payload?.some((x) => x.extractedValue === "7–8" && x.valueQualifier));
});

test("does not confuse H1 with the distinct H1-2 model", () => {
  const h1OnlyInH12 = extractEvidenceCandidates({
    text: "Unitree H1-2 specifications\\nHeight: 178 cm",
    modelId: "h1",
    modelName: "H1",
  });
  assert.equal(h1OnlyInH12.context.modelMentionStatus, "not_found");
  const exactH1 = extractEvidenceCandidates({
    text: "Unitree H1 humanoid robot specifications\\nHeight: 180 cm",
    modelId: "h1",
    modelName: "H1",
  });
  assert.equal(exactH1.context.modelMentionStatus, "mention_found");
});

test("converts locally supplied HTML tables into stable line-oriented evidence text", () => {
  const html = `<!doctype html><html><head><title>Spot specs</title><style>.x{}</style><script>ignore()</script></head><body>
    <h2>Spot Specifications</h2>
    <table><tr><th>Maximum payload</th><td>14 kg</td></tr><tr><th>Maximum speed</th><td>1.6 m/s</td></tr></table>
    <p>Ingress protection: IP54 &amp; tested.</p>
  </body></html>`;
  const text = htmlToEvidenceText(html);
  assert.match(text, /Spot Specifications/);
  assert.match(text, /Maximum payload \| 14 kg/);
  assert.match(text, /Maximum speed \| 1.6 m\/s/);
  assert.match(text, /Ingress protection: IP54 & tested\./);
  assert.doesNotMatch(text, /ignore\(\)|\.x\{\}/);
  const report = extractEvidenceCandidates({
    text,
    documentContentType: "text/html",
    documentName: "spot.html",
    sourceUrl: "https://bostondynamics.com/products/spot/",
  });
  assert.equal(report.document.contentType, "text/html");
  assert.equal(report.candidates.find((item) => item.field === "payload").extractedValue, 14);
  assert.equal(report.candidates.find((item) => item.field === "speed").extractedValue, 1.6);
  assert.equal(report.policy.sourcePageFetched, false);
  assert.equal(report.policy.automaticApproval, false);
});

test("decodes numeric HTML entities and rejects empty or oversized HTML", () => {
  assert.equal(htmlToEvidenceText("<p>Torque: 360 N&#183;m &plusmn; 2</p>"), "Torque: 360 N·m ± 2");
  assert.throws(() => htmlToEvidenceText("  "), /empty/);
  assert.throws(() => htmlToEvidenceText("x".repeat(12 * 1024 * 1024 + 1)), /size limit/);
});


test("preserves manufacturer identity on the document context and every extracted candidate", () => {
  const report = extractEvidenceCandidates({
    text: "Spot specifications\\nMaximum payload: 14 kg",
    modelId: "spot",
    modelName: "Spot",
    manufacturerId: "boston-dynamics",
  });
  assert.equal(report.context.manufacturerId, "boston-dynamics");
  assert.ok(report.candidates.length > 0);
  assert.ok(report.candidates.every((item) => item.manufacturerId === "boston-dynamics"));
});

test("preserves registered source identity on the document and every extracted candidate", () => {
  const report = extractEvidenceCandidates({
    text: "Spot specifications\\nMaximum payload: 14 kg",
    sourceUrl: "https://bostondynamics.com/products/spot/",
    sourceId: "src-0001",
    relatedSourceIds: ["src-0002"],
    modelId: "spot",
    modelName: "Spot",
  });
  assert.equal(report.document.sourceId, "src-0001");
  assert.deepEqual(report.document.relatedSourceIds, ["src-0002"]);
  assert.ok(report.candidates.length > 0);
  assert.ok(report.candidates.every((item) => item.sourceId === "src-0001" && item.relatedSourceIds.includes("src-0002")));
});


test("extracts aligned engineering table rows and preserves wrapped qualifiers as unverified context", () => {
  const text = [
    "Specifications",
    "",
    " Parameter            Value",
    "",
    " Degrees of freedom   6 revolute joints",
    "",
    " Reach                408 mm to the flange, 434 mm to the standard pneumatic gripper's TCP, from the axis of",
    "                      joint 1",
    "",
    " Payload              1 kg near the base, 0.5 kg across the full workspace",
    "",
    " Repeatability        0.1 mm",
    "",
    " Material             3D-printed PETG, steel shafts and bearings",
    "",
    " Motors               NEMA 17 stepper motors, one per joint",
    "",
    " Gearing              Planetary gearboxes (joints 2, 3, 6) and HTD3 belts (joints 1, 3, 4, 5)",
    "",
    " Position reference   Limit switches (joints 2, 3, 5) and inductive sensors (joints 1, 4, 6); no joint encoders",
    "",
    " Brakes               None: the arm falls when the motors lose power",
    "",
    " Power supply         24 V DC, 5 A, recommended for optimal robot performance (18 V minimum)",
    "",
    " Power consumption    About 40 W typical",
    "",
    " Control              PAROL6 control board (STM32F446, six TMC5160 drivers)",
    "",
    " PC connection        USB, serial at 3 Mbaud, 100 Hz command cycle",
  ].join("\n");
  const report = extractEvidenceCandidates({
    text,
    documentSha256: sha,
    documentName: "parol6-manual.pdf",
    sourceUrl: "https://example.org/parol6-manual.pdf",
    modelId: "parol6-pilot",
    modelName: "PAROL6",
  });
  const rows = report.candidates.filter((item) => item.extractionMethod === "labelled_table_row");
  const byField = Object.fromEntries(rows.map((item) => [item.field, item]));
  assert.equal(report.extractionVersion, "1.2.0");
  assert.equal(byField.degrees_of_freedom.extractedValue, "6 revolute joints");
  assert.equal(byField.reach.extractedValue, "408 mm to the flange, 434 mm to the standard pneumatic gripper's TCP, from the axis of joint 1");
  assert.equal(byField.payload.extractedValue, "1 kg near the base, 0.5 kg across the full workspace");
  assert.match(byField.material.extractedValue, /PETG, steel shafts and bearings/);
  assert.match(byField.motors.extractedValue, /NEMA 17/);
  assert.match(byField.position_reference.extractedValue, /no joint encoders/);
  assert.match(byField.brakes.extractedValue, /arm falls when the motors lose power/);
  assert.match(byField.power_supply.extractedValue, /18 V minimum/);
  assert.match(byField.power.extractedValue, /40 W typical/);
  assert.equal(byField.payload.evidenceLocator.page, 1);
  assert.equal(byField.payload.evidenceLocator.line, 10);
  assert.equal(byField.payload.reviewStatus, "extracted_unverified");
  assert.equal(byField.payload.factualVerification, "not_performed");
  assert.equal(report.policy.automaticApproval, false);
  assert.equal(report.policy.catalogMutated, false);
});

test("preserves document and manufacturer identity on table-row candidates", () => {
  const report = extractEvidenceCandidates({
    text: "Specifications\n\n Payload              1 kg near the base, 0.5 kg across the full workspace",
    documentId: "parol6-rev-a",
    manufacturerId: "source-robotics",
  });
  const row = report.candidates.find((item) => item.extractionMethod === "labelled_table_row");
  assert.ok(row);
  assert.equal(row.documentId, "parol6-rev-a");
  assert.equal(row.manufacturerId, "source-robotics");
});

test("does not duplicate scalar candidates when a matching labelled table row is captured", () => {
  const report = extractEvidenceCandidates({
    text: "Specifications\n\n Payload              1 kg near the base, 0.5 kg across the full workspace",
  });
  const payload = report.candidates.filter((item) => item.field === "payload");
  assert.equal(payload.length, 1);
  assert.equal(payload[0].extractionMethod, "labelled_table_row");
});


test("extracts wrapped engineering labels, joint ranges and multi-column speed rows", () => {
  const text = [
    "Technical data",
    "  Operating                  Room temperature; printed parts limit motor temperatures (Currents and",
    "  temperature                temperatures)",
    "",
    "Joint ranges",
    "  Joint                 Range",
    "  Joint 1               194.8° (±97.4°)",
    "  Joint 2               113.4°",
    "",
    "Speeds",
    "  Joint              Python API: maximum speed          Python API: acceleration       Commander: maximum speed",
    "  Joint 1            132 °/s (15000 steps/s)            395 °/s²                       57 °/s (6500 steps/s)",
    "  Joint 2            70 °/s (25000 steps/s)             211 °/s²                       51 °/s (18000 steps/s)",
    "  Tool, linear       200 mm/s                           550 mm/s²                       60 mm/s",
    "  Tool,              100 °/s                            275 °/s²                       25 °/s",
    "  angular",
  ].join("\n");
  const report = extractEvidenceCandidates({
    text,
    documentSha256: sha,
    documentName: "parol6-manual.pdf",
    sourceUrl: "https://docs.source-robotics.com/PAROL-docs/1/assets/PAROL6-manual.pdf",
  });
  const rows = report.candidates.filter((item) => item.extractionMethod === "labelled_table_row");
  const operating = rows.find((item) => item.field === "operating_temperature");
  const jointRanges = rows.filter((item) => item.field === "joint_ranges");
  const jointSpeeds = rows.filter((item) => item.field === "joint_speed_limits");
  const toolSpeeds = rows.filter((item) => item.field === "tool_speed_limits");
  assert.equal(report.extractionVersion, "1.2.0");
  assert.match(operating.extractedValue, /Room temperature.*motor temperatures.*temperatures/);
  assert.equal(jointRanges.length, 2);
  assert.ok(jointRanges.some((item) => /194.8°/.test(item.extractedValue)));
  assert.equal(jointSpeeds.length, 2);
  assert.ok(jointSpeeds.some((item) => /132 °\/s.*395 °\/s².*57 °\/s/.test(item.extractedValue)));
  assert.equal(toolSpeeds.length, 2);
  assert.ok(toolSpeeds.some((item) => /200 mm\/s.*550 mm\/s².*60 mm\/s/.test(item.extractedValue)));
  assert.ok(toolSpeeds.some((item) => /100 °\/s.*275 °\/s².*25 °\/s/.test(item.extractedValue)));
  assert.ok(rows.every((item) => item.reviewStatus === "extracted_unverified" && item.factualVerification === "not_performed"));
  assert.equal(report.policy.automaticApproval, false);
  assert.equal(report.policy.catalogMutated, false);
});

test("maps the descriptive Controller table label to the control evidence field", () => {
  const report = extractEvidenceCandidates({
    text: [
      "Technical data",
      "",
      " Controller            STM32F446 controller with six TMC5160 stepper drivers",
    ].join("\n"),
    documentSha256: sha,
    documentName: "controller-label-fixture.txt",
    modelId: "parol6-pilot",
    modelName: "PAROL6",
  });
  const rows = report.candidates.filter((item) => item.extractionMethod === "labelled_table_row" && item.field === "control");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].fieldLabel, "Controller");
  assert.match(rows[0].extractedValue, /STM32F446 controller with six TMC5160 stepper drivers/);
  assert.equal(rows[0].reviewStatus, "extracted_unverified");
  assert.equal(rows[0].factualVerification, "not_performed");
  assert.equal(report.policy.automaticApproval, false);
  assert.equal(report.policy.catalogMutated, false);
});

test("uses real PAROL6 speed-table headers and preserves columns without misclassifying the drive-resolution table", () => {
  // Minimal excerpts from Source Robotics PAROL6 Robot Manual SR-1002,
  // revision 2026.A, PDF pp.54-55 and p.72 (CC BY-SA 4.0; attribution in
  // data/evidence-packages/source-robotics-parol6-release1-2026-a.json).
  const speedPage = [
    "Speeds",
    "Joint              Python API: maximum speed          Python API: acceleration       Commander: maximum speed",
    "Joint 1            132 °/s (15000 steps/s)            395 °/s²                       57 °/s (6500 steps/s)",
    "Joint 2            70 °/s (25000 steps/s)             211 °/s²                       51 °/s (18000 steps/s)",
  ].join("\n");
  const speedReport = extractEvidenceCandidates({ text: speedPage, documentSha256: sha });
  const speedRows = speedReport.candidates.filter((item) => item.field === "joint_speed_limits");
  assert.equal(speedRows.length, 2);
  assert.ok(speedRows.some((item) => item.extractedValue.includes("132 °/s (15000 steps/s) | 395 °/s² | 57 °/s (6500 steps/s)")));
  assert.ok(speedRows.every((item) => item.reviewStatus === "extracted_unverified"));

  const resolutionPage = [
    "Joint                        Steps per joint turn                          Step size",
    "Joint 3                      115 810                                       0.00311° (0.000054 rad)",
    "Joint 4                      25 600                                        0.01406° (0.000245 rad)",
  ].join("\n");
  const resolutionReport = extractEvidenceCandidates({ text: resolutionPage, documentSha256: sha });
  assert.equal(resolutionReport.candidates.filter((item) => item.field === "joint_speed_limits").length, 0);
  assert.equal(resolutionReport.policy.automaticApproval, false);
  assert.equal(resolutionReport.policy.catalogMutated, false);
});
