// Creates the age key pair for backups. Never overwrites a key: old backups need it.
// Usage: node scripts/backup/keygen.mjs <key-file>
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { generateIdentity, identityToRecipient } from "age-encryption";

const file = process.argv[2];
if (!file) throw new Error("usage: node scripts/backup/keygen.mjs <key-file>");
const identity = await generateIdentity();
const recipient = await identityToRecipient(identity);
mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
writeFileSync(file, `# public key: ${recipient}\n${identity}\n`, { mode: 0o600, flag: "wx" });
console.log(recipient);
