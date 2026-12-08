"use strict";

/* ========================================
   CAMPUS SMART ASSISTANT
   Student MVP v1.0
   Frontend prototype with local storage
======================================== */

const STORAGE_KEY = "campusSmartAssistant_v1";
const DEFAULT_AI_MODEL = "unorouter/glm-4.5-flash:free";

const DEFAULT_DATA = {
    attendanceTarget: 75,
    subjects: [],
    timetable: [],
    assignments: [],
    studyGoals: [],
    aiSettings: {
        proxyUrl: "",
        model: DEFAULT_AI_MODEL,
        includeAcademicContext: false
    },
    aiChatHistory: [],
    theme: "dark"
};

let appData = loadData();
let toastTimer = null;
let aiRequestInFlight = false;

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function generateId() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return crypto.randomUUID();
    }
    return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function sanitizeSubjects(items) {
    if (!Array.isArray(items)) return [];
    return items
        .filter(item => item && typeof item === "object")
        .map(item => {
            const total = Math.max(0, Math.floor(Number(item.total) || 0));
            const attended = Math.min(total, Math.max(0, Math.floor(Number(item.attended) || 0)));
            return {
                id: typeof item.id === "string" && item.id ? item.id : generateId(),
                name: String(item.name ?? "").trim() || "Untitled Subject",
                code: String(item.code ?? "").trim(),
                total,
                attended,
                history: Array.isArray(item.history) ? item.history : []
            };
        });
}

function sanitizeTimetable(items) {
    if (!Array.isArray(items)) return [];
    return items
        .filter(item => item && typeof item === "object")
        .map(item => ({
            id: typeof item.id === "string" && item.id ? item.id : generateId(),
            name: String(item.name ?? "").trim() || "Untitled Class",
            day: String(item.day ?? "Monday"),
            startTime: String(item.startTime ?? "09:00"),
            endTime: String(item.endTime ?? "10:00"),
            room: String(item.room ?? "").trim()
        }));
}

function sanitizeAssignments(items) {
    if (!Array.isArray(items)) return [];
    return items
        .filter(item => item && typeof item === "object")
        .map(item => ({
            id: typeof item.id === "string" && item.id ? item.id : generateId(),
            title: String(item.title ?? "").trim() || "Untitled Assignment",
            subject: String(item.subject ?? "").trim(),
            dueDate: String(item.dueDate ?? ""),
            priority: ["Low", "Medium", "High"].includes(item.priority) ? item.priority : "Medium",
            completed: Boolean(item.completed)
        }));
}

function sanitizeStudyGoals(items) {
    if (!Array.isArray(items)) return [];
    return items
        .filter(item => item && typeof item === "object")
        .map(item => ({
            id: typeof item.id === "string" && item.id ? item.id : generateId(),
            title: String(item.title ?? "").trim() || "Untitled Goal",
            minutes: Math.min(600, Math.max(5, Math.floor(Number(item.minutes) || 30))),
            completed: Boolean(item.completed)
        }));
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

function sanitizeAiSettings(raw) {
    const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const proxyUrl = String(source.proxyUrl ?? "").trim();
    const model = String(source.model ?? "").trim();

    return {
        proxyUrl: isValidProxyUrl(proxyUrl) ? proxyUrl : "",
        model: model || DEFAULT_AI_MODEL,
        includeAcademicContext: Boolean(source.includeAcademicContext)
    };
}

function sanitizeAiChatHistory(items) {
    if (!Array.isArray(items)) return [];
    return items
        .filter(item => item && typeof item === "object" && (item.role === "user" || item.role === "assistant"))
        .slice(-30)
        .map(item => ({
            id: typeof item.id === "string" && item.id ? item.id : generateId(),
            role: item.role,
            content: String(item.content ?? "").trim(),
            model: typeof item.model === "string" ? item.model : "",
            timestamp: typeof item.timestamp === "string" ? item.timestamp : ""
        }))
        .filter(item => item.content.length > 0);
}

function loadData() {
    try {
        const saved = localStorage.getItem(STORAGE_KEY);

        if (!saved) {
            return structuredClone(DEFAULT_DATA);
        }

        const parsed = JSON.parse(saved);

        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            return structuredClone(DEFAULT_DATA);
        }

        const target = Number(parsed.attendanceTarget);
        const validTarget = Number.isFinite(target) && target >= 1 && target <= 100 ? target : 75;

        return {
            ...structuredClone(DEFAULT_DATA),
            ...parsed,
            attendanceTarget: validTarget,
            theme: parsed.theme === "light" ? "light" : "dark",
            subjects: sanitizeSubjects(parsed.subjects),
            timetable: sanitizeTimetable(parsed.timetable),
            assignments: sanitizeAssignments(parsed.assignments),
            studyGoals: sanitizeStudyGoals(parsed.studyGoals),
            aiSettings: sanitizeAiSettings(parsed.aiSettings),
            aiChatHistory: sanitizeAiChatHistory(parsed.aiChatHistory)
        };
    } catch (error) {
        console.error("Could not load saved data:", error);
        return structuredClone(DEFAULT_DATA);
    }
}

function saveData() {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(appData));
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

function renderDashboard() {
    renderDashboardStats();
    renderAttendance();
    renderTimetable();
    renderAssignments();
    renderStudyGoals();
    renderAiHelpDesk();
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

function configureAiHelpDesk() {
    const modelChoices = [
        "unorouter/glm-4.5-flash:free",
        "unorouter/gemma-4-31b-it:free",
        "unorouter/deepseek-v4-pro",
        "unorouter/claude-sonnet-5"
    ];

    openDialog(
        "Configure AI Help Desk",
        "Connect your deployed UnoRouter backend proxy (Cloudflare Worker or Vercel). Keep UNOROUTER_API_KEY on the server, never in browser code.",
        `
            ${field("proxyUrl", "Backend Proxy Endpoint URL (optional)", "url", {
                required: false,
                placeholder: "https://your-worker.workers.dev"
            })}
            ${field("aiModel", "UnoRouter Model ID", "text", {
                list: "unorouterModelSuggestions",
                placeholder: DEFAULT_AI_MODEL
            })}
            <datalist id="unorouterModelSuggestions">
                ${modelChoices.map(model => `<option value="${escapeHTML(model)}"></option>`).join("")}
            </datalist>
        `,
        "Save Settings",
        values => {
            const proxyUrl = (values.proxyUrl ?? "").trim();
            const model = (values.aiModel ?? "").trim() || DEFAULT_AI_MODEL;

            if (proxyUrl && !isValidProxyUrl(proxyUrl)) {
                return "Enter a valid https:// proxy URL (or http://localhost for local testing).";
            }

            if (!/^[a-zA-Z0-9._:/-]{3,100}$/.test(model)) {
                return "Enter a valid UnoRouter model ID (e.g. unorouter/glm-4.5-flash:free).";
            }

            appData.aiSettings.proxyUrl = proxyUrl;
            appData.aiSettings.model = model;
            saveData();
            setAiError("");
            renderAiHelpDesk();

            showToast(
                proxyUrl
                    ? "UnoRouter proxy endpoint saved."
                    : "Proxy disconnected. AI Help Desk is in unconfigured mode."
            );
        }
    );

    const urlInput = $("#proxyUrl");
    if (urlInput) {
        urlInput.value = appData.aiSettings.proxyUrl || "";
    }

    const modelInput = $("#aiModel");
    if (modelInput) {
        modelInput.value = appData.aiSettings.model || DEFAULT_AI_MODEL;
    }
}

function clearAiChat() {
    if (appData.aiChatHistory.length === 0) {
        showToast("Chat history is already empty.");
        return;
    }

    appData.aiChatHistory = [];
    saveData();
    setAiError("");
    renderAiHelpDesk();
    showToast("AI Help Desk conversation cleared.");
}

function renderAiHelpDesk() {
    const settings = appData.aiSettings || DEFAULT_DATA.aiSettings;
    const isConnected = isValidProxyUrl(settings.proxyUrl);

    const statusPill = $("#aiStatusPill");
    const statusText = $("#aiStatusText");
    if (statusPill && statusText) {
        statusPill.classList.toggle("connected", isConnected);
        statusText.textContent = isConnected ? "Proxy connected" : "Not configured";
    }

    const banner = $("#aiConfigBanner");
    if (banner) {
        banner.hidden = isConnected;
    }

    const modelMeta = $("#aiModelMeta");
    if (modelMeta) {
        modelMeta.textContent = `Model: ${settings.model || DEFAULT_AI_MODEL}`;
    }

    const contextToggle = $("#aiContextToggle");
    if (contextToggle) {
        contextToggle.checked = Boolean(settings.includeAcademicContext);
    }

    const clearButton = $("#aiClearButton");
    if (clearButton) {
        clearButton.disabled = appData.aiChatHistory.length === 0;
    }

    const container = $("#aiChatMessages");
    if (!container) return;

    if (appData.aiChatHistory.length === 0) {
        container.innerHTML = `
            <div class="empty-state ai-empty-state">
                <div class="empty-icon">✳</div>
                <h3>${isConnected ? "Ask your first academic question" : "Ready when your UnoRouter proxy is connected"}</h3>
                <p>
                    ${isConnected
                        ? "Ask programming or coursework questions, plan study sessions, or paste notes to summarize."
                        : "Connect a Cloudflare Worker or Vercel proxy endpoint above to enable live UnoRouter responses."}
                </p>
            </div>
        `;
        return;
    }

    container.innerHTML = appData.aiChatHistory.map(message => {
        const isUser = message.role === "user";
        const label = isUser ? "You" : `AI Help Desk${message.model ? ` · ${message.model}` : ""}`;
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
    if (!isValidProxyUrl(settings.proxyUrl)) {
        setAiError("No UnoRouter proxy URL is configured. Click \"Connect Proxy\" to set your backend endpoint.");
        showToast("Configure a UnoRouter proxy endpoint first.");
        return;
    }

    setAiError("");
    aiRequestInFlight = true;

    const sendButton = $("#aiSendButton");
    const input = $("#aiPromptInput");
    if (sendButton) {
        sendButton.disabled = true;
        sendButton.textContent = "Thinking...";
    }

    const userEntry = {
        id: generateId(),
        role: "user",
        content: prompt,
        model: "",
        timestamp: new Date().toISOString()
    };

    const previousHistory = [...appData.aiChatHistory];
    appData.aiChatHistory = [...previousHistory, userEntry].slice(-30);
    saveData();
    renderAiHelpDesk();
    if (input) input.value = "";

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000);

    try {
        const requestMessages = appData.aiChatHistory
            .slice(-12)
            .map(item => ({ role: item.role, content: item.content }));

        const payload = {
            model: settings.model || DEFAULT_AI_MODEL,
            messages: requestMessages,
            systemContext: settings.includeAcademicContext ? buildAcademicContextSummary() : ""
        };

        const response = await fetch(settings.proxyUrl, {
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

        appData.aiChatHistory = [
            ...appData.aiChatHistory,
            {
                id: generateId(),
                role: "assistant",
                content: reply,
                model: typeof data?.model === "string" ? data.model : settings.model,
                timestamp: new Date().toISOString()
            }
        ].slice(-30);

        saveData();
        renderAiHelpDesk();
    } catch (error) {
        appData.aiChatHistory = previousHistory;
        saveData();
        renderAiHelpDesk();
        if (input) input.value = prompt;

        const message = error?.name === "AbortError"
            ? "Request timed out after 30 seconds. Check your proxy or try a shorter prompt."
            : error?.message === "Failed to fetch"
                ? "Could not reach the proxy URL. Verify the endpoint is deployed and allows this origin via CORS."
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

function setupAiHelpDesk() {
    const form = $("#aiChatForm");
    const input = $("#aiPromptInput");
    const contextToggle = $("#aiContextToggle");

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

            case "configure-ai":
                configureAiHelpDesk();
                break;

            case "clear-ai-chat":
                clearAiChat();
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
}

/* ========================================
   START APPLICATION
======================================== */

function initializeApp() {
    updateDate();
    applyTheme();
    setupSidebar();
    setupNavigation();
    setupActions();
    setupAiHelpDesk();
    renderDashboard();

    console.info("Campus Smart Assistant initialized.");
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initializeApp);
} else {
    initializeApp();
}