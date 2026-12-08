import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { verifyQuarantineIngestSignature } from "../worker/quarantine-auth.mjs";

const encoder = new TextEncoder();
const secret = "roboscopia-test-secret-".padEnd(48, "x");
async function sign(body, timestamp, key = secret) {
  const cryptoKey = await webcrypto.subtle.importKey(
    "raw", encoder.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const digest = await webcrypto.subtle.sign("HMAC", cryptoKey, encoder.encode(timestamp + "." + body));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

test("HMAC accepts an authentic request within the five-minute window", async () => {
  const body = JSON.stringify({ item: { candidateId: "robot-a" } });
  const timestamp = "1796752800";
  const signature = await sign(body, timestamp);
  assert.equal(await verifyQuarantineIngestSignature(body, {
    timestamp, signature, secret, nowSeconds: Number(timestamp) + 300,
  }), true);
});

test("HMAC rejects a modified body even when the original signature is reused", async () => {
  const timestamp = "1796752800";
  const original = JSON.stringify({ item: { candidateId: "robot-a" } });
  const signature = await sign(original, timestamp);
  assert.equal(await verifyQuarantineIngestSignature(
    JSON.stringify({ item: { candidateId: "robot-b" } }),
    { timestamp, signature, secret, nowSeconds: Number(timestamp) },
  ), false);
});

test("HMAC rejects a signature generated with a different secret", async () => {
  const body = "{}";
  const timestamp = "1796752800";
  const signature = await sign(body, timestamp, "different-secret".padEnd(48, "y"));
  assert.equal(await verifyQuarantineIngestSignature(body, {
    timestamp, signature, secret, nowSeconds: Number(timestamp),
  }), false);
});

test("HMAC rejects requests just outside the five-minute window", async () => {
  const body = "{}";
  const timestamp = "1796752800";
  const signature = await sign(body, timestamp);
  assert.equal(await verifyQuarantineIngestSignature(body, {
    timestamp, signature, secret, nowSeconds: Number(timestamp) + 301,
  }), false);
});

test("HMAC rejects secrets shorter than 32 characters", async () => {
  const body = "{}";
  const timestamp = "1796752800";
  const signature = await sign(body, timestamp);
  assert.equal(await verifyQuarantineIngestSignature(body, {
    timestamp, signature, secret: "too-short", nowSeconds: Number(timestamp),
  }), false);
});
