import express from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/database.js";
import { requireAuth } from "../middleware/auth.js";

const router = express.Router();

// GET /api/product-details/:id
router.get("/:id", requireAuth, async (req, res) => {
  try {
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid product ID",
      });
    }

    const db = getDB();

    const product = await db.collection("products").findOne({
      _id: new ObjectId(id),
    });

    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found",
      });
    }

    // Store information
    let store = null;

    if (product.storeId) {
      const storeId = ObjectId.isValid(String(product.storeId))
        ? new ObjectId(String(product.storeId))
        : product.storeId;

      store = await db.collection("stores").findOne({
        _id: storeId,
      });
    }

    // Category information
    let category = null;

    if (product.categoryId) {
      const categoryId = ObjectId.isValid(String(product.categoryId))
        ? new ObjectId(String(product.categoryId))
        : product.categoryId;

      category = await db.collection("categories").findOne({
        _id: categoryId,
      });
    }

    // Customer reviews
    const reviews = await db
      .collection("reviews")
      .find({
        productId: product._id,
      })
      .sort({ createdAt: -1 })
      .limit(10)
      .toArray();

    const reviewStats = await db
      .collection("reviews")
      .aggregate([
        {
          $match: {
            productId: product._id,
          },
        },
        {
          $group: {
            _id: null,
            averageRating: { $avg: "$rating" },
            totalReviews: { $sum: 1 },
          },
        },
      ])
      .toArray();

    const stats = reviewStats[0] || {
      averageRating: 0,
      totalReviews: 0,
    };

    return res.status(200).json({
      success: true,
      message: "Product details retrieved successfully",
      data: {
        ...product,
        store,
        category,
        reviews,
        reviewStats: {
          averageRating: Number((stats.averageRating || 0).toFixed(1)),
          totalReviews: stats.totalReviews,
        },
      },
    });
  } catch (error) {
    console.error("Product Details API Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve product details",
    });
  }
});

export default router;