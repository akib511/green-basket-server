import express from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/database.js";
import { requireAuth } from "../middleware/auth.js";

const router = express.Router();

router.use(requireAuth);

const getUserId = (req) => req.user.id || req.user._id?.toString();

const checkCustomerRole = (req, res) => {
  if (!["customer", "manager"].includes(req.user.role)) {
    res.status(403).json({
      success: false,
      message: "You are not allowed to access wishlist.",
    });

    return false;
  }

  return true;
};

// GET Wishlist
router.get("/", async (req, res) => {
  try {
    if (!checkCustomerRole(req, res)) return;

    const db = getDB();
    const userId = getUserId(req);

    const wishlist = await db.collection("wishlists").findOne({ userId });

    const productIds = wishlist?.productIds || [];

    const products = await db
      .collection("products")
      .find({
        _id: { $in: productIds },
      })
      .toArray();

    res.json({
      success: true,
      message: "Wishlist retrieved successfully.",
      data: products,
    });
  } catch (error) {
    console.error("Wishlist Retrieval Error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to retrieve wishlist.",
    });
  }
});

// ADD Product to Wishlist
router.post("/:productId", async (req, res) => {
  try {
    if (!checkCustomerRole(req, res)) return;

    const { productId } = req.params;

    if (!ObjectId.isValid(productId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid product ID.",
      });
    }

    const db = getDB();
    const userId = getUserId(req);
    const productsCollection = db.collection("products");
    const wishlistCollection = db.collection("wishlists");

    const product = await productsCollection.findOne({
      _id: new ObjectId(productId),
    });

    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found.",
      });
    }

    await wishlistCollection.updateOne(
      { userId },
      {
        $addToSet: {
          productIds: new ObjectId(productId),
        },
        $setOnInsert: {
          userId,
          createdAt: new Date(),
        },
        $set: {
          updatedAt: new Date(),
        },
      },
      { upsert: true }
    );

    res.json({
      success: true,
      message: "Product added to wishlist.",
    });
  } catch (error) {
    console.error("Add Wishlist Error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to add product to wishlist.",
    });
  }
});

// REMOVE Product from Wishlist
router.delete("/:productId", async (req, res) => {
  try {
    if (!checkCustomerRole(req, res)) return;

    const { productId } = req.params;

    if (!ObjectId.isValid(productId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid product ID.",
      });
    }

    const db = getDB();
    const userId = getUserId(req);

    await db.collection("wishlists").updateOne(
      { userId },
      {
        $pull: {
          productIds: new ObjectId(productId),
        },
        $set: {
          updatedAt: new Date(),
        },
      }
    );

    res.json({
      success: true,
      message: "Product removed from wishlist.",
    });
  } catch (error) {
    console.error("Remove Wishlist Error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to remove product from wishlist.",
    });
  }
});

export { router as wishlistRouter };