# AiPRReviewer

Developer productivity SaaS: AI PR reviewer (MVP) with a GitHub Action integration.

## MVP (Phase 1)

- GitHub Action runs on PR open/sync
- Collects PR diff and metadata
- Generates a structured review (heuristic-based for now)
- Posts a comment back to the PR
- Optional: sends review payload to your backend for dashboard/history
- Repo policy config:
  - ignore paths
  - minimum severity threshold
  - mode: `review` or `explain`

## Project structure

- `backend`: Express API (history, policies, review generation endpoint)
- `frontend`: Simple React dashboard (view recent reviews)
- `action`: Node-based GitHub Action (fetch diff + post comment)
- `.github/workflows`: example workflow to enable the action

## Quick start (local)

### Backend

```bash
cd backend
npm install
cp env.example .env
npm run dev
```

Backend runs on `http://localhost:8090`.

### Frontend

```bash
cd frontend
npm install
npm run dev
```

Frontend runs on `http://localhost:5179`.

## Notes

- The MVP uses heuristics (no external LLM call) so it runs offline.
- Next step: plug in an LLM provider and add auth + DB persistence.

## Repo policy config

Create `.aiprreviewer.json` in your repo:

```json
{
  "minSeverity": 2,
  "ignorePaths": ["dist/", "build/", "coverage/", "package-lock.json"],
  "mode": "review"
}
```

Variables:
- `minSeverity`: 0–10 (action skips commenting if below threshold)
- `ignorePaths`: file path prefixes to ignore in diff review
- `mode`: `review` (default) or `explain`
