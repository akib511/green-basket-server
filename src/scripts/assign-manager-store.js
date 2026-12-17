import "dotenv/config";
import { MongoClient } from "mongodb";

const client = new MongoClient(process.env.MONGODB_URI);

const assignStore = async () => {
  try {
    await client.connect();

    const db = client.db(process.env.DB_NAME);

    const managerId = "6b22fe6cc2c1e1baf92b7d58";

    const result = await db.collection("stores").updateOne(
      { managerId },
      {
        $setOnInsert: {
          name: "GreenBasket Grocery Store",
          managerId,
          status: "active",
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      },
      { upsert: true }
    );

    console.log(
      result.upsertedCount
        ? "Store Created and Assigned Successfully!"
        : "Store Already Assigned!"
    );
  } catch (error) {
    console.error("Store Assignment Failed:", error.message);
  } finally {
    await client.close();
  }
};

assignStore();