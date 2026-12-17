import express from "express";
import { requireAuth, requireManager, requireStoreOwnership } from "../middleware/auth.js";
import { getDB } from "../config/database.js";

const router = express.Router();

// GET /api/manager/me
router.get("/me", requireAuth, requireManager, requireStoreOwnership, async (req, res) => {
  try {
    const db = getDB();

    // Get manager user data
    const manager = req.user; // Already verified as manager by middleware

    // Get assigned store data
    const store = req.store; // Already verified in middleware

    res.status(200).json({
      success: true,
      message: "Manager information retrieved successfully",
      data: {
        manager: {
          id: manager.id,
          name: manager.name,
          email: manager.email,
          role: manager.role,
          photoURL: manager.photoURL,
        },
        store: {
          id: store.id,
          name: store.name,
          status: store.status,
        },
      },
    });
  } catch (error) {
    console.error("GET /api/manager/me error:", error.message);
    res.status(500).json({
      success: false,
      message: "Failed to retrieve manager information",
      error: error.message,
    });
  }
});

export { router as managerRouter };
