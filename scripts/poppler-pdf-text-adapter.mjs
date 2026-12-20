import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";

const execFile = promisify(execFileCallback);

/** Node/CI-only Poppler adapter. Do not import this module in Cloudflare Workers. */
export async function extractPdfTextWithPoppler(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 8 || bytes.length > 25 * 1024 * 1024) {
    throw new Error("PDF_BYTES_OUT_OF_BOUNDS");
  }
  const directory = await mkdtemp(join(tmpdir(), "roboscopia-pdf-"));
  const filePath = join(directory, "acquired.pdf");
  try {
    await writeFile(filePath, bytes, { flag: "wx", mode: 0o600 });
    const { stdout } = await execFile("pdftotext", ["-layout", "-enc", "UTF-8", filePath, "-"], {
      timeout: 30_000, maxBuffer: 12 * 1024 * 1024, windowsHide: true, encoding: "utf8",
    });
    if (!stdout.trim()) throw new Error("PDF_HAS_NO_SELECTABLE_TEXT_OCR_NOT_ENABLED");
    return stdout;
  } catch (error) {
    if (error.code === "ENOENT") throw new Error("PDFTOTEXT_NOT_AVAILABLE_POPPLER_REQUIRED");
    if (error.killed || error.code === "ETIMEDOUT") throw new Error("PDF_TEXT_EXTRACTION_TIMEOUT");
    throw error;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
