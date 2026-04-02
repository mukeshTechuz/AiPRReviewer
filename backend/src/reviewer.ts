import { v4 as uuidv4 } from "uuid";
import type { ReviewRequest, ReviewResult } from "./types.js";

function countMatches(diff: string, re: RegExp): number {
  const m = diff.match(re);
  return m ? m.length : 0;
}

function uniq(list: string[]): string[] {
  return Array.from(new Set(list)).filter(Boolean);
}

function severityScore(diff: string): number {
  const added = countMatches(diff, /^\+(?!\+\+).*/gm);
  const removed = countMatches(diff, /^\-(?!\-\-).*/gm);
  const churn = added + removed;
  let score = 0;

  if (churn > 50) score += 1;
  if (churn > 200) score += 2;
  if (churn > 400) score += 3;
  if (/password|secret|token|apikey|api_key/i.test(diff)) score += 4;
  if (/catch\s*\(\s*e\s*\)\s*\{\s*\}/i.test(diff)) score += 2;
  if (/eval\(|child_process|exec\(/i.test(diff)) score += 3;
  if (/console\.log|debugger;?/i.test(diff)) score += 1;

  return Math.min(10, score);
}

function explainMarkdown(req: ReviewRequest): { summary: string; commentMarkdown: string; risks: string[]; suggestions: string[]; testPlan: string[] } {
  const diff = req.diff || "";
  const files = Array.from(new Set(Array.from(diff.matchAll(/^diff --git a\/(.+?) b\/(.+)$/gm)).map((m) => m[2]))).slice(0, 80);
  const addedLines = countMatches(diff, /^\+(?!\+\+).*/gm);
  const removedLines = countMatches(diff, /^\-(?!\-\-).*/gm);
  const summary = `Explanation for PR #${req.prNumber}: ${files.length} files changed (+${addedLines}/-${removedLines}).`;

  const commentMarkdown = [
    `## 🧾 PR Explanation (MVP)`,
    ``,
    `**Repo:** \`${req.repoFullName}\``,
    `**PR:** #${req.prNumber} — ${req.title}`,
    `**Author:** ${req.author}`,
    ``,
    `### What changed`,
    `- Files changed: **${files.length}**`,
    `- Lines: **+${addedLines} / -${removedLines}**`,
    ``,
    `### Files`,
    ...(files.length ? files.map((f) => `- \`${f}\``) : ["- (No files detected)"]),
    ``,
    `_Next: add semantic explanation with an LLM._`
  ].join("\n");

  return { summary, commentMarkdown, risks: [], suggestions: [], testPlan: [] };
}

export function generateReview(req: ReviewRequest): ReviewResult {
  const createdAt = new Date().toISOString();
  const id = uuidv4();

  const risks: string[] = [];
  const suggestions: string[] = [];
  const testPlan: string[] = [];

  const diff = req.diff || "";
  const mode = req.mode ?? "review";
  if (mode === "explain") {
    const explain = explainMarkdown(req);
    return {
      id,
      createdAt,
      repoFullName: req.repoFullName,
      prNumber: req.prNumber,
      summary: explain.summary,
      risks: [],
      suggestions: [],
      testPlan: [],
      commentMarkdown: explain.commentMarkdown
    };
  }

  const addedLines = countMatches(diff, /^\+(?!\+\+).*/gm);
  const removedLines = countMatches(diff, /^\-(?!\-\-).*/gm);

  if (addedLines + removedLines > 400) {
    risks.push("Large diff: higher chance of missing edge cases and regressions.");
    suggestions.push("Consider splitting into smaller PRs or add more targeted tests.");
  }

  if (/password|secret|token|apikey|api_key/i.test(diff)) {
    risks.push("Possible secret exposure in code/config.");
    suggestions.push("Double-check no credentials are committed; move secrets to env/secret manager.");
  }

  if (/console\.log|debugger;?/i.test(diff)) {
    risks.push("Debug statements found.");
    suggestions.push("Remove `console.log`/`debugger` before merging.");
  }

  if (/TODO|FIXME/i.test(diff)) {
    risks.push("TODO/FIXME left in the diff.");
    suggestions.push("Confirm TODOs are acceptable or create a tracking ticket.");
  }

  if (/catch\s*\(\s*e\s*\)\s*\{\s*\}/i.test(diff)) {
    risks.push("Empty catch blocks found (errors may be swallowed).");
    suggestions.push("Log or rethrow errors; avoid silent failures.");
  }

  if (/setTimeout|setInterval/i.test(diff)) {
    risks.push("Timers added/changed (potential leaks or race conditions).");
    suggestions.push("Ensure timers are cleared on teardown and covered by tests.");
  }

  if (/sql|select\s+.*from|insert\s+into|update\s+.*set/i.test(diff)) {
    testPlan.push("Run the affected DB queries against sample data (dev/staging).");
    suggestions.push("Confirm indexes and query performance if this runs frequently.");
  }

  if (/fetch\(|axios\./i.test(diff)) {
    testPlan.push("Verify network error handling and timeouts.");
    suggestions.push("Ensure retries/backoff and user-facing errors are appropriate.");
  }

  if (testPlan.length === 0) {
    testPlan.push("Run unit tests and lint.");
    testPlan.push("Do a quick manual smoke test of the changed flow.");
  }

  const sev = severityScore(diff);
  const minSeverity = req.minSeverity ?? 0;
  const summary = `Heuristic review for PR #${req.prNumber}: ${risks[0] ?? "No obvious risks detected."}`;

  const commentMarkdown = [
    `## 🤖 PR Review (Heuristic MVP)`,
    ``,
    `**Repo:** \`${req.repoFullName}\``,
    `**PR:** #${req.prNumber} — ${req.title}`,
    `**Author:** ${req.author}`,
    `**Severity:** ${sev}/10 (threshold: ${minSeverity})`,
    ``,
    `### Summary`,
    `- ${summary}`,
    ``,
    `### Risk signals`,
    ...(uniq(risks).length ? uniq(risks).map((r) => `- ${r}`) : ["- None detected by heuristics"]),
    ``,
    `### Suggestions`,
    ...(uniq(suggestions).length ? uniq(suggestions).map((s) => `- ${s}`) : ["- No suggestions"]),
    ``,
    `### Test plan`,
    ...uniq(testPlan).map((t) => `- ${t}`),
    ``,
    `---`,
    `_Next: plug in an LLM for deeper semantic review._`
  ].join("\n");

  return {
    id,
    createdAt,
    repoFullName: req.repoFullName,
    prNumber: req.prNumber,
    summary,
    risks: uniq(risks),
    suggestions: uniq(suggestions),
    testPlan: uniq(testPlan),
    commentMarkdown
  };
}

