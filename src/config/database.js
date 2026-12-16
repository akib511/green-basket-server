import { MongoClient } from "mongodb";


const uri = process.env.MONGODB_URI;
const dbName = process.env.DB_NAME;

const client = new MongoClient(uri);

let database;

const collections = [
  "users",
  "stores",
  "categories",
  "products",
  "carts",
  "orders",
  "transactions",
  "notifications",
];

const createIndexes = async () => {
  try {
    // Users Indexes
    await database.collection("users").createIndex(
      { email: 1 },
      { unique: true }
    );

    await database.collection("users").createIndex({ role: 1 });
    await database.collection("users").createIndex({ status: 1 });

    // Stores Indexes
    await database.collection("stores").createIndex(
      { managerId: 1 },
      { unique: true }
    );

    await database.collection("stores").createIndex({ status: 1 });

    // Categories Indexes
    await database.collection("categories").createIndex(
      { name: 1 },
      { unique: true }
    );

    // Products Indexes
    await database.collection("products").createIndex({ storeId: 1 });
    await database.collection("products").createIndex({ categoryId: 1 });
    await database.collection("products").createIndex({ status: 1 });
    await database.collection("products").createIndex({ name: "text", description: "text" });

    await database.collection("products").createIndex({
      storeId: 1,
      status: 1,
      createdAt: -1,
    });

    // Carts Indexes
    await database.collection("carts").createIndex(
      { userId: 1 },
      { unique: true }
    );

    // Orders Indexes
    await database.collection("orders").createIndex(
      { orderNumber: 1 },
      { unique: true }
    );

    await database.collection("orders").createIndex({
      userId: 1,
      createdAt: -1,
    });

    await database.collection("orders").createIndex({
      "items.storeId": 1,
      orderStatus: 1,
    });

    // Transactions Indexes
    await database.collection("transactions").createIndex({ orderId: 1 });
    await database.collection("transactions").createIndex({ userId: 1 });
    await database.collection("transactions").createIndex({ status: 1 });

    // Notifications Indexes
    await database.collection("notifications").createIndex({
      userId: 1,
      isRead: 1,
      createdAt: -1,
    });

    console.log("Database Indexes Created Successfully!");
  } catch (error) {
    console.error("Database Index Creation Failed:", error.message);
    throw error;
  }
};

const connectDB = async () => {
  try {
    await client.connect();

    database = client.db(dbName);

    // Create required collections
    const existingCollections = await database
      .listCollections({}, { nameOnly: true })
      .toArray();

    const existingNames = existingCollections.map(
      (collection) => collection.name
    );

    for (const collectionName of collections) {
      if (!existingNames.includes(collectionName)) {
        await database.createCollection(collectionName);
      }
    }

    await createIndexes();

    console.log("MongoDB Connected Successfully!");

    return database;
  } catch (error) {
    console.error("MongoDB Connection Failed:", error.message);
    process.exit(1);
  }
};

const getDB = () => {
  if (!database) {
    throw new Error("Database is not connected!");
  }

  return database;
};

export { connectDB, getDB };