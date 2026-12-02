import bcrypt from "bcryptjs";
import { loadConfig } from "../config/env.js";
import { connectDatabase, disconnectDatabase } from "../config/database.js";
import User from "../modules/users/users.model.js";
import { password, identifier, text, validEmail } from "../shared/utils/validators.js";

async function bootstrap() {
  const config = loadConfig(process.env, { requireSecrets: false });
  if (!process.env.MONGODB_URI?.trim()) throw new Error("Set MONGODB_URI in backend/.env before bootstrapping.");
  await connectDatabase(process.env.MONGODB_URI.trim());
  await User.init();
  if (await User.exists({ role: "super_admin" })) throw new Error("A Super Admin already exists; bootstrap stopped without changing data.");
  const loginId = identifier(process.env.BOOTSTRAP_LOGIN_ID, "bootstrap login ID");
  const employeeId = identifier(process.env.BOOTSTRAP_EMPLOYEE_ID, "bootstrap employee ID");
  const name = text(process.env.BOOTSTRAP_NAME, "bootstrap name", { max: 120 });
  const email = validEmail(process.env.BOOTSTRAP_EMAIL);
  const initialPassword = password(process.env.BOOTSTRAP_PASSWORD);
  await User.create({ loginId, employeeId, name, email, role: "super_admin", department: "Administration", designation: "System Administrator", status: "active", passwordHash: await bcrypt.hash(initialPassword, 12), permissions: {} });
  process.stdout.write("Initial Super Admin created. Clear BOOTSTRAP_PASSWORD from the environment now.\n");
}

bootstrap().catch(error => {
  process.stderr.write(`Super Admin bootstrap failed: ${error.message}\n`);
  process.exitCode = 1;
}).finally(() => disconnectDatabase().catch(() => {}));
