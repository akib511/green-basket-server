import "dotenv/config";
import { MongoClient } from "mongodb";

const client = new MongoClient(process.env.MONGODB_URI);

const categories = [
  { name: "Fruits", slug: "fruits" },
  { name: "Vegetables", slug: "vegetables" },
  { name: "Dairy & Eggs", slug: "dairy-eggs" },
  { name: "Meat & Fish", slug: "meat-fish" },
  { name: "Snacks", slug: "snacks" },
];

const seedCategories = async () => {
  try {
    await client.connect();

    const db = client.db(process.env.DB_NAME);
    const collection = db.collection("categories");

    for (const category of categories) {
      await collection.updateOne(
        { slug: category.slug },
        {
          $setOnInsert: {
            ...category,
            createdAt: new Date(),
          },
        },
        { upsert: true }
      );
    }

    console.log("Categories Seeded Successfully!");

    const allCategories = await collection.find({}).toArray();
    console.log("Total Categories:", allCategories.length);
  } catch (error) {
    console.error("Category Seeding Failed:", error.message);
  } finally {
    await client.close();
  }
};

seedCategories();