import "dotenv/config";
import { getDB } from "../config/database.js";
import { requireJWT } from "./jwt-auth.js";

// Allowed application roles
const ALLOWED_ROLES = ["customer", "manager", "admin"];

// Initialize Better Auth (kept for existing auth configuration)
let authInstance;

// Create Admin Notifications after new customer registration
async function notifyAdminsAboutNewCustomer(user) {
  try {
    if (user.role !== "customer") return;

    const db = getDB();

    const settingsDoc = await db
      .collection("settings")
      .findOne({ type: "general" });

    if (settingsDoc?.values?.newCustomerRegistration === false) return;

    const customerId = String(user.id || user._id?.toString() || "");

    if (!customerId) return;

    const admins = await db
      .collection("users")
      .find(
        { role: "admin" },
        { projection: { _id: 1, id: 1 } }
      )
      .toArray();

    const now = new Date();

    for (const admin of admins) {
      const adminId = String(admin.id || admin._id?.toString() || "");

      if (!adminId) continue;

      const dedupeKey = `new_customer_registration:${customerId}:admin:${adminId}`;

      await db.collection("notifications").updateOne(
        { dedupeKey },
        {
          $setOnInsert: {
            userId: adminId,
            title: "New Customer Registered",
            message: `${user.name || "A new customer"} has registered on GreenBasket.`,
            type: "account",
            category: "new_customer_registration",
            relatedId: customerId,
            link: `/admin/dashboard/users?highlight=${customerId}`,
            isRead: false,
            createdAt: now,
            dedupeKey,
          },
        },
        { upsert: true }
      );
    }
  } catch (error) {
    console.error(
      "Admin customer registration notification error:",
      error
    );
  }
}

// JWT-based authentication middleware
export async function requireAuth(req, res, next) {
  return requireJWT(req, res, next);
}

// Verify customer role
export function requireCustomer(req, res, next) {
  if (!req.user || req.user.role !== "customer") {
    return res.status(403).json({
      success: false,
      message: "Forbidden - customer role required.",
    });
  }

  return next();
}

// Verify manager role
export function requireManager(req, res, next) {
  if (!req.user || req.user.role !== "manager") {
    return res.status(403).json({
      success: false,
      message: "Forbidden - manager role required.",
    });
  }

  req.manager = {
    id: req.user.id,
    name: req.user.name || "",
    email: req.user.email || "",
    role: req.user.role,
    photoURL: req.user.photoURL || "",
  };

  return next();
}

// Verify store ownership
export async function requireStoreOwnership(req, res, next) {
  try {
    if (!req.user || req.user.role !== "manager") {
      return res.status(403).json({
        success: false,
        message: "Forbidden - manager role required.",
      });
    }

    const db = getDB();

    const store = await db.collection("stores").findOne({
      managerId: req.user.id,
    });

    if (!store) {
      return res.status(404).json({
        success: false,
        message: "Store not found. Please register your store first.",
        code: "STORE_NOT_FOUND",
      });
    }

    req.store = {
      id: store._id,
      name: store.name,
      status: store.status,
      registrationStatus: store.registrationStatus || "not_submitted",
      managerId: store.managerId,
    };

    return next();
  } catch (error) {
    console.error("Store ownership verification error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to verify store ownership.",
    });
  }
}

// Verify approved store
export function requireApprovedStore(req, res, next) {
  if (!req.store) {
    return res.status(404).json({
      success: false,
      message: "Store not found.",
      code: "STORE_NOT_FOUND",
    });
  }

  if (
    req.store.status !== "active" ||
    req.store.registrationStatus !== "approved"
  ) {
    return res.status(403).json({
      success: false,
      message: "Your store must be approved before managing products.",
      code: "STORE_NOT_APPROVED",
      storeStatus: req.store.status,
      registrationStatus: req.store.registrationStatus,
    });
  }

  return next();
}

// Verify admin role
export function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== "admin") {
    return res.status(403).json({
      success: false,
      message: "Forbidden - admin role required.",
    });
  }

  return next();
}

export default {
  requireAuth,
  requireCustomer,
  requireManager,
  requireStoreOwnership,
  requireApprovedStore,
  requireAdmin,
};