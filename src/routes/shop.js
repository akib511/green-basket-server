import express from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/database.js";

const router = express.Router();

// GET /api/shop/products
// Get all available products from every active store

router.get("/products", async (req, res) => {
  try {
    const db = getDB();

    const {
      search = "",
      categoryId = "",
      minPrice,
      maxPrice,
      sort = "newest",
      page = "1",
      limit = "12",
    } = req.query;

    const currentPage = Math.max(1, Number(page) || 1);
    const perPage = Math.min(50, Math.max(1, Number(limit) || 12));

    const filter = {
      status: "available",
      stock: { $gt: 0 },
    };

    // Search by product name
    if (typeof search === "string" && search.trim()) {
      const escapedSearch = search.trim().replace(
        /[.*+?^${}()|[\]\\]/g,
        "\\$&"
      );

      filter.name = {
        $regex: escapedSearch,
        $options: "i",
      };
    }

    // Filter by category
    if (typeof categoryId === "string" && categoryId.trim()) {
      if (!ObjectId.isValid(categoryId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid category ID",
        });
      }

      filter.categoryId = new ObjectId(categoryId);
    }

    // Filter by price
    if (minPrice !== undefined || maxPrice !== undefined) {
      const minimum = minPrice === undefined ? 0 : Number(minPrice);
      const maximum =
        maxPrice === undefined ? Number.MAX_SAFE_INTEGER : Number(maxPrice);

      if (
        !Number.isFinite(minimum) ||
        !Number.isFinite(maximum) ||
        minimum < 0 ||
        maximum < minimum
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid price range",
        });
      }

      filter.price = {
        ...(minPrice !== undefined ? { $gte: minimum } : {}),
        ...(maxPrice !== undefined ? { $lte: maximum } : {}),
      };
    }

    // Sorting
    const sortOptions = {
      newest: { createdAt: -1 },
      oldest: { createdAt: 1 },
      "price-low": { price: 1 },
      "price-high": { price: -1 },
      name: { name: 1 },
    };

    const sortQuery =
      typeof sort === "string" && sortOptions[sort]
        ? sortOptions[sort]
        : sortOptions.newest;

    const productsCollection = db.collection("products");

    const [products, totalProducts] = await Promise.all([
      productsCollection
        .find(filter)
        .sort(sortQuery)
        .skip((currentPage - 1) * perPage)
        .limit(perPage)
        .toArray(),

      productsCollection.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      message: "Shop products retrieved successfully",
      data: {
        products,
        pagination: {
          currentPage,
          limit: perPage,
          totalProducts,
          totalPages: Math.ceil(totalProducts / perPage),
          hasNextPage: currentPage * perPage < totalProducts,
          hasPrevPage: currentPage > 1,
        },
      },
    });
  } catch (error) {
    console.error("Get Shop Products Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve shop products",
    });
  }
});

export { router as shopRouter };