import mongoose from "mongoose";
import { loadConfig } from "./config/env.js";
import { connectDatabase } from "./config/database.js";
import { createApp } from "./app.js";
import { publishDueCalendarEvents } from "./modules/calendar/calendar.service.js";
import { processAbsences } from "./modules/attendance/attendance.controller.js";

async function start() {
  const config = loadConfig();
  await connectDatabase(config.mongoUri);
  await publishDueCalendarEvents().catch(error => process.stderr.write(`Scheduled calendar publication check failed: ${error.message}\n`));
  await processAbsences(config.timeZone).catch(error => process.stderr.write(`Scheduled absence check failed: ${error.message}\n`));
  const publicationTimer = setInterval(() => publishDueCalendarEvents().catch(error => process.stderr.write(`Scheduled calendar publication check failed: ${error.message}\n`)), 15000);
  publicationTimer.unref();
  const absenceTimer = setInterval(() => processAbsences(config.timeZone).catch(error => process.stderr.write(`Scheduled absence check failed: ${error.message}\n`)), 60000);
  absenceTimer.unref();
  const app = createApp(config);
  const server = app.listen(config.port, "0.0.0.0", () => process.stdout.write(`ProJenius API listening on port ${config.port}\n`));
  const shutdown = signal => {
    process.stdout.write(`Received ${signal}; shutting down.\n`);
    clearInterval(publicationTimer);
    clearInterval(absenceTimer);
    server.close(async () => {
      await mongoose.disconnect();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
}

start().catch(error => {
  process.stderr.write(`Backend startup failed: ${error.message}\n`);
  process.exitCode = 1;
});
