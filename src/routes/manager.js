import express from "express";
import { ObjectId } from "mongodb";

import {
  requireAuth,
  requireManager,
  requireStoreOwnership,
} from "../middleware/auth.js";

import { getDB } from "../config/database.js";

const router = express.Router();

// ==========================================
// GET /api/manager/me
// Get Manager Information and Assigned Store
// ==========================================

router.get(
  "/me",
  requireAuth,
  requireManager,
  requireStoreOwnership,
  async (req, res) => {
    try {
      const manager = req.user;
      const store = req.store;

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
      console.error("GET Manager Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to retrieve manager information",
      });
    }
  }
);

// ==========================================
// GET /api/manager/products
// Get All Products of Assigned Store
// ==========================================

router.get(
  "/products",
  requireAuth,
  requireManager,
  requireStoreOwnership,
  async (req, res) => {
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
        message: "Store products retrieved successfully",
        data: {
          products,
          totalProducts: products.length,
        },
      });
    } catch (error) {
      console.error("Get Manager Products Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to retrieve store products",
      });
    }
  }
);

// ==========================================
// POST /api/manager/products
// Add New Product
// ==========================================

router.post(
  "/products",
  requireAuth,
  requireManager,
  requireStoreOwnership,
  async (req, res) => {
    try {
      const db = getDB();

      const {
        name,
        description,
        categoryId,
        price,
        unit,
        discountPrice,
        stock,
        imageUrl,
      } = req.body;

      // Required Field Validation
      if (
        typeof name !== "string" ||
        !name.trim() ||
        typeof description !== "string" ||
        !description.trim() ||
        !categoryId ||
        price === undefined ||
        price === "" ||
        typeof unit !== "string" ||
        !unit.trim() ||
        stock === undefined ||
        stock === ""
      ) {
        return res.status(400).json({
          success: false,
          message: "Please provide all required product information",
        });
      }

      // Image URL Validation
      if (typeof imageUrl !== "string" || !imageUrl.trim()) {
        return res.status(400).json({
          success: false,
          message: "Product image URL is required",
        });
      }

      let parsedImageUrl;

      try {
        parsedImageUrl = new URL(imageUrl.trim());
      } catch {
        return res.status(400).json({
          success: false,
          message: "Please provide a valid image URL",
        });
      }

      if (!["http:", "https:"].includes(parsedImageUrl.protocol)) {
        return res.status(400).json({
          success: false,
          message: "Image URL must use HTTP or HTTPS",
        });
      }

      // Validate Category ID
      if (!ObjectId.isValid(categoryId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid category ID",
        });
      }

      const productPrice = Number(price);
      const productStock = Number(stock);

      const productDiscount =
        discountPrice === undefined || discountPrice === ""
          ? null
          : Number(discountPrice);

      if (
        !Number.isFinite(productPrice) ||
        productPrice <= 0 ||
        !Number.isInteger(productStock) ||
        productStock < 0
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid price or stock quantity",
        });
      }

      if (
        productDiscount !== null &&
        (!Number.isFinite(productDiscount) ||
          productDiscount < 0 ||
          productDiscount >= productPrice)
      ) {
        return res.status(400).json({
          success: false,
          message: "Discounted price must be less than regular price",
        });
      }

      // Verify Category
      const category = await db.collection("categories").findOne({
        _id: new ObjectId(categoryId),
      });

      if (!category) {
        return res.status(404).json({
          success: false,
          message: "Selected category not found",
        });
      }

      // Create Product
      const product = {
        name: name.trim(),
        description: description.trim(),

        categoryId: category._id,
        categoryName: category.name,

        image: imageUrl.trim(),
        images: [imageUrl.trim()],

        price: productPrice,
        discountPrice: productDiscount,
        unit: unit.trim(),

        stock: productStock,

        status: productStock > 0 ? "available" : "out_of_stock",

        storeId: req.store.id,
        storeName: req.store.name,

        managerId: req.user.id,

        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const result = await db.collection("products").insertOne(product);

      res.status(201).json({
        success: true,
        message: "Product added successfully",
        data: {
          _id: result.insertedId,
          ...product,
        },
      });
    } catch (error) {
      console.error("Add Product Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to add product",
      });
    }
  }
);

export { router as managerRouter };