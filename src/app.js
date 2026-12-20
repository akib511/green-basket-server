import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";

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
import {
  paymentsRouter,
  handleStripeWebhook,
} from "./routes/payments.js";
import { notificationsRouter } from "./routes/notifications.js";

// AI Router
import { aiRouter } from "./routes/ai.js";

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
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }

      return callback(new Error(`CORS blocked for origin: ${origin}`));
    },
    credentials: true,
  })
);

// Stripe Webhook MUST receive the raw request body.
app.post(
  "/api/payments/webhook",
  express.raw({ type: "application/json" }),
  handleStripeWebhook
);

// Other middleware
app.use(express.json());
app.use(cookieParser());

// Routes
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

// GreenBasket AI
app.use("/api/ai", aiRouter);

app.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "GreenBasket Server is Running!",
  });
});

// Error Handler
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);

  const message = err?.message || "Internal server error";
  const status = message.startsWith("CORS blocked") ? 403 : 500;

  return res.status(status).json({
    success: false,
    message,
  });
});

export default app;