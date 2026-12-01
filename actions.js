function prependLogs(existingLogs, entries) {
  return [...entries, ...existingLogs].slice(0, 200);
}

function prependAwards(existingAwards, award) {
  if (!award) return existingAwards.slice(0, 200);
  return [award, ...existingAwards].slice(0, 200);
}

/* -------------------------------------------------------------------------
   MEMBERS, BONUS POINTS & STREAK AWARDS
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
  updateFields({ members: FieldValue.arrayUnion(newMember) });
}

function giveBonusPoints() {
  requireAuthUser();
  const memberId = Number(document.getElementById('bonus-member-select').value);
  const pts = Number(document.getElementById('bonus-points-input').value);
  const reason = document.getElementById('bonus-reason-input').value.trim();

  if (!memberId) return alert("Select a member.");
  if (!Number.isFinite(pts) || pts === 0) return alert("Enter a non-zero point amount.");

  const member = state.members.find(m => m.id === memberId);
  if (!member) return alert("Member not found.");

  const logEntry = {
    id: Date.now() + Math.floor(Math.random() * 10000),
    timestamp: new Date().toISOString(),
    memberId: member.id,
    memberName: member.name,
    type: 'bonus',
    label: 'Bonus Points',
    details: reason || 'Extra task / bonus credit',
    points: pts
  };

  member.points = (Number(member.points) || 0) + pts;
  state.logs = prependLogs(state.logs, [logEntry]);
  document.getElementById('bonus-points-input').value = '';
  document.getElementById('bonus-reason-input').value = '';
  showToast(member.role, `${pts > 0 ? '+' : ''}${pts} for ${member.name}!`);

  runHouseholdMutation((_tx, data) => ({
    members: (data.members || []).map(m =>
      m.id === memberId ? { ...m, points: (Number(m.points) || 0) + pts } : m
    ),
    logs: prependLogs(data.logs || [], [logEntry])
  }), "Bonus points transaction failed:");
}

function deleteMember(id) {
  requireAuthUser();
  if (!confirm("Delete this member and their tasks?")) return;
  state.members = state.members.filter(m => m.id !== id);
  state.tasks = state.tasks.filter(t => t.assigneeId !== id);
  if (selectedMemberId === id) selectedMemberId = null;
  updateFields({ members: state.members, tasks: state.tasks });
}

function openEditMember(id) {
  const m = state.members.find(x => x.id === id);
  if (!m) return;
  editId = id;
  document.getElementById('edit-m-name').value = m.name;
  document.getElementById('edit-m-role').value = m.role;
  document.getElementById('edit-m-points').value = m.points;
  document.getElementById('edit-m-color').value = m.color || '#0d9488';
  document.getElementById('edit-member-modal').style.display = 'flex';
}

function submitMemberEdit() {
  requireAuthUser();
  const newName = document.getElementById('edit-m-name').value.trim();
  const newRole = document.getElementById('edit-m-role').value;
  const newPoints = Number(document.getElementById('edit-m-points').value) || 0;
  const newColor = document.getElementById('edit-m-color').value;
  const targetId = editId;
  closeModals();

  const localMember = state.members.find(x => x.id === targetId);
  if (localMember) {
    Object.assign(localMember, { name: newName, role: newRole, points: newPoints, color: newColor });
  }

  runHouseholdMutation((_tx, data) => ({
    members: (data.members || []).map(m =>
      m.id === targetId ? { ...m, name: newName, role: newRole, points: newPoints, color: newColor } : m
    )
  }), "Member edit transaction failed:");
}

function clearAllPoints() {
  requireAuthUser();
  if (!confirm("Reset all member point balances to 0?")) return;
  state.members.forEach(m => m.points = 0);

  runHouseholdMutation((_tx, data) => ({
    members: (data.members || []).map(m => ({ ...m, points: 0 }))
  }), "Clear points transaction failed:");
}

function toggleStreakAwardFilter() {
  showOnlyUnclaimedAwards = !showOnlyUnclaimedAwards;
  lastStreakAwardsSignature = '';
  renderAll();
}

function toggleStreakAwardClaimed(awardId) {
  requireAuthUser();
  const target = state.streakAwards.find(a => a.id === awardId);
  if (!target) return;
  const nextClaimed = !target.claimed;
  target.claimed = nextClaimed;

  runHouseholdMutation((_tx, data) => ({
    streakAwards: (data.streakAwards || []).map(a =>
      a.id === awardId ? { ...a, claimed: nextClaimed } : a
    )
  }), "Streak award update failed:");
}

function deleteStreakAward(awardId) {
  requireAuthUser();
  if (!confirm("Remove this streak award record?")) return;
  state.streakAwards = state.streakAwards.filter(a => a.id !== awardId);
  updateFields({ streakAwards: state.streakAwards });
}

/* -------------------------------------------------------------------------
   TASK CONFIGURATION
   ------------------------------------------------------------------------- */
function addTask() {
  requireAuthUser();
  const name = document.getElementById('t-name').value.trim();
  const taskType = document.getElementById('t-type-category').value === 'as-needed' ? 'as-needed' : 'daily';
  const selectedUserIds = Array.from(document.querySelectorAll('.t-assignee-cb:checked')).map(cb => Number(cb.value));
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
    const existingInGroup = state.tasks.filter(
      t => t.assigneeId === userId && normalizeTaskCategory(t) === taskType
    );
    const maxOrder = existingInGroup.reduce(
      (maxVal, item, idx) => Math.max(maxVal, getTaskSortOrder(item, idx + 1)),
      0
    );

    return {
      id: Date.now() + index,
      name,
      taskType,
      sortOrder: maxOrder + 1,
      assigneeId: userId,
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
  document.getElementById('t-type-category').value = 'daily';
  document.getElementById('t-goal').value = '0';
  document.getElementById('t-prize').value = '';
  document.getElementById('t-desc').value = '';
  document.querySelectorAll('.t-assignee-cb').forEach(cb => cb.checked = false);

  updateFields({ tasks: FieldValue.arrayUnion(...createdTasks) });
}

function updateTaskOrder(taskId, rawValue) {
  requireAuthUser();
  const digitsOnly = String(rawValue ?? '').replace(/\D+/g, '');
  const parsedOrder = digitsOnly === '' ? 0 : Number(digitsOnly);
  const targetTask = state.tasks.find(t => t.id === taskId);
  if (!targetTask) return;
  targetTask.sortOrder = parsedOrder;

  runHouseholdMutation((_tx, data) => {
    const updatedTasks = (data.tasks || []).map(t =>
      t.id === taskId ? { ...t, sortOrder: parsedOrder } : t
    );
    state.tasks = updatedTasks;
    localStorage.setItem('familyHubData', JSON.stringify(state));
    return { tasks: updatedTasks };
  }, "Task order transaction failed:");
}

function deleteTask(id) {
  requireAuthUser();
  if (!confirm("Delete this task?")) return;
  state.tasks = state.tasks.filter(t => t.id !== id);

  runHouseholdMutation((_tx, data) => {
    const remainingTasks = (data.tasks || []).filter(t => t.id !== id);
    state.tasks = remainingTasks;
    localStorage.setItem('familyHubData', JSON.stringify(state));
    return { tasks: remainingTasks };
  }, "Delete task transaction failed:");
}

function openEditTask(id) {
  const t = state.tasks.find(x => x.id === id);
  if (!t) return;
  editId = id;
  document.getElementById('edit-t-name').value = t.name;
  document.getElementById('edit-t-type-category').value = normalizeTaskCategory(t);
  document.getElementById('edit-t-assignee').value = t.assigneeId;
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
  const existingTask = state.tasks.find(x => x.id === targetId);
  const updatedFields = {
    name: document.getElementById('edit-t-name').value.trim(),
    taskType: document.getElementById('edit-t-type-category').value === 'as-needed' ? 'as-needed' : 'daily',
    sortOrder: getTaskSortOrder(existingTask, 1),
    assigneeId: Number(document.getElementById('edit-t-assignee').value),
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

  runHouseholdMutation((_tx, data) => {
    const tasks = (data.tasks || []).map(t =>
      t.id === targetId ? { ...t, ...updatedFields, sortOrder: getTaskSortOrder(t, updatedFields.sortOrder) } : t
    );
    state.tasks = tasks;
    localStorage.setItem('familyHubData', JSON.stringify(state));
    return { tasks };
  }, "Task edit transaction failed:");
}

function resetAllTaskChecks() {
  requireAuthUser();
  if (!confirm("Reset today's completion checkmarks for all tasks?")) return;
  state.tasks.forEach(t => t.lastCompleted = null);

  runHouseholdMutation((_tx, data) => ({
    tasks: (data.tasks || []).map(t => ({ ...t, lastCompleted: null }))
  }), "Reset checks transaction failed:");
}

function resetAllTaskGoals() {
  requireAuthUser();
  if (!confirm("Reset all streak progress counters to 0?")) return;
  state.tasks.forEach(t => {
    t.streak = 0;
    t.goalStreak = 0;
  });

  runHouseholdMutation((_tx, data) => ({
    tasks: (data.tasks || []).map(t => ({ ...t, streak: 0, goalStreak: 0 }))
  }), "Reset goals transaction failed:");
}

function clearActivityLog() {
  requireAuthUser();
  if (!confirm("Clear all activity log entries?")) return;
  state.logs = [];
  updateFields({ logs: [] });
}

/* -------------------------------------------------------------------------
   TASK COMPLETION & APPROVAL WORKFLOW
   ------------------------------------------------------------------------- */
function completeTask(taskId) {
  requireAuthUser();
  const task = state.tasks.find(t => t.id === taskId);
  if (!task) return;
  const member = state.members.find(m => m.id === task.assigneeId);
  if (!member) return;

  const isAsNeeded = normalizeTaskCategory(task) === 'as-needed';
  const todayKey = getLocalDateKey();
  if (!isAsNeeded && task.lastCompleted === todayKey) return;

  const nowIso = new Date().toISOString();
  const info = getStreakAndRewardInfo(task);

  task.prevStreak = task.streak || 0;
  task.streak = info.effectiveStreak;
  task.prevLastCompleted = task.lastCompleted || null;
  task.lastCompleted = todayKey;

  const newApproval = {
    id: Date.now() + Math.floor(Math.random() * 10000),
    memberId: member.id,
    memberName: member.name,
    taskId: task.id,
    taskName: task.name,
    points: info.earned,
    wasConsecutive: info.activeStreak > 0,
    completedAt: nowIso
  };

  const completedLog = {
    id: Date.now() + Math.floor(Math.random() * 10000) + 1,
    timestamp: nowIso,
    memberId: member.id,
    memberName: member.name,
    type: 'completed',
    label: 'Marked Complete',
    details: task.name,
    points: info.earned
  };

  state.approvals.push(newApproval);
  state.logs = prependLogs(state.logs, [completedLog]);
  showToast(member.role);

  runHouseholdMutation((_tx, data) => {
    const serverTasks = data.tasks || [];
    const serverTask = serverTasks.find(t => t.id === taskId);
    if (!serverTask) return null;

    const serverIsAsNeeded = normalizeTaskCategory(serverTask) === 'as-needed';
    if (!serverIsAsNeeded && serverTask.lastCompleted === todayKey) return null;

    const serverInfo = getStreakAndRewardInfo(serverTask);
    const updatedTasks = serverTasks.map(t => t.id === taskId ? {
      ...t,
      prevStreak: t.streak || 0,
      streak: serverInfo.effectiveStreak,
      prevLastCompleted: t.lastCompleted || null,
      lastCompleted: todayKey
    } : t);

    return {
      tasks: updatedTasks,
      approvals: FieldValue.arrayUnion({
        ...newApproval,
        points: serverInfo.earned,
        wasConsecutive: serverInfo.activeStreak > 0
      }),
      logs: prependLogs(data.logs || [], [{ ...completedLog, points: serverInfo.earned }])
    };
  }, "Complete task transaction failed:");
}

function buildApprovalResult(app, approved, membersList, tasksList, actionIso, ids) {
  const targetTaskId = app.taskId ?? app.choreId;
  const task = tasksList.find(t => t.id === targetTaskId);
  const member = membersList.find(m => m.id === app.memberId);
  const memberName = member ? member.name : app.memberName;
  const taskTitle = task ? task.name : (app.taskName || app.choreName || 'Task');
  const prizeName = (task && task.prize) ? task.prize : 'Prize';

  let unlockedAward = null;
  let streakLogEntry = null;

  const updatedMembers = approved
    ? membersList.map(m => m.id === app.memberId ? { ...m, points: (Number(m.points) || 0) + (Number(app.points) || 0) } : m)
    : membersList;

  const updatedTasks = tasksList.map(t => {
    if (t.id !== targetTaskId) return t;
    if (!approved) {
      return {
        ...t,
        lastCompleted: t.prevLastCompleted || null,
        streak: t.prevStreak !== undefined ? t.prevStreak : (t.streak || 0)
      };
    }

    let nextGoalStreak = app.wasConsecutive ? ((t.goalStreak || 0) + 1) : 1;
    if (t.goal > 0 && nextGoalStreak >= t.goal) {
      const resolvedPrize = t.prize || prizeName;
      unlockedAward = {
        id: ids.awardId,
        timestamp: actionIso,
        memberId: app.memberId,
        memberName,
        taskId: t.id,
        taskName: taskTitle,
        streakDays: t.goal,
        prize: resolvedPrize,
        claimed: false
      };
      streakLogEntry = {
        id: ids.streakLogId,
        timestamp: actionIso,
        memberId: app.memberId,
        memberName,
        type: 'prize',
        label: 'Streak Unlocked',
        details: `${taskTitle} (${t.goal}d) -> ${resolvedPrize}`,
        points: 0
      };
      nextGoalStreak = 0;
    }

    return { ...t, goalStreak: nextGoalStreak };
  });

  const decisionLog = {
    id: ids.decisionLogId,
    timestamp: actionIso,
    memberId: app.memberId,
    memberName: app.memberName,
    type: approved ? 'approved' : 'rejected',
    label: approved ? 'Admin Approved' : 'Admin Rejected',
    details: app.taskName || app.choreName || 'Task',
    points: approved ? app.points : 0
  };

  return { updatedMembers, updatedTasks, unlockedAward, streakLogEntry, decisionLog, memberName, taskTitle, prizeName, goalDays: task?.goal || 0 };
}

function handleApproval(appId, approved) {
  requireAuthUser();
  const appIndex = state.approvals.findIndex(a => a.id === appId);
  if (appIndex === -1) return;
  const app = state.approvals[appIndex];
  const actionIso = new Date().toISOString();
  const baseStamp = Date.now() + Math.floor(Math.random() * 10000);
  const ids = {
    awardId: baseStamp + 5,
    streakLogId: baseStamp + 6,
    decisionLogId: baseStamp + 2
  };

  const localResult = buildApprovalResult(app, approved, state.members, state.tasks, actionIso, ids);
  state.members = localResult.updatedMembers;
  state.tasks = localResult.updatedTasks;
  state.approvals.splice(appIndex, 1);

  const newLogs = localResult.streakLogEntry
    ? [localResult.streakLogEntry, localResult.decisionLog]
    : [localResult.decisionLog];
  state.logs = prependLogs(state.logs, newLogs);
  state.streakAwards = prependAwards(state.streakAwards, localResult.unlockedAward);

  if (localResult.unlockedAward) {
    alert(`🎉 ${localResult.memberName} completed "${localResult.taskTitle}" ${localResult.goalDays} days in a row and unlocked: ${localResult.prizeName}!`);
  }

  runHouseholdMutation((_tx, data) => {
    const serverApprovals = data.approvals || [];
    const serverApp = serverApprovals.find(a => a.id === appId);
    if (!serverApp) return null;

    const srvResult = buildApprovalResult(serverApp, approved, data.members || [], data.tasks || [], actionIso, ids);
    const srvLogs = srvResult.streakLogEntry
      ? [srvResult.streakLogEntry, srvResult.decisionLog]
      : [srvResult.decisionLog];

    return {
      members: srvResult.updatedMembers,
      tasks: srvResult.updatedTasks,
      approvals: FieldValue.arrayRemove(serverApp),
      logs: prependLogs(data.logs || [], srvLogs),
      streakAwards: prependAwards(data.streakAwards || [], srvResult.unlockedAward)
    };
  }, "Approval transaction failed:");
}

/* -------------------------------------------------------------------------
   SETTINGS, BACKUP & RESTORE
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

function toggleCalendarVisibility() {
  state.showCalendar = document.getElementById('show-calendar-toggle').checked;
  updateFields({ showCalendar: state.showCalendar });
}

function updateAdminCredentials() {
  const newUser = document.getElementById('change-admin-user-input').value.trim();
  const newPass = document.getElementById('change-pass-input').value.trim();
  if (!newUser && !newPass) return alert("Enter a new username or password.");
  const patch = {};
  if (newUser) { state.adminUsername = newUser; patch.adminUsername = newUser; }
  if (newPass) { state.adminPasscode = newPass; patch.adminPasscode = newPass; }
  document.getElementById('change-pass-input').value = '';
  updateFields(patch);
  alert("Admin login credentials updated!");
}

function exportData() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `family-hub-backup-${getLocalDateKey()}.json`;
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
    } catch (_err) {
      alert("Invalid backup file.");
    }
  };
  reader.readAsText(file);
}

function nuclearReset() {
  requireAuthUser();
  if (confirm("This will wipe all members, task lists, and points. Continue?")) {
    localStorage.clear();
    sessionStorage.clear();
    stopHouseholdListener();
    familyDocRef.delete().then(() => location.reload());
  }
}