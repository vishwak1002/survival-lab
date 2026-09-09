import { cp, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";

const outputDirectory = "public";
const staticEntries = ["index.html", "app.js", "styles.css", "assets", "lab"];

await rm(outputDirectory, { recursive: true, force: true });
await mkdir(outputDirectory, { recursive: true });
await Promise.all(staticEntries.map((entry) => cp(entry, join(outputDirectory, entry), { recursive: true })));

console.log(`Copied ${staticEntries.length} static entries to ${outputDirectory}/.`);
