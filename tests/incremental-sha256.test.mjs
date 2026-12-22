import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { IncrementalSha256, hashPdfByteStream } from "../worker/incremental-sha256.mjs";

const expected = bytes => createHash("sha256").update(bytes).digest("hex");

test("incremental SHA-256 matches standard empty and short vectors", () => {
  assert.equal(new IncrementalSha256().digestHex(),
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  const hash = new IncrementalSha256();
  hash.update(new TextEncoder().encode("a"));
  hash.update(new TextEncoder().encode("bc"));
  assert.equal(hash.digestHex(),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("incremental SHA-256 is invariant to arbitrary chunk boundaries", () => {
  const bytes = Uint8Array.from({ length: 2_000_123 }, (_, i) => (i * 31 + 7) & 255);
  const hash = new IncrementalSha256();
  for (let offset = 0; offset < bytes.length;) {
    const size = Math.min((offset % 997) + 1, bytes.length - offset);
    hash.update(bytes.subarray(offset, offset + size));
    offset += size;
  }
  assert.equal(hash.digestHex(), expected(bytes));
});

test("stream hash consumes the complete declared representation without buffering it", async () => {
  const bytes = Uint8Array.from({ length: 5_250_899 }, (_, i) => (i * 13) & 255);
  let progress = 0;
  const stream = new ReadableStream({
    start(controller) {
      for (let offset = 0; offset < bytes.length; offset += 32_771) {
        controller.enqueue(bytes.subarray(offset, Math.min(offset + 32_771, bytes.length)));
      }
      controller.close();
    },
  });
  const result = await hashPdfByteStream(stream, {
    expectedBytes: bytes.length, maxBytes: bytes.length,
    onChunk: value => { progress = value; },
  });
  assert.deepEqual(result, {
    sha256: expected(bytes), byteLength: bytes.length, complete: true,
  });
  assert.equal(progress, bytes.length);
});

test("stream hash rejects short and oversized bodies", async () => {
  const short = new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(8)); controller.close(); },
  });
  await assert.rejects(hashPdfByteStream(short, { expectedBytes: 9, maxBytes: 9 }),
    error => error.code === "PDF_STREAM_SIZE_MISMATCH");

  const long = new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(10)); controller.close(); },
  });
  await assert.rejects(hashPdfByteStream(long, { expectedBytes: 9, maxBytes: 9 }),
    error => error.code === "PDF_STREAM_SIZE_EXCEEDED");
});

test("hash API rejects reuse and non-byte inputs", () => {
  const hash = new IncrementalSha256();
  assert.throws(() => hash.update(new ArrayBuffer(1)),
    error => error.code === "SHA256_INPUT_MUST_BE_UINT8ARRAY");
  hash.digestHex();
  assert.throws(() => hash.update(new Uint8Array(1)),
    error => error.code === "SHA256_ALREADY_FINALIZED");
});
