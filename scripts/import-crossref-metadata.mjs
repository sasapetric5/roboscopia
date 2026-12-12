import { readFile, writeFile } from "node:fs/promises";
import { importCrossrefMetadata } from "../adapters/crossref-metadata-import.mjs";

function args(argv) {
  const result = {};
  for (let index = 0; index < argv.length; index++) {
    const key = argv[index];
    if (key === "--help") result.help = true;
    else if (key === "--input" || key === "--output" || key === "--max-records") {
      const value = argv[++index];
      if (!value || value.startsWith("--")) throw new Error("MISSING_VALUE_" + key.slice(2).toUpperCase());
      result[key.slice(2)] = value;
    } else throw new Error("UNKNOWN_ARGUMENT_" + key);
  }
  return result;
}

async function main() {
  const options = args(process.argv.slice(2));
  if (options.help) {
    console.log("Usage: node scripts/import-crossref-metadata.mjs --input <crossref-response.json> [--output <proposals.json>] [--max-records 1..500]");
    return;
  }
  if (!options.input) throw new Error("INPUT_FILE_REQUIRED");
  const maxRecords = options["max-records"] === undefined ? 100 : Number(options["max-records"]);
  const payload = JSON.parse(await readFile(options.input, "utf8"));
  const report = importCrossrefMetadata(payload, { maxRecords });
  const output = JSON.stringify(report, null, 2) + "\n";
  if (options.output) await writeFile(options.output, output, { encoding: "utf8", flag: "wx" });
  else process.stdout.write(output);
}

main().catch(error => {
  process.stderr.write(String(error?.message ?? error) + "\n");
  process.exitCode = 1;
});
