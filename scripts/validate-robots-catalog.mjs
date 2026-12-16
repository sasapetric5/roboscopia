#!/usr/bin/env node
import fs from "node:fs";

const file = process.argv[2] || "data/robots.json";
const data = JSON.parse(fs.readFileSync(file, "utf8"));
const errors = [];
const fail = (where, message) => errors.push(`${where}: ${message}`);
if (!data || typeof data !== "object" || !Array.isArray(data.records)) throw new Error("Expected catalog object with records[]");
if (!data.schemaVersion) fail("catalog", "schemaVersion is required");
if (!Array.isArray(data.sources)) fail("catalog", "sources registry must be an array");

const ids = new Set();
const categories = new Set();
const sourceUrls = new Set();
const registryById = new Map();
let specificationCount = 0;

for (const [index, source] of (data.sources || []).entries()) {
  const where = `sources[${index}]`;
  if (!source || typeof source !== "object") { fail(where, "source record must be an object"); continue; }
  if (typeof source.id !== "string" || !source.id.trim()) { fail(where, "source id is required"); continue; }
  if (registryById.has(source.id)) fail(where, `duplicate registry source id '${source.id}'`);
  let parsed;
  try { parsed = new URL(source.url); } catch { fail(where, "registry source URL is invalid"); continue; }
  if (parsed.protocol !== "https:") fail(where, "registry source URL must use HTTPS");
  if (parsed.username || parsed.password) fail(where, "credentials are not allowed in registry source URL");
  registryById.set(source.id, source);
  sourceUrls.add(source.url);
}

for (const [index, robot] of data.records.entries()) {
  const where = `records[${index}]`;
  if (!robot || typeof robot !== "object") { fail(where, "record must be an object"); continue; }
  for (const field of ["id", "manufacturer", "model", "category"]) if (typeof robot[field] !== "string" || !robot[field].trim()) fail(where, `${field} is required`);
  if (robot.id) { if (ids.has(robot.id)) fail(where, `duplicate model id '${robot.id}'`); ids.add(robot.id); }
  if (robot.category) categories.add(robot.category);
  if (!Array.isArray(robot.specifications)) fail(where, "specifications must be an array");
  if (!Array.isArray(robot.sources)) fail(where, "model sources must be an array");
  for (const [si, source] of (robot.sources || []).entries()) {
    const sw = `${where}.sources[${si}]`;
    if (!source || typeof source.url !== "string") { fail(sw, "source URL is required"); continue; }
    let parsed;
    try { parsed = new URL(source.url); } catch { fail(sw, "invalid source URL"); continue; }
    if (parsed.protocol !== "https:") fail(sw, "source URL must use HTTPS");
    if (parsed.username || parsed.password) fail(sw, "credentials are not allowed in source URL");
  }
  for (const [pi, spec] of (robot.specifications || []).entries()) {
    specificationCount++;
    const sw = `${where}.specifications[${pi}]`;
    if (!spec || typeof spec.name !== "string" || !spec.name.trim()) fail(sw, "name is required");
    if (spec.value === undefined || spec.value === null || (typeof spec.value === "string" && !spec.value.trim())) fail(sw, "value is required");
    if (typeof spec.unit !== "string") fail(sw, "unit must be a string (empty string is valid)");
    if (typeof spec.source !== "string" || !spec.source.trim()) fail(sw, "source URL is required");
    else {
      try {
        const parsed = new URL(spec.source);
        if (parsed.protocol !== "https:") fail(sw, "source must use HTTPS");
        if (parsed.username || parsed.password) fail(sw, "credentials are not allowed in specification source URL");
      } catch { fail(sw, "source is not a valid URL"); }
    }
    if (typeof spec.sourceId !== "string" || !spec.sourceId.trim()) fail(sw, "sourceId is required");
    else {
      const registered = registryById.get(spec.sourceId);
      if (!registered) fail(sw, `sourceId '${spec.sourceId}' does not exist in catalog.sources registry`);
      else if (registered.url !== spec.source) fail(sw, `source URL does not match registry entry '${spec.sourceId}'`);
    }
    const p = spec.provenance;
    if (!p || p.sourceId !== spec.sourceId) fail(sw, "provenance.sourceId must match specification sourceId");
    if (!p || p.applicableModelId !== robot.id) fail(sw, "provenance.applicableModelId must match record id");
    if (!p || typeof p.verificationStatus !== "string" || !p.verificationStatus.trim()) fail(sw, "provenance.verificationStatus is required");
    if (p?.configurationId && !(robot.configurations || []).some(c => c.id === p.configurationId)) fail(sw, "configurationId does not resolve to a declared configuration");
  }
  const configIds = new Set();
  for (const [ci, config] of (robot.configurations || []).entries()) {
    if (!config?.id || configIds.has(config.id)) fail(`${where}.configurations[${ci}]`, "configuration id is missing or duplicated");
    if (config?.id) configIds.add(config.id);
  }
}
if (errors.length) { console.error("Catalog validation failed:\n" + errors.map(e => " - " + e).join("\n")); process.exit(1); }
console.log(JSON.stringify({ ok: true, schemaVersion: data.schemaVersion, profileCount: data.records.length, categoryCount: categories.size, categories: [...categories].sort(), specificationCount, registeredSourceCount: (data.sources || []).length, distinctSourceUrls: sourceUrls.size }, null, 2));
