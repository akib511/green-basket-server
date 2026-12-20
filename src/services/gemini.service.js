
import { GoogleGenAI } from "@google/genai";
import { getDB } from "../config/database.js";

const MODEL_NAME = "gemini-3.5-flash-lite";

let geminiClient;

const getGeminiClient = () => {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured");
  }

  if (!geminiClient) {
    geminiClient = new GoogleGenAI({ apiKey });
  }

  return geminiClient;
};

const prepareConversationHistory = (history = []) => {
  return history
    .filter(
      (item) =>
        ["user", "model"].includes(item.role) &&
        typeof item.text === "string" &&
        item.text.trim()
    )
    .slice(-4)
    .map((item) => ({
      role: item.role,
      parts: [
        {
          text: item.text.trim().slice(0, 500),
        },
      ],
    }));
};

// Generate AI response with streaming
export const streamGeminiResponse = async ({
  message,
  history = [],
  systemInstruction = "",
  onChunk,
}) => {
  const ai = getGeminiClient();

  const conversationHistory = prepareConversationHistory(history);

  conversationHistory.push({
    role: "user",
    parts: [{ text: message.trim() }],
  });

  const response = await ai.models.generateContentStream({
    model: MODEL_NAME,
    contents: conversationHistory,
    config: {
      systemInstruction,
      temperature: 0.4,
      maxOutputTokens: 512,
    },
  });

  let fullAnswer = "";

  for await (const chunk of response) {
    const text = chunk.text || "";

    if (text) {
      fullAnswer += text;
      onChunk?.(text);
    }
  }

  if (!fullAnswer.trim()) {
    throw new Error("Gemini returned an empty response");
  }

  return fullAnswer.trim();
};

// Non-streaming method for compatibility
export const generateGeminiResponse = async ({
  message,
  history = [],
  systemInstruction = "",
}) => {
  const ai = getGeminiClient();

  const conversationHistory = prepareConversationHistory(history);

  conversationHistory.push({
    role: "user",
    parts: [{ text: message.trim() }],
  });

  const response = await ai.models.generateContent({
    model: MODEL_NAME,
    contents: conversationHistory,
    config: {
      systemInstruction,
      temperature: 0.4,
      maxOutputTokens: 512,
    },
  });

  const answer = response.text?.trim();

  if (!answer) {
    throw new Error("Gemini returned an empty response");
  }

  return answer;
};

// Get real available products from GreenBasket
export const getAvailableProducts = async (searchTerm = "", limit = 8) => {
  const db = getDB();

  const filter = {
    status: "available",
    stock: { $gt: 0 },
  };

  if (searchTerm.trim()) {
    const safeSearch = searchTerm
      .trim()
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    filter.$or = [
      { name: { $regex: safeSearch, $options: "i" } },
      { description: { $regex: safeSearch, $options: "i" } },
    ];
  }

  const products = await db
    .collection("products")
    .find(filter, {
      projection: {
        name: 1,
        description: 1,
        price: 1,
        discountPrice: 1,
        stock: 1,
        image: 1,
        imageURL: 1,
        categoryId: 1,
        storeId: 1,
        unit: 1,
        status: 1,
      },
    })
    .sort({ createdAt: -1 })
    .limit(Math.min(Math.max(Number(limit) || 8, 1), 20))
    .toArray();

  return products.map((product) => ({
    id: product._id.toString(),
    name: product.name,
    description: product.description || "",
    price: product.price,
    discountPrice: product.discountPrice ?? null,
    stock: product.stock,
    image: product.image || product.imageURL || "",
    categoryId: product.categoryId?.toString() || "",
    storeId: product.storeId?.toString() || "",
    unit: product.unit || "",
  }));
};

export { MODEL_NAME };
