import express from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/database.js";

const router = express.Router();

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

/**
 * GET /api/shop/popular-products
 * Get top 10 best-selling available products
 */
router.get("/popular-products", async (req, res) => {
  try {
    const db = getDB();

    const products = await db.collection("orders").aggregate([
      {
        $match: {
          paymentStatus: "paid",
          orderStatus: {
            $in: [
              "pending",
              "confirmed",
              "processing",
              "shipped",
              "delivered",
            ],
          },
        },
      },
      {
        $unwind: "$items",
      },
      {
        $match: {
          "items.productId": { $exists: true, $ne: "" },
          "items.quantity": { $gt: 0 },
        },
      },
      {
        $group: {
          _id: "$items.productId",
          totalSold: {
            $sum: "$items.quantity",
          },
        },
      },
      {
        $addFields: {
          productObjectId: {
            $convert: {
              input: "$_id",
              to: "objectId",
              onError: null,
              onNull: null,
            },
          },
        },
      },
      {
        $match: {
          productObjectId: { $ne: null },
        },
      },
      {
        $lookup: {
          from: "products",
          localField: "productObjectId",
          foreignField: "_id",
          as: "product",
        },
      },
      {
        $unwind: "$product",
      },
      {
        $match: {
          "product.status": "available",
          "product.stock": { $gt: 0 },
        },
      },
      {
        $sort: {
          totalSold: -1,
          "product.createdAt": -1,
        },
      },
      {
        $limit: 10,
      },
      {
        $replaceRoot: {
          newRoot: {
            $mergeObjects: [
              "$product",
              {
                totalSold: "$totalSold",
              },
            ],
          },
        },
      },
    ]).toArray();

    return res.status(200).json({
      success: true,
      message: "Popular products retrieved successfully",
      data: {
        products,
        totalProducts: products.length,
      },
    });
  } catch (error) {
    console.error("Get Popular Products Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve popular products",
    });
  }
});

/**
 * GET /api/shop/top-customers
 * Get top 4 customers based on total purchased product quantity
 */
router.get("/top-customers", async (req, res) => {
  try {
    const db = getDB();

    const customers = await db.collection("orders").aggregate([
      {
        $match: {
          paymentStatus: "paid",
          orderStatus: {
            $in: [
              "pending",
              "confirmed",
              "processing",
              "shipped",
              "delivered",
            ],
          },
          userId: { $exists: true, $ne: "" },
        },
      },
      {
        $unwind: "$items",
      },
      {
        $match: {
          "items.quantity": { $gt: 0 },
        },
      },
      {
        $group: {
          _id: "$userId",
          totalProductsPurchased: {
            $sum: "$items.quantity",
          },
          totalOrders: {
            $sum: 1,
          },
        },
      },
      {
        $lookup: {
          from: "users",
          let: {
            customerId: "$_id",
          },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    {
                      $eq: [
                        { $toString: "$_id" },
                        "$$customerId",
                      ],
                    },
                    {
                      $eq: ["$role", "customer"],
                    },
                  ],
                },
              },
            },
            {
              $project: {
                _id: 1,
                name: 1,
                photoURL: 1,
              },
            },
          ],
          as: "customer",
        },
      },
      {
        $unwind: "$customer",
      },
      {
        $sort: {
          totalProductsPurchased: -1,
          totalOrders: -1,
        },
      },
      {
        $limit: 4,
      },
      {
        $project: {
          _id: "$customer._id",
          name: "$customer.name",
          photoURL: "$customer.photoURL",
          totalProductsPurchased: 1,
        },
      },
    ]).toArray();

    return res.status(200).json({
      success: true,
      message: "Top customers retrieved successfully",
      data: {
        customers,
        totalCustomers: customers.length,
      },
    });
  } catch (error) {
    console.error("Get Top Customers Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve top customers",
    });
  }
});

/**
 * GET /api/shop/featured-products
 * Get up to 5 featured available products
 */
router.get("/featured-products", async (req, res) => {
  try {
    const db = getDB();

    const products = await db
      .collection("products")
      .find({
        isFeatured: true,
        status: "available",
        stock: { $gt: 0 },
      })
      .sort({ createdAt: -1 })
      .limit(5)
      .toArray();

    return res.status(200).json({
      success: true,
      message: "Featured products retrieved successfully",
      data: {
        products,
        totalProducts: products.length,
      },
    });
  } catch (error) {
    console.error("Get Featured Products Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve featured products",
    });
  }
});

/**
 * GET /api/shop/special-offers
 * Get the highest discounted available products
 */
router.get("/special-offers", async (req, res) => {
  try {
    const db = getDB();

    const products = await db
      .collection("products")
      .aggregate([
        {
          $match: {
            status: "available",
            stock: { $gt: 0 },
            $expr: {
              $and: [
                { $isNumber: "$price" },
                { $isNumber: "$discountPrice" },
                { $gt: ["$price", 0] },
                { $gte: ["$discountPrice", 0] },
                { $lt: ["$discountPrice", "$price"] },
              ],
            },
          },
        },
        {
          $addFields: {
            discountPercentage: {
              $round: [
                {
                  $multiply: [
                    {
                      $divide: [
                        { $subtract: ["$price", "$discountPrice"] },
                        "$price",
                      ],
                    },
                    100,
                  ],
                },
                0,
              ],
            },
          },
        },
        {
          $sort: {
            discountPercentage: -1,
            createdAt: -1,
          },
        },
        {
          $limit: 12,
        },
      ])
      .toArray();

    return res.status(200).json({
      success: true,
      message: "Special offers retrieved successfully",
      data: {
        products,
      },
    });
  } catch (error) {
    console.error("Get Special Offers Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve special offers",
    });
  }
});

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

    const filter = {
      status: "available",
      stock: { $gt: 0 },
    };

    if (typeof search === "string" && search.trim()) {
      filter.name = {
        $regex: escapeRegex(search.trim()),
        $options: "i",
      };
    }

    if (typeof categoryId === "string" && categoryId.trim()) {
      if (!ObjectId.isValid(categoryId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid category ID",
        });
      }

      filter.categoryId = new ObjectId(categoryId);
    }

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

    const sortQuery =
      (typeof sort === "string" && SORT_OPTIONS[sort]) || SORT_OPTIONS.newest;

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