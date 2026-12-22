
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";

import { wishlistRouter } from "./routes/wishlist.js";
import { managerRouter } from "./routes/manager.js";
import { adminRouter } from "./routes/admin.js";
import { managerDashboardRouter } from "./routes/manager-dashboard.js";
import { categoryRouter } from "./routes/category.js";
import { shopRouter } from "./routes/shop.js";
import { cartRouter } from "./routes/cart.js";
import { ordersRouter } from "./routes/orders.js";
import reviewsRouter from "./routes/reviews.js";
import productDetailsRouter from "./routes/product-details.js";
import { requireJWT } from "./middleware/jwt-auth.js";

import {
  paymentsRouter,
  handleStripeWebhook,
} from "./routes/payments.js";

import { notificationsRouter } from "./routes/notifications.js";
import { aiRouter } from "./routes/ai.js";

const app = express();

if (process.env.NODE_ENV === "production") {
  app.set("trust proxy", 1);
}

const allowedOrigins = [
  process.env.CLIENT_URL,
  process.env.NEXT_PUBLIC_APP_URL,
  process.env.BETTER_AUTH_URL,
  "http://localhost:3000",
  "http://127.0.0.1:3000",
]
  .filter(Boolean)
  .map((origin) => {
    try {
      return new URL(origin).origin;
    } catch {
      return null;
    }
  })
  .filter(Boolean);

// Security Headers
app.use(
  helmet({
    crossOriginResourcePolicy: {
      policy: "cross-origin",
    },
  })
);

// CORS
app.use(
  cors({
    origin(origin, callback) {
      if (!origin) return callback(null, true);

      let normalizedOrigin;

      try {
        normalizedOrigin = new URL(origin).origin;
      } catch {
        return callback(new Error("CORS blocked"));
      }

      if (allowedOrigins.includes(normalizedOrigin)) {
        return callback(null, true);
      }

      return callback(new Error("CORS blocked"));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

// Rate Limiting
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many requests. Please try again later.",
  },
});

app.use("/api", (req, res, next) => {
  if (req.path === "/payments/webhook") {
    return next();
  }

  return apiLimiter(req, res, next);
});

// Stripe Webhook
app.post(
  "/api/payments/webhook",
  express.raw({
    type: "application/json",
    limit: "1mb",
  }),
  handleStripeWebhook
);

// Request Body Security
app.use(express.json({ limit: "1mb" }));

app.use(
  express.urlencoded({
    extended: false,
    limit: "1mb",
  })
);

app.use(cookieParser());

// Existing Routes
app.use("/api/manager", managerRouter);
app.use("/api/manager/dashboard", managerDashboardRouter);
app.use("/api/admin", adminRouter);
app.use("/api/categories", categoryRouter);
app.use("/api/shop", shopRouter);
app.use("/api/cart", cartRouter);
app.use("/api/orders", ordersRouter);

app.use("/api/customer/notifications", notificationsRouter);
app.use("/api/manager/notifications", notificationsRouter);
app.use("/api/admin/notifications", notificationsRouter);

app.use("/api/wishlist", wishlistRouter);
app.use("/api/reviews", reviewsRouter);
app.use("/api/product-details", productDetailsRouter);
app.use("/api/payments", paymentsRouter);
app.use("/api/ai", aiRouter);

// Temporary JWT Test API
app.get("/api/jwt-test", requireJWT, (req, res) => {
  return res.status(200).json({
    success: true,
    message: "JWT verification successful!",
    user: {
      id: req.user.id,
      role: req.user.role,
    },
  });
});

// Health Check
app.get("/", (req, res) => {
  return res.status(200).json({
    success: true,
    message: "GreenBasket Server is Running!",
  });
});

// 404 Handler
app.use((req, res) => {
  return res.status(404).json({
    success: false,
    message: "API endpoint not found.",
  });
});

// Centralized Error Handler
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);

  if (err?.message === "CORS blocked") {
    return res.status(403).json({
      success: false,
      message: "Origin not allowed.",
    });
  }

  if (err?.type === "entity.too.large") {
    return res.status(413).json({
      success: false,
      message: "Request payload is too large.",
    });
  }

  if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
    return res.status(400).json({
      success: false,
      message: "Invalid JSON request body.",
    });
  }

  console.error("Server Error:", err);

  return res.status(err?.status || 500).json({
    success: false,
    message:
      process.env.NODE_ENV === "production"
        ? "Internal server error."
        : err?.message || "Internal server error.",
  });
});

export default app;
