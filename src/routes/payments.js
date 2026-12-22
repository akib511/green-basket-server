import express from "express";
import Stripe from "stripe";
import { ObjectId } from "mongodb";
import { getDB } from "../config/database.js";
import { requireAuth } from "../middleware/auth.js";
import {
  createNotification,
  getNotificationSettings,
  notifyAdmins,
} from "./notifications.js";

const router = express.Router();

const getStripe = () => {
  if (!process.env.STRIPE_SECRET_KEY) {
    throw new Error("Stripe secret key is not configured");
  }

  return new Stripe(process.env.STRIPE_SECRET_KEY);
};

const generateOrderNumber = () => {
  const timestamp = Date.now().toString().slice(-8);
  const random = Math.floor(1000 + Math.random() * 9000);

  return `GB-${timestamp}-${random}`;
};

const parseOrderIds = (value) => {
  let orderIds = [];

  try {
    orderIds = JSON.parse(value || "[]");
  } catch {
    return [];
  }

  if (!Array.isArray(orderIds)) return [];

  return orderIds
    .filter((id) => ObjectId.isValid(id))
    .map((id) => new ObjectId(id));
};

// Create payment notification without duplicates
const createPaymentNotification = async ({
  db,
  userId,
  orderId,
  orderNumber,
  status,
  paymentReference,
}) => {
  const notificationMessages = {
    success: {
      title: "Payment Successful",
      message: `Your payment for order #${orderNumber} was successful.`,
      category: "payment_success",
    },
    failed: {
      title: "Payment Failed",
      message: `Your payment for order #${orderNumber} could not be completed. Please try again.`,
      category: "payment_failed",
    },
    expired: {
      title: "Payment Expired",
      message: `Your payment session for order #${orderNumber} has expired.`,
      category: "payment_expired",
    },
  };

  const notification = notificationMessages[status];

  if (!notification) return;

  try {
    const dedupeKey = `${notification.category}:${paymentReference}:${orderId}`;

    await db.collection("notifications").updateOne(
      { dedupeKey },
      {
        $setOnInsert: {
          userId,
          title: notification.title,
          message: notification.message,
          type: "payment",
          category: notification.category,
          relatedId: String(orderId),
          dedupeKey,
          link: `/customer/orders?highlight=${String(orderId)}`,
          isRead: false,
          createdAt: new Date(),
        },
      },
      { upsert: true }
    );
  } catch (error) {
    console.error("Create Payment Notification Error:", error.message);
  }
};

const notifyPaymentIssue = async ({ db, order, status, reference }) => {
  if (!order || (status !== "failed" && status !== "expired")) return;

  const settings = await getNotificationSettings(db);

  if (settings.orderNotifications === false) return;

  const label = status === "failed" ? "Failed" : "Expired";

  if (order.managerId) {
    await createNotification(db, {
      userId: order.managerId,
      title: `Payment ${label}`,
      message: `Payment for order #${order.orderNumber} ${
        status === "failed" ? "failed" : "expired"
      }.`,
      type: "payment",
      category: `manager_payment_${status}`,
      relatedId: order._id,
      link: `/manager/orders?highlight=${String(order._id)}`,
      dedupeKey: `manager_payment_${status}:${String(order._id)}:${reference}`,
    });
  }

  await notifyAdmins(db, {
    title: `Transaction ${label}`,
    message: `Payment for order #${order.orderNumber} ${
      status === "failed" ? "failed" : "expired"
    }.`,
    type: "payment",
    category: `admin_payment_${status}`,
    relatedId: order._id,
    link: `/admin/dashboard/transactions?highlight=${String(order._id)}`,
    dedupeKey: `admin_payment_${status}:${String(order._id)}:${reference}`,
  });
};

const markOrdersPaidAndClearCart = async ({
  db,
  userId,
  orderIds,
  session,
  clearCart = true,
}) => {
  const orderCollection = db.collection("orders");
  const cartCollection = db.collection("carts");

  if (!userId || !Array.isArray(orderIds) || orderIds.length === 0) {
    return { updated: 0, cartUpdated: 0, paidOrders: [] };
  }

  const validOrderIds = orderIds
    .filter((id) => ObjectId.isValid(id?.toString?.() || String(id)))
    .map((id) => new ObjectId(id.toString()));

  if (validOrderIds.length === 0) {
    return { updated: 0, cartUpdated: 0, paidOrders: [] };
  }

  const result = await orderCollection.updateMany(
    {
      _id: { $in: validOrderIds },
      userId,
      paymentStatus: "unpaid",
    },
    {
      $set: {
        paymentStatus: "paid",
        paymentMethod: "stripe",
        orderStatus: "pending",
        stripeSessionId: session.id,
        stripePaymentIntentId:
          typeof session.payment_intent === "string"
            ? session.payment_intent
            : session.payment_intent?.id || "",
        paidAt: new Date(),
        updatedAt: new Date(),
      },
    }
  );

  const paidOrders = await orderCollection
    .find({
      _id: { $in: validOrderIds },
      userId,
      paymentStatus: "paid",
    })
    .toArray();

  const settings = await getNotificationSettings(db);

  for (const order of paidOrders) {
    await createPaymentNotification({
      db,
      userId,
      orderId: order._id,
      orderNumber: order.orderNumber,
      status: "success",
      paymentReference: session.id,
    });

    if (order.managerId) {
      await createNotification(db, {
        userId: order.managerId,
        title: "Payment Received",
        message: `Payment received for order #${order.orderNumber}.`,
        type: "payment",
        category: "manager_payment_received",
        relatedId: order._id,
        link: `/manager/orders?highlight=${String(order._id)}`,
        dedupeKey: `manager_payment_received:${String(order._id)}:${session.id}`,
      });
    }

    if (settings.orderNotifications !== false) {
      await notifyAdmins(db, {
        title: "Successful Transaction",
        message: `Payment received for order #${order.orderNumber} (${Number(
          order.totalAmount || 0
        ).toLocaleString("en-BD")} BDT).`,
        type: "payment",
        category: "admin_payment_success",
        relatedId: order._id,
        link: `/admin/dashboard/transactions?highlight=${String(order._id)}`,
        dedupeKey: `admin_payment_success:${String(order._id)}:${session.id}`,
      });
    }
  }

  const purchasedProductIds = [
    ...new Set(
      paidOrders.flatMap((order) =>
        (order.items || []).map((item) => String(item.productId))
      )
    ),
  ];

  let cartUpdated = 0;

  if (clearCart && purchasedProductIds.length > 0) {
    const cartResult = await cartCollection.updateOne(
      { userId },
      {
        $pull: {
          items: {
            productId: { $in: purchasedProductIds },
          },
        },
        $set: { updatedAt: new Date() },
      }
    );

    cartUpdated = cartResult.modifiedCount || 0;
  }

  return {
    updated: result.modifiedCount || 0,
    cartUpdated,
    paidOrders,
  };
};

// POST /api/payments/create-checkout-session
router.post("/create-checkout-session", requireAuth, async (req, res) => {
  const reservedProducts = [];
  const createdOrderIds = [];

  let stripeSessionId = null;
  let stripeSession = null;

  try {
    if (req.user?.role !== "customer") {
      return res.status(403).json({
        success: false,
        message: "Only customers can purchase products.",
      });
    }

    const { deliveryInfo, items: requestedItems } = req.body;

    if (
      !deliveryInfo ||
      typeof deliveryInfo !== "object" ||
      Array.isArray(deliveryInfo) ||
      typeof deliveryInfo.name !== "string" ||
      !deliveryInfo.name.trim() ||
      typeof deliveryInfo.phone !== "string" ||
      !deliveryInfo.phone.trim() ||
      typeof deliveryInfo.address !== "string" ||
      !deliveryInfo.address.trim() ||
      (deliveryInfo.city != null && typeof deliveryInfo.city !== "string") ||
      (deliveryInfo.area != null && typeof deliveryInfo.area !== "string") ||
      (deliveryInfo.instructions != null &&
        typeof deliveryInfo.instructions !== "string")
    ) {
      return res.status(400).json({
        success: false,
        message: "Name, phone and delivery address are required",
      });
    }

    const db = getDB();
    const cartCollection = db.collection("carts");
    const productCollection = db.collection("products");
    const orderCollection = db.collection("orders");

    let checkoutItems = [];

    if (Array.isArray(requestedItems) && requestedItems.length > 0) {
      checkoutItems = requestedItems.map((it) => ({
        productId: String(it?.productId || ""),
        quantity: Number(it?.quantity || 0),
      }));
    } else {
      const cart = await cartCollection.findOne({
        userId: req.user.id,
      });

      if (!cart?.items?.length) {
        return res.status(400).json({
          success: false,
          message: "Your cart is empty",
        });
      }

      checkoutItems = cart.items.map((item) => ({
        productId: String(item.productId),
        quantity: Number(item.quantity),
        productName: item.productName,
      }));
    }

    if (!checkoutItems.length) {
      return res.status(400).json({
        success: false,
        message: "No items selected for checkout",
      });
    }

    // Validate and combine duplicate products
    const combinedItems = new Map();

    for (const item of checkoutItems) {
      if (!ObjectId.isValid(item.productId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid product in checkout",
        });
      }

      if (!Number.isSafeInteger(item.quantity) || item.quantity < 1) {
        return res.status(400).json({
          success: false,
          message: "Quantity must be a positive integer",
        });
      }

      const existing = combinedItems.get(item.productId);

      const totalQuantity = (existing?.quantity || 0) + item.quantity;

      if (!Number.isSafeInteger(totalQuantity)) {
        return res.status(400).json({
          success: false,
          message: "Invalid total product quantity",
        });
      }

      combinedItems.set(item.productId, {
        productId: item.productId,
        quantity: totalQuantity,
        productName: item.productName || existing?.productName,
      });
    }

    checkoutItems = Array.from(combinedItems.values());

    const productIds = checkoutItems.map(
      (item) => new ObjectId(item.productId)
    );

    const products = await productCollection
      .find({
        _id: { $in: productIds },
      })
      .toArray();

    const productMap = new Map(
      products.map((product) => [product._id.toString(), product])
    );

    const groupedOrders = new Map();
    const lineItems = [];

    for (const cartItem of checkoutItems) {
      const product = productMap.get(cartItem.productId);

      if (
        !product ||
        product.status !== "available" ||
        !Number.isInteger(cartItem.quantity) ||
        cartItem.quantity < 1
      ) {
        throw new Error(
          `${cartItem.productName || product?.name || "A product"} is unavailable`
        );
      }

      if (
        req.user.role === "manager" &&
        String(product.managerId) === req.user.id
      ) {
        throw new Error("You cannot purchase products from your own store");
      }

      if (product.stock < cartItem.quantity) {
        throw new Error(`Insufficient stock for ${product.name}`);
      }

      const price = Number(product.discountPrice ?? product.price);

      if (!Number.isFinite(price) || price <= 0) {
        throw new Error(`Invalid price for ${product.name}`);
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

      lineItems.push({
        price_data: {
          currency: (process.env.PAYMENT_CURRENCY || "bdt").toLowerCase(),
          product_data: {
            name: product.name,
            description: `${product.unit || "Unit"} | ${
              product.storeName || "GreenBasket"
            }`,
          },
          unit_amount: Math.round(price * 100),
        },
        quantity: cartItem.quantity,
      });
    }

    // Reserve stock
    for (const cartItem of checkoutItems) {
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
          `${cartItem.productName || "A product"} is no longer available`
        );
      }

      reservedProducts.push({
        productId,
        quantity: cartItem.quantity,
      });
    }

    const now = new Date();

    // Create one order per store
    for (const group of groupedOrders.values()) {
      const totalAmount = group.items.reduce(
        (total, item) => total + item.subtotal,
        0
      );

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
        paymentMethod: "stripe",

        createdAt: now,
        updatedAt: now,
      };

      const result = await orderCollection.insertOne(order);

      createdOrderIds.push(result.insertedId);
    }

    const orderIds = createdOrderIds.map((id) => id.toString());

    const stripe = getStripe();

    const clientUrl = process.env.CLIENT_URL || "http://localhost:3000";

    const singleItem =
      Array.isArray(requestedItems) && requestedItems.length === 1
        ? requestedItems[0]
        : null;

    const cancelParams = new URLSearchParams({
      payment: "cancelled",
    });

    if (singleItem?.productId) {
      cancelParams.set("productId", String(singleItem.productId));
      cancelParams.set("qty", String(singleItem.quantity || 1));
    }

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
     allowed_payment_method_types: ["card"],
      line_items: lineItems,

      customer_email: req.user.email || undefined,

      metadata: {
        userId: req.user.id,
        orderIds: JSON.stringify(orderIds),
        checkoutType: singleItem ? "single" : "cart",
      },

      payment_intent_data: {
        metadata: {
          userId: req.user.id,
          orderIds: JSON.stringify(orderIds),
        },
      },

      success_url: `${clientUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}`,

      cancel_url: `${clientUrl}/checkout?${cancelParams.toString()}`,
    });

    stripeSessionId = session.id;
    stripeSession = session;

    await orderCollection.updateMany(
      {
        _id: { $in: createdOrderIds },
        userId: req.user.id,
      },
      {
        $set: {
          stripeSessionId: session.id,
          updatedAt: new Date(),
        },
      }
    );

    return res.status(201).json({
      success: true,
      message: "Stripe Checkout Session created successfully",
      data: {
        checkoutUrl: session.url,
        sessionId: session.id,
      },
    });
  } catch (error) {
    console.error("Stripe Checkout Error:", error);

    // Recovery: Stripe session already exists.
    // Return checkout URL instead of losing the customer's payment session.
    if (stripeSession?.url) {
      console.error(
        "Checkout session created, but a later operation failed:",
        error.message
      );

      return res.status(201).json({
        success: true,
        message: "Checkout session created successfully",
        data: {
          checkoutUrl: stripeSession.url,
          sessionId: stripeSession.id,
        },
      });
    }

    // Rollback only if Stripe Checkout Session was not created.
    if (!stripeSessionId) {
      const db = getDB();

      if (reservedProducts.length > 0) {
        await Promise.all(
          reservedProducts.map(({ productId, quantity }) =>
            db.collection("products").updateOne(
              { _id: productId },
              {
                $inc: {
                  stock: quantity,
                },
                $set: {
                  updatedAt: new Date(),
                },
              }
            )
          )
        );
      }

      if (createdOrderIds.length > 0) {
        await db.collection("orders").deleteMany({
          _id: { $in: createdOrderIds },
        });
      }
    }

    return res.status(400).json({
      success: false,
      message: error.message || "Unable to create payment session",
    });
  }
});

// POST /api/payments/confirm
router.post("/confirm", requireAuth, async (req, res) => {
  try {
    const { sessionId } = req.body || {};

    if (!sessionId || typeof sessionId !== "string") {
      return res.status(400).json({
        success: false,
        message: "sessionId is required",
      });
    }

    const stripe = getStripe();
    const session = await stripe.checkout.sessions.retrieve(sessionId);

    if (!session) {
      return res.status(404).json({
        success: false,
        message: "Stripe session not found",
      });
    }

    const sessionUserId = session.metadata?.userId;

    if (!sessionUserId || sessionUserId !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: "This payment session does not belong to the current user",
      });
    }

    if (session.payment_status !== "paid") {
      return res.status(200).json({
        success: false,
        message: "Payment is not completed yet",
        data: {
          paymentStatus: session.payment_status,
        },
      });
    }

    const orderIds = parseOrderIds(session.metadata?.orderIds);

    if (orderIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: "No valid order IDs found in payment session",
      });
    }

    const db = getDB();

    const { updated, cartUpdated, paidOrders } =
      await markOrdersPaidAndClearCart({
        db,
        userId: req.user.id,
        orderIds,
        session,
        clearCart: session.metadata?.checkoutType !== "single",
      });

    return res.status(200).json({
      success: true,
      message:
        updated > 0
          ? "Payment confirmed and order updated successfully"
          : "Payment already confirmed",
      data: {
        updatedOrders: updated,
        cartUpdated,
        orders: paidOrders.map((order) => ({
          _id: order._id,
          orderNumber: order.orderNumber,
          paymentStatus: order.paymentStatus,
          orderStatus: order.orderStatus,
        })),
      },
    });
  } catch (error) {
    console.error("Payment confirmation error:", error);

    return res.status(500).json({
      success: false,
      message: error.message || "Failed to confirm payment",
    });
  }
});

// Stripe Webhook Handler
export const handleStripeWebhook = async (req, res) => {
  try {
    const stripe = getStripe();
    const signature = req.headers["stripe-signature"];

    if (!process.env.STRIPE_WEBHOOK_SECRET) {
      throw new Error("Stripe webhook secret is not configured");
    }

    const event = stripe.webhooks.constructEvent(
      req.body,
      signature,
      process.env.STRIPE_WEBHOOK_SECRET
    );

    const db = getDB();
    const orderCollection = db.collection("orders");
    const productCollection = db.collection("products");

    console.log("Stripe Webhook Event:", event.type);

    // Payment successful
    if (
      event.type === "checkout.session.completed" ||
      event.type === "checkout.session.async_payment_succeeded"
    ) {
      const session = event.data.object;

      if (session.payment_status !== "paid") {
        return res.status(200).json({
          received: true,
          message: "Payment is not completed yet",
        });
      }

      const userId = session.metadata?.userId;
      const orderIds = parseOrderIds(session.metadata?.orderIds);

      if (!userId || orderIds.length === 0) {
        return res.status(400).json({
          success: false,
          message: "Order information missing from Stripe session",
        });
      }

      const { updated, cartUpdated } = await markOrdersPaidAndClearCart({
        db,
        userId,
        orderIds,
        session,
        clearCart: session.metadata?.checkoutType !== "single",
      });

      console.log("Orders marked as paid:", updated);
      console.log("Purchased cart items removed:", cartUpdated);
      console.log("Stripe payment successfully processed:", session.id);
    }

    // Card payment failed
    if (event.type === "payment_intent.payment_failed") {
      const paymentIntent = event.data.object;

      const userId = paymentIntent.metadata?.userId;
      const orderIds = parseOrderIds(paymentIntent.metadata?.orderIds);

      if (userId && orderIds.length > 0) {
        const failedOrders = await orderCollection
          .find({
            _id: { $in: orderIds },
            userId,
            paymentStatus: "unpaid",
          })
          .toArray();

        for (const order of failedOrders) {
          await createPaymentNotification({
            db,
            userId,
            orderId: order._id,
            orderNumber: order.orderNumber,
            status: "failed",
            paymentReference: paymentIntent.id,
          });

          await notifyPaymentIssue({
            db,
            order,
            status: "failed",
            reference: paymentIntent.id,
          });
        }
      }

      console.log("Card payment failed:", paymentIntent.id);
    }

    // Checkout session payment failed
    if (event.type === "checkout.session.async_payment_failed") {
      const session = event.data.object;

      const userId = session.metadata?.userId;
      const orderIds = parseOrderIds(session.metadata?.orderIds);

      if (userId && orderIds.length > 0) {
        const failedOrders = await orderCollection
          .find({
            _id: { $in: orderIds },
            userId,
            paymentStatus: "unpaid",
          })
          .toArray();

        for (const order of failedOrders) {
          await createPaymentNotification({
            db,
            userId,
            orderId: order._id,
            orderNumber: order.orderNumber,
            status: "failed",
            paymentReference: session.id,
          });

          await notifyPaymentIssue({
            db,
            order,
            status: "failed",
            reference: session.id,
          });
        }
      }

      console.log("Stripe payment failed:", session.id);
    }

    // Payment session expired
    if (event.type === "checkout.session.expired") {
      const session = event.data.object;

      const userId = session.metadata?.userId;
      const orderIds = parseOrderIds(session.metadata?.orderIds);

      const unpaidOrders = await orderCollection
        .find({
          _id: { $in: orderIds },
          userId,
          paymentStatus: "unpaid",
          orderStatus: "pending",
        })
        .toArray();

      for (const order of unpaidOrders) {
        const result = await orderCollection.updateOne(
          {
            _id: order._id,
            userId,
            paymentStatus: "unpaid",
            orderStatus: "pending",
          },
          {
            $set: {
              orderStatus: "cancelled",
              updatedAt: new Date(),
            },
          }
        );

        if (result.modifiedCount === 1) {
          for (const item of order.items) {
            await productCollection.updateOne(
              {
                _id: new ObjectId(item.productId),
              },
              {
                $inc: {
                  stock: item.quantity,
                },
              }
            );
          }

          await createPaymentNotification({
            db,
            userId,
            orderId: order._id,
            orderNumber: order.orderNumber,
            status: "expired",
            paymentReference: session.id,
          });

          await notifyPaymentIssue({
            db,
            order,
            status: "expired",
            reference: session.id,
          });
        }
      }

      console.log("Expired Stripe session processed:", session.id);
    }

    return res.status(200).json({
      received: true,
    });
  } catch (error) {
    console.error("Stripe Webhook Processing Error:", error);

    return res.status(400).json({
      success: false,
      message: error.message || "Webhook processing failed",
    });
  }
};

export { router as paymentsRouter };