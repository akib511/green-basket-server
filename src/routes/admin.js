import express from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/database.js";
import { requireAuth, requireAdmin } from "../middleware/auth.js";

const router = express.Router();

// GET /api/admin/stores
router.get("/stores", requireAuth, requireAdmin, async (req, res) => {
  try {
    const db = getDB();
    const stores = await db
      .collection("stores")
      .find({})
      .sort({ createdAt: -1 })
      .toArray();

    res.status(200).json({
      success: true,
      data: { stores },
    });
  } catch (error) {
    console.error("Admin list stores error:", error);
    res.status(500).json({ success: false, message: "Failed to load stores" });
  }
});

// PATCH /api/admin/stores/:id/status
router.patch("/stores/:id/status", requireAuth, requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body || {};

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid store ID" });
    }

    const allowed = ["active", "pending", "rejected", "suspended"];
    if (!allowed.includes(status)) {
      return res.status(400).json({ success: false, message: "Invalid status" });
    }

    const db = getDB();
    const now = new Date();
    const update = {
      status,
      registrationStatus: status === "active" ? "approved" : status === "pending" ? "pending" : status,
      updatedAt: now,
    };
    if (status === "active") {
      update.approvedAt = now;
      update.rejectionReason = "";
    }

    await db.collection("stores").updateOne(
      { _id: new ObjectId(id) },
      { $set: update }
    );

    const updated = await db.collection("stores").findOne({ _id: new ObjectId(id) });
    if (!updated) return res.status(404).json({ success: false, message: "Store not found" });
    res.status(200).json({ success: true, message: "Store status updated", data: { store: updated } });
  } catch (error) {
    console.error("Admin update store status error:", error);
    res.status(500).json({ success: false, message: "Failed to update store status" });
  }
});

export { router as adminRouter };
