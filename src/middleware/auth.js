import "dotenv/config";
import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { MongoClient } from "mongodb";
import { getDB } from "../config/database.js";

let authInstance;
let mongoClient;

// Create Admin Notifications after new customer registration
async function notifyAdminsAboutNewCustomer(user) {
  try {
    if (user.role !== "customer") return;

    const db = getDB();
    const settingsDoc = await db
      .collection("settings")
      .findOne({ type: "general" });

    if (settingsDoc?.values?.newCustomerRegistration === false) return;

    const customerId = String(
      user.id || user._id?.toString() || ""
    );
    if (!customerId) return;

    const admins = await db
      .collection("users")
      .find({ role: "admin" }, { projection: { _id: 1, id: 1 } })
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
    // Notification failure must not break customer registration
    console.error("Admin customer registration notification error:", error);
  }
}

async function getAuth() {
  if (!authInstance) {
    const db = getDB();

    if (!mongoClient) {
      const uri = process.env.MONGODB_URI;

      if (!uri) {
        throw new Error("MONGODB_URI is not set");
      }

      mongoClient = new MongoClient(uri);
      await mongoClient.connect();
    }

    authInstance = betterAuth({
      baseURL:
        process.env.BETTER_AUTH_URL ||
        process.env.NEXT_PUBLIC_APP_URL ||
        "http://localhost:3000",

      secret: process.env.BETTER_AUTH_SECRET,

      database: mongodbAdapter(db, {
        client: mongoClient,
        usePlural: true,
      }),

      databaseHooks: {
        user: {
          create: {
            after: async (user) => {
              await notifyAdminsAboutNewCustomer(user);
            },
          },
        },
      },

      emailAndPassword: {
        enabled: true,
      },

      user: {
        additionalFields: {
          role: {
            type: "string",
            required: true,
            defaultValue: "customer",
            input: false,
          },
          photoURL: {
            type: "string",
            required: false,
            input: false,
          },
        },
      },

      trustedOrigins: [
        process.env.BETTER_AUTH_URL,
        process.env.NEXT_PUBLIC_APP_URL,
        process.env.CLIENT_URL,
        "http://localhost:3000",
      ].filter(Boolean),
    });
  }

  return authInstance;
}

// Verify authenticated user
export async function requireAuth(req, res, next) {
  try {
    const auth = await getAuth();

    const session = await auth.api.getSession({
      headers: {
        cookie: req.headers.cookie || "",
      },
    });

    if (!session?.user) {
      return res.status(401).json({
        success: false,
        message: "Unauthenticated - no valid session",
      });
    }

    req.user = session.user;
    req.session = session;

    next();
  } catch (error) {
    console.error("Auth middleware error:", error);

    return res.status(401).json({
      success: false,
      message: "Unauthenticated - session verification failed",
    });
  }
}

// Verify manager role
export function requireManager(req, res, next) {
  if (!req.user || req.user.role !== "manager") {
    return res.status(403).json({
      success: false,
      message: "Forbidden - manager role required",
    });
  }

  req.manager = {
    id: req.user.id,
    name: req.user.name || "",
    email: req.user.email || "",
    role: req.user.role,
    photoURL: req.user.photoURL || "",
  };

  next();
}

// Verify store ownership
// This middleware never creates a store.
export async function requireStoreOwnership(req, res, next) {
  try {
    if (!req.user || req.user.role !== "manager") {
      return res.status(403).json({
        success: false,
        message: "Forbidden - manager role required",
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

    next();
  } catch (error) {
    console.error("Store ownership middleware error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal server error while verifying store ownership",
    });
  }
}

// Allow product management only after admin approval.
export function requireApprovedStore(req, res, next) {
  if (!req.store) {
    return res.status(404).json({
      success: false,
      message: "Store not found",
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

  next();
}

// Verify admin role
export function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== "admin") {
    return res.status(403).json({
      success: false,
      message: "Forbidden - admin role required",
    });
  }

  next();
}

export default {
  requireAuth,
  requireManager,
  requireStoreOwnership,
  requireApprovedStore,
  requireAdmin,
};