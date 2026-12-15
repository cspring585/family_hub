/* -------------------------------------------------------------------------
   SERVICE WORKER REGISTRATION & IMMEDIATE AUTO-UPDATE
------------------------------------------------------------------------- */
if ('serviceWorker' in navigator) {
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!refreshing) {
      refreshing = true;
      window.location.reload();
    }
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js')
      .then((reg) => {
        setInterval(() => reg.update(), 15 * 60 * 1000);
      })
      .catch((err) => console.error('Service Worker registration failed:', err));
  });
}

/* -------------------------------------------------------------------------
   THEME (LIGHT / DARK MODE) INITIALIZATION
------------------------------------------------------------------------- */
function initTheme() {
  const savedTheme = localStorage.getItem('familyHubTheme');
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const theme = savedTheme || (prefersDark ? 'dark' : 'light');
  applyTheme(theme);
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const btn = document.getElementById('theme-toggle-btn');
  if (btn) {
    btn.innerText = theme === 'dark' ? '☀️' : '🌙';
    btn.title = theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode';
  }
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') || 'light';
  const next = current === 'dark' ? 'light' : 'dark';
  localStorage.setItem('familyHubTheme', next);
  applyTheme(next);
}
initTheme();

/* -------------------------------------------------------------------------
   FIREBASE & DATA STATE INITIALIZATION (AUTH + ATOMIC UPDATES)
------------------------------------------------------------------------- */
const firebaseConfig = {
  apiKey: "AIzaSyB2v8EYgBpbQHTSqr_k4fDEjdcJpemqwbE",
  authDomain: "family-calendar-34850.firebaseapp.com",
  projectId: "family-calendar-34850",
  storageBucket: "family-calendar-34850.firebasestorage.app",
  messagingSenderId: "636042418970",
  appId: "1:636042418970:web:657c82059c624b1ae32aa3",
  measurementId: "G-SYYJEJHRG8"
};

if (!firebase.apps.length) {
  firebase.initializeApp(firebaseConfig);
}
const auth = firebase.auth();
const googleProvider = new firebase.auth.GoogleAuthProvider();
const db = firebase.firestore();
if (typeof db.enablePersistence === 'function') {
  db.enablePersistence({ synchronizeTabs: true }).catch((err) => {
    console.warn('Firestore offline persistence unavailable:', err && err.code ? err.code : err);
  });
}
const FieldValue = firebase.firestore.FieldValue;
const familyDocRef = db.collection("households").doc("spring_family");

const kidMessages = ["BOOM! 🔥", "LEGEND! 🏆", "CLUTCH! ⚡", "BOOYAH! 🚀", "W! 👑", "WINNING! 🏁"];
const teenMessages = ["K.", "Nice.", "Yep.", "Done.", "Solid.", "Fine."];

let state = {
  familyName: "",
  members: [],
  tasks: [],
  approvals: [],
  logs: [],
  streakAwards: [],
  taskTimers: {},
  weatherLocation: null,
  calendarUrl: "",
  showCalendar: true,
  adminUsername: "admin",
  adminPasscode: "1234",
  adminAutoLockMinutes: 5,
  calVisible: true
};

let weatherData = null;
let weatherViewMode = localStorage.getItem('familyHubWeatherMode') === 'rain' ? 'rain' : 'temp';
let lastWeatherFetchAt = 0;
let lastWeatherLocationKey = '';
let weatherFetchInFlight = false;
const WEATHER_REFRESH_MS = 15 * 60 * 1000;
const WEATHER_CACHE_KEY = 'familyHubWeatherCache';

let currentAuthUser = null;
let firestorePermissionDenied = false;
let householdAccessVerified = false;
let unsubscribeHousehold = null;
let isUnlocked = false;
let redirectAfterLogin = null;
let editId = null;
let selectedMemberId = null;
let showOnlyUnclaimedAwards = false;
let pendingLocalWrites = 0;
let lastTabsSignature = '';
let lastCardSignature = '';
let lastMembersTableSignature = '';
let lastTasksTableSignature = '';
let lastApprovalsSignature = '';
let lastLogsSignature = '';
let lastStreakAwardsSignature = '';
let lastLoggedLoginUid = null;
let lastRenderedDate = new Date().toDateString();
let toastTimer = null;
let prizeBannerTimer = null;
let confirmModalResolver = null;
let taskListIdleTimer = null;
const TASK_LIST_IDLE_TIMEOUT_MS = 2 * 60 * 1000;
let adminIdleTimer = null;
let lastAdminActivityResetAt = 0;
const NOTIFICATION_PREF_KEY = 'familyHubParentNotifications';
let notificationBaseline = null;

document.getElementById('member-tabs-container').addEventListener('click', (e) => {
  const btn = e.target.closest('.member-tab-btn');
  if (!btn) return;
  const memberId = Number(btn.dataset.memberId);
  selectedMemberId = (selectedMemberId === memberId) ? null : memberId;
  if (selectedMemberId === null) clearTaskListIdleTimer();
  else scheduleTaskListIdleHide();
  renderAll();
});

function clearTaskListIdleTimer() {
  if (taskListIdleTimer) clearTimeout(taskListIdleTimer);
  taskListIdleTimer = null;
}

function scheduleTaskListIdleHide() {
  clearTaskListIdleTimer();
  if (selectedMemberId === null) return;
  taskListIdleTimer = setTimeout(() => {
    if (selectedMemberId === null) return;
    selectedMemberId = null;
    renderAll();
  }, TASK_LIST_IDLE_TIMEOUT_MS);
}

function clearAdminIdleTimer() {
  if (adminIdleTimer) clearTimeout(adminIdleTimer);
  adminIdleTimer = null;
}

function scheduleAdminIdleLock() {
  clearAdminIdleTimer();
  if (!isUnlocked) return;
  const mins = normalizeAutoLockMinutes(state.adminAutoLockMinutes);
  if (mins <= 0) return;
  lastAdminActivityResetAt = Date.now();
  adminIdleTimer = setTimeout(() => {
    if (!isUnlocked) return;
    lockAdmin();
    showToast('adult', '🔒 Admin locked due to inactivity.');
  }, mins * 60 * 1000);
}

function closeSelectedMemberTaskList() {
  selectedMemberId = null;
  clearTaskListIdleTimer();
  renderAll();
}

['pointerdown', 'pointermove', 'keydown', 'touchstart', 'scroll'].forEach(eventName => {
  document.addEventListener(eventName, () => {
    if (selectedMemberId !== null) scheduleTaskListIdleHide();
    if (isUnlocked && (Date.now() - lastAdminActivityResetAt > 1000)) {
      scheduleAdminIdleLock();
    }
  }, { passive: true });
});

function recordAudit(action, details = '') {
  state.logs = appendLog(state.logs, auditLogEntry(action, details));
}

function recordLoginIfNeeded() {
  const uid = currentAuthUser?.uid;
  if (!uid || uid === lastLoggedLoginUid) return false;
  lastLoggedLoginUid = uid;
  recordAudit('Login', currentAuthUser.displayName || currentAuthUser.email || uid);
  return true;
}

function setAuthError(msg) {
  const el = document.getElementById('auth-error-msg');
  if (el) el.textContent = msg || '';
}

async function signInWithGoogle() {
  setAuthError('');
  try {
    await auth.signInWithPopup(googleProvider);
  } catch (err) {
    if (
      err.code === 'auth/popup-blocked' ||
      err.code === 'auth/operation-not-supported-in-this-environment'
    ) {
      try {
        await auth.signInWithRedirect(googleProvider);
      } catch (redirectErr) {
        setAuthError(redirectErr.message || 'Google sign in failed.');
      }
    } else if (err.code !== 'auth/popup-closed-by-user') {
      setAuthError(err.message || 'Google sign in failed.');
    }
  }
}

async function signOutGoogle() {
  setAuthError('');
  try {
    await auth.signOut();
  } catch (err) {
    console.error('Sign out failed:', err);
  }
}

function requireAuthUser() {
  if (!auth.currentUser) {
    setAuthError('Please sign in with Google first.');
    checkSiteGate();
    throw new Error('User is not authenticated with Firebase Auth.');
  }
  return auth.currentUser;
}

function stopHouseholdListener() {
  if (typeof unsubscribeHousehold === 'function') {
    unsubscribeHousehold();
    unsubscribeHousehold = null;
  }
  notificationBaseline = null;
}

function startHouseholdListener() {
  stopHouseholdListener();
  if (!auth.currentUser) return;

  firestorePermissionDenied = false;
  householdAccessVerified = false;

  unsubscribeHousehold = familyDocRef.onSnapshot((doc) => {
    if (householdAccessVerified && (pendingLocalWrites > 0 || doc.metadata.hasPendingWrites)) {
      return;
    }

    const isCachedSnapshot = Boolean(doc.metadata && doc.metadata.fromCache);
    firestorePermissionDenied = false;
    householdAccessVerified = true;

    if (doc.exists) {
      const rawData = doc.data();
      const prevAutoLockMins = normalizeAutoLockMinutes(state.adminAutoLockMinutes);
      const hadLegacyKeys = Boolean(
        rawData.chores ||
        typeof rawData.choresVisible === 'boolean' ||
        typeof rawData.tasksVisible === 'boolean' ||
        Object.prototype.hasOwnProperty.call(rawData, 'sitePassword')
      );
      state = migrateLegacyFields({ ...state, ...rawData });
      persistLocalState();
      const notifDiff = diffNotificationEvents(notificationBaseline, state);
      notificationBaseline = notifDiff.nextBaseline;
      if (isParentNotificationsEnabled() && notifDiff.notifications.length > 0) {
        notifDiff.notifications.forEach((n) => dispatchParentNotification(n));
      }
      if (isUnlocked && normalizeAutoLockMinutes(state.adminAutoLockMinutes) !== prevAutoLockMins) {
        scheduleAdminIdleLock();
      }
      const loginLogged = (!isCachedSnapshot && navigator.onLine !== false) ? recordLoginIfNeeded() : false;
      if (!isCachedSnapshot && navigator.onLine !== false && (hadLegacyKeys || loginLogged)) {
        saveFullDocument();
        return;
      }
      checkSiteGate();
      renderAll();
    } else {
      const localBackup = JSON.parse(localStorage.getItem('familyHubData'));
      if (localBackup) {
        state = migrateLegacyFields({ ...state, ...localBackup });
      }
      if (!isCachedSnapshot && navigator.onLine !== false) {
        recordLoginIfNeeded();
        saveFullDocument();
        checkSiteGate();
      } else {
        checkSiteGate();
        renderAll();
      }
    }
  }, (err) => {
    console.error('Firestore listener error:', err);
    if (err && err.code === 'permission-denied') {
      householdAccessVerified = false;
      firestorePermissionDenied = true;
      renderAll();
    }
  });
}

function persistLocalState() {
  localStorage.setItem('familyHubData', JSON.stringify(state));
}

function commitLocalState() {
  persistLocalState();
  renderAll();
}

function runFirestoreWrite(context, writeFn) {
  pendingLocalWrites++;
  let failedErr = null;
  return Promise.resolve()
    .then(writeFn)
    .catch((err) => {
      failedErr = err;
      console.error(`${context}:`, err);
      if (err && err.code === 'permission-denied') {
        householdAccessVerified = false;
        firestorePermissionDenied = true;
        showToast('adult', 'Permission denied — changes were not saved.', true);
        renderAll();
      } else {
        showToast('adult', 'Could not save changes — check your connection.', true);
      }
    })
    .finally(() => {
      pendingLocalWrites = Math.max(0, pendingLocalWrites - 1);
      if (failedErr && (!failedErr.code || failedErr.code !== 'permission-denied') && pendingLocalWrites === 0 && auth.currentUser && navigator.onLine !== false) {
        familyDocRef.get().then((snap) => {
          if (snap.exists && pendingLocalWrites === 0) {
            state = migrateLegacyFields({ ...state, ...snap.data() });
            commitLocalState();
          }
        }).catch((syncErr) => console.error('Re-sync after write error failed:', syncErr));
      }
    });
}

function mutateHousehold(context, buildPatch) {
  requireAuthUser();
  const baseState = { ...state };
  const localPatch = buildPatch(state, { isLocal: true });
  if (!localPatch) return;

  Object.assign(state, localPatch);
  if (notificationBaseline !== null) {
    notificationBaseline = diffNotificationEvents(notificationBaseline, state).nextBaseline;
  }
  commitLocalState();

  const queueOfflineUpdate = () => {
    const fallbackPatch = buildPatch(baseState, { isLocal: false });
    return (fallbackPatch && Object.keys(fallbackPatch).length > 0)
      ? familyDocRef.update(fallbackPatch)
      : Promise.resolve();
  };

  runFirestoreWrite(context, () => {
    if (navigator.onLine === false) {
      return queueOfflineUpdate();
    }
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(familyDocRef);
      if (!snap.exists) return;
      const serverData = migrateLegacyFields({ ...snap.data() });
      const serverPatch = buildPatch(serverData, { isLocal: false });
      if (serverPatch && Object.keys(serverPatch).length > 0) {
        tx.update(familyDocRef, serverPatch);
      }
    }).catch((err) => {
      if (err && (err.code === 'unavailable' || navigator.onLine === false)) {
        return queueOfflineUpdate();
      }
      throw err;
    });
  });
}

function updateFields(patchObj, auditAction = null, auditDetails = '') {
  requireAuthUser();
  const patch = { ...patchObj };
  if (!Object.prototype.hasOwnProperty.call(patch, 'logs')) {
    const keys = Object.keys(patch);
    const action = auditAction || (keys.includes('members') && keys.includes('tasks')
      ? 'Household members and tasks updated'
      : keys.includes('members') ? 'Household members updated'
      : keys.includes('tasks') ? 'Task list updated'
      : 'Household settings updated');
    recordAudit(action, auditDetails || keys.join(', '));
    patch.logs = state.logs;
  }
  commitLocalState();
  runFirestoreWrite('Firebase atomic update error', () =>
    familyDocRef.update(patch).catch((err) => {
      if (err && err.code === 'not-found') return familyDocRef.set(state);
      throw err;
    })
  );
}

function saveFullDocument(auditAction = null, auditDetails = '') {
  requireAuthUser();
  if (auditAction) recordAudit(auditAction, auditDetails);
  commitLocalState();
  runFirestoreWrite('Firebase save error', () => familyDocRef.set(state));
}

function closeModals() {
  document.querySelectorAll('.modal-overlay').forEach(m => m.style.display = 'none');
  redirectAfterLogin = null;
  if (confirmModalResolver) {
    const resolve = confirmModalResolver;
    confirmModalResolver = null;
    resolve(false);
  }
}

function resolveConfirmModal(confirmed) {
  const modal = document.getElementById('confirm-modal');
  if (modal) modal.style.display = 'none';
  if (confirmModalResolver) {
    const resolve = confirmModalResolver;
    confirmModalResolver = null;
    resolve(Boolean(confirmed));
  }
}

function requestConfirm({ title = 'Confirm Action', message, confirmLabel = 'Confirm', danger = true } = {}) {
  const modal = document.getElementById('confirm-modal');
  const titleEl = document.getElementById('confirm-modal-title');
  const msgEl = document.getElementById('confirm-modal-message');
  const acceptBtn = document.getElementById('confirm-modal-accept-btn');
  if (!modal || !titleEl || !msgEl || !acceptBtn) return Promise.resolve(false);

  if (confirmModalResolver) {
    const prevResolve = confirmModalResolver;
    confirmModalResolver = null;
    prevResolve(false);
  }

  titleEl.textContent = title;
  msgEl.textContent = message || '';
  acceptBtn.textContent = confirmLabel;
  acceptBtn.className = danger ? 'btn-outline-danger' : 'btn-outline-primary';
  modal.style.display = 'flex';
  setTimeout(() => acceptBtn.focus(), 30);

  return new Promise((resolve) => {
    confirmModalResolver = resolve;
  });
}

function syncSidebarLayout(isOpen) {
  const main = document.getElementById('main-content');
  const footer = document.getElementById('hub-footer');
  const shouldShift = isOpen && window.innerWidth > 768;
  main.classList.toggle('with-sidebar', shouldShift);
  if (footer) footer.classList.toggle('with-sidebar', shouldShift);
}

/* -------------------------------------------------------------------------
   SITE ENTRY & GOOGLE AUTH GATE
------------------------------------------------------------------------- */
function checkSiteGate() {
  const gateEl = document.getElementById('site-gate');
  if (!gateEl) return;
  if (currentAuthUser) {
    gateEl.classList.add('hidden');
  } else {
    gateEl.classList.remove('hidden');
  }
}

/* -------------------------------------------------------------------------
   ADMIN AUTHENTICATION & NAVIGATION
------------------------------------------------------------------------- */
function openAdminLoginModal(redirectSection = null) {
  redirectAfterLogin = redirectSection;
  document.getElementById('admin-login-user').value = '';
  document.getElementById('admin-login-pass').value = '';
  document.getElementById('admin-login-modal').style.display = 'flex';
  setTimeout(() => document.getElementById('admin-login-user').focus(), 50);
}

function handleApprovalFlagClick() {
  if (isUnlocked) {
    document.getElementById('sidebar').classList.add('visible');
    syncSidebarLayout(true);
    showSection('admin-approvals', document.getElementById('nav-approvals'));
  } else {
    openAdminLoginModal('admin-approvals');
  }
}

function handleAdminButtonClick() {
  if (isUnlocked) {
    const sidebar = document.getElementById('sidebar');
    sidebar.classList.toggle('visible');
    syncSidebarLayout(sidebar.classList.contains('visible'));
  } else {
    openAdminLoginModal(null);
  }
}

function submitAdminLogin() {
  const u = document.getElementById('admin-login-user').value.trim();
  const p = document.getElementById('admin-login-pass').value;
  const expectedUser = state.adminUsername || "admin";
  const expectedPass = state.adminPasscode || "1234";

  if (u.toLowerCase() === expectedUser.toLowerCase() && p === expectedPass) {
    const targetSection = redirectAfterLogin;
    isUnlocked = true;
    closeModals();
    scheduleAdminIdleLock();
    const btn = document.getElementById('admin-header-btn');
    btn.innerText = "🔓 Admin";
    btn.classList.add('unlocked');
    document.getElementById('sidebar').classList.add('visible');
    syncSidebarLayout(true);

    if (targetSection === 'admin-approvals') {
      showSection('admin-approvals', document.getElementById('nav-approvals'));
    } else if (targetSection === 'admin-members') {
      showSection('admin-members', document.getElementById('nav-members'));
    } else {
      showSection('admin-home', document.getElementById('nav-admin-home'));
    }
    renderAll();
  } else {
    showToast('adult', 'Invalid username or password.', true);
  }
}

function lockAdmin() {
  clearAdminIdleTimer();
  isUnlocked = false;
  const btn = document.getElementById('admin-header-btn');
  btn.innerText = "🔒 Admin";
  btn.classList.remove('unlocked');
  document.getElementById('sidebar').classList.remove('visible');
  syncSidebarLayout(false);
  showSection('dashboard', document.getElementById('nav-dashboard'));
}

function showSection(id, btn) {
  if (firestorePermissionDenied) return;
  if (id !== 'dashboard' && !isUnlocked) return;
  document.querySelectorAll('.content-section').forEach(s => s.classList.add('hidden'));
  document.getElementById(id).classList.remove('hidden');
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  if (window.innerWidth <= 768) {
    document.getElementById('sidebar').classList.remove('visible');
    syncSidebarLayout(false);
  }
}

function toggleAccordion(key) {
  state[key] = !state[key];
  updateFields({ [key]: state[key] });
}

function togglePointForm(selectId, staticId, dynamicId) {
  const val = document.getElementById(selectId).value;
  document.getElementById(staticId).classList.toggle('hidden', val !== 'static');
  document.getElementById(dynamicId).classList.toggle('hidden', val !== 'dynamic');
}

function showToast(role, customText, isError = false) {
  const toast = document.getElementById('toast');
  if (!toast) return;
  if (customText) {
    toast.innerText = customText;
  } else {
    const list = role === 'teen' ? teenMessages : kidMessages;
    toast.innerText = list[Math.floor(Math.random() * list.length)];
  }
  toast.classList.toggle('toast-error', Boolean(isError));
  toast.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.remove('show');
    toastTimer = null;
  }, isError ? 4500 : 2500);
}

function dismissPrizeBanner() {
  const banner = document.getElementById('prize-banner');
  if (banner) banner.classList.add('hidden');
  if (prizeBannerTimer) {
    clearTimeout(prizeBannerTimer);
    prizeBannerTimer = null;
  }
}

function showPrizeBanner(message) {
  const banner = document.getElementById('prize-banner');
  const textEl = document.getElementById('prize-banner-text');
  if (!banner || !textEl) return;
  textEl.textContent = message;
  banner.classList.remove('hidden');
  if (prizeBannerTimer) clearTimeout(prizeBannerTimer);
  prizeBannerTimer = setTimeout(() => {
    dismissPrizeBanner();
  }, 7000);
}

/* -------------------------------------------------------------------------
   MEMBER MANAGEMENT, BONUS POINTS & STREAK AWARDS (ATOMIC UPDATES)
------------------------------------------------------------------------- */
function addMember() {
  requireAuthUser();
  const name = document.getElementById('m-name').value.trim();
  const role = document.getElementById('m-role').value;
  const color = document.getElementById('m-color').value;
  if (!name) return showToast('adult', 'Enter a member name.', true);
  const newMember = { id: Date.now(), name, role, points: 0, color: color || '#0d9488' };
  state.members.push(newMember);
  document.getElementById('m-name').value = '';
  updateFields({ members: FieldValue.arrayUnion(newMember) }, 'User added', name);
}

async function deleteMember(id) {
  requireAuthUser();
  const removedMember = state.members.find(m => m.id === id);
  const confirmed = await requestConfirm({
    title: 'Delete Member',
    message: `Delete ${removedMember?.name || 'this member'} and all of their tasks?`,
    confirmLabel: 'Delete',
    danger: true
  });
  if (!confirmed) return;
  state.members = state.members.filter(m => m.id !== id);
  state.tasks = state.tasks.filter(t => t.assigneeId !== id);
  if (selectedMemberId === id) selectedMemberId = null;
  updateFields({ members: state.members, tasks: state.tasks }, 'User deleted', removedMember?.name || String(id));
}

function openEditMember(id) {
  const m = state.members.find(x => x.id === id);
  if (!m) return;
  editId = id;
  document.getElementById('edit-m-name').value = m.name;
  document.getElementById('edit-m-role').value = m.role;
  document.getElementById('edit-m-points').value = m.points;
  document.getElementById('edit-m-color').value = m.color || '#0d9488';
  document.getElementById('edit-m-hidden').checked = m.hiddenFromDashboard === true;
  document.getElementById('edit-member-modal').style.display = 'flex';
}

function submitMemberEdit() {
  requireAuthUser();
  const newName = document.getElementById('edit-m-name').value.trim();
  const newRole = document.getElementById('edit-m-role').value;
  const newPoints = Number(document.getElementById('edit-m-points').value) || 0;
  const newColor = document.getElementById('edit-m-color').value;
  const hiddenFromDashboard = document.getElementById('edit-m-hidden').checked;
  const targetId = editId;
  const previousMember = state.members.find(x => x.id === targetId);
  const wasPreviouslyHidden = previousMember?.hiddenFromDashboard === true;
  const auditAction = wasPreviouslyHidden !== hiddenFromDashboard
    ? (hiddenFromDashboard ? 'User hidden from dashboard' : 'User shown on dashboard')
    : 'User updated';
  const auditDetails = previousMember?.name || newName;

  closeModals();

  mutateHousehold('Member edit transaction failed', (doc) => ({
    members: (doc.members || []).map(m =>
      m.id === targetId ? { ...m, name: newName, role: newRole, points: newPoints, color: newColor, hiddenFromDashboard } : m
    ),
    logs: appendLog(doc.logs, auditLogEntry(auditAction, auditDetails))
  }));
}

function giveBonusPoints() {
  requireAuthUser();
  const memberId = Number(document.getElementById('bonus-member-select').value);
  const delta = parseInt(document.getElementById('bonus-points-input').value, 10);
  const reason = document.getElementById('bonus-reason-input').value.trim();

  if (!memberId) return showToast('adult', 'Please select a member.', true);
  if (Number.isNaN(delta) || delta === 0) return showToast('adult', 'Please enter a non-zero point amount.', true);

  const member = state.members.find(m => m.id === memberId);
  if (!member) return;

  const label = reason ? `Bonus: ${reason}` : (delta > 0 ? "Bonus Points" : "Point Adjustment");
  const logEntry = {
    memberName: member.name,
    role: member.role,
    type: 'bonus',
    taskName: label,
    pointsDelta: delta,
    unit: currencyMap[member.role] || ''
  };

  document.getElementById('bonus-points-input').value = '';
  document.getElementById('bonus-reason-input').value = '';
  showToast(member.role, delta > 0 ? `Added +${delta}! ⭐` : `Adjusted ${delta}`);

  mutateHousehold('Bonus points transaction failed', (doc) => ({
    members: (doc.members || []).map(m =>
      m.id === memberId ? { ...m, points: (Number(m.points) || 0) + delta } : m
    ),
    logs: appendLog(doc.logs, logEntry)
  }));
}

function updateOneOffUnitLabel() {
  const select = document.getElementById('oneoff-member-select');
  const labelEl = document.getElementById('oneoff-amount-label');
  const btnEl = document.getElementById('oneoff-submit-btn');
  if (!select || !labelEl || !btnEl) return;

  const memberId = Number(select.value);
  const member = state.members.find(m => m.id === memberId);
  if (!member) {
    labelEl.textContent = 'Tokens / Minutes';
    btnEl.textContent = 'Award Tokens / Minutes';
  } else if (member.role === 'kid') {
    labelEl.textContent = 'Tokens';
    btnEl.textContent = 'Award Tokens';
  } else if (member.role === 'teen') {
    labelEl.textContent = 'Minutes';
    btnEl.textContent = 'Award Minutes';
  } else {
    labelEl.textContent = 'Points';
    btnEl.textContent = 'Award Points';
  }
}

function awardOneOffTask() {
  requireAuthUser();
  const memberId = Number(document.getElementById('oneoff-member-select').value);
  const taskName = document.getElementById('oneoff-task-name').value.trim();
  const amount = parseInt(document.getElementById('oneoff-amount-input').value, 10);

  if (!memberId) return showToast('adult', 'Please select a family member.', true);
  if (!taskName) return showToast('adult', 'Please enter a name for the one-off task.', true);
  if (Number.isNaN(amount) || amount <= 0) return showToast('adult', 'Please enter a positive number of tokens or minutes.', true);

  const member = state.members.find(m => m.id === memberId);
  if (!member) return;

  const unit = currencyMap[member.role] || '';
  const unitSuffix = unit ? ` ${unit}` : '';
  const logEntry = {
    memberName: member.name,
    role: member.role,
    type: 'one-off',
    taskName,
    pointsDelta: amount,
    unit
  };

  document.getElementById('oneoff-task-name').value = '';
  document.getElementById('oneoff-amount-input').value = '';
  showToast(member.role, `Awarded +${amount}${unitSuffix} to ${member.name}! ⭐`);

  mutateHousehold('One-off task award failed', (doc) => ({
    members: (doc.members || []).map(m =>
      m.id === memberId ? { ...m, points: (Number(m.points) || 0) + amount } : m
    ),
    logs: appendLog(doc.logs, logEntry)
  }));
}

function toggleStreakAwardFilter() {
  showOnlyUnclaimedAwards = !showOnlyUnclaimedAwards;
  lastStreakAwardsSignature = '';
  renderAll();
}

function toggleStreakAwardClaimed(awardId) {
  requireAuthUser();
  const awardsList = Array.isArray(state.streakAwards) ? state.streakAwards : [];
  const target = awardsList.find(a => String(a.id) === String(awardId));
  if (!target) return;
  const nextClaimed = !target.claimed;
  const auditAction = nextClaimed ? 'Streak reward marked claimed' : 'Streak reward marked unclaimed';
  const auditDetails = target.prize || target.taskName || '';

  lastStreakAwardsSignature = '';
  mutateHousehold('Streak award toggle failed', (doc) => ({
    streakAwards: (Array.isArray(doc.streakAwards) ? doc.streakAwards : []).map(a =>
      String(a.id) === String(awardId) ? { ...a, claimed: nextClaimed } : a
    ),
    logs: appendLog(doc.logs, auditLogEntry(auditAction, auditDetails))
  }));
}

async function clearActivityLog() {
  requireAuthUser();
  const confirmed = await requestConfirm({
    title: 'Clear Activity Log',
    message: 'Clear the entire Activity Log? This cannot be undone.',
    confirmLabel: 'Clear Log',
    danger: true
  });
  if (!confirmed) return;
  state.logs = appendLog([], auditLogEntry('Activity log cleared', 'Previous activity entries were cleared.'));
  lastLogsSignature = '';
  updateFields({ logs: state.logs });
}

async function clearAllPoints() {
  requireAuthUser();
  const confirmed = await requestConfirm({
    title: 'Reset All Balances',
    message: 'Reset all member point balances to 0?',
    confirmLabel: 'Reset Balances',
    danger: true
  });
  if (!confirmed) return;
  mutateHousehold('Clear points transaction failed', (doc) => ({
    members: (doc.members || []).map(m => ({ ...m, points: 0 })),
    logs: appendLog(doc.logs, {
      memberName: 'All Members',
      role: 'adult',
      type: 'reset',
      taskName: 'Reset All Point Balances',
      pointsDelta: 0,
      unit: ''
    })
  }));
}

/* -------------------------------------------------------------------------
   TIMED TASK CONTROLS (TIMESTAMP-BASED, SYNCED VIA FIRESTORE)
------------------------------------------------------------------------- */
function startTaskTimer(taskId) {
  requireAuthUser();
  const nowMs = Date.now();
  const key = String(taskId);
  mutateHousehold('Start task timer failed', (doc) => {
    const timers = { ...getTaskTimersMap(doc) };
    const existing = timers[key] || { accumulatedMs: 0, startedAt: null, status: 'idle' };
    if (existing.status === 'running') return null;
    timers[key] = {
      accumulatedMs: Number(existing.accumulatedMs) || 0,
      startedAt: nowMs,
      status: 'running'
    };
    return { taskTimers: timers };
  });
}

function pauseTaskTimer(taskId) {
  requireAuthUser();
  const nowMs = Date.now();
  const key = String(taskId);
  mutateHousehold('Pause task timer failed', (doc) => {
    const timers = { ...getTaskTimersMap(doc) };
    const existing = timers[key];
    if (!existing || existing.status !== 'running') return null;
    timers[key] = {
      accumulatedMs: getTaskTimerElapsedMs(taskId, nowMs, doc),
      startedAt: null,
      status: 'paused'
    };
    return { taskTimers: timers };
  });
}

function resetTaskTimer(taskId) {
  requireAuthUser();
  const key = String(taskId);
  mutateHousehold('Reset task timer failed', (doc) => {
    const timers = { ...getTaskTimersMap(doc) };
    if (!Object.prototype.hasOwnProperty.call(timers, key)) return null;
    delete timers[key];
    return { taskTimers: timers };
  });
}

function stopAndCompleteTask(taskId) {
  requireAuthUser();
  completeTask(taskId, { useTimer: true });
}

function updateActiveTimerDisplays() {
  const nodes = document.querySelectorAll('[data-timer-task-id]');
  if (!nodes.length) return;
  const now = Date.now();
  nodes.forEach((el) => {
    const taskId = Number(el.dataset.timerTaskId);
    const targetSeconds = Number(el.dataset.targetSeconds) || 0;
    const entry = getTaskTimerEntry(taskId);
    if (!entry) return;
    const elapsedSeconds = Math.floor(getTaskTimerElapsedMs(taskId, now) / 1000);
    const reached = targetSeconds > 0 && elapsedSeconds >= targetSeconds;
    el.classList.toggle('reached', reached);
    const prefix = entry.status === 'paused' ? '⏸ Paused: ' : (reached ? '✓ Goal reached: ' : '⏱ ');
    const targetSuffix = targetSeconds > 0 ? ` / ${formatClockDuration(targetSeconds)}` : '';
    el.textContent = `${prefix}${formatClockDuration(elapsedSeconds)}${targetSuffix}`;
  });
}

/* -------------------------------------------------------------------------
   TASK LIST MANAGEMENT (ATOMIC UPDATES & TRANSACTIONS)
------------------------------------------------------------------------- */
function addTask() {
  requireAuthUser();
  const name = document.getElementById('t-name').value.trim();
  const selectedUserIds = Array.from(document.querySelectorAll('.t-assignee-cb:checked'))
    .map(cb => Number(cb.value));
  const taskType = document.getElementById('t-task-type').value === 'as-needed' ? 'as-needed' : 'daily';
  const durationMinutes = Math.max(0, parseInt(document.getElementById('t-duration').value, 10) || 0);
  const goal = Number(document.getElementById('t-goal').value) || 0;
  const prize = document.getElementById('t-prize').value.trim();
  const type = document.getElementById('t-type').value;
  const points = Number(document.getElementById('t-points').value) || 0;
  const max = Number(document.getElementById('t-max').value) || 10;
  const min = Number(document.getElementById('t-min').value) || 2;
  const desc = document.getElementById('t-desc').value.trim();

  if (!name) return showToast('adult', 'Please enter a task name.', true);
  if (selectedUserIds.length === 0) return showToast('adult', 'Please select at least one user.', true);

  const createdTasks = selectedUserIds.map((userId, index) => ({
    id: Date.now() + index,
    name,
    assigneeId: userId,
    taskType,
    durationMinutes,
    goal,
    prize,
    type,
    points,
    dynamic: { min, max },
    desc,
    streak: 0,
    goalStreak: 0,
    lastCompleted: null,
    prevLastCompleted: null
  }));

  state.tasks.push(...createdTasks);

  document.getElementById('t-name').value = '';
  document.getElementById('t-task-type').value = 'daily';
  document.getElementById('t-duration').value = '0';
  document.getElementById('t-goal').value = '0';
  document.getElementById('t-prize').value = '';
  document.getElementById('t-desc').value = '';
  document.querySelectorAll('.t-assignee-cb').forEach(cb => cb.checked = false);

  updateFields({ tasks: FieldValue.arrayUnion(...createdTasks) }, 'Task added', name + ' (' + (taskType === 'daily' ? 'Daily' : 'As Needed') + ')');
}

async function deleteTask(id) {
  requireAuthUser();
  const targetTask = state.tasks.find(t => t.id === id);
  const confirmed = await requestConfirm({
    title: 'Delete Task',
    message: `Delete "${targetTask?.name || 'this task'}"?`,
    confirmLabel: 'Delete',
    danger: true
  });
  if (!confirmed) return;
  state.tasks = state.tasks.filter(t => t.id !== id);
  const nextTimers = { ...getTaskTimersMap(state) };
  const hadTimer = Object.prototype.hasOwnProperty.call(nextTimers, String(id));
  if (hadTimer) {
    delete nextTimers[String(id)];
    state.taskTimers = nextTimers;
  }
  const taskName = targetTask?.name || String(id);
  if (targetTask) {
    updateFields({ tasks: FieldValue.arrayRemove(targetTask), ...(hadTimer ? { taskTimers: nextTimers } : {}) }, 'Task deleted', taskName);
  } else {
    updateFields({ tasks: state.tasks, ...(hadTimer ? { taskTimers: nextTimers } : {}) }, 'Task deleted', taskName);
  }
}

function openEditTask(id) {
  const t = state.tasks.find(x => x.id === id);
  if (!t) return;
  editId = id;
  document.getElementById('edit-t-name').value = t.name;
  document.getElementById('edit-t-assignee').value = t.assigneeId;
  document.getElementById('edit-t-task-type').value = normalizeTaskCategory(t);
  document.getElementById('edit-t-duration').value = Number(t.durationMinutes) || 0;
  document.getElementById('edit-t-goal').value = t.goal || 0;
  document.getElementById('edit-t-prize').value = t.prize || '';
  document.getElementById('edit-t-type').value = t.type || 'static';
  document.getElementById('edit-t-points').value = t.points || 0;
  document.getElementById('edit-t-max').value = t.dynamic?.max || 10;
  document.getElementById('edit-t-min').value = t.dynamic?.min || 2;
  document.getElementById('edit-t-desc').value = t.desc || '';
  togglePointForm('edit-t-type', 'edit-t-static', 'edit-t-dynamic');
  document.getElementById('edit-task-modal').style.display = 'flex';
}

function submitTaskEdit() {
  requireAuthUser();
  const targetId = editId;
  const updatedFields = {
    name: document.getElementById('edit-t-name').value.trim(),
    assigneeId: Number(document.getElementById('edit-t-assignee').value),
    taskType: document.getElementById('edit-t-task-type').value === 'as-needed' ? 'as-needed' : 'daily',
    durationMinutes: Math.max(0, parseInt(document.getElementById('edit-t-duration').value, 10) || 0),
    goal: Number(document.getElementById('edit-t-goal').value) || 0,
    prize: document.getElementById('edit-t-prize').value.trim(),
    type: document.getElementById('edit-t-type').value,
    points: Number(document.getElementById('edit-t-points').value) || 0,
    dynamic: {
      max: Number(document.getElementById('edit-t-max').value) || 10,
      min: Number(document.getElementById('edit-t-min').value) || 2
    },
    desc: document.getElementById('edit-t-desc').value.trim()
  };

  closeModals();

  const localTask = state.tasks.find(x => x.id === targetId);
  const auditDetails = localTask ? localTask.name + ' → ' + updatedFields.name : updatedFields.name;

  mutateHousehold('Task edit transaction failed', (doc) => ({
    tasks: (doc.tasks || []).map(t =>
      t.id === targetId ? { ...t, ...updatedFields } : t
    ),
    logs: appendLog(doc.logs, auditLogEntry('Task updated', auditDetails))
  }));
}

async function resetAllTaskChecks() {
  requireAuthUser();
  const confirmed = await requestConfirm({
    title: 'Reset Daily Sweep',
    message: "Reset today's completion checkmarks for all tasks?",
    confirmLabel: 'Reset Checks',
    danger: true
  });
  if (!confirmed) return;
  mutateHousehold('Reset checks transaction failed', (doc) => ({
    tasks: (doc.tasks || []).map(t => ({ ...t, lastCompleted: null })),
    logs: appendLog(doc.logs, {
      memberName: 'All Members',
      role: 'adult',
      type: 'reset',
      taskName: 'Reset Daily Completion Checkmarks',
      pointsDelta: 0,
      unit: ''
    })
  }));
}

async function resetAllTaskGoals() {
  requireAuthUser();
  const confirmed = await requestConfirm({
    title: 'Reset Streak Progress',
    message: 'Reset all streak progress counters to 0?',
    confirmLabel: 'Reset Streaks',
    danger: true
  });
  if (!confirmed) return;
  mutateHousehold('Reset goals transaction failed', (doc) => ({
    tasks: (doc.tasks || []).map(t => ({ ...t, streak: 0, goalStreak: 0 })),
    logs: appendLog(doc.logs, {
      memberName: 'All Members',
      role: 'adult',
      type: 'reset',
      taskName: 'Reset All Streak Progress',
      pointsDelta: 0,
      unit: ''
    })
  }));
}

/* -------------------------------------------------------------------------
   CONFLICT-FREE TASK COMPLETION & APPROVAL WORKFLOW
------------------------------------------------------------------------- */
function completeTask(taskId, options = {}) {
  requireAuthUser();
  const useTimer = Boolean(options && options.useTimer);
  const nowMs = Date.now();
  const approvalId = nowMs + Math.floor(Math.random() * 10000);
  let toastRole = null;

  mutateHousehold('Complete task transaction failed', (doc, { isLocal }) => {
    const result = buildTaskCompletionPatch(doc, {
      taskId,
      useTimer,
      nowMs,
      approvalId,
      wrapNewApproval: isLocal ? null : (item) => FieldValue.arrayUnion(item)
    });
    if (!result) return null;
    if (isLocal) {
      toastRole = result.toastRole;
      result.unlockedPrizes.forEach((p) => {
        showPrizeBanner(`${p.memberName} completed "${p.taskName}" ${p.goal} days in a row and unlocked: ${p.prizeLabel}!`);
      });
    }
    return result.patch;
  });

  if (toastRole) showToast(toastRole);
}

function handleApproval(appId, approved) {
  requireAuthUser();
  const nowMs = Date.now();
  mutateHousehold('Approval transaction failed', (doc, { isLocal }) => {
    const result = buildApprovalDecisionPatch(doc, { appId, approved, nowMs });
    if (!result) return null;
    if (isLocal) {
      result.unlockedPrizes.forEach((p) => {
        showPrizeBanner(`${p.memberName} completed "${p.taskName}" ${p.goal} days in a row and unlocked: ${p.prizeLabel}!`);
      });
    }
    return result.patch;
  });
}

/* -------------------------------------------------------------------------
   SETTINGS, WEATHER, BACKUP & RESTORE (ATOMIC FIELD UPDATES)
------------------------------------------------------------------------- */
function saveFamilyName() {
  state.familyName = document.getElementById('family-name-input').value.trim();
  updateFields({ familyName: state.familyName });
  showToast('adult', 'Hub name saved!');
}

function closeWeatherHourlyPopover(e) {
  if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
  if (weatherViewMode === 'hourly') {
    weatherViewMode = 'temp';
    localStorage.setItem('familyHubWeatherMode', weatherViewMode);
    renderWeatherPill();
  }
}

function renderWeatherPill() {
  const pill = document.getElementById('weather-pill');
  const popover = document.getElementById('weather-hourly-popover');
  if (!pill) return;
  const loc = state.weatherLocation;
  if (!loc || typeof loc.latitude !== 'number' || typeof loc.longitude !== 'number') {
    pill.classList.add('hidden');
    pill.innerHTML = '';
    if (popover) popover.classList.add('hidden');
    return;
  }

  pill.classList.remove('hidden');
  if (!weatherData) {
    pill.innerHTML = `<span>⛅</span><span>--°F</span>`;
    if (popover) popover.classList.add('hidden');
    return;
  }

  const locLabel = loc.label ? `${loc.label} — ` : '';
  if (weatherViewMode === 'rain') {
    const whenText = weatherData.rainChance > 0 && weatherData.rainTime
      ? `· ~${escapeHtml(weatherData.rainTime)}`
      : 'today';
    pill.innerHTML = `<span>🌧️ ${weatherData.rainChance}% rain</span><span class="weather-pill-sub">${whenText}</span>`;
    pill.title = `${locLabel}Chance of rain: ${weatherData.rainChance}%${weatherData.rainTime ? ' around ' + weatherData.rainTime : ''}. Tap for hourly forecast.`;
    if (popover) popover.classList.add('hidden');
  } else if (weatherViewMode === 'hourly') {
    pill.innerHTML = `<span>🕒 Hourly</span><span class="weather-pill-sub">· ${weatherData.currentTemp}°F ▾</span>`;
    pill.title = `${locLabel}Hourly forecast. Tap to return to temperature.`;
    if (popover) {
      const rows = Array.isArray(weatherData.hourly) && weatherData.hourly.length
        ? weatherData.hourly.map(h => `
            <div class="weather-hourly-row">
              <span class="weather-hourly-time">${escapeHtml(h.time)}</span>
              <span>${h.icon}</span>
              <span class="weather-hourly-temp">${h.temp}°F</span>
              <span class="weather-hourly-rain ${h.rainChance >= 30 ? 'likely' : ''}">💧 ${h.rainChance}%</span>
            </div>
          `).join('')
        : `<div style="color:var(--text-muted); font-size:0.84rem; padding:8px 0;">Hourly forecast unavailable.</div>`;
      popover.innerHTML = `
        <div class="weather-hourly-header">
          <span>${escapeHtml(loc.label || 'Hourly Forecast')}</span>
          <button type="button" onclick="closeWeatherHourlyPopover(event)" style="background:none; border:none; color:var(--text-muted); font-size:0.95rem; padding:2px 6px;" title="Close">✕</button>
        </div>
        <div class="weather-hourly-list">${rows}</div>
      `;
      popover.classList.remove('hidden');
    }
  } else {
    pill.innerHTML = `<span>${weatherData.icon} ${weatherData.currentTemp}°F</span><span class="weather-pill-sub">· H:${weatherData.highTemp}° L:${weatherData.lowTemp}°</span>`;
    pill.title = `${locLabel}${weatherData.currentTemp}°F (High ${weatherData.highTemp}° / Low ${weatherData.lowTemp}°). Tap for rain chance.`;
    if (popover) popover.classList.add('hidden');
  }
}

function toggleWeatherMode(e) {
  if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
  if (weatherViewMode === 'temp') weatherViewMode = 'rain';
  else if (weatherViewMode === 'rain') weatherViewMode = 'hourly';
  else weatherViewMode = 'temp';
  localStorage.setItem('familyHubWeatherMode', weatherViewMode === 'hourly' ? 'temp' : weatherViewMode);
  renderWeatherPill();
}

document.addEventListener('click', (e) => {
  if (weatherViewMode !== 'hourly') return;
  const wrap = document.getElementById('weather-wrap');
  const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
  if (wrap && !wrap.contains(e.target) && !path.includes(wrap)) {
    closeWeatherHourlyPopover();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (confirmModalResolver) {
    resolveConfirmModal(false);
    return;
  }
  if (weatherViewMode === 'hourly') {
    closeWeatherHourlyPopover();
  }
});

async function refreshWeatherIfNeeded(force = false) {
  const loc = state.weatherLocation;
  if (!loc || typeof loc.latitude !== 'number' || typeof loc.longitude !== 'number') {
    weatherData = null;
    lastWeatherLocationKey = '';
    renderWeatherPill();
    return;
  }

  const locKey = `${loc.latitude.toFixed(4)},${loc.longitude.toFixed(4)}`;
  if (locKey !== lastWeatherLocationKey) {
    lastWeatherLocationKey = locKey;
    lastWeatherFetchAt = 0;
    weatherData = null;
    try {
      const cached = JSON.parse(localStorage.getItem(WEATHER_CACHE_KEY) || 'null');
      if (cached && cached.locKey === locKey && cached.summary && Array.isArray(cached.summary.hourly) && (Date.now() - cached.fetchedAt) < WEATHER_REFRESH_MS) {
        weatherData = cached.summary;
        lastWeatherFetchAt = cached.fetchedAt;
      }
    } catch (err) {
      // Ignore malformed cache
    }
    renderWeatherPill();
  }

  if (!force && weatherData && (Date.now() - lastWeatherFetchAt) < WEATHER_REFRESH_MS) {
    return;
  }
  if (weatherFetchInFlight) return;

  weatherFetchInFlight = true;
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(loc.latitude)}&longitude=${encodeURIComponent(loc.longitude)}&current=temperature_2m,weather_code&hourly=temperature_2m,weather_code,precipitation_probability&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&temperature_unit=fahrenheit&timezone=auto&forecast_days=2`;
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`Weather HTTP ${resp.status}`);
    const json = await resp.json();
    const summary = summarizeDailyWeather(json);
    if (summary) {
      weatherData = summary;
      lastWeatherFetchAt = Date.now();
      localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify({
        locKey,
        fetchedAt: lastWeatherFetchAt,
        summary
      }));
      renderWeatherPill();
    }
  } catch (err) {
    console.error('Weather fetch failed:', err);
  } finally {
    weatherFetchInFlight = false;
  }
}

async function saveWeatherLocation() {
  requireAuthUser();
  const input = document.getElementById('weather-location-input');
  const query = input ? input.value.trim() : '';
  if (!query) {
    state.weatherLocation = null;
    weatherData = null;
    lastWeatherLocationKey = '';
    localStorage.removeItem(WEATHER_CACHE_KEY);
    updateFields({ weatherLocation: null }, 'Weather location cleared');
    renderWeatherPill();
    return showToast('adult', 'Weather location cleared.');
  }

  try {
    const lookup = async (nameQuery) => {
      const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(nameQuery)}&count=1&language=en&format=json`;
      const resp = await fetch(geoUrl);
      if (!resp.ok) throw new Error(`Geocoding HTTP ${resp.status}`);
      const data = await resp.json();
      return Array.isArray(data?.results) && data.results.length ? data.results[0] : null;
    };

    let hit = await lookup(query);
    if (!hit && query.includes(',')) {
      hit = await lookup(query.split(',')[0].trim());
    }
    if (!hit) {
      return showToast('adult', 'Could not find that city or ZIP code. Try a city name or 5-digit US ZIP code.', true);
    }

    const label = [hit.name, hit.admin1].filter(Boolean).join(', ');
    state.weatherLocation = {
      query,
      label,
      latitude: Number(hit.latitude),
      longitude: Number(hit.longitude)
    };
    updateFields({ weatherLocation: state.weatherLocation }, 'Weather location updated', label);
    await refreshWeatherIfNeeded(true);
    showToast('adult', `Weather location saved: ${label}`);
  } catch (err) {
    console.error('Weather geocoding error:', err);
    showToast('adult', 'Could not look up that location right now. Check your connection and try again.', true);
  }
}

function saveCalendarUrl() {
  const rawUrl = document.getElementById('cal-url-input').value.trim();
  const normalized = normalizeCalendarUrl(rawUrl);
  if (rawUrl && !normalized) {
    return showToast('adult', 'Please enter a valid https:// Google Calendar embed URL.', true);
  }
  state.calendarUrl = normalized;
  document.getElementById('cal-url-input').value = state.calendarUrl;
  updateFields({ calendarUrl: state.calendarUrl });
  showToast('adult', 'Calendar URL saved!');
}

function toggleCalendarVisibility() {
  state.showCalendar = document.getElementById('show-calendar-toggle').checked;
  updateFields({ showCalendar: state.showCalendar });
}

function updateAdminCredentials() {
  const newUser = document.getElementById('change-admin-user-input').value.trim();
  const newPass = document.getElementById('change-pass-input').value.trim();
  if (!newUser && !newPass) return showToast('adult', 'Enter a new username or password.', true);
  const patch = {};
  if (newUser) {
    state.adminUsername = newUser;
    patch.adminUsername = newUser;
  }
  if (newPass) {
    state.adminPasscode = newPass;
    patch.adminPasscode = newPass;
  }
  document.getElementById('change-pass-input').value = '';
  updateFields(patch);
  showToast('adult', 'Admin login credentials updated!');
}

function saveAdminAutoLock() {
  requireAuthUser();
  const select = document.getElementById('admin-autolock-select');
  const mins = normalizeAutoLockMinutes(select ? select.value : 5);
  state.adminAutoLockMinutes = mins;
  scheduleAdminIdleLock();
  updateFields({ adminAutoLockMinutes: mins }, 'Admin auto-lock updated', mins > 0 ? `${mins} min` : 'Off');
  showToast('adult', mins > 0 ? `Admin auto-lock set to ${mins} min` : 'Admin auto-lock turned off');
}

function isParentNotificationsSupported() {
  return typeof window !== 'undefined' && 'Notification' in window;
}

function isParentNotificationsEnabled() {
  return (
    isParentNotificationsSupported() &&
    Notification.permission === 'granted' &&
    localStorage.getItem(NOTIFICATION_PREF_KEY) === 'true'
  );
}

async function dispatchParentNotification({ title, body, tag, target = 'admin-approvals' }) {
  if (!isParentNotificationsEnabled()) return;
  const opts = {
    body: body || '',
    tag: tag || undefined,
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    data: { target }
  };
  try {
    if ('serviceWorker' in navigator && typeof navigator.serviceWorker.getRegistration === 'function') {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, opts);
        return;
      }
    }
  } catch (err) {
    console.warn('Service worker notification fallback:', err);
  }
  try {
    new Notification(title, opts);
  } catch (err) {
    console.warn('Browser notification failed:', err);
  }
}

async function toggleParentNotifications() {
  if (!isParentNotificationsSupported()) {
    return showToast('adult', 'Notifications are not supported here (on iOS, install to Home Screen first).', true);
  }
  if (isParentNotificationsEnabled()) {
    localStorage.setItem(NOTIFICATION_PREF_KEY, 'false');
    renderNotificationSettings();
    return showToast('adult', 'Notifications turned off on this device.');
  }
  let permission = Notification.permission;
  if (permission !== 'granted') {
    permission = await Notification.requestPermission();
  }
  if (permission !== 'granted') {
    localStorage.setItem(NOTIFICATION_PREF_KEY, 'false');
    renderNotificationSettings();
    return showToast('adult', 'Notification permission was not granted.', true);
  }
  localStorage.setItem(NOTIFICATION_PREF_KEY, 'true');
  renderNotificationSettings();
  showToast('adult', 'Parent notifications enabled on this device!');
}

function sendTestParentNotification() {
  if (!isParentNotificationsEnabled()) {
    return showToast('adult', 'Enable Parent Notifications on this device first.', true);
  }
  dispatchParentNotification({
    title: '🔔 Family Hub Notifications Active',
    body: 'You will be notified here when tasks await approval or streak prizes unlock.',
    tag: `family-hub-test-${Date.now()}`,
    target: 'admin-approvals'
  });
  showToast('adult', 'Test notification sent!');
}

function renderNotificationSettings() {
  const statusEl = document.getElementById('notification-status-text');
  const toggleBtn = document.getElementById('notification-toggle-btn');
  const testBtn = document.getElementById('notification-test-btn');
  if (!statusEl || !toggleBtn || !testBtn) return;

  if (!isParentNotificationsSupported()) {
    statusEl.textContent = 'Not supported in this browser (on iOS, install Family Hub to your Home Screen first).';
    toggleBtn.textContent = '🔔 Notifications Unavailable';
    toggleBtn.disabled = true;
    testBtn.classList.add('hidden');
    return;
  }

  toggleBtn.disabled = false;
  if (Notification.permission === 'denied') {
    statusEl.textContent = 'Blocked in browser settings — allow notifications for this site to enable alerts.';
    toggleBtn.textContent = '🔔 Enable Notifications';
    testBtn.classList.add('hidden');
  } else if (isParentNotificationsEnabled()) {
    statusEl.textContent = 'Active on this device — alerts when kids submit tasks or unlock streak prizes.';
    toggleBtn.textContent = '🔕 Disable Notifications';
    testBtn.classList.remove('hidden');
  } else {
    statusEl.textContent = 'Off on this device. Enable to alert parents while Family Hub is open or backgrounded.';
    toggleBtn.textContent = '🔔 Enable Notifications';
    testBtn.classList.add('hidden');
  }
}

function exportData() {
  const safeSnapshot = sanitizeBackupState(migrateLegacyFields(state));
  const blob = new Blob([JSON.stringify(safeSnapshot, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `family-hub-backup-${new Date().toISOString().slice(0,10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function importData(event) {
  requireAuthUser();
  const input = event.target;
  const file = input.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function(e) {
    try {
      const imported = JSON.parse(e.target.result);
      const validation = validateBackupPayload(imported);
      if (!validation.valid) {
        showToast('adult', `Invalid backup file: ${validation.error}`, true);
        return;
      }
      const sanitizedImport = sanitizeBackupState(imported);
      state = migrateLegacyFields({
        ...state,
        ...sanitizedImport,
        calendarUrl: normalizeCalendarUrl(sanitizedImport.calendarUrl ?? state.calendarUrl)
      });
      notificationBaseline = diffNotificationEvents(null, state).nextBaseline;
      saveFullDocument('Household data restored', 'Imported a backup file.');
      showToast('adult', 'Hub data restored successfully!');
    } catch (err) {
      showToast('adult', 'Invalid backup file.', true);
    } finally {
      input.value = '';
    }
  };
  reader.readAsText(file);
}

async function nuclearReset() {
  requireAuthUser();
  const confirmed = await requestConfirm({
    title: 'Nuclear System Reset',
    message: 'This will wipe all members, task lists, and points. Continue?',
    confirmLabel: 'Wipe Everything',
    danger: true
  });
  if (!confirmed) return;
  stopHouseholdListener();
  familyDocRef.delete()
    .then(() => {
      localStorage.clear();
      sessionStorage.clear();
      location.reload();
    })
    .catch((err) => {
      console.error('Nuclear reset failed:', err);
      showToast('adult', 'Reset failed — check your connection or permissions.', true);
      startHouseholdListener();
    });
}

/* -------------------------------------------------------------------------
   UI RENDERING ENGINE
------------------------------------------------------------------------- */
function renderTaskRow(t) {
  const logicLabel = t.type === 'dynamic' ? `D:${Number(t.dynamic?.min) || 0} to ${Number(t.dynamic?.max) || 0}` : `S:${Number(t.points) || 0}`;
  const scheduleBadge = normalizeTaskCategory(t) === 'as-needed' ? ' • As Needed' : '';
  const timerBadge = (Number(t.durationMinutes) || 0) > 0 ? ` • ⏱ ${Number(t.durationMinutes)} min` : '';
  const taskId = Number(t.id) || 0;
  return `
    <tr>
      <td><strong>${escapeHtml(t.name)}</strong><span style="font-size:0.78rem; color:var(--text-muted); margin-left:6px;">${scheduleBadge}${timerBadge}</span>${t.desc ? `<div style="font-size:0.85rem; color:var(--text-muted); margin-top:2px;">${escapeHtml(t.desc)}</div>` : ''}</td>
      <td>${t.goal ? (Number(t.goal) || 0) + 'd' : 0}</td>
      <td>${escapeHtml(t.prize || 'None')}</td>
      <td>${escapeHtml(logicLabel)}</td>
      <td style="text-align:right; white-space:nowrap;">
        <button type="button" class="btn-outline-primary" style="padding:6px 12px; font-size:0.85rem;" onclick="openEditTask(${taskId})">Edit</button>
        <button type="button" class="btn-outline-danger" style="padding:6px 12px; font-size:0.85rem;" onclick="deleteTask(${taskId})">X</button>
      </td>
    </tr>
  `;
}

function renderLogsSection() {
  const tbody = document.getElementById('activity-log-body');
  if (!tbody) return;
  const logs = Array.isArray(state.logs) ? state.logs : [];
  const sig = JSON.stringify(logs);
  if (sig === lastLogsSignature) return;
  lastLogsSignature = sig;

  if (logs.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; color:var(--text-muted);">No activity logged yet.</td></tr>`;
    return;
  }

  tbody.innerHTML = logs.map(entry => {
    let eventLabel = 'Activity';
    if (entry.type === 'completion') eventLabel = 'Completed';
    else if (entry.type === 'approval') eventLabel = 'Approved';
    else if (entry.type === 'one-off') eventLabel = 'One-Off Task';
    else if (entry.type === 'bonus') eventLabel = 'Bonus / Adjustment';
    else if (entry.type === 'prize') eventLabel = 'Streak Unlocked';
    else if (entry.type === 'reset') eventLabel = 'System Reset';
    else if (entry.type === 'audit') eventLabel = entry.action || 'Household update';

    const details = entry.details || (entry.prize
      ? `${entry.taskName || ''} • Prize: ${entry.prize}`
      : (entry.taskName || ''));

    const delta = Number(entry.pointsDelta) || 0;
    const changeText = delta === 0
      ? 'No change'
      : `${delta > 0 ? '+' : ''}${delta}${entry.unit ? ' ' + entry.unit : ''}`;

    return `
      <tr>
        <td style="white-space:nowrap; color:var(--text-muted);">${escapeHtml(formatTimestamp(entry.timestamp))}</td>
        <td><strong>${escapeHtml(entry.memberName || 'System')}</strong></td>
        <td>${escapeHtml(entry.actor || '—')}</td>
        <td>${escapeHtml(eventLabel)}</td>
        <td>${escapeHtml(details)}</td>
        <td style="font-weight:700;">${escapeHtml(changeText)}</td>
      </tr>
    `;
  }).join('');
}

function renderStreakAwardsSection() {
  const filterBtn = document.getElementById('streak-filter-btn');
  const tbody = document.getElementById('streak-awards-body');
  if (filterBtn) {
    filterBtn.innerText = showOnlyUnclaimedAwards ? 'Filter: Unclaimed' : 'Filter: All';
  }
  if (!tbody) return;

  const allAwards = Array.isArray(state.streakAwards) ? state.streakAwards : [];
  const filteredAwards = showOnlyUnclaimedAwards
    ? allAwards.filter(a => !a.claimed)
    : allAwards;

  const sig = JSON.stringify({ showOnlyUnclaimedAwards, filteredAwards });
  if (sig === lastStreakAwardsSignature) return;
  lastStreakAwardsSignature = sig;

  if (filteredAwards.length === 0) {
    const emptyMsg = showOnlyUnclaimedAwards
      ? 'No unclaimed streak prizes.'
      : 'No streak awards earned yet.';
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; color:var(--text-muted);">${escapeHtml(emptyMsg)}</td></tr>`;
    return;
  }

  tbody.innerHTML = filteredAwards.map(award => {
    const statusPill = award.claimed
      ? `<span class="status-pill claimed">Claimed</span>`
      : `<span class="status-pill unclaimed">Needs Reward</span>`;
    const actionLabel = award.claimed ? 'Mark Unclaimed' : 'Mark Claimed';
    const awardId = Number(award.id) || 0;
    return `
      <tr>
        <td style="white-space:nowrap; color:var(--text-muted);">${escapeHtml(formatTimestamp(award.timestamp))}</td>
        <td><strong>${escapeHtml(award.memberName || 'Member')}</strong></td>
        <td>${escapeHtml(award.taskName || 'Task')} (${Number(award.streakCount) || 0}d)</td>
        <td><strong>${escapeHtml(award.prize || 'Streak Prize')}</strong></td>
        <td>${statusPill}</td>
        <td style="text-align:right; white-space:nowrap;">
          <button type="button" class="btn-outline-primary" style="padding:6px 12px; font-size:0.85rem;" onclick="toggleStreakAwardClaimed(${awardId})">${actionLabel}</button>
        </td>
      </tr>
    `;
  }).join('');
}

function renderHeaderAndSettings() {
  const adminBtn = document.getElementById('admin-header-btn');
  if (adminBtn) {
    const hideAdminBtn = !currentAuthUser || !householdAccessVerified || firestorePermissionDenied;
    adminBtn.classList.toggle('hidden', hideAdminBtn);
  }

  const restrictedNotice = document.getElementById('access-restricted-notice');
  if (restrictedNotice) {
    restrictedNotice.classList.toggle('hidden', !firestorePermissionDenied);
  }

  if (firestorePermissionDenied) {
    document.querySelectorAll('.content-section').forEach(s => s.classList.add('hidden'));
    document.getElementById('badge-count').innerText = '0';
    document.getElementById('header-approval-count').innerText = '0';
    document.getElementById('header-approval-flag').classList.add('hidden');
    return false;
  }

  const activeNav = document.querySelector('.nav-btn.active');
  const activeSectionId = activeNav && activeNav.id === 'nav-admin-home' ? 'admin-home'
    : activeNav && activeNav.id === 'nav-approvals' ? 'admin-approvals'
    : activeNav && activeNav.id === 'nav-logs' ? 'admin-logs'
    : activeNav && activeNav.id === 'nav-members' ? 'admin-members'
    : activeNav && activeNav.id === 'nav-settings' ? 'admin-settings'
    : activeNav && activeNav.id === 'nav-tasks' ? 'admin-tasks'
    : 'dashboard';
  document.querySelectorAll('.content-section').forEach(s => {
    s.classList.toggle('hidden', s.id !== activeSectionId);
  });

  const brandTitleEl = document.getElementById('header-brand-title');
  const footerTitleEl = document.getElementById('footer-brand-title');
  const activeHubName = (state.familyName && state.familyName.trim() !== "") ? state.familyName.trim() : "Family Hub";
  brandTitleEl.innerText = activeHubName;
  if (footerTitleEl) footerTitleEl.innerText = activeHubName;

  const familyNameInput = document.getElementById('family-name-input');
  if (familyNameInput && document.activeElement !== familyNameInput) {
    familyNameInput.value = state.familyName || '';
  }

  const weatherLocInput = document.getElementById('weather-location-input');
  if (weatherLocInput && document.activeElement !== weatherLocInput) {
    weatherLocInput.value = state.weatherLocation?.query || state.weatherLocation?.label || '';
  }
  const weatherLocStatus = document.getElementById('weather-location-status');
  if (weatherLocStatus) {
    weatherLocStatus.textContent = state.weatherLocation?.label
      ? `Active: ${state.weatherLocation.label}`
      : 'No location set (weather module hidden).';
  }
  refreshWeatherIfNeeded(false);

  const adminUserInput = document.getElementById('change-admin-user-input');
  if (adminUserInput && document.activeElement !== adminUserInput) {
    adminUserInput.value = state.adminUsername || 'admin';
  }

  const autoLockSelect = document.getElementById('admin-autolock-select');
  if (autoLockSelect && document.activeElement !== autoLockSelect) {
    autoLockSelect.value = String(normalizeAutoLockMinutes(state.adminAutoLockMinutes));
  }

  const memberOptionsHtml = `<option value="">Select member...</option>` + state.members.map(m =>
    `<option value="${Number(m.id) || 0}">${escapeHtml(m.name)}</option>`
  ).join('');

  const bonusSelect = document.getElementById('bonus-member-select');
  if (bonusSelect) {
    const prevVal = bonusSelect.value;
    bonusSelect.innerHTML = memberOptionsHtml;
    if (prevVal && state.members.some(m => String(m.id) === String(prevVal))) {
      bonusSelect.value = prevVal;
    }
  }

  const oneOffSelect = document.getElementById('oneoff-member-select');
  if (oneOffSelect) {
    const prevVal = oneOffSelect.value;
    oneOffSelect.innerHTML = memberOptionsHtml;
    if (prevVal && state.members.some(m => String(m.id) === String(prevVal))) {
      oneOffSelect.value = prevVal;
    }
    updateOneOffUnitLabel();
  }

  const assigneeList = document.getElementById('t-assignee-list');
  if (assigneeList) {
    const currentlyChecked = Array.from(document.querySelectorAll('.t-assignee-cb:checked')).map(cb => Number(cb.value));
    assigneeList.innerHTML = state.members.length ? state.members.map(m => `
      <label style="display:flex; align-items:center; gap:8px; cursor:pointer; font-size:0.95rem; font-weight:normal; text-transform:none; color:var(--text);">
        <input type="checkbox" class="t-assignee-cb" value="${Number(m.id) || 0}" ${currentlyChecked.includes(m.id) ? 'checked' : ''}> ${escapeHtml(m.name)}
      </label>
    `).join('') : `<span style="color:var(--text-muted); font-size:0.9rem;">Add family members first</span>`;
  }

  const editAssigneeSelect = document.getElementById('edit-t-assignee');
  if (editAssigneeSelect && document.activeElement !== editAssigneeSelect) {
    editAssigneeSelect.innerHTML = state.members.map(m => `<option value="${Number(m.id) || 0}">${escapeHtml(m.name)}</option>`).join('');
  }

  renderNotificationSettings();
  return true;
}

function renderCalendarSection() {
  const showCal = state.showCalendar !== false;
  document.getElementById('show-calendar-toggle').checked = showCal;
  document.getElementById('calendar-card-wrapper').classList.toggle('hidden', !showCal);

  const calBody = document.getElementById('cal-body');
  const calIcon = document.getElementById('cal-icon');
  const isCalOpen = state.calVisible !== false;
  if (calBody) calBody.classList.toggle('hidden', !isCalOpen);
  if (calIcon) calIcon.innerText = isCalOpen ? '−' : '+';

  const calSlot = document.getElementById('calendar-slot');
  const embedUrl = normalizeCalendarUrl(state.calendarUrl);
  if (embedUrl) {
    if (!calSlot.querySelector('iframe') || calSlot.querySelector('iframe').getAttribute('src') !== embedUrl) {
      calSlot.innerHTML = `<iframe src="${escapeHtml(embedUrl)}"></iframe>`;
    }
  } else {
    calSlot.innerHTML = `<p style="color:var(--text-muted); text-align:center; padding:32px;">No calendar configured. Add a Google Calendar Embed URL in Settings.</p>`;
  }

  const calUrlInput = document.getElementById('cal-url-input');
  if (calUrlInput && document.activeElement !== calUrlInput) {
    calUrlInput.value = embedUrl || '';
  }
}

function renderDashboard(today = new Date().toDateString()) {
  const tabsContainer = document.getElementById('member-tabs-container');
  const cardSlot = document.getElementById('selected-member-card-slot');
  const dashboardMembers = state.members.filter(m => m.hiddenFromDashboard !== true);
  if (!dashboardMembers.some(m => m.id === selectedMemberId)) {
    selectedMemberId = null;
    clearTaskListIdleTimer();
  }

  const taskTimers = getTaskTimersMap(state);
  const runningMemberIds = new Set(
    state.tasks
      .filter(t => taskTimers[String(t.id)]?.status === 'running')
      .map(t => t.assigneeId)
  );

  if (dashboardMembers.length === 0) {
    tabsContainer.innerHTML = '';
    lastTabsSignature = '';
    cardSlot.innerHTML = '';
    lastCardSignature = '';
    cardSlot.classList.remove('show');
    return;
  }

  const tabsSignature = JSON.stringify({
    selectedMemberId,
    runningMemberIds: Array.from(runningMemberIds).sort((a, b) => Number(a) - Number(b)),
    members: dashboardMembers.map(m => ({ id: m.id, name: m.name, role: m.role, points: m.points, color: m.color }))
  });

  if (tabsSignature !== lastTabsSignature) {
    lastTabsSignature = tabsSignature;
    tabsContainer.innerHTML = dashboardMembers.map(m => {
      const isActive = m.id === selectedMemberId;
      const unit = currencyMap[m.role] || '';
      const pointsBadge = m.role !== 'adult' ? ` <span class="member-tab-badge">${Number(m.points) || 0} ${escapeHtml(unit)}</span>` : '';
      const timerIndicator = runningMemberIds.has(m.id) ? ' ⏱' : '';
      const memberColor = sanitizeColor(m.color, 'var(--primary)');
      return `
        <button type="button" class="member-tab-btn ${isActive ? 'active' : ''}" data-member-id="${Number(m.id) || 0}" style="--member-color: ${memberColor};">
          <span>${escapeHtml(m.name)}${timerIndicator}</span>${pointsBadge}
        </button>
      `;
    }).join('');
  }

  const activeMember = dashboardMembers.find(m => m.id === selectedMemberId);
  if (activeMember) {
    const memberTasks = getMemberTasksSorted(state.tasks, activeMember.id);
    const pendingTaskIds = new Set(
      (Array.isArray(state.approvals) ? state.approvals : [])
        .filter(a => a.memberId === activeMember.id)
        .map(a => a.taskId)
    );
    const memberTimerStates = memberTasks.map(t => {
      const entry = taskTimers[String(t.id)];
      return entry ? `${t.id}:${entry.status}:${entry.accumulatedMs || 0}:${entry.startedAt || 0}` : `${t.id}:idle`;
    });
    const cardSignature = JSON.stringify({
      today,
      activeMember,
      memberTasks,
      memberTimerStates,
      pendingTaskIds: Array.from(pendingTaskIds).sort((a, b) => Number(a) - Number(b))
    });

    if (cardSignature !== lastCardSignature) {
      lastCardSignature = cardSignature;
      const unit = currencyMap[activeMember.role] || '';
      const cardColor = sanitizeColor(activeMember.color, '#0d9488');

      const renderDashboardTask = (t) => {
        const isPending = pendingTaskIds.has(t.id);
        const isApprovedDone = !isPending && t.lastCompleted === today;
        const isLocked = isPending || isApprovedDone;
        const itemStateClass = isPending ? 'pending' : (isApprovedDone ? 'completed' : '');
        const btnStateClass = isPending ? 'pending-btn' : (isApprovedDone ? 'approved-btn' : '');
        const btnLabel = isPending
          ? '⏳ Pending'
          : (isApprovedDone ? (activeMember.role === 'adult' ? '✓ Done' : '✓ Approved') : 'Complete');
        const info = getStreakAndRewardInfo(t);
        const currentGoalStreak = info.activeStreak > 0 ? (t.goalStreak || 0) : 0;
        const pct = t.goal > 0 ? Math.min(100, Math.round((currentGoalStreak / t.goal) * 100)) : 0;
        const streakLabel = info.isDaily && info.activeStreak > 0 ? ` • 🔥 ${info.activeStreak}d streak` : '';
        const scheduleLabel = !info.isDaily ? ' • As Needed' : '';
        const durationMinutes = Number(t.durationMinutes) || 0;
        const targetLabel = durationMinutes > 0 ? ` • ⏱ ${durationMinutes} min` : '';
        const rewardText = `${info.earned} ${unit}${streakLabel}${scheduleLabel}${targetLabel}`;
        const taskId = Number(t.id) || 0;

        let timerReadoutHtml = '';
        let actionHtml = `<button type="button" class="btn-check ${btnStateClass}" ${isLocked ? 'disabled' : ''} onclick="completeTask(${taskId})">${btnLabel}</button>`;

        if (!isLocked && durationMinutes > 0) {
          const timerEntry = taskTimers[String(t.id)] || null;
          const targetSeconds = durationMinutes * 60;
          const elapsedSeconds = Math.floor(getTaskTimerElapsedMs(t.id) / 1000);
          const reached = elapsedSeconds >= targetSeconds;
          if (timerEntry && (timerEntry.status === 'running' || timerEntry.status === 'paused')) {
            const prefix = timerEntry.status === 'paused' ? '⏸ Paused: ' : (reached ? '✓ Goal reached: ' : '⏱ ');
            timerReadoutHtml = `<div class="timer-readout ${reached ? 'reached' : ''}" data-timer-task-id="${taskId}" data-target-seconds="${targetSeconds}">${prefix}${formatClockDuration(elapsedSeconds)} / ${formatClockDuration(targetSeconds)}</div>`;
            actionHtml = timerEntry.status === 'running'
              ? `
                <div class="timer-controls">
                  <button type="button" class="btn-timer-pause" onclick="pauseTaskTimer(${taskId})">⏸ Pause</button>
                  <button type="button" class="btn-timer-stop" onclick="stopAndCompleteTask(${taskId})">⏹ Stop &amp; Done</button>
                </div>
              `
              : `
                <div class="timer-controls">
                  <button type="button" class="btn-timer-start" onclick="startTaskTimer(${taskId})">▶ Resume</button>
                  <button type="button" class="btn-timer-stop" onclick="stopAndCompleteTask(${taskId})">⏹ Stop &amp; Done</button>
                  <button type="button" class="btn-timer-reset" onclick="resetTaskTimer(${taskId})" title="Reset timer">↺</button>
                </div>
              `;
          } else {
            actionHtml = `
              <div class="timer-controls">
                <button type="button" class="btn-timer-start" onclick="startTaskTimer(${taskId})">▶ Start Timer</button>
              </div>
            `;
          }
        }

        return `
          <div class="task-item ${itemStateClass}">
            <div class="task-info" style="flex:1; padding-right:14px;">
              <h4>${escapeHtml(t.name)}</h4>
              <p>${t.desc ? escapeHtml(t.desc) + ' • ' : ''}<strong>${escapeHtml(rewardText)}</strong></p>
              ${timerReadoutHtml}
              ${info.isDaily && t.goal > 0 ? `
                <p style="font-size:0.8rem; color:var(--primary); font-weight:700; margin-top:6px;">🎁 ${escapeHtml(t.prize || 'Streak Prize')}: ${currentGoalStreak}/${Number(t.goal) || 0} days</p>
                <div class="goal-bar"><div class="goal-fill" style="width:${pct}%;"></div></div>
              ` : ''}
            </div>
            ${actionHtml}
          </div>
        `;
      };
      const tasksHtml = memberTasks.length
        ? renderDashboardTaskGroups(memberTasks, renderDashboardTask)
        : `<p style="color:var(--text-muted); font-size:0.95rem; padding:12px 0;">No tasks assigned to ${escapeHtml(activeMember.name)}.</p>`;

      cardSlot.innerHTML = `
        <div class="user-card" style="border-top-color: ${cardColor};">
          <div class="user-header">
            <span class="user-name">${escapeHtml(activeMember.name)}'s Task List</span>
            <div style="display:flex; align-items:center; gap:10px;">
              ${activeMember.role !== 'adult' ? `<span class="user-points" style="background:${cardColor};">${Number(activeMember.points) || 0} ${escapeHtml(unit)}</span>` : ''}
              <button type="button" onclick="closeSelectedMemberTaskList()" style="background:none; border:none; font-size:1.1rem; cursor:pointer; color:var(--text-muted); padding:4px 8px;" title="Close">✕</button>
            </div>
          </div>
          ${tasksHtml}
        </div>
      `;
    }
    cardSlot.classList.add('show');
  } else {
    cardSlot.innerHTML = '';
    lastCardSignature = '';
    cardSlot.classList.remove('show');
  }
}

function renderAdminMembers() {
  const membersTableSignature = JSON.stringify(state.members);
  if (membersTableSignature === lastMembersTableSignature) return;
  lastMembersTableSignature = membersTableSignature;
  document.getElementById('member-list-body').innerHTML = state.members.map(m => {
    const memberId = Number(m.id) || 0;
    const memberColor = sanitizeColor(m.color, '#0d9488');
    return `
    <tr>
      <td><strong>${escapeHtml(m.name)}</strong> <span style="display:inline-block; width:12px; height:12px; border-radius:2px; background:${memberColor}; margin-left:8px; vertical-align:middle;"></span></td>
      <td style="text-transform:capitalize;">${escapeHtml(m.role)}</td>
      <td>${Number(m.points) || 0}</td>
      <td style="text-align:right;">
        <button type="button" class="btn-outline-primary" style="padding:6px 12px; font-size:0.85rem;" onclick="openEditMember(${memberId})">Edit</button>
        <button type="button" class="btn-outline-danger" style="padding:6px 12px; font-size:0.85rem;" onclick="deleteMember(${memberId})">X</button>
      </td>
    </tr>
  `;
  }).join('');
}

function renderAdminTasks() {
  const tasksTableSignature = JSON.stringify({ members: state.members, tasks: state.tasks });
  if (tasksTableSignature === lastTasksTableSignature) return;
  lastTasksTableSignature = tasksTableSignature;
  let groupedTasksHtml = '';
  const categoryRows = (tasks) => getTaskCategoryGroups(tasks).map(group =>
    `<tr class="group-header"><td colspan="5" style="padding-left:32px;">${escapeHtml(group.label)}<span class="group-badge">${group.tasks.length}</span></td></tr>${group.tasks.map(renderTaskRow).join('')}`
  ).join('');
  state.members.forEach(m => {
    const memberTasks = getMemberTasksSorted(state.tasks, m.id);
    const mColor = sanitizeColor(m.color, '#0d9488');
    groupedTasksHtml += `<tr class="group-header" style="background: ${mColor}12; border-top: 2px solid ${mColor}35; border-bottom: 1px solid ${mColor}35;"><td colspan="5" style="color:var(--text);">${escapeHtml(String(m.name || '').trim())}<span class="group-badge">${memberTasks.length} ${memberTasks.length === 1 ? 'task' : 'tasks'}</span></td></tr>`;
    groupedTasksHtml += memberTasks.length ? categoryRows(memberTasks) : `<tr><td colspan="5" style="color:var(--text-muted); font-size:0.9rem; padding-left:24px;">No tasks assigned.</td></tr>`;
  });
  const memberIds = new Set(state.members.map(m => m.id));
  const unassignedTasks = getMemberTasksSorted(state.tasks.filter(t => !memberIds.has(t.assigneeId)), undefined);
  if (unassignedTasks.length) {
    groupedTasksHtml += `<tr class="group-header" style="background: rgba(100,100,100,0.1);"><td colspan="5">Unassigned<span class="group-badge">${unassignedTasks.length}</span></td></tr>` + categoryRows(unassignedTasks);
  }
  document.getElementById('task-list-body').innerHTML = groupedTasksHtml || `<tr><td colspan="5" style="text-align:center; color:var(--text-muted);">No tasks configured yet.</td></tr>`;
}

function renderApprovals() {
  const waitingCount = state.approvals.length;
  document.getElementById('badge-count').innerText = waitingCount;
  const adminHomeApprovalCount = document.getElementById('admin-home-approval-count');
  if (adminHomeApprovalCount) adminHomeApprovalCount.textContent = waitingCount === 1
    ? '1 task completion is waiting for review.'
    : `${waitingCount} task completions are waiting for review.`;
  document.getElementById('header-approval-count').innerText = waitingCount;
  document.getElementById('header-approval-flag').classList.toggle('hidden', waitingCount === 0);

  const approvalsSignature = JSON.stringify({
    approvals: state.approvals,
    taskDurations: state.tasks.map(t => ({ id: t.id, durationMinutes: Number(t.durationMinutes) || 0 }))
  });
  if (approvalsSignature === lastApprovalsSignature) return;
  lastApprovalsSignature = approvalsSignature;
  document.getElementById('approval-list-body').innerHTML = waitingCount ? state.approvals.map(a => {
    const appId = Number(a.id) || 0;
    const matchedTask = state.tasks.find(t => t.id === a.taskId);
    const requiredMinutes = Math.max(0, Number(a.targetDurationMinutes ?? matchedTask?.durationMinutes) || 0);
    const actualSeconds = Number(a.durationSeconds) || 0;
    const actualLabel = a.durationLabel || (actualSeconds > 0 ? formatDurationSummary(actualSeconds) : '');
    let durationNote = '';
    if (actualLabel && requiredMinutes > 0) {
      const metTarget = actualSeconds >= requiredMinutes * 60;
      const pillClass = metTarget ? 'claimed' : 'unclaimed';
      const prefix = metTarget ? '✓' : '⏱';
      durationNote = ` <span class="status-pill ${pillClass}" style="margin-left:6px;">${prefix} ${escapeHtml(actualLabel)} / ${requiredMinutes}m required</span>`;
    } else if (actualLabel) {
      durationNote = ` <span class="status-pill unclaimed" style="margin-left:6px;">⏱ ${escapeHtml(actualLabel)}</span>`;
    } else if (requiredMinutes > 0) {
      durationNote = ` <span class="status-pill unclaimed" style="margin-left:6px;">⏱ 0m / ${requiredMinutes}m required</span>`;
    }
    return `
    <tr>
      <td><strong>${escapeHtml(a.memberName)}</strong></td>
      <td>${escapeHtml(a.taskName)}${durationNote}</td>
      <td style="white-space:nowrap; color:var(--text-muted);">${escapeHtml(formatTimestamp(a.completedAt || a.timestamp) || '—')}</td>
      <td>+${Number(a.points) || 0}</td>
      <td style="text-align:right;">
        <button type="button" class="btn-check" style="padding:8px 14px; font-size:0.88rem;" onclick="handleApproval(${appId}, true)">Approve</button>
        <button type="button" class="btn-outline-danger" style="padding:6px 12px; font-size:0.88rem;" onclick="handleApproval(${appId}, false)">Reject</button>
      </td>
    </tr>
  `;
  }).join('') : `<tr><td colspan="5" style="text-align:center; color:var(--text-muted);">No pending approvals.</td></tr>`;
}

function renderAll() {
  if (!renderHeaderAndSettings()) return;
  const today = new Date().toDateString();
  renderCalendarSection();
  renderDashboard(today);
  renderAdminMembers();
  renderAdminTasks();
  renderApprovals();
  renderLogsSection();
  renderStreakAwardsSection();
}

function updateClock() {
  const now = new Date();
  document.getElementById('clock').innerText = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  updateActiveTimerDisplays();
  refreshWeatherIfNeeded(false);
  const currentDate = now.toDateString();
  if (currentDate !== lastRenderedDate) {
    lastRenderedDate = currentDate;
    lastCardSignature = '';
    renderAll();
  }
}

function syncNetworkStatus() {
  const pill = document.getElementById('offline-pill');
  if (!pill) return;
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  pill.classList.toggle('hidden', !isOffline);
}

window.addEventListener('online', () => {
  syncNetworkStatus();
  showToast('adult', 'Back online — syncing queued changes.');
});
window.addEventListener('offline', syncNetworkStatus);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    syncNetworkStatus();
    updateClock();
  }
});

auth.onAuthStateChanged((user) => {
  currentAuthUser = user;
  firestorePermissionDenied = false;
  householdAccessVerified = false;
  if (user) {
    setAuthError('');
    startHouseholdListener();
  } else {
    stopHouseholdListener();
    if (isUnlocked) {
      lockAdmin();
    }
  }
  checkSiteGate();
  renderAll();
});

if ('serviceWorker' in navigator && typeof navigator.serviceWorker.addEventListener === 'function') {
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (!event.data || event.data.type !== 'NOTIFICATION_CLICK') return;
    const target = event.data.target || 'admin-approvals';
    if (target === 'admin-approvals') {
      handleApprovalFlagClick();
    } else if (isUnlocked) {
      document.getElementById('sidebar').classList.add('visible');
      syncSidebarLayout(true);
      const navId = target === 'admin-members' ? 'nav-members' : 'nav-admin-home';
      showSection(target, document.getElementById(navId));
    } else {
      openAdminLoginModal(target);
    }
  });
}

syncNetworkStatus();
checkSiteGate();
setInterval(updateClock, 1000);
updateClock();
renderAll();
