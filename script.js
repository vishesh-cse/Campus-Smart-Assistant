"use strict";

/* ========================================
   CAMPUS SMART ASSISTANT
   Student MVP v1.0
   Frontend prototype with local storage
======================================== */

const MODEL_CACHE_KEY = "campusSmartAssistant_models_v1";
const DEFAULT_AI_PROXY_URL = window.CampusStorage?.DEFAULT_AI_PROXY_URL
    || "https://campus-assist-unorouter-proxy.vishesh-campus-assistant.workers.dev";
const DEFAULT_AI_MODEL = window.CampusStorage?.DEFAULT_AI_MODEL || "gemini-2.5-flash:free";
const MODEL_CACHE_TTL_MS = 5 * 60 * 1000;

const CATEGORY_LABELS = {
    all: "All Chat Models",
    general: "General Chat",
    coding: "Coding",
    reasoning: "Reasoning",
    vision: "Vision & Multimodal",
    image: "Image Generation",
    translation: "Translation",
    embeddings: "Embeddings",
    specialized: "Specialized Models"
};

const DEFAULT_DATA = {
    attendanceTarget: 75,
    subjects: [],
    timetable: [],
    assignments: [],
    studyGoals: [],
    notes: [],
    aiSettings: {
        proxyUrl: DEFAULT_AI_PROXY_URL,
        proxyDisabled: false,
        model: DEFAULT_AI_MODEL,
        selectedCategory: "all",
        autoFallback: true,
        includeAcademicContext: false
    },
    aiChatHistory: [],
    theme: "dark"
};

let appData = createInitialState();
let toastTimer = null;
let aiRequestInFlight = false;
let aiLastUsedModel = "";
let aiLastFallbackNotice = "";
let aiAttachedImageDataUrl = "";
let aiAttachedImageName = "";
let aiCatalogueState = {
    models: [],
    categories: [],
    loading: false,
    error: "",
    stale: false,
    fetchedAt: 0,
    proxyUrl: ""
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function createInitialState() {
    const prefs = window.CampusStorage
        ? window.CampusStorage.loadPreferences()
        : structuredClone(DEFAULT_DATA);
    return {
        ...structuredClone(DEFAULT_DATA),
        ...prefs,
        aiSettings: {
            ...structuredClone(DEFAULT_DATA.aiSettings),
            ...(prefs.aiSettings || {})
        }
    };
}

function generateId() {
    if (window.CampusStorage) {
        return window.CampusStorage.generateId();
    }
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return crypto.randomUUID();
    }
    return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function isValidProxyUrl(value) {
    if (window.CampusStorage) {
        return window.CampusStorage.isValidProxyUrl(value);
    }
    if (!value) return false;
    try {
        const parsed = new URL(value);
        if (parsed.protocol === "https:") return true;
        return parsed.protocol === "http:" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
    } catch {
        return false;
    }
}

function saveData(storeSubset) {
    if (window.CampusStorage) {
        window.CampusStorage.persistAppData(appData, storeSubset);
        updateStorageSummary();
        return true;
    }
    try {
        localStorage.setItem("campusSmartAssistant_v1", JSON.stringify(appData));
        return true;
    } catch (error) {
        console.error("Could not save data:", error);
        showToast("Could not save data. Check your browser storage.");
        return false;
    }
}

/* ========================================
   DATE AND GREETING
======================================== */

function updateDate() {
    const dateElement = $(".date-label");

    if (dateElement) {
        dateElement.textContent = new Date().toLocaleDateString("en-IN", {
            weekday: "short",
            day: "numeric",
            month: "short",
            year: "numeric"
        });
    }

    const heading = $(".welcome-section h1");

    if (heading) {
        const hour = new Date().getHours();

        let greeting = "Good evening";

        if (hour < 12) {
            greeting = "Good morning";
        } else if (hour < 17) {
            greeting = "Good afternoon";
        }

        heading.innerHTML = `${greeting}, <span>Student!</span>`;
    }
}

/* ========================================
   TOAST NOTIFICATIONS
======================================== */

function showToast(message) {
    let toast = $("#toast");

    if (!toast) {
        toast = document.createElement("div");
        toast.id = "toast";
        toast.className = "toast";
        toast.setAttribute("role", "status");
        toast.setAttribute("aria-live", "polite");
        document.body.appendChild(toast);
    }

    toast.textContent = message;
    toast.classList.add("visible");

    clearTimeout(toastTimer);

    toastTimer = setTimeout(() => {
        toast.classList.remove("visible");
    }, 3000);
}

/* ========================================
   THEME
======================================== */

function applyTheme() {
    const isLight = appData.theme === "light";
    document.body.classList.toggle("light-theme", isLight);

    const themeMeta = $('meta[name="theme-color"]');
    if (themeMeta) {
        themeMeta.setAttribute("content", isLight ? "#f4f6fb" : "#0b1020");
    }

    const button = $("#themeButton");

    if (button) {
        button.textContent = isLight ? "☀" : "☾";
        button.setAttribute(
            "aria-label",
            isLight ? "Switch to dark theme" : "Switch to light theme"
        );
        button.title = isLight ? "Light theme" : "Dark theme";
    }
}

function toggleTheme() {
    appData.theme = appData.theme === "light" ? "dark" : "light";
    saveData();
    applyTheme();

    showToast(
        appData.theme === "light" ? "Light theme enabled" : "Dark theme enabled"
    );
}

/* ========================================
   MOBILE SIDEBAR
======================================== */

function setupSidebar() {
    const sidebar = $(".sidebar");
    const menuButton = $("#menuButton");

    if (!sidebar || !menuButton) return;

    let overlay = $("#sidebarOverlay");

    if (!overlay) {
        overlay = document.createElement("button");
        overlay.id = "sidebarOverlay";
        overlay.type = "button";
        overlay.setAttribute("aria-label", "Close navigation menu");

        Object.assign(overlay.style, {
            display: "none",
            position: "fixed",
            inset: "0",
            zIndex: "90",
            width: "100%",
            height: "100%",
            border: "0",
            background: "rgba(0,0,0,0.5)"
        });

        document.body.appendChild(overlay);
    }

    function closeSidebar(restoreFocus = false) {
        if (!sidebar.classList.contains("open")) return;
        sidebar.classList.remove("open");
        overlay.style.display = "none";
        menuButton.setAttribute("aria-expanded", "false");
        if (restoreFocus) {
            menuButton.focus();
        }
    }

    menuButton.addEventListener("click", () => {
        const opening = !sidebar.classList.contains("open");

        sidebar.classList.toggle("open", opening);
        overlay.style.display = opening ? "block" : "none";
        menuButton.setAttribute("aria-expanded", String(opening));
    });

    overlay.addEventListener("click", () => closeSidebar(false));

    $$(".nav-item", sidebar).forEach(link => {
        link.addEventListener("click", () => closeSidebar(false));
    });

    document.addEventListener("keydown", event => {
        if (event.key === "Escape" && sidebar.classList.contains("open")) {
            closeSidebar(true);
        }
    });

    window.addEventListener("resize", () => {
        if (window.innerWidth > 850) {
            closeSidebar(false);
        }
    });
}

/* ========================================
   DIALOG AND FORMS
======================================== */

function getDialog() {
    let dialog = $("#appDialog");

    if (!dialog) {
        dialog = document.createElement("dialog");
        dialog.id = "appDialog";
        dialog.className = "app-dialog";

        const content = document.createElement("div");
        content.id = "dialogContent";

        dialog.appendChild(content);
        document.body.appendChild(dialog);
    }

    if (dialog.dataset.initialized !== "true") {
        dialog.addEventListener("click", event => {
            if (event.target === dialog || event.target.closest("[data-close-dialog]")) {
                dialog.close();
            }
        });
        dialog.dataset.initialized = "true";
    }

    return dialog;
}

function showModalSafe(dialog) {
    if (typeof dialog.showModal === "function") {
        if (!dialog.open) {
            dialog.showModal();
        }
    } else {
        showToast("Your browser does not support this dialog.");
    }
}

function openDialog(title, description, formFields, submitLabel, onSubmit) {
    const dialog = getDialog();
    const content = $("#dialogContent", dialog);

    content.innerHTML = `
        <div class="dialog-close-form">
            <button type="button" class="icon-button dialog-close" data-close-dialog
                    aria-label="Close dialog">&times;</button>
        </div>

        <h2 class="dialog-title">${escapeHTML(title)}</h2>
        <p class="dialog-description">${escapeHTML(description)}</p>

        <form id="dynamicForm">
            <div id="formFields"></div>
            <p class="dialog-error" id="formError" hidden></p>
            <button class="form-submit" type="submit">
                ${escapeHTML(submitLabel)}
            </button>
        </form>
    `;

    $("#formFields", content).innerHTML = formFields;

    const form = $("#dynamicForm", content);

    form.addEventListener("submit", event => {
        event.preventDefault();

        const values = Object.fromEntries(new FormData(form).entries());
        const error = onSubmit(values);

        if (typeof error === "string" && error) {
            const errorElement = $("#formError", content);
            errorElement.textContent = error;
            errorElement.hidden = false;
            return;
        }

        dialog.close();
    });

    showModalSafe(dialog);
}

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[character]);
}

function field(name, label, type = "text", options = {}) {
    const safeName = escapeHTML(name);
    const safeType = escapeHTML(type);
    const required = options.required === false ? "" : "required";
    const placeholder = options.placeholder
        ? `placeholder="${escapeHTML(options.placeholder)}"`
        : "";
    const listAttr = options.list ? `list="${escapeHTML(options.list)}"` : "";

    if (type === "select") {
        const choices = (options.choices || []).map(choice =>
            `<option value="${escapeHTML(choice.value)}">${escapeHTML(choice.label)}</option>`
        ).join("");

        return `
            <div class="form-group">
                <label for="${safeName}">${escapeHTML(label)}</label>
                <select id="${safeName}" name="${safeName}" ${required}>
                    ${choices}
                </select>
            </div>
        `;
    }

    if (type === "textarea") {
        return `
            <div class="form-group">
                <label for="${safeName}">${escapeHTML(label)}</label>
                <textarea
                    id="${safeName}"
                    name="${safeName}"
                    ${placeholder}
                    ${required}
                ></textarea>
            </div>
        `;
    }

    return `
        <div class="form-group">
            <label for="${safeName}">${escapeHTML(label)}</label>
            <input
                id="${safeName}"
                name="${safeName}"
                type="${safeType}"
                ${placeholder}
                ${listAttr}
                ${required}
                ${options.min !== undefined ? `min="${escapeHTML(options.min)}"` : ""}
                ${options.max !== undefined ? `max="${escapeHTML(options.max)}"` : ""}
                ${options.step !== undefined ? `step="${escapeHTML(options.step)}"` : ""}
            >
        </div>
    `;
}

/* ========================================
   ATTENDANCE CALCULATIONS
======================================== */

function getAttendance(subject) {
    const total = Number(subject.total) || 0;
    const attended = Number(subject.attended) || 0;

    const percentage = total > 0 ? (attended / total) * 100 : 0;
    const target = Number(appData.attendanceTarget) || 75;

    let needed = 0;

    if (percentage < target && target < 100) {
        needed = Math.max(
            0,
            Math.ceil((target * total / 100 - attended) / (1 - target / 100))
        );
    } else if (percentage < target && target === 100) {
        needed = total - attended;
    }

    let safeMisses = 0;

    if (percentage >= target && target > 0) {
        safeMisses = Math.max(
            0,
            Math.floor(attended / (target / 100) - total + 1e-9)
        );
    }

    return {
        total,
        attended,
        percentage,
        needed,
        safeMisses,
        target
    };
}

function addSubject() {
    openDialog(
        "Add a Subject",
        "Create a subject to start tracking your attendance.",
        `
            ${field("subjectName", "Subject name", "text", {
                placeholder: "e.g. Engineering Physics"
            })}
            ${field("subjectCode", "Subject code (optional)", "text", {
                required: false,
                placeholder: "e.g. BSC-101"
            })}
            ${field("target", "Attendance target (%)", "number", {
                min: 1,
                max: 100,
                step: 1,
                required: true
            })}
        `,
        "Add Subject",
        values => {
            const name = values.subjectName.trim();
            const target = Number(values.target);

            if (!name) return "Please enter a subject name.";
            if (!Number.isFinite(target) || target < 1 || target > 100) {
                return "Target must be between 1 and 100.";
            }

            appData.attendanceTarget = target;

            appData.subjects.push({
                id: generateId(),
                name,
                code: (values.subjectCode ?? "").trim(),
                total: 0,
                attended: 0,
                history: []
            });

            saveData();
            renderDashboard();
            showToast(`${name} added successfully.`);
        }
    );

    const targetInput = $("#target");

    if (targetInput) {
        targetInput.value = appData.attendanceTarget;
    }
}

function recordAttendance(subjectId, present) {
    const subject = appData.subjects.find(item => item.id === subjectId);
    if (!subject) return;

    subject.total += 1;

    if (present) {
        subject.attended += 1;
    }

    subject.history.push({
        date: new Date().toISOString(),
        status: present ? "Present" : "Absent"
    });

    saveData();
    renderDashboard();

    showToast(
        `${present ? "Present" : "Absent"} recorded for ${subject.name}.`
    );
}

function deleteSubject(subjectId) {
    const subject = appData.subjects.find(item => item.id === subjectId);
    if (!subject) return;

    if (!confirm(`Delete ${subject.name} and its attendance history?`)) return;

    appData.subjects = appData.subjects.filter(item => item.id !== subjectId);
    saveData();
    renderDashboard();
    showToast("Subject deleted.");
}

/* ========================================
   TIMETABLE
======================================== */

const DAYS = [
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday"
];

function addTimetableClass() {
    const subjectNames = [...new Set(appData.subjects.map(subject => subject.name).filter(Boolean))];
    const datalist = subjectNames.length
        ? `<datalist id="subjectSuggestions">${subjectNames.map(name => `<option value="${escapeHTML(name)}"></option>`).join("")}</datalist>`
        : "";

    openDialog(
        "Add a Class",
        "Add a class to your weekly timetable.",
        `
            ${field("className", "Class / subject name", "text", {
                placeholder: "e.g. Mathematics",
                list: subjectNames.length ? "subjectSuggestions" : ""
            })}
            ${datalist}
            ${field("day", "Day", "select", {
                choices: DAYS.map(day => ({ value: day, label: day }))
            })}
            <div class="form-row">
                ${field("startTime", "Start time", "time")}
                ${field("endTime", "End time", "time")}
            </div>
            ${field("room", "Room / location (optional)", "text", {
                required: false,
                placeholder: "e.g. Room 204"
            })}
        `,
        "Add to Timetable",
        values => {
            const name = (values.className ?? "").trim();
            const startTime = (values.startTime ?? "").trim();
            const endTime = (values.endTime ?? "").trim();

            if (!name) return "Please enter a class or subject name.";
            if (!DAYS.includes(values.day)) return "Please select a valid day.";
            if (!startTime || !endTime) return "Please enter both start and end times.";
            if (endTime <= startTime) {
                return "End time must be after start time.";
            }

            appData.timetable.push({
                id: generateId(),
                name,
                day: values.day,
                startTime,
                endTime,
                room: (values.room ?? "").trim()
            });

            saveData();
            renderDashboard();
            showToast("Class added to your timetable.");
        }
    );
}

/* ========================================
   ASSIGNMENTS
======================================== */

function addAssignment() {
    openDialog(
        "Add an Assignment",
        "Keep track of your upcoming academic deadlines.",
        `
            ${field("assignmentTitle", "Assignment title", "text", {
                placeholder: "e.g. Physics worksheet"
            })}
            ${field("assignmentSubject", "Subject", "text", {
                placeholder: "e.g. Engineering Physics"
            })}
            ${field("dueDate", "Due date", "date")}
            ${field("priority", "Priority", "select", {
                choices: [
                    { value: "Low", label: "Low" },
                    { value: "Medium", label: "Medium" },
                    { value: "High", label: "High" }
                ]
            })}
        `,
        "Save Assignment",
        values => {
            const title = (values.assignmentTitle ?? "").trim();
            const subject = (values.assignmentSubject ?? "").trim();
            const dueDate = (values.dueDate ?? "").trim();
            const priority = ["Low", "Medium", "High"].includes(values.priority)
                ? values.priority
                : "Medium";

            if (!title) return "Please enter an assignment title.";
            if (!subject) return "Please enter a subject.";
            if (!dueDate || Number.isNaN(Date.parse(dueDate))) {
                return "Please choose a valid due date.";
            }

            appData.assignments.push({
                id: generateId(),
                title,
                subject,
                dueDate,
                priority,
                completed: false
            });

            saveData();
            renderDashboard();
            showToast("Assignment added.");
        }
    );
}

function toggleAssignment(assignmentId) {
    const assignment = appData.assignments.find(item => item.id === assignmentId);
    if (!assignment) return;

    assignment.completed = !assignment.completed;
    saveData();
    renderDashboard();

    showToast(assignment.completed ? "Assignment completed!" : "Marked as pending.");
}

function deleteAssignment(assignmentId) {
    appData.assignments = appData.assignments.filter(
        item => item.id !== assignmentId
    );

    saveData();
    renderDashboard();
    showToast("Assignment deleted.");
}

/* ========================================
   STUDY GOALS
======================================== */

function addStudyGoal() {
    openDialog(
        "Add a Study Goal",
        "Set a small, achievable goal for your study session.",
        `
            ${field("goalTitle", "Study goal", "text", {
                placeholder: "e.g. Revise Schrödinger equation"
            })}
            ${field("goalMinutes", "Planned minutes", "number", {
                min: 5,
                max: 600,
                step: 5
            })}
        `,
        "Save Goal",
        values => {
            const title = (values.goalTitle ?? "").trim();
            const minutes = Number(values.goalMinutes);

            if (!title) return "Please enter a study goal.";
            if (!Number.isFinite(minutes) || minutes < 5 || minutes > 600) {
                return "Enter a study duration between 5 and 600 minutes.";
            }

            appData.studyGoals.push({
                id: generateId(),
                title,
                minutes: Math.round(minutes),
                completed: false
            });

            saveData();
            renderDashboard();
            showToast("Study goal added.");
        }
    );
}

function toggleStudyGoal(goalId) {
    const goal = appData.studyGoals.find(item => item.id === goalId);
    if (!goal) return;

    goal.completed = !goal.completed;
    saveData();
    renderDashboard();

    showToast(goal.completed ? "Study goal completed!" : "Goal marked incomplete.");
}

function deleteStudyGoal(goalId) {
    appData.studyGoals = appData.studyGoals.filter(item => item.id !== goalId);
    saveData();
    renderDashboard();
    showToast("Study goal deleted.");
}

/* ========================================
   RENDER ATTENDANCE
======================================== */

function renderAttendance() {
    const container = $("#attendanceContent");
    if (!container) return;

    if (appData.subjects.length === 0) {
        container.innerHTML = `
            <div class="attendance-empty">
                <div class="empty-icon">◉</div>
                <div>
                    <h3>No subjects added yet</h3>
                    <p>Add your subjects to track attendance, calculate percentages,
                    and estimate how many classes you need to reach your target.</p>
                </div>
            </div>
        `;
        return;
    }

    container.innerHTML = `
        <div class="subject-list">
            ${appData.subjects.map(subject => {
                const stats = getAttendance(subject);
                const percentage = stats.total ? stats.percentage : 0;
                const safePercentage = Math.max(0, Math.min(100, percentage));
                const meetsTarget = stats.total > 0 && percentage >= stats.target;

                let guidance;

                if (stats.total === 0) {
                    guidance = "Record your first class to start tracking.";
                } else if (meetsTarget) {
                    guidance = `You can miss approximately ${stats.safeMisses} more class(es) and stay at your target, assuming no other classes are missed.`;
                } else {
                    guidance = `Attend the next ${stats.needed} consecutive class(es) to reach your target, assuming you miss none.`;
                }

                return `
                    <article class="subject-row">
                        <div class="subject-row-top">
                            <div>
                                <div class="subject-name">${escapeHTML(subject.name)}</div>
                                <div class="list-item-meta">${escapeHTML(subject.code || "Subject")}</div>
                            </div>
                            <div class="subject-percent">
                                ${stats.total ? percentage.toFixed(1) + "%" : "N/A"}
                            </div>
                        </div>

                        <div class="progress-track" role="progressbar"
                            aria-label="${escapeHTML(subject.name)} attendance"
                            aria-valuemin="0" aria-valuemax="100"
                            aria-valuenow="${safePercentage}">
                            <div class="progress-fill"
                                style="width:${safePercentage}%"></div>
                        </div>

                        <div class="subject-row-bottom">
                            <span>Present: ${stats.attended} / ${stats.total}</span>
                            <span>Target: ${stats.target}%</span>
                        </div>

                        <p class="list-item-meta">${escapeHTML(guidance)}</p>

                        <div class="subject-actions">
                            <button class="small-button"
                                data-action="present" data-id="${escapeHTML(subject.id)}">
                                + Present
                            </button>
                            <button class="small-button"
                                data-action="absent" data-id="${escapeHTML(subject.id)}">
                                + Absent
                            </button>
                            <button class="small-button"
                                data-action="history" data-id="${escapeHTML(subject.id)}">
                                History
                            </button>
                            <button class="small-button danger"
                                data-action="delete-subject" data-id="${escapeHTML(subject.id)}">
                                Delete
                            </button>
                        </div>
                    </article>
                `;
            }).join("")}
        </div>
    `;
}

/* ========================================
   RENDER TIMETABLE
======================================== */

function renderTimetable() {
    const container = $("#timetableContent");
    if (!container) return;

    if (appData.timetable.length === 0) {
        container.innerHTML = `
            <div class="empty-state">
                <div class="empty-icon">▦</div>
                <h3>Your timetable is empty</h3>
                <p>Add your weekly classes to organize your day.</p>
                <button class="secondary-button" data-action="add-class">
                    + Add Class
                </button>
            </div>
        `;
        return;
    }

    const todayIndex = (new Date().getDay() + 6) % 7;
    const today = DAYS[todayIndex];

    const classes = [...appData.timetable].sort((a, b) =>
        DAYS.indexOf(a.day) - DAYS.indexOf(b.day) ||
        a.startTime.localeCompare(b.startTime)
    );

    container.innerHTML = `
        <div class="class-list">
            ${classes.map(item => `
                <div class="list-item">
                    <div>
                        <div class="list-item-title">${escapeHTML(item.name)}</div>
                        <div class="list-item-meta">
                            ${escapeHTML(item.day)} ·
                            ${escapeHTML(item.startTime)} to ${escapeHTML(item.endTime)}
                            ${item.room ? " · " + escapeHTML(item.room) : ""}
                            ${item.day === today ? " · Today" : ""}
                        </div>
                    </div>
                    <button class="small-button danger"
                        data-action="delete-class" data-id="${escapeHTML(item.id)}">
                        Remove
                    </button>
                </div>
            `).join("")}
        </div>
    `;
}

/* ========================================
   RENDER ASSIGNMENTS
======================================== */

function renderAssignments() {
    const container = $("#assignmentsContent");
    if (!container) return;

    if (appData.assignments.length === 0) {
        container.innerHTML = `
            <div class="empty-state">
                <div class="empty-icon">▤</div>
                <h3>No assignments yet</h3>
                <p>Add your assignments and their deadlines to stay organized.</p>
                <button class="secondary-button" data-action="add-assignment">
                    + Add Assignment
                </button>
            </div>
        `;
        return;
    }

    const assignments = [...appData.assignments].sort((a, b) =>
        a.completed - b.completed ||
        (a.dueDate || "9999").localeCompare(b.dueDate || "9999")
    );

    container.innerHTML = `
        <div class="assignment-list">
            ${assignments.map(item => `
                <div class="list-item">
                    <div>
                        <div class="list-item-title">
                            ${item.completed ? "✓ " : ""}
                            ${escapeHTML(item.title)}
                        </div>
                        <div class="list-item-meta">
                            ${escapeHTML(item.subject || "General")}
                            · Due: ${escapeHTML(item.dueDate || "Not set")}
                            · ${escapeHTML(item.priority)}
                        </div>
                    </div>
                    <div class="subject-actions">
                        <button class="small-button"
                            data-action="toggle-assignment" data-id="${escapeHTML(item.id)}">
                            ${item.completed ? "Undo" : "Done"}
                        </button>
                        <button class="small-button danger"
                            data-action="delete-assignment" data-id="${escapeHTML(item.id)}">
                            ×
                        </button>
                    </div>
                </div>
            `).join("")}
        </div>
    `;
}

/* ========================================
   RENDER STUDY GOALS
======================================== */

function renderStudyGoals() {
    const container = $("#studyGoalsContent");
    if (!container) return;

    if (appData.studyGoals.length === 0) {
        container.innerHTML = `
            <div class="empty-state">
                <div class="empty-icon">◎</div>
                <h3>No study goals yet</h3>
                <p>Add a focused study goal and track your progress.</p>
                <button class="secondary-button" data-action="add-goal">
                    + Add Study Goal
                </button>
            </div>
        `;
        return;
    }

    container.innerHTML = `
        <div class="assignment-list">
            ${appData.studyGoals.map(goal => `
                <div class="list-item">
                    <div>
                        <div class="list-item-title">
                            ${goal.completed ? "✓ " : ""}
                            ${escapeHTML(goal.title)}
                        </div>
                        <div class="list-item-meta">
                            Planned: ${goal.minutes} minutes
                        </div>
                    </div>
                    <div class="subject-actions">
                        <button class="small-button"
                            data-action="toggle-goal" data-id="${escapeHTML(goal.id)}">
                            ${goal.completed ? "Undo" : "Complete"}
                        </button>
                        <button class="small-button danger"
                            data-action="delete-goal" data-id="${escapeHTML(goal.id)}">
                            ×
                        </button>
                    </div>
                </div>
            `).join("")}
        </div>
    `;
}

/* ========================================
   DASHBOARD STATS
======================================== */

function renderDashboardStats() {
    const totalClasses = appData.subjects.reduce(
        (sum, subject) => sum + (Number(subject.total) || 0), 0
    );

    const totalPresent = appData.subjects.reduce(
        (sum, subject) => sum + (Number(subject.attended) || 0), 0
    );

    const overallAttendance = totalClasses > 0
        ? (totalPresent / totalClasses) * 100
        : null;

    const attendanceValue = $("#attendanceValue");
    if (attendanceValue) {
        attendanceValue.textContent = overallAttendance === null
            ? "--"
            : overallAttendance.toFixed(1);
    }

    const attendanceUnit = $("#attendanceUnit");
    if (attendanceUnit) {
        attendanceUnit.style.display = overallAttendance === null ? "none" : "";
    }

    const attendanceDesc = $("#attendanceDesc");
    if (attendanceDesc) {
        if (appData.subjects.length === 0) {
            attendanceDesc.textContent = "Add subjects to track attendance";
        } else if (totalClasses === 0) {
            attendanceDesc.textContent = `Tracking ${appData.subjects.length} subject(s) · no classes marked yet`;
        } else {
            attendanceDesc.textContent = `${totalPresent} of ${totalClasses} classes attended`;
        }
    }

    const todayIndex = (new Date().getDay() + 6) % 7;
    const today = DAYS[todayIndex];

    const todayClasses = appData.timetable.filter(item => item.day === today).length;
    const todayValue = $("#classCount");

    if (todayValue) todayValue.textContent = todayClasses;

    const classDesc = $("#classDesc");
    if (classDesc) {
        classDesc.textContent = appData.timetable.length === 0
            ? "Classes in your schedule today"
            : `${todayClasses} today · ${appData.timetable.length} total weekly`;
    }

    const pending = appData.assignments.filter(item => !item.completed).length;
    const assignmentValue = $("#assignmentCount");

    if (assignmentValue) assignmentValue.textContent = pending;

    const assignmentDesc = $("#assignmentDesc");
    if (assignmentDesc) {
        const completedCount = appData.assignments.length - pending;
        assignmentDesc.textContent = appData.assignments.length === 0
            ? "Pending assignments"
            : `${pending} pending · ${completedCount} completed`;
    }

    const completedGoals = appData.studyGoals.filter(item => item.completed).length;
    const goalValue = $("#goalCount");

    if (goalValue) {
        goalValue.textContent = `${completedGoals}/${appData.studyGoals.length}`;
    }

    const goalDesc = $("#goalDesc");
    if (goalDesc) {
        goalDesc.textContent = appData.studyGoals.length === 0
            ? "Add study goals to track progress"
            : `${completedGoals} of ${appData.studyGoals.length} goals completed`;
    }
}

/* ========================================
   STUDY NOTES (INDEXEDDB)
======================================== */

function openNoteDialog(existingNote = null) {
    const isEdit = Boolean(existingNote);
    const subjectNames = [...new Set(appData.subjects.map(s => s.name).filter(Boolean))];
    const datalist = subjectNames.length
        ? `<datalist id="noteSubjectSuggestions">${subjectNames.map(name => `<option value="${escapeHTML(name)}"></option>`).join("")}</datalist>`
        : "";

    openDialog(
        isEdit ? "Edit Study Note" : "Add Study Note",
        "Notes are saved persistently in IndexedDB on this browser.",
        `
            ${field("noteTitle", "Note title", "text", {
                placeholder: "e.g. Binary Search Complexity"
            })}
            ${field("noteSubject", "Subject / category", "text", {
                required: false,
                placeholder: "e.g. Data Structures",
                list: subjectNames.length ? "noteSubjectSuggestions" : ""
            })}
            ${datalist}
            ${field("noteContent", "Note content", "textarea", {
                placeholder: "Write key points, formulas, or exam revision notes..."
            })}
        `,
        isEdit ? "Save Changes" : "Save Note",
        values => {
            const title = (values.noteTitle ?? "").trim();
            const subject = (values.noteSubject ?? "").trim() || "General";
            const content = (values.noteContent ?? "").trim();

            if (!title) return "Please enter a note title.";
            if (!content) return "Please enter note content.";

            const now = new Date().toISOString();
            if (isEdit) {
                const target = appData.notes.find(n => n.id === existingNote.id);
                if (target) {
                    target.title = title;
                    target.subject = subject;
                    target.content = content;
                    target.updatedAt = now;
                }
            } else {
                appData.notes.unshift({
                    id: generateId(),
                    title,
                    subject,
                    content,
                    createdAt: now,
                    updatedAt: now
                });
            }

            saveData(["notes"]);
            renderNotes();
            showToast(isEdit ? "Note updated." : "Note saved to IndexedDB.");
        }
    );

    if (isEdit) {
        const t = $("#noteTitle");
        const s = $("#noteSubject");
        const c = $("#noteContent");
        if (t) t.value = existingNote.title || "";
        if (s) s.value = existingNote.subject || "";
        if (c) c.value = existingNote.content || "";
    }
}

function deleteNote(noteId) {
    const note = appData.notes.find(n => n.id === noteId);
    if (!note) return;
    appData.notes = appData.notes.filter(n => n.id !== noteId);
    saveData(["notes"]);
    renderNotes();
    showToast("Note deleted.");
}

function renderNotes() {
    const container = $("#notesContent");
    if (!container) return;

    const searchInput = $("#notesSearchInput");
    const query = (searchInput?.value || "").trim().toLowerCase();
    const notes = [...(appData.notes || [])].sort((a, b) =>
        String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""))
    );

    if (notes.length === 0) {
        container.innerHTML = `
            <div class="empty-state">
                <div class="empty-icon">▤</div>
                <h3>No study notes yet</h3>
                <p>Save lecture takeaways, formulas, or exam summaries locally in IndexedDB.</p>
                <button class="secondary-button" type="button" data-action="add-note">+ Add Note</button>
            </div>
        `;
        return;
    }

    const filtered = notes.filter(note =>
        !query ||
        note.title.toLowerCase().includes(query) ||
        note.subject.toLowerCase().includes(query) ||
        note.content.toLowerCase().includes(query)
    );

    if (filtered.length === 0) {
        container.innerHTML = `<div class="model-empty">No notes match "${escapeHTML(query)}".</div>`;
        return;
    }

    container.innerHTML = `
        <div class="notes-grid">
            ${filtered.map(note => `
                <article class="note-card">
                    <div class="note-card-header">
                        <div>
                            <div class="list-item-title">${escapeHTML(note.title)}</div>
                            <div class="list-item-meta">${escapeHTML(note.subject || "General")}</div>
                        </div>
                        <div class="subject-actions">
                            <button class="small-button" type="button" data-action="edit-note" data-id="${escapeHTML(note.id)}">Edit</button>
                            <button class="small-button danger" type="button" data-action="delete-note" data-id="${escapeHTML(note.id)}">×</button>
                        </div>
                    </div>
                    <p class="note-card-body">${escapeHTML(note.content)}</p>
                </article>
            `).join("")}
        </div>
    `;
}

/* ========================================
   PERSISTENT STORAGE & BACKUPS
======================================== */

function updateStorageSummary() {
    const summary = $("#storageSummary");
    if (!summary) return;
    const subjectsCount = (appData.subjects || []).length;
    const classesCount = (appData.timetable || []).length;
    const assignmentsCount = (appData.assignments || []).length;
    const goalsCount = (appData.studyGoals || []).length;
    const notesCount = (appData.notes || []).length;
    const chatCount = (appData.aiChatHistory || []).length;
    const modeLabel = appData.storageMode === "localstorage-fallback" ? "Fallback Storage" : "IndexedDB";

    summary.textContent =
        `${modeLabel}: ${subjectsCount} subject(s) · ${classesCount} class(es) · ${assignmentsCount} assignment(s) · ${goalsCount} goal(s) · ${notesCount} note(s) · ${chatCount} AI message(s)`;
}

function updateStorageStatusPill(state, detail) {
    const pill = $("#storageStatusPill");
    const text = $("#storageStatusText");
    if (!pill || !text) return;
    pill.classList.toggle("connected", state === "saved");
    text.textContent = detail || (state === "saving" ? "Saving..." : "IndexedDB ready");
}

function exportAppBackup() {
    if (!window.CampusStorage) return;
    const json = window.CampusStorage.exportBackup(appData);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const dateSlug = new Date().toISOString().slice(0, 10);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `CampusAssist_Backup_${dateSlug}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    showToast("Backup JSON exported.");
}

async function importAppBackupText(rawText) {
    if (!window.CampusStorage) return;
    openDialog(
        "Import Backup",
        "Choose how to restore this backup into IndexedDB.",
        `
            ${field("importMode", "Import mode", "select", {
                choices: [
                    { value: "merge", label: "Merge with existing records (prevent duplicates)" },
                    { value: "replace", label: "Replace current records with backup" }
                ]
            })}
        `,
        "Restore Backup",
        values => {
            const mode = values.importMode === "replace" ? "replace" : "merge";
            window.CampusStorage.importBackup(rawText, appData, mode)
                .then(result => {
                    appData = { ...result.data, storageMode: appData.storageMode };
                    applyTheme();
                    renderDashboard();
                    showToast(
                        `Backup restored (${result.counts.subjects} subjects, ${result.counts.notes} notes).`
                    );
                })
                .catch(err => {
                    showToast(err?.message || "Could not import backup.");
                });
        }
    );
}

function confirmClearAllData() {
    openDialog(
        "Clear All Stored Data?",
        "This permanently deletes all saved subjects, attendance history, timetable classes, assignments, study goals, notes, and AI chat history from IndexedDB.",
        `
            ${field("confirmDeleteText", "Type DELETE to confirm", "text", {
                placeholder: "DELETE"
            })}
        `,
        "Yes, Delete All Data",
        values => {
            if ((values.confirmDeleteText ?? "").trim().toUpperCase() !== "DELETE") {
                return "Please type DELETE to confirm clearing your data.";
            }

            if (window.CampusStorage) {
                window.CampusStorage.clearAllData(appData).then(cleared => {
                    appData = { ...cleared, storageMode: appData.storageMode };
                    aiLastUsedModel = "";
                    aiLastFallbackNotice = "";
                    renderDashboard();
                    showToast("All stored data cleared.");
                });
            }
        }
    );
}

function renderDashboard() {
    renderDashboardStats();
    renderAttendance();
    renderTimetable();
    renderAssignments();
    renderStudyGoals();
    renderNotes();
    renderAiHelpDesk();
    updateStorageSummary();
}

/* ========================================
   AI HELP DESK (UNOROUTER PROXY)
======================================== */

function formatAiMessageHtml(text) {
    return escapeHTML(text)
        .replace(/`([^`]+)`/g, "<code>$1</code>")
        .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
        .replace(/\n/g, "<br>");
}

function setAiError(message = "") {
    const banner = $("#aiErrorBanner");
    if (!banner) return;
    banner.textContent = message;
    banner.hidden = !message;
}

function buildAcademicContextSummary() {
    const lines = [];

    if (appData.subjects.length > 0) {
        const subjectLines = appData.subjects.slice(0, 8).map(subject => {
            const stats = getAttendance(subject);
            const pct = stats.total > 0 ? `${stats.percentage.toFixed(1)}%` : "no classes yet";
            return `- ${subject.name}: ${stats.attended}/${stats.total} (${pct}, target ${stats.target}%)`;
        });
        lines.push(`Subjects:\n${subjectLines.join("\n")}`);
    }

    const pendingAssignments = appData.assignments.filter(item => !item.completed).slice(0, 8);
    if (pendingAssignments.length > 0) {
        const assignmentLines = pendingAssignments.map(
            item => `- ${item.title} (${item.subject || "General"}, due ${item.dueDate || "unscheduled"}, ${item.priority})`
        );
        lines.push(`Pending assignments:\n${assignmentLines.join("\n")}`);
    }

    const openGoals = appData.studyGoals.filter(item => !item.completed).slice(0, 8);
    if (openGoals.length > 0) {
        const goalLines = openGoals.map(goal => `- ${goal.title} (${goal.minutes} min)`);
        lines.push(`Active study goals:\n${goalLines.join("\n")}`);
    }

    return lines.join("\n\n").slice(0, 1800);
}

function formatAiModelName(modelId) {
    if (!modelId) return "Gemini 2.5 Flash";
    const found = aiCatalogueState.models.find(item => item.id === modelId);
    if (found && found.name) return found.name;

    const withoutProvider = String(modelId).includes("/")
        ? String(modelId).split("/").slice(1).join("/")
        : String(modelId);
    return withoutProvider
        .replace(/:free$/i, "")
        .split(/[-_]+/)
        .filter(Boolean)
        .map(part => {
            if (/^\d+(\.\d+)?$/.test(part)) return part;
            if (/^\d+[bm]$/i.test(part)) return part.toUpperCase();
            if (/^(it|ai|vl|pro|plus|mini|nano|flash|lite|coder)$/i.test(part)) {
                return part.length <= 2 ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1).toLowerCase();
            }
            if (/^(gpt|glm|llm|qwen|r1|v3|v4)$/i.test(part)) return part.toUpperCase();
            return part[0].toUpperCase() + part.slice(1);
        })
        .join(" ");
}

function resolveWorkerRouteUrl(proxyUrl, routeName) {
    const url = new URL(proxyUrl);
    if (url.pathname === "/" || url.pathname === "") {
        url.pathname = routeName === "chat" ? "/" : `/${routeName}`;
    } else if (url.pathname.endsWith("/api/chat")) {
        if (routeName !== "chat") {
            url.searchParams.set("route", routeName);
        }
    } else if (url.pathname.endsWith("/chat")) {
        url.pathname = routeName === "chat"
            ? url.pathname
            : url.pathname.replace(/\/chat$/, `/${routeName}`);
    } else if (routeName !== "chat") {
        url.pathname = `${url.pathname.replace(/\/+$/, "")}/${routeName}`;
    }
    return url.toString();
}

function readCachedModels(proxyUrl) {
    try {
        const raw = sessionStorage.getItem(MODEL_CACHE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || parsed.proxyUrl !== proxyUrl || !Array.isArray(parsed.models)) {
            return null;
        }
        if (Date.now() - Number(parsed.fetchedAt || 0) >= MODEL_CACHE_TTL_MS) {
            return null;
        }
        return parsed;
    } catch {
        return null;
    }
}

function writeCachedModels(proxyUrl, models, fetchedAt) {
    try {
        sessionStorage.setItem(
            MODEL_CACHE_KEY,
            JSON.stringify({ proxyUrl, models, fetchedAt })
        );
    } catch {
        // Ignore sessionStorage quota issues.
    }
}

const CLIENT_NSFW_PATTERN = /(nsfw|uncensored|erotic|erotica|lewd|hentai|porn|xxx|18\+|adult-only|explicit|nudity|fetish|pony|ntr-mix|stheno|fustercluck)/i;
const CLIENT_EMBEDDING_PATTERN = /(^voyage-|^text-embedding|^bge-|^e5-|^gte-|embed|embedding|rerank)/i;
const CLIENT_IMAGE_PATTERN = /(dall-e|imagen|flux|stable-diffusion|sdxl|midjourney|recraft|ideogram|image-gen|txt2img|kolors|hidream|agnes-image|absolutereality|albedobase-xl|anything-v5|deliberate|dreamshaper|flat-2d-animerge|icbinp|juggernaut-xl|nova-anime-xl|quiet-goodnight-xl|rev-animated)/i;
const CLIENT_TRANSLATE_PATTERN = /(translate|translation)/i;
const CLIENT_CODING_PATTERN = /(coder|codestral|swe-|tagflow-code|devstral|starcoder|codellama)/i;
const CLIENT_VISION_PATTERN = /(-vl\b|vl-|4\.6v|minicpm|vision|multimodal)/i;
const CLIENT_MULTIMODAL_FAMILY_PATTERN = /^(gemini-(2\.5|3(\.\d+)?)-flash|gpt-(4o|4\.1|5|6))/i;
const CLIENT_REASONING_PATTERN = /(reasoning|calibration|\bqwq\b|\bo[134]\b|thinking|deepseek-v4|intern-s1-pro|intern-s2-preview-397b|nemotron-3-ultra|mercury-decide)/i;
const CLIENT_SPECIALIZED_PATTERN = /(safeguard|dots-3-note|jais|typhoon|plamo|sea-lion|allam|homura|nailong|darksoul|luminous|meromero|moonlight|nevoria|violet-lotus|chimerax|robotics|moderation)/i;

const PREFERRED_GENERAL_MODELS = [
    "gemini-2.5-flash:free",
    "gemini-3-flash:free",
    "gemini-2.5-flash-lite:free",
    "gemini-3.5-flash:free",
    "gpt-4o-mini:free",
    "gpt-4.1-mini:free",
    "gpt-5-mini:free",
    "gemma-4-31b:free",
    "glm-4.5-flash:free",
    "llama-3.1-8b:free",
    "mistral-small:free"
];

function inferClientModelMeta(id) {
    let category = "general";
    let endpointType = "chat";
    const capabilities = [];

    if (CLIENT_EMBEDDING_PATTERN.test(id)) {
        category = "embeddings";
        endpointType = "embeddings";
        capabilities.push("embeddings");
    } else if (CLIENT_IMAGE_PATTERN.test(id) && !CLIENT_VISION_PATTERN.test(id)) {
        category = "image";
        endpointType = "images";
        capabilities.push("imageGen");
    } else if (CLIENT_TRANSLATE_PATTERN.test(id)) {
        category = "translation";
        capabilities.push("chat", "translation");
    } else if (CLIENT_CODING_PATTERN.test(id)) {
        category = "coding";
        capabilities.push("chat", "coding");
    } else if (CLIENT_VISION_PATTERN.test(id)) {
        category = "vision";
        capabilities.push("chat", "vision");
    } else if (CLIENT_REASONING_PATTERN.test(id)) {
        category = "reasoning";
        capabilities.push("chat", "reasoning");
    } else if (CLIENT_SPECIALIZED_PATTERN.test(id)) {
        category = "specialized";
        capabilities.push("chat", "specialized");
    } else {
        category = "general";
        capabilities.push("chat");
        if (CLIENT_MULTIMODAL_FAMILY_PATTERN.test(id)) {
            capabilities.push("vision");
        }
    }

    return {
        category,
        categoryLabel: CATEGORY_LABELS[category] || "General Chat",
        endpointType,
        capabilities
    };
}

function pickPreferredChatModel(models) {
    for (const preferredId of PREFERRED_GENERAL_MODELS) {
        const hit = models.find(item => item.id === preferredId && item.endpointType === "chat");
        if (hit) return hit;
    }
    return models.find(item => item.endpointType === "chat" && item.category === "general")
        || models.find(item => item.endpointType === "chat")
        || models[0];
}

function sanitizeCatalogueModels(rawModels) {
    if (!Array.isArray(rawModels)) return [];
    const seen = new Set();
    const list = [];

    for (const item of rawModels) {
        if (!item || typeof item !== "object") continue;
        const id = typeof item.id === "string" ? item.id.trim() : "";
        if (!id || !id.toLowerCase().endsWith(":free") || item.available === false) continue;
        if (CLIENT_NSFW_PATTERN.test(`${id} ${String(item.name || "")}`)) continue;
        if (seen.has(id)) continue;
        seen.add(id);

        const inferred = inferClientModelMeta(id);
        const hasServerCategory = Boolean(item.category && CATEGORY_LABELS[item.category]);
        const category = hasServerCategory ? item.category : inferred.category;
        const endpointType = ["chat", "images", "embeddings"].includes(item.endpointType)
            ? item.endpointType
            : inferred.endpointType;
        const capabilities = Array.isArray(item.capabilities) && item.capabilities.length
            ? item.capabilities.map(c => String(c))
            : inferred.capabilities;

        list.push({
            id,
            name: typeof item.name === "string" && item.name.trim()
                ? item.name.trim()
                : formatAiModelName(id),
            category,
            categoryLabel: item.categoryLabel || CATEGORY_LABELS[category] || "General Chat",
            capabilities,
            endpointType,
            description: typeof item.description === "string" && item.description
                ? item.description
                : `${CATEGORY_LABELS[category] || "General Chat"} free model.`,
            verifiedVia: typeof item.verifiedVia === "string" ? item.verifiedVia : "live-catalog",
            available: true,
            status: typeof item.status === "string" && item.status ? item.status : "online",
            isDefault: id === DEFAULT_AI_MODEL || Boolean(item.isDefault)
        });
    }

    return list;
}

function getModelMetadata(modelId) {
    const found = aiCatalogueState.models.find(item => item.id === modelId);
    if (found) return found;

    return {
        id: modelId || DEFAULT_AI_MODEL,
        name: formatAiModelName(modelId || DEFAULT_AI_MODEL),
        category: "general",
        categoryLabel: CATEGORY_LABELS.general,
        capabilities: modelId === DEFAULT_AI_MODEL ? ["chat", "vision"] : ["chat"],
        endpointType: "chat",
        description: "Default free academic chat model.",
        verifiedVia: "default",
        available: true,
        status: "online",
        isDefault: (modelId || DEFAULT_AI_MODEL) === DEFAULT_AI_MODEL
    };
}

function formatCapabilityLabel(cap) {
    switch (cap) {
        case "chat": return "Text Chat";
        case "coding": return "Coding";
        case "reasoning": return "Reasoning";
        case "vision": return "Vision";
        case "imageGen": return "Image Gen";
        case "translation": return "Translation";
        case "embeddings": return "Embeddings";
        case "specialized": return "Specialized";
        default: return cap;
    }
}

function getDisplayCatalogueList() {
    if (aiCatalogueState.models.length > 0) {
        return aiCatalogueState.models;
    }

    const currentId = appData.aiSettings?.model || DEFAULT_AI_MODEL;
    const list = [getModelMetadata(DEFAULT_AI_MODEL)];
    if (currentId !== DEFAULT_AI_MODEL && currentId.toLowerCase().endsWith(":free")) {
        list.push(getModelMetadata(currentId));
    }
    return list;
}

function getCategoryFilteredModels(category = appData.aiSettings?.selectedCategory || "all") {
    const all = getDisplayCatalogueList();
    if (category === "all") {
        // Never mix image-generation or embedding models into the normal text-chat selector.
        return all.filter(item => item.endpointType === "chat");
    }
    if (category === "vision") {
        return all.filter(item => item.endpointType === "chat" && (item.category === "vision" || item.capabilities.includes("vision")));
    }
    return all.filter(item => item.category === category);
}

async function fetchAvailableModels({ force = false, quiet = true } = {}) {
    const settings = appData.aiSettings || DEFAULT_DATA.aiSettings;
    const proxyUrl = settings.proxyUrl;

    if (settings.proxyDisabled || !isValidProxyUrl(proxyUrl)) {
        aiCatalogueState = {
            models: [],
            categories: [],
            loading: false,
            error: "",
            stale: false,
            fetchedAt: 0,
            proxyUrl: ""
        };
        renderModelPicker();
        return;
    }

    const now = Date.now();
    const inMemoryValid =
        !force &&
        aiCatalogueState.proxyUrl === proxyUrl &&
        aiCatalogueState.models.length > 0 &&
        now - aiCatalogueState.fetchedAt < MODEL_CACHE_TTL_MS;

    if (inMemoryValid) {
        renderModelPicker();
        return;
    }

    if (!force) {
        const sessionCached = readCachedModels(proxyUrl);
        if (sessionCached && sessionCached.models.length > 0) {
            aiCatalogueState = {
                models: sanitizeCatalogueModels(sessionCached.models),
                categories: [],
                loading: false,
                error: "",
                stale: false,
                fetchedAt: sessionCached.fetchedAt,
                proxyUrl
            };
            renderModelPicker();
            return;
        }
    }

    aiCatalogueState = {
        ...aiCatalogueState,
        loading: true,
        error: "",
        proxyUrl
    };
    renderModelPicker();

    const refreshBtn = $("#aiRefreshModelsBtn");
    if (refreshBtn) refreshBtn.disabled = true;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 12000);

    try {
        let modelsUrl = resolveWorkerRouteUrl(proxyUrl, "models");
        if (force) {
            const urlObj = new URL(modelsUrl);
            urlObj.searchParams.set("refresh", "1");
            modelsUrl = urlObj.toString();
        }

        const response = await fetch(modelsUrl, {
            method: "GET",
            signal: controller.signal
        });

        let data = null;
        try {
            data = await response.json();
        } catch {
            data = null;
        }

        if (!response.ok) {
            throw new Error(data?.error || `Catalogue returned HTTP ${response.status}.`);
        }

        const models = sanitizeCatalogueModels(data?.models);
        if (models.length === 0) {
            aiCatalogueState = {
                models: [],
                categories: Array.isArray(data?.categories) ? data.categories : [],
                loading: false,
                error: "No compatible free models were returned. Using default model.",
                stale: false,
                fetchedAt: now,
                proxyUrl
            };
        } else {
            aiCatalogueState = {
                models,
                categories: Array.isArray(data?.categories) ? data.categories : [],
                loading: false,
                error: "",
                stale: Boolean(data?.stale),
                fetchedAt: now,
                proxyUrl
            };
            writeCachedModels(proxyUrl, models, now);

            const currentExists = models.some(item => item.id === appData.aiSettings.model);
            if (!currentExists) {
                const fallbackDefault = pickPreferredChatModel(models);
                if (fallbackDefault) {
                    appData.aiSettings.model = fallbackDefault.id;
                    saveData();
                }
            }

            if (!quiet) {
                showToast(`Loaded ${models.length} verified free model(s).`);
            }
        }
    } catch (error) {
        const message = error?.name === "AbortError"
            ? "Model catalogue timed out — using default model."
            : "Catalogue unavailable — using default free model.";
        aiCatalogueState = {
            ...aiCatalogueState,
            loading: false,
            error: message,
            proxyUrl
        };
        if (!quiet) {
            showToast(message);
        }
    } finally {
        clearTimeout(timeoutId);
        if (refreshBtn) refreshBtn.disabled = false;
        renderAiHelpDesk();
    }
}

function closeModelDropdown(restoreFocus = false) {
    const dropdown = $("#aiModelDropdown");
    const trigger = $("#aiModelTrigger");
    if (!dropdown || dropdown.hidden) return;
    dropdown.hidden = true;
    if (trigger) {
        trigger.setAttribute("aria-expanded", "false");
        if (restoreFocus) trigger.focus();
    }
}

function openModelDropdown() {
    const dropdown = $("#aiModelDropdown");
    const trigger = $("#aiModelTrigger");
    const searchInput = $("#aiModelSearch");
    if (!dropdown || !trigger) return;

    dropdown.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    renderModelPicker();

    if (searchInput) {
        searchInput.focus();
    }
}

function selectAiCategory(categoryId) {
    if (!CATEGORY_LABELS[categoryId]) return;
    appData.aiSettings.selectedCategory = categoryId;

    const categoryModels = getCategoryFilteredModels(categoryId);
    const currentMeta = getModelMetadata(appData.aiSettings.model);
    const currentMatches =
        categoryModels.some(m => m.id === currentMeta.id) ||
        (categoryId === "all" && currentMeta.endpointType === "chat");

    if (!currentMatches && categoryModels.length > 0) {
        const preferred = categoryModels.find(m => m.id === DEFAULT_AI_MODEL) || categoryModels[0];
        appData.aiSettings.model = preferred.id;
    }

    aiLastFallbackNotice = "";
    setAiError("");
    saveData();
    renderAiHelpDesk();
}

function autoSelectModelForCategory() {
    const category = appData.aiSettings?.selectedCategory || "all";
    const candidates = getCategoryFilteredModels(category);
    if (candidates.length === 0) {
        showToast(`No online free models are currently available in ${CATEGORY_LABELS[category] || "this category"}.`);
        return;
    }

    const recommended =
        category === "all" || category === "general"
            ? pickPreferredChatModel(candidates)
            : candidates[0];

    appData.aiSettings.model = recommended.id;
    aiLastFallbackNotice = "";
    aiLastUsedModel = "";
    saveData();
    renderAiHelpDesk();
    showToast(`Auto-selected: ${recommended.name}`);
}

function selectAiModel(modelId) {
    if (!modelId || !modelId.toLowerCase().endsWith(":free")) return;
    const meta = getModelMetadata(modelId);

    if (aiAttachedImageDataUrl && !meta.capabilities.includes("vision")) {
        clearVisionAttachment();
        showToast("Removed attached image because the selected model is text-only.");
    }

    appData.aiSettings.model = modelId;
    if (meta.endpointType === "images") {
        appData.aiSettings.selectedCategory = "image";
    } else if (meta.endpointType === "embeddings") {
        appData.aiSettings.selectedCategory = "embeddings";
    }
    aiLastFallbackNotice = "";
    aiLastUsedModel = "";
    setAiError("");
    saveData();
    closeModelDropdown(true);
    renderAiHelpDesk();
    showToast(`Model selected: ${meta.name}`);
}

function clearVisionAttachment() {
    aiAttachedImageDataUrl = "";
    aiAttachedImageName = "";
    const fileInput = $("#aiVisionFileInput");
    if (fileInput) fileInput.value = "";
    renderVisionBar();
}

function renderVisionBar() {
    const settings = appData.aiSettings || DEFAULT_DATA.aiSettings;
    const meta = getModelMetadata(settings.model);
    const bar = $("#aiVisionBar");
    const label = $("#aiVisionFileLabel");
    const clearBtn = $("#aiVisionClearBtn");

    if (!bar) return;
    const supportsVision = meta.endpointType === "chat" && meta.capabilities.includes("vision");
    bar.hidden = !supportsVision;

    if (label) {
        label.textContent = aiAttachedImageName ? `Attached: ${aiAttachedImageName}` : "No image attached";
    }
    if (clearBtn) {
        clearBtn.hidden = !aiAttachedImageDataUrl;
    }
}

function renderModelPicker() {
    const settings = appData.aiSettings || DEFAULT_DATA.aiSettings;
    const isConnected = !settings.proxyDisabled && isValidProxyUrl(settings.proxyUrl);
    const selectedCategory = CATEGORY_LABELS[settings.selectedCategory] ? settings.selectedCategory : "all";
    const selectedId = settings.model || DEFAULT_AI_MODEL;
    const selectedMeta = getModelMetadata(selectedId);

    $$("[data-ai-category]").forEach(btn => {
        btn.classList.toggle("active", btn.dataset.aiCategory === selectedCategory);
    });

    const catLabelEl = $("#aiSelectedCategoryLabel");
    if (catLabelEl) {
        catLabelEl.textContent = selectedMeta.categoryLabel || CATEGORY_LABELS[selectedCategory];
    }

    const nameEl = $("#aiSelectedModelName");
    if (nameEl) nameEl.textContent = selectedMeta.name;

    const badgeEl = $("#aiSelectedModelBadge");
    if (badgeEl) {
        if (!isConnected) {
            badgeEl.textContent = "Offline";
            badgeEl.classList.add("muted");
        } else if (aiCatalogueState.loading) {
            badgeEl.textContent = "Checking...";
            badgeEl.classList.remove("muted");
        } else if (aiCatalogueState.error) {
            badgeEl.textContent = "Default · Free";
            badgeEl.classList.remove("muted");
        } else {
            badgeEl.textContent = selectedId === DEFAULT_AI_MODEL ? "Online · Default" : "Online · Free";
            badgeEl.classList.remove("muted");
        }
    }

    const descEl = $("#aiSelectedDescription");
    if (descEl) {
        descEl.textContent = selectedMeta.description || CATEGORY_LABELS[selectedMeta.category];
    }

    const capsEl = $("#aiSelectedCapabilities");
    if (capsEl) {
        capsEl.innerHTML = (selectedMeta.capabilities || ["chat"])
            .map(cap => `<span class="ai-cap-chip">${escapeHTML(formatCapabilityLabel(cap))}</span>`)
            .join("");
    }

    const statusEl = $("#aiCatalogueStatus");
    const categoryModels = getCategoryFilteredModels(selectedCategory);
    if (statusEl) {
        if (!isConnected) {
            statusEl.textContent = "Connect a proxy to fetch live free models.";
        } else if (aiCatalogueState.loading) {
            statusEl.textContent = "Loading live free models...";
        } else if (aiCatalogueState.error) {
            statusEl.textContent = aiCatalogueState.error;
        } else if (categoryModels.length === 0) {
            statusEl.textContent = `No online free models currently available in ${CATEGORY_LABELS[selectedCategory]}.`;
        } else {
            const staleNote = aiCatalogueState.stale ? " (cached)" : "";
            statusEl.textContent = `${categoryModels.length} model(s) in ${CATEGORY_LABELS[selectedCategory]}${staleNote}`;
        }
    }

    const listEl = $("#aiModelList");
    if (!listEl) return;

    const searchEl = $("#aiModelSearch");
    const query = (searchEl?.value || "").trim().toLowerCase();
    const filtered = categoryModels.filter(item =>
        !query ||
        item.name.toLowerCase().includes(query) ||
        item.id.toLowerCase().includes(query) ||
        (item.categoryLabel || "").toLowerCase().includes(query) ||
        (item.description || "").toLowerCase().includes(query)
    );

    if (filtered.length === 0) {
        const emptyMsg = categoryModels.length === 0
            ? `No verified online free models in ${CATEGORY_LABELS[selectedCategory]} right now.`
            : `No models in ${CATEGORY_LABELS[selectedCategory]} match "${escapeHTML(query)}".`;
        listEl.innerHTML = `<div class="model-empty">${emptyMsg}</div>`;
        return;
    }

    listEl.innerHTML = filtered.map(item => {
        const isSelected = item.id === selectedId;
        const statusLabel = item.id === DEFAULT_AI_MODEL ? "Online · Default" : "Online · Free";
        return `
            <button
                type="button"
                class="model-option${isSelected ? " selected" : ""}"
                role="option"
                aria-selected="${isSelected ? "true" : "false"}"
                data-select-model="${escapeHTML(item.id)}"
            >
                <span class="model-option-info">
                    <span class="model-option-name">${isSelected ? "✓ " : ""}${escapeHTML(item.name)}</span>
                    <span class="model-option-id">${escapeHTML(item.id)} · ${escapeHTML(item.categoryLabel || "")}</span>
                </span>
                <span class="model-option-status">${escapeHTML(statusLabel)}</span>
            </button>
        `;
    }).join("");
}

function configureAiHelpDesk() {
    openDialog(
        "Configure AI Proxy",
        "All visitors use the shared Cloudflare Worker by default. You can override it with your own Worker URL or leave it blank to disconnect. UNOROUTER_API_KEY stays strictly on the server.",
        `
            ${field("proxyUrl", "Backend Proxy Endpoint URL", "url", {
                required: false,
                placeholder: DEFAULT_AI_PROXY_URL
            })}
            <div class="subject-actions">
                <button type="button" class="small-button" id="resetProxyDefaultBtn">
                    Use Default Cloudflare Worker
                </button>
            </div>
        `,
        "Save Proxy Settings",
        values => {
            const proxyUrl = (values.proxyUrl ?? "").trim();

            if (proxyUrl && !isValidProxyUrl(proxyUrl)) {
                return "Enter a valid https:// proxy URL (or http://localhost for local testing).";
            }

            const prevUrl = appData.aiSettings.proxyUrl;
            appData.aiSettings.proxyUrl = proxyUrl;
            appData.aiSettings.proxyDisabled = !proxyUrl;
            saveData();
            setAiError("");
            aiLastFallbackNotice = "";
            renderAiHelpDesk();

            if (proxyUrl && proxyUrl !== prevUrl) {
                fetchAvailableModels({ force: true, quiet: true });
            } else if (!proxyUrl) {
                aiCatalogueState = {
                    models: [],
                    categories: [],
                    loading: false,
                    error: "",
                    stale: false,
                    fetchedAt: 0,
                    proxyUrl: ""
                };
                renderAiHelpDesk();
            }

            showToast(proxyUrl ? "UnoRouter proxy endpoint saved." : "Proxy disconnected.");
        }
    );

    const urlInput = $("#proxyUrl");
    if (urlInput) {
        urlInput.value = appData.aiSettings.proxyUrl || "";
    }

    const resetBtn = $("#resetProxyDefaultBtn");
    if (resetBtn && urlInput) {
        resetBtn.addEventListener("click", () => {
            urlInput.value = DEFAULT_AI_PROXY_URL;
            urlInput.focus();
        });
    }
}

function clearAiChat() {
    if (appData.aiChatHistory.length === 0) {
        showToast("Chat history is already empty.");
        return;
    }

    appData.aiChatHistory = [];
    aiLastUsedModel = "";
    aiLastFallbackNotice = "";
    saveData(["aiChatHistory"]);
    setAiError("");
    renderAiHelpDesk();
    showToast("AI Help Desk conversation cleared.");
}

function renderAiHelpDesk() {
    const settings = appData.aiSettings || DEFAULT_DATA.aiSettings;
    const isConnected = !settings.proxyDisabled && isValidProxyUrl(settings.proxyUrl);
    const selectedCategory = CATEGORY_LABELS[settings.selectedCategory] ? settings.selectedCategory : "all";
    const selectedId = settings.model || DEFAULT_AI_MODEL;
    const selectedMeta = getModelMetadata(selectedId);

    const statusPill = $("#aiStatusPill");
    const statusText = $("#aiStatusText");
    if (statusPill && statusText) {
        statusPill.classList.toggle("connected", isConnected);
        statusText.textContent = isConnected ? "Proxy connected" : "Disconnected";
    }

    const banner = $("#aiConfigBanner");
    if (banner) {
        banner.hidden = isConnected;
    }

    const fallbackToggle = $("#aiAutoFallbackToggle");
    if (fallbackToggle) {
        fallbackToggle.checked = settings.autoFallback !== false;
    }

    const fallbackNoticeEl = $("#aiFallbackNotice");
    if (fallbackNoticeEl) {
        fallbackNoticeEl.textContent = aiLastFallbackNotice;
        fallbackNoticeEl.hidden = !aiLastFallbackNotice;
    }

    // Switch visible workspace cleanly based on active category / model endpointType.
    const isImageMode = selectedCategory === "image" || selectedMeta.endpointType === "images";
    const isEmbeddingsMode = !isImageMode && (selectedCategory === "embeddings" || selectedMeta.endpointType === "embeddings");

    const chatWorkspace = $("#aiChatWorkspace");
    const imageWorkspace = $("#aiImageWorkspace");
    const embeddingsWorkspace = $("#aiEmbeddingsWorkspace");
    if (chatWorkspace) chatWorkspace.hidden = isImageMode || isEmbeddingsMode;
    if (imageWorkspace) imageWorkspace.hidden = !isImageMode;
    if (embeddingsWorkspace) embeddingsWorkspace.hidden = !isEmbeddingsMode;

    const imageMeta = $("#aiImageStatusMeta");
    if (imageMeta && isImageMode) {
        const imageModels = getCategoryFilteredModels("image");
        imageMeta.textContent = imageModels.length > 0
            ? `Image model: ${selectedMeta.name} (${selectedId})`
            : "No verified free image-generation models are currently online in UnoRouter.";
    }

    const embMeta = $("#aiEmbeddingsMeta");
    if (embMeta && isEmbeddingsMode) {
        const embModels = getCategoryFilteredModels("embeddings");
        embMeta.textContent = embModels.length > 0
            ? `Embedding model: ${selectedMeta.name} (${selectedId})`
            : "No verified free embedding models are currently online in UnoRouter.";
    }

    const modelMeta = $("#aiModelMeta");
    if (modelMeta) {
        const lastUsedNote = aiLastUsedModel && aiLastUsedModel !== selectedId
            ? ` · Last used: ${formatAiModelName(aiLastUsedModel)}`
            : "";
        modelMeta.textContent = `Selected: ${selectedMeta.name} (${selectedId})${lastUsedNote}`;
    }

    const contextToggle = $("#aiContextToggle");
    if (contextToggle) {
        contextToggle.checked = Boolean(settings.includeAcademicContext);
    }

    const clearButton = $("#aiClearButton");
    if (clearButton) {
        clearButton.disabled = appData.aiChatHistory.length === 0;
    }

    renderModelPicker();
    renderVisionBar();

    const container = $("#aiChatMessages");
    if (!container) return;

    if (appData.aiChatHistory.length === 0) {
        container.innerHTML = `
            <div class="empty-state ai-empty-state">
                <div class="empty-icon">✳</div>
                <h3>${isConnected ? "Ask your first academic question" : "AI Help Desk is disconnected"}</h3>
                <p>
                    ${isConnected
                        ? "Filter by category, select a compatible free model, or paste notes to summarize."
                        : "Click Connect Proxy above to reconnect the shared Cloudflare Worker or your custom endpoint."}
                </p>
            </div>
        `;
        return;
    }

    container.innerHTML = appData.aiChatHistory.map(message => {
        const isUser = message.role === "user";
        const modelDisplay = message.modelName || (message.model ? formatAiModelName(message.model) : "");
        const fallbackBadge = !isUser && message.fallbackUsed ? " (fallback)" : "";
        const label = isUser ? "You" : `AI Help Desk${modelDisplay ? ` · ${modelDisplay}${fallbackBadge}` : ""}`;
        const timeText = message.timestamp
            ? new Date(message.timestamp).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })
            : "";

        return `
            <article class="ai-message ${isUser ? "user" : "assistant"}">
                <div class="ai-message-meta">
                    <span>${escapeHTML(label)}</span>
                    ${timeText ? `<span>${escapeHTML(timeText)}</span>` : ""}
                </div>
                <div class="ai-message-body">${formatAiMessageHtml(message.content)}</div>
            </article>
        `;
    }).join("");

    container.scrollTop = container.scrollHeight;
}

async function sendAiPrompt(rawPrompt) {
    if (aiRequestInFlight) return;

    const prompt = String(rawPrompt ?? "").trim();
    if (!prompt) {
        setAiError("Please enter a question or prompt before sending.");
        return;
    }
    if (prompt.length > 4000) {
        setAiError("Prompt must be 4000 characters or fewer.");
        return;
    }

    const settings = appData.aiSettings || DEFAULT_DATA.aiSettings;
    if (settings.proxyDisabled || !isValidProxyUrl(settings.proxyUrl)) {
        setAiError("No UnoRouter proxy URL is active. Click \"Connect Proxy\" to enable the AI Help Desk.");
        showToast("Connect the AI proxy first.");
        return;
    }

    const selectedModel = settings.model || DEFAULT_AI_MODEL;
    const selectedMeta = getModelMetadata(selectedModel);

    if (!selectedModel.toLowerCase().endsWith(":free")) {
        setAiError("Only free-tier models are allowed in this Model Hub.");
        return;
    }

    if (selectedMeta.endpointType !== "chat") {
        setAiError(
            selectedMeta.endpointType === "images"
                ? "Image generation models cannot be used in text chat."
                : "Embedding models cannot be used in text chat."
        );
        return;
    }

    if (aiAttachedImageDataUrl && !selectedMeta.capabilities.includes("vision")) {
        setAiError("Text-only models cannot process images. Select a Vision & Multimodal model.");
        return;
    }

    setAiError("");
    aiLastFallbackNotice = "";
    aiRequestInFlight = true;

    const sendButton = $("#aiSendButton");
    const input = $("#aiPromptInput");
    if (sendButton) {
        sendButton.disabled = true;
        sendButton.textContent = "Thinking...";
    }

    const displayPrompt = aiAttachedImageName
        ? `${prompt}\n[Attached image: ${aiAttachedImageName}]`
        : prompt;

    const userEntry = {
        id: generateId(),
        role: "user",
        content: displayPrompt,
        model: "",
        modelName: "",
        fallbackUsed: false,
        timestamp: new Date().toISOString()
    };

    const attachedImageSnapshot = aiAttachedImageDataUrl;
    const previousHistory = [...appData.aiChatHistory];
    appData.aiChatHistory = [...previousHistory, userEntry].slice(-30);
    saveData(["aiChatHistory"]);
    renderAiHelpDesk();
    if (input) input.value = "";

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 55000);

    try {
        const historySlice = previousHistory
            .slice(-11)
            .map(item => ({ role: item.role, content: item.content }));

        const latestMessage = attachedImageSnapshot
            ? {
                role: "user",
                content: [
                    { type: "text", text: prompt },
                    { type: "image_url", image_url: { url: attachedImageSnapshot } }
                ]
            }
            : { role: "user", content: prompt };

        const payload = {
            model: selectedModel,
            autoFallback: settings.autoFallback !== false,
            messages: [...historySlice, latestMessage],
            systemContext: settings.includeAcademicContext ? buildAcademicContextSummary() : ""
        };

        const chatUrl = resolveWorkerRouteUrl(settings.proxyUrl, "chat");
        const response = await fetch(chatUrl, {
            method: "POST",
            signal: controller.signal,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
        });

        let data = null;
        try {
            data = await response.json();
        } catch {
            data = null;
        }

        if (!response.ok) {
            throw new Error(data?.error || `Proxy returned HTTP ${response.status}.`);
        }

        const reply = typeof data?.reply === "string" ? data.reply.trim() : "";
        if (!reply) {
            throw new Error("Proxy returned an empty AI response.");
        }

        const usedModel = typeof data?.model === "string" && data.model.trim()
            ? data.model.trim()
            : selectedModel;
        const usedModelName = typeof data?.modelName === "string" && data.modelName.trim()
            ? data.modelName.trim()
            : formatAiModelName(usedModel);
        const fallbackUsed = Boolean(data?.fallbackUsed) || usedModel !== selectedModel;

        aiLastUsedModel = usedModel;
        aiLastFallbackNotice = fallbackUsed
            ? (typeof data?.notice === "string" && data.notice.trim()
                ? data.notice.trim()
                : `${formatAiModelName(selectedModel)} was busy — answered using backup model ${usedModelName}.`)
            : "";

        appData.aiChatHistory = [
            ...appData.aiChatHistory,
            {
                id: generateId(),
                role: "assistant",
                content: reply,
                model: usedModel,
                modelName: usedModelName,
                fallbackUsed,
                timestamp: new Date().toISOString()
            }
        ].slice(-30);

        if (attachedImageSnapshot) {
            clearVisionAttachment();
        }
        saveData(["aiChatHistory"]);
        renderAiHelpDesk();
    } catch (error) {
        appData.aiChatHistory = previousHistory;
        aiLastFallbackNotice = "";
        saveData(["aiChatHistory"]);
        renderAiHelpDesk();
        if (input) input.value = prompt;

        const message = error?.name === "AbortError"
            ? "Request timed out while waiting for the AI service. Please try again."
            : error?.message === "Failed to fetch"
                ? "AI service is currently unreachable. Check your internet connection or proxy settings."
                : error?.message || "Could not complete the AI request.";

        setAiError(message);
    } finally {
        clearTimeout(timeoutId);
        aiRequestInFlight = false;
        if (sendButton) {
            sendButton.disabled = false;
            sendButton.textContent = "Send";
        }
    }
}

async function sendImagePrompt(rawPrompt) {
    if (aiRequestInFlight) return;
    const prompt = String(rawPrompt ?? "").trim();
    if (!prompt || prompt.length > 1000) {
        setAiError("Enter an image prompt between 1 and 1000 characters.");
        return;
    }

    const settings = appData.aiSettings || DEFAULT_DATA.aiSettings;
    if (settings.proxyDisabled || !isValidProxyUrl(settings.proxyUrl)) {
        setAiError("Connect a proxy URL first to generate images.");
        return;
    }

    const selectedMeta = getModelMetadata(settings.model);
    if (selectedMeta.endpointType !== "images") {
        setAiError("Select a verified Image Generation model first.");
        return;
    }

    setAiError("");
    aiLastFallbackNotice = "";
    aiRequestInFlight = true;
    const btn = $("#aiImageGenerateBtn");
    if (btn) {
        btn.disabled = true;
        btn.textContent = "Generating...";
    }

    try {
        const imagesUrl = resolveWorkerRouteUrl(settings.proxyUrl, "images");
        const response = await fetch(imagesUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                model: selectedMeta.id,
                autoFallback: settings.autoFallback !== false,
                prompt
            })
        });
        const data = await response.json().catch(() => null);
        if (!response.ok) {
            if (response.status === 404 || response.status === 405) {
                throw new Error("This proxy deployment does not support /images yet. Redeploy the updated Cloudflare Worker to enable Image Generation.");
            }
            throw new Error(data?.error || `Image generation returned HTTP ${response.status}.`);
        }

        const images = Array.isArray(data?.images) ? data.images : [];
        const resultsEl = $("#aiImageResults");
        if (resultsEl) {
            resultsEl.innerHTML = images.map(src => `
                <article class="ai-generated-card">
                    <img src="${escapeHTML(src)}" alt="${escapeHTML(prompt)}">
                    <div class="list-item-meta">${escapeHTML(data?.modelName || selectedMeta.name)}</div>
                </article>
            `).join("");
        }

        aiLastFallbackNotice = data?.fallbackUsed ? (data?.notice || "") : "";
        renderAiHelpDesk();
    } catch (error) {
        setAiError(error?.message || "Could not generate image.");
    } finally {
        aiRequestInFlight = false;
        if (btn) {
            btn.disabled = false;
            btn.textContent = "Generate Image";
        }
    }
}

async function sendEmbeddingInput(rawInput) {
    if (aiRequestInFlight) return;
    const text = String(rawInput ?? "").trim();
    if (!text || text.length > 4000) {
        setAiError("Enter text between 1 and 4000 characters to generate embeddings.");
        return;
    }

    const settings = appData.aiSettings || DEFAULT_DATA.aiSettings;
    if (settings.proxyDisabled || !isValidProxyUrl(settings.proxyUrl)) {
        setAiError("Connect a proxy URL first to generate embeddings.");
        return;
    }

    const selectedMeta = getModelMetadata(settings.model);
    if (selectedMeta.endpointType !== "embeddings") {
        setAiError("Select an Embedding model first.");
        return;
    }

    setAiError("");
    aiLastFallbackNotice = "";
    aiRequestInFlight = true;
    const btn = $("#aiEmbeddingsBtn");
    if (btn) {
        btn.disabled = true;
        btn.textContent = "Computing...";
    }

    try {
        const embeddingsUrl = resolveWorkerRouteUrl(settings.proxyUrl, "embeddings");
        const response = await fetch(embeddingsUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                model: selectedMeta.id,
                autoFallback: settings.autoFallback !== false,
                input: text
            })
        });
        const data = await response.json().catch(() => null);
        if (!response.ok) {
            if (response.status === 404 || response.status === 405) {
                throw new Error("This proxy deployment does not support /embeddings yet. Redeploy the updated Cloudflare Worker to enable Embeddings.");
            }
            throw new Error(data?.error || `Embeddings returned HTTP ${response.status}.`);
        }

        const resultEl = $("#aiEmbeddingsResult");
        if (resultEl) {
            const preview = Array.isArray(data?.preview) ? data.preview : [];
            resultEl.hidden = false;
            resultEl.innerHTML = `
                <div>
                    <strong>${escapeHTML(data?.modelName || selectedMeta.name)}</strong>
                    · Dimensions: <strong>${escapeHTML(String(data?.dimensions || 0))}</strong>
                </div>
                <pre>${escapeHTML(JSON.stringify(preview, null, 2))}</pre>
            `;
        }

        aiLastFallbackNotice = data?.fallbackUsed ? (data?.notice || "") : "";
        renderAiHelpDesk();
    } catch (error) {
        setAiError(error?.message || "Could not generate embeddings.");
    } finally {
        aiRequestInFlight = false;
        if (btn) {
            btn.disabled = false;
            btn.textContent = "Generate Vector";
        }
    }
}

function setupAiHelpDesk() {
    const form = $("#aiChatForm");
    const input = $("#aiPromptInput");
    const contextToggle = $("#aiContextToggle");
    const fallbackToggle = $("#aiAutoFallbackToggle");
    const modelTrigger = $("#aiModelTrigger");
    const modelSearch = $("#aiModelSearch");
    const modelList = $("#aiModelList");
    const modelPicker = $("#aiModelPicker");
    const categoryBar = $("#aiCategoryFilters");
    const visionFileInput = $("#aiVisionFileInput");
    const visionClearBtn = $("#aiVisionClearBtn");
    const imageForm = $("#aiImageForm");
    const embeddingsForm = $("#aiEmbeddingsForm");

    if (form && input) {
        form.addEventListener("submit", event => {
            event.preventDefault();
            sendAiPrompt(input.value);
        });

        input.addEventListener("keydown", event => {
            if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                sendAiPrompt(input.value);
            }
        });
    }

    if (imageForm) {
        imageForm.addEventListener("submit", event => {
            event.preventDefault();
            const imageInput = $("#aiImagePromptInput");
            sendImagePrompt(imageInput?.value || "");
        });
    }

    if (embeddingsForm) {
        embeddingsForm.addEventListener("submit", event => {
            event.preventDefault();
            const embInput = $("#aiEmbeddingsInput");
            sendEmbeddingInput(embInput?.value || "");
        });
    }

    if (categoryBar) {
        categoryBar.addEventListener("click", event => {
            const pill = event.target.closest("[data-ai-category]");
            if (!pill) return;
            selectAiCategory(pill.dataset.aiCategory);
        });
    }

    if (visionFileInput) {
        visionFileInput.addEventListener("change", () => {
            const file = visionFileInput.files?.[0];
            if (!file) return;
            if (file.size > 350 * 1024) {
                setAiError("Please choose an image smaller than 350 KB.");
                visionFileInput.value = "";
                return;
            }
            const reader = new FileReader();
            reader.onload = () => {
                if (typeof reader.result === "string") {
                    aiAttachedImageDataUrl = reader.result;
                    aiAttachedImageName = file.name;
                    setAiError("");
                    renderVisionBar();
                }
            };
            reader.readAsDataURL(file);
        });
    }

    if (visionClearBtn) {
        visionClearBtn.addEventListener("click", clearVisionAttachment);
    }

    $$("[data-ai-preset]").forEach(chip => {
        chip.addEventListener("click", () => {
            if (!input) return;
            input.value = chip.dataset.aiPreset || "";
            input.focus();
            setAiError("");
        });
    });

    if (contextToggle) {
        contextToggle.addEventListener("change", () => {
            appData.aiSettings.includeAcademicContext = contextToggle.checked;
            saveData();
        });
    }

    if (fallbackToggle) {
        fallbackToggle.addEventListener("change", () => {
            appData.aiSettings.autoFallback = fallbackToggle.checked;
            saveData();
            showToast(
                fallbackToggle.checked
                    ? "Automatic model fallback enabled."
                    : "Automatic model fallback disabled."
            );
        });
    }

    if (modelTrigger) {
        modelTrigger.addEventListener("click", () => {
            const dropdown = $("#aiModelDropdown");
            if (dropdown && dropdown.hidden) {
                openModelDropdown();
                fetchAvailableModels({ force: false, quiet: true });
            } else {
                closeModelDropdown(false);
            }
        });
    }

    if (modelSearch) {
        modelSearch.addEventListener("input", () => {
            renderModelPicker();
        });
    }

    if (modelList) {
        modelList.addEventListener("click", event => {
            const option = event.target.closest("[data-select-model]");
            if (!option) return;
            selectAiModel(option.dataset.selectModel);
        });
    }

    document.addEventListener("click", event => {
        if (modelPicker && !modelPicker.contains(event.target)) {
            closeModelDropdown(false);
        }
    });

    document.addEventListener("keydown", event => {
        const dropdown = $("#aiModelDropdown");
        if (event.key === "Escape" && dropdown && !dropdown.hidden) {
            closeModelDropdown(true);
        }
    });
}

/* ========================================
   ATTENDANCE HISTORY
======================================== */

function showHistory(subjectId) {
    const subject = appData.subjects.find(item => item.id === subjectId);
    if (!subject) return;

    const history = [...(subject.history || [])].reverse();

    const historyHTML = history.length
        ? history.map(item => `
            <div class="list-item">
                <div class="list-item-title">${escapeHTML(item.status)}</div>
                <div class="list-item-meta">
                    ${escapeHTML(new Date(item.date).toLocaleString("en-IN"))}
                </div>
            </div>
        `).join("")
        : `<p class="dialog-description">No attendance records yet.</p>`;

    const dialog = getDialog();
    const content = $("#dialogContent", dialog);

    content.innerHTML = `
        <div class="dialog-close-form">
            <button type="button" class="icon-button dialog-close" data-close-dialog
                    aria-label="Close dialog">&times;</button>
        </div>
        <h2 class="dialog-title">${escapeHTML(subject.name)} History</h2>
        <p class="dialog-description">Recorded attendance sessions on this browser.</p>
        <div class="class-list">${historyHTML}</div>
    `;

    showModalSafe(dialog);
}

/* ========================================
   NAVIGATION AND ACTIONS
======================================== */

function setActiveNavLink(activeLink) {
    $$(".nav-item").forEach(item => {
        item.classList.remove("active");
        item.removeAttribute("aria-current");
    });

    if (activeLink) {
        activeLink.classList.add("active");
        activeLink.setAttribute("aria-current", "page");
    }
}

function setupNavigation() {
    $$(".nav-item").forEach(link => {
        link.addEventListener("click", event => {
            const target = link.getAttribute("href");

            if (!target || !target.startsWith("#")) return;

            const section = $(target);

            if (section) {
                event.preventDefault();
                setActiveNavLink(link);

                section.scrollIntoView({
                    behavior: "smooth",
                    block: "start"
                });

                return;
            }

            event.preventDefault();

            const sectionName = link.textContent.trim();
            showToast(`${sectionName} will be added in a future version.`);
        });
    });

    const brand = $(".brand");
    if (brand) {
        brand.addEventListener("click", event => {
            const dashboardSection = $("#dashboard");
            const dashboardNav = $('.nav-item[data-section="dashboard"]');
            if (dashboardSection) {
                event.preventDefault();
                setActiveNavLink(dashboardNav);
                dashboardSection.scrollIntoView({ behavior: "smooth", block: "start" });
            }
        });
    }
}

function setupActions() {
    document.addEventListener("click", event => {
        const button = event.target.closest("[data-action]");

        if (!button) return;

        const action = button.dataset.action;
        const id = button.dataset.id;

        switch (action) {
            case "add-subject":
                addSubject();
                break;

            case "quick-attendance":
                if (appData.subjects.length === 0) {
                    addSubject();
                } else {
                    const attendanceSection = $("#attendance");
                    if (attendanceSection) {
                        attendanceSection.scrollIntoView({ behavior: "smooth", block: "start" });
                    }
                    showToast("Use + Present or + Absent on a subject below.");
                }
                break;

            case "add-class":
                addTimetableClass();
                break;

            case "add-assignment":
                addAssignment();
                break;

            case "add-goal":
                addStudyGoal();
                break;

            case "present":
                recordAttendance(id, true);
                break;

            case "absent":
                recordAttendance(id, false);
                break;

            case "delete-subject":
                deleteSubject(id);
                break;

            case "history":
                showHistory(id);
                break;

            case "delete-class":
                appData.timetable = appData.timetable.filter(item => item.id !== id);
                saveData();
                renderDashboard();
                showToast("Class removed.");
                break;

            case "toggle-assignment":
                toggleAssignment(id);
                break;

            case "delete-assignment":
                deleteAssignment(id);
                break;

            case "toggle-goal":
                toggleStudyGoal(id);
                break;

            case "delete-goal":
                deleteStudyGoal(id);
                break;

            case "add-note":
                openNoteDialog(null);
                break;

            case "edit-note": {
                const targetNote = appData.notes.find(n => n.id === id);
                if (targetNote) openNoteDialog(targetNote);
                break;
            }

            case "delete-note":
                deleteNote(id);
                break;

            case "configure-ai":
                configureAiHelpDesk();
                break;

            case "auto-select-model":
                autoSelectModelForCategory();
                break;

            case "refresh-models":
                fetchAvailableModels({ force: true, quiet: false });
                break;

            case "clear-ai-chat":
                clearAiChat();
                break;

            case "export-backup":
                exportAppBackup();
                break;

            case "import-backup": {
                const fileInput = $("#backupFileInput");
                if (fileInput) fileInput.click();
                break;
            }

            case "clear-all-data":
                confirmClearAllData();
                break;

            case "open-helpdesk": {
                const helpdeskSection = $("#helpdesk");
                const helpdeskNav = $('.nav-item[data-section="helpdesk"]');
                if (helpdeskNav) setActiveNavLink(helpdeskNav);
                if (helpdeskSection) {
                    helpdeskSection.scrollIntoView({ behavior: "smooth", block: "start" });
                }
                const promptInput = $("#aiPromptInput");
                if (promptInput) promptInput.focus();
                break;
            }

            case "coming-soon":
                showToast("This feature is planned for a future version.");
                break;
        }
    });

    const themeButton = $("#themeButton");
    if (themeButton) {
        themeButton.addEventListener("click", toggleTheme);
    }

    const notesSearch = $("#notesSearchInput");
    if (notesSearch) {
        notesSearch.addEventListener("input", renderNotes);
    }

    const backupFileInput = $("#backupFileInput");
    if (backupFileInput) {
        backupFileInput.addEventListener("change", () => {
            const file = backupFileInput.files?.[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = () => {
                if (typeof reader.result === "string") {
                    importAppBackupText(reader.result);
                }
            };
            reader.readAsText(file);
            backupFileInput.value = "";
        });
    }
}

/* ========================================
   START APPLICATION
======================================== */

async function initializeApp() {
    updateDate();
    applyTheme();
    setupSidebar();
    setupNavigation();
    setupActions();
    setupAiHelpDesk();

    if (window.CampusStorage) {
        window.CampusStorage.onStatusChange(updateStorageStatusPill);
        try {
            appData = await window.CampusStorage.initAndLoad();
            applyTheme();
        } catch (error) {
            console.error("Failed to initialize storage:", error);
        }
    }

    renderDashboard();
    fetchAvailableModels({ force: false, quiet: true });

    console.info("Campus Smart Assistant initialized.");
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initializeApp);
} else {
    initializeApp();
}