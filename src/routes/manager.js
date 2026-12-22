import express from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/database.js";
import {
  requireAuth,
  requireManager,
  requireStoreOwnership,
  requireApprovedStore,
} from "../middleware/auth.js";
import { createNotification, notifyAdmins } from "./notifications.js";

const router = express.Router();

const managerMiddleware = [requireAuth, requireManager];

const storeMiddleware = [
  ...managerMiddleware,
  requireStoreOwnership,
];

const approvedStoreMiddleware = [
  ...storeMiddleware,
  requireApprovedStore,
];

// GET /api/manager/me
router.get("/me", ...managerMiddleware, async (req, res) => {
  try {
    const db = getDB();

    const store = await db.collection("stores").findOne({
      managerId: req.user.id,
    });

    res.status(200).json({
      success: true,
      message: "Manager information retrieved successfully",
      data: {
        manager: req.manager,
        store: store
          ? {
              id: store._id,
              name: store.name,
              status: store.status,
            }
          : null,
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
    const db = getDB();

    // Get the latest manager information directly from MongoDB
    const managerUser = await db.collection("users").findOne({
      email: req.user.email,
    });

    if (!managerUser) {
      return res.status(404).json({
        success: false,
        message: "Manager account not found in database",
      });
    }

    const store = await db.collection("stores").findOne({
      managerId: req.user.id,
    });

    res.status(200).json({
      success: true,
      message: "Manager profile retrieved successfully",
      data: {
        manager: {
          id: String(managerUser.id || managerUser._id || req.user.id),
          name: managerUser.name || "",
          email: managerUser.email || req.user.email,
          phoneNumber: managerUser.phoneNumber || "",
          photoURL: managerUser.photoURL || "",
          role: managerUser.role || req.user.role,
        },
        store: store
          ? {
              id: String(store._id),
              name: store.name || "",
              status: store.status || "pending",
            }
          : null,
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

    const updateResult = await db.collection("users").updateOne(
      {
        email: req.user.email,
        role: "manager",
      },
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

    // Read the updated manager information from MongoDB
    const managerUser = await db.collection("users").findOne({
      email: req.user.email,
      role: "manager",
    });

    if (!managerUser) {
      return res.status(404).json({
        success: false,
        message: "Updated manager account could not be retrieved",
      });
    }

    const store = await db.collection("stores").findOne({
      managerId: req.user.id,
    });

    const updatedManager = {
      id: String(managerUser.id || managerUser._id || req.user.id),
      name: managerUser.name || "",
      email: managerUser.email || req.user.email,
      phoneNumber: managerUser.phoneNumber || "",
      photoURL: managerUser.photoURL || "",
      role: managerUser.role || req.user.role,
    };

    res.status(200).json({
      success: true,
      message: "Profile updated successfully",
      data: {
        manager: updatedManager,
        store: store
          ? {
              id: String(store._id),
              name: store.name || "",
              status: store.status || "pending",
            }
          : null,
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

// GET /api/manager/store
router.get("/store", ...managerMiddleware, async (req, res) => {
  try {
    const db = getDB();

    const store = await db.collection("stores").findOne({
      managerId: req.user.id,
    });

    res.status(200).json({
      success: true,
      message: store
        ? "Store information retrieved successfully"
        : "Store registration is required",
      data: {
        store: store
          ? {
              id: store._id,
              name: store.name || "",
              description: store.description || "",
              logoURL: store.logoURL || "",
              address: store.address || "",
              contactNumber: store.contactNumber || "",
              category: store.category || "",
              status: store.status || "pending",
              registrationStatus: store.registrationStatus || "pending",
              rejectionReason: store.rejectionReason || "",
              createdAt: store.createdAt,
              updatedAt: store.updatedAt,
            }
          : null,
      },
    });
  } catch (error) {
    console.error("GET Manager Store Error:", error.message);

    res.status(500).json({
      success: false,
      message: "Failed to retrieve store information",
    });
  }
});

// POST /api/manager/store
router.post("/store", ...managerMiddleware, async (req, res) => {
  try {
    const {
      name,
      description,
      logoURL,
      address,
      contactNumber,
      category,
    } = req.body;

    if (
      typeof name !== "string" ||
      typeof description !== "string" ||
      typeof address !== "string" ||
      typeof contactNumber !== "string" ||
      typeof category !== "string"
    ) {
      return res.status(400).json({
        success: false,
        message: "Please provide all required store information",
      });
    }

    const cleanName = name.trim();
    const cleanDescription = description.trim();
    const cleanLogoURL =
      typeof logoURL === "string" ? logoURL.trim() : "";
    const cleanAddress = address.trim();
    const cleanContactNumber = contactNumber.trim();
    const cleanCategory = category.trim();

    if (
      cleanName.length < 2 ||
      cleanName.length > 100 ||
      cleanDescription.length < 10 ||
      cleanDescription.length > 1000 ||
      cleanAddress.length < 5 ||
      cleanContactNumber.length < 7 ||
      cleanContactNumber.length > 20 ||
      !cleanCategory
    ) {
      return res.status(400).json({
        success: false,
        message: "Please provide valid store information",
      });
    }

    if (!/^\+?[0-9\s-]{7,20}$/.test(cleanContactNumber)) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid contact number",
      });
    }

    if (cleanLogoURL) {
      try {
        const imageURL = new URL(cleanLogoURL);

        if (!["http:", "https:"].includes(imageURL.protocol)) {
          throw new Error("Invalid URL");
        }
      } catch {
        return res.status(400).json({
          success: false,
          message: "Please provide a valid HTTP or HTTPS logo URL",
        });
      }
    }

    const db = getDB();
    const storesCollection = db.collection("stores");

    const existingStore = await storesCollection.findOne({
      managerId: req.user.id,
    });

    if (
      existingStore?.status === "active" &&
      existingStore?.registrationStatus === "approved"
    ) {
      return res.status(409).json({
        success: false,
        message:
          "Your store is already approved. Use the store update option to edit details.",
        code: "STORE_ALREADY_APPROVED",
      });
    }

    const now = new Date();

    const storeData = {
      name: cleanName,
      description: cleanDescription,
      logoURL: cleanLogoURL,
      address: cleanAddress,
      contactNumber: cleanContactNumber,
      category: cleanCategory,
      managerId: req.user.id,
      managerName: req.user.name || "",
      managerEmail: req.user.email || "",
      status: "pending",
      registrationStatus: "pending",
      rejectionReason: "",
      updatedAt: now,
    };

    let store;

    if (existingStore) {
      await storesCollection.updateOne(
        { _id: existingStore._id },
        {
          $set: storeData,
          $setOnInsert: {
            createdAt: now,
          },
        }
      );

      store = {
        ...existingStore,
        ...storeData,
      };
    } else {
      const result = await storesCollection.insertOne({
        ...storeData,
        createdAt: now,
      });

      store = {
        _id: result.insertedId,
        ...storeData,
        createdAt: now,
      };
    }

    await createNotification(db, {
      userId: req.user.id,
      title: "Store Application Submitted",
      message: `Your store "${cleanName}" was submitted for admin approval.`,
      type: "store",
      category: "manager_store_submitted",
      relatedId: store._id,
      link: "/manager/store",
      dedupeKey: `manager_store_submitted:${String(store._id)}:${store.updatedAt}`,
    });

    await notifyAdmins(db, {
      title: "New Store Registration",
      message: `${cleanName} was submitted by ${req.user.name || "a manager"} for approval.`,
      type: "store",
      category: "admin_new_store",
      relatedId: store._id,
      link: `/admin/dashboard/stores?highlight=${String(store._id)}`,
      dedupeKey: `admin_new_store:${String(store._id)}:${store.updatedAt}`,
    });

    res.status(201).json({
      success: true,
      message:
        "Store registration submitted successfully. Waiting for admin approval.",
      data: {
        store,
      },
    });
  } catch (error) {
    console.error("Register Manager Store Error:", error.message);

    res.status(500).json({
      success: false,
      message: "Failed to submit store registration",
    });
  }
});

// PUT /api/manager/store
router.put("/store", ...managerMiddleware, async (req, res) => {
  try {
    const {
      name,
      description,
      logoURL,
      address,
      contactNumber,
      category,
    } = req.body;

    if (
      typeof name !== "string" ||
      typeof description !== "string" ||
      typeof address !== "string" ||
      typeof contactNumber !== "string" ||
      typeof category !== "string"
    ) {
      return res.status(400).json({
        success: false,
        message: "Please provide all required store information",
      });
    }

    const cleanName = name.trim();
    const cleanDescription = description.trim();
    const cleanLogoURL =
      typeof logoURL === "string" ? logoURL.trim() : "";
    const cleanAddress = address.trim();
    const cleanContactNumber = contactNumber.trim();
    const cleanCategory = category.trim();

    if (
      cleanName.length < 2 ||
      cleanName.length > 100 ||
      cleanDescription.length < 10 ||
      cleanDescription.length > 1000 ||
      cleanAddress.length < 5 ||
      cleanContactNumber.length < 7 ||
      cleanContactNumber.length > 20 ||
      !cleanCategory
    ) {
      return res.status(400).json({
        success: false,
        message: "Please provide valid store information",
      });
    }

    if (!/^\+?[0-9\s-]{7,20}$/.test(cleanContactNumber)) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid contact number",
      });
    }

    if (cleanLogoURL) {
      try {
        const imageURL = new URL(cleanLogoURL);

        if (!["http:", "https:"].includes(imageURL.protocol)) {
          throw new Error("Invalid URL");
        }
      } catch {
        return res.status(400).json({
          success: false,
          message: "Please provide a valid HTTP or HTTPS logo URL",
        });
      }
    }

    const db = getDB();
    const storesCollection = db.collection("stores");

    const existingStore = await storesCollection.findOne({
      managerId: req.user.id,
    });

    if (!existingStore) {
      return res.status(404).json({
        success: false,
        message: "Store not found. Please register your store first.",
      });
    }

    if (
      !(
        existingStore.status === "active" &&
        existingStore.registrationStatus === "approved"
      )
    ) {
      return res.status(403).json({
        success: false,
        message: "Only approved stores can be updated.",
      });
    }

    const now = new Date();

    const update = {
      name: cleanName,
      description: cleanDescription,
      logoURL: cleanLogoURL,
      address: cleanAddress,
      contactNumber: cleanContactNumber,
      category: cleanCategory,
      managerName: req.user.name || existingStore.managerName || "",
      managerEmail: req.user.email || existingStore.managerEmail || "",
      updatedAt: now,
    };

    await storesCollection.updateOne(
      {
        _id: existingStore._id,
        managerId: req.user.id,
      },
      { $set: update }
    );

    const store = await storesCollection.findOne({
      _id: existingStore._id,
    });

    res.status(200).json({
      success: true,
      message: "Store details updated successfully.",
      data: {
        store: {
          id: store._id,
          name: store.name || "",
          description: store.description || "",
          logoURL: store.logoURL || "",
          address: store.address || "",
          contactNumber: store.contactNumber || "",
          category: store.category || "",
          status: store.status || "pending",
          registrationStatus: store.registrationStatus || "pending",
          rejectionReason: store.rejectionReason || "",
          createdAt: store.createdAt,
          updatedAt: store.updatedAt,
        },
      },
    });
  } catch (error) {
    console.error("Update Manager Store Error:", error.message);

    res.status(500).json({
      success: false,
      message: "Failed to update store details",
    });
  }
});

// GET /api/manager/products
router.get("/products", ...approvedStoreMiddleware, async (req, res) => {
  try {
    const db = getDB();

    const [products, categories] = await Promise.all([
      db
        .collection("products")
        .find({
          managerId: req.user.id,
          $or: [
            { storeId: req.store.id },
            { storeId: req.store.id.toString() },
          ],
        })
        .sort({ createdAt: -1 })
        .toArray(),
      db.collection("categories").find({}).toArray(),
    ]);

    const categoryNames = new Map(
      categories.map((category) => [
        category._id.toString(),
        category.name || "Uncategorized",
      ])
    );

    const shapedProducts = products.map((product) => ({
      ...product,
      name: product.name || "Grocery Product",
      categoryName:
        product.categoryName ||
        categoryNames.get(String(product.categoryId || "")) ||
        "Uncategorized",
      storeName: product.storeName || req.store.name,
      image: product.imageUrl || product.image || product.images?.[0] || "",
      unit: product.unit || "",
      isFeatured: product.isFeatured === true,
      status:
        product.status ||
        (Number(product.stock) > 0 ? "available" : "out_of_stock"),
    }));

    res.status(200).json({
      success: true,
      message: "Products retrieved successfully",
      data: {
        products: shapedProducts,
        totalProducts: shapedProducts.length,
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
router.post("/products", ...approvedStoreMiddleware, async (req, res) => {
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
      isFeatured = false,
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

    if (typeof isFeatured !== "boolean") {
      return res.status(400).json({
        success: false,
        message: "Featured status must be true or false",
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
      isFeatured,
      status: numericStock > 0 ? "available" : "out_of_stock",
      storeId: req.store.id,
      storeName: req.store.name,
      managerId: req.user.id,
      createdAt: now,
      updatedAt: now,
    };

    const result = await db.collection("products").insertOne(newProduct);

    if (numericStock <= 5) {
      await createNotification(db, {
        userId: req.user.id,
        title: numericStock <= 0 ? "Product Out of Stock" : "Low Stock Alert",
        message:
          numericStock <= 0
            ? `${newProduct.name} is out of stock.`
            : `${newProduct.name} stock is low (${numericStock} left).`,
        type: "stock",
        category: "manager_low_stock",
        relatedId: result.insertedId,
        link: `/manager/products?highlight=${String(result.insertedId)}`,
        dedupeKey: `manager_low_stock:${String(result.insertedId)}:${numericStock}`,
      });
    }

    await notifyAdmins(db, {
      title: "New Product Added",
      message: `${newProduct.name} was added by ${req.user.name || "a manager"}.`,
      type: "product",
      category: "admin_new_product",
      relatedId: result.insertedId,
      link: `/admin/dashboard/products?highlight=${String(result.insertedId)}`,
      dedupeKey: `admin_new_product:${String(result.insertedId)}`,
    });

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
router.put("/products/:id", ...approvedStoreMiddleware, async (req, res) => {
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
      isFeatured,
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

    if (
      isFeatured !== undefined &&
      typeof isFeatured !== "boolean"
    ) {
      return res.status(400).json({
        success: false,
        message: "Featured status must be true or false",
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
        throw new Error("Invalid URL");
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
      isFeatured:
        isFeatured === undefined
          ? existingProduct.isFeatured === true
          : isFeatured,
      status: numericStock > 0 ? "available" : "out_of_stock",
      updatedAt: new Date(),
    };

    await db.collection("products").updateOne(productFilter, {
      $set: updatedProduct,
    });

    if (numericStock <= 5) {
      await createNotification(db, {
        userId: req.user.id,
        title: numericStock <= 0 ? "Product Out of Stock" : "Low Stock Alert",
        message:
          numericStock <= 0
            ? `${updatedProduct.name} is out of stock.`
            : `${updatedProduct.name} stock is low (${numericStock} left).`,
        type: "stock",
        category: "manager_low_stock",
        relatedId: existingProduct._id,
        link: `/manager/products?highlight=${String(existingProduct._id)}`,
        dedupeKey: `manager_low_stock:${String(existingProduct._id)}:${numericStock}`,
      });
    }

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
router.delete("/products/:id", ...approvedStoreMiddleware, async (req, res) => {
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