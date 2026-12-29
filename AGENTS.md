# Z Typers Project Rules

## Automatic Versioning on Every Update
- Before committing or pushing any code update in this repository, always bump the patch version in `package.json` using:
  ```bash
  npm run version:bump
  ```
  (Use `minor` or `major` only if the user explicitly asks for it.)
- Keep the version display working in:
  - `src/components/admin/AdminSidebar.jsx` (bottom of the admin sidebar, full badge when expanded/mobile, compact `vX.Y.Z` when collapsed).
  - `src/components/Navbar.jsx` (pinned at the bottom of the mobile drawer).
  - `vite.config.js` (`__APP_VERSION__`, `__APP_COMMIT__`, `__APP_BUILD_TIME__`, and emitted `/version.json`).
- After pushing, report the new version number (e.g., `v1.0.1`) and commit SHA so the user can compare localhost against `https://ztyperstwo.vercel.app/version.json`.

## Live Competition & Deploy Safety
- Keep `src/pages/Playground.jsx` WPM calculations anchored to round start (`startedAtMs`) so writes always match `firestore.spark.rules`.
- Keep `src/lib/realtimeManager.js` respecting the server's minimum write cooldown (`minWriteIntervalMs = 3500`) and avoid permanently silently blocking updates on transient errors.
- Keep `assets/` and `version.json` excluded from the SPA fallback rewrite in `vercel.json`, and ensure `public/sw.js` never caches `text/html` under `/assets/`.
- Do not commit untracked temporary debug dump files (`arena-*.json`).

## Firebase Rules & Indexes Deployment
- The `ztypers-testing` Firebase project belongs to the `vinkalprajapati123@gmail.com` CLI account (not `vinkal93041@gmail.com`).
- Whenever `firestore.spark.rules` or `firestore.indexes.json` changes, deploy them directly with:
  ```bash
  npx --no-install firebase deploy --only firestore:rules,firestore:indexes --project ztypers-testing --account vinkalprajapati123@gmail.com --non-interactive
  ```
