/*
 * Create the first ADMIN account from ADMIN_EMAIL, ADMIN_PASSWORD (and optional
 * ADMIN_NAME) in .env.  Run: npm run create-admin
 * Saved in the admins table. If that email is already an admin, nothing is changed. The password is never printed.
 */
import { z } from "zod";
import { disconnectDatabase } from "../src/config/db.js";
import { emailSchema, nameSchema, passwordSchema } from "../src/validators/auth.validator.js";
import { hashPassword } from "../src/services/auth.service.js";
import * as adminModel from "../src/models/admin.model.js";

const inputSchema = z.object({
  ADMIN_EMAIL: emailSchema,
  ADMIN_PASSWORD: passwordSchema,
  ADMIN_NAME: nameSchema.default("Admin"),
});

async function main() {
  const parsed = inputSchema.safeParse(process.env);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    console.error(`Cannot create admin:\n${problems}`);
    return 1;
  }
  const { ADMIN_EMAIL: email, ADMIN_PASSWORD: password, ADMIN_NAME: name } = parsed.data;

  const existing = await adminModel.findAdminByEmail(email);
  if (existing) {
    console.log(`An admin with ${email} already exists. Nothing changed.`);
    return 0;
  }

  try {
    const admin = await adminModel.createAdmin({
      name,
      email,
      passwordHash: await hashPassword(password),
    });
    console.log(`Admin created: ${admin.email} (id ${admin.id})`);
    return 0;
  } catch (err) {
    if (adminModel.isUniqueViolation(err)) {
      console.log(`An admin with ${email} already exists. Nothing changed.`);
      return 0;
    }
    console.error(`Failed to create admin: ${err.code ?? err.name}`);
    return 1;
  }
}

const exitCode = await main();
await disconnectDatabase();
process.exit(exitCode);
