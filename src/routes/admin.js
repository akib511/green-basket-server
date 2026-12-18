
import express from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/database.js";
import { requireAuth, requireAdmin } from "../middleware/auth.js";

const router = express.Router();

// GET /api/admin/overview
// Get real statistics for Admin Dashboard
router.get("/overview", requireAuth, requireAdmin, async (req, res) => {
  try {
    const db = getDB();

    const users = db.collection("users");
    const stores = db.collection("stores");
    const products = db.collection("products");
    const orders = db.collection("orders");

    const now = new Date();
    const sixMonthsAgo = new Date(
      now.getFullYear(),
      now.getMonth() - 5,
      1
    );

    const [
      totalUsers,
      totalCustomers,
      totalManagers,
      totalStores,
      pendingStores,
      approvedStores,
      totalProducts,
      totalOrders,
      pendingOrders,
      deliveredOrders,
      paidOrders,
      recentOrders,
      recentStores,
      revenueAnalytics,
    ] = await Promise.all([
      users.countDocuments({}),

      users.countDocuments({ role: "customer" }),

      users.countDocuments({ role: "manager" }),

      stores.countDocuments({}),

      stores.countDocuments({
        $or: [
          { registrationStatus: "pending" },
          { status: "pending" },
        ],
      }),

      stores.countDocuments({
        status: "active",
        registrationStatus: "approved",
      }),

      products.countDocuments({}),

      orders.countDocuments({}),

      orders.countDocuments({ orderStatus: "pending" }),

      orders.countDocuments({ orderStatus: "delivered" }),

      orders.countDocuments({ paymentStatus: "paid" }),

      orders
        .find({})
        .sort({ createdAt: -1 })
        .limit(5)
        .project({
          orderNumber: 1,
          customerName: 1,
          customerPhone: 1,
          storeName: 1,
          totalAmount: 1,
          orderStatus: 1,
          paymentStatus: 1,
          createdAt: 1,
        })
        .toArray(),

      stores
        .find({})
        .sort({ createdAt: -1 })
        .limit(5)
        .project({
          name: 1,
          storeName: 1,
          managerId: 1,
          managerName: 1,
          logoURL: 1,
          address: 1,
          status: 1,
          registrationStatus: 1,
          createdAt: 1,
        })
        .toArray(),

      orders.aggregate([
        {
          $match: {
            paymentStatus: "paid",
            createdAt: { $gte: sixMonthsAgo },
          },
        },
        {
          $group: {
            _id: {
              year: { $year: "$createdAt" },
              month: { $month: "$createdAt" },
            },
            revenue: {
              $sum: {
                $ifNull: ["$totalAmount", 0],
              },
            },
            orders: { $sum: 1 },
          },
        },
        {
          $sort: {
            "_id.year": 1,
            "_id.month": 1,
          },
        },
      ]).toArray(),
    ]);

    // Total revenue from successfully paid orders
    const revenueResult = await orders.aggregate([
      {
        $match: {
          paymentStatus: "paid",
        },
      },
      {
        $group: {
          _id: null,
          totalRevenue: {
            $sum: {
              $ifNull: ["$totalAmount", 0],
            },
          },
        },
      },
    ]).toArray();

    const totalRevenue = revenueResult[0]?.totalRevenue || 0;

    // Fill missing months with zero values
    const monthlyRevenue = [];

    for (let i = 0; i < 6; i++) {
      const monthDate = new Date(
        now.getFullYear(),
        now.getMonth() - 5 + i,
        1
      );

      const year = monthDate.getFullYear();
      const month = monthDate.getMonth() + 1;

      const monthData = revenueAnalytics.find(
        (item) =>
          item._id.year === year &&
          item._id.month === month
      );

      monthlyRevenue.push({
        year,
        month,
        label: monthDate.toLocaleString("en-US", {
          month: "short",
        }),
        revenue: monthData?.revenue || 0,
        orders: monthData?.orders || 0,
      });
    }

    return res.status(200).json({
      success: true,
      message: "Admin dashboard statistics retrieved successfully",
      data: {
        users: {
          total: totalUsers,
          customers: totalCustomers,
          managers: totalManagers,
        },
        stores: {
          total: totalStores,
          pending: pendingStores,
          approved: approvedStores,
        },
        products: {
          total: totalProducts,
        },
        orders: {
          total: totalOrders,
          pending: pendingOrders,
          delivered: deliveredOrders,
          paid: paidOrders,
        },
        revenue: {
          total: totalRevenue,
          monthly: monthlyRevenue,
        },
        recentOrders,
        recentStores,
      },
    });
  } catch (error) {
    console.error("Admin Overview Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve admin dashboard statistics",
    });
  }
});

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

    res.status(500).json({
      success: false,
      message: "Failed to load stores",
    });
  }
});

// PATCH /api/admin/stores/:id/status
router.patch(
  "/stores/:id/status",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const { id } = req.params;
      const { status } = req.body || {};

      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid store ID",
        });
      }

      const allowed = ["active", "pending", "rejected", "suspended"];

      if (!allowed.includes(status)) {
        return res.status(400).json({
          success: false,
          message: "Invalid status",
        });
      }

      const db = getDB();
      const now = new Date();

      const update = {
        status,
        registrationStatus:
          status === "active"
            ? "approved"
            : status === "pending"
              ? "pending"
              : status,
        updatedAt: now,
      };

      if (status === "active") {
        update.approvedAt = now;
        update.rejectionReason = "";
      }

      const result = await db.collection("stores").updateOne(
        { _id: new ObjectId(id) },
        { $set: update }
      );

      if (result.matchedCount === 0) {
        return res.status(404).json({
          success: false,
          message: "Store not found",
        });
      }

      const updated = await db.collection("stores").findOne({
        _id: new ObjectId(id),
      });

      return res.status(200).json({
        success: true,
        message: "Store status updated",
        data: { store: updated },
      });
    } catch (error) {
      console.error("Admin update store status error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to update store status",
      });
    }
  }
);

export { router as adminRouter };
