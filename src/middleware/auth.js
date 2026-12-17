import "dotenv/config";
import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { MongoClient } from "mongodb";
import { getDB } from "../config/database.js";

let authInstance;
let mongoClient;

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
    const storesCollection = db.collection("stores");

    let store = await storesCollection.findOne({
      managerId: req.user.id,
    });

    if (!store) {
      const newStore = {
        name: req.user.name
          ? `${req.user.name}'s Store`
          : "My Store",
        managerId: req.user.id,
        status: "active",
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      try {
        const insertResult = await storesCollection.insertOne(newStore);

        store = {
          _id: insertResult.insertedId,
          ...newStore,
        };
      } catch (insertError) {
        // Another request may have created this manager's store.
        if (insertError.code === 11000) {
          store = await storesCollection.findOne({
            managerId: req.user.id,
          });

          if (!store) {
            throw insertError;
          }
        } else {
          throw insertError;
        }
      }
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
    console.error("Store ownership middleware error:", error);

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