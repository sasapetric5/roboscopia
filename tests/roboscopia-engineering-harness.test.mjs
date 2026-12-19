import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("engineering harness remains quarantined and disabled", async () => {
  const skill = await readFile("skills/quarantine/roboscopia-engineering-harness/SKILL.md", "utf8");
  assert.match(skill, /status: quarantined/);
  assert.match(skill, /activation: disabled/);
  assert.match(skill, /grants no tools, permissions, network access, credentials, approval authority, or write access/);
});

test("engineering harness preserves Roboscopia evidence and rights boundaries", async () => {
  const skill = await readFile("skills/quarantine/roboscopia-engineering-harness/SKILL.md", "utf8");
  for (const expected of [
    /PROCESS/,
    /DOWNLOAD/,
    /PUBLIC_DISPLAY/,
    /unknown rights never mean permission/i,
    /cannot approve facts, grant rights, mutate canonical catalogs, or publish/i,
    /unresolved material conflicts or identity ambiguity are quarantined/i,
    /Only the unified Publication Gate/
  ]) assert.match(skill, expected);
});

test("engineering harness records upstream licenses, exact commits, and Karpathy's idea-only status", async () => {
  const notices = await readFile("skills/THIRD_PARTY_NOTICES.md", "utf8");
  for (const expected of [
    /garrytan\/gstack/,
    /ae125f22caad46c8313a9f9857efa0bcf2f90f80/,
    /cursor\/plugins/,
    /37a77f767cd0a409a746e00bff005f6a9166d218/,
    /mattpocock\/skills/,
    /6634aff3416b6cd9cc6ac825ab68349096ff35eb/,
    /No substantial upstream code or skill text is copied/,
    /not a fourth GitHub repository with a verified software license/
  ]) assert.match(notices, expected);
});

test("engineering harness documents persistent source-linked wiki maintenance", async () => {
  const skill = await readFile("skills/quarantine/roboscopia-engineering-harness/SKILL.md", "utf8");
  assert.match(skill, /Original source files and registered metadata remain immutable/);
  assert.match(skill, /SHA-256/);
  assert.match(skill, /preserve both source values/);
  assert.match(skill, /Knowledge compilation is not factual approval, rights clearance, or publication permission/);
});
