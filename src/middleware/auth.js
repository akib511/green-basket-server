import "dotenv/config";
import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { getDB } from "../config/database.js";

let authInstance;

function getAuth() {
  if (!authInstance) {
    const db = getDB();

    const auth = betterAuth({
      baseURL:
        process.env.BETTER_AUTH_URL || "http://localhost:3000",

      secret: process.env.BETTER_AUTH_SECRET,

      database: mongodbAdapter(db, {
        usePlural: true,
      }),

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
        process.env.BETTER_AUTH_URL || "http://localhost:3000",
      ],
    });

    authInstance = auth;
  }

  return authInstance;
}

export async function requireAuth(req, res, next) {
  try {
    const auth = getAuth();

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

export function requireManager(req, res, next) {
  if (!req.user || req.user.role !== "manager") {
    return res.status(403).json({
      success: false,
      message: "Forbidden - manager role required",
    });
  }

  next();
}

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

export default {
  requireAuth,
  requireManager,
  requireStoreOwnership,
};