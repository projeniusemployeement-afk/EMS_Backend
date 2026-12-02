import mongoose from "mongoose";

export async function connectDatabase(uri) {
  if (!uri) throw new Error("Missing required environment variable: MONGODB_URI");
  mongoose.set("strictQuery", true);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000, autoIndex: true });
  return mongoose.connection;
}

export async function disconnectDatabase() {
  await mongoose.disconnect();
}
