
# 🎓 Campus Smart Assistant

### A Smart Digital Companion for Students

Campus Smart Assistant is a student-focused web application designed to simplify everyday campus activities and improve academic organization.

## ✨ Implemented Features

- **Dashboard**: Real-time overview of attendance percentage, today's classes, pending assignments, study goals, and quick actions.
- **Attendance Tracker**: Add/delete subjects, record Present/Absent with timestamps, view session history, and calculate safe misses / required classes.
- **Timetable Manager**: Weekly schedule sorted by day and time with subject suggestions.
- **Assignments & Study Goals**: Track deadlines, priorities, completion status, and study durations in browser `localStorage`.
- **AI Help Desk (UnoRouter Model Hub)**:
  - Connects automatically to the shared Cloudflare Worker proxy (`https://campus-assist-unorouter-proxy.vishesh-campus-assistant.workers.dev`) with manual proxy override support.
  - Dynamic `GET /models` catalogue showing compatible free, online text/chat models (default: `gemini-2.5-flash:free`) with searchable dropdown and 5-minute caching.
  - Optional **Auto Fallback** (up to 3 free model attempts when a provider is busy; never retries auth, invalid request, or account quota errors).
- **Theme System & Responsive UI**: Persistent Dark/Light theme and mobile drawer navigation.

## 🚧 Planned Modules

- Notes Manager, CGPA Calculator, full Study Planner, Academic Analytics, and Calendar.

## 🚀 Deployment Instructions

### 1. Cloudflare Worker (UnoRouter Backend Proxy)

> Keep `UNOROUTER_API_KEY` strictly in Cloudflare Worker secrets—never commit it to Git or put it in frontend code.

1. Authenticate Wrangler with Cloudflare:
   ```bash
   npx wrangler login
   ```
2. Set your UnoRouter API key as an encrypted Worker secret:
   ```bash
   npx wrangler secret put UNOROUTER_API_KEY --config worker/wrangler.toml
   ```
3. Review `worker/wrangler.toml`:
   - `ALLOWED_ORIGINS` includes `https://vishesh-cse.github.io` (and local dev origins `http://127.0.0.1:8765`, `http://localhost:8765`).
   - `UNOROUTER_DEFAULT_MODEL` is `gemini-2.5-flash:free`.
   - Server-side rate limiting is configured via `[[ratelimits]]` (`AI_RATE_LIMITER`, 15 req / 60s) and `RATE_LIMIT_MAX_REQUESTS` / `RATE_LIMIT_MODELS_MAX` / `RATE_LIMIT_WINDOW_SEC`.
4. Deploy the Worker:
   ```bash
   npx wrangler deploy --config worker/wrangler.toml
   ```
5. Verify the endpoints:
   - `GET https://<your-worker>.workers.dev/models` returns filtered free chat models.
   - `POST https://<your-worker>.workers.dev/` accepts `{ model, autoFallback, messages, systemContext }`.

### 2. GitHub Pages (Frontend)

1. Push changes on the `main` branch (`index.html`, `style.css`, `script.js`).
2. In GitHub **Repository Settings → Pages**, set source to **Deploy from a branch** (`main` / `/(root)`).
3. Live site URL: https://vishesh-cse.github.io/Campus-Smart-Assistant/
4. All visitors automatically connect to the configured default Worker URL, and can override or disconnect it anytime via **AI Help Desk → Configure API**.

## ⚠️ Known Limitations

- Academic data (attendance, timetable, assignments, study goals, chat history) is stored per browser in `localStorage` without cloud sync.
- Free-tier AI models depend on upstream UnoRouter provider availability and account quotas.

---

<div align="center">

**Campus Smart Assistant**

*Making campus life more organized, one feature at a time.*

</div>
