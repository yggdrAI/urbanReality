import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";

let memoryServer;

const connectDB = async () => {
  const uri = process.env.MONGO_URI || process.env.MONGODB_URI || "mongodb://localhost:27017/urban-reality";

  try {
    await mongoose.connect(uri, {
      useNewUrlParser: true,
      useUnifiedTopology: true
    });
    console.log("MongoDB connected");
    return;
  } catch (err) {
    console.warn("MongoDB connection failed, falling back to in-memory MongoDB:", err.message || err);
  }

  try {
    memoryServer = await MongoMemoryServer.create();
    const fallbackUri = memoryServer.getUri();
    await mongoose.connect(fallbackUri, {
      useNewUrlParser: true,
      useUnifiedTopology: true
    });
    console.log("MongoDB connected via in-memory server");
  } catch (fallbackErr) {
    console.error("MongoDB fallback connection error:", fallbackErr);
    process.exit(1);
  }
};

export default connectDB;
