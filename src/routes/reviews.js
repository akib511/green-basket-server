import express from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/database.js";
import { requireAuth } from "../middleware/auth.js";

const router = express.Router();

router.use(requireAuth);

const allowedRoles = ["customer", "manager"];

const getUserId = (user) => {
  return user.id || user._id;
};

const toObjectId = (id) => {
  if (!id || !ObjectId.isValid(String(id))) return null;
  return new ObjectId(String(id));
};

const getProductId = (item) => {
  return item.productId || item._id || item.id;
};

const sameId = (first, second) => {
  return String(first) === String(second);
};

// GET: Products eligible for review
router.get("/eligible-products", async (req, res) => {
  try {
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: "Access denied.",
      });
    }

    const db = getDB();
    const userId = toObjectId(getUserId(req.user));

    const orders = await db.collection("orders")
      .find({
        userId,
        orderStatus: "delivered",
      })
      .sort({ createdAt: -1 })
      .toArray();

    const reviews = await db.collection("reviews")
      .find({ userId })
      .toArray();

    const reviewedKeys = new Set(
      reviews.map(
        (review) => `${review.orderId}_${review.productId}`
      )
    );

    const eligibleProducts = [];

    for (const order of orders) {
      for (const item of order.items || []) {
        const productId = toObjectId(getProductId(item));

        if (!productId) continue;

        const reviewKey = `${order._id}_${productId}`;

        const product = await db.collection("products").findOne({
          _id: productId,
        });

        if (!product) continue;

        eligibleProducts.push({
          productId: String(product._id),
          orderId: String(order._id),
          productName: product.name || product.productName || item.name,
          imageUrl: product.imageUrl || item.imageUrl || "",
          price: product.price ?? item.price ?? 0,
          orderNumber: order.orderNumber,
          deliveredAt: order.updatedAt || order.createdAt,
          reviewed: reviewedKeys.has(reviewKey),
        });
      }
    }

    return res.status(200).json({
      success: true,
      data: eligibleProducts,
    });
  } catch (error) {
    console.error("Eligible Reviews Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch eligible products.",
    });
  }
});

// GET: My reviews
router.get("/my", async (req, res) => {
  try {
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: "Access denied.",
      });
    }

    const db = getDB();
    const userId = toObjectId(getUserId(req.user));

    const reviews = await db.collection("reviews")
      .find({ userId })
      .sort({ createdAt: -1 })
      .toArray();

    const productIds = reviews.map((review) => review.productId);

    const products = await db.collection("products")
      .find({ _id: { $in: productIds } })
      .toArray();

    const productMap = new Map(
      products.map((product) => [String(product._id), product])
    );

    const result = reviews.map((review) => {
      const product = productMap.get(String(review.productId));

      return {
        ...review,
        productName: product?.name || product?.productName || "Product unavailable",
        imageUrl: product?.imageUrl || "",
      };
    });

    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    console.error("My Reviews Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch reviews.",
    });
  }
});

// POST: Create review
router.post("/", async (req, res) => {
  try {
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: "Access denied.",
      });
    }

    const { productId, orderId, rating, comment } = req.body;

    const productObjectId = toObjectId(productId);
    const orderObjectId = toObjectId(orderId);
    const userId = toObjectId(getUserId(req.user));

    if (!productObjectId || !orderObjectId) {
      return res.status(400).json({
        success: false,
        message: "Invalid product or order ID.",
      });
    }

    if (!Number.isInteger(Number(rating)) || Number(rating) < 1 || Number(rating) > 5) {
      return res.status(400).json({
        success: false,
        message: "Rating must be between 1 and 5.",
      });
    }

    if (typeof comment !== "string" || !comment.trim()) {
      return res.status(400).json({
        success: false,
        message: "Please write a review comment.",
      });
    }

    if (comment.trim().length > 1000) {
      return res.status(400).json({
        success: false,
        message: "Review cannot exceed 1000 characters.",
      });
    }

    const db = getDB();

    const order = await db.collection("orders").findOne({
      _id: orderObjectId,
      userId,
      orderStatus: "delivered",
    });

    if (!order) {
      return res.status(403).json({
        success: false,
        message: "You can only review products from delivered orders.",
      });
    }

    const purchasedProduct = (order.items || []).some((item) =>
      sameId(getProductId(item), productObjectId)
    );

    if (!purchasedProduct) {
      return res.status(403).json({
        success: false,
        message: "This product does not belong to the selected order.",
      });
    }

    const existingReview = await db.collection("reviews").findOne({
      userId,
      productId: productObjectId,
      orderId: orderObjectId,
    });

    if (existingReview) {
      return res.status(409).json({
        success: false,
        message: "You have already reviewed this product.",
      });
    }

    const product = await db.collection("products").findOne({
      _id: productObjectId,
    });

    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found.",
      });
    }

    const review = {
      userId,
      productId: productObjectId,
      orderId: orderObjectId,
      rating: Number(rating),
      comment: comment.trim(),
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const result = await db.collection("reviews").insertOne(review);

    return res.status(201).json({
      success: true,
      message: "Review submitted successfully.",
      data: {
        ...review,
        _id: result.insertedId,
        productName: product.name || product.productName,
        imageUrl: product.imageUrl || "",
      },
    });
  } catch (error) {
    console.error("Create Review Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to submit review.",
    });
  }
});

// PUT: Update own review
router.put("/:id", async (req, res) => {
  try {
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: "Access denied.",
      });
    }

    const reviewId = toObjectId(req.params.id);
    const userId = toObjectId(getUserId(req.user));
    const { rating, comment } = req.body;

    if (!reviewId) {
      return res.status(400).json({
        success: false,
        message: "Invalid review ID.",
      });
    }

    if (!Number.isInteger(Number(rating)) || Number(rating) < 1 || Number(rating) > 5) {
      return res.status(400).json({
        success: false,
        message: "Rating must be between 1 and 5.",
      });
    }

    if (typeof comment !== "string" || !comment.trim() || comment.trim().length > 1000) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid review comment.",
      });
    }

    const db = getDB();

    const result = await db.collection("reviews").updateOne(
      {
        _id: reviewId,
        userId,
      },
      {
        $set: {
          rating: Number(rating),
          comment: comment.trim(),
          updatedAt: new Date(),
        },
      }
    );

    if (!result.matchedCount) {
      return res.status(404).json({
        success: false,
        message: "Review not found.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Review updated successfully.",
    });
  } catch (error) {
    console.error("Update Review Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to update review.",
    });
  }
});

// DELETE: Delete own review
router.delete("/:id", async (req, res) => {
  try {
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: "Access denied.",
      });
    }

    const reviewId = toObjectId(req.params.id);
    const userId = toObjectId(getUserId(req.user));

    if (!reviewId) {
      return res.status(400).json({
        success: false,
        message: "Invalid review ID.",
      });
    }

    const result = await getDB().collection("reviews").deleteOne({
      _id: reviewId,
      userId,
    });

    if (!result.deletedCount) {
      return res.status(404).json({
        success: false,
        message: "Review not found.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Review deleted successfully.",
    });
  } catch (error) {
    console.error("Delete Review Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to delete review.",
    });
  }
});

export default router;