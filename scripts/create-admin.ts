/**
 * Creates (or promotes) the first administrator.
 *
 *   npm run create-admin -- --email admin@university.ac.th --name "System Admin"
 *
 * The password is read from the ADMIN_PASSWORD environment variable, or
 * prompted for, so it never lands in your shell history.
 */
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { adminClient, upsertUser } from "./lib";

async function main() {
  const { values } = parseArgs({
    options: {
      email: { type: "string" },
      name: { type: "string", default: "System Administrator" },
      "staff-id": { type: "string" },
    },
  });
  if (!values.email) {
    console.error('Usage: npm run create-admin -- --email you@university.ac.th [--name "Full Name"] [--staff-id A001]');
    process.exit(1);
  }

  let password = process.env.ADMIN_PASSWORD;
  if (!password) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    password = await rl.question("Password for the administrator (min 8, letters + digits): ");
    rl.close();
  }
  if (!password || password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    console.error("Password must be at least 8 characters with letters and digits.");
    process.exit(1);
  }

  const db = adminClient();
  const id = await upsertUser(db, {
    email: values.email.trim().toLowerCase(),
    password,
    fullName: values.name!,
    role: "admin",
    staffId: values["staff-id"]?.toUpperCase(),
  });
  console.log(`Administrator ready: ${values.email} (${id})`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
