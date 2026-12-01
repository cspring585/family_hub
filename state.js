const kidMessages = ["BOOM! 🔥", "LEGEND! 🏆", "CLUTCH! ⚡", "BOOYAH! 🚀", "W! 👑", "WINNING! 🏁"];
const teenMessages = ["K.", "Nice.", "Yep.", "Done.", "Solid.", "Fine."];

let state = {
  familyName: "",
  members: [],
  tasks: [],
  approvals: [],
  logs: [],
  streakAwards: [],
  calendarUrl: "",
  showCalendar: true,
  adminUsername: "admin",
  adminPasscode: "1234",
  calVisible: true
};

let isUnlocked = false;
let redirectAfterLogin = null;
let pendingBonusMemberId = null;
let editId = null;
let selectedMemberId = null;
let showOnlyUnclaimedAwards = false;

let lastTabsSignature = '';
let lastCardSignature = '';
let lastMembersTableSignature = '';
let lastStreakAwardsSignature = '';
let lastTasksTableSignature = '';
let lastApprovalsSignature = '';
let lastLogsSignature = '';

const currencyMap = { kid: "tokens", teen: "minutes", adult: "" };

function formatTimestamp(isoOrDate) {
  const d = isoOrDate ? new Date(isoOrDate) : new Date();
  if (Number.isNaN(d.getTime())) return String(isoOrDate || '');
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function normalizeCalendarUrl(rawUrl) {
  if (!rawUrl) return "";
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  if (trimmed.includes('mode=')) {
    return trimmed.replace(/mode=[^&]+/i, 'mode=AGENDA');
  }
  return trimmed + (trimmed.includes('?') ? '&' : '?') + 'mode=AGENDA';
}

function normalizeTaskCategory(task) {
  return task && task.taskType === 'as-needed' ? 'as-needed' : 'daily';
}

function getTaskSortOrder(task, fallbackOrder = 0) {
  const n = Number(task?.sortOrder);
  return Number.isFinite(n) ? n : fallbackOrder;
}

function sortTasksByOrder(taskList) {
  return [...taskList].sort((a, b) => {
    const orderA = getTaskSortOrder(a, 0);
    const orderB = getTaskSortOrder(b, 0);
    if (orderA !== orderB) return orderA - orderB;
    return (a.id || 0) - (b.id || 0);
  });
}

function migrateLegacyFields(data) {
  const migrated = { ...data };
  if (Array.isArray(migrated.chores) && (!Array.isArray(migrated.tasks) || migrated.tasks.length === 0)) {
    migrated.tasks = migrated.chores;
  }
  delete migrated.chores;

  if (typeof migrated.choresVisible === 'boolean' && typeof migrated.calVisible !== 'boolean') {
    migrated.calVisible = migrated.choresVisible;
  }
  delete migrated.choresVisible;
  delete migrated.tasksVisible;
  delete migrated.sitePassword;

  if (Array.isArray(migrated.tasks)) {
    const perGroupCounters = new Map();
    migrated.tasks = migrated.tasks.map(t => {
      const taskType = normalizeTaskCategory(t);
      const groupKey = `${t.assigneeId ?? 'unassigned'}:${taskType}`;
      const nextDefaultOrder = (perGroupCounters.get(groupKey) || 0) + 1;
      perGroupCounters.set(groupKey, nextDefaultOrder);
      const hasExplicitOrder = t && t.sortOrder !== undefined && t.sortOrder !== null && t.sortOrder !== '' && Number.isFinite(Number(t.sortOrder));
      const sortOrder = hasExplicitOrder ? Number(t.sortOrder) : nextDefaultOrder;
      return { ...t, taskType, sortOrder };
    });
  } else {
    migrated.tasks = [];
  }

  if (Array.isArray(migrated.approvals)) {
    migrated.approvals = migrated.approvals.map(a => ({
      ...a,
      taskId: a.taskId ?? a.choreId,
      taskName: a.taskName ?? a.choreName
    }));
  }

  if (!Array.isArray(migrated.logs)) migrated.logs = [];
  if (!Array.isArray(migrated.streakAwards)) migrated.streakAwards = [];

  return migrated;
}

function closeModals() {
  document.querySelectorAll('.modal-overlay').forEach(m => m.style.display = 'none');
  redirectAfterLogin = null;
  pendingBonusMemberId = null;
}

function syncSidebarLayout(isOpen) {
  const main = document.getElementById('main-content');
  const footer = document.getElementById('hub-footer');
  const shouldShift = isOpen && window.innerWidth > 768;
  main.classList.toggle('with-sidebar', shouldShift);
  if (footer) footer.classList.toggle('with-sidebar', shouldShift);
}

function checkSiteGate() {
  const gateEl = document.getElementById('site-gate');
  if (!gateEl) return;
  gateEl.classList.toggle('hidden', Boolean(currentAuthUser));
}

function openAdminLoginModal(nextSection = null, bonusMemberId = null) {
  redirectAfterLogin = nextSection;
  pendingBonusMemberId = bonusMemberId;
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

function applyBonusMemberSelection(memberId) {
  if (!memberId) return;
  const selectEl = document.getElementById('bonus-member-select');
  if (selectEl && state.members.some(m => m.id === memberId)) {
    selectEl.value = String(memberId);
  }
  setTimeout(() => {
    const ptsInput = document.getElementById('bonus-points-input');
    if (ptsInput) ptsInput.focus();
  }, 50);
}

function openBonusPointsAdmin(memberId) {
  if (isUnlocked) {
    document.getElementById('sidebar').classList.add('visible');
    syncSidebarLayout(true);
    showSection('admin-members', document.getElementById('nav-members'));
    applyBonusMemberSelection(memberId);
  } else {
    openAdminLoginModal('admin-members', memberId);
  }
}

function handleAdminButtonClick() {
  if (isUnlocked) {
    const sidebar = document.getElementById('sidebar');
    sidebar.classList.toggle('visible');
    syncSidebarLayout(sidebar.classList.contains('visible'));
  } else {
    openAdminLoginModal();
  }
}

function submitAdminLogin() {
  const u = document.getElementById('admin-login-user').value.trim();
  const p = document.getElementById('admin-login-pass').value;
  const expectedUser = state.adminUsername || "admin";
  const expectedPass = state.adminPasscode || "1234";
  if (u.toLowerCase() === expectedUser.toLowerCase() && p === expectedPass) {
    const targetSection = redirectAfterLogin;
    const targetBonusMemberId = pendingBonusMemberId;
    isUnlocked = true;
    closeModals();
    const btn = document.getElementById('admin-header-btn');
    btn.innerText = "🔓 Admin";
    btn.classList.add('unlocked');
    document.getElementById('sidebar').classList.add('visible');
    syncSidebarLayout(true);
    if (targetSection === 'admin-approvals') {
      showSection('admin-approvals', document.getElementById('nav-approvals'));
    } else if (targetSection === 'admin-members') {
      showSection('admin-members', document.getElementById('nav-members'));
      applyBonusMemberSelection(targetBonusMemberId);
    }
  } else {
    alert("Invalid username or password.");
  }
}

function lockAdmin() {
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

function showToast(role, customText) {
  const toast = document.getElementById('toast');
  toast.innerText = customText || (role === 'teen'
    ? teenMessages[Math.floor(Math.random() * teenMessages.length)]
    : kidMessages[Math.floor(Math.random() * kidMessages.length)]);
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 2500);
}
