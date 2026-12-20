import express from "express";

import { requireAuth } from "../middleware/auth.js";

import {
  chatWithAI,
  shoppingAssistant,
} from "../controllers/ai.controller.js";

const router = express.Router();

// Only authenticated customers can use GreenBasket AI.
const requireCustomer = (req, res, next) => {
  if (!req.user || req.user.role !== "customer") {
    return res.status(403).json({
      success: false,
      message: "Only customers can access GreenBasket AI.",
      code: "CUSTOMER_ACCESS_REQUIRED",
    });
  }

  next();
};

// Apply authentication and customer role protection.
router.use(requireAuth, requireCustomer);

// General Grocery Chatbot
router.post("/chat", chatWithAI);

// AI Shopping Assistant
router.post("/shopping-assistant", shoppingAssistant);

export { router as aiRouter };