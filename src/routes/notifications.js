import express from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/database.js";
import { requireAuth } from "../middleware/auth.js";

const router = express.Router();

// Helper to get user ID from request
const getUserId = (req) => req.user.id || req.user._id?.toString();

// GET /api/customer/notifications
// Return the authenticated customer's notifications with pagination and filtering
router.get("/", requireAuth, async (req, res) => {
  try {
    const db = getDB();
    const userId = getUserId(req);

    // Parse query parameters
    const limit = Math.min(parseInt(req.query.limit) || 20, 100);
    const page = parseInt(req.query.page) || 1;
    const sort = req.query.sort === "oldest" ? 1 : -1;

    const skip = (page - 1) * limit;

    // Build query based on filter
    let query = { userId };
    if (req.query.unread !== undefined) {
      query.isRead = req.query.unread === "true" ? false : true;
    }

    const notifications = await db.collection("notifications")
      .find(query)
      .sort({ createdAt: sort })
      .skip(skip)
      .limit(limit)
      .toArray();

    // Count total notifications and unread for this user
    const total = await db.collection("notifications").countDocuments({ userId });
    const totalUnread = await db.collection("notifications").countDocuments({
      userId,
      isRead: false,
    });

    res.json({
      success: true,
      message: "Notifications retrieved successfully",
      data: {
        notifications,
        pagination: {
          total,
          page,
          limit,
          unreadCount: totalUnread,
        },
      },
    });
  } catch (error) {
    console.error("Get Notifications Error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to retrieve notifications",
    });
  }
});

// GET /api/customer/notifications/unread-count
// Return the authenticated customer's unread notification count
router.get("/unread-count", requireAuth, async (req, res) => {
  try {
    const db = getDB();
    const userId = getUserId(req);

    const count = await db.collection("notifications")
      .countDocuments({ userId, isRead: false });

    res.json({
      success: true,
      message: "Unread notification count retrieved",
      data: { count },
    });
  } catch (error) {
    console.error("Get Unread Count Error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to get unread count",
    });
  }
});

// PATCH /api/customer/notifications/:id/read
// Mark one notification as read
router.patch("/:id/read", requireAuth, async (req, res) => {
  try {
    const db = getDB();
    const userId = getUserId(req);
    const notificationId = req.params.id;

    // Validate ObjectId
    if (!ObjectId.isValid(notificationId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid notification ID",
      });
    }

    const result = await db.collection("notifications")
      .findOneAndUpdate(
        { _id: new ObjectId(notificationId), userId },
        { $set: { isRead: true } },
        { returnDocument: "after" }
      );

    if (!result) {
      return res.status(404).json({
        success: false,
        message: "Notification not found or not authorized",
      });
    }

    res.json({
      success: true,
      message: "Notification marked as read",
      data: result.value,
    });
  } catch (error) {
    console.error("Patch Notification Read Error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to mark notification as read",
    });
  }
});

// PATCH /api/customer/notifications/read-all
// Mark all notifications as read
router.patch("/read-all", requireAuth, async (req, res) => {
  try {
    const db = getDB();
    const userId = getUserId(req);

    const result = await db.collection("notifications")
      .updateMany(
        { userId },
        { $set: { isRead: true } }
      );

    res.json({
      success: true,
      message: `Marked ${result.modifiedCount} notifications as read`,
      data: { modifiedCount: result.modifiedCount },
    });
  } catch (error) {
    console.error("Patch Mark All Read Error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to mark all notifications as read",
    });
  }
});

// DELETE /api/customer/notifications/:id
// Delete one notification
router.delete("/:id", requireAuth, async (req, res) => {
  try {
    const db = getDB();
    const userId = getUserId(req);
    const notificationId = req.params.id;

    // Validate ObjectId
    if (!ObjectId.isValid(notificationId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid notification ID",
      });
    }

    const result = await db.collection("notifications")
      .findOneAndDelete({ _id: new ObjectId(notificationId), userId });

    if (!result) {
      return res.status(404).json({
        success: false,
        message: "Notification not found or not authorized",
      });
    }

    res.json({
      success: true,
      message: "Notification deleted",
      data: { deletedId: notificationId },
    });
  } catch (error) {
    console.error("Delete Notification Error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to delete notification",
    });
  }
});

// DELETE /api/customer/notifications
// Delete all notifications
router.delete("/", requireAuth, async (req, res) => {
  try {
    const db = getDB();
    const userId = getUserId(req);

    const result = await db.collection("notifications").deleteMany({ userId });

    res.json({
      success: true,
      message: `Deleted ${result.deletedCount} notifications`,
      data: { deletedCount: result.deletedCount },
    });
  } catch (error) {
    console.error("Delete All Notifications Error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to delete all notifications",
    });
  }
});

export { router as notificationsRouter };