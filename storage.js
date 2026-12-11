"use strict";

/* ========================================
   CAMPUS SMART ASSISTANT
   Fast Persistent Storage Layer (IndexedDB + Lightweight Preferences)
======================================== */

(function (global) {
    const DB_NAME = "CampusAssistDB";
    const DB_VERSION = 1;
    const LEGACY_STORAGE_KEY = "campusSmartAssistant_v1";
    const PREFS_STORAGE_KEY = "campusSmartAssistant_prefs_v1";

    const DEFAULT_AI_PROXY_URL = "https://campus-assist-unorouter-proxy.vishesh-campus-assistant.workers.dev";
    const DEFAULT_AI_MODEL = "gemini-2.5-flash:free";

    const DATA_STORES = [
        "subjects",
        "attendanceRecords",
        "timetable",
        "assignments",
        "studyGoals",
        "notes",
        "aiChatHistory"
    ];

    let dbInstance = null;
    let storageMode = "indexeddb";
    let writeQueue = Promise.resolve();
    let statusListeners = [];

    function generateId() {
        if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
            return crypto.randomUUID();
        }
        return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    }

    function notifyStatus(state, detail = "") {
        for (const cb of statusListeners) {
            try {
                cb(state, detail);
            } catch {
                // Ignore listener errors.
            }
        }
    }

    function onStatusChange(callback) {
        if (typeof callback === "function") {
            statusListeners.push(callback);
        }
    }

    function isValidProxyUrl(value) {
        if (!value) return false;
        try {
            const parsed = new URL(value);
            if (parsed.protocol === "https:") return true;
            if (parsed.protocol === "http:" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")) {
                return true;
            }
            return false;
        } catch {
            return false;
        }
    }

    function defaultPreferences() {
        return {
            attendanceTarget: 75,
            theme: "dark",
            aiSettings: {
                proxyUrl: DEFAULT_AI_PROXY_URL,
                proxyDisabled: false,
                model: DEFAULT_AI_MODEL,
                selectedCategory: "all",
                autoFallback: true,
                includeAcademicContext: false
            }
        };
    }

    function sanitizePreferences(raw) {
        const defaults = defaultPreferences();
        const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
        const aiRaw = source.aiSettings && typeof source.aiSettings === "object" ? source.aiSettings : {};

        const target = Number(source.attendanceTarget);
        const validTarget = Number.isFinite(target) && target >= 1 && target <= 100 ? target : 75;

        const proxyDisabled = Boolean(aiRaw.proxyDisabled);
        const rawProxyUrl = String(aiRaw.proxyUrl ?? "").trim();
        const resolvedProxyUrl = proxyDisabled
            ? ""
            : isValidProxyUrl(rawProxyUrl)
                ? rawProxyUrl
                : DEFAULT_AI_PROXY_URL;

        let model = String(aiRaw.model ?? "").trim();
        if (!model || !model.toLowerCase().endsWith(":free")) {
            model = DEFAULT_AI_MODEL;
        } else if (resolvedProxyUrl === DEFAULT_AI_PROXY_URL && model === "unorouter/glm-4.5-flash:free") {
            model = DEFAULT_AI_MODEL;
        }

        const allowedCategories = new Set([
            "all",
            "general",
            "coding",
            "reasoning",
            "vision",
            "image",
            "translation",
            "embeddings",
            "specialized"
        ]);
        const selectedCategory = allowedCategories.has(aiRaw.selectedCategory) ? aiRaw.selectedCategory : "all";

        return {
            attendanceTarget: validTarget,
            theme: source.theme === "light" ? "light" : "dark",
            aiSettings: {
                proxyUrl: resolvedProxyUrl,
                proxyDisabled,
                model,
                selectedCategory,
                autoFallback: aiRaw.autoFallback !== false,
                includeAcademicContext: Boolean(aiRaw.includeAcademicContext)
            }
        };
    }

    function loadPreferences() {
        try {
            const raw = localStorage.getItem(PREFS_STORAGE_KEY);
            if (raw) {
                return sanitizePreferences(JSON.parse(raw));
            }
            const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
            if (legacy) {
                return sanitizePreferences(JSON.parse(legacy));
            }
        } catch {
            // Fall through to defaults.
        }
        return defaultPreferences();
    }

    function savePreferences(prefs) {
        const clean = sanitizePreferences(prefs);
        try {
            localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(clean));
            return true;
        } catch {
            return false;
        }
    }

    function sanitizeSubjectsAndAttendance(rawSubjects, rawAttendanceRecords) {
        const subjects = [];
        const attendanceMap = new Map();

        if (Array.isArray(rawAttendanceRecords)) {
            for (const rec of rawAttendanceRecords) {
                if (!rec || typeof rec !== "object" || !rec.subjectId) continue;
                const id = typeof rec.id === "string" && rec.id ? rec.id : generateId();
                const date = String(rec.date || new Date().toISOString());
                const status = rec.status === "Present" ? "Present" : "Absent";
                const dedupeKey = `${rec.subjectId}|${date}|${status}`;
                if (!attendanceMap.has(dedupeKey)) {
                    attendanceMap.set(dedupeKey, {
                        id,
                        subjectId: String(rec.subjectId),
                        date,
                        status
                    });
                }
            }
        }

        if (Array.isArray(rawSubjects)) {
            for (const item of rawSubjects) {
                if (!item || typeof item !== "object") continue;
                const subjectId = typeof item.id === "string" && item.id ? item.id : generateId();
                const total = Math.max(0, Math.floor(Number(item.total) || 0));
                const attended = Math.min(total, Math.max(0, Math.floor(Number(item.attended) || 0)));

                if (Array.isArray(item.history)) {
                    item.history.forEach((h, idx) => {
                        if (!h || typeof h !== "object") return;
                        const date = String(h.date || new Date().toISOString());
                        const status = h.status === "Present" ? "Present" : "Absent";
                        const dedupeKey = `${subjectId}|${date}|${status}`;
                        if (!attendanceMap.has(dedupeKey)) {
                            attendanceMap.set(dedupeKey, {
                                id: typeof h.id === "string" && h.id ? h.id : `att-${subjectId}-${idx}-${date}`,
                                subjectId,
                                date,
                                status
                            });
                        }
                    });
                }

                subjects.push({
                    id: subjectId,
                    name: String(item.name ?? "").trim() || "Untitled Subject",
                    code: String(item.code ?? "").trim(),
                    total,
                    attended,
                    updatedAt: String(item.updatedAt || new Date().toISOString())
                });
            }
        }

        const attendanceRecords = [...attendanceMap.values()].sort((a, b) =>
            String(a.date).localeCompare(String(b.date))
        );

        return { subjects, attendanceRecords };
    }

    function hydrateSubjects(subjects, attendanceRecords) {
        const grouped = new Map();
        for (const rec of attendanceRecords) {
            if (!grouped.has(rec.subjectId)) grouped.set(rec.subjectId, []);
            grouped.get(rec.subjectId).push({
                id: rec.id,
                date: rec.date,
                status: rec.status
            });
        }

        return subjects.map(subj => ({
            ...subj,
            history: grouped.get(subj.id) || []
        }));
    }

    function extractAttendanceRecords(subjects) {
        const seen = new Set();
        const records = [];
        for (const subj of subjects) {
            if (!Array.isArray(subj.history)) continue;
            subj.history.forEach((entry, idx) => {
                const date = String(entry.date || new Date().toISOString());
                const status = entry.status === "Present" ? "Present" : "Absent";
                const dedupeKey = `${subj.id}|${date}|${status}`;
                if (seen.has(dedupeKey)) return;
                seen.add(dedupeKey);
                records.push({
                    id: typeof entry.id === "string" && entry.id ? entry.id : `att-${subj.id}-${idx}-${date}`,
                    subjectId: subj.id,
                    date,
                    status
                });
            });
        }
        return records;
    }

    function sanitizeTimetable(items) {
        if (!Array.isArray(items)) return [];
        const seen = new Set();
        const result = [];
        for (const item of items) {
            if (!item || typeof item !== "object") continue;
            const id = typeof item.id === "string" && item.id ? item.id : generateId();
            if (seen.has(id)) continue;
            seen.add(id);
            result.push({
                id,
                name: String(item.name ?? "").trim() || "Untitled Class",
                day: String(item.day ?? "Monday"),
                startTime: String(item.startTime ?? "09:00"),
                endTime: String(item.endTime ?? "10:00"),
                room: String(item.room ?? "").trim(),
                updatedAt: String(item.updatedAt || new Date().toISOString())
            });
        }
        return result;
    }

    function sanitizeAssignments(items) {
        if (!Array.isArray(items)) return [];
        const seen = new Set();
        const result = [];
        for (const item of items) {
            if (!item || typeof item !== "object") continue;
            const id = typeof item.id === "string" && item.id ? item.id : generateId();
            if (seen.has(id)) continue;
            seen.add(id);
            result.push({
                id,
                title: String(item.title ?? "").trim() || "Untitled Assignment",
                subject: String(item.subject ?? "").trim(),
                dueDate: String(item.dueDate ?? ""),
                priority: ["Low", "Medium", "High"].includes(item.priority) ? item.priority : "Medium",
                completed: Boolean(item.completed),
                updatedAt: String(item.updatedAt || new Date().toISOString())
            });
        }
        return result;
    }

    function sanitizeStudyGoals(items) {
        if (!Array.isArray(items)) return [];
        const seen = new Set();
        const result = [];
        for (const item of items) {
            if (!item || typeof item !== "object") continue;
            const id = typeof item.id === "string" && item.id ? item.id : generateId();
            if (seen.has(id)) continue;
            seen.add(id);
            result.push({
                id,
                title: String(item.title ?? "").trim() || "Untitled Goal",
                minutes: Math.min(600, Math.max(5, Math.floor(Number(item.minutes) || 30))),
                completed: Boolean(item.completed),
                updatedAt: String(item.updatedAt || new Date().toISOString())
            });
        }
        return result;
    }

    function sanitizeNotes(items) {
        if (!Array.isArray(items)) return [];
        const seen = new Set();
        const result = [];
        for (const item of items) {
            if (!item || typeof item !== "object") continue;
            const id = typeof item.id === "string" && item.id ? item.id : generateId();
            if (seen.has(id)) continue;
            seen.add(id);
            const title = String(item.title ?? "").trim();
            const content = String(item.content ?? "").trim();
            if (!title && !content) continue;
            result.push({
                id,
                title: title || "Untitled Note",
                subject: String(item.subject ?? "").trim() || "General",
                content,
                createdAt: String(item.createdAt || new Date().toISOString()),
                updatedAt: String(item.updatedAt || new Date().toISOString())
            });
        }
        return result;
    }

    function sanitizeAiChatHistory(items) {
        if (!Array.isArray(items)) return [];
        const seen = new Set();
        const result = [];
        for (const item of items.slice(-60)) {
            if (!item || typeof item !== "object") continue;
            if (item.role !== "user" && item.role !== "assistant") continue;
            const content = String(item.content ?? "").trim();
            if (!content) continue;
            const id = typeof item.id === "string" && item.id ? item.id : generateId();
            if (seen.has(id)) continue;
            seen.add(id);
            result.push({
                id,
                role: item.role,
                content,
                model: typeof item.model === "string" ? item.model : "",
                modelName: typeof item.modelName === "string" ? item.modelName : "",
                fallbackUsed: Boolean(item.fallbackUsed),
                timestamp: String(item.timestamp || new Date().toISOString())
            });
        }
        return result;
    }

    function openDatabase() {
        return new Promise((resolve, reject) => {
            if (typeof indexedDB === "undefined") {
                reject(new Error("IndexedDB is not supported in this browser."));
                return;
            }

            const request = indexedDB.open(DB_NAME, DB_VERSION);

            request.onupgradeneeded = event => {
                const db = event.target.result;

                if (!db.objectStoreNames.contains("subjects")) {
                    const store = db.createObjectStore("subjects", { keyPath: "id" });
                    store.createIndex("by_name", "name", { unique: false });
                    store.createIndex("by_updatedAt", "updatedAt", { unique: false });
                }

                if (!db.objectStoreNames.contains("attendanceRecords")) {
                    const store = db.createObjectStore("attendanceRecords", { keyPath: "id" });
                    store.createIndex("by_subjectId", "subjectId", { unique: false });
                    store.createIndex("by_date", "date", { unique: false });
                    store.createIndex("by_subject_date", ["subjectId", "date"], { unique: false });
                }

                if (!db.objectStoreNames.contains("timetable")) {
                    const store = db.createObjectStore("timetable", { keyPath: "id" });
                    store.createIndex("by_day", "day", { unique: false });
                    store.createIndex("by_startTime", "startTime", { unique: false });
                }

                if (!db.objectStoreNames.contains("assignments")) {
                    const store = db.createObjectStore("assignments", { keyPath: "id" });
                    store.createIndex("by_dueDate", "dueDate", { unique: false });
                    store.createIndex("by_completed", "completed", { unique: false });
                    store.createIndex("by_subject", "subject", { unique: false });
                }

                if (!db.objectStoreNames.contains("studyGoals")) {
                    const store = db.createObjectStore("studyGoals", { keyPath: "id" });
                    store.createIndex("by_completed", "completed", { unique: false });
                    store.createIndex("by_updatedAt", "updatedAt", { unique: false });
                }

                if (!db.objectStoreNames.contains("notes")) {
                    const store = db.createObjectStore("notes", { keyPath: "id" });
                    store.createIndex("by_subject", "subject", { unique: false });
                    store.createIndex("by_updatedAt", "updatedAt", { unique: false });
                }

                if (!db.objectStoreNames.contains("aiChatHistory")) {
                    const store = db.createObjectStore("aiChatHistory", { keyPath: "id" });
                    store.createIndex("by_timestamp", "timestamp", { unique: false });
                    store.createIndex("by_role", "role", { unique: false });
                }

                if (!db.objectStoreNames.contains("meta")) {
                    db.createObjectStore("meta", { keyPath: "key" });
                }
            };

            request.onsuccess = event => {
                const db = event.target.result;
                db.onversionchange = () => {
                    db.close();
                    dbInstance = null;
                };
                resolve(db);
            };

            request.onerror = () => {
                reject(request.error || new Error("Failed to open IndexedDB."));
            };
        });
    }

    function readAllStores(db) {
        return new Promise((resolve, reject) => {
            const storeNames = [...DATA_STORES, "meta"];
            const tx = db.transaction(storeNames, "readonly");
            const result = {};

            for (const name of storeNames) {
                const req = tx.objectStore(name).getAll();
                req.onsuccess = () => {
                    result[name] = req.result || [];
                };
            }

            tx.oncomplete = () => resolve(result);
            tx.onerror = () => reject(tx.error || new Error("Failed reading IndexedDB stores."));
        });
    }

    function writeStoresSnapshot(db, storeDataMap, metaEntries = []) {
        return new Promise((resolve, reject) => {
            const storeNames = [...Object.keys(storeDataMap), "meta"];
            const tx = db.transaction(storeNames, "readwrite");

            for (const [storeName, records] of Object.entries(storeDataMap)) {
                const store = tx.objectStore(storeName);
                store.clear();
                for (const record of records) {
                    store.put(record);
                }
            }

            const metaStore = tx.objectStore("meta");
            for (const meta of metaEntries) {
                metaStore.put(meta);
            }
            metaStore.put({
                key: "syncState",
                schemaVersion: DB_VERSION,
                lastUpdatedAt: new Date().toISOString()
            });

            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error || new Error("Failed writing to IndexedDB."));
            tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted."));
        });
    }

    function loadLegacySnapshot() {
        try {
            const saved = localStorage.getItem(LEGACY_STORAGE_KEY);
            if (!saved) return null;
            const parsed = JSON.parse(saved);
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
            return parsed;
        } catch {
            return null;
        }
    }

    function saveLegacyFallback(appData) {
        try {
            localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify(appData));
            return true;
        } catch {
            return false;
        }
    }

    async function initAndLoad() {
        const prefs = loadPreferences();

        try {
            dbInstance = await openDatabase();
            storageMode = "indexeddb";

            let snapshot = await readAllStores(dbInstance);
            const metaMap = new Map((snapshot.meta || []).map(item => [item.key, item]));
            const isDbEmpty = DATA_STORES.every(name => (snapshot[name] || []).length === 0);

            // Migrate legacy LocalStorage data once if IndexedDB hasn't recorded migration yet.
            const legacy = !metaMap.has("migration_v1") ? loadLegacySnapshot() : null;
            if (legacy && isDbEmpty) {
                const migratedPrefs = sanitizePreferences(legacy);
                savePreferences(migratedPrefs);

                const { subjects, attendanceRecords } = sanitizeSubjectsAndAttendance(
                    legacy.subjects,
                    legacy.attendanceRecords
                );
                const timetable = sanitizeTimetable(legacy.timetable);
                const assignments = sanitizeAssignments(legacy.assignments);
                const studyGoals = sanitizeStudyGoals(legacy.studyGoals);
                const notes = sanitizeNotes(legacy.notes);
                const aiChatHistory = sanitizeAiChatHistory(legacy.aiChatHistory);

                await writeStoresSnapshot(
                    dbInstance,
                    {
                        subjects,
                        attendanceRecords,
                        timetable,
                        assignments,
                        studyGoals,
                        notes,
                        aiChatHistory
                    },
                    [
                        {
                            key: "migration_v1",
                            migratedAt: new Date().toISOString(),
                            source: LEGACY_STORAGE_KEY,
                            counts: {
                                subjects: subjects.length,
                                attendanceRecords: attendanceRecords.length,
                                timetable: timetable.length,
                                assignments: assignments.length,
                                studyGoals: studyGoals.length,
                                notes: notes.length,
                                aiChatHistory: aiChatHistory.length
                            }
                        }
                    ]
                );

                snapshot = await readAllStores(dbInstance);
                Object.assign(prefs, migratedPrefs);
            } else if (!metaMap.has("migration_v1")) {
                await writeStoresSnapshot(dbInstance, {}, [
                    {
                        key: "migration_v1",
                        migratedAt: new Date().toISOString(),
                        source: "fresh"
                    }
                ]);
            }

            savePreferences(prefs);

            const { subjects, attendanceRecords } = sanitizeSubjectsAndAttendance(
                snapshot.subjects,
                snapshot.attendanceRecords
            );
            const hydratedSubjects = hydrateSubjects(subjects, attendanceRecords);

            notifyStatus("saved", "IndexedDB ready");

            return {
                ...prefs,
                subjects: hydratedSubjects,
                timetable: sanitizeTimetable(snapshot.timetable),
                assignments: sanitizeAssignments(snapshot.assignments),
                studyGoals: sanitizeStudyGoals(snapshot.studyGoals),
                notes: sanitizeNotes(snapshot.notes),
                aiChatHistory: sanitizeAiChatHistory(snapshot.aiChatHistory),
                storageMode: "indexeddb"
            };
        } catch (error) {
            console.warn("IndexedDB unavailable; using LocalStorage fallback:", error);
            storageMode = "localstorage-fallback";
            notifyStatus("fallback", "Fallback storage active");

            const legacy = loadLegacySnapshot() || {};
            const { subjects, attendanceRecords } = sanitizeSubjectsAndAttendance(
                legacy.subjects,
                legacy.attendanceRecords
            );

            return {
                ...prefs,
                subjects: hydrateSubjects(subjects, attendanceRecords),
                timetable: sanitizeTimetable(legacy.timetable),
                assignments: sanitizeAssignments(legacy.assignments),
                studyGoals: sanitizeStudyGoals(legacy.studyGoals),
                notes: sanitizeNotes(legacy.notes),
                aiChatHistory: sanitizeAiChatHistory(legacy.aiChatHistory),
                storageMode: "localstorage-fallback"
            };
        }
    }

    function persistAppData(appData, storeSubset = DATA_STORES) {
        savePreferences({
            attendanceTarget: appData.attendanceTarget,
            theme: appData.theme,
            aiSettings: appData.aiSettings
        });

        if (storageMode !== "indexeddb" || !dbInstance) {
            saveLegacyFallback(appData);
            notifyStatus("saved", "Saved (fallback)");
            return Promise.resolve(true);
        }

        const storesToWrite = {};
        const wanted = new Set(storeSubset);

        if (wanted.has("subjects") || wanted.has("attendanceRecords")) {
            const cleanSubjects = (appData.subjects || []).map(subj => ({
                id: subj.id,
                name: subj.name,
                code: subj.code || "",
                total: Number(subj.total) || 0,
                attended: Number(subj.attended) || 0,
                updatedAt: subj.updatedAt || new Date().toISOString()
            }));
            storesToWrite.subjects = cleanSubjects;
            storesToWrite.attendanceRecords = extractAttendanceRecords(appData.subjects || []);
        }

        if (wanted.has("timetable")) {
            storesToWrite.timetable = sanitizeTimetable(appData.timetable);
        }
        if (wanted.has("assignments")) {
            storesToWrite.assignments = sanitizeAssignments(appData.assignments);
        }
        if (wanted.has("studyGoals")) {
            storesToWrite.studyGoals = sanitizeStudyGoals(appData.studyGoals);
        }
        if (wanted.has("notes")) {
            storesToWrite.notes = sanitizeNotes(appData.notes);
        }
        if (wanted.has("aiChatHistory")) {
            storesToWrite.aiChatHistory = sanitizeAiChatHistory(appData.aiChatHistory);
        }

        notifyStatus("saving", "Saving...");

        // Serialize async IndexedDB transactions to prevent race conditions during rapid clicks.
        writeQueue = writeQueue
            .then(() => writeStoresSnapshot(dbInstance, storesToWrite))
            .then(() => {
                notifyStatus("saved", "Saved in IndexedDB");
                return true;
            })
            .catch(err => {
                console.error("IndexedDB write failed:", err);
                saveLegacyFallback(appData);
                notifyStatus("error", "Storage write error");
                return false;
            });

        return writeQueue;
    }

    function exportBackup(appData) {
        return JSON.stringify(
            {
                app: "CampusSmartAssistant",
                schemaVersion: DB_VERSION,
                exportedAt: new Date().toISOString(),
                preferences: {
                    attendanceTarget: appData.attendanceTarget,
                    theme: appData.theme,
                    aiSettings: appData.aiSettings
                },
                data: {
                    subjects: appData.subjects || [],
                    timetable: appData.timetable || [],
                    assignments: appData.assignments || [],
                    studyGoals: appData.studyGoals || [],
                    notes: appData.notes || [],
                    aiChatHistory: appData.aiChatHistory || []
                }
            },
            null,
            2
        );
    }

    function mergeByKey(existing, incoming, keyFn) {
        const map = new Map();
        for (const item of existing) {
            map.set(keyFn(item), item);
        }
        let added = 0;
        for (const item of incoming) {
            const key = keyFn(item);
            if (!map.has(key)) {
                map.set(key, item);
                added++;
            }
        }
        return { items: [...map.values()], added };
    }

    async function importBackup(rawJsonText, currentAppData, mode = "merge") {
        let parsed;
        try {
            parsed = JSON.parse(rawJsonText);
        } catch {
            throw new Error("Invalid backup file. Please select a valid JSON backup.");
        }

        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new Error("Backup file has an unsupported format.");
        }

        const payload = parsed.data && typeof parsed.data === "object" ? parsed.data : parsed;
        const prefsSource = parsed.preferences && typeof parsed.preferences === "object" ? parsed.preferences : parsed;
        const cleanPrefs = sanitizePreferences(prefsSource);

        const incomingSubjPack = sanitizeSubjectsAndAttendance(
            payload.subjects,
            payload.attendanceRecords
        );
        const incomingSubjects = hydrateSubjects(
            incomingSubjPack.subjects,
            incomingSubjPack.attendanceRecords
        );
        const incomingTimetable = sanitizeTimetable(payload.timetable);
        const incomingAssignments = sanitizeAssignments(payload.assignments);
        const incomingGoals = sanitizeStudyGoals(payload.studyGoals);
        const incomingNotes = sanitizeNotes(payload.notes);
        const incomingChat = sanitizeAiChatHistory(payload.aiChatHistory);

        let nextData;
        if (mode === "replace") {
            nextData = {
                ...cleanPrefs,
                subjects: incomingSubjects,
                timetable: incomingTimetable,
                assignments: incomingAssignments,
                studyGoals: incomingGoals,
                notes: incomingNotes,
                aiChatHistory: incomingChat
            };
        } else {
            const existingSubjPack = sanitizeSubjectsAndAttendance(
                currentAppData.subjects,
                null
            );
            const mergedSubj = mergeByKey(
                existingSubjPack.subjects,
                incomingSubjPack.subjects,
                s => s.id
            );
            const mergedAtt = mergeByKey(
                existingSubjPack.attendanceRecords,
                incomingSubjPack.attendanceRecords,
                r => `${r.subjectId}|${r.date}|${r.status}`
            );

            // Recompute totals safely if merged history grew.
            const hydrated = hydrateSubjects(mergedSubj.items, mergedAtt.items).map(s => {
                if (s.history.length > s.total) {
                    return {
                        ...s,
                        total: s.history.length,
                        attended: s.history.filter(h => h.status === "Present").length
                    };
                }
                return s;
            });

            nextData = {
                attendanceTarget: currentAppData.attendanceTarget || cleanPrefs.attendanceTarget,
                theme: currentAppData.theme || cleanPrefs.theme,
                aiSettings: currentAppData.aiSettings || cleanPrefs.aiSettings,
                subjects: hydrated,
                timetable: mergeByKey(
                    currentAppData.timetable || [],
                    incomingTimetable,
                    t => `${t.id}|${t.day}|${t.startTime}`
                ).items,
                assignments: mergeByKey(
                    currentAppData.assignments || [],
                    incomingAssignments,
                    a => a.id
                ).items,
                studyGoals: mergeByKey(
                    currentAppData.studyGoals || [],
                    incomingGoals,
                    g => g.id
                ).items,
                notes: mergeByKey(
                    currentAppData.notes || [],
                    incomingNotes,
                    n => n.id
                ).items,
                aiChatHistory: mergeByKey(
                    currentAppData.aiChatHistory || [],
                    incomingChat,
                    c => c.id
                ).items
            };
        }

        await persistAppData(nextData, DATA_STORES);

        return {
            data: nextData,
            counts: {
                subjects: nextData.subjects.length,
                timetable: nextData.timetable.length,
                assignments: nextData.assignments.length,
                studyGoals: nextData.studyGoals.length,
                notes: nextData.notes.length,
                aiChatHistory: nextData.aiChatHistory.length
            }
        };
    }

    async function clearAllData(currentAppData) {
        const cleared = {
            attendanceTarget: currentAppData.attendanceTarget || 75,
            theme: currentAppData.theme || "dark",
            aiSettings: currentAppData.aiSettings || defaultPreferences().aiSettings,
            subjects: [],
            timetable: [],
            assignments: [],
            studyGoals: [],
            notes: [],
            aiChatHistory: []
        };

        await persistAppData(cleared, DATA_STORES);
        try {
            localStorage.removeItem(LEGACY_STORAGE_KEY);
        } catch {
            // Ignore.
        }
        return cleared;
    }

    async function getSchemaInfo() {
        const info = {
            dbName: DB_NAME,
            dbVersion: DB_VERSION,
            mode: storageMode,
            stores: DATA_STORES.concat("meta"),
            prefsKey: PREFS_STORAGE_KEY
        };
        if (dbInstance) {
            const snapshot = await readAllStores(dbInstance);
            info.counts = Object.fromEntries(
                DATA_STORES.map(name => [name, (snapshot[name] || []).length])
            );
            info.meta = snapshot.meta || [];
        }
        return info;
    }

    global.CampusStorage = {
        DB_NAME,
        DB_VERSION,
        LEGACY_STORAGE_KEY,
        PREFS_STORAGE_KEY,
        DEFAULT_AI_PROXY_URL,
        DEFAULT_AI_MODEL,
        DATA_STORES,
        generateId,
        isValidProxyUrl,
        defaultPreferences,
        sanitizePreferences,
        loadPreferences,
        savePreferences,
        initAndLoad,
        persistAppData,
        exportBackup,
        importBackup,
        clearAllData,
        getSchemaInfo,
        onStatusChange
    };
})(window);
