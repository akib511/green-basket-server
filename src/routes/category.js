import express from "express";
import { getDB } from "../config/database.js";

const router = express.Router();

// GET /api/categories
router.get("/", async (req, res) => {
  try {
    const db = getDB();

    const categories = await db
      .collection("categories")
      .find({})
      .sort({ name: 1 })
      .toArray();

    res.status(200).json({
      success: true,
      message: "Categories retrieved successfully",
      data: categories,
    });
  } catch (error) {
    console.error("GET Categories Error:", error.message);

    res.status(500).json({
      success: false,
      message: "Failed to retrieve categories",
    });
  }
});

export { router as categoryRouter };