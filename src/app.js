import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";

import { managerRouter } from "./routes/manager.js";
import { categoryRouter } from "./routes/category.js";

const app = express();

app.use(
  cors({
    origin: process.env.CLIENT_URL,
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

export default app;