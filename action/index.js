import * as core from "@actions/core";
import * as github from "@actions/github";
import fs from "node:fs";

function uniq(list) {
  return Array.from(new Set(list)).filter(Boolean);
}

function parseDiffByFile(diff) {
  const parts = diff.split(/^diff --git /m);
  const first = parts.shift() || "";
  const sections = [];
  for (const p of parts) {
    const headerLine = p.split("\n", 1)[0] || "";
    // headerLine example: "a/src/x.ts b/src/x.ts"
    const m = headerLine.match(/^a\/(.+?)\s+b\/(.+)$/);
    const filePath = m ? m[2] : headerLine.trim();
    sections.push({ filePath, text: "diff --git " + p });
  }
  return { prefix: first, sections };
}

function filterDiff(diff, ignorePaths) {
  if (!ignorePaths?.length) return diff;
  const { prefix, sections } = parseDiffByFile(diff);
  const kept = sections.filter((s) => !ignorePaths.some((p) => s.filePath.startsWith(p)));
  return [prefix, ...kept.map((k) => k.text)].join("");
}

function severityScore(diff) {
  let score = 0;
  const added = (diff.match(/^\+(?!\+\+).*/gm) || []).length;
  const removed = (diff.match(/^\-(?!\-\-).*/gm) || []).length;
  const churn = added + removed;

  if (churn > 50) score += 1;
  if (churn > 200) score += 2;
  if (churn > 400) score += 3;
  if (/password|secret|token|apikey|api_key/i.test(diff)) score += 4;
  if (/catch\s*\(\s*e\s*\)\s*\{\s*\}/i.test(diff)) score += 2;
  if (/eval\(|child_process|exec\(/i.test(diff)) score += 3;
  if (/console\.log|debugger;?/i.test(diff)) score += 1;

  return Math.min(10, score);
}

function explainDiff({ repoFullName, prNumber, title, author, diff }) {
  const { sections } = parseDiffByFile(diff);
  const files = sections.map((s) => s.filePath);
  const added = (diff.match(/^\+(?!\+\+).*/gm) || []).length;
  const removed = (diff.match(/^\-(?!\-\-).*/gm) || []).length;

  const md = [
    "## 🧾 PR Explanation (MVP)",
    "",
    `**Repo:** \`${repoFullName}\``,
    `**PR:** #${prNumber} — ${title}`,
    `**Author:** ${author}`,
    "",
    `### What changed`,
    `- Files changed: **${files.length}**`,
    `- Lines: **+${added} / -${removed}**`,
    "",
    "### Files",
    ...(files.length ? files.slice(0, 50).map((f) => `- \`${f}\``) : ["- (No files detected)"]),
    "",
    "_Next: add semantic explanation per file/function with an LLM._"
  ].join("\n");

  return { commentMarkdown: md };
}

function heuristicReview({ repoFullName, prNumber, title, author, diff, minSeverity = 0 }) {
  const risks = [];
  const suggestions = [];
  const testPlan = [];

  const added = (diff.match(/^\+(?!\+\+).*/gm) || []).length;
  const removed = (diff.match(/^\-(?!\-\-).*/gm) || []).length;

  if (added + removed > 400) {
    risks.push("Large diff: higher chance of regressions.");
    suggestions.push("Split into smaller PRs or add more targeted tests.");
  }
  if (/password|secret|token|apikey|api_key/i.test(diff)) {
    risks.push("Possible secret exposure.");
    suggestions.push("Ensure no credentials are committed; move to env/secret manager.");
  }
  if (/console\.log|debugger;?/i.test(diff)) {
    risks.push("Debug statements found.");
    suggestions.push("Remove `console.log`/`debugger` before merging.");
  }
  if (/TODO|FIXME/i.test(diff)) {
    risks.push("TODO/FIXME left in code.");
    suggestions.push("Confirm TODOs are acceptable or create a ticket.");
  }

  if (testPlan.length === 0) {
    testPlan.push("Run unit tests and lint.");
    testPlan.push("Smoke test the changed flow.");
  }

  const summary = `Heuristic review for PR #${prNumber}: ${risks[0] ?? "No obvious risks detected."}`;
  const sev = severityScore(diff);
  const md = [
    "## 🤖 PR Review (Heuristic MVP)",
    "",
    `**Repo:** \`${repoFullName}\``,
    `**PR:** #${prNumber} — ${title}`,
    `**Author:** ${author}`,
    `**Severity:** ${sev}/10 (threshold: ${minSeverity})`,
    "",
    "### Summary",
    `- ${summary}`,
    "",
    "### Risk signals",
    ...(uniq(risks).length ? uniq(risks).map((r) => `- ${r}`) : ["- None detected by heuristics"]),
    "",
    "### Suggestions",
    ...(uniq(suggestions).length ? uniq(suggestions).map((s) => `- ${s}`) : ["- No suggestions"]),
    "",
    "### Test plan",
    ...uniq(testPlan).map((t) => `- ${t}`),
    "",
    "---",
    "_Next: connect an LLM for deeper review._"
  ].join("\n");

  return { summary, commentMarkdown: md };
}

async function main() {
  const token = core.getInput("github_token", { required: true });
  const backendUrl = core.getInput("backend_url");
  const minSeverity = Number(core.getInput("min_severity") || "0");
  const ignorePathsInput = core.getInput("ignore_paths") || "";
  const modeInput = (core.getInput("mode") || "review").toLowerCase();

  const ctx = github.context;
  if (!ctx.payload.pull_request) {
    core.setFailed("This action only runs on pull_request events.");
    return;
  }

  const pr = ctx.payload.pull_request;
  const owner = ctx.repo.owner;
  const repo = ctx.repo.repo;
  const repoFullName = `${owner}/${repo}`;
  const prNumber = pr.number;

  const octokit = github.getOctokit(token);

  // Fetch PR diff as text
  const diffRes = await octokit.request("GET /repos/{owner}/{repo}/pulls/{pull_number}", {
    owner,
    repo,
    pull_number: prNumber,
    mediaType: { format: "diff" }
  });

  const diff = String(diffRes.data || "");
  const title = pr.title || "";
  const author = pr.user?.login || "unknown";

  // Load repo policy config if present
  let policy = {};
  try {
    const raw = fs.readFileSync(".aiprreviewer.json", "utf-8");
    policy = JSON.parse(raw);
  } catch {
    // ignore
  }

  const ignorePaths = [
    ...(Array.isArray(policy.ignorePaths) ? policy.ignorePaths : []),
    ...ignorePathsInput.split(",").map((s) => s.trim()).filter(Boolean)
  ];
  const threshold = Number.isFinite(policy.minSeverity) ? Number(policy.minSeverity) : minSeverity;
  const mode = (policy.mode || modeInput || "review").toLowerCase();

  const diffFiltered = filterDiff(diff, ignorePaths);
  const sev = severityScore(diffFiltered);
  if (sev < threshold) {
    core.info(`Severity ${sev} below threshold ${threshold}. Skipping comment.`);
    return;
  }

  let commentBody = "";
  if (backendUrl) {
    try {
      const r = await fetch(`${backendUrl.replace(/\\/$/, "")}/api/reviews/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repoFullName, prNumber, title, author, diff: diffFiltered, mode, minSeverity: threshold, ignorePaths })
      });
      const data = await r.json();
      commentBody = data.commentMarkdown || "";
    } catch (e) {
      core.warning(`Backend call failed, falling back to local heuristics: ${e?.message || e}`);
    }
  }

  if (!commentBody) {
    commentBody =
      mode === "explain"
        ? explainDiff({ repoFullName, prNumber, title, author, diff: diffFiltered }).commentMarkdown
        : heuristicReview({ repoFullName, prNumber, title, author, diff: diffFiltered, minSeverity: threshold }).commentMarkdown;
  }

  await octokit.request("POST /repos/{owner}/{repo}/issues/{issue_number}/comments", {
    owner,
    repo,
    issue_number: prNumber,
    body: commentBody
  });
}

main().catch((e) => core.setFailed(e?.message || String(e)));

