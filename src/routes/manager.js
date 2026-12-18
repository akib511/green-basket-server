
import express from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/database.js";
import {
  requireAuth,
  requireManager,
  requireStoreOwnership,
} from "../middleware/auth.js";

const router = express.Router();

const managerMiddleware = [
  requireAuth,
  requireManager,
  requireStoreOwnership,
];

// GET /api/manager/me
router.get("/me", ...managerMiddleware, async (req, res) => {
  try {
    res.status(200).json({
      success: true,
      message: "Manager information retrieved successfully",
      data: {
        manager: req.manager,
        store: req.store,
      },
    });
  } catch (error) {
    console.error("GET Manager Context Error:", error.message);

    res.status(500).json({
      success: false,
      message: "Failed to retrieve manager information",
    });
  }
});

// GET /api/manager/profile
router.get("/profile", ...managerMiddleware, async (req, res) => {
  try {
    res.status(200).json({
      success: true,
      message: "Manager profile retrieved successfully",
      data: {
        manager: {
          id: req.manager.id,
          name: req.manager.name || "",
          email: req.manager.email || "",
          phoneNumber: req.manager.phoneNumber || "",
          photoURL: req.manager.photoURL || "",
          role: req.manager.role || "manager",
        },
        store: {
          id: req.store.id,
          name: req.store.name || "",
          status: req.store.status || "active",
        },
      },
    });
  } catch (error) {
    console.error("GET Manager Profile Error:", error.message);

    res.status(500).json({
      success: false,
      message: "Failed to retrieve manager profile",
    });
  }
});

// PUT /api/manager/profile
router.put("/profile", ...managerMiddleware, async (req, res) => {
  try {
    const { name, phoneNumber, photoURL } = req.body;

    if (typeof name !== "string" || !name.trim()) {
      return res.status(400).json({
        success: false,
        message: "Full name is required",
      });
    }

    const cleanName = name.trim();
    const cleanPhoneNumber =
      typeof phoneNumber === "string" ? phoneNumber.trim() : "";
    const cleanPhotoURL =
      typeof photoURL === "string" ? photoURL.trim() : "";

    if (cleanName.length < 2 || cleanName.length > 100) {
      return res.status(400).json({
        success: false,
        message: "Name must be between 2 and 100 characters",
      });
    }

    if (
      cleanPhoneNumber &&
      !/^\+?[0-9]{7,15}$/.test(cleanPhoneNumber)
    ) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid phone number",
      });
    }

    if (cleanPhotoURL) {
      try {
        const imageURL = new URL(cleanPhotoURL);

        if (!["http:", "https:"].includes(imageURL.protocol)) {
          throw new Error("Invalid URL");
        }
      } catch {
        return res.status(400).json({
          success: false,
          message: "Please provide a valid HTTP or HTTPS photo URL",
        });
      }
    }

    const db = getDB();

    // Find the authenticated manager by email.
    const userFilter = {
      email: req.user.email,
    };

    const updateResult = await db.collection("users").updateOne(
      userFilter,
      {
        $set: {
          name: cleanName,
          phoneNumber: cleanPhoneNumber,
          photoURL: cleanPhotoURL,
          updatedAt: new Date(),
        },
      }
    );

    if (updateResult.matchedCount === 0) {
      return res.status(404).json({
        success: false,
        message: "Manager account not found in database",
      });
    }

    const updatedManager = {
      id: req.user.id,
      name: cleanName,
      email: req.user.email,
      phoneNumber: cleanPhoneNumber,
      photoURL: cleanPhotoURL,
      role: req.user.role,
    };

    // Update the current request manager information.
    req.manager = updatedManager;

    res.status(200).json({
      success: true,
      message: "Profile updated successfully",
      data: {
        manager: updatedManager,
        store: {
          id: req.store.id,
          name: req.store.name,
          status: req.store.status,
        },
      },
    });
  } catch (error) {
    console.error("Update Manager Profile Error:", error.message);

    res.status(500).json({
      success: false,
      message: "Failed to update manager profile",
    });
  }
});

// GET /api/manager/products
router.get("/products", ...managerMiddleware, async (req, res) => {
  try {
    const db = getDB();

    const products = await db
      .collection("products")
      .find({
        storeId: req.store.id,
        managerId: req.user.id,
      })
      .sort({ createdAt: -1 })
      .toArray();

    res.status(200).json({
      success: true,
      message: "Products retrieved successfully",
      data: {
        products,
        totalProducts: products.length,
      },
    });
  } catch (error) {
    console.error("GET Manager Products Error:", error.message);

    res.status(500).json({
      success: false,
      message: "Failed to retrieve products",
    });
  }
});

// POST /api/manager/products
router.post("/products", ...managerMiddleware, async (req, res) => {
  try {
    const {
      name,
      description,
      categoryId,
      price,
      discountPrice,
      unit,
      stock,
      imageUrl,
    } = req.body;

    if (
      !name?.trim() ||
      !description?.trim() ||
      !categoryId ||
      !unit?.trim() ||
      !imageUrl?.trim() ||
      price === undefined ||
      stock === undefined
    ) {
      return res.status(400).json({
        success: false,
        message: "Please provide all required product information",
      });
    }

    if (!ObjectId.isValid(categoryId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid category ID",
      });
    }

    try {
      const imageURLObject = new URL(imageUrl);

      if (!["http:", "https:"].includes(imageURLObject.protocol)) {
        throw new Error("Invalid image URL");
      }
    } catch {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid HTTP or HTTPS image URL",
      });
    }

    const numericPrice = Number(price);
    const numericStock = Number(stock);
    const numericDiscountPrice =
      discountPrice === undefined || discountPrice === ""
        ? null
        : Number(discountPrice);

    if (!Number.isFinite(numericPrice) || numericPrice <= 0) {
      return res.status(400).json({
        success: false,
        message: "Price must be greater than zero",
      });
    }

    if (!Number.isInteger(numericStock) || numericStock < 0) {
      return res.status(400).json({
        success: false,
        message: "Stock must be a non-negative integer",
      });
    }

    if (
      numericDiscountPrice !== null &&
      (!Number.isFinite(numericDiscountPrice) ||
        numericDiscountPrice <= 0 ||
        numericDiscountPrice >= numericPrice)
    ) {
      return res.status(400).json({
        success: false,
        message: "Discount price must be less than regular price",
      });
    }

    const db = getDB();

    const category = await db.collection("categories").findOne({
      _id: new ObjectId(categoryId),
    });

    if (!category) {
      return res.status(404).json({
        success: false,
        message: "Selected category not found",
      });
    }

    const now = new Date();

    const newProduct = {
      name: name.trim(),
      description: description.trim(),
      categoryId: new ObjectId(categoryId),
      categoryName: category.name,
      price: numericPrice,
      discountPrice: numericDiscountPrice,
      unit: unit.trim(),
      stock: numericStock,
      imageUrl: imageUrl.trim(),
      image: imageUrl.trim(),
      images: [imageUrl.trim()],
      status: numericStock > 0 ? "available" : "out_of_stock",
      storeId: req.store.id,
      storeName: req.store.name,
      managerId: req.user.id,
      createdAt: now,
      updatedAt: now,
    };

    const result = await db.collection("products").insertOne(newProduct);

    res.status(201).json({
      success: true,
      message: "Product added successfully",
      data: {
        ...newProduct,
        _id: result.insertedId,
      },
    });
  } catch (error) {
    console.error("Add Product Error:", error.message);

    res.status(500).json({
      success: false,
      message: "Failed to add product",
    });
  }
});

// PUT /api/manager/products/:id
router.put("/products/:id", ...managerMiddleware, async (req, res) => {
  try {
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid product ID",
      });
    }

    const {
      name,
      description,
      categoryId,
      price,
      discountPrice,
      unit,
      stock,
      imageUrl,
    } = req.body;

    if (
      !name?.trim() ||
      !description?.trim() ||
      !categoryId ||
      !unit?.trim() ||
      !imageUrl?.trim() ||
      price === undefined ||
      stock === undefined
    ) {
      return res.status(400).json({
        success: false,
        message: "Please provide all required product information",
      });
    }

    if (!ObjectId.isValid(categoryId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid category ID",
      });
    }

    try {
      const imageURLObject = new URL(imageUrl);

      if (!["http:", "https:"].includes(imageURLObject.protocol)) {
        throw new Error("Invalid image URL");
      }
    } catch {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid HTTP or HTTPS image URL",
      });
    }

    const numericPrice = Number(price);
    const numericStock = Number(stock);
    const numericDiscountPrice =
      discountPrice === undefined || discountPrice === ""
        ? null
        : Number(discountPrice);

    if (!Number.isFinite(numericPrice) || numericPrice <= 0) {
      return res.status(400).json({
        success: false,
        message: "Price must be greater than zero",
      });
    }

    if (!Number.isInteger(numericStock) || numericStock < 0) {
      return res.status(400).json({
        success: false,
        message: "Stock must be a non-negative integer",
      });
    }

    if (
      numericDiscountPrice !== null &&
      (!Number.isFinite(numericDiscountPrice) ||
        numericDiscountPrice <= 0 ||
        numericDiscountPrice >= numericPrice)
    ) {
      return res.status(400).json({
        success: false,
        message: "Discount price must be less than regular price",
      });
    }

    const db = getDB();

    const category = await db.collection("categories").findOne({
      _id: new ObjectId(categoryId),
    });

    if (!category) {
      return res.status(404).json({
        success: false,
        message: "Selected category not found",
      });
    }

    const productFilter = {
      _id: new ObjectId(id),
      storeId: req.store.id,
      managerId: req.user.id,
    };

    const existingProduct = await db
      .collection("products")
      .findOne(productFilter);

    if (!existingProduct) {
      return res.status(404).json({
        success: false,
        message: "Product not found or you do not own this product",
      });
    }

    const updatedProduct = {
      name: name.trim(),
      description: description.trim(),
      categoryId: new ObjectId(categoryId),
      categoryName: category.name,
      price: numericPrice,
      discountPrice: numericDiscountPrice,
      unit: unit.trim(),
      stock: numericStock,
      imageUrl: imageUrl.trim(),
      image: imageUrl.trim(),
      images: [imageUrl.trim()],
      status: numericStock > 0 ? "available" : "out_of_stock",
      updatedAt: new Date(),
    };

    await db.collection("products").updateOne(productFilter, {
      $set: updatedProduct,
    });

    res.status(200).json({
      success: true,
      message: "Product updated successfully",
      data: {
        ...existingProduct,
        ...updatedProduct,
        _id: existingProduct._id,
      },
    });
  } catch (error) {
    console.error("Update Product Error:", error.message);

    res.status(500).json({
      success: false,
      message: "Failed to update product",
    });
  }
});

// DELETE /api/manager/products/:id
router.delete("/products/:id", ...managerMiddleware, async (req, res) => {
  try {
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid product ID",
      });
    }

    const db = getDB();

    const result = await db.collection("products").deleteOne({
      _id: new ObjectId(id),
      storeId: req.store.id,
      managerId: req.user.id,
    });

    if (result.deletedCount === 0) {
      return res.status(404).json({
        success: false,
        message: "Product not found or you do not own this product",
      });
    }

    res.status(200).json({
      success: true,
      message: "Product deleted successfully",
    });
  } catch (error) {
    console.error("Delete Product Error:", error.message);

    res.status(500).json({
      success: false,
      message: "Failed to delete product",
    });
  }
});

export { router as managerRouter };