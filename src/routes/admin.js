
import express from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/database.js";
import { requireAuth, requireAdmin } from "../middleware/auth.js";
import { createNotification } from "./notifications.js";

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

      // Notify manager about store approval/rejection/update
      if (updated?.managerId) {
        if (status === "active") {
          await createNotification(db, {
            userId: updated.managerId,
            title: "Store Approved",
            message: `Your store "${updated.name || "Store"}" has been approved. You can now manage products and orders.`,
            type: "store",
            category: "store_approved",
            relatedId: updated._id,
            link: "/manager/store",
            dedupeKey: `store_approved:${String(updated._id)}`,
          });
        } else if (status === "rejected") {
          await createNotification(db, {
            userId: updated.managerId,
            title: "Store Application Rejected",
            message: `Your store "${updated.name || "Store"}" application was rejected. Please review and resubmit.`,
            type: "store",
            category: "store_rejected",
            relatedId: updated._id,
            link: "/manager/store",
            dedupeKey: `store_rejected:${String(updated._id)}:${String(updated.updatedAt || "")}`,
          });
        } else {
          await createNotification(db, {
            userId: updated.managerId,
            title: "Store Update",
            message: `Your store "${updated.name || "Store"}" status was updated to ${status}.`,
            type: "store",
            category: "store_update",
            relatedId: updated._id,
            link: "/manager/store",
          });
        }
      }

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
          role: "customer",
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
        data: {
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

// ============================================
// GET /api/admin/managers
// Admin Manager Management
// ============================================

router.get(
  "/managers",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const db = getDB();

      const usersCollection = db.collection("users");
      const storesCollection = db.collection("stores");
      const ordersCollection = db.collection("orders");

      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 10));
      const skip = (page - 1) * limit;
      const search = String(req.query.search || "").trim();

      const filter = { role: "manager" };

      if (search) {
        const regex = new RegExp(
          search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
          "i"
        );

        filter.$or = [{ name: regex }, { email: regex }];
      }

      const startOfMonth = new Date(
        new Date().getFullYear(),
        new Date().getMonth(),
        1
      );

      const [totalManagers, newManagers, managersWithStore, filteredCount] =
        await Promise.all([
          usersCollection.countDocuments({ role: "manager" }),
          usersCollection.countDocuments({
            role: "manager",
            createdAt: { $gte: startOfMonth },
          }),
          storesCollection.countDocuments({ managerId: { $exists: true, $ne: "" } }),
          usersCollection.countDocuments(filter),
        ]);

      const users = await usersCollection
        .find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .toArray();

      const managerIds = users.map((user) => user.id || user._id.toString());

      const [stores, orderStats] = await Promise.all([
        storesCollection
          .find({ managerId: { $in: managerIds } })
          .project({
            name: 1,
            storeName: 1,
            managerId: 1,
            status: 1,
            registrationStatus: 1,
            logoURL: 1,
            address: 1,
            phone: 1,
          })
          .toArray(),
        ordersCollection
          .aggregate([
            {
              $match: {
                managerId: { $in: managerIds },
              },
            },
            {
              $group: {
                _id: "$managerId",
                totalOrders: { $sum: 1 },
                totalRevenue: {
                  $sum: {
                    $cond: [
                      { $eq: ["$paymentStatus", "paid"] },
                      { $ifNull: ["$totalAmount", 0] },
                      0,
                    ],
                  },
                },
              },
            },
          ])
          .toArray(),
      ]);

      const storeMap = new Map(
        stores.map((store) => [String(store.managerId), store])
      );
      const orderStatsMap = new Map(
        orderStats.map((item) => [String(item._id), item])
      );

      const managers = users.map((user) => {
        const userId = user.id || user._id.toString();
        const store = storeMap.get(userId);
        const stats = orderStatsMap.get(userId);
        const storeName = store?.name || store?.storeName || "";

        return {
          id: userId,
          name: user.name || "Unknown",
          email: user.email || "",
          phone: store?.phone || "",
          image: user.image || user.photoURL || "",
          location: store?.address || "Not available",
          storeName: storeName || "No store yet",
          storeStatus: store
            ? store.registrationStatus || store.status || "pending"
            : "no_store",
          orders: stats?.totalOrders || 0,
          spent: stats?.totalRevenue || 0,
          joined: user.createdAt || null,
          status: store ? "Has Store" : "No Store",
          role: "manager",
        };
      });

      const summary = {
        totalManagers,
        managersWithStore,
        managersWithoutStore: Math.max(0, totalManagers - managersWithStore),
        newManagers,
      };

      const pagination = {
        currentPage: page,
        limit,
        totalManagers: filteredCount,
        totalPages: Math.ceil(filteredCount / limit),
        hasNextPage: page * limit < filteredCount,
        hasPreviousPage: page > 1,
      };

      return res.status(200).json({
        success: true,
        message: "Managers retrieved successfully",
        summary,
        managers,
        pagination,
        data: { summary, managers, pagination },
      });
    } catch (error) {
      console.error("Admin Managers Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to retrieve managers",
      });
    }
  }
);

// ============================================
// PATCH /api/admin/users/:id/role
// Admin can change a user role between customer and manager
// ============================================

router.patch(
  "/users/:id/role",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const db = getDB();
      const usersCollection = db.collection("users");

      const { id } = req.params;
      const nextRole = String(req.body?.role || "").trim().toLowerCase();
      const allowedRoles = ["customer", "manager"];

      if (!allowedRoles.includes(nextRole)) {
        return res.status(400).json({
          success: false,
          message: "Role must be either customer or manager.",
        });
      }

      const isObjectId = ObjectId.isValid(id);
      const user = await usersCollection.findOne({
        $or: [
          { id },
          ...(isObjectId ? [{ _id: new ObjectId(id) }] : []),
        ],
      });

      if (!user) {
        return res.status(404).json({
          success: false,
          message: "User not found.",
        });
      }

      const currentRole = String(user.role || "customer").toLowerCase();

      if (currentRole === "admin") {
        return res.status(403).json({
          success: false,
          message: "Admin role cannot be changed from this panel.",
        });
      }

      if (!allowedRoles.includes(currentRole)) {
        return res.status(400).json({
          success: false,
          message: "This user role cannot be changed.",
        });
      }

      const requesterId = String(req.user?.id || "");
      const targetId = String(user.id || user._id.toString());
      if (requesterId && requesterId === targetId) {
        return res.status(400).json({
          success: false,
          message: "You cannot change your own role.",
        });
      }

      if (currentRole === nextRole) {
        return res.status(200).json({
          success: true,
          message: `User is already a ${nextRole}.`,
          data: {
            user: {
              id: targetId,
              name: user.name || "Unknown",
              email: user.email || "",
              role: currentRole,
            },
          },
        });
      }

      const now = new Date();
      await usersCollection.updateOne(
        { _id: user._id },
        {
          $set: {
            role: nextRole,
            updatedAt: now,
          },
        }
      );

      return res.status(200).json({
        success: true,
        message: `Role updated to ${nextRole} successfully.`,
        data: {
          user: {
            id: targetId,
            name: user.name || "Unknown",
            email: user.email || "",
            previousRole: currentRole,
            role: nextRole,
          },
        },
      });
    } catch (error) {
      console.error("Admin Update User Role Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to update user role.",
      });
    }
  }
);

// ============================================
// GET /api/admin/products
// Admin Product Management
// Get All Products with Search, Filter & Pagination
// ============================================

router.get(
  "/products",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const db = getDB();

      const productsCollection = db.collection("products");
      const categoriesCollection = db.collection("categories");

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
      const category = String(req.query.category || "all");
      const status = String(req.query.status || "all").toLowerCase();

      const filter = {};

      // Search
      if (search) {
        const escapedSearch = search.replace(
          /[.*+?^${}()|[\]\\]/g,
          "\\$&"
        );

        const regex = new RegExp(escapedSearch, "i");

        filter.$or = [
          { name: regex },
          { storeName: regex },
          { categoryName: regex },
        ];
      }

      // Category Filter
      if (category !== "all") {
        if (ObjectId.isValid(category)) {
          filter.categoryId = new ObjectId(category);
        } else {
          filter.categoryName = category;
        }
      }

      // Stock Status Filter
      if (status === "active") {
        filter.stock = { $gt: 10 };
      } else if (status === "low_stock") {
        filter.stock = {
          $gt: 0,
          $lte: 10,
        };
      } else if (status === "out_of_stock") {
        filter.stock = { $lte: 0 };
      } else if (status !== "all") {
        return res.status(400).json({
          success: false,
          message: "Invalid product status",
        });
      }

      // Summary Statistics
      const [
        totalProducts,
        activeProducts,
        lowStockProducts,
        outOfStockProducts,
        filteredCount,
        products,
        categories,
      ] = await Promise.all([
        productsCollection.countDocuments({}),

        productsCollection.countDocuments({
          stock: { $gt: 10 },
        }),

        productsCollection.countDocuments({
          stock: {
            $gt: 0,
            $lte: 10,
          },
        }),

        productsCollection.countDocuments({
          stock: { $lte: 0 },
        }),

        productsCollection.countDocuments(filter),

        productsCollection
          .find(filter)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .toArray(),

        categoriesCollection
          .find({})
          .sort({ name: 1 })
          .toArray(),
      ]);

      // Category Lookup
      const categoryMap = new Map(
        categories.map((item) => [
          item._id.toString(),
          item.name || "Uncategorized",
        ])
      );

      // Format Products
      const formattedProducts = products.map((product) => {
        const stock = Number(product.stock || 0);

        let productStatus = "Active";

        if (stock <= 0) {
          productStatus = "Out of Stock";
        } else if (stock <= 10) {
          productStatus = "Low Stock";
        }

        return {
          id: product._id.toString(),
          name: product.name || "Unnamed Product",
          category:
            product.categoryName ||
            categoryMap.get(String(product.categoryId || "")) ||
            "Uncategorized",
          categoryId: product.categoryId || null,
          price: Number(product.price || 0),
          discountPrice: product.discountPrice ?? null,
          stock,
          unit: product.unit || "",
          image:
            product.image ||
            product.imageUrl ||
            product.images?.[0] ||
            "",
          store: product.storeName || "Unknown Store",
          storeId: product.storeId || null,
          managerId: product.managerId || "",
          status: productStatus,
          createdAt: product.createdAt || null,
          updatedAt: product.updatedAt || null,
        };
      });

      return res.status(200).json({
        success: true,
        message: "Products retrieved successfully",

        data: {
          summary: {
            totalProducts,
            activeProducts,
            lowStockProducts,
            outOfStockProducts,
          },

          products: formattedProducts,

          categories: categories.map((item) => ({
            id: item._id.toString(),
            name: item.name || "Uncategorized",
          })),

          pagination: {
            currentPage: page,
            limit,
            totalProducts: filteredCount,
            totalPages: Math.ceil(filteredCount / limit),
            hasNextPage: page * limit < filteredCount,
            hasPreviousPage: page > 1,
          },
        },
      });
    } catch (error) {
      console.error("Admin Products Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to retrieve products",
      });
    }
  }
);


// ============================================
// GET /api/admin/products/:id
// Admin Product Details
// Get Single Product Details
// ============================================

router.get(
  "/products/:id",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const db = getDB();
      const { id } = req.params;

      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid product ID",
        });
      }

      const product = await db.collection("products").findOne({
        _id: new ObjectId(id),
      });

      if (!product) {
        return res.status(404).json({
          success: false,
          message: "Product not found",
        });
      }

      const category = product.categoryId
        ? await db.collection("categories").findOne({
            _id: new ObjectId(product.categoryId),
          })
        : null;

      const stock = Number(product.stock || 0);

      let status = "Active";

      if (stock <= 0) {
        status = "Out of Stock";
      } else if (stock <= 10) {
        status = "Low Stock";
      }

      return res.status(200).json({
        success: true,
        message: "Product details retrieved successfully",
        data: {
          product: {
            id: product._id.toString(),
            name: product.name || "",
            description: product.description || "",
            categoryId: product.categoryId?.toString() || "",
            category: product.categoryName || category?.name || "Uncategorized",
            price: Number(product.price || 0),
            discountPrice: product.discountPrice ?? null,
            stock,
            unit: product.unit || "",
            image:
              product.image ||
              product.imageUrl ||
              product.images?.[0] ||
              "",
            store: product.storeName || "Unknown Store",
            storeId: product.storeId?.toString() || "",
            managerId: product.managerId || "",
            status,
            createdAt: product.createdAt || null,
            updatedAt: product.updatedAt || null,
          },
        },
      });
    } catch (error) {
      console.error("Admin Product Details Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to retrieve product details",
      });
    }
  }
);

// ============================================
// PUT /api/admin/products/:id
// Admin Product Management
// Update Any Product
// ============================================

router.put(
  "/products/:id",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const db = getDB();
      const { id } = req.params;

      const {
        name,
        description,
        categoryId,
        price,
        discountPrice,
        stock,
        unit,
        imageUrl,
      } = req.body;

      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid product ID",
        });
      }

      if (
        !name?.trim() ||
        !description?.trim() ||
        !categoryId ||
        price === undefined ||
        stock === undefined ||
        !unit?.trim()
      ) {
        return res.status(400).json({
          success: false,
          message: "Please provide all required product fields",
        });
      }

      if (!ObjectId.isValid(categoryId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid category ID",
        });
      }

      const numericPrice = Number(price);
      const numericStock = Number(stock);
      const numericDiscountPrice =
        discountPrice === "" ||
        discountPrice === null ||
        discountPrice === undefined
          ? null
          : Number(discountPrice);

      if (!Number.isFinite(numericPrice) || numericPrice <= 0) {
        return res.status(400).json({
          success: false,
          message: "Price must be greater than zero",
        });
      }

      if (
        !Number.isInteger(numericStock) ||
        numericStock < 0
      ) {
        return res.status(400).json({
          success: false,
          message: "Stock must be a non-negative integer",
        });
      }

      if (
        numericDiscountPrice !== null &&
        (!Number.isFinite(numericDiscountPrice) ||
          numericDiscountPrice <= 0 ||
          numericDiscountPrice >= numericPrice)
      ) {
        return res.status(400).json({
          success: false,
          message: "Discount price must be less than regular price",
        });
      }

      if (
        imageUrl &&
        !/^https?:\/\/.+/i.test(imageUrl.trim())
      ) {
        return res.status(400).json({
          success: false,
          message: "Please provide a valid product image URL",
        });
      }

      const productsCollection = db.collection("products");
      const categoriesCollection = db.collection("categories");

      const existingProduct = await productsCollection.findOne({
        _id: new ObjectId(id),
      });

      if (!existingProduct) {
        return res.status(404).json({
          success: false,
          message: "Product not found",
        });
      }

      const category = await categoriesCollection.findOne({
        _id: new ObjectId(categoryId),
      });

      if (!category) {
        return res.status(404).json({
          success: false,
          message: "Category not found",
        });
      }

      const updatedAt = new Date();
      const cleanImageUrl = imageUrl?.trim() || "";

      const updateData = {
        name: name.trim(),
        description: description.trim(),
        categoryId: new ObjectId(categoryId),
        categoryName: category.name,
        price: numericPrice,
        discountPrice: numericDiscountPrice,
        stock: numericStock,
        unit: unit.trim(),
        status: numericStock > 0 ? "available" : "out_of_stock",
        updatedAt,
      };

      if (cleanImageUrl) {
        updateData.imageUrl = cleanImageUrl;
        updateData.image = cleanImageUrl;
        updateData.images = [cleanImageUrl];
      }

      const result = await productsCollection.updateOne(
        { _id: new ObjectId(id) },
        { $set: updateData }
      );

      if (result.matchedCount === 0) {
        return res.status(404).json({
          success: false,
          message: "Product not found",
        });
      }

      const updatedProduct = await productsCollection.findOne({
        _id: new ObjectId(id),
      });

      return res.status(200).json({
        success: true,
        message: "Product updated successfully",
        data: {
          product: {
            id: updatedProduct._id.toString(),
            name: updatedProduct.name,
            category: updatedProduct.categoryName,
            price: updatedProduct.price,
            discountPrice: updatedProduct.discountPrice,
            stock: updatedProduct.stock,
            unit: updatedProduct.unit,
            image:
              updatedProduct.image ||
              updatedProduct.imageUrl ||
              "",
            store: updatedProduct.storeName || "Unknown Store",
            status:
              updatedProduct.stock <= 0
                ? "Out of Stock"
                : updatedProduct.stock <= 10
                  ? "Low Stock"
                  : "Active",
            updatedAt: updatedProduct.updatedAt,
          },
        },
      });
    } catch (error) {
      console.error("Admin Update Product Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to update product",
      });
    }
  }
);

// ============================================
// DELETE /api/admin/products/:id
// Admin Product Management
// Delete Any Product
// ============================================

router.delete(
  "/products/:id",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const db = getDB();
      const { id } = req.params;

      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid product ID",
        });
      }

      const productsCollection = db.collection("products");

      const product = await productsCollection.findOne({
        _id: new ObjectId(id),
      });

      if (!product) {
        return res.status(404).json({
          success: false,
          message: "Product not found",
        });
      }

      await productsCollection.deleteOne({
        _id: new ObjectId(id),
      });

      return res.status(200).json({
        success: true,
        message: "Product deleted successfully",
        data: {
          deletedProduct: {
            id: product._id.toString(),
            name: product.name,
          },
        },
      });
    } catch (error) {
      console.error("Admin Delete Product Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to delete product",
      });
    }
  }
);

// ============================================
// POST /api/admin/products
// Admin Product Management
// Create New Product
// ============================================

router.post(
  "/products",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const db = getDB();

      const {
        name,
        description,
        categoryId,
        storeId,
        price,
        discountPrice,
        stock,
        unit,
        imageUrl,
      } = req.body;

      // Required Fields
      if (
        !name?.trim() ||
        !description?.trim() ||
        !categoryId ||
        !storeId ||
        price === undefined ||
        stock === undefined ||
        !unit?.trim()
      ) {
        return res.status(400).json({
          success: false,
          message: "Please provide all required product fields",
        });
      }

      // Validate IDs
      if (
        !ObjectId.isValid(categoryId) ||
        !ObjectId.isValid(storeId)
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid category or store ID",
        });
      }

      // Validate Price
      const numericPrice = Number(price);
      const numericStock = Number(stock);

      const numericDiscountPrice =
        discountPrice === "" ||
        discountPrice === null ||
        discountPrice === undefined
          ? null
          : Number(discountPrice);

      if (!Number.isFinite(numericPrice) || numericPrice <= 0) {
        return res.status(400).json({
          success: false,
          message: "Price must be greater than zero",
        });
      }

      if (
        !Number.isInteger(numericStock) ||
        numericStock < 0
      ) {
        return res.status(400).json({
          success: false,
          message: "Stock must be a non-negative integer",
        });
      }

      if (
        numericDiscountPrice !== null &&
        (!Number.isFinite(numericDiscountPrice) ||
          numericDiscountPrice <= 0 ||
          numericDiscountPrice >= numericPrice)
      ) {
        return res.status(400).json({
          success: false,
          message: "Discount price must be less than regular price",
        });
      }

      if (
        imageUrl &&
        !/^https?:\/\/.+/i.test(imageUrl.trim())
      ) {
        return res.status(400).json({
          success: false,
          message: "Please provide a valid product image URL",
        });
      }

      // Find Category and Store
      const [category, store] = await Promise.all([
        db.collection("categories").findOne({
          _id: new ObjectId(categoryId),
        }),

        db.collection("stores").findOne({
          _id: new ObjectId(storeId),
        }),
      ]);

      if (!category) {
        return res.status(404).json({
          success: false,
          message: "Category not found",
        });
      }

      if (!store) {
        return res.status(404).json({
          success: false,
          message: "Store not found",
        });
      }

      // Prepare Product
      const now = new Date();
      const cleanImageUrl = imageUrl?.trim() || "";

      const newProduct = {
        name: name.trim(),
        description: description.trim(),

        categoryId: new ObjectId(categoryId),
        categoryName: category.name,

        price: numericPrice,
        discountPrice: numericDiscountPrice,

        unit: unit.trim(),
        stock: numericStock,

        imageUrl: cleanImageUrl,
        image: cleanImageUrl,
        images: cleanImageUrl ? [cleanImageUrl] : [],

        status: numericStock > 0 ? "available" : "out_of_stock",

        storeId: store._id.toString(),
        storeName: store.name || "Unknown Store",
        managerId: store.managerId || "",

        createdAt: now,
        updatedAt: now,
      };

      // Insert Product
      const result = await db.collection("products").insertOne(
        newProduct
      );

      if (store.managerId) {
        await createNotification(db, {
          userId: store.managerId,
          title: "New Product Added to Your Store",
          message: `${newProduct.name} was added to ${store.name || "your store"}.`,
          type: "product",
          category: "manager_product_added",
          relatedId: result.insertedId,
          link: `/manager/products?highlight=${String(result.insertedId)}`,
          dedupeKey: `manager_product_added:${String(result.insertedId)}`,
        });
      }

      return res.status(201).json({
        success: true,
        message: "Product created successfully",
        data: {
          product: {
            id: result.insertedId.toString(),
            name: newProduct.name,
            category: newProduct.categoryName,
            price: newProduct.price,
            discountPrice: newProduct.discountPrice,
            stock: newProduct.stock,
            unit: newProduct.unit,
            image: newProduct.image,
            store: newProduct.storeName,
            status:
              numericStock <= 0
                ? "Out of Stock"
                : numericStock <= 10
                  ? "Low Stock"
                  : "Active",
            createdAt: now,
          },
        },
      });
    } catch (error) {
      console.error("Admin Create Product Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to create product",
      });
    }
  }
);
// ============================================
// GET /api/admin/categories
// Admin Category Management
// ============================================

router.get("/categories", requireAuth, requireAdmin, async (req, res) => {
  try {
    const db = getDB();

    const categories = await db
      .collection("categories")
      .find({})
      .sort({ createdAt: -1 })
      .toArray();

    const products = await db
      .collection("products")
      .find({}, { projection: { categoryId: 1, categoryName: 1 } })
      .toArray();

    const productCounts = new Map();

    products.forEach((product) => {
      const categoryId = product.categoryId?.toString();

      if (categoryId) {
        productCounts.set(
          categoryId,
          (productCounts.get(categoryId) || 0) + 1
        );
      }
    });

    const formattedCategories = categories.map((category) => {
      const id = category._id.toString();

      const productCount =
        productCounts.get(id) ||
        products.filter(
          (product) =>
            !product.categoryId &&
            product.categoryName === category.name
        ).length;

      return {
        id,
        name: category.name || "",
        description: category.description || "",
        products: productCount,
        status:
          category.status?.toLowerCase() === "inactive"
            ? "Inactive"
            : "Active",
        icon: category.icon || "apple",
      };
    });

    const summary = {
      totalCategories: formattedCategories.length,
      activeCategories: formattedCategories.filter(
        (category) => category.status === "Active"
      ).length,
      totalProducts: products.length,
      emptyCategories: formattedCategories.filter(
        (category) => category.products === 0
      ).length,
    };

    res.status(200).json({
      success: true,
      summary,
      categories: formattedCategories,
    });
  } catch (error) {
    console.error("Get Admin Categories Error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to fetch categories.",
    });
  }
});

// ============================================
// POST /api/admin/categories
// Create New Category
// ============================================

router.post("/categories", requireAuth, requireAdmin, async (req, res) => {
  try {
    const db = getDB();

    const { name, description, icon } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({
        success: false,
        message: "Category name is required.",
      });
    }

    const trimmedName = name.trim();

    const existingCategory = await db.collection("categories").findOne(
      { name: trimmedName },
      { collation: { locale: "en", strength: 2 } }
    );

    if (existingCategory) {
      return res.status(409).json({
        success: false,
        message: "A category with this name already exists.",
      });
    }

    const newCategory = {
      name: trimmedName,
      description: description?.trim() || "",
      icon: icon || "apple",
      status: "Active",
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const result = await db
      .collection("categories")
      .insertOne(newCategory);

    res.status(201).json({
      success: true,
      message: "Category created successfully.",
      category: {
        id: result.insertedId.toString(),
        name: newCategory.name,
        description: newCategory.description,
        products: 0,
        status: newCategory.status,
        icon: newCategory.icon,
      },
    });
  } catch (error) {
    console.error("Create Admin Category Error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to create category.",
    });
  }
});

// ============================================
// PUT /api/admin/categories/:id
// Update Category
// ============================================

router.put("/categories/:id", requireAuth, requireAdmin, async (req, res) => {
  try {
    const db = getDB();
    const { id } = req.params;
    const { name, description, icon } = req.body;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid category ID.",
      });
    }

    if (!name || !name.trim()) {
      return res.status(400).json({
        success: false,
        message: "Category name is required.",
      });
    }

    const categoryId = new ObjectId(id);
    const trimmedName = name.trim();

    const existingCategory = await db.collection("categories").findOne({
      _id: { $ne: categoryId },
      name: { $regex: `^${trimmedName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" },
    });

    if (existingCategory) {
      return res.status(409).json({
        success: false,
        message: "A category with this name already exists.",
      });
    }

    const result = await db.collection("categories").updateOne(
      { _id: categoryId },
      {
        $set: {
          name: trimmedName,
          description: description?.trim() || "",
          icon: icon || "apple",
          updatedAt: new Date(),
        },
      }
    );

    if (result.matchedCount === 0) {
      return res.status(404).json({
        success: false,
        message: "Category not found.",
      });
    }

    res.status(200).json({
      success: true,
      message: "Category updated successfully.",
    });
  } catch (error) {
    console.error("Update Admin Category Error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to update category.",
    });
  }
});


// ============================================
// DELETE /api/admin/categories/:id
// Delete Category
// ============================================

router.delete(
  "/categories/:id",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const db = getDB();
      const { id } = req.params;

      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid category ID.",
        });
      }

      const categoryId = new ObjectId(id);

      const category = await db.collection("categories").findOne({
        _id: categoryId,
      });

      if (!category) {
        return res.status(404).json({
          success: false,
          message: "Category not found.",
        });
      }

      const productCount = await db.collection("products").countDocuments({
        $or: [
          { categoryId },
          { categoryId: id },
          { categoryName: category.name },
        ],
      });

      if (productCount > 0) {
        return res.status(400).json({
          success: false,
          message: `Cannot delete this category. ${productCount} product(s) are assigned to it.`,
        });
      }

      await db.collection("categories").deleteOne({
        _id: categoryId,
      });

      res.status(200).json({
        success: true,
        message: "Category deleted successfully.",
      });
    } catch (error) {
      console.error("Delete Admin Category Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to delete category.",
      });
    }
  }
);

// ============================================
// PATCH /api/admin/categories/:id/status
// Toggle Category Status
// ============================================

router.patch(
  "/categories/:id/status",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const db = getDB();
      const { id } = req.params;
      const { status } = req.body;

      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid category ID.",
        });
      }

      if (!["Active", "Inactive"].includes(status)) {
        return res.status(400).json({
          success: false,
          message: "Status must be Active or Inactive.",
        });
      }

      const result = await db.collection("categories").updateOne(
        { _id: new ObjectId(id) },
        {
          $set: {
            status,
            updatedAt: new Date(),
          },
        }
      );

      if (result.matchedCount === 0) {
        return res.status(404).json({
          success: false,
          message: "Category not found.",
        });
      }

      res.status(200).json({
        success: true,
        message: `Category ${status.toLowerCase()} successfully.`,
        status,
      });
    } catch (error) {
      console.error("Update Category Status Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to update category status.",
      });
    }
  }
);

// GET /api/admin/transactions
router.get("/transactions", requireAuth, requireAdmin, async (req, res) => {
  try {
    const db = getDB();

    const orders = await db
      .collection("orders")
      .find({
        paymentMethod: { $exists: true, $ne: "" },
      })
      .sort({ createdAt: -1 })
      .toArray();

    const users = await db
      .collection("users")
      .find({})
      .project({
        id: 1,
        name: 1,
        email: 1,
      })
      .toArray();

    const userMap = new Map(
      users.map((user) => [String(user.id), user])
    );

    const transactions = orders.map((order) => {
      const user = userMap.get(String(order.userId));

      return {
        id: order._id.toString(),
        transactionId:
          order.stripePaymentIntentId ||
          order.stripeSessionId ||
          order.orderNumber,
        orderId: order.orderNumber || order._id.toString(),
        customerName:
          order.customerName || user?.name || "Unknown",
        customerEmail: user?.email || "",
        amount: Number(order.totalAmount || 0),
        paymentMethod: order.paymentMethod || "unknown",
        paymentStatus: order.paymentStatus || "pending",
        createdAt: order.paidAt || order.createdAt,
      };
    });

    const successfulStatuses = ["paid", "success", "successful", "completed"];
    const failedStatuses = ["failed"];

    const successfulTransactions = transactions.filter((transaction) =>
      successfulStatuses.includes(transaction.paymentStatus.toLowerCase())
    );

    const failedTransactions = transactions.filter((transaction) =>
      failedStatuses.includes(transaction.paymentStatus.toLowerCase())
    );

    const totalRevenue = successfulTransactions.reduce(
      (total, transaction) => total + transaction.amount,
      0
    );

    return res.status(200).json({
      success: true,
      summary: {
        totalTransactions: transactions.length,
        totalRevenue,
        successfulTransactions: successfulTransactions.length,
        failedTransactions: failedTransactions.length,
      },
      transactions,
    });
  } catch (error) {
    console.error("Admin Transactions Error:", error);

    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch transactions",
    });
  }
});

// GET /api/admin/analytics
router.get("/analytics", requireAuth, requireAdmin, async (req, res) => {
  try {
    const db = getDB();

    const range = req.query.range || "30d";
    const now = new Date();

    let startDate = null;
    let previousStartDate = null;
    let previousEndDate = null;

    if (range === "7d") {
      startDate = new Date(now);
      startDate.setDate(startDate.getDate() - 6);
      startDate.setHours(0, 0, 0, 0);

      previousEndDate = new Date(startDate);
      previousEndDate.setMilliseconds(-1);

      previousStartDate = new Date(previousEndDate);
      previousStartDate.setDate(previousStartDate.getDate() - 6);
      previousStartDate.setHours(0, 0, 0, 0);
    } else if (range === "30d") {
      startDate = new Date(now);
      startDate.setDate(startDate.getDate() - 29);
      startDate.setHours(0, 0, 0, 0);

      previousEndDate = new Date(startDate);
      previousEndDate.setMilliseconds(-1);

      previousStartDate = new Date(previousEndDate);
      previousStartDate.setDate(previousStartDate.getDate() - 29);
      previousStartDate.setHours(0, 0, 0, 0);
    } else if (range === "12m") {
      startDate = new Date(now.getFullYear(), now.getMonth() - 11, 1);

      previousEndDate = new Date(startDate);
      previousEndDate.setMilliseconds(-1);

      previousStartDate = new Date(
        previousEndDate.getFullYear(),
        previousEndDate.getMonth() - 11,
        1
      );
    } else if (range !== "all") {
      return res.status(400).json({
        success: false,
        message: "Invalid date range",
      });
    }

    const ordersCollection = db.collection("orders");
    const usersCollection = db.collection("users");

    const allPaidOrders = await ordersCollection
      .find({ paymentStatus: "paid" })
      .sort({ createdAt: 1 })
      .toArray();

    const isWithinRange = (date, start, end = now) => {
      const value = new Date(date);

      if (Number.isNaN(value.getTime())) return false;

      return (
        (!start || value >= start) &&
        value <= end
      );
    };

    const currentPaidOrders = allPaidOrders.filter((order) =>
      isWithinRange(order.createdAt, startDate, now)
    );

    const previousPaidOrders =
      range === "all"
        ? []
        : allPaidOrders.filter((order) =>
            isWithinRange(
              order.createdAt,
              previousStartDate,
              previousEndDate
            )
          );

    const totalRevenue = currentPaidOrders.reduce(
      (sum, order) => sum + Number(order.totalAmount || 0),
      0
    );

    const previousRevenue = previousPaidOrders.reduce(
      (sum, order) => sum + Number(order.totalAmount || 0),
      0
    );

    const calculateGrowth = (current, previous) => {
      if (previous === 0) return current > 0 ? 100 : 0;

      return ((current - previous) / previous) * 100;
    };

    const customerQuery = { role: "customer" };

    const customers = await usersCollection
      .find(customerQuery)
      .toArray();

    const currentCustomers = customers.filter((user) =>
      isWithinRange(user.createdAt, startDate, now)
    );

    const previousCustomers =
      range === "all"
        ? []
        : customers.filter((user) =>
            isWithinRange(
              user.createdAt,
              previousStartDate,
              previousEndDate
            )
          );

    const uniqueCurrentCustomers = new Set(
      currentPaidOrders.map((order) => String(order.userId))
    );

    const firstPurchaseByCustomer = new Map();

    allPaidOrders.forEach((order) => {
      const userId = String(order.userId);
      const orderDate = new Date(order.createdAt);

      if (!firstPurchaseByCustomer.has(userId)) {
        firstPurchaseByCustomer.set(userId, orderDate);
      }
    });

    const newCustomers = [...uniqueCurrentCustomers].filter((userId) => {
      const firstPurchase = firstPurchaseByCustomer.get(userId);

      return (
        firstPurchase &&
        isWithinRange(firstPurchase, startDate, now)
      );
    }).length;

    const returningCustomers =
      uniqueCurrentCustomers.size - newCustomers;

    // Order Status Analytics
    const allOrders = await ordersCollection
      .find({
        ...(startDate ? { createdAt: { $gte: startDate, $lte: now } } : {}),
      })
      .toArray();

    const orderStatusMap = new Map();

    allOrders.forEach((order) => {
      const status = String(order.orderStatus || "pending").toLowerCase();

      orderStatusMap.set(
        status,
        (orderStatusMap.get(status) || 0) + 1
      );
    });

    const orderAnalytics = [...orderStatusMap.entries()].map(
      ([status, count]) => ({
        status,
        count,
      })
    );

    // Revenue Analytics
    const revenueMap = new Map();

    const createLabel = (date) => {
      if (range === "7d" || range === "30d") {
        return date.toLocaleDateString("en-GB", {
          day: "2-digit",
          month: "short",
        });
      }

      return date.toLocaleDateString("en-GB", {
        month: "short",
        year: "numeric",
      });
    };

    const getPeriodKey = (date) => {
      if (range === "7d" || range === "30d") {
        return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
      }

      return `${date.getFullYear()}-${date.getMonth()}`;
    };

    if (range === "7d" || range === "30d") {
      const days = range === "7d" ? 7 : 30;

      for (let index = days - 1; index >= 0; index--) {
        const date = new Date(now);
        date.setDate(date.getDate() - index);
        date.setHours(0, 0, 0, 0);

        revenueMap.set(getPeriodKey(date), {
          label: createLabel(date),
          revenue: 0,
          orders: 0,
        });
      }
    } else {
      const months = range === "12m" ? 12 : 12;

      for (let index = months - 1; index >= 0; index--) {
        const date = new Date(
          now.getFullYear(),
          now.getMonth() - index,
          1
        );

        revenueMap.set(getPeriodKey(date), {
          label: createLabel(date),
          revenue: 0,
          orders: 0,
        });
      }
    }

    currentPaidOrders.forEach((order) => {
      const date = new Date(order.createdAt);
      const key = getPeriodKey(date);

      if (!revenueMap.has(key)) {
        revenueMap.set(key, {
          label: createLabel(date),
          revenue: 0,
          orders: 0,
        });
      }

      const entry = revenueMap.get(key);

      entry.revenue += Number(order.totalAmount || 0);
      entry.orders += 1;
    });

    const revenueAnalytics = [...revenueMap.values()];

    // Top Selling Products
    const productMap = new Map();

    currentPaidOrders.forEach((order) => {
      (order.items || []).forEach((item) => {
        const productId = String(
          item.productId || item.productName || "unknown"
        );

        if (!productMap.has(productId)) {
          productMap.set(productId, {
            name: item.productName || "Unknown Product",
            imageUrl: item.imageUrl || item.image || "",
            totalSold: 0,
            revenue: 0,
          });
        }

        const product = productMap.get(productId);
        const quantity = Number(item.quantity || 0);
        const price = Number(item.price || 0);

        product.totalSold += quantity;
        product.revenue += Number(
          item.subtotal || price * quantity
        );
      });
    });

    const topProducts = [...productMap.values()]
      .sort((a, b) => b.totalSold - a.totalSold)
      .slice(0, 5);

    return res.status(200).json({
      success: true,
      data: {
        summary: {
          totalRevenue,
          totalOrders: allOrders.length,
          totalCustomers: customers.length,
          averageOrderValue:
            currentPaidOrders.length > 0
              ? totalRevenue / currentPaidOrders.length
              : 0,
          revenueGrowth: calculateGrowth(
            totalRevenue,
            previousRevenue
          ),
          orderGrowth: calculateGrowth(
            allOrders.length,
            previousPaidOrders.length
          ),
          customerGrowth: calculateGrowth(
            currentCustomers.length,
            previousCustomers.length
          ),
        },
        revenueAnalytics,
        orderAnalytics,
        topProducts,
        customerAnalytics: {
          newCustomers,
          returningCustomers,
        },
      },
    });
  } catch (error) {
    console.error("Admin Analytics Error:", error);

    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch analytics",
    });
  }
});



// ============================================
// GET /api/admin/settings
// Get Admin Settings
// ============================================

router.get(
  "/settings",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const db = getDB();

      const settings = await db.collection("settings").findOne({
        type: "general",
      });

      const defaultSettings = {
        siteName: "GreenBasket",
        tagline: "Fresh Groceries, Delivered to Your Door",
        description:
          "Your trusted online grocery marketplace for fresh and quality products.",
        supportEmail: "support@greenbasket.com",
        supportPhone: "+880 1700-000000",
        currency: "BDT",
        storeCommission: "5",
        minimumOrder: "200",
        defaultDeliveryCharge: "50",
        freeDeliveryThreshold: "1000",
        estimatedDelivery: "30-60",
        maintenanceMode: false,
        emailNotifications: true,
        orderNotifications: true,
        newCustomerRegistration: true,
      };

      return res.status(200).json({
        success: true,
        message: "Settings retrieved successfully",
        data: {
          settings: {
            ...defaultSettings,
            ...(settings?.values || {}),
          },
        },
      });
    } catch (error) {
      console.error("Admin Get Settings Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to retrieve settings",
      });
    }
  }
);



// ============================================
// PUT /api/admin/settings
// Update Admin Settings
// ============================================

router.put(
  "/settings",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const db = getDB();

      const body = req.body || {};

      const allowedFields = [
        "siteName",
        "tagline",
        "description",
        "supportEmail",
        "supportPhone",
        "currency",
        "storeCommission",
        "minimumOrder",
        "defaultDeliveryCharge",
        "freeDeliveryThreshold",
        "estimatedDelivery",
        "maintenanceMode",
        "emailNotifications",
        "orderNotifications",
        "newCustomerRegistration",
      ];

      const settings = {};

      for (const field of allowedFields) {
        if (body[field] !== undefined) {
          settings[field] = body[field];
        }
      }

      if (Object.keys(settings).length === 0) {
        return res.status(400).json({
          success: false,
          message: "No settings provided for update",
        });
      }

      // Validate text fields
      const textFields = [
        "siteName",
        "tagline",
        "description",
        "supportEmail",
        "supportPhone",
      ];

      for (const field of textFields) {
        if (settings[field] !== undefined) {
          if (
            typeof settings[field] !== "string" ||
            !settings[field].trim()
          ) {
            return res.status(400).json({
              success: false,
              message: `${field} must be a valid text value`,
            });
          }

          settings[field] = settings[field].trim();
        }
      }

      // Validate Email
      if (
        settings.supportEmail &&
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
          settings.supportEmail
        )
      ) {
        return res.status(400).json({
          success: false,
          message: "Please provide a valid support email",
        });
      }

      // Validate Currency
      if (
        settings.currency !== undefined &&
        !["BDT", "USD", "EUR"].includes(settings.currency)
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid currency",
        });
      }

      // Validate Numeric Settings
      const numericFields = [
        "storeCommission",
        "minimumOrder",
        "defaultDeliveryCharge",
        "freeDeliveryThreshold",
      ];

      for (const field of numericFields) {
        if (settings[field] !== undefined) {
          const value = Number(settings[field]);

          if (!Number.isFinite(value) || value < 0) {
            return res.status(400).json({
              success: false,
              message: `${field} must be a valid non-negative number`,
            });
          }

          if (field === "storeCommission" && value > 100) {
            return res.status(400).json({
              success: false,
              message: "Store commission cannot exceed 100%",
            });
          }

          settings[field] = String(value);
        }
      }

      // Validate Delivery Time
      const allowedDeliveryTimes = [
        "15-30",
        "30-60",
        "60-90",
        "1-2",
        "1-2-days",
      ];

      if (
        settings.estimatedDelivery !== undefined &&
        !allowedDeliveryTimes.includes(settings.estimatedDelivery)
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid estimated delivery time",
        });
      }

      // Validate Boolean Settings
      const booleanFields = [
        "maintenanceMode",
        "emailNotifications",
        "orderNotifications",
        "newCustomerRegistration",
      ];

      for (const field of booleanFields) {
        if (
          settings[field] !== undefined &&
          typeof settings[field] !== "boolean"
        ) {
          return res.status(400).json({
            success: false,
            message: `${field} must be true or false`,
          });
        }
      }

      const now = new Date();

      // Update only provided settings without removing existing values
      const valuesUpdate = Object.fromEntries(
        Object.entries(settings).map(([key, value]) => [
          `values.${key}`,
          value,
        ])
      );

      await db.collection("settings").updateOne(
        { type: "general" },
        {
          $set: {
            ...valuesUpdate,
            updatedAt: now,
          },
          $setOnInsert: {
            type: "general",
            createdAt: now,
          },
        },
        { upsert: true }
      );

      const updatedSettings = await db.collection("settings").findOne({
        type: "general",
      });

      return res.status(200).json({
        success: true,
        message: "Settings updated successfully",
        data: {
          settings: updatedSettings.values,
          updatedAt: updatedSettings.updatedAt,
        },
      });
    } catch (error) {
      console.error("Admin Update Settings Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to update settings",
      });
    }
  }
);
export { router as adminRouter };
