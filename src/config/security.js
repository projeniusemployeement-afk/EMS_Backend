import helmet from "helmet";
import express from "express";

export function configureSecurity(app, config) {
  app.disable("x-powered-by");
  if (config.nodeEnv === "production") app.set("trust proxy", 1);
  app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
  app.use(express.json({ limit: "100kb", strict: true }));
  app.use(express.urlencoded({ extended: false, limit: "20kb", parameterLimit: 30 }));
}
