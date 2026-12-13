import { firebase } from './firebase-compat.js';
import { ensureAdultAccess, inviteAdult, revokeAdult, listAdultAccess } from './auth.js';
import { escapeHtml, safeColor, safeCalendarEmbedUrl } from './html.js';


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
    const auth = firebase.auth();
    const googleProvider = new firebase.auth.GoogleAuthProvider();
    const db = firebase.firestore();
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
      calendarUrl: "",
      showCalendar: true,
      tasksVisible: true,
      calVisible: true
    };
    let baselineState = null;

    let currentAuthUser = null;
    let currentAccess = null;
    let firestorePermissionDenied = false;
    let unsubscribeHousehold = null;
    let isUnlocked = false;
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
    const currencyMap = { kid: "tokens", teen: "minutes", adult: "" };

    document.getElementById('member-tabs-container').addEventListener('click', (e) => {
      const btn = e.target.closest('.member-tab-btn');
      if (!btn) return;
      const memberId = Number(btn.dataset.memberId);
      selectedMemberId = (selectedMemberId === memberId) ? null : memberId;
      renderAll();
    });

    function appendLog(logList, entry) {
      const nextLogs = Array.isArray(logList) ? [...logList] : [];
      nextLogs.unshift({
        id: Date.now() + Math.floor(Math.random() * 1000),
        timestamp: new Date().toISOString(),
        actor: entry.actor || currentAuthUser?.displayName || currentAuthUser?.email || 'Unknown user',
        ...entry
      });
      return nextLogs.slice(0, 200);
    }

    function formatTimestamp(isoStr) {
      if (!isoStr) return '';
      const d = new Date(isoStr);
      if (Number.isNaN(d.getTime())) return String(isoStr);
      return d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    }

    function normalizeTaskCategory(task) {
      const raw = task && (task.taskType || task.category || task.scheduleType);
      return String(raw || 'daily').toLowerCase() === 'as-needed' ? 'as-needed' : 'daily';
    }

    function getMemberTasksSorted(tasks, assigneeId) {
      return (Array.isArray(tasks) ? tasks : [])
        .filter(t => t.assigneeId === assigneeId)
        .sort((a, b) => {
          const category = (normalizeTaskCategory(a) === 'daily' ? 0 : 1) - (normalizeTaskCategory(b) === 'daily' ? 0 : 1);
          return category || String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' }) || (Number(a.id) || 0) - (Number(b.id) || 0);
        });
    }

    function normalizeTasksOrder(tasks) {
      const list = Array.isArray(tasks) ? tasks.map(t => ({ ...t })) : [];
      const byAssignee = new Map();
      list.forEach((t, idx) => {
        const key = String(t.assigneeId ?? 'unassigned');
        if (!byAssignee.has(key)) byAssignee.set(key, []);
        byAssignee.get(key).push({ task: t, origIndex: idx });
      });
      byAssignee.forEach((items) => {
        items.sort((a, b) => {
          const orderA = typeof a.task.sortOrder === 'number' ? a.task.sortOrder : a.origIndex;
          const orderB = typeof b.task.sortOrder === 'number' ? b.task.sortOrder : b.origIndex;
          if (orderA !== orderB) return orderA - orderB;
          return a.origIndex - b.origIndex;
        });
        items.forEach((item, pos) => {
          item.task.sortOrder = pos;
        });
      });
      return list;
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
      if (!auth.currentUser || !currentAccess) {
        setAuthError('Sign in with an approved Google account first.');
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
    }

    function startHouseholdListener() {
      stopHouseholdListener();
      if (!auth.currentUser || !currentAccess) return;

      firestorePermissionDenied = false;

      unsubscribeHousehold = familyDocRef.onSnapshot((doc) => {
        firestorePermissionDenied = false;

        if (doc.exists) {
          const rawData = doc.data();
          state = migrateLegacyFields({ ...state, ...rawData });
          baselineState = JSON.parse(JSON.stringify(state));
          localStorage.setItem('familyHubData', JSON.stringify(state));
          const loginKey = `familyHubLogin:${auth.currentUser?.uid || ''}`;
          if (auth.currentUser && sessionStorage.getItem(loginKey) !== 'logged') {
            state.logs = appendLog(state.logs, { type: 'audit', action: 'Login', details: `${auth.currentUser.email || auth.currentUser.displayName || 'User'} signed in` });
            sessionStorage.setItem(loginKey, 'logged');
            localStorage.setItem('familyHubData', JSON.stringify(state));
            familyDocRef.update({ logs: state.logs }, baselineState).catch(showWriteError);
          }
          checkSiteGate();
          renderAll();
        } else {
          checkSiteGate();
          renderAll();
        }
      }, (err) => {
        console.error('Firestore listener error:', err);
        if (err && err.code === 'permission-denied') {
          stopHouseholdListener();
          firestorePermissionDenied = true;
          currentAccess = null;
          isUnlocked = false;
          renderAll();
        }
      });
    }

    function normalizeCalendarUrl(rawUrl) {
      return safeCalendarEmbedUrl(rawUrl);
    }

    function migrateLegacyFields(data) {
      const migrated = { ...data };
      delete migrated.adminUsername;
      delete migrated.adminPasscode;
      delete migrated.sitePassword;
      if (Array.isArray(migrated.chores) && (!Array.isArray(migrated.tasks) || migrated.tasks.length === 0)) {
        migrated.tasks = migrated.chores;
      }
      delete migrated.chores;
      if (typeof migrated.choresVisible === 'boolean' && typeof migrated.tasksVisible !== 'boolean') {
        migrated.tasksVisible = migrated.choresVisible;
      }
      delete migrated.choresVisible;
      if (!Array.isArray(migrated.logs)) migrated.logs = [];
      if (!Array.isArray(migrated.streakAwards)) migrated.streakAwards = [];
      if (Array.isArray(migrated.tasks)) {
        migrated.tasks = migrated.tasks.map((t, idx) => ({
          ...t,
          taskType: normalizeTaskCategory(t),
          sortOrder: typeof t.sortOrder === 'number' ? t.sortOrder : idx
        }));
      }
      if (Array.isArray(migrated.approvals)) {
        migrated.approvals = migrated.approvals.map(a => ({
          ...a,
          taskId: a.taskId ?? a.choreId,
          taskName: a.taskName ?? a.choreName
        }));
      }
      return migrated;
    }

    function updateFields(patchObj, audit) {
      requireAuthUser();
      const changedFields = Object.keys(patchObj || {}).filter(key => key !== 'logs');
      if (!audit && changedFields.length) {
        audit = { action: 'Household updated', details: `Updated ${changedFields.join(', ')}` };
      }
      if (audit) {
        state.logs = appendLog(state.logs, { type: 'audit', action: audit.action, details: audit.details });
        patchObj = { ...patchObj, logs: state.logs };
      }
      localStorage.setItem('familyHubData', JSON.stringify(state));
      renderAll();
      pendingLocalWrites++;
      familyDocRef.update(patchObj, baselineState)
        .catch((err) => {
          if (err.code === 'not-found') {
            return familyDocRef.set(state);
          }
          showWriteError(err);
        })
        .finally(() => {
          pendingLocalWrites = Math.max(0, pendingLocalWrites - 1);
        });
    }

    function showWriteError(error) {
      console.error('Family Hub save failed:', error);
      const message = 'Your change could not be saved. Check your connection and try again.';
      const accessMessage = document.getElementById('adult-access-message');
      if (accessMessage) accessMessage.innerText = message;
      setAuthError(message);
      showToast('adult', message);
    }

    function saveFullDocument() {
      requireAuthUser();
      localStorage.setItem('familyHubData', JSON.stringify(state));
      renderAll();
      pendingLocalWrites++;
      familyDocRef.set(state)
        .catch(showWriteError)
        .finally(() => {
          pendingLocalWrites = Math.max(0, pendingLocalWrites - 1);
        });
    }

    function closeModals() {
      document.querySelectorAll('.modal-overlay').forEach(m => m.style.display = 'none');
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
    function handleApprovalFlagClick() {
      if (!currentAccess || currentAccess.role !== 'admin') return;
      isUnlocked = true;
      document.getElementById('sidebar').classList.add('visible');
      syncSidebarLayout(true);
      showSection('admin-approvals', document.getElementById('nav-approvals'));
    }

    function handleAdminButtonClick() {
      if (!currentAccess || currentAccess.role !== 'admin') return;
      if (!isUnlocked) {
        isUnlocked = true;
        document.getElementById('sidebar').classList.add('visible');
        syncSidebarLayout(true);
        return;
      }
      const sidebar = document.getElementById('sidebar');
      sidebar.classList.toggle('visible');
      syncSidebarLayout(sidebar.classList.contains('visible'));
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
      if (customText) {
        toast.innerText = customText;
      } else {
        const list = role === 'teen' ? teenMessages : kidMessages;
        toast.innerText = list[Math.floor(Math.random() * list.length)];
      }
      toast.classList.add('show');
      setTimeout(() => toast.classList.remove('show'), 2500);
    }

    /* -------------------------------------------------------------------------
       STREAK & DYNAMIC REWARD HELPERS
    ------------------------------------------------------------------------- */
    function getYesterdayString() {
      const d = new Date();
      d.setDate(d.getDate() - 1);
      return d.toDateString();
    }

    function getStreakAndRewardInfo(task) {
      const today = new Date().toDateString();
      const yesterday = getYesterdayString();
      const isDaily = normalizeTaskCategory(task) === 'daily';
      const min = Number(task.dynamic?.min) || 2;
      const max = Number(task.dynamic?.max) || 10;

      let activeStreak = 0;
      if (!isDaily) {
        activeStreak = Number(task.streak) || 0;
      } else if (task.lastCompleted === today) {
        activeStreak = Number(task.streak) || 1;
      } else if (task.lastCompleted === yesterday) {
        activeStreak = Number(task.streak) || 1;
      } else {
        activeStreak = 0;
      }

      const effectiveStreak = !isDaily
        ? activeStreak
        : (task.lastCompleted === today ? activeStreak : activeStreak + 1);
      const step = Math.max(1, Math.round((max - min) / 4));
      const earned = task.type === 'dynamic'
        ? Math.max(min, max - ((Math.max(1, effectiveStreak) - 1) * step))
        : (Number(task.points) || 0);

      return { earned, effectiveStreak, activeStreak, isDaily };
    }

    /* -------------------------------------------------------------------------
       MEMBER MANAGEMENT, BONUS POINTS & STREAK AWARDS (ATOMIC UPDATES)
    ------------------------------------------------------------------------- */
    function addMember() {
      requireAuthUser();
      const name = document.getElementById('m-name').value.trim();
      const role = document.getElementById('m-role').value;
      const color = document.getElementById('m-color').value;
      if (!name) return alert("Enter a member name.");
      const newMember = { id: Date.now(), name, role, points: 0, color: color || '#0d9488' };
      state.members.push(newMember);
      document.getElementById('m-name').value = '';
      updateFields({ members: FieldValue.arrayUnion(newMember) }, { action: 'User added', details: `Added ${name} (${role})` });
    }

    function deleteMember(id) {
      requireAuthUser();
      if (!confirm("Delete this member and their tasks?")) return;
      const deletedMemberName = state.members.find(m => m.id === id)?.name || 'member';
      state.members = state.members.filter(m => m.id !== id);
      state.tasks = state.tasks.filter(t => t.assigneeId !== id);
      if (selectedMemberId === id) selectedMemberId = null;
      updateFields({ members: state.members, tasks: state.tasks }, { action: 'User deleted', details: `Deleted ${deletedMemberName} and assigned tasks` });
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

      closeModals();

      const localMember = state.members.find(x => x.id === targetId);
      if (localMember) {
        localMember.name = newName;
        localMember.role = newRole;
        localMember.points = newPoints;
        localMember.color = newColor;
        localMember.hiddenFromDashboard = hiddenFromDashboard;
      }
      state.logs = appendLog(state.logs, { type: 'audit', action: 'User updated', details: `${newName} profile updated${hiddenFromDashboard ? ' and hidden from dashboard' : ''}` });
      localStorage.setItem('familyHubData', JSON.stringify(state));
      renderAll();

      pendingLocalWrites++;
      db.runTransaction(async (tx) => {
        const snap = await tx.get(familyDocRef);
        if (!snap.exists) return;
        const data = snap.data();
        const members = (data.members || []).map(m =>
          m.id === targetId ? { ...m, name: newName, role: newRole, points: newPoints, color: newColor, hiddenFromDashboard } : m
        );
        tx.update(familyDocRef, { members, logs: state.logs });
      }).catch(err => console.error("Member edit transaction failed:", err))
        .finally(() => { pendingLocalWrites = Math.max(0, pendingLocalWrites - 1); });
    }

    function giveBonusPoints() {
      requireAuthUser();
      const memberId = Number(document.getElementById('bonus-member-select').value);
      const delta = parseInt(document.getElementById('bonus-points-input').value, 10);
      const reason = document.getElementById('bonus-reason-input').value.trim();

      if (!memberId) return alert("Please select a member.");
      if (Number.isNaN(delta) || delta === 0) return alert("Please enter a non zero point amount.");

      const member = state.members.find(m => m.id === memberId);
      if (!member) return;

      const label = reason ? `Bonus: ${reason}` : (delta > 0 ? "Bonus Points" : "Point Adjustment");
      member.points = (Number(member.points) || 0) + delta;
      state.logs = appendLog(state.logs, {
        memberName: member.name,
        role: member.role,
        type: 'bonus',
        taskName: label,
        pointsDelta: delta,
        unit: currencyMap[member.role] || ''
      });

      document.getElementById('bonus-points-input').value = '';
      document.getElementById('bonus-reason-input').value = '';
      showToast(member.role, delta > 0 ? `Added +${delta}! ⭐` : `Adjusted ${delta}`);
      localStorage.setItem('familyHubData', JSON.stringify(state));
      renderAll();

      pendingLocalWrites++;
      db.runTransaction(async (tx) => {
        const snap = await tx.get(familyDocRef);
        if (!snap.exists) return;
        const data = snap.data();
        const members = (data.members || []).map(m =>
          m.id === memberId ? { ...m, points: (Number(m.points) || 0) + delta } : m
        );
        const logs = appendLog(data.logs, {
          memberName: member.name,
          role: member.role,
          type: 'bonus',
          taskName: label,
          pointsDelta: delta,
          unit: currencyMap[member.role] || ''
        });
        tx.update(familyDocRef, { members, logs });
      }).catch(err => console.error("Bonus points transaction failed:", err))
        .finally(() => { pendingLocalWrites = Math.max(0, pendingLocalWrites - 1); });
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

      state.streakAwards = awardsList.map(a =>
        String(a.id) === String(awardId) ? { ...a, claimed: nextClaimed } : a
      );
      lastStreakAwardsSignature = '';
      localStorage.setItem('familyHubData', JSON.stringify(state));
      renderAll();

      pendingLocalWrites++;
      db.runTransaction(async (tx) => {
        const snap = await tx.get(familyDocRef);
        if (!snap.exists) return;
        const latestAwards = Array.isArray(snap.data().streakAwards) ? snap.data().streakAwards : [];
        const updatedAwards = latestAwards.map(a =>
          String(a.id) === String(awardId) ? { ...a, claimed: nextClaimed } : a
        );
        const logs = appendLog(snap.data().logs, { type: 'audit', action: nextClaimed ? 'Streak prize claimed' : 'Streak prize unclaimed', details: `${nextClaimed ? 'Claimed' : 'Marked unclaimed'} ${target.prize || target.taskName || 'streak prize'} for ${target.memberName || 'member'}` });
        tx.update(familyDocRef, { streakAwards: updatedAwards, logs });
      }).catch(err => console.error("Streak award toggle failed:", err))
        .finally(() => { pendingLocalWrites = Math.max(0, pendingLocalWrites - 1); });
    }

    function clearActivityLog() {
      requireAuthUser();
      if (!confirm("Clear the entire Activity Log?")) return;
      state.logs = appendLog([], { type: 'audit', action: 'Activity log cleared', details: 'Cleared the activity log' });
      lastLogsSignature = '';
      updateFields({ logs: state.logs });
    }

    function clearAllPoints() {
      requireAuthUser();
      if (!confirm("Reset all member point balances to 0?")) return;
      state.members.forEach(m => m.points = 0);
      state.logs = appendLog(state.logs, {
        memberName: 'All Members',
        role: 'adult',
        type: 'reset',
        taskName: 'Reset All Point Balances',
        pointsDelta: 0,
        unit: ''
      });
      localStorage.setItem('familyHubData', JSON.stringify(state));
      renderAll();

      pendingLocalWrites++;
      db.runTransaction(async (tx) => {
        const snap = await tx.get(familyDocRef);
        if (!snap.exists) return;
        const data = snap.data();
        const members = (data.members || []).map(m => ({ ...m, points: 0 }));
        const logs = appendLog(data.logs, {
          memberName: 'All Members',
          role: 'adult',
          type: 'reset',
          taskName: 'Reset All Point Balances',
          pointsDelta: 0,
          unit: ''
        });
        tx.update(familyDocRef, { members, logs });
      }).catch(err => console.error("Clear points transaction failed:", err))
        .finally(() => { pendingLocalWrites = Math.max(0, pendingLocalWrites - 1); });
    }

    /* -------------------------------------------------------------------------
       TASK LIST MANAGEMENT (ATOMIC UPDATES, REORDERING & TRANSACTIONS)
    ------------------------------------------------------------------------- */
    function addTask() {
      requireAuthUser();
      const name = document.getElementById('t-name').value.trim();
      const selectedUserIds = Array.from(document.querySelectorAll('.t-assignee-cb:checked'))
        .map(cb => Number(cb.value));
      const taskType = document.getElementById('t-task-type').value === 'as-needed' ? 'as-needed' : 'daily';
      const goal = Number(document.getElementById('t-goal').value) || 0;
      const prize = document.getElementById('t-prize').value.trim();
      const type = document.getElementById('t-type').value;
      const points = Number(document.getElementById('t-points').value) || 0;
      const max = Number(document.getElementById('t-max').value) || 10;
      const min = Number(document.getElementById('t-min').value) || 2;
      const desc = document.getElementById('t-desc').value.trim();

      if (!name) return alert("Please enter a task name.");
      if (selectedUserIds.length === 0) return alert("Please select at least one user.");

      const createdTasks = selectedUserIds.map((userId, index) => {
        const existingCount = state.tasks.filter(t => t.assigneeId === userId).length;
        return {
          id: Date.now() + index,
          name,
          assigneeId: userId,
          taskType,
          sortOrder: existingCount,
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
        };
      });

      state.tasks.push(...createdTasks);

      document.getElementById('t-name').value = '';
      document.getElementById('t-task-type').value = 'daily';
      document.getElementById('t-goal').value = '0';
      document.getElementById('t-prize').value = '';
      document.getElementById('t-desc').value = '';
      document.querySelectorAll('.t-assignee-cb').forEach(cb => cb.checked = false);

      updateFields({ tasks: FieldValue.arrayUnion(...createdTasks) }, { action: 'Task added', details: `Added ${name} (${taskType === 'daily' ? 'Daily' : 'As Needed'}) for ${selectedUserIds.map(id => state.members.find(m => m.id === id)?.name || 'member').join(', ')}` });
    }

    function deleteTask(id) {
      requireAuthUser();
      if (!confirm("Delete this task?")) return;
      const targetTask = state.tasks.find(t => t.id === id);
      state.tasks = state.tasks.filter(t => t.id !== id);
      if (targetTask) {
        updateFields({ tasks: FieldValue.arrayRemove(targetTask) }, { action: 'Task deleted', details: `Deleted ${targetTask.name}` });
      } else {
        updateFields({ tasks: state.tasks }, { action: 'Task deleted', details: 'Deleted task' });
      }
    }

    function moveTaskOrder(taskId, direction) {
      requireAuthUser();
      const normalized = normalizeTasksOrder(state.tasks);
      const target = normalized.find(t => t.id === taskId);
      if (!target) return;

      const group = getMemberTasksSorted(normalized, target.assigneeId);
      const idx = group.findIndex(t => t.id === taskId);
      const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (idx === -1 || swapIdx < 0 || swapIdx >= group.length) return;

      const temp = group[idx];
      group[idx] = group[swapIdx];
      group[swapIdx] = temp;
      group.forEach((item, pos) => {
        item.sortOrder = pos;
      });

      const orderMap = new Map(group.map(item => [item.id, item.sortOrder]));
      const updatedLocal = normalized.map(item =>
        orderMap.has(item.id) ? { ...item, sortOrder: orderMap.get(item.id) } : item
      );

      state.tasks = updatedLocal;
      lastTasksTableSignature = '';
      lastCardSignature = '';
      localStorage.setItem('familyHubData', JSON.stringify(state));
      renderAll();

      pendingLocalWrites++;
      db.runTransaction(async (tx) => {
        const snap = await tx.get(familyDocRef);
        if (!snap.exists) return;
        const serverNormalized = normalizeTasksOrder(snap.data().tasks || []);
        const srvTarget = serverNormalized.find(t => t.id === taskId);
        if (!srvTarget) return;

        const srvGroup = getMemberTasksSorted(serverNormalized, srvTarget.assigneeId);
        const sIdx = srvGroup.findIndex(t => t.id === taskId);
        const sSwapIdx = direction === 'up' ? sIdx - 1 : sIdx + 1;
        if (sIdx === -1 || sSwapIdx < 0 || sSwapIdx >= srvGroup.length) return;

        const sTemp = srvGroup[sIdx];
        srvGroup[sIdx] = srvGroup[sSwapIdx];
        srvGroup[sSwapIdx] = sTemp;
        srvGroup.forEach((item, pos) => {
          item.sortOrder = pos;
        });

        const srvOrderMap = new Map(srvGroup.map(item => [item.id, item.sortOrder]));
        const nextTasks = serverNormalized.map(item =>
          srvOrderMap.has(item.id) ? { ...item, sortOrder: srvOrderMap.get(item.id) } : item
        );
        tx.update(familyDocRef, { tasks: nextTasks });
      }).catch(err => console.error("Task reorder transaction failed:", err))
        .finally(() => { pendingLocalWrites = Math.max(0, pendingLocalWrites - 1); });
    }

    function openEditTask(id) {
      const t = state.tasks.find(x => x.id === id);
      if (!t) return;
      editId = id;
      document.getElementById('edit-t-name').value = t.name;
      document.getElementById('edit-t-assignee').value = t.assigneeId;
      document.getElementById('edit-t-task-type').value = normalizeTaskCategory(t);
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
      if (localTask) Object.assign(localTask, updatedFields);
      state.logs = appendLog(state.logs, { type: 'audit', action: 'Task updated', details: `Updated ${updatedFields.name}` });
      localStorage.setItem('familyHubData', JSON.stringify(state));
      renderAll();

      pendingLocalWrites++;
      db.runTransaction(async (tx) => {
        const snap = await tx.get(familyDocRef);
        if (!snap.exists) return;
        const tasks = (snap.data().tasks || []).map(t =>
          t.id === targetId ? { ...t, ...updatedFields } : t
        );
        tx.update(familyDocRef, { tasks, logs: state.logs });
      }).catch(err => console.error("Task edit transaction failed:", err))
        .finally(() => { pendingLocalWrites = Math.max(0, pendingLocalWrites - 1); });
    }

    function resetAllTaskChecks() {
      requireAuthUser();
      if (!confirm("Reset today's completion checkmarks for all tasks?")) return;
      state.tasks.forEach(t => t.lastCompleted = null);
      state.logs = appendLog(state.logs, {
        memberName: 'All Members',
        role: 'adult',
        type: 'reset',
        taskName: 'Reset Daily Completion Checkmarks',
        pointsDelta: 0,
        unit: ''
      });
      localStorage.setItem('familyHubData', JSON.stringify(state));
      renderAll();

      pendingLocalWrites++;
      db.runTransaction(async (tx) => {
        const snap = await tx.get(familyDocRef);
        if (!snap.exists) return;
        const data = snap.data();
        const tasks = (data.tasks || []).map(t => ({ ...t, lastCompleted: null }));
        const logs = appendLog(data.logs, {
          memberName: 'All Members',
          role: 'adult',
          type: 'reset',
          taskName: 'Reset Daily Completion Checkmarks',
          pointsDelta: 0,
          unit: ''
        });
        tx.update(familyDocRef, { tasks, logs });
      }).catch(err => console.error("Reset checks transaction failed:", err))
        .finally(() => { pendingLocalWrites = Math.max(0, pendingLocalWrites - 1); });
    }

    function resetAllTaskGoals() {
      requireAuthUser();
      if (!confirm("Reset all streak progress counters to 0?")) return;
      state.tasks.forEach(t => {
        t.streak = 0;
        t.goalStreak = 0;
      });
      state.logs = appendLog(state.logs, {
        memberName: 'All Members',
        role: 'adult',
        type: 'reset',
        taskName: 'Reset All Streak Progress',
        pointsDelta: 0,
        unit: ''
      });
      localStorage.setItem('familyHubData', JSON.stringify(state));
      renderAll();

      pendingLocalWrites++;
      db.runTransaction(async (tx) => {
        const snap = await tx.get(familyDocRef);
        if (!snap.exists) return;
        const data = snap.data();
        const tasks = (data.tasks || []).map(t => ({ ...t, streak: 0, goalStreak: 0 }));
        const logs = appendLog(data.logs, {
          memberName: 'All Members',
          role: 'adult',
          type: 'reset',
          taskName: 'Reset All Streak Progress',
          pointsDelta: 0,
          unit: ''
        });
        tx.update(familyDocRef, { tasks, logs });
      }).catch(err => console.error("Reset goals transaction failed:", err))
        .finally(() => { pendingLocalWrites = Math.max(0, pendingLocalWrites - 1); });
    }

    /* -------------------------------------------------------------------------
       CONFLICT-FREE TASK COMPLETION & APPROVAL WORKFLOW
    ------------------------------------------------------------------------- */
    function completeTask(taskId) {
      requireAuthUser();
      const task = state.tasks.find(t => t.id === taskId);
      if (!task) return;
      const member = state.members.find(m => m.id === task.assigneeId);
      if (!member) return;

      const today = new Date().toDateString();
      if (task.lastCompleted === today) return;

      const info = getStreakAndRewardInfo(task);
      const isAdult = member.role === 'adult';

      task.prevStreak = task.streak || 0;
      task.streak = info.effectiveStreak;
      task.prevLastCompleted = task.lastCompleted || null;
      task.lastCompleted = today;
      task.prevCompletedAt = task.completedAt || null;
      task.completedAt = new Date().toISOString();

      let newApproval = null;
      if (isAdult) {
        member.points = (Number(member.points) || 0) + info.earned;
        state.logs = appendLog(state.logs, {
          memberName: member.name,
          role: member.role,
          type: 'completion',
          taskName: task.name,
          pointsDelta: info.earned,
          unit: currencyMap[member.role] || ''
        });
        if (info.isDaily && task.goal > 0) {
          task.goalStreak = (task.goalStreak || 0) + 1;
          if (task.goalStreak >= task.goal) {
            const prizeLabel = task.prize || 'Streak Prize';
            state.logs = appendLog(state.logs, {
              memberName: member.name,
              role: member.role,
              type: 'prize',
              taskName: task.name,
              pointsDelta: 0,
              unit: currencyMap[member.role] || '',
              prize: prizeLabel
            });
            state.streakAwards = [
              {
                id: Date.now() + Math.floor(Math.random() * 1000),
                timestamp: new Date().toISOString(),
                memberId: member.id,
                memberName: member.name,
                taskId: task.id,
                taskName: task.name,
                streakCount: task.goal,
                prize: prizeLabel,
                claimed: false
              },
              ...(state.streakAwards || [])
            ].slice(0, 200);
            alert(`${member.name} completed "${task.name}" ${task.goal} days in a row and unlocked: ${prizeLabel}!`);
            task.goalStreak = 0;
          }
        }
      } else {
        state.logs = appendLog(state.logs, { memberName: member.name, role: member.role, type: 'completion', taskName: task.name, pointsDelta: 0, unit: currencyMap[member.role] || '' });
        newApproval = {
          id: Date.now() + Math.floor(Math.random() * 10000),
          memberId: member.id,
          memberName: member.name,
          role: member.role,
          taskId: task.id,
          taskName: task.name,
          completedAt: task.completedAt,
          points: info.earned,
          wasConsecutive: info.isDaily && info.activeStreak > 0
        };
        state.approvals.push(newApproval);
      }

      showToast(member.role);
      localStorage.setItem('familyHubData', JSON.stringify(state));
      renderAll();

      pendingLocalWrites++;
      db.runTransaction(async (tx) => {
        const snap = await tx.get(familyDocRef);
        if (!snap.exists) return;
        const data = snap.data();
        const serverTasks = data.tasks || [];
        const serverTask = serverTasks.find(t => t.id === taskId);
        if (!serverTask || serverTask.lastCompleted === today) return;

        const serverInfo = getStreakAndRewardInfo(serverTask);
        let updatedMembers = data.members || [];
        let updatedLogs = Array.isArray(data.logs) ? [...data.logs] : [];
        let updatedAwards = Array.isArray(data.streakAwards) ? [...data.streakAwards] : [];

        const updatedTasks = serverTasks.map(t => {
          if (t.id !== taskId) return t;
          let nextGoalStreak = t.goalStreak || 0;
          if (isAdult && serverInfo.isDaily && (Number(t.goal) || 0) > 0) {
            nextGoalStreak += 1;
            if (nextGoalStreak >= Number(t.goal)) {
              const prizeLabel = t.prize || 'Streak Prize';
              updatedLogs = appendLog(updatedLogs, {
                memberName: member.name,
                role: member.role,
                type: 'prize',
                taskName: t.name,
                pointsDelta: 0,
                unit: currencyMap[member.role] || '',
                prize: prizeLabel
              });
              updatedAwards = [
                {
                  id: Date.now() + Math.floor(Math.random() * 1000),
                  timestamp: new Date().toISOString(),
                  memberId: member.id,
                  memberName: member.name,
                  taskId: t.id,
                  taskName: t.name,
                  streakCount: Number(t.goal),
                  prize: prizeLabel,
                  claimed: false
                },
                ...updatedAwards
              ].slice(0, 200);
              nextGoalStreak = 0;
            }
          }
          return {
            ...t,
            prevStreak: t.streak || 0,
            streak: serverInfo.effectiveStreak,
            prevLastCompleted: t.lastCompleted || null,
            lastCompleted: today,
            prevCompletedAt: t.completedAt || null,
            completedAt: task.completedAt,
            goalStreak: nextGoalStreak
          };
        });

        if (isAdult) {
          updatedMembers = updatedMembers.map(m =>
            m.id === member.id ? { ...m, points: (Number(m.points) || 0) + serverInfo.earned } : m
          );
          updatedLogs = appendLog(updatedLogs, {
            memberName: member.name,
            role: member.role,
            type: 'completion',
            taskName: serverTask.name,
            pointsDelta: serverInfo.earned,
            unit: currencyMap[member.role] || ''
          });
          tx.update(familyDocRef, {
            members: updatedMembers,
            tasks: updatedTasks,
            logs: updatedLogs,
            streakAwards: updatedAwards
          });
        } else {
          updatedLogs = appendLog(updatedLogs, { memberName: member.name, role: member.role, type: 'completion', taskName: serverTask.name, pointsDelta: 0, unit: currencyMap[member.role] || '' });
          tx.update(familyDocRef, {
            tasks: updatedTasks,
            logs: updatedLogs,
            approvals: FieldValue.arrayUnion({
              ...newApproval,
              points: serverInfo.earned,
              wasConsecutive: serverInfo.isDaily && serverInfo.activeStreak > 0
            })
          });
        }
      }).catch(err => console.error("Complete task transaction failed:", err))
        .finally(() => { pendingLocalWrites = Math.max(0, pendingLocalWrites - 1); });
    }

    function handleApproval(appId, approved) {
      requireAuthUser();
      const appIndex = state.approvals.findIndex(a => a.id === appId);
      if (appIndex === -1) return;
      const app = state.approvals[appIndex];
      const targetTaskId = app.taskId ?? app.choreId;
      const task = state.tasks.find(t => t.id === targetTaskId);
      const member = state.members.find(m => m.id === app.memberId);

      if (approved) {
        if (member) member.points = (Number(member.points) || 0) + (Number(app.points) || 0);
        state.logs = appendLog(state.logs, {
          memberName: member ? member.name : app.memberName,
          role: member ? member.role : (app.role || 'kid'),
          type: 'approval',
          taskName: task ? task.name : (app.taskName || app.choreName),
          pointsDelta: Number(app.points) || 0,
          unit: currencyMap[(member && member.role) || app.role] || ''
        });
        if (task) {
          const isDaily = normalizeTaskCategory(task) === 'daily';
          if (isDaily) {
            task.goalStreak = app.wasConsecutive ? ((task.goalStreak || 0) + 1) : 1;
            if (task.goal > 0 && task.goalStreak >= task.goal) {
              const prizeLabel = task.prize || 'Streak Prize';
              const mName = member ? member.name : app.memberName;
              state.logs = appendLog(state.logs, {
                memberName: mName,
                role: member ? member.role : (app.role || 'kid'),
                type: 'prize',
                taskName: task.name,
                pointsDelta: 0,
                unit: currencyMap[(member && member.role) || app.role] || '',
                prize: prizeLabel
              });
              state.streakAwards = [
                {
                  id: Date.now() + Math.floor(Math.random() * 1000),
                  timestamp: new Date().toISOString(),
                  memberId: member ? member.id : app.memberId,
                  memberName: mName,
                  taskId: task.id,
                  taskName: task.name,
                  streakCount: task.goal,
                  prize: prizeLabel,
                  claimed: false
                },
                ...(state.streakAwards || [])
              ].slice(0, 200);
              alert(`${mName} completed "${task.name}" ${task.goal} days in a row and unlocked: ${prizeLabel}!`);
              task.goalStreak = 0;
            }
          }
        }
      } else {
        if (task) {
          task.lastCompleted = task.prevLastCompleted || null;
          task.completedAt = task.prevCompletedAt || null;
          if (task.prevStreak !== undefined) {
            task.streak = task.prevStreak;
          }
        }
      }

      if (!approved) {
        state.logs = appendLog(state.logs, { memberName: app.memberName, role: app.role || 'kid', type: 'audit', action: 'Task rejected', taskName: app.taskName || app.choreName, details: `Rejected completion of ${app.taskName || app.choreName || 'task'}`, pointsDelta: 0 });
      } else {
        state.logs = appendLog(state.logs, { memberName: app.memberName, role: app.role || 'kid', type: 'audit', action: 'Task approved', taskName: app.taskName || app.choreName, details: `Approved completion of ${app.taskName || app.choreName || 'task'}`, pointsDelta: 0 });
      }

      state.approvals.splice(appIndex, 1);
      localStorage.setItem('familyHubData', JSON.stringify(state));
      renderAll();

      pendingLocalWrites++;
      db.runTransaction(async (tx) => {
        const snap = await tx.get(familyDocRef);
        if (!snap.exists) return;
        const data = snap.data();
        const serverApprovals = data.approvals || [];
        const serverApp = serverApprovals.find(a => a.id === appId);
        if (!serverApp) return;

        const srvTaskId = serverApp.taskId ?? serverApp.choreId;
        let updatedMembers = data.members || [];
        let updatedTasks = data.tasks || [];
        let updatedLogs = Array.isArray(data.logs) ? [...data.logs] : [];
        let updatedAwards = Array.isArray(data.streakAwards) ? [...data.streakAwards] : [];
        updatedLogs = appendLog(updatedLogs, { memberName: serverApp.memberName, role: serverApp.role || 'kid', type: 'audit', action: approved ? 'Task approved' : 'Task rejected', taskName: serverApp.taskName || serverApp.choreName, details: `${approved ? 'Approved' : 'Rejected'} completion of ${serverApp.taskName || serverApp.choreName || 'task'}`, pointsDelta: 0 });

        if (approved) {
          const srvMember = updatedMembers.find(m => m.id === serverApp.memberId);
          const srvTask = updatedTasks.find(t => t.id === srvTaskId);
          const mName = srvMember ? srvMember.name : serverApp.memberName;
          const mRole = srvMember ? srvMember.role : (serverApp.role || 'kid');

          updatedMembers = updatedMembers.map(m =>
            m.id === serverApp.memberId ? { ...m, points: (Number(m.points) || 0) + (Number(serverApp.points) || 0) } : m
          );
          updatedLogs = appendLog(updatedLogs, {
            memberName: mName,
            role: mRole,
            type: 'approval',
            taskName: srvTask ? srvTask.name : (serverApp.taskName || serverApp.choreName),
            pointsDelta: Number(serverApp.points) || 0,
            unit: currencyMap[mRole] || ''
          });

          updatedTasks = updatedTasks.map(t => {
            if (t.id !== srvTaskId) return t;
            const isDaily = normalizeTaskCategory(t) === 'daily';
            let nextGoalStreak = t.goalStreak || 0;
            if (isDaily) {
              nextGoalStreak = serverApp.wasConsecutive ? ((t.goalStreak || 0) + 1) : 1;
              if (t.goal > 0 && nextGoalStreak >= t.goal) {
                const prizeLabel = t.prize || 'Streak Prize';
                updatedLogs = appendLog(updatedLogs, {
                  memberName: mName,
                  role: mRole,
                  type: 'prize',
                  taskName: t.name,
                  pointsDelta: 0,
                  unit: currencyMap[mRole] || '',
                  prize: prizeLabel
                });
                updatedAwards = [
                  {
                    id: Date.now() + Math.floor(Math.random() * 1000),
                    timestamp: new Date().toISOString(),
                    memberId: serverApp.memberId,
                    memberName: mName,
                    taskId: t.id,
                    taskName: t.name,
                    streakCount: t.goal,
                    prize: prizeLabel,
                    claimed: false
                  },
                  ...updatedAwards
                ].slice(0, 200);
                nextGoalStreak = 0;
              }
            }
            return { ...t, goalStreak: nextGoalStreak };
          });
        } else {
          updatedTasks = updatedTasks.map(t => {
            if (t.id !== srvTaskId) return t;
            return {
              ...t,
              lastCompleted: t.prevLastCompleted || null,
              completedAt: t.prevCompletedAt || null,
              streak: t.prevStreak !== undefined ? t.prevStreak : (t.streak || 0)
            };
          });
        }

        tx.update(familyDocRef, {
          members: updatedMembers,
          tasks: updatedTasks,
          logs: updatedLogs,
          streakAwards: updatedAwards,
          approvals: FieldValue.arrayRemove(serverApp)
        });
      }).catch(err => console.error("Approval transaction failed:", err))
        .finally(() => { pendingLocalWrites = Math.max(0, pendingLocalWrites - 1); });
    }

    /* -------------------------------------------------------------------------
       SETTINGS, BACKUP & RESTORE (ATOMIC FIELD UPDATES)
    ------------------------------------------------------------------------- */
    function saveFamilyName() {
      state.familyName = document.getElementById('family-name-input').value.trim();
      updateFields({ familyName: state.familyName });
      alert("Hub name saved!");
    }

    function saveCalendarUrl() {
      const rawUrl = document.getElementById('cal-url-input').value.trim();
      state.calendarUrl = normalizeCalendarUrl(rawUrl);
      document.getElementById('cal-url-input').value = state.calendarUrl;
      updateFields({ calendarUrl: state.calendarUrl });
      alert("Calendar URL saved!");
    }

    async function inviteAdultAccount() {
      const input = document.getElementById('adult-email-input');
      const email = input.value.trim();
      if (!email) return alert('Enter the adult Google account email.');
      try {
        await inviteAdult(email);
        state.logs = appendLog(state.logs, { type: 'audit', action: 'Adult invited', details: `Invited ${email}` });
        updateFields({ logs: state.logs });
        input.value = '';
        document.getElementById('adult-access-message').innerText = 'Adult added to the approved sign-in list.';
        renderAdultAccessList(await listAdultAccess());
      } catch (error) { showWriteError(error); }
    }

    async function revokeAdultAccount(email) {
      if (!confirm('Remove Family Hub access for ' + email + '?')) return;
      try {
        await revokeAdult(email);
        state.logs = appendLog(state.logs, { type: 'audit', action: 'Adult access revoked', details: `Removed ${email}` });
        updateFields({ logs: state.logs });
        renderAdultAccessList(await listAdultAccess());
      }
      catch (error) { showWriteError(error); }
    }

    async function loadAdultAccessList() { return listAdultAccess(); }

    function renderAdultAccessList(result) {
      const container = document.getElementById('adult-access-list');
      if (!container || !result) return;
      const ownEmail = String(currentAuthUser?.email || '').toLowerCase();
      const entries = [
        ...(result.members || []).map((member) => ({ email: member.email, label: 'Approved', own: String(member.email || '').toLowerCase() === ownEmail })),
        ...(result.invitations || []).map((invite) => ({ email: invite.email, label: 'Invited', own: false }))
      ];
      container.replaceChildren();
      if (!entries.length) {
        const empty = document.createElement('p');
        empty.textContent = 'No additional adults are approved.';
        container.append(empty);
        return;
      }
      for (const entry of entries) {
        const row = document.createElement('div');
        row.className = 'access-row';
        const label = document.createElement('span');
        label.textContent = entry.email;
        const status = document.createElement('small');
        status.textContent = entry.label;
        label.append(status);
        row.append(label);
        if (!entry.own) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'btn-outline-danger';
          button.textContent = 'Remove';
          button.addEventListener('click', () => revokeAdultAccount(entry.email));
          row.append(button);
        }
        container.append(row);
      }
    }

    function toggleCalendarVisibility() {
      state.showCalendar = document.getElementById('show-calendar-toggle').checked;
      updateFields({ showCalendar: state.showCalendar });
    }

    function exportData() {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `family-hub-backup-${new Date().toISOString().slice(0,10)}.json`;
      a.click();
    }

    function importData(event) {
      requireAuthUser();
      const file = event.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = function(e) {
        try {
          const imported = JSON.parse(e.target.result);
          state = migrateLegacyFields({ ...state, ...imported });
          saveFullDocument();
          alert("Hub data restored successfully!");
        } catch (err) {
          alert("Invalid backup file.");
        }
      };
      reader.readAsText(file);
    }

    function nuclearReset() {
      requireAuthUser();
      if (confirm("This will wipe all members, task lists, and points. Continue?")) {
        localStorage.removeItem('familyHubData');
        stopHouseholdListener();
        familyDocRef.delete().then(() => location.reload()).catch(showWriteError);
      }
    }

    /* -------------------------------------------------------------------------
       UI RENDERING ENGINE
    ------------------------------------------------------------------------- */
    function renderTaskRow(t, indexInGroup, groupLength) {
      const logicLabel = t.type === 'dynamic' ? `D:${t.dynamic.min} to ${t.dynamic.max}` : `S:${t.points}`;
      const scheduleBadge = normalizeTaskCategory(t) === 'as-needed' ? ' • As Needed' : '';
      return `
        <tr>
          <td><strong>${escapeHtml(t.name)}</strong><span style="font-size:0.78rem; color:var(--text-muted); margin-left:6px;">${scheduleBadge}</span>${t.desc ? `<div style="font-size:0.85rem; color:var(--text-muted); margin-top:2px;">${escapeHtml(t.desc)}</div>` : ''}</td>
          <td>${escapeHtml(t.goal ? Number(t.goal) + 'd' : 0)}</td>
          <td>${escapeHtml(t.prize || 'None')}</td>
          <td>${escapeHtml(logicLabel)}</td>
          <td style="text-align:right; white-space:nowrap;">
            <button type="button" class="btn-outline-primary" style="padding:6px 12px; font-size:0.85rem;" onclick="openEditTask(${Number(t.id)})">Edit</button>
            <button type="button" class="btn-outline-danger" style="padding:6px 12px; font-size:0.85rem;" onclick="deleteTask(${Number(t.id)})">X</button>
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
        else if (entry.type === 'bonus') eventLabel = 'Bonus / Adjustment';
        else if (entry.type === 'prize') eventLabel = 'Streak Unlocked';
        else if (entry.type === 'reset') eventLabel = 'System Reset';
        else if (entry.type === 'audit') eventLabel = entry.action || 'Activity';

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
        tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; color:var(--text-muted);">No streak awards earned yet.</td></tr>`.replace('No streak awards earned yet.', emptyMsg);
        return;
      }

      tbody.innerHTML = filteredAwards.map(award => {
        const statusPill = award.claimed
          ? `<span class="status-pill claimed">Claimed</span>`
          : `<span class="status-pill unclaimed">Needs Reward</span>`;
        const actionLabel = award.claimed ? 'Mark Unclaimed' : 'Mark Claimed';
        return `
          <tr>
            <td style="white-space:nowrap; color:var(--text-muted);">${escapeHtml(formatTimestamp(award.timestamp))}</td>
            <td><strong>${escapeHtml(award.memberName || 'Member')}</strong></td>
            <td>${escapeHtml(award.taskName || 'Task')} (${escapeHtml(Number(award.streakCount) || 0)}d)</td>
            <td><strong>${escapeHtml(award.prize || 'Streak Prize')}</strong></td>
            <td>${statusPill}</td>
            <td style="text-align:right; white-space:nowrap;">
              <button type="button" class="btn-outline-primary" style="padding:6px 12px; font-size:0.85rem;" onclick="toggleStreakAwardClaimed(${Number(award.id)})">${actionLabel}</button>
            </td>
          </tr>
        `;
      }).join('');
    }

    function renderAll() {
      const adminBtn = document.getElementById('admin-header-btn');
      if (adminBtn) {
        const hideAdminBtn = !currentAuthUser || !currentAccess || currentAccess.role !== 'admin' || firestorePermissionDenied;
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
        return;
      }

      const activeNav = document.querySelector('.nav-btn.active');
      const activeSectionId = activeNav && activeNav.id === 'nav-approvals' ? 'admin-approvals'
        : activeNav && activeNav.id === 'nav-logs' ? 'admin-logs'
        : activeNav && activeNav.id === 'nav-members' ? 'admin-members'
        : activeNav && activeNav.id === 'nav-settings' ? 'admin-settings'
        : activeNav && activeNav.id === 'nav-tasks' ? 'admin-tasks'
        : 'dashboard';
      document.querySelectorAll('.content-section').forEach(s => {
        s.classList.toggle('hidden', s.id !== activeSectionId);
      });

      const today = new Date().toDateString();

      const brandTitleEl = document.getElementById('header-brand-title');
      const footerTitleEl = document.getElementById('footer-brand-title');
      const activeHubName = (state.familyName && state.familyName.trim() !== "") ? state.familyName.trim() : "Family Hub";
      brandTitleEl.innerText = activeHubName;
      if (footerTitleEl) footerTitleEl.innerText = activeHubName;

      const familyNameInput = document.getElementById('family-name-input');
      if (familyNameInput && document.activeElement !== familyNameInput) {
        familyNameInput.value = state.familyName || '';
      }

      const showCal = state.showCalendar !== false;
      document.getElementById('show-calendar-toggle').checked = showCal;
      document.getElementById('calendar-card-wrapper').classList.toggle('hidden', !showCal);

      const calBody = document.getElementById('cal-body');
      const calIcon = document.getElementById('cal-icon');
      const isCalOpen = state.calVisible !== false;
      if (calBody) calBody.classList.toggle('hidden', !isCalOpen);
      if (calIcon) calIcon.innerText = isCalOpen ? '−' : '+';

      const calSlot = document.getElementById('calendar-slot');
      const embedUrl = safeCalendarEmbedUrl(state.calendarUrl);
      if (embedUrl) {
        if (!calSlot.querySelector('iframe') || calSlot.querySelector('iframe').src !== embedUrl) {
          calSlot.innerHTML = `<iframe src="${escapeHtml(embedUrl)}" title="Family calendar" loading="lazy" referrerpolicy="no-referrer"></iframe>`;
        }
      } else {
        calSlot.innerHTML = `<p style="color:var(--text-muted); text-align:center; padding:32px;">No calendar configured. Add a Google Calendar Embed URL in Settings.</p>`;
      }

      const calUrlInput = document.getElementById('cal-url-input');
      if (calUrlInput && document.activeElement !== calUrlInput) {
        calUrlInput.value = embedUrl || '';
      }

      const bonusSelect = document.getElementById('bonus-member-select');
      if (bonusSelect) {
        const prevVal = bonusSelect.value;
        bonusSelect.innerHTML = `<option value="">Select member...</option>` + state.members.map(m =>
          `<option value="${Number(m.id)}">${escapeHtml(m.name)}</option>`
        ).join('');
        if (prevVal && state.members.some(m => String(m.id) === String(prevVal))) {
          bonusSelect.value = prevVal;
        }
      }

      const assigneeList = document.getElementById('t-assignee-list');
      if (assigneeList) {
        const currentlyChecked = Array.from(document.querySelectorAll('.t-assignee-cb:checked')).map(cb => Number(cb.value));
        assigneeList.innerHTML = state.members.length ? state.members.map(m => `
          <label style="display:flex; align-items:center; gap:8px; cursor:pointer; font-size:0.95rem; font-weight:normal; text-transform:none; color:var(--text);">
            <input type="checkbox" class="t-assignee-cb" value="${Number(m.id)}" ${currentlyChecked.includes(Number(m.id)) ? 'checked' : ''}> ${escapeHtml(m.name)}
          </label>
        `).join('') : `<span style="color:var(--text-muted); font-size:0.9rem;">Add family members first</span>`;
      }

      const editAssigneeSelect = document.getElementById('edit-t-assignee');
      if (editAssigneeSelect && document.activeElement !== editAssigneeSelect) {
        editAssigneeSelect.innerHTML = state.members.map(m => `<option value="${Number(m.id)}">${escapeHtml(m.name)}</option>`).join('');
      }

      const tabsContainer = document.getElementById('member-tabs-container');
      const cardSlot = document.getElementById('selected-member-card-slot');

      if (state.members.length === 0) {
        tabsContainer.innerHTML = '';
        lastTabsSignature = '';
        cardSlot.innerHTML = '';
        lastCardSignature = '';
        cardSlot.classList.remove('show');
        const selectionHint = document.getElementById('task-selection-hint');
        if (selectionHint) {
          selectionHint.textContent = 'Add a member to start a task list.';
          selectionHint.classList.remove('hidden');
        }
      } else {
        const dashboardMembers = state.members.filter(m => m.hiddenFromDashboard !== true);
        const selectionHint = document.getElementById('task-selection-hint');
        if (selectionHint) {
          selectionHint.textContent = dashboardMembers.length ? 'Choose your name above to see your tasks.' : 'No members are currently shown on the dashboard.';
          selectionHint.classList.toggle('hidden', dashboardMembers.some(m => m.id === selectedMemberId));
        }
        const tabsSignature = JSON.stringify({
          selectedMemberId,
          members: dashboardMembers.map(m => ({ id: m.id, name: m.name, role: m.role, points: m.points, color: m.color }))
        });

        if (tabsSignature !== lastTabsSignature) {
          lastTabsSignature = tabsSignature;
          tabsContainer.innerHTML = dashboardMembers.map(m => {
            const isActive = m.id === selectedMemberId;
            const unit = currencyMap[m.role] || '';
            const pointsBadge = m.role !== 'adult' ? ` <span class="member-tab-badge">${m.points} ${unit}</span>` : '';
            const memberColor = safeColor(m.color);
            return `
              <button type="button" class="member-tab-btn ${isActive ? 'active' : ''}" data-member-id="${Number(m.id)}" style="--member-color: ${safeColor(memberColor)};">
                <span>${escapeHtml(m.name)}</span>${pointsBadge}
              </button>
            `;
          }).join('');
        }

        const activeMember = dashboardMembers.find(m => m.id === selectedMemberId);
        if (activeMember) {
          const memberTasks = getMemberTasksSorted(state.tasks, activeMember.id);
          const cardSignature = JSON.stringify({ today, activeMember, memberTasks });

          if (cardSignature !== lastCardSignature) {
            lastCardSignature = cardSignature;
            const unit = currencyMap[activeMember.role] || '';
            const cardColor = safeColor(activeMember.color);

          const tasksHtml = memberTasks.length ? `<div class="member-task-grid">${['daily', 'as-needed'].map(category => {
            const categoryTasks = memberTasks.filter(t => normalizeTaskCategory(t) === category);
            if (!categoryTasks.length) return '';
            return `<h3 class="task-category-heading" style="grid-column:1/-1; margin:14px 0 2px;">${category === 'daily' ? 'Daily' : 'As Needed'}</h3>${categoryTasks.map(t => {
              const isDone = t.lastCompleted === today;
              const info = getStreakAndRewardInfo(t);
              const currentGoalStreak = info.activeStreak > 0 ? (Number(t.goalStreak) || 0) : 0;
              const pct = t.goal > 0 ? Math.min(100, Math.round((currentGoalStreak / t.goal) * 100)) : 0;
              const streakLabel = info.isDaily && info.activeStreak > 0 ? ` • 🔥 ${info.activeStreak}d streak` : '';
              const scheduleLabel = !info.isDaily ? ' • As Needed' : '';
              const rewardText = `${info.earned} ${unit}${streakLabel}${scheduleLabel}`;

              return `
                <div class="task-item ${isDone ? 'completed' : ''}">
                  <div class="task-info" style="flex:1; padding-right:14px;">
                    <h4>${escapeHtml(t.name)}</h4>
                    <p>${t.desc ? escapeHtml(t.desc) + ' • ' : ''}<strong>${rewardText}</strong></p>
                    ${info.isDaily && t.goal > 0 ? `
                      <p style="font-size:0.8rem; color:var(--primary); font-weight:700; margin-top:6px;">🎁 ${escapeHtml(t.prize || 'Streak Prize')}: ${currentGoalStreak}/${escapeHtml(Number(t.goal) || 0)} days</p>
                      <div class="goal-bar"><div class="goal-fill" style="width:${pct}%;"></div></div>
                    ` : ''}
                  </div>
                  <button type="button" class="btn-check" ${isDone ? 'disabled' : ''} onclick="completeTask(${Number(t.id)})">${isDone ? '✓ Done' : 'Complete'}</button>
                </div>
              `;
            }).join('')}`;
          }).join('')}</div>` : `<p style="color:var(--text-muted); font-size:0.95rem; padding:12px 0;">No tasks assigned to ${escapeHtml(activeMember.name)}.</p>`;

            cardSlot.innerHTML = `
              <div class="user-card" style="border-top-color: ${cardColor};">
                <div class="user-header">
                  <span class="user-name">${escapeHtml(activeMember.name)}'s Task List</span>
                  <div style="display:flex; align-items:center; gap:10px;">
                    ${activeMember.role !== 'adult' ? `<span class="user-points" style="background:${cardColor};">${escapeHtml(Number(activeMember.points) || 0)} ${unit}</span>` : ''}
                    <button type="button" onclick="selectedMemberId = null; renderAll();" style="background:none; border:none; font-size:1.1rem; cursor:pointer; color:var(--text-muted); padding:4px 8px;" title="Close">✕</button>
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

      const membersTableSignature = JSON.stringify(state.members);
      if (membersTableSignature !== lastMembersTableSignature) {
        lastMembersTableSignature = membersTableSignature;
        document.getElementById('member-list-body').innerHTML = state.members.map(m => `
          <tr>
            <td><strong>${escapeHtml(m.name)}</strong> <span style="display:inline-block; width:12px; height:12px; border-radius:2px; background:${safeColor(m.color)}; margin-left:8px; vertical-align:middle;"></span></td>
            <td style="text-transform:capitalize;">${escapeHtml(m.role)}</td>
            <td>${escapeHtml(Number(m.points) || 0)}</td>
            <td style="text-align:right;">
              <button type="button" class="btn-outline-primary" style="padding:6px 12px; font-size:0.85rem;" onclick="openEditMember(${Number(m.id)})">Edit</button>
              <button type="button" class="btn-outline-danger" style="padding:6px 12px; font-size:0.85rem;" onclick="deleteMember(${Number(m.id)})">X</button>
            </td>
          </tr>
        `).join('');
      }

      const tasksTableSignature = JSON.stringify({ members: state.members, tasks: state.tasks });
      if (tasksTableSignature !== lastTasksTableSignature) {
        lastTasksTableSignature = tasksTableSignature;
        let groupedTasksHtml = '';
        state.members.forEach(m => {
          const memberTasks = getMemberTasksSorted(state.tasks, m.id);
          const mColor = safeColor(m.color);
          groupedTasksHtml += `
            <tr class="group-header" style="background: ${safeColor(mColor)}12; border-top: 2px solid ${safeColor(mColor)}35; border-bottom: 1px solid ${safeColor(mColor)}35;">
              <td colspan="5" style="color:var(--text);">${escapeHtml(String(m.name || '').trim())}<span class="group-badge">${memberTasks.length} ${memberTasks.length === 1 ? 'task' : 'tasks'}</span></td>
            </tr>
          `;
          if (memberTasks.length) {
            ['daily', 'as-needed'].forEach(category => {
              const categoryTasks = memberTasks.filter(t => normalizeTaskCategory(t) === category);
              if (!categoryTasks.length) return;
              groupedTasksHtml += `<tr class="group-header"><td colspan="5">${category === 'daily' ? 'Daily' : 'As Needed'}</td></tr>`;
              groupedTasksHtml += categoryTasks.map((t, idx) => renderTaskRow(t, idx, categoryTasks.length)).join('');
            });
          } else {
            groupedTasksHtml += `<tr><td colspan="5" style="color:var(--text-muted); font-size:0.9rem; padding-left:24px;">No tasks assigned.</td></tr>`;
          }
        });

        const memberIds = new Set(state.members.map(m => m.id));
        const unassignedTasks = state.tasks.filter(t => !memberIds.has(t.assigneeId));
        if (unassignedTasks.length) {
          groupedTasksHtml += `
            <tr class="group-header" style="background: rgba(100,100,100,0.1);">
              <td colspan="5">Unassigned<span class="group-badge">${unassignedTasks.length}</span></td>
            </tr>
          ` + ['daily', 'as-needed'].map(category => {
            const group = unassignedTasks.filter(t => normalizeTaskCategory(t) === category).sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' }));
            return group.length ? `<tr class="group-header"><td colspan="5">${category === 'daily' ? 'Daily' : 'As Needed'}</td></tr>${group.map((t, idx) => renderTaskRow(t, idx, group.length)).join('')}` : '';
          }).join('');
        }

        document.getElementById('task-list-body').innerHTML = groupedTasksHtml || `<tr><td colspan="5" style="text-align:center; color:var(--text-muted);">No tasks configured yet.</td></tr>`;
      }

      const waitingCount = state.approvals.length;
      document.getElementById('badge-count').innerText = waitingCount;
      document.getElementById('header-approval-count').innerText = waitingCount;
      document.getElementById('header-approval-flag').classList.toggle('hidden', waitingCount === 0);

      const approvalsSignature = JSON.stringify(state.approvals);
      if (approvalsSignature !== lastApprovalsSignature) {
        lastApprovalsSignature = approvalsSignature;
        document.getElementById('approval-list-body').innerHTML = waitingCount ? state.approvals.map(a => `
          <tr>
            <td><strong>${escapeHtml(a.memberName)}</strong></td>
            <td>${escapeHtml(a.taskName || a.choreName)}</td>
            <td style="white-space:nowrap; color:var(--text-muted);">${escapeHtml(formatTimestamp(a.completedAt || a.timestamp))}</td>
            <td>+${escapeHtml(Number(a.points) || 0)}</td>
            <td style="text-align:right;">
              <button type="button" class="btn-check" style="padding:8px 14px; font-size:0.88rem;" onclick="handleApproval(${Number(a.id)}, true)">Approve</button>
              <button type="button" class="btn-outline-danger" style="padding:6px 12px; font-size:0.88rem;" onclick="handleApproval(${Number(a.id)}, false)">Reject</button>
            </td>
          </tr>
        `).join('') : `<tr><td colspan="5" style="text-align:center; color:var(--text-muted);">No pending approvals.</td></tr>`;
      }

      renderLogsSection();
      renderStreakAwardsSection();
    }

    function updateClock() {
      const now = new Date();
      document.getElementById('clock').innerText = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }

    auth.onAuthStateChanged((user) => {
      const observedUid = user?.uid;
      currentAuthUser = user;
      currentAccess = null;
      if (user) {
        firestorePermissionDenied = true;
        stopHouseholdListener();
        renderAll();
        ensureAdultAccess(user).then((access) => {
          if (auth.currentUser?.uid !== observedUid) return;
          currentAccess = access;
          firestorePermissionDenied = false;
          isUnlocked = access.role === 'admin';
          setAuthError('');
          startHouseholdListener();
          loadAdultAccessList().then(renderAdultAccessList).catch(showWriteError);
          renderAll();
        }).catch((err) => {
          if (auth.currentUser?.uid !== observedUid) return;
          currentAccess = null;
          firestorePermissionDenied = true;
          stopHouseholdListener();
          setAuthError(err.message || 'This Google account has not been approved.');
          renderAll();
        });
      } else {
        firestorePermissionDenied = false;
        stopHouseholdListener();
        if (isUnlocked) lockAdmin();
        renderAll();
      }
      checkSiteGate();
    });

    checkSiteGate();
    setInterval(updateClock, 1000);
    updateClock();
    renderAll();
  

Object.assign(window, { initTheme, applyTheme, toggleTheme, appendLog, formatTimestamp, normalizeTaskCategory, getMemberTasksSorted, normalizeTasksOrder, setAuthError, signInWithGoogle, signOutGoogle, requireAuthUser, stopHouseholdListener, startHouseholdListener, normalizeCalendarUrl, migrateLegacyFields, updateFields, showWriteError, saveFullDocument, closeModals, syncSidebarLayout, checkSiteGate, handleApprovalFlagClick, handleAdminButtonClick, lockAdmin, showSection, toggleAccordion, togglePointForm, showToast, getYesterdayString, getStreakAndRewardInfo, addMember, deleteMember, openEditMember, submitMemberEdit, giveBonusPoints, toggleStreakAwardFilter, toggleStreakAwardClaimed, clearActivityLog, clearAllPoints, addTask, deleteTask, moveTaskOrder, openEditTask, submitTaskEdit, resetAllTaskChecks, resetAllTaskGoals, completeTask, handleApproval, saveFamilyName, saveCalendarUrl, inviteAdultAccount, revokeAdultAccount, loadAdultAccessList, renderAdultAccessList, toggleCalendarVisibility, exportData, importData, nuclearReset, renderTaskRow, renderLogsSection, renderStreakAwardsSection, renderAll, updateClock });
