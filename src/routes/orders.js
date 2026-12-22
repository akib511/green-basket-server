import express from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/database.js";
import { requireAuth } from "../middleware/auth.js";
import { createNotification, getNotificationSettings, notifyAdmins } from "./notifications.js";

const router = express.Router();

const allowedRoles = ["customer", "manager"];

const managerStatusTransitions = {
  pending: ["confirmed"],
  confirmed: ["processing"],
  processing: ["shipped"],
  shipped: ["delivered"],
};

// Create customer order notification
async function createOrderNotification({
  db,
  userId,
  orderId,
  orderNumber,
  status,
}) {
  const notificationMessages = {
    pending: {
      title: "Order Placed Successfully",
      message: `Your order #${orderNumber} has been placed successfully.`,
      category: "order_placed",
    },
    confirmed: {
      title: "Order Confirmed",
      message: `Your order #${orderNumber} has been confirmed.`,
      category: "order_confirmed",
    },
    processing: {
      title: "Order Processing",
      message: `Your order #${orderNumber} is now being processed.`,
      category: "order_processing",
    },
    shipped: {
      title: "Order Shipped",
      message: `Your order #${orderNumber} is on the way.`,
      category: "order_shipped",
    },
    delivered: {
      title: "Order Delivered",
      message: `Your order #${orderNumber} has been delivered successfully.`,
      category: "order_delivered",
    },
    cancelled: {
      title: "Order Cancelled",
      message: `Your order #${orderNumber} has been cancelled.`,
      category: "order_cancelled",
    },
  };

  const notification = notificationMessages[status];

  if (!notification) return;

  try {
    await db.collection("notifications").insertOne({
      userId,
      title: notification.title,
      message: notification.message,
      type: "order",
      category: notification.category,
      relatedId: String(orderId),
      link: `/customer/orders?highlight=${String(orderId)}`,
      isRead: false,
      createdAt: new Date(),
    });
  } catch (error) {
    console.error("Create Order Notification Error:", error.message);
  }
}

function checkRole(req, res) {
  if (!allowedRoles.includes(req.user?.role)) {
    res.status(403).json({
      success: false,
      message: "You are not allowed to access orders",
    });

    return false;
  }

  return true;
}

function calculateOrderTotal(items) {
  return items.reduce(
    (total, item) => total + item.price * item.quantity,
    0
  );
}

function generateOrderNumber() {
  const timestamp = Date.now().toString().slice(-8);
  const random = Math.floor(1000 + Math.random() * 9000);

  return `GB-${timestamp}-${random}`;
}

async function getManagerOrderFilter(db, managerId) {
  const store = await db.collection("stores").findOne({
    managerId,
  });

  const conditions = [{ managerId }];

  if (store) {
    conditions.push({
      managerId: { $exists: false },
      storeId: store._id,
    });

    conditions.push({
      managerId: { $exists: false },
      storeId: store._id.toString(),
    });
  }

  return {
    $or: conditions,
  };
}

// POST /api/orders
// Create orders from cart
router.post("/", requireAuth, async (req, res) => {
  const db = getDB();
  const cartCollection = db.collection("carts");
  const productCollection = db.collection("products");
  const orderCollection = db.collection("orders");

  const reservedProducts = [];
  const createdOrderIds = [];

  try {
    if (req.user.role !== "customer") {
  return res.status(403).json({
    success: false,
    message: "Only customers can place orders.",
  });
}

    const { deliveryInfo } = req.body;

    if (
      !deliveryInfo ||
      typeof deliveryInfo !== "object" ||
      !deliveryInfo.name?.trim() ||
      !deliveryInfo.phone?.trim() ||
      !deliveryInfo.address?.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: "Name, phone and delivery address are required",
      });
    }

    const cart = await cartCollection.findOne({
      userId: req.user.id,
    });

    if (!cart?.items?.length) {
      return res.status(400).json({
        success: false,
        message: "Your cart is empty",
      });
    }

    const productIds = cart.items.map((item) => {
      if (!ObjectId.isValid(item.productId)) {
        throw new Error("Invalid product found in cart");
      }

      return new ObjectId(item.productId);
    });

    const products = await productCollection
      .find({
        _id: { $in: productIds },
      })
      .toArray();

    const productMap = new Map(
      products.map((product) => [
        product._id.toString(),
        product,
      ])
    );

    const groupedOrders = new Map();

    for (const cartItem of cart.items) {
      const product = productMap.get(cartItem.productId);

      if (
        !product ||
        product.status !== "available" ||
        !Number.isInteger(cartItem.quantity) ||
        cartItem.quantity < 1
      ) {
        throw new Error(
          `${cartItem.productName || "A product"} is unavailable`
        );
      }

      if (
        req.user.role === "manager" &&
        String(product.managerId) === req.user.id
      ) {
        throw new Error(
          "You cannot purchase products from your own store"
        );
      }

      if (product.stock < cartItem.quantity) {
        throw new Error(
          `Insufficient stock for ${product.name}`
        );
      }

      const price = Number(
        product.discountPrice ?? product.price
      );

      const storeKey = String(product.storeId);

      const orderItem = {
        productId: product._id.toString(),
        productName: product.name,
        imageUrl: product.imageUrl || product.image || "",
        storeId: product.storeId,
        storeName: product.storeName,
        managerId: product.managerId,
        categoryId: product.categoryId,
        price,
        originalPrice: product.price,
        unit: product.unit,
        quantity: cartItem.quantity,
        subtotal: price * cartItem.quantity,
      };

      if (!groupedOrders.has(storeKey)) {
        groupedOrders.set(storeKey, {
          storeId: product.storeId,
          storeName: product.storeName,
          managerId: product.managerId,
          items: [],
        });
      }

      groupedOrders.get(storeKey).items.push(orderItem);
    }

    // Reserve stock
    for (const cartItem of cart.items) {
      const productId = new ObjectId(cartItem.productId);

      const result = await productCollection.updateOne(
        {
          _id: productId,
          status: "available",
          stock: { $gte: cartItem.quantity },
        },
        {
          $inc: {
            stock: -cartItem.quantity,
          },
          $set: {
            updatedAt: new Date(),
          },
        }
      );

      if (result.modifiedCount !== 1) {
        throw new Error(
          `${cartItem.productName} is no longer available`
        );
      }

      reservedProducts.push({
        productId,
        quantity: cartItem.quantity,
      });
    }

    // Low stock notifications for managers (threshold <= 5)
    for (const reserved of reservedProducts) {
      const product = products.find((p) => p._id.toString() === reserved.productId.toString());
      if (!product?.managerId) continue;
      const newStock = Number(product.stock) - Number(reserved.quantity);
      if (newStock <= 5) {
        await createNotification(db, {
          userId: product.managerId,
          title: newStock <= 0 ? "Product Out of Stock" : "Low Stock Alert",
          message:
            newStock <= 0
              ? `${product.name} is now out of stock.`
              : `${product.name} stock is low (${newStock} left).`,
          type: "stock",
          category: "manager_low_stock",
          relatedId: product._id,
          link: `/manager/products?highlight=${String(product._id)}`,
          dedupeKey: `manager_low_stock:${String(product._id)}:${newStock}`,
        });
      }
    }

    const settings = await getNotificationSettings(db);
    const now = new Date();
    const createdOrders = [];

    // Create separate orders for each store
    for (const group of groupedOrders.values()) {
      const totalAmount = calculateOrderTotal(group.items);

      const order = {
        orderNumber: generateOrderNumber(),

        userId: req.user.id,
        customerName: deliveryInfo.name.trim(),
        customerPhone: deliveryInfo.phone.trim(),

        deliveryInfo: {
          name: deliveryInfo.name.trim(),
          phone: deliveryInfo.phone.trim(),
          address: deliveryInfo.address.trim(),
          city: deliveryInfo.city?.trim() || "",
          area: deliveryInfo.area?.trim() || "",
          instructions: deliveryInfo.instructions?.trim() || "",
        },

        storeId: group.storeId,
        storeName: group.storeName,
        managerId: group.managerId,

        items: group.items,

        subtotal: totalAmount,
        deliveryCharge: 0,
        totalAmount,

        orderStatus: "pending",
        paymentStatus: "unpaid",
        paymentMethod: "pending",

        statusHistory: [
          {
            status: "pending",
            updatedAt: now,
            updatedBy: req.user.id,
          },
        ],

        createdAt: now,
        updatedAt: now,
      };

      const result = await orderCollection.insertOne(order);

      createdOrderIds.push(result.insertedId);

      const createdOrder = {
        ...order,
        _id: result.insertedId,
      };

      createdOrders.push(createdOrder);

      if (settings.orderNotifications !== false) {
        // Notify customer when order is placed
        await createOrderNotification({
          db,
          userId: req.user.id,
          orderId: result.insertedId,
          orderNumber: order.orderNumber,
          status: "pending",
        });

        // Notify store manager about new order
        if (group.managerId) {
          await createNotification(db, {
            userId: group.managerId,
            title: "New Order Received",
            message: `New order #${order.orderNumber} was placed for ${group.storeName}.`,
            type: "order",
            category: "manager_new_order",
            relatedId: result.insertedId,
            link: `/manager/orders?highlight=${String(result.insertedId)}`,
            dedupeKey: `manager_new_order:${String(result.insertedId)}`,
          });
        }

        // Notify admins about new order
        await notifyAdmins(db, {
          title: "New Order Placed",
          message: `Order #${order.orderNumber} was placed by ${order.customerName || "a customer"} (${group.storeName}).`,
          type: "order",
          category: "admin_new_order",
          relatedId: result.insertedId,
          link: `/admin/dashboard/orders?highlight=${String(result.insertedId)}`,
          dedupeKey: `admin_new_order:${String(result.insertedId)}`,
        });
      }
    }

    // Clear customer cart
    await cartCollection.updateOne(
      {
        userId: req.user.id,
      },
      {
        $set: {
          items: [],
          updatedAt: now,
        },
      }
    );

    return res.status(201).json({
      success: true,
      message: "Order placed successfully",
      data: {
        orders: createdOrders,
        totalOrders: createdOrders.length,
        totalAmount: createdOrders.reduce(
          (total, order) => total + order.totalAmount,
          0
        ),
      },
    });
  } catch (error) {
    console.error("Create Order Error:", error.message);

    // Restore reserved stock
    if (reservedProducts.length > 0) {
      await Promise.all(
        reservedProducts.map(({ productId, quantity }) =>
          productCollection.updateOne(
            { _id: productId },
            {
              $inc: { stock: quantity },
            }
          )
        )
      );
    }

    // Remove partially created orders
    if (createdOrderIds.length > 0) {
      await orderCollection.deleteMany({
        _id: { $in: createdOrderIds },
      });

      await db.collection("notifications").deleteMany({
        relatedId: {
          $in: createdOrderIds.map((id) => id.toString()),
        },
        category: "order_placed",
      });
    }

    return res.status(400).json({
      success: false,
      message: error.message || "Failed to place order",
    });
  }
});

// GET /api/orders
// Customer orders
router.get("/", requireAuth, async (req, res) => {
  try {
    if (!checkRole(req, res)) return;

    const orders = await getDB()
      .collection("orders")
      .find({
        userId: req.user.id,
      })
      .sort({ createdAt: -1 })
      .toArray();

    return res.status(200).json({
      success: true,
      message: "Orders retrieved successfully",
      data: orders,
    });
  } catch (error) {
    console.error("Get Orders Error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve orders",
    });
  }
});

// GET /api/orders/manager
// Get paid orders belonging to this manager
router.get("/manager", requireAuth, async (req, res) => {
  try {
    if (req.user.role !== "manager") {
      return res.status(403).json({
        success: false,
        message: "Only managers can access this endpoint",
      });
    }

    const db = getDB();

    const managerFilter = await getManagerOrderFilter(
      db,
      req.user.id
    );

    const orders = await db.collection("orders")
      .find({
        ...managerFilter,
        paymentStatus: "paid",
      })
      .sort({ createdAt: -1 })
      .toArray();

    return res.status(200).json({
      success: true,
      message: "Manager orders retrieved successfully",
      data: orders,
      totalOrders: orders.length,
    });
  } catch (error) {
    console.error("Manager Orders Error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve manager orders",
    });
  }
});

// GET /api/orders/manager/stats
// Manager order statistics
router.get("/manager/stats", requireAuth, async (req, res) => {
  try {
    if (req.user.role !== "manager") {
      return res.status(403).json({
        success: false,
        message: "Only managers can access statistics",
      });
    }

    const db = getDB();

    const managerFilter = await getManagerOrderFilter(
      db,
      req.user.id
    );

    const orders = await db.collection("orders")
      .find({
        ...managerFilter,
        paymentStatus: "paid",
      })
      .toArray();

    const stats = {
      totalOrders: orders.length,
      pendingOrders: 0,
      confirmedOrders: 0,
      processingOrders: 0,
      shippedOrders: 0,
      deliveredOrders: 0,
      totalSales: 0,
      pendingAmount: 0,
    };

    for (const order of orders) {
      stats.totalSales += Number(order.totalAmount || 0);

      if (order.orderStatus === "pending") {
        stats.pendingOrders += 1;
        stats.pendingAmount += Number(order.totalAmount || 0);
      }

      if (order.orderStatus === "confirmed") {
        stats.confirmedOrders += 1;
      }

      if (order.orderStatus === "processing") {
        stats.processingOrders += 1;
      }

      if (order.orderStatus === "shipped") {
        stats.shippedOrders += 1;
      }

      if (order.orderStatus === "delivered") {
        stats.deliveredOrders += 1;
      }
    }

    return res.status(200).json({
      success: true,
      message: "Manager order statistics retrieved successfully",
      data: stats,
    });
  } catch (error) {
    console.error("Manager Order Stats Error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve manager statistics",
    });
  }
});

// GET /api/orders/:id
// Single order details
router.get("/:id", requireAuth, async (req, res) => {
  try {
    if (!checkRole(req, res)) return;

    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid order ID",
      });
    }

    const order = await getDB().collection("orders").findOne({
      _id: new ObjectId(id),
    });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    const isCustomer = order.userId === req.user.id;

    const isManager =
      req.user.role === "manager" &&
      String(order.managerId) === req.user.id;

    if (!isCustomer && !isManager) {
      return res.status(403).json({
        success: false,
        message: "You cannot access this order",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Order retrieved successfully",
      data: order,
    });
  } catch (error) {
    console.error("Order Details Error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve order",
    });
  }
});

// PATCH /api/orders/:id/cancel
// Customer cancels pending order
router.patch("/:id/cancel", requireAuth, async (req, res) => {
  try {
    if (req.user.role !== "customer") {
  return res.status(403).json({
    success: false,
    message: "Only customers can cancel orders.",
  });
}

    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid order ID",
      });
    }

    const db = getDB();
    const orderCollection = db.collection("orders");

    const order = await orderCollection.findOne({
      _id: new ObjectId(req.params.id),
      userId: req.user.id,
    });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    if (
      order.orderStatus !== "pending" ||
      order.paymentStatus === "paid"
    ) {
      return res.status(400).json({
        success: false,
        message: "This order can no longer be cancelled here",
      });
    }

    const result = await orderCollection.updateOne(
      {
        _id: order._id,
        userId: req.user.id,
        orderStatus: "pending",
        paymentStatus: { $ne: "paid" },
      },
      {
        $set: {
          orderStatus: "cancelled",
          updatedAt: new Date(),
        },
      }
    );

    if (result.modifiedCount !== 1) {
      return res.status(409).json({
        success: false,
        message: "Order status has already changed",
      });
    }

    // Restore product stock
    await Promise.all(
      order.items.map((item) =>
        db.collection("products").updateOne(
          {
            _id: new ObjectId(item.productId),
          },
          {
            $inc: {
              stock: item.quantity,
            },
          }
        )
      )
    );

    // Notify customer about cancellation
    await createOrderNotification({
      db,
      userId: order.userId,
      orderId: order._id,
      orderNumber: order.orderNumber,
      status: "cancelled",
    });

    // Notify manager about cancellation
    if (order.managerId) {
      await createNotification(db, {
        userId: order.managerId,
        title: "Order Cancelled",
        message: `Customer cancelled order #${order.orderNumber}.`,
        type: "order",
        category: "manager_order_cancelled",
        relatedId: order._id,
        link: `/manager/orders?highlight=${String(order._id)}`,
        dedupeKey: `manager_order_cancelled:${String(order._id)}`,
      });
    }

    return res.status(200).json({
      success: true,
      message: "Order cancelled successfully",
    });
  } catch (error) {
    console.error("Cancel Order Error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to cancel order",
    });
  }
});

// PATCH /api/orders/manager/:id/status
// Manager updates own store order
router.patch(
  "/manager/:id/status",
  requireAuth,
  async (req, res) => {
    try {
      if (req.user.role !== "manager") {
        return res.status(403).json({
          success: false,
          message: "Only managers can update order status",
        });
      }

      const { id } = req.params;
      const { orderStatus } = req.body;

      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid order ID",
        });
      }

      const db = getDB();

      const managerFilter = await getManagerOrderFilter(
        db,
        req.user.id
      );

      const orderCollection = db.collection("orders");

      const order = await orderCollection.findOne({
        _id: new ObjectId(id),
        ...managerFilter,
        paymentStatus: "paid",
      });

      if (!order) {
        return res.status(404).json({
          success: false,
          message: "Paid order not found in your store",
        });
      }

      const allowedNextStatuses =
        managerStatusTransitions[order.orderStatus] || [];

      if (!allowedNextStatuses.includes(orderStatus)) {
        return res.status(400).json({
          success: false,
          message: `Invalid status transition from ${order.orderStatus} to ${orderStatus}`,
          allowedNextStatuses,
        });
      }

      const now = new Date();

      const result = await orderCollection.updateOne(
        {
          _id: order._id,
          ...managerFilter,
          paymentStatus: "paid",
          orderStatus: order.orderStatus,
        },
        {
          $set: {
            orderStatus,
            updatedAt: now,
          },
          $push: {
            statusHistory: {
              status: orderStatus,
              updatedAt: now,
              updatedBy: req.user.id,
            },
          },
        }
      );

      if (result.modifiedCount !== 1) {
        return res.status(409).json({
          success: false,
          message: "Order status changed. Please refresh and try again.",
        });
      }

      // Notify customer about order status update
      await createOrderNotification({
        db,
        userId: order.userId,
        orderId: order._id,
        orderNumber: order.orderNumber,
        status: orderStatus,
      });

      return res.status(200).json({
        success: true,
        message: `Order successfully marked as ${orderStatus}`,
        data: {
          orderId: id,
          previousStatus: order.orderStatus,
          orderStatus,
          updatedAt: now,
        },
      });
    } catch (error) {
      console.error("Update Order Status Error:", error.message);

      return res.status(500).json({
        success: false,
        message: "Failed to update order status",
      });
    }
  }
);

export { router as ordersRouter };