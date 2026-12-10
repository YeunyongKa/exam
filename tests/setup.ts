import { existsSync } from "node:fs";

// Load .env.local (or .env.test) for DB integration tests if present.
for (const file of [".env.test", ".env.local"]) {
  if (existsSync(file)) {
    process.loadEnvFile(file);
    break;
  }
}
