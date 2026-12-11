
# 🎓 Campus Smart Assistant

### A Smart Digital Companion for Students

Campus Smart Assistant is a responsive, client-first academic productivity platform built with **HTML, CSS, Vanilla JavaScript, and IndexedDB**, paired with a secure **Cloudflare Worker** proxy for **UnoRouter** free AI models.

- **Live Website:** https://vishesh-cse.github.io/Campus-Smart-Assistant/
- **Default AI Proxy:** `https://campus-assist-unorouter-proxy.vishesh-campus-assistant.workers.dev`

## ✨ Implemented Features

- **Dashboard**: Real-time overview of overall attendance percentage, today's scheduled classes, pending assignments, study goals progress, and quick actions.
- **Attendance Tracker**: Add/delete subjects, mark Present/Absent with timestamps, view session history, and calculate safe misses or required consecutive classes.
- **Timetable Manager**: Weekly schedule sorted chronologically by day and time with subject suggestions.
- **Assignments & Study Goals**: Track deadlines, priorities, completion status, and study session durations.
- **Study Notes**: Create, edit, delete, tag by subject, and search notes stored persistently in IndexedDB.
- **Multi-Category AI Model Hub**:
  - Connects automatically to the shared Cloudflare Worker proxy with manual proxy override support (**Configure API**).
  - Dynamic `GET /models` catalogue organized into 8 categories (**General Chat**, **Coding**, **Reasoning**, **Vision & Multimodal**, **Image Generation**, **Translation**, **Embeddings**, **Specialized Models**) with search, **Auto Select**, capability badges, and 5-minute caching.
  - Strict task compatibility: excludes NSFW, paid, and offline models; keeps image-generation (`POST /images`) and embeddings (`POST /embeddings`) separate from normal text chat (`POST /chat`); blocks vision attachments on text-only models.
  - Optional **Auto Fallback** (up to 3 compatible free model attempts on provider capacity/timeout errors, displaying which model answered, while never retrying auth, invalid-request, or account-quota errors).
- **Fast Persistent Storage (`IndexedDB`)**:
  - Versioned `CampusAssistDB` schema (`subjects`, `attendanceRecords`, `timetable`, `assignments`, `studyGoals`, `notes`, `aiChatHistory`, `meta`) with automatic migration from legacy `localStorage`, serialized async writes, JSON backup **Export / Import** (with duplicate prevention), and typed **Clear Data** confirmation.
  - Lightweight preferences (`theme`, `attendanceTarget`, `aiSettings`) stored in `localStorage` (`campusSmartAssistant_prefs_v1`).
- **Theme System & Responsive UI**: Persistent Dark/Light theme and mobile drawer navigation.

## 🛠️ Technology Stack

- **Frontend:** HTML5, CSS3, Vanilla JavaScript (`storage.js`, `script.js`)
- **Storage:** Browser IndexedDB (`CampusAssistDB`) + lightweight `localStorage` preferences
- **AI Backend Proxy:** Cloudflare Workers (`worker/unorouter-proxy.js`, `shared/unorouter-handler.mjs`) / Vercel Edge (`api/chat.mjs`)

## 🚧 Planned Modules

- CGPA Calculator, full Study Planner, Academic Analytics, and Calendar.

## 🚀 Deployment Instructions

### 1. Cloudflare Worker (UnoRouter Backend Proxy)

> Keep `UNOROUTER_API_KEY` strictly in Cloudflare Worker secrets—never commit it to Git or place it in frontend code.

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
5. Endpoints exposed by the updated Worker:
   - `GET /models` — filtered, categorized free online models.
   - `POST /` or `POST /chat` — text chat & vision completions with compatible fallback.
   - `POST /images` — image generation prompts (when free image models are available).
   - `POST /embeddings` — vector embedding generation.

### 2. GitHub Pages (Frontend)

1. Push changes on the `main` branch (`index.html`, `style.css`, `script.js`, `storage.js`).
2. In GitHub **Repository Settings → Pages**, set source to **Deploy from a branch** (`main` / `/(root)`).
3. Live site URL: https://vishesh-cse.github.io/Campus-Smart-Assistant/

## ⚠️ Known Limitations

- Data is stored locally in the user's browser (`IndexedDB` + `localStorage`) with manual JSON backup export/import and no automatic cloud sync yet.
- Free-tier AI models depend on upstream UnoRouter provider availability and account quotas; `/images` and `/embeddings` routes require deploying the updated `worker/` code to Cloudflare Workers.

---

<div align="center">

**Campus Smart Assistant**

*Making campus life more organized, one feature at a time.*

</div>
