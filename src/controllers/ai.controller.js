
import {
  streamGeminiResponse,
  getAvailableProducts,
} from "../services/gemini.service.js";

const MAX_MESSAGE_LENGTH = 2000;
const MAX_HISTORY_LENGTH = 10;
const MAX_REQUESTS_PER_MINUTE = 10;

const requestTracker = new Map();

const validateMessage = (message) => {
  return (
    typeof message === "string" &&
    message.trim().length > 0 &&
    message.length <= MAX_MESSAGE_LENGTH
  );
};

const validateHistory = (history) => {
  if (!Array.isArray(history)) return false;
  if (history.length > MAX_HISTORY_LENGTH) return false;

  return history.every(
    (item) =>
      item &&
      ["user", "model"].includes(item.role) &&
      typeof item.text === "string"
  );
};

const getUserId = (req) => {
  return req.user?.id || req.user?._id?.toString();
};

const checkRateLimit = (userId) => {
  const now = Date.now();
  const userRequests = requestTracker.get(userId) || [];

  const recentRequests = userRequests.filter(
    (timestamp) => now - timestamp < 60000
  );

  if (recentRequests.length >= MAX_REQUESTS_PER_MINUTE) {
    requestTracker.set(userId, recentRequests);
    return false;
  }

  recentRequests.push(now);
  requestTracker.set(userId, recentRequests);

  return true;
};

const sendSSE = (res, event, data) => {
  if (res.writableEnded || res.destroyed) return;

  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
};

const setupSSE = (res) => {
  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();
};

const handleValidation = (req, res) => {
  const userId = getUserId(req);

  if (!userId) {
    res.status(401).json({
      success: false,
      message: "Authentication required.",
    });
    return false;
  }

  const { message, history = [] } = req.body;

  if (!validateMessage(message)) {
    res.status(400).json({
      success: false,
      message: "Please provide a valid message.",
    });
    return false;
  }

  if (!validateHistory(history)) {
    res.status(400).json({
      success: false,
      message: "Invalid conversation history.",
    });
    return false;
  }

  if (!checkRateLimit(userId)) {
    res.status(429).json({
      success: false,
      message: "Too many AI requests. Please try again later.",
    });
    return false;
  }

  return true;
};

const handleAIError = (error, res) => {
  console.error("GreenBasket AI Error:", error);

  const message =
    error?.status === 429
      ? "AI service is busy. Please try again later."
      : "Unable to generate an AI response. Please try again.";

  sendSSE(res, "error", { message });
  sendSSE(res, "done", {});
};

// General AI Chat
export const chatWithAI = async (req, res) => {
  if (!handleValidation(req, res)) return;

  const { message, history = [] } = req.body;

  const systemInstruction = `
You are GreenBasket AI, a helpful grocery shopping assistant.

Your responsibilities:
- Answer questions about grocery shopping.
- Explain how GreenBasket works.
- Help with delivery, payments, orders, returns and refunds.
- Give simple and friendly answers.
- Use clear and concise language.

Important rules:
- Never invent GreenBasket policies, delivery charges, payment rules or refund conditions.
- If you do not know a specific GreenBasket policy, politely say that the customer should contact GreenBasket support.
- Keep answers concise and easy to understand.
- Do not answer unrelated questions.
`;

  setupSSE(res);

  try {
    await streamGeminiResponse({
      message,
      history,
      systemInstruction,
      onChunk: (chunk) => {
        sendSSE(res, "chunk", { text: chunk });
      },
    });

    sendSSE(res, "done", {});
    res.end();
  } catch (error) {
    handleAIError(error, res);
    res.end();
  }
};

// AI Shopping Assistant
export const shoppingAssistant = async (req, res) => {
  if (!handleValidation(req, res)) return;

  const { message, history = [] } = req.body;

  setupSSE(res);

  try {
    const products = await getAvailableProducts("", 8);

    const productContext = products.map((product) => ({
      id: product.id,
      name: product.name,
      description: product.description.slice(0, 150),
      price: product.price,
      discountPrice: product.discountPrice,
      stock: product.stock,
      image: product.image,
      unit: product.unit,
    }));

    sendSSE(res, "products", productContext);

    const systemInstruction = `
You are GreenBasket AI Shopping Assistant.

Help customers choose grocery products based on their needs and budget.

REAL DATABASE PRODUCTS:
${JSON.stringify(productContext)}

Strict rules:
- Recommend products ONLY from the provided database products.
- Never invent product names, prices, discounts, stock or availability.
- Use the exact product prices and stock information provided.
- Consider the customer's budget and requirements.
- If no suitable product exists, clearly explain that.
- Keep recommendations concise and easy to understand.
- Do not recommend products that are not in the provided list.
`;

    await streamGeminiResponse({
      message,
      history,
      systemInstruction,
      onChunk: (chunk) => {
        sendSSE(res, "chunk", { text: chunk });
      },
    });

    sendSSE(res, "done", {});
    res.end();
  } catch (error) {
    handleAIError(error, res);
    res.end();
  }
};
