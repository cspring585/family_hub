# 📖 Family Hub Glossary

A shared reference for the UI sections, domain concepts, data fields, code architecture, and deployment pipeline in Family Hub.

> [!TIP]
> **How to refer to things:** Pair the **UI term** with its **section**, e.g. *"the **Approval Flag** in the **Top Bar**"*, *"the **Member Task Card** on the **Dashboard**"*, or *"the **Approval Queue** in **Admin**"*.

---

## 1. Website / UI Parts

### Site Gate & Top Bar

| Term | What it is | Where |
| --- | --- | --- |
| **Site Gate** | Full-screen Google sign-in screen shown before a user is authenticated and authorized | `#site-gate` in `index.html` |
| **Top Bar / Header** | Persistent top navigation bar across the app | `header.topbar` in `index.html` |
| **Brand Title** | Editable household hub name displayed on the left of the Top Bar | `#header-brand-title` |
| **Weather Pill** | Compact weather widget that cycles modes on click: `temp` → `rain` → `hourly` | `#weather-pill` |
| **Hourly Popover** | Dropdown panel showing hourly weather forecast when the Weather Pill is in `hourly` mode | `#weather-hourly-popover` |
| **Clock** | Live local time display in the Top Bar | `#clock` |
| **Offline Pill** | Status badge shown when the browser is offline or has queued Firestore writes | `#offline-pill` |
| **Approval Flag** | Notification badge (`🔔 N Waiting`) in the Top Bar when tasks are awaiting parent approval | `#header-approval-flag` |
| **Theme Toggle** | Light/dark theme switcher button in the Top Bar | `#theme-toggle-btn` |
| **Admin Button** | Lock/unlock button (`🔒` / `🔓`) in the Top Bar to open the Admin Login modal or lock Admin mode | `#admin-header-btn` |

### Dashboard (Member View)

| Term | What it is | Where |
| --- | --- | --- |
| **Dashboard** | Main household view containing Task Lists and the Family Calendar | `#dashboard` in `index.html` |
| **Task Lists Card** | Left/primary card holding member tabs and the active member's chore list | `#dashboard` (`renderDashboard` in `app.js`) |
| **Member Tabs** | Horizontal selector tabs to switch between household members | `#member-tabs-container` |
| **Member Task Card** | Card showing the selected member's balance, streak goal bar, and assigned tasks | `#selected-member-card-slot` |
| **Task Item** | Individual chore row with status (`Complete`, `⏳ Pending`, `✓ Approved` / `Done`) | Inside `#selected-member-card-slot` |
| **Timer Controls** | `Start` / `Pause` / `Resume` / `Stop & Done` / `Reset` buttons and live countdown/elapsed readout on timed tasks | Inside `#selected-member-card-slot` |
| **Streak Goal Bar** | Progress bar on a Member Task Card showing consecutive days toward the member's streak prize | Inside `#selected-member-card-slot` |
| **Family Calendar Card** | Embedded Google Calendar card on the Dashboard (can be toggled in Household Settings) | `#calendar-card-wrapper` |

### Admin Panel & Sections

| Term | What it is | Where |
| --- | --- | --- |
| **Sidebar / Admin Panel** | Navigation rail and workspace unlocked when Admin mode is active | `nav#sidebar` in `index.html` |
| **Admin Overview** | Admin landing view with household summary stats and the **Quick Award: One-Off Task** card | `#admin-home` |
| **Quick Award: One-Off Task** | Form in Admin Overview to grant immediate points/minutes for an unscheduled task | Inside `#admin-home` |
| **Approval Queue** | List of `⏳ Pending` task completions waiting for a parent to Approve or Reject | `#admin-approvals` |
| **Activity Log** | Chronological history of completions, approvals, one-offs, bonuses, prizes, resets, and audits | `#admin-logs` |
| **Tasks (Admin)** | Manage chore definitions, schedules, point values, timers, and **Maintenance / Resets** | `#admin-tasks` |
| **Members (Admin)** | Manage household members, **Bonus Points / Adjustment**, and the **Streak Awards** table | `#admin-members` |
| **Household Settings** | Configuration for **Hub Name**, **Calendar URL**, **Weather Location**, **Show Calendar**, **Parent Notifications**, **Access & Sign-In** (admin credentials & **Auto-Lock**), **Backup/Restore**, and **NUCLEAR SYSTEM RESET** | `#admin-settings` |

### Modals & Overlays

| Term | What it is | Where |
| --- | --- | --- |
| **Admin Login Modal** | Modal prompting for admin username and passcode to unlock the Admin Panel | `#admin-login-modal` (`openAdminLoginModal`) |
| **Edit Member Modal** | Modal for editing an existing member's name, role, avatar, and streak goal/prize | `index.html` / `app.js` |
| **Edit Task Modal** | Modal for editing a chore's title, assignees, schedule, point logic, or timer duration | `index.html` / `app.js` |
| **Confirm Modal** | In-app confirmation dialog replacing native `confirm()` prompts | `#confirm-modal` (`requestConfirm`) |
| **Prize Banner** | Celebration banner displayed when a member earns a Streak Award | `#prize-banner` (`showPrizeBanner`) |
| **Toast** | Brief non-blocking status notification at the edge of the screen | `#toast` (`showToast`) |

---

## 2. Domain Concepts

| Term | What it is | Where |
| --- | --- | --- |
| **Member Roles** | `kid` (earns **tokens**), `teen` (earns **screen-time minutes**), `adult` (tasks complete immediately with **no approval** required) | `members[]` / `logic.js` |
| **Task Schedule** | `Daily` (resets each day) or `As Needed` (available anytime, limited to once per day) | `tasks[]` |
| **Point Logic** | `Static` (fixed point/token/minute value) or `Dynamic` (`min`/`max` decay based on completion timing) | `tasks[]` / `logic.js` |
| **Streak / Goal / Prize** | Consecutive daily completion count, target day count (`goal`), and reward description (`prize`) | `members[]` / `getStreakAndRewardInfo` |
| **Streak Award** | Recorded reward earned when a member hits their streak goal; tracked as `claimed` or `unclaimed` | `streakAwards[]` |
| **Approval** | Pending completion submitted by a `kid` or `teen` awaiting parent `Approve` or `Reject` | `approvals[]` / `buildApprovalDecisionPatch` |
| **Timer** | Optional countdown/elapsed tracker on timed chores (`durationMinutes`), persisted across devices | `taskTimers` |
| **One-Off Award** | Ad-hoc points/minutes awarded directly from Admin Overview without a recurring task | `#admin-home` |
| **Bonus / Adjustment** | Manual positive or negative balance adjustment for a member in Admin Members | `#admin-members` |
| **Activity Log Entry Types** | `completion`, `approval`, `one-off`, `bonus`, `prize`, `reset`, `audit` | `logs[]` |

---

## 3. Household Data Fields (`households/spring_family`)

All household state lives in the Cloud Firestore document `households/spring_family` (and mirrors to local state):

| Field | What it stores |
| --- | --- |
| `familyName` | Display name for the hub shown in the Top Bar (`#header-brand-title`) |
| `members` | Array of family member objects (id, name, role, balance, streak, goal, prize) |
| `tasks` | Array of chore definitions (title, assignees, schedule, point logic, `durationMinutes`) |
| `approvals` | Array of pending approval requests |
| `logs` | Array of Activity Log entries |
| `streakAwards` | Array of earned Streak Awards (`claimed` / `unclaimed`) |
| `taskTimers` | Map of active/paused task timer states keyed by member/task |
| `weatherLocation` | City or ZIP code used for weather lookups (displayed in `°F`) |
| `calendarUrl` | Embedded Google Calendar URL |
| `showCalendar` / `calVisible` | Whether the Family Calendar Card is visible on the Dashboard |
| `adminUsername` | Admin Panel login username |
| `adminPasscode` | Admin Panel login passcode |
| `adminAutoLockMinutes` | Inactivity timeout (in minutes) before Admin mode automatically locks |

---

## 4. Code Files & Key Functions

### Repository Files

| File | Role |
| --- | --- |
| `index.html` | Application HTML shell, Firebase SDK imports, and DOM containers |
| `styles.css` | Layout, light/dark themes, and responsive styling |
| `logic.js` | Pure household, streak, timer, weather, backup, and notification logic (with CommonJS exports for tests) |
| `app.js` | Client state, Firebase Auth/Firestore sync, notification controller, and DOM renderers |
| `sw.js` | Service worker (`CACHE_VERSION v7`, `APP_SHELL` offline cache, and `notificationclick` handler) |
| `manifest.json` | PWA installation metadata |
| `firestore.rules` | Cloud Firestore security rules restricting `households/spring_family` to verified allowlisted Google accounts |
| `firebase.json` | Firebase Hosting (`public: "."`, `ignore` list) and Firestore rules configuration |
| `.firebaserc` | Default Firebase project mapping (`family-calendar-34850`) |
| `tests/logic.test.js` | Zero-dependency unit tests run with `node --test` |
| `tests/firestore.rules.test.js` | Firestore emulator security rules tests |
| `.github/workflows/firebase-hosting-*.yml` | GitHub Actions workflows for PR previews, tests, and live deployment |

### Key Functions (`app.js` & `logic.js`)

| Function | What it does |
| --- | --- |
| `mutateHousehold` | Transactional patch builder that runs locally and on Firestore (with offline `update` fallback) |
| `updateFields` / `saveFullDocument` / `runFirestoreWrite` | Firestore write helpers for partial updates and full document saves |
| `persistLocalState` / `commitLocalState` | Saves local state to `localStorage` (`familyHubData`) and triggers UI updates |
| `startHouseholdListener` | Subscribes to real-time Firestore `onSnapshot` updates on `households/spring_family` |
| `migrateLegacyFields` | Normalizes older household document fields into the current schema |
| `buildTaskCompletionPatch` | Computes the state patch when a member completes a task |
| `buildApprovalDecisionPatch` | Computes the state patch when an admin approves or rejects a pending task |
| `getStreakAndRewardInfo` | Calculates current streak progress, goal status, and prize eligibility |
| `diffNotificationEvents` | Compares previous and next household states to detect new events for Parent Notifications |
| `toggleParentNotifications` / `sendTestParentNotification` | Enables/disables per-device Web Notifications and sends a test alert |
| `normalizeAutoLockMinutes` | Validates and normalizes the Admin Auto-Lock timeout setting |
| `renderAll` | Coordinates full UI refresh across `renderHeaderAndSettings`, `renderCalendarSection`, `renderDashboard`, `renderAdminMembers`, `renderAdminTasks`, and `renderApprovals` |

---

## 5. Storage, Sync & Offline

| Key / Mechanism | What it does | Where |
| --- | --- | --- |
| `familyHubData` | Cached local copy of the household state | `localStorage` |
| `familyHubTheme` | Saved light or dark theme preference | `localStorage` |
| `familyHubWeatherMode` | Saved Weather Pill mode (`temp`, `rain`, `hourly`) | `localStorage` |
| `familyHubWeatherCache` | Cached weather API response to reduce redundant fetches | `localStorage` |
| `familyHubParentNotifications` | Per-device opt-in flag for Parent Web Notifications | `localStorage` |
| `enablePersistence` | Firestore SDK offline persistence and queued write support | `app.js` |
| `APP_SHELL` (`v7`) | Service-worker precache of core static assets for offline loading | `sw.js` |

---

## 6. Hosting, CI & Testing

| Term | What it is | Where |
| --- | --- | --- |
| **Firebase Hosting** | Primary static host (`family-calendar-34850`) with PR preview channels and live deploy on merge to `main` | `firebase.json` / `.github/workflows/` |
| **Cloudflare Pages** | Secondary zero-build static hosting check (requires no `package.json` build step) | GitHub PR checks |
| **CI Checks** | Required checks on PRs: `build_and_preview`, `Deploy Preview`, and `Cloudflare Pages` | GitHub Actions / PRs |
| **Unit Tests** | Pure-logic test suite (`node --test tests/logic.test.js`) | `tests/logic.test.js` |
| **Rules Tests** | Firestore security rules test suite run against the local Firestore emulator | `tests/firestore.rules.test.js` |
