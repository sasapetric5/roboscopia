// Cloudflare Workers-compatible bounded source discovery.
// Metadata only: no PDF download, page-body persistence, technical extraction or publication.
const UA = "ROBOSCOPIA-ResearchBot/1.0 (+https://roboscopia.com/robots)";
const PRIMARY = new Set(["manufacturer_primary", "independent_primary"]);
const SECRET = /(?:token|key|auth|session|password|secret|signature|sig|cookie)/i;

function safeUrl(raw, expectedHost) {
  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase().replace(/\.$/, "");
    const labels = host.split(".");
    const ip = labels.length === 4 && labels.every(x => /^\d+$/.test(x));
    const local = /(?:^|\.)(?:localhost|local|lan|home|internal|test|invalid|onion|arpa)$/i.test(host);
    if (u.protocol !== "https:" || u.username || u.password || u.port || !host.includes(".") ||
        host.startsWith("[") || ip || local || host.startsWith("127.") || host.startsWith("10.") ||
        host.startsWith("192.168.") || host.startsWith("169.254.") ||
        (expectedHost && host !== expectedHost.toLowerCase())) return null;
    u.hostname = host;
    u.hash = "";
    for (const key of [...u.searchParams.keys()]) if (SECRET.test(key)) u.searchParams.delete(key);
    return u;
  } catch { return null; }
}

function authorized(source, policy) {
  const r = source?.rights;
  return policy?.networkAutomation === true && policy?.scraping === true &&
    source?.automatedAccessPermitted === true && source?.reviewStatus === "verified" &&
    PRIMARY.has(source?.authorityTier) &&
    typeof r?.reviewedBy === "string" && r.reviewedBy.trim() &&
    typeof r?.reviewedAt === "string" && Number.isFinite(Date.parse(r.reviewedAt)) &&
    typeof r?.basis === "string" && r.basis.trim();
}

async function readBounded(response, maxBytes) {
  const declared = Number(response.headers.get("content-length") || 0);
  if (Number.isFinite(declared) && declared > maxBytes) throw new Error("RESPONSE_TOO_LARGE");
  const reader = response.body?.getReader();
  if (!reader) throw new Error("RESPONSE_BODY_MISSING");
  const chunks = [];
  let size = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    size += part.value.byteLength;
    if (size > maxBytes) { await reader.cancel(); throw new Error("RESPONSE_TOO_LARGE"); }
    chunks.push(part.value);
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
  return out;
}

async function boundedFetch(raw, { fetchImpl, host, maxBytes, timeoutMs = 15000 }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(timeoutMs, 15000));
  try {
    let current = raw;
    for (let hop = 0; hop <= 3; hop++) {
      const u = safeUrl(current, host);
      if (!u) throw new Error("UNSAFE_URL_OR_CROSS_HOST_REDIRECT");
      const response = await fetchImpl(u.toString(), {
        method: "GET", redirect: "manual", signal: controller.signal,
        headers: { "user-agent": UA },
      });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get("location");
        if (!location || hop === 3) throw new Error("REDIRECT_LIMIT_OR_MISSING_LOCATION");
        current = new URL(location, u).toString();
        continue;
      }
      if (!response.ok) throw new Error("HTTP_" + response.status);
      return { response, bytes: await readBounded(response, maxBytes), finalUrl: u.toString() };
    }
    throw new Error("REDIRECT_LIMIT");
  } finally { clearTimeout(timer); }
}

function wildcardMatch(pattern, path) {
  const end = pattern.endsWith("$");
  const body = end ? pattern.slice(0, -1) : pattern;
  const escaped = body.split("*").map(s => s.replace(/[.*+?^()|[\]\\]/g, "\\$&").replaceAll("$", "\\$")).join(".*");
  return new RegExp("^" + escaped + (end ? "$" : ".*$")).test(path);
}

export function robotsAllowsPath(text, pathname, userAgent = UA) {
  if (typeof text !== "string" || typeof pathname !== "string") return false;
  const groups = [];
  let group = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    const colon = line.indexOf(":");
    if (!line || colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === "user-agent") {
      if (!group || group.hasRules) { group = { agents: [], rules: [], hasRules: false }; groups.push(group); }
      group.agents.push(value.toLowerCase());
    } else if ((key === "allow" || key === "disallow") && group) {
      group.hasRules = true;
      if (value) group.rules.push({ allow: key === "allow", path: value });
    }
  }
  const ua = userAgent.toLowerCase();
  const matches = groups.filter(g => g.agents.some(a => a === "*" || ua.includes(a)));
  if (!matches.length) return true;
  const specificity = Math.max(...matches.flatMap(g => g.agents.map(a => a === "*" ? 0 : a.length)));
  const rules = matches.filter(g => g.agents.some(a => a.length === specificity || (specificity === 0 && a === "*")))
    .flatMap(g => g.rules).filter(r => wildcardMatch(r.path, pathname))
    .sort((a, b) => b.path.replace(/[*$]/g, "").length - a.path.replace(/[*$]/g, "").length);
  if (!rules.length) return true;
  const length = rules[0].path.replace(/[*$]/g, "").length;
  return rules.filter(r => r.path.replace(/[*$]/g, "").length === length).some(r => r.allow);
}

function xmlLocations(xml) {
  return [...xml.matchAll(/<loc[^>]*>([\s\S]*?)<\/loc>/gi)]
    .map(m => m[1].trim().replace(/&amp;/g, "&")).filter(Boolean);
}

function metadata(html, base, host) {
  const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "")
    .replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ").trim().slice(0, 300);
  const links = [];
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    const raw = m[1] ?? m[2] ?? m[3];
    const u = safeUrl(new URL(raw, base).toString(), host);
    if (u) links.push(u.toString());
  }
  return { title, links: [...new Set(links)] };
}

async function hash(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, "0")).join("");
}

export async function discoverWorkerNativeSource({
  source, policy, fetchImpl = fetch, now = () => new Date().toISOString(),
  maxPages = 10, maxDepth = 1,
} = {}) {
  if (!Number.isSafeInteger(maxPages) || maxPages < 1 || maxPages > 20 ||
      !Number.isSafeInteger(maxDepth) || maxDepth < 0 || maxDepth > 2) {
    return { ok: false, code: "DISCOVERY_LIMIT_REJECTED" };
  }
  if (!authorized(source, policy)) return { ok: false, code: "AUTOMATED_SOURCE_ACCESS_NOT_AUTHORIZED", fetched: 0 };
  const host = typeof source.officialHost === "string" ? source.officialHost.toLowerCase() : "";
  const seed = safeUrl(source.sourcePageUrl, host);
  if (!seed || !source.id || !host) return { ok: false, code: "CANONICAL_SOURCE_RECORD_INVALID", fetched: 0 };

  let robotsText;
  try {
    const result = await boundedFetch(new URL("/robots.txt", seed.origin).toString(), {
      fetchImpl, host, maxBytes: 256 * 1024, timeoutMs: 10000,
    });
    robotsText = new TextDecoder().decode(result.bytes);
  } catch (error) {
    return { ok: false, code: "ROBOTS_UNAVAILABLE_FAIL_CLOSED", detail: error.message, fetched: 0 };
  }

  const rejected = [];
  const discovered = [seed.toString()];
  const sitemapUrls = [...robotsText.matchAll(/^\s*sitemap\s*:\s*(\S+)/gim)].map(m => m[1]).slice(0, 3);
  for (const raw of sitemapUrls) {
    const u = safeUrl(raw, host);
    if (!u || !robotsAllowsPath(robotsText, u.pathname + u.search)) {
      rejected.push({ url: raw, reason: "SITEMAP_URL_REJECTED" });
      continue;
    }
    try {
      const result = await boundedFetch(u.toString(), { fetchImpl, host, maxBytes: 1024 * 1024 });
      for (const loc of xmlLocations(new TextDecoder().decode(result.bytes))) {
        const candidate = safeUrl(loc, host);
        if (candidate && discovered.length < 500 && !discovered.includes(candidate.toString())) discovered.push(candidate.toString());
      }
    } catch (error) { rejected.push({ url: u.toString(), reason: "SITEMAP_FETCH_FAILED", detail: error.message }); }
  }

  const queue = discovered.map(url => ({ url, depth: 0 }));
  const seen = new Set();
  const pages = [];
  const documentCandidates = [];
  while (queue.length && pages.length < maxPages) {
    const item = queue.shift();
    const u = safeUrl(item.url, host);
    if (!u || seen.has(u.toString())) continue;
    seen.add(u.toString());
    if (!robotsAllowsPath(robotsText, u.pathname + u.search)) {
      rejected.push({ url: u.toString(), reason: "ROBOTS_DISALLOWED" });
      continue;
    }
    if (/\.pdf$/i.test(u.pathname)) {
      documentCandidates.push({ url: u.toString(), sourceId: source.id, robotsAllowed: true,
        documentDownloadEligible: false, reason: "DOCUMENT_SCOPED_DOWNLOAD_RIGHTS_REQUIRED" });
      continue;
    }
    let result;
    try { result = await boundedFetch(u.toString(), { fetchImpl, host, maxBytes: 1024 * 1024 }); }
    catch (error) { rejected.push({ url: u.toString(), reason: "PAGE_FETCH_FAILED", detail: error.message }); continue; }
    const type = (result.response.headers.get("content-type") || "").toLowerCase();
    if (!type.includes("text/html") && !type.includes("application/xhtml+xml")) {
      rejected.push({ url: u.toString(), reason: "HTML_CONTENT_TYPE_REQUIRED" });
      continue;
    }
    const html = new TextDecoder().decode(result.bytes);
    const info = metadata(html, result.finalUrl, host);
    pages.push({ url: result.finalUrl, sourceId: source.id, title: info.title || null,
      captureSha256: await hash(result.bytes), byteSize: result.bytes.byteLength,
      capturedAt: now(), depth: item.depth });
    if (item.depth < maxDepth) for (const link of info.links) {
      if (queue.length < 500 && !seen.has(link) && !queue.some(entry => entry.url === link)) queue.push({ url: link, depth: item.depth + 1 });
    }
  }

  return {
    ok: true, sourceId: source.id, status: "discovery_completed", pages, documentCandidates, rejected,
    counts: { pagesFetched: pages.length, documentCandidates: documentCandidates.length, rejected: rejected.length },
    policy: {
      sourceRegistryRecordRequired: true, globalAutomatedAccessPolicyRequired: true,
      robotsCheckedForEveryFetchedPath: true, sameOfficialHostOnly: true, responseBytesBounded: true,
      pageBodiesPersisted: false, documentDownloadsPerformed: false, technicalClaimsExtracted: false,
      factualVerificationPerformed: false, evidenceApproved: false, catalogMutation: false, publication: false,
    },
  };
}
