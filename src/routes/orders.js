import express from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/database.js";
import { requireAuth } from "../middleware/auth.js";

const router = express.Router();

const allowedRoles = ["customer", "manager"];

const orderStatuses = [
  "confirmed",
  "processing",
  "shipped",
  "delivered",
  "cancelled",
];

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
  const date = new Date();
  const timestamp = date.getTime().toString().slice(-8);
  const random = Math.floor(1000 + Math.random() * 9000);

  return `GB-${timestamp}-${random}`;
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
    if (!checkRole(req, res)) return;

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

    // Validate cart product IDs
    const productIds = cart.items.map((item) => {
      if (!ObjectId.isValid(item.productId)) {
        throw new Error("Invalid product found in cart");
      }

      return new ObjectId(item.productId);
    });

    // Fetch all products in one query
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

      const storeKey = String(product.storeId);

      const orderItem = {
        productId: product._id.toString(),
        productName: product.name,
        imageUrl: product.imageUrl || product.image || "",
        storeId: product.storeId,
        storeName: product.storeName,
        managerId: product.managerId,
        categoryId: product.categoryId,
        price: product.discountPrice ?? product.price,
        originalPrice: product.price,
        unit: product.unit,
        quantity: cartItem.quantity,
        subtotal:
          (product.discountPrice ?? product.price) *
          cartItem.quantity,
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

    // Reserve stock atomically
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
          `${cartItem.productName} is no longer available in the requested quantity`
        );
      }

      reservedProducts.push({
        productId,
        quantity: cartItem.quantity,
      });
    }

    const now = new Date();
    const createdOrders = [];

    // Create one order for each store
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

        createdAt: now,
        updatedAt: now,
      };

      const result = await orderCollection.insertOne(order);

      createdOrderIds.push(result.insertedId);

      createdOrders.push({
        ...order,
        _id: result.insertedId,
      });
    }

    // Clear cart after successful order creation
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

    // Roll back reserved stock if order creation fails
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
    }

    return res.status(400).json({
      success: false,
      message: error.message || "Failed to place order",
    });
  }
});

// GET /api/orders
// Get logged-in customer's orders
router.get("/", requireAuth, async (req, res) => {
  try {
    if (!checkRole(req, res)) return;

    const db = getDB();

    const orders = await db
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
// Get manager's store orders
router.get("/manager", requireAuth, async (req, res) => {
  try {
    if (req.user.role !== "manager") {
      return res.status(403).json({
        success: false,
        message: "Only managers can access this endpoint",
      });
    }

    const db = getDB();

    const store = await db.collection("stores").findOne({
      managerId: req.user.id,
    });

    if (!store) {
      return res.status(404).json({
        success: false,
        message: "Store not found",
      });
    }

    const orders = await db
      .collection("orders")
      .find({
        storeId: store._id,
      })
      .sort({ createdAt: -1 })
      .toArray();

    return res.status(200).json({
      success: true,
      message: "Store orders retrieved successfully",
      data: orders,
    });
  } catch (error) {
    console.error("Manager Orders Error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve store orders",
    });
  }
});

// GET /api/orders/:id
// Get single order details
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
    if (!checkRole(req, res)) return;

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

    if (order.orderStatus !== "pending") {
      return res.status(400).json({
        success: false,
        message: "Only pending orders can be cancelled",
      });
    }

    const result = await orderCollection.updateOne(
      {
        _id: order._id,
        userId: req.user.id,
        orderStatus: "pending",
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
// Manager updates order status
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

      if (!orderStatuses.includes(orderStatus)) {
        return res.status(400).json({
          success: false,
          message: "Invalid order status",
        });
      }

      if (orderStatus === "cancelled") {
        return res.status(400).json({
          success: false,
          message: "Managers cannot cancel orders through this endpoint",
        });
      }

      const db = getDB();

      const store = await db.collection("stores").findOne({
        managerId: req.user.id,
      });

      if (!store) {
        return res.status(404).json({
          success: false,
          message: "Store not found",
        });
      }

      const result = await db.collection("orders").updateOne(
        {
          _id: new ObjectId(id),
          storeId: store._id,
          orderStatus: {
            $in: ["pending", "confirmed", "processing", "shipped"],
          },
        },
        {
          $set: {
            orderStatus,
            updatedAt: new Date(),
          },
        }
      );

      if (result.matchedCount === 0) {
        return res.status(404).json({
          success: false,
          message: "Order not found or cannot be updated",
        });
      }

      return res.status(200).json({
        success: true,
        message: "Order status updated successfully",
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