export interface ReviewRequest {
  repoFullName: string; // owner/repo
  prNumber: number;
  title: string;
  author: string;
  diff: string;
  mode?: "review" | "explain";
  minSeverity?: number;
  ignorePaths?: string[];
}

export interface ReviewResult {
  id: string;
  createdAt: string;
  repoFullName: string;
  prNumber: number;
  summary: string;
  risks: string[];
  suggestions: string[];
  testPlan: string[];
  commentMarkdown: string;
}

