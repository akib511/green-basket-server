import express from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/database.js";
import { requireAuth } from "../middleware/auth.js";

const router = express.Router();

const allowedRoles = ["customer"]; // only customers can buy/add-to-cart

function checkRole(req, res) {
  if (!allowedRoles.includes(req.user?.role)) {
    res.status(403).json({
      success: false,
      message: "Only customers can use cart or purchase products.",
    });

    return false;
  }

  return true;
}

// GET /api/cart
// Get logged-in user's cart
router.get("/", requireAuth, async (req, res) => {
  try {
    if (!checkRole(req, res)) return;

    const db = getDB();

    const cart = await db.collection("carts").findOne({
      userId: req.user.id,
    });

    const items = cart?.items || [];

    const totalQuantity = items.reduce(
      (total, item) => total + item.quantity,
      0
    );

    const subtotal = items.reduce(
      (total, item) => total + item.price * item.quantity,
      0
    );

    res.status(200).json({
      success: true,
      message: "Cart retrieved successfully",
      data: {
        items,
        totalQuantity,
        subtotal,
        totalItems: items.length,
      },
    });
  } catch (error) {
    console.error("GET Cart Error:", error.message);

    res.status(500).json({
      success: false,
      message: "Failed to retrieve cart",
    });
  }
});

// POST /api/cart/items
// Add product to cart
router.post("/items", requireAuth, async (req, res) => {
  try {
    if (!checkRole(req, res)) return;

    const { productId, quantity = 1 } = req.body;

    if (!ObjectId.isValid(productId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid product ID",
      });
    }

    if (
      !Number.isInteger(quantity) ||
      quantity < 1
    ) {
      return res.status(400).json({
        success: false,
        message: "Quantity must be a positive integer",
      });
    }

    const db = getDB();

    const product = await db.collection("products").findOne({
      _id: new ObjectId(productId),
      status: "available",
      stock: { $gt: 0 },
    });

    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product is unavailable or out of stock",
      });
    }

    // A manager cannot purchase products from their own store.
    if (
      req.user.role === "manager" &&
      product.managerId === req.user.id
    ) {
      return res.status(403).json({
        success: false,
        message: "You cannot purchase products from your own store",
      });
    }

    if (quantity > product.stock) {
      return res.status(400).json({
        success: false,
        message: `Only ${product.stock} items are available`,
      });
    }

    const cartCollection = db.collection("carts");

    let cart = await cartCollection.findOne({
      userId: req.user.id,
    });

    const productPrice =
      product.discountPrice ?? product.price;

    const existingItem = cart?.items?.find(
      (item) => item.productId === productId
    );

    let updatedItems = cart?.items || [];

    if (existingItem) {
      const newQuantity = existingItem.quantity + quantity;

      if (newQuantity > product.stock) {
        return res.status(400).json({
          success: false,
          message: `Only ${product.stock} items are available`,
        });
      }

      updatedItems = updatedItems.map((item) =>
        item.productId === productId
          ? {
              ...item,
              quantity: newQuantity,
              price: productPrice,
              updatedAt: new Date(),
            }
          : item
      );
    } else {
      const newItem = {
        productId: product._id.toString(),
        productName: product.name,
        imageUrl: product.imageUrl || product.image || "",
        storeId: product.storeId,
        storeName: product.storeName,
        managerId: product.managerId,
        categoryId: product.categoryId,
        price: productPrice,
        originalPrice: product.price,
        unit: product.unit,
        quantity,
        addedAt: new Date(),
      };

      updatedItems = [...updatedItems, newItem];
    }

    if (cart) {
      await cartCollection.updateOne(
        { userId: req.user.id },
        {
          $set: {
            items: updatedItems,
            updatedAt: new Date(),
          },
        }
      );
    } else {
      await cartCollection.insertOne({
        userId: req.user.id,
        items: updatedItems,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }

    res.status(200).json({
      success: true,
      message: "Product added to cart successfully",
    });
  } catch (error) {
    console.error("Add to Cart Error:", error.message);

    res.status(500).json({
      success: false,
      message: "Failed to add product to cart",
    });
  }
});

// PATCH /api/cart/items/:productId
// Update product quantity
router.patch("/items/:productId", requireAuth, async (req, res) => {
  try {
    if (!checkRole(req, res)) return;

    const { productId } = req.params;
    const { quantity } = req.body;

    if (!ObjectId.isValid(productId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid product ID",
      });
    }

    if (!Number.isInteger(quantity) || quantity < 1) {
      return res.status(400).json({
        success: false,
        message: "Quantity must be a positive integer",
      });
    }

    const db = getDB();

    const product = await db.collection("products").findOne({
      _id: new ObjectId(productId),
      status: "available",
    });

    if (!product || product.stock < quantity) {
      return res.status(400).json({
        success: false,
        message: "Requested quantity is not available",
      });
    }

    if (
      req.user.role === "manager" &&
      product.managerId === req.user.id
    ) {
      return res.status(403).json({
        success: false,
        message: "You cannot purchase products from your own store",
      });
    }

    const cartCollection = db.collection("carts");

    const cart = await cartCollection.findOne({
      userId: req.user.id,
    });

    if (!cart) {
      return res.status(404).json({
        success: false,
        message: "Cart not found",
      });
    }

    const itemExists = cart.items.some(
      (item) => item.productId === productId
    );

    if (!itemExists) {
      return res.status(404).json({
        success: false,
        message: "Product not found in cart",
      });
    }

    const updatedItems = cart.items.map((item) =>
      item.productId === productId
        ? {
            ...item,
            quantity,
            price: product.discountPrice ?? product.price,
            updatedAt: new Date(),
          }
        : item
    );

    await cartCollection.updateOne(
      { userId: req.user.id },
      {
        $set: {
          items: updatedItems,
          updatedAt: new Date(),
        },
      }
    );

    res.status(200).json({
      success: true,
      message: "Cart quantity updated successfully",
    });
  } catch (error) {
    console.error("Update Cart Error:", error.message);

    res.status(500).json({
      success: false,
      message: "Failed to update cart",
    });
  }
});

// DELETE /api/cart/items/:productId
// Remove product from cart
router.delete("/items/:productId", requireAuth, async (req, res) => {
  try {
    if (!checkRole(req, res)) return;

    const { productId } = req.params;

    const db = getDB();

    const result = await db.collection("carts").updateOne(
      { userId: req.user.id },
      {
        $pull: {
          items: { productId },
        },
        $set: {
          updatedAt: new Date(),
        },
      }
    );

    if (result.matchedCount === 0) {
      return res.status(404).json({
        success: false,
        message: "Cart not found",
      });
    }

    res.status(200).json({
      success: true,
      message: "Product removed from cart successfully",
    });
  } catch (error) {
    console.error("Remove Cart Item Error:", error.message);

    res.status(500).json({
      success: false,
      message: "Failed to remove product from cart",
    });
  }
});

// DELETE /api/cart
// Clear entire cart
router.delete("/", requireAuth, async (req, res) => {
  try {
    if (!checkRole(req, res)) return;

    const db = getDB();

    await db.collection("carts").updateOne(
      { userId: req.user.id },
      {
        $set: {
          items: [],
          updatedAt: new Date(),
        },
      }
    );

    res.status(200).json({
      success: true,
      message: "Cart cleared successfully",
    });
  } catch (error) {
    console.error("Clear Cart Error:", error.message);

    res.status(500).json({
      success: false,
      message: "Failed to clear cart",
    });
  }
});

export { router as cartRouter };