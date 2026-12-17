import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";

import { managerRouter } from "./routes/manager.js";
import { categoryRouter } from "./routes/category.js";

const app = express();

const allowedOrigins = [
  process.env.CLIENT_URL,
  process.env.NEXT_PUBLIC_APP_URL,
  process.env.BETTER_AUTH_URL,
  "http://localhost:3000",
  "http://127.0.0.1:3000",
].filter(Boolean);

app.use(
  cors({
    origin(origin, callback) {
      // Allow non-browser requests (no Origin header) and allowed local origins.
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error(`CORS blocked for origin: ${origin}`));
    },
    credentials: true,
  })
);

app.use(express.json());
app.use(cookieParser());

// Routes
app.use("/api/manager", managerRouter);
app.use("/api/categories", categoryRouter);

app.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "GreenBasket Server is Running!",
  });
});

// Basic error handler (including multer/CORS errors)
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);

  const message = err?.message || "Internal server error";
  const status = message.startsWith("CORS blocked") ? 403 : 400;

  // Multer/file and validation-like errors get 400; fallback to 500 when unknown.
  const isKnownClientError =
    status === 403 ||
    message.includes("Only image files are allowed") ||
    message.includes("File too large");

  return res.status(isKnownClientError ? status : 500).json({
    success: false,
    message,
  });
});

export default app;
