import cors from "cors";
import dotenv from "dotenv";
import express from "express";
import { generateReview } from "./reviewer.js";
import type { ReviewRequest } from "./types.js";
import { listReviews, saveReview } from "./store.js";

dotenv.config();

const app = express();
const port = Number(process.env.PORT || 8090);

app.use(cors());
app.use(express.json({ limit: "2mb" }));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "ai-pr-reviewer" });
});

app.get("/api/reviews", (_req, res) => {
  res.json(listReviews());
});

app.post("/api/reviews/generate", (req, res) => {
  const body = req.body as ReviewRequest;
  if (!body?.repoFullName || !body?.prNumber || !body?.title || !body?.author || !body?.diff) {
    return res.status(400).json({ message: "repoFullName, prNumber, title, author, diff are required" });
  }

  const review = generateReview(body);
  saveReview(review);
  return res.json(review);
});

app.listen(port, () => {
  console.log(`AiPRReviewer backend running on :${port}`);
});

