#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
const root = process.cwd();
const catalog = JSON.parse(fs.readFileSync(path.join(root, "data/robots.json"), "utf8"));
const base = "https://roboscopia.com";
const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const pages = new Map();
for (const robot of catalog.records) {
  const url = `${base}/robots/${encodeURIComponent(robot.id)}/`;
  const specs = (robot.specifications || []).map(s => `<tr><th scope="row">${esc(s.name)}</th><td>${esc(s.value)} ${esc(s.unit)}</td><td><a href="${esc(s.source)}" rel="noopener noreferrer">${esc(s.sourceId)}</a></td><td>${esc(s.provenance?.verificationStatus || "unverified")}</td></tr>`).join("");
  const sources = (robot.sources || []).map(s => `<li><a href="${esc(s.url)}" rel="noopener noreferrer">${esc(s.label || s.url)}</a></li>`).join("");
  const title = `${robot.manufacturer} ${robot.model} robot specifications | Roboscopia`;
  const description = `${robot.manufacturer} ${robot.model}: model overview, technical specifications, source references and verification status.`;
  const jsonLd = {"@context":"https://schema.org","@type":"Thing","name":robot.model,"manufacturer":{"@type":"Organization","name":robot.manufacturer},"category":robot.category,"description":robot.summary || description,"url":url,"additionalProperty":(robot.specifications||[]).map(s=>({"@type":"PropertyValue","name":s.name,"value":s.value,"unitText":s.unit,"url":s.source}))};
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(description)}">
<link rel="canonical" href="${url}"><meta name="robots" content="index,follow">
<link rel="alternate" hreflang="en" href="${url}"><link rel="alternate" hreflang="sr" href="${url}"><link rel="alternate" hreflang="x-default" href="${url}">
<meta property="og:type" content="article"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${url}">
<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g,"\\u003c")}</script>
<style>body{margin:0;background:#071321;color:#edf5ff;font:16px/1.6 system-ui,sans-serif}main{max-width:920px;margin:auto;padding:32px 20px}a{color:#8ed4ff}header,section{border:1px solid #29445e;border-radius:12px;padding:18px;margin:18px 0;background:#0c1c2e}h1{line-height:1.15}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:10px;border-bottom:1px solid #29445e;vertical-align:top}small,.muted{color:#a9bbce}.status{color:#f0cf8a}</style></head>
<body><main><nav><a href="/knowledge-base.html">← Knowledge Base</a></nav><header><p class="muted">${esc(robot.category)} · ${esc(robot.manufacturer)}</p><h1>${esc(robot.model)}</h1><p>${esc(robot.summary || "")}</p><p class="status">Source-linked data. Values are not independently verified unless explicitly stated.</p></header>
<section><h2>Technical specifications</h2><table><thead><tr><th>Specification</th><th>Value</th><th>Source ID</th><th>Verification</th></tr></thead><tbody>${specs || '<tr><td colspan="4">No specifications recorded.</td></tr>'}</tbody></table></section>
<section><h2>Official and recorded sources</h2><ul>${sources}</ul></section><footer class="muted">Catalog schema ${esc(catalog.schemaVersion)} · Model ID: ${esc(robot.id)} · <a href="/">Roboscopia home</a></footer></main></body></html>`;
  pages.set(`robots/${robot.id}/index.html`, html);
}
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[...pages.keys()].map(p=>`  <url><loc>${base}/${p.replace(/index\.html$/,"")}</loc></url>`).join("\n")}\n</urlset>\n`;
pages.set("sitemap.xml", sitemap);
const check = process.argv.includes("--check");
let stale = [];
for (const [file, content] of pages) {
  const target = path.join(root, file);
  if (check) { if (!fs.existsSync(target) || fs.readFileSync(target,"utf8") !== content) stale.push(file); }
  else { fs.mkdirSync(path.dirname(target), {recursive:true}); fs.writeFileSync(target, content); }
}
if (check && stale.length) { console.error("Generated SEO pages are missing or stale:\n"+stale.map(x=>" - "+x).join("\n")); process.exit(1); }
console.log(`SEO pages ${check ? "verified" : "generated"}: ${pages.size-1} model pages, sitemap.xml`);
