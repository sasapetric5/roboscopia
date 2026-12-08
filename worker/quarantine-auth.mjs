const encoder = new TextEncoder();
const decodePart = value => {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  return Uint8Array.from(atob(padded), char => char.charCodeAt(0));
};
const parsePart = value => JSON.parse(new TextDecoder().decode(decodePart(value)));
const bytesToHex = bytes => [...new Uint8Array(bytes)].map(value => value.toString(16).padStart(2, "0")).join("");

export async function verifyCloudflareAccessJwt(token, {
  issuer, audience, ownerEmails, fetchImpl = fetch, nowSeconds = Math.floor(Date.now() / 1000),
} = {}) {
  if (typeof token !== "string" || token.length > 16_384) throw new Error("ACCESS_TOKEN_MISSING");
  if (typeof issuer !== "string" || !issuer.startsWith("https://") ||
      typeof audience !== "string" || !audience.trim() ||
      !Array.isArray(ownerEmails) || ownerEmails.length < 1 || ownerEmails.length > 10 ||
      ownerEmails.some(email => typeof email !== "string" || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email))) {
    throw new Error("ACCESS_CONFIGURATION_MISSING");
  }
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("ACCESS_TOKEN_INVALID");
  let header, claims, signature;
  try {
    header = parsePart(parts[0]);
    claims = parsePart(parts[1]);
    signature = decodePart(parts[2]);
  } catch {
    throw new Error("ACCESS_TOKEN_INVALID");
  }
  if (header.alg !== "RS256" || typeof header.kid !== "string") throw new Error("ACCESS_TOKEN_ALGORITHM_INVALID");
  const normalizedIssuer = issuer.replace(/\/$/, "");
  if (claims.iss !== normalizedIssuer) throw new Error("ACCESS_ISSUER_INVALID");
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audiences.includes(audience)) throw new Error("ACCESS_AUDIENCE_INVALID");
  if (!Number.isFinite(claims.exp) || claims.exp <= nowSeconds ||
      (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > nowSeconds))) {
    throw new Error("ACCESS_TOKEN_EXPIRED_OR_NOT_YET_VALID");
  }
  const allowedEmails = new Set(ownerEmails.map(email => email.trim().toLowerCase()));
  if (typeof claims.email !== "string" ||
      !allowedEmails.has(claims.email.trim().toLowerCase())) {
    throw new Error("ACCESS_OWNER_EMAIL_NOT_ALLOWED");
  }
  const response = await fetchImpl(normalizedIssuer + "/cdn-cgi/access/certs", {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error("ACCESS_JWKS_UNAVAILABLE");
  const jwks = await response.json();
  const jwk = Array.isArray(jwks.keys) ? jwks.keys.find(key => key.kid === header.kid && key.kty === "RSA") : null;
  if (!jwk) throw new Error("ACCESS_SIGNING_KEY_NOT_FOUND");
  const publicKey = await crypto.subtle.importKey(
    "jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"],
  );
  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5", publicKey, signature, encoder.encode(parts[0] + "." + parts[1]),
  );
  if (!valid) throw new Error("ACCESS_SIGNATURE_INVALID");
  return { email: claims.email.trim().toLowerCase(), issuer: normalizedIssuer };
}

export async function verifyQuarantineIngestSignature(rawBody, {
  timestamp, signature, secret, nowSeconds = Math.floor(Date.now() / 1000),
} = {}) {
  if (typeof secret !== "string" || secret.length < 32 ||
      typeof timestamp !== "string" || !/^\d{10}$/.test(timestamp) ||
      typeof signature !== "string" || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const seconds = Number(timestamp);
  if (!Number.isSafeInteger(seconds) || Math.abs(nowSeconds - seconds) > 300) return false;
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, encoder.encode(timestamp + "." + rawBody));
  const expected = bytesToHex(digest);
  let difference = expected.length ^ signature.length;
  for (let index = 0; index < expected.length; index += 1) {
    difference |= expected.charCodeAt(index) ^ signature.toLowerCase().charCodeAt(index);
  }
  return difference === 0;
}
