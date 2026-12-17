import express from "express";
import {
  requireAuth,
  requireManager,
  requireStoreOwnership,
} from "../middleware/auth.js";
import { getDB } from "../config/database.js";

const router = express.Router();

// GET /api/manager/dashboard
// Get real dashboard statistics for the logged-in manager

router.get(
  "/",
  requireAuth,
  requireManager,
  requireStoreOwnership,
  async (req, res) => {
    try {
      const db = getDB();

      const productFilter = {
        storeId: req.store.id,
        managerId: req.user.id,
      };

      const products = db.collection("products");

      const [
        totalProducts,
        availableProducts,
        lowStockProducts,
        outOfStockProducts,
      ] = await Promise.all([
        products.countDocuments(productFilter),

        products.countDocuments({
          ...productFilter,
          stock: { $gt: 0 },
        }),

        products.countDocuments({
          ...productFilter,
          stock: { $gt: 0, $lte: 10 },
        }),

        products.countDocuments({
          ...productFilter,
          stock: { $lte: 0 },
        }),
      ]);

      return res.status(200).json({
        success: true,
        message: "Dashboard statistics retrieved successfully",
        data: {
          products: {
            total: totalProducts,
            available: availableProducts,
            lowStock: lowStockProducts,
            outOfStock: outOfStockProducts,
          },
        },
      });
    } catch (error) {
      console.error("Manager Dashboard Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to retrieve dashboard statistics",
      });
    }
  }
);

export { router as managerDashboardRouter };