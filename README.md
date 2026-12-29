# StudyOS

StudyOS is a personal study tracker with a React/Vite frontend and an Express API backed by MongoDB.

## Run locally

1. Install Node.js 20 or newer and start a local MongoDB instance.
2. Copy `server/.env.example` to `server/.env` and set `MONGODB_URI` and a long random `JWT_SECRET`.
3. From the project root, run `npm install`, `npm --prefix client install`, and `npm --prefix server install`.
4. Run `npm run dev`. The Vite app is at `http://localhost:5173` and proxies API requests to port 5000.

For a production build, run `npm run build`, then `npm start`. The API serves the built frontend when `client/dist` exists.

## Open StudyOS

On this computer, double-click the **StudyOS** desktop shortcut. It checks for the local API and frontend, starts whichever is not already running, and opens `http://localhost:5173`.

From a fresh clone, run `npm run dev` from the project root and open `http://localhost:5173`. On Windows, `launch-studyos.ps1` can also be used to start the local services and open the browser.

## Features

- Private JWT-authenticated accounts, bcrypt password hashing, server-side token revocation on logout, and per-user MongoDB records.
- Live dashboard summaries, streaks, activity calendar, subjects, topics, tasks, and daily journal.
- Manual and live study session tracking, editable sessions, a focus timer with automatic completed-session recording and notifications, and CSV export.
- Session idempotency and overlapping-time validation keep recorded study totals from counting the same time twice.
- The Analytics page's **Save PDF** action opens the browser print dialog; choose **Save as PDF** there.
- No sample records are inserted automatically. Use your own study records to populate the dashboard.
