import express from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/database.js";
import { requireAuth } from "../middleware/auth.js";

const router = express.Router();

const allowedRoles = new Set(["customer", "manager", "admin"]);

// Helper to get user ID from request
const getUserId = (req) => req.user.id || req.user._id?.toString();

export async function createNotification(db, {
  userId,
  title,
  message,
  type = "system",
  category = "general",
  relatedId = "",
  link = "",
  dedupeKey = "",
}) {
  if (!db || !userId || !title || !message) return null;

  const doc = {
    userId: String(userId),
    title,
    message,
    type,
    category,
    relatedId: relatedId ? String(relatedId) : "",
    link: link || "",
    isRead: false,
    createdAt: new Date(),
  };

  if (dedupeKey) {
    doc.dedupeKey = dedupeKey;
    const result = await db.collection("notifications").updateOne(
  {
    dedupeKey,
    userId: String(userId),
  },
  { $setOnInsert: doc },
  { upsert: true }
);
    return result.upsertedId || null;
  }

  const result = await db.collection("notifications").insertOne(doc);
  return result.insertedId;
}

export async function getNotificationSettings(db) {
  const defaults = {
    emailNotifications: true,
    orderNotifications: true,
    newCustomerRegistration: true,
  };
  if (!db) return defaults;
  try {
    const doc = await db.collection("settings").findOne({ type: "general" });
    return { ...defaults, ...(doc?.values || {}) };
  } catch {
    return defaults;
  }
}

export async function notifyAdmins(db, payload) {
  if (!db) return [];
  const admins = await db
    .collection("users")
    .find({ role: "admin" }, { projection: { _id: 1, id: 1 } })
    .toArray();
  const ids = [];
  for (const admin of admins) {
    const adminId = String(admin.id || admin._id);
    const dedupeKey = payload.dedupeKey ? `${payload.dedupeKey}:admin:${adminId}` : "";
    const id = await createNotification(db, { ...payload, userId: adminId, dedupeKey });
    if (id) ids.push(id);
  }
  return ids;
}

function ensureRole(req, res) {
  const roleFromPath = req.baseUrl.split("/")[2];

  if (
    !allowedRoles.has(req.user?.role) ||
    req.user.role !== roleFromPath
  ) {
    res.status(403).json({
      success: false,
      message: "You are not authorized to access these notifications.",
    });

    return false;
  }

  return true;
}

// GET /api/customer/notifications, /api/manager/notifications, /api/admin/notifications
// Return the authenticated user's notifications with pagination and filtering
router.get("/", requireAuth, async (req, res) => {
  if (!ensureRole(req, res)) return;
  try {
    const db = getDB();
    const userId = getUserId(req);

    // Parse query parameters
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const sort = req.query.sort === "oldest" ? 1 : -1;

    const skip = (page - 1) * limit;

    // Build query based on filter
    let query = { userId };
    if (req.query.unread === "true") query.isRead = false;
    if (req.query.read === "true") query.isRead = true;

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

// GET /notifications/unread-count
// Return the authenticated user's unread notification count
router.get("/unread-count", requireAuth, async (req, res) => {
  if (!ensureRole(req, res)) return;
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

// PATCH /notifications/:id/read
// Mark one notification as read
router.patch("/:id/read", requireAuth, async (req, res) => {
  if (!ensureRole(req, res)) return;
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
      data: result,
    });
  } catch (error) {
    console.error("Patch Notification Read Error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to mark notification as read",
    });
  }
});

// PATCH /notifications/read-all
// Mark all notifications as read
router.patch("/read-all", requireAuth, async (req, res) => {
  if (!ensureRole(req, res)) return;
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

// DELETE /notifications/:id
// Delete one notification
router.delete("/:id", requireAuth, async (req, res) => {
  if (!ensureRole(req, res)) return;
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

// DELETE /notifications
// Delete all notifications
router.delete("/", requireAuth, async (req, res) => {
  if (!ensureRole(req, res)) return;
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