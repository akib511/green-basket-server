
import express from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/database.js";
import { requireAuth, requireAdmin } from "../middleware/auth.js";

const router = express.Router();

// ============================================
// GET /api/admin/overview
// Admin Dashboard Overview
// ============================================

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
          items: 1,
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
              $sum: { $ifNull: ["$totalAmount", 0] },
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

    const revenueResult = await orders.aggregate([
      { $match: { paymentStatus: "paid" } },
      {
        $group: {
          _id: null,
          totalRevenue: {
            $sum: { $ifNull: ["$totalAmount", 0] },
          },
        },
      },
    ]).toArray();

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
          total: revenueResult[0]?.totalRevenue || 0,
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

// ============================================
// GET /api/admin/orders
// Get All Orders with Search, Filter & Pagination
// ============================================

router.get("/orders", requireAuth, requireAdmin, async (req, res) => {
  try {
    const db = getDB();

    const orderCollection = db.collection("orders");
    const userCollection = db.collection("users");

    const page = Math.max(1, Number.parseInt(req.query.page) || 1);
    const limit = Math.min(
      50,
      Math.max(1, Number.parseInt(req.query.limit) || 10)
    );

    const skip = (page - 1) * limit;

    const search = String(req.query.search || "").trim();
    const status = String(req.query.status || "all").toLowerCase();
    const paymentStatus = String(
      req.query.paymentStatus || "all"
    ).toLowerCase();

    const filter = {};

    if (status !== "all") {
      filter.orderStatus = status;
    }

    if (paymentStatus !== "all") {
      filter.paymentStatus = paymentStatus;
    }

    // Search matching orders
    if (search) {
      const escapedSearch = search.replace(
        /[.*+?^${}()|[\]\\]/g,
        "\\$&"
      );

      const regex = new RegExp(escapedSearch, "i");

      filter.$or = [
        { orderNumber: regex },
        { customerName: regex },
        { customerPhone: regex },
        { storeName: regex },
      ];
    }

    const [
      totalOrders,
      filteredOrders,
      totalCount,
      pendingCount,
      processingCount,
      deliveredCount,
      cancelledCount,
      paidCount,
    ] = await Promise.all([
      orderCollection.countDocuments({}),

      orderCollection
        .find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .toArray(),

      orderCollection.countDocuments(filter),

      orderCollection.countDocuments({
        orderStatus: "pending",
      }),

      orderCollection.countDocuments({
        orderStatus: "processing",
      }),

      orderCollection.countDocuments({
        orderStatus: "delivered",
      }),

      orderCollection.countDocuments({
        orderStatus: "cancelled",
      }),

      orderCollection.countDocuments({
        paymentStatus: "paid",
      }),
    ]);

    // Retrieve customer emails
    const userIds = [
      ...new Set(
        filteredOrders
          .map((order) => String(order.userId || ""))
          .filter(Boolean)
      ),
    ];

    const possibleObjectIds = userIds
      .filter((id) => ObjectId.isValid(id))
      .map((id) => new ObjectId(id));

    const customerUsers = userIds.length
      ? await userCollection.find({
          $or: [
            { id: { $in: userIds } },
            { _id: { $in: possibleObjectIds } },
          ],
        }).project({
          id: 1,
          email: 1,
        }).toArray()
      : [];

    const emailMap = new Map();

    for (const user of customerUsers) {
      if (user.id) {
        emailMap.set(String(user.id), user.email || "");
      }

      if (user._id) {
        emailMap.set(String(user._id), user.email || "");
      }
    }

    const orders = filteredOrders.map((order) => ({
      ...order,
      email: emailMap.get(String(order.userId)) || "",
      itemCount: Array.isArray(order.items)
        ? order.items.reduce(
            (total, item) => total + Number(item.quantity || 0),
            0
          )
        : 0,
    }));

    return res.status(200).json({
      success: true,
      message: "Orders retrieved successfully",
      data: {
        orders,
        summary: {
          total: totalOrders,
          pending: pendingCount,
          processing: processingCount,
          completed: deliveredCount,
          cancelled: cancelledCount,
          paid: paidCount,
        },
        pagination: {
          currentPage: page,
          limit,
          totalOrders: totalCount,
          totalPages: Math.ceil(totalCount / limit),
          hasNextPage: page * limit < totalCount,
          hasPreviousPage: page > 1,
        },
      },
    });
  } catch (error) {
    console.error("Admin Orders Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve orders",
    });
  }
});

// ============================================
// GET /api/admin/orders/:id
// Get Single Order Details
// ============================================

router.get(
  "/orders/:id",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const { id } = req.params;

      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid order ID",
        });
      }

      const db = getDB();

      const order = await db.collection("orders").findOne({
        _id: new ObjectId(id),
      });

      if (!order) {
        return res.status(404).json({
          success: false,
          message: "Order not found",
        });
      }

      const user = await db.collection("users").findOne({
        $or: [
          { id: String(order.userId) },
          ...(ObjectId.isValid(String(order.userId))
            ? [{ _id: new ObjectId(String(order.userId)) }]
            : []),
        ],
      });

      return res.status(200).json({
        success: true,
        message: "Order details retrieved successfully",
        data: {
          order: {
            ...order,
            email: user?.email || "",
          },
        },
      });
    } catch (error) {
      console.error("Admin Order Details Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to retrieve order details",
      });
    }
  }
);


// ============================================
// GET /api/admin/deliveries
// Admin Delivery Management
// ============================================

router.get(
  "/deliveries",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const db = getDB();
      const ordersCollection = db.collection("orders");

      const page = Math.max(
        1,
        Number.parseInt(req.query.page) || 1
      );

      const limit = Math.min(
        50,
        Math.max(1, Number.parseInt(req.query.limit) || 10)
      );

      const skip = (page - 1) * limit;

      const search = String(req.query.search || "").trim();
      const status = String(req.query.status || "all").toLowerCase();

      // Delivery status mapping:
      // pending -> pending
      // confirmed / processing -> processing
      // shipped -> on_the_way
      // delivered -> delivered
      // cancelled -> cancelled

      const deliveryStatusMap = {
        pending: ["pending"],
        processing: ["confirmed", "processing"],
        on_the_way: ["shipped"],
        delivered: ["delivered"],
        cancelled: ["cancelled"],
      };

      const filter = {};

      if (status !== "all") {
        const allowedStatuses = deliveryStatusMap[status];

        if (!allowedStatuses) {
          return res.status(400).json({
            success: false,
            message: "Invalid delivery status",
          });
        }

        filter.orderStatus = {
          $in: allowedStatuses,
        };
      }

      if (search) {
        const escapedSearch = search.replace(
          /[.*+?^${}()|[\]\\]/g,
          "\\$&"
        );

        const regex = new RegExp(escapedSearch, "i");

        filter.$and = [
          ...(filter.$and || []),
          {
            $or: [
              { orderNumber: regex },
              { customerName: regex },
              { customerPhone: regex },
              { "deliveryInfo.name": regex },
              { "deliveryInfo.phone": regex },
              { "deliveryInfo.address": regex },
              { "deliveryInfo.city": regex },
              { "deliveryInfo.area": regex },
            ],
          },
        ];
      }

      const [
        totalDeliveries,
        pendingCount,
        processingCount,
        onTheWayCount,
        deliveredCount,
        cancelledCount,
        filteredCount,
        deliveryOrders,
      ] = await Promise.all([
        ordersCollection.countDocuments({}),

        ordersCollection.countDocuments({
          orderStatus: "pending",
        }),

        ordersCollection.countDocuments({
          orderStatus: {
            $in: ["confirmed", "processing"],
          },
        }),

        ordersCollection.countDocuments({
          orderStatus: "shipped",
        }),

        ordersCollection.countDocuments({
          orderStatus: "delivered",
        }),

        ordersCollection.countDocuments({
          orderStatus: "cancelled",
        }),

        ordersCollection.countDocuments(filter),

        ordersCollection
          .find(filter)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .project({
            orderNumber: 1,
            customerName: 1,
            customerPhone: 1,
            deliveryInfo: 1,
            orderStatus: 1,
            totalAmount: 1,
            createdAt: 1,
            updatedAt: 1,
          })
          .toArray(),
      ]);

      const successRate =
        totalDeliveries > 0
          ? Number(
              ((deliveredCount / totalDeliveries) * 100).toFixed(1)
            )
          : 0;

      const deliveryOrdersFormatted = deliveryOrders.map((order) => {
        let deliveryStatus = "Pending";

        if (
          ["confirmed", "processing"].includes(order.orderStatus)
        ) {
          deliveryStatus = "Processing";
        } else if (order.orderStatus === "shipped") {
          deliveryStatus = "On the Way";
        } else if (order.orderStatus === "delivered") {
          deliveryStatus = "Delivered";
        } else if (order.orderStatus === "cancelled") {
          deliveryStatus = "Cancelled";
        }

        const deliveryInfo = order.deliveryInfo || {};

        const address = [
          deliveryInfo.address,
          deliveryInfo.area,
          deliveryInfo.city,
        ]
          .filter(Boolean)
          .join(", ");

        return {
          _id: order._id,
          deliveryId: order.orderNumber,
          orderId: order.orderNumber,
          customer: order.customerName || deliveryInfo.name || "Unknown",
          customerPhone:
            order.customerPhone || deliveryInfo.phone || "",
          address: address || "Address not available",
          rider: "Not Assigned",
          riderPhone: "",
          date: order.createdAt,
          status: deliveryStatus,
          orderStatus: order.orderStatus,
          totalAmount: order.totalAmount || 0,
          createdAt: order.createdAt,
          updatedAt: order.updatedAt,
        };
      });

      return res.status(200).json({
        success: true,
        message: "Delivery information retrieved successfully",
        data: {
          deliveries: deliveryOrdersFormatted,

          summary: {
            total: totalDeliveries,
            pending: pendingCount,
            processing: processingCount,
            onTheWay: onTheWayCount,
            delivered: deliveredCount,
            cancelled: cancelledCount,
            successRate,
            remaining:
              totalDeliveries - deliveredCount - cancelledCount,
          },

          performance: {
            delivered: deliveredCount,
            pending: pendingCount,
            processing: processingCount,
            onTheWay: onTheWayCount,
            cancelled: cancelledCount,
            successRate,
          },

          pagination: {
            currentPage: page,
            limit,
            totalDeliveries: filteredCount,
            totalPages: Math.ceil(filteredCount / limit),
            hasNextPage: page * limit < filteredCount,
            hasPreviousPage: page > 1,
          },
        },
      });
    } catch (error) {
      console.error("Admin Deliveries Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to retrieve delivery information",
      });
    }
  }
);

// ============================================
// GET /api/admin/stores
// ============================================

router.get("/stores", requireAuth, requireAdmin, async (req, res) => {
  try {
    const stores = await getDB()
      .collection("stores")
      .find({})
      .sort({ createdAt: -1 })
      .toArray();

    return res.status(200).json({
      success: true,
      data: { stores },
    });
  } catch (error) {
    console.error("Admin list stores error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to load stores",
    });
  }
});

// ============================================
// PATCH /api/admin/stores/:id/status
// ============================================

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

      const allowed = [
        "active",
        "pending",
        "rejected",
        "suspended",
      ];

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

// ============================================
// GET /api/admin/customers
// Admin Customer Management
// ============================================

router.get(
  "/customers",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const db = getDB();

      const usersCollection = db.collection("users");
      const ordersCollection = db.collection("orders");

      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(
        50,
        Math.max(1, Number(req.query.limit) || 10)
      );

      const skip = (page - 1) * limit;

      const search = String(req.query.search || "").trim();

      const filter = {
        role: "customer",
      };

      if (search) {
        const regex = new RegExp(
          search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
          "i"
        );

        filter.$or = [
          { name: regex },
          { email: regex },
        ];
      }

      const totalCustomers = await usersCollection.countDocuments({
        role: "customer",
      });

      const newCustomers = await usersCollection.countDocuments({
        role: "customer",
        createdAt: {
          $gte: new Date(
            new Date().getFullYear(),
            new Date().getMonth(),
            1
          ),
        },
      });

      const customersWithOrders = await ordersCollection.distinct(
        "userId",
        {
          userId: { $ne: null },
        }
      );

      const customersWithOrdersCount =
        await usersCollection.countDocuments({
          role: "customer",
          id: { $in: customersWithOrders },
        });

      const customersWithoutOrders =
        Math.max(0, totalCustomers - customersWithOrdersCount);

      const filteredCount = await usersCollection.countDocuments(filter);

      const users = await usersCollection
        .find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .toArray();

      const customerIds = users.map(
        (user) => user.id || user._id.toString()
      );

      const orderStats = await ordersCollection
        .aggregate([
          {
            $match: {
              userId: { $in: customerIds },
            },
          },
          {
            $group: {
              _id: "$userId",
              totalOrders: { $sum: 1 },
              totalSpent: {
                $sum: {
                  $cond: [
                    { $eq: ["$paymentStatus", "paid"] },
                    { $ifNull: ["$totalAmount", 0] },
                    0,
                  ],
                },
              },
              latestDelivery: {
                $last: "$deliveryInfo",
              },
            },
          },
        ])
        .toArray();

      const orderStatsMap = new Map(
        orderStats.map((item) => [
          item._id,
          item,
        ])
      );

      const customers = users.map((user) => {
        const userId = user.id || user._id.toString();

        const stats = orderStatsMap.get(userId);

        const delivery = stats?.latestDelivery || {};

        const location = [
          delivery.area,
          delivery.city,
        ]
          .filter(Boolean)
          .join(", ");

        return {
          id: userId,
          name: user.name || "Unknown",
          email: user.email || "",
          phone: delivery.phone || "",
          image: user.image || user.photoURL || "",
          location: location || delivery.address || "Not available",
          orders: stats?.totalOrders || 0,
          spent: stats?.totalSpent || 0,
          joined: user.createdAt || null,
          status: stats?.totalOrders ? "With Orders" : "No Orders",
        };
      });

      return res.status(200).json({
        success: true,
        message: "Customers retrieved successfully",

        summary: {
          totalCustomers,
          customersWithOrders: customersWithOrdersCount,
          customersWithoutOrders,
          newCustomers,
        },

        customers,

        pagination: {
          currentPage: page,
          limit,
          totalCustomers: filteredCount,
          totalPages: Math.ceil(filteredCount / limit),
          hasNextPage: page * limit < filteredCount,
          hasPreviousPage: page > 1,
        },
      });
    } catch (error) {
      console.error("Admin Customers Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to retrieve customers",
      });
    }
  }
);

export { router as adminRouter };
