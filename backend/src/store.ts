import type { ReviewResult } from "./types.js";

const MAX = 200;
const state: { reviews: ReviewResult[] } = { reviews: [] };

export function saveReview(r: ReviewResult): void {
  state.reviews.unshift(r);
  if (state.reviews.length > MAX) state.reviews.pop();
}

export function listReviews(): ReviewResult[] {
  return state.reviews;
}

