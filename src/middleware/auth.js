import "dotenv/config";
import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { getDB } from "../config/database.js";

let authInstance;

function getAuth() {
  if (!authInstance) {
    const db = getDB();

    const auth = betterAuth({
      database: mongodbAdapter(db, {
        usePlural: true,
      }),
      emailAndPassword: {
        enabled: true,
      },
      trustedOrigins: [process.env.BETTER_AUTH_URL || "http://localhost:3000"],
    });

    authInstance = auth;
  }
  return authInstance;
}

/**
 * Middleware: Verify Better Auth session from cookies
 */
export async function requireAuth(req, res, next) {
  try {
    const auth = getAuth();

    // Better Auth next-js handler provides session verification
    // We use the session from the cookie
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
    console.error("Auth middleware error:", error.message);
    return res.status(401).json({
      success: false,
      message: "Unauthenticated - session verification failed",
    });
  }
}

/**
 * Middleware: Require manager role
 */
export function requireManager(req, res, next) {
  if (!req.user || req.user.role !== "manager") {
    return res.status(403).json({
      success: false,
      message: "Forbidden - manager role required",
    });
  }
  next();
}

/**
 * Middleware: Verify store ownership
 * Finds the authenticated manager's assigned store
 * Never trusts storeId from frontend
 */
export async function requireStoreOwnership(req, res, next) {
  try {
    if (!req.user || req.user.role !== "manager") {
      return res.status(403).json({
        success: false,
        message: "Forbidden - manager role required",
      });
    }

    const db = getDB();

    // Find the store assigned to this manager
    // The stores collection has managerId field that matches user _id
    const store = await db
      .collection("stores")
      .findOne({ managerId: req.user.id });

    if (!store) {
      return res.status(404).json({
        success: false,
        message: "No assigned store found for this manager",
      });
    }

    req.manager = {
      id: req.user.id,
      name: req.user.name,
      email: req.user.email,
      role: req.user.role,
      photoURL: req.user.photoURL,
    };

    req.store = {
      id: store._id,
      name: store.name,
      status: store.status,
      managerId: store.managerId,
    };

    next();
  } catch (error) {
    console.error("Store ownership middleware error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Internal server error while verifying store ownership",
    });
  }
}

export default { requireAuth, requireManager, requireStoreOwnership };