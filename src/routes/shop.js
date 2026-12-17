import express from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/database.js";

const router = express.Router();

/* ------------------------------------------------------------------ */
/*  Constants                                                          */
/* ------------------------------------------------------------------ */

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 50;

const SORT_OPTIONS = {
  newest: { createdAt: -1 },
  oldest: { createdAt: 1 },
  "price-low": { price: 1 },
  "price-high": { price: -1 },
  name: { name: 1 },
};

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const parsePagination = (page, limit) => ({
  currentPage: Math.max(1, Number(page) || DEFAULT_PAGE),
  perPage: Math.min(MAX_LIMIT, Math.max(1, Number(limit) || DEFAULT_LIMIT)),
});

const buildPriceFilter = (minPrice, maxPrice) => {
  if (minPrice === undefined && maxPrice === undefined) return null;

  const minimum = minPrice === undefined ? 0 : Number(minPrice);
  const maximum =
    maxPrice === undefined ? Number.MAX_SAFE_INTEGER : Number(maxPrice);

  if (
    !Number.isFinite(minimum) ||
    !Number.isFinite(maximum) ||
    minimum < 0 ||
    maximum < minimum
  ) {
    return { error: "Invalid price range" };
  }

  const priceFilter = {};
  if (minPrice !== undefined) priceFilter.$gte = minimum;
  if (maxPrice !== undefined) priceFilter.$lte = maximum;

  return { filter: priceFilter };
};

/* ------------------------------------------------------------------ */
/*  Routes                                                             */
/* ------------------------------------------------------------------ */

/**
 * GET /api/shop/products
 * Get all available products from every active store
 */
router.get("/products", async (req, res) => {
  try {
    const db = getDB();

    const {
      search = "",
      categoryId = "",
      minPrice,
      maxPrice,
      sort = "newest",
      page = String(DEFAULT_PAGE),
      limit = String(DEFAULT_LIMIT),
    } = req.query;

    const { currentPage, perPage } = parsePagination(page, limit);

    /* ---------- Build filter ---------- */
    const filter = {
      status: "available",
      stock: { $gt: 0 },
    };

    // Search by product name
    if (typeof search === "string" && search.trim()) {
      filter.name = {
        $regex: escapeRegex(search.trim()),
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
    const priceResult = buildPriceFilter(minPrice, maxPrice);
    if (priceResult?.error) {
      return res.status(400).json({
        success: false,
        message: priceResult.error,
      });
    }
    if (priceResult?.filter) {
      filter.price = priceResult.filter;
    }

    /* ---------- Build sort ---------- */
    const sortQuery =
      (typeof sort === "string" && SORT_OPTIONS[sort]) || SORT_OPTIONS.newest;

    /* ---------- Query ---------- */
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

    /* ---------- Respond ---------- */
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