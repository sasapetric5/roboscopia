import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { verifyCloudflareAccessJwt } from "../worker/quarantine-auth.mjs";

const encoder = new TextEncoder();
const issuer = "https://roboscopia.cloudflareaccess.com";
const audience = "roboscopia-quarantine-audience";
const ownerEmails = ["owner@example.com"];
const nowSeconds = 1_796_752_800;

const pair = await webcrypto.subtle.generateKey(
  {
    name: "RSASSA-PKCS1-v1_5",
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: "SHA-256",
  },
  true,
  ["sign", "verify"],
);
const jwk = await webcrypto.subtle.exportKey("jwk", pair.publicKey);
jwk.kid = "roboscopia-test-key";
jwk.alg = "RS256";
jwk.use = "sig";

function encode(value) {
  return Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
}

async function createToken({
  claims = {},
  signingKey = pair.privateKey,
  header = {},
} = {}) {
  const tokenHeader = { alg: "RS256", typ: "JWT", kid: jwk.kid, ...header };
  const tokenClaims = {
    iss: issuer,
    aud: audience,
    exp: nowSeconds + 300,
    email: "owner@example.com",
    ...claims,
  };
  const signingInput = encode(tokenHeader) + "." + encode(tokenClaims);
  const signature = await webcrypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    signingKey,
    encoder.encode(signingInput),
  );
  return signingInput + "." + Buffer.from(signature).toString("base64url");
}

function fetchJwks(keys = [jwk], status = 200) {
  return async (url, options) => {
    assert.equal(url, issuer + "/cdn-cgi/access/certs");
    assert.equal(options.headers.Accept, "application/json");
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => ({ keys }),
    };
  };
}

const verify = (token, fetchImpl = fetchJwks()) =>
  verifyCloudflareAccessJwt(token, {
    issuer,
    audience,
    ownerEmails,
    fetchImpl,
    nowSeconds,
  });

test("Cloudflare Access accepts a valid RSA-signed owner JWT and normalizes email", async () => {
  const token = await createToken({ claims: { email: "OWNER@example.com" } });
  const identity = await verify(token);
  assert.deepEqual(identity, { email: "owner@example.com", issuer });
});

test("Cloudflare Access rejects a JWT with an incorrect issuer before fetching JWKS", async () => {
  const token = await createToken({ claims: { iss: "https://attacker.example" } });
  let fetched = false;
  await assert.rejects(
    verify(token, async () => { fetched = true; }),
    /ACCESS_ISSUER_INVALID/,
  );
  assert.equal(fetched, false);
});

test("Cloudflare Access rejects a JWT without the configured audience", async () => {
  const token = await createToken({ claims: { aud: ["another-application"] } });
  await assert.rejects(verify(token), /ACCESS_AUDIENCE_INVALID/);
});

test("Cloudflare Access rejects expired and not-yet-valid JWTs", async () => {
  const expired = await createToken({ claims: { exp: nowSeconds } });
  const notYetValid = await createToken({ claims: { nbf: nowSeconds + 1 } });
  await assert.rejects(verify(expired), /ACCESS_TOKEN_EXPIRED_OR_NOT_YET_VALID/);
  await assert.rejects(verify(notYetValid), /ACCESS_TOKEN_EXPIRED_OR_NOT_YET_VALID/);
});

test("Cloudflare Access rejects an email outside the exact owner allowlist", async () => {
  const token = await createToken({ claims: { email: "other@example.com" } });
  await assert.rejects(verify(token), /ACCESS_OWNER_EMAIL_NOT_ALLOWED/);
});

test("Cloudflare Access rejects a token whose RSA signature was modified", async () => {
  const token = await createToken();
  const [header, claims, signature] = token.split(".");
  const replacement = (signature[0] === "A" ? "B" : "A") + signature.slice(1);
  await assert.rejects(verify([header, claims, replacement].join(".")), /ACCESS_SIGNATURE_INVALID/);
});

test("Cloudflare Access rejects a signing key id absent from the JWKS", async () => {
  const token = await createToken();
  await assert.rejects(verify(token, fetchJwks([])), /ACCESS_SIGNING_KEY_NOT_FOUND/);
});

test("Cloudflare Access fails closed when the JWKS endpoint is unavailable", async () => {
  const token = await createToken();
  await assert.rejects(verify(token, fetchJwks([jwk], 503)), /ACCESS_JWKS_UNAVAILABLE/);
});

test("Cloudflare Access rejects non-RS256 algorithms", async () => {
  const token = await createToken({ header: { alg: "HS256" } });
  await assert.rejects(verify(token), /ACCESS_TOKEN_ALGORITHM_INVALID/);
});
