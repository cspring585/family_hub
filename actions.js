function appendLog(logList, entry) {
  const nextLogs = Array.isArray(logList) ? [...logList] : [];
  nextLogs.unshift({
    id: Date.now() + Math.floor(Math.random() * 1000),
    timestamp: new Date().toISOString(),
    ...entry
  });
  return nextLogs.slice(0, 200);
}

function clearActivityLog() {
  requireAuthUser();
  if (!confirm("Clear the entire Activity Log?")) return;
  runHouseholdMutation(() => ({ logs: [] }), "Failed to clear activity log:");
}

function getNextSortOrderForGroup(tasksList, assigneeId, taskType) {
  const normalizedType = normalizeTaskCategory(taskType);
  const matching = (tasksList || []).filter(t =>
    String(t.assigneeId) === String(assigneeId) && normalizeTaskCategory(t) === normalizedType
  );
  if (matching.length === 0) return 1;
  return Math.max(...matching.map((t, idx) => getTaskSortOrder(t, idx + 1))) + 1;
}

function moveTaskOrder(taskId, direction) {
  requireAuthUser();
  const currentTask = state.tasks.find(t => t.id === taskId);
  if (!currentTask) return;

  const targetType = normalizeTaskCategory(currentTask);
  const groupTasks = sortTasksByOrder(
    state.tasks.filter(t => String(t.assigneeId) === String(currentTask.assigneeId) && normalizeTaskCategory(t) === targetType)
  );
  const idx = groupTasks.findIndex(t => t.id === taskId);
  const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (idx < 0 || swapIdx < 0 || swapIdx >= groupTasks.length) return;

  const otherTask = groupTasks[swapIdx];
  const currentOrder = getTaskSortOrder(currentTask, idx + 1);
  const otherOrder = getTaskSortOrder(otherTask, swapIdx + 1);
  const nextCurrentOrder = currentOrder === otherOrder ? swapIdx + 1 : otherOrder;
  const nextOtherOrder = currentOrder === otherOrder ? idx + 1 : currentOrder;

  state.tasks = state.tasks.map(t => {
    if (t.id === currentTask.id) return { ...t, sortOrder: nextCurrentOrder };
    if (t.id === otherTask.id) return { ...t, sortOrder: nextOtherOrder };
    return t;
  });

  runHouseholdMutation((tx, latest) => {
    const latestTasks = Array.isArray(latest.tasks) ? latest.tasks : [];
    const lCurrent = latestTasks.find(t => t.id === taskId);
    if (!lCurrent) return null;
    const lType = normalizeTaskCategory(lCurrent);
    const lGroup = sortTasksByOrder(
      latestTasks.filter(t => String(t.assigneeId) === String(lCurrent.assigneeId) && normalizeTaskCategory(t) === lType)
    );
    const lIdx = lGroup.findIndex(t => t.id === taskId);
    const lSwapIdx = direction === 'up' ? lIdx - 1 : lIdx + 1;
    if (lIdx < 0 || lSwapIdx < 0 || lSwapIdx >= lGroup.length) return null;
    const lOther = lGroup[lSwapIdx];
    const ordA = getTaskSortOrder(lCurrent, lIdx + 1);
    const ordB = getTaskSortOrder(lOther, lSwapIdx + 1);
    const newOrdA = ordA === ordB ? lSwapIdx + 1 : ordB;
    const newOrdB = ordA === ordB ? lIdx + 1 : ordA;

    const updatedTasks = latestTasks.map(t => {
      if (t.id === lCurrent.id) return { ...t, sortOrder: newOrdA };
      if (t.id === lOther.id) return { ...t, sortOrder: newOrdB };
      return t;
    });
    return { tasks: updatedTasks };
  }, "Failed to reorder task:");
}

function toggleTask(taskId) {
  requireAuthUser();
  const task = state.tasks.find(t => t.id === taskId);
  if (!task) return;
  const member = state.members.find(m => m.id === task.assigneeId);
  const today = getLocalDateKey();
  const isAlreadyDoneToday = task.lastCompleted === today;
  const isAlreadyPending = state.approvals.some(a => a.taskId === taskId);

  if (isAlreadyDoneToday || isAlreadyPending) return;

  if (member && member.role === 'adult') {
    const { earned, effectiveStreak } = getStreakAndRewardInfo(task);
    const goal = Number(task.goal) || 0;
    const nextStreak = normalizeTaskCategory(task) === 'as-needed' ? (task.streak || 0) : effectiveStreak;
    const goalReached = goal > 0 && nextStreak >= goal;

    task.lastCompleted = today;
    task.streak = nextStreak;
    if (goalReached) {
      task.streak = 0;
      task.lastCompleted = null;
    }

    state.logs = appendLog(state.logs, {
      memberName: member.name,
      role: member.role,
      type: 'completion',
      taskName: task.name,
      pointsDelta: earned,
      unit: currencyMap[member.role] || '',
      prize: goalReached ? (task.prize || 'Streak Prize') : ''
    });

    if (goalReached) {
      state.streakAwards = [
        {
          id: Date.now() + Math.floor(Math.random() * 1000),
          timestamp: new Date().toISOString(),
          memberId: member.id,
          memberName: member.name,
          taskId: task.id,
          taskName: task.name,
          streakCount: goal,
          prize: task.prize || 'Streak Prize',
          claimed: false
        },
        ...(state.streakAwards || [])
      ].slice(0, 200);
    }

    showToast(member.role);

    runHouseholdMutation((tx, latest) => {
      const latestTasks = Array.isArray(latest.tasks) ? [...latest.tasks] : [];
      const idx = latestTasks.findIndex(t => t.id === taskId);
      if (idx === -1) return null;
      const lTask = latestTasks[idx];
      const lToday = getLocalDateKey();
      if (lTask.lastCompleted === lToday) return null;

      const info = getStreakAndRewardInfo(lTask);
      const lGoal = Number(lTask.goal) || 0;
      const lNextStreak = normalizeTaskCategory(lTask) === 'as-needed' ? (lTask.streak || 0) : info.effectiveStreak;
      const lGoalReached = lGoal > 0 && lNextStreak >= lGoal;

      latestTasks[idx] = {
        ...lTask,
        lastCompleted: lGoalReached ? null : lToday,
        streak: lGoalReached ? 0 : lNextStreak
      };

      const nextLogs = appendLog(latest.logs, {
        memberName: member.name,
        role: member.role,
        type: 'completion',
        taskName: lTask.name,
        pointsDelta: info.earned,
        unit: currencyMap[member.role] || '',
        prize: lGoalReached ? (lTask.prize || 'Streak Prize') : ''
      });

      const patch = { tasks: latestTasks, logs: nextLogs };
      if (lGoalReached) {
        patch.streakAwards = [
          {
            id: Date.now() + Math.floor(Math.random() * 1000),
            timestamp: new Date().toISOString(),
            memberId: member.id,
            memberName: member.name,
            taskId: lTask.id,
            taskName: lTask.name,
            streakCount: lGoal,
            prize: lTask.prize || 'Streak Prize',
            claimed: false
          },
          ...(latest.streakAwards || [])
        ].slice(0, 200);
      }
      return patch;
    }, "Failed to complete adult task:");
    return;
  }

  const { earned } = getStreakAndRewardInfo(task);
  const newApproval = {
    id: Date.now() + Math.floor(Math.random() * 1000),
    memberId: member ? member.id : null,
    memberName: member ? member.name : 'Unknown',
    role: member ? member.role : 'kid',
    taskId: task.id,
    taskName: task.name,
    points: earned,
    submittedAt: new Date().toISOString()
  };
  state.approvals.push(newApproval);
  showToast(member ? member.role : 'kid', "Sent for approval! ⏳");

  runHouseholdMutation((tx, latest) => {
    const latestApprovals = Array.isArray(latest.approvals) ? latest.approvals : [];
    const lToday = getLocalDateKey();
    const lTask = (latest.tasks || []).find(t => t.id === taskId);
    if (lTask && lTask.lastCompleted === lToday) return null;
    if (latestApprovals.some(a => a.taskId === taskId)) return null;
    return { approvals: [...latestApprovals, newApproval] };
  }, "Failed to submit task for approval:");
}

function buildApprovalResult(latestData, approvalId) {
  const latestApprovals = Array.isArray(latestData.approvals) ? latestData.approvals : [];
  const approval = latestApprovals.find(a => a.id === approvalId);
  if (!approval) return null;

  const latestMembers = Array.isArray(latestData.members) ? [...latestData.members] : [];
  const latestTasks = Array.isArray(latestData.tasks) ? [...latestData.tasks] : [];
  const memberIdx = latestMembers.findIndex(m => m.id === approval.memberId);
  const taskIdx = latestTasks.findIndex(t => t.id === approval.taskId);

  const member = memberIdx !== -1 ? latestMembers[memberIdx] : null;
  const task = taskIdx !== -1 ? latestTasks[taskIdx] : null;
  const pts = Number(approval.points) || 0;
  const today = getLocalDateKey();

  if (member) {
    latestMembers[memberIdx] = {
      ...member,
      points: (Number(member.points) || 0) + pts
    };
  }

  let goalReached = false;
  let goal = 0;
  let prizeName = '';
  let nextStreak = 0;

  if (task) {
    const info = getStreakAndRewardInfo(task);
    goal = Number(task.goal) || 0;
    prizeName = task.prize || 'Streak Prize';
    nextStreak = normalizeTaskCategory(task) === 'as-needed' ? (task.streak || 0) : info.effectiveStreak;
    goalReached = goal > 0 && nextStreak >= goal;

    latestTasks[taskIdx] = {
      ...task,
      lastCompleted: goalReached ? null : today,
      streak: goalReached ? 0 : nextStreak
    };
  }

  const nextApprovals = latestApprovals.filter(a => a.id !== approvalId);
  let nextLogs = appendLog(latestData.logs, {
    memberName: member ? member.name : approval.memberName,
    role: member ? member.role : (approval.role || 'kid'),
    type: 'approval',
    taskName: task ? task.name : approval.taskName,
    pointsDelta: pts,
    unit: currencyMap[(member && member.role) || approval.role] || ''
  });

  let nextStreakAwards = Array.isArray(latestData.streakAwards) ? [...latestData.streakAwards] : [];
  if (goalReached && task) {
    const memberName = member ? member.name : approval.memberName;
    const role = member ? member.role : (approval.role || 'kid');
    nextLogs = appendLog(nextLogs, {
      memberName,
      role,
      type: 'prize',
      taskName: task.name,
      pointsDelta: 0,
      unit: currencyMap[role] || '',
      prize: prizeName
    });
    nextStreakAwards = [
      {
        id: Date.now() + Math.floor(Math.random() * 1000),
        timestamp: new Date().toISOString(),
        memberId: member ? member.id : approval.memberId,
        memberName,
        taskId: task.id,
        taskName: task.name,
        streakCount: goal,
        prize: prizeName,
        claimed: false
      },
      ...nextStreakAwards
    ].slice(0, 200);
  }

  return {
    approval,
    member,
    task,
    pts,
    goalReached,
    goal,
    prizeName,
    patch: {
      members: latestMembers,
      tasks: latestTasks,
      approvals: nextApprovals,
      logs: nextLogs,
      streakAwards: nextStreakAwards
    }
  };
}

function handleApproval(approvalId, approved) {
  requireAuthUser();
  const targetApproval = state.approvals.find(a => a.id === approvalId);
  if (!targetApproval) return;

  if (!approved) {
    state.approvals = state.approvals.filter(a => a.id !== approvalId);
    runHouseholdMutation((tx, latest) => {
      const latestApprovals = Array.isArray(latest.approvals) ? latest.approvals : [];
      return { approvals: latestApprovals.filter(a => a.id !== approvalId) };
    }, "Failed to deny approval:");
    return;
  }

  const preview = buildApprovalResult(state, approvalId);
  if (preview) {
    state.members = preview.patch.members;
    state.tasks = preview.patch.tasks;
    state.approvals = preview.patch.approvals;
    state.logs = preview.patch.logs;
    state.streakAwards = preview.patch.streakAwards;
    if (preview.goalReached) {
      showToast('kid', `🎉 Streak goal reached! Prize: ${preview.prizeName}`);
    }
  }

  runHouseholdMutation((tx, latest) => {
    const result = buildApprovalResult(latest, approvalId);
    return result ? result.patch : null;
  }, "Failed to approve task:");
}

function giveBonusPoints() {
  requireAuthUser();
  const memberId = Number(document.getElementById('bonus-member-select').value);
  const delta = parseInt(document.getElementById('bonus-points-input').value, 10);
  const reason = document.getElementById('bonus-reason-input').value.trim();

  if (!memberId) return alert("Please select a member.");
  if (Number.isNaN(delta) || delta === 0) return alert("Please enter a non-zero point amount.");

  const member = state.members.find(m => m.id === memberId);
  if (!member) return;

  const logLabel = reason ? `Bonus: ${reason}` : (delta > 0 ? "Bonus Points" : "Point Adjustment");
  member.points = (Number(member.points) || 0) + delta;
  state.logs = appendLog(state.logs, {
    memberName: member.name,
    role: member.role,
    type: 'bonus',
    taskName: logLabel,
    pointsDelta: delta,
    unit: currencyMap[member.role] || ''
  });

  document.getElementById('bonus-points-input').value = '';
  document.getElementById('bonus-reason-input').value = '';
  showToast(member.role, delta > 0 ? `Added +${delta}! ⭐` : `Adjusted ${delta}`);

  runHouseholdMutation((tx, latest) => {
    const latestMembers = Array.isArray(latest.members) ? [...latest.members] : [];
    const idx = latestMembers.findIndex(m => m.id === memberId);
    if (idx === -1) return null;
    const lMember = latestMembers[idx];
    latestMembers[idx] = {
      ...lMember,
      points: (Number(lMember.points) || 0) + delta
    };
    const nextLogs = appendLog(latest.logs, {
      memberName: lMember.name,
      role: lMember.role,
      type: 'bonus',
      taskName: logLabel,
      pointsDelta: delta,
      unit: currencyMap[lMember.role] || ''
    });
    return { members: latestMembers, logs: nextLogs };
  }, "Failed to apply bonus points:");
}

function toggleStreakAwardFilter() {
  showOnlyUnclaimedAwards = !showOnlyUnclaimedAwards;
  lastStreakAwardsSignature = '';
  renderStreakAwardsSection();
}

function toggleStreakAwardClaimed(awardId) {
  requireAuthUser();
  const target = (state.streakAwards || []).find(a => a.id === awardId);
  if (!target) return;
  const nextClaimed = !target.claimed;

  state.streakAwards = (state.streakAwards || []).map(a =>
    a.id === awardId ? { ...a, claimed: nextClaimed } : a
  );
  lastStreakAwardsSignature = '';

  runHouseholdMutation((tx, latest) => {
    const awards = Array.isArray(latest.streakAwards) ? latest.streakAwards : [];
    return {
      streakAwards: awards.map(a => a.id === awardId ? { ...a, claimed: nextClaimed } : a)
    };
  }, "Failed to update streak award status:");
}

function clearAllPoints() {
  requireAuthUser();
  if (!confirm("Reset ALL family members' point balances to 0?")) return;
  state.members.forEach(m => m.points = 0);
  state.logs = appendLog(state.logs, {
    memberName: 'All Members',
    role: 'adult',
    type: 'reset',
    taskName: 'Reset All Point Balances',
    pointsDelta: 0,
    unit: ''
  });
  runHouseholdMutation((tx, latest) => {
    const latestMembers = (latest.members || []).map(m => ({ ...m, points: 0 }));
    const nextLogs = appendLog(latest.logs, {
      memberName: 'All Members',
      role: 'adult',
      type: 'reset',
      taskName: 'Reset All Point Balances',
      pointsDelta: 0,
      unit: ''
    });
    return { members: latestMembers, logs: nextLogs };
  }, "Failed to reset all points:");
}

function addMember() {
  requireAuthUser();
  const name = document.getElementById('m-name').value.trim();
  const role = document.getElementById('m-role').value;
  const color = document.getElementById('m-color').value;
  if (!name) return alert("Please enter a name");
  const newMember = { id: Date.now() + Math.floor(Math.random() * 1000), name, role, color, points: 0 };
  state.members.push(newMember);
  document.getElementById('m-name').value = '';
  runHouseholdMutation((tx, latest) => {
    const latestMembers = Array.isArray(latest.members) ? latest.members : [];
    return { members: [...latestMembers, newMember] };
  }, "Failed to add member:");
}

function openEditMember(id) {
  requireAuthUser();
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
  const m = state.members.find(x => x.id === editId);
  if (!m) return;
  const updated = {
    name: document.getElementById('edit-m-name').value.trim() || m.name,
    role: document.getElementById('edit-m-role').value,
    points: parseInt(document.getElementById('edit-m-points').value, 10) || 0,
    color: document.getElementById('edit-m-color').value
  };
  Object.assign(m, updated);
  closeModals();
  runHouseholdMutation((tx, latest) => {
    const latestMembers = (latest.members || []).map(item =>
      item.id === editId ? { ...item, ...updated } : item
    );
    return { members: latestMembers };
  }, "Failed to update member:");
}

function deleteMember(id) {
  requireAuthUser();
  if (!confirm("Delete this member?")) return;
  state.members = state.members.filter(x => x.id !== id);
  if (selectedMemberId === id) selectedMemberId = null;
  runHouseholdMutation((tx, latest) => {
    const latestMembers = (latest.members || []).filter(x => x.id !== id);
    return { members: latestMembers };
  }, "Failed to delete member:");
}

function addTask() {
  requireAuthUser();
  const name = document.getElementById('t-name').value.trim();
  const taskType = normalizeTaskCategory(document.getElementById('t-type-category').value);
  const checkedBoxes = [...document.querySelectorAll('#t-assignee-list input[type="checkbox"]:checked')];
  const assigneeIds = checkedBoxes.map(cb => Number(cb.value));
  const goal = parseInt(document.getElementById('t-goal').value, 10) || 0;
  const prize = document.getElementById('t-prize').value.trim();
  const type = document.getElementById('t-type').value;
  const points = parseInt(document.getElementById('t-points').value, 10) || 0;
  const min = parseInt(document.getElementById('t-min').value, 10) || 2;
  const max = parseInt(document.getElementById('t-max').value, 10) || 10;
  const desc = document.getElementById('t-desc').value.trim();

  if (!name) return alert("Please enter a task name");
  if (assigneeIds.length === 0) return alert("Please select at least one user");

  const createdTasks = [];
  const baseId = Date.now();
  const workingTasks = [...state.tasks];

  assigneeIds.forEach((assigneeId, idx) => {
    const sortOrder = getNextSortOrderForGroup(workingTasks, assigneeId, taskType);
    const newTask = {
      id: baseId + idx + Math.floor(Math.random() * 100),
      name,
      taskType,
      sortOrder,
      assigneeId,
      goal,
      prize,
      type,
      points,
      dynamic: { min, max },
      desc,
      streak: 0,
      lastCompleted: null
    };
    workingTasks.push(newTask);
    createdTasks.push(newTask);
  });

  state.tasks = workingTasks;
  document.getElementById('t-name').value = '';
  document.getElementById('t-desc').value = '';
  document.getElementById('t-prize').value = '';
  document.getElementById('t-goal').value = '0';

  runHouseholdMutation((tx, latest) => {
    const latestTasks = Array.isArray(latest.tasks) ? [...latest.tasks] : [];
    assigneeIds.forEach((assigneeId, idx) => {
      const sortOrder = getNextSortOrderForGroup(latestTasks, assigneeId, taskType);
      latestTasks.push({
        ...createdTasks[idx],
        sortOrder
      });
    });
    return { tasks: latestTasks };
  }, "Failed to add task:");
}

function openEditTask(id) {
  requireAuthUser();
  const t = state.tasks.find(x => x.id === id);
  if (!t) return;
  editId = id;
  document.getElementById('edit-t-name').value = t.name;
  document.getElementById('edit-t-type-category').value = normalizeTaskCategory(t);
  const assigneeSelect = document.getElementById('edit-t-assignee');
  assigneeSelect.innerHTML = state.members.map(m => `<option value="${m.id}">${m.name}</option>`).join('');
  assigneeSelect.value = t.assigneeId;
  document.getElementById('edit-t-goal').value = t.goal || 0;
  document.getElementById('edit-t-prize').value = t.prize || '';
  document.getElementById('edit-t-type').value = t.type;
  document.getElementById('edit-t-points').value = t.points;
  document.getElementById('edit-t-min').value = t.dynamic ? t.dynamic.min : 2;
  document.getElementById('edit-t-max').value = t.dynamic ? t.dynamic.max : 10;
  document.getElementById('edit-t-desc').value = t.desc || '';
  togglePointForm('edit-t-type', 'edit-t-static', 'edit-t-dynamic');
  document.getElementById('edit-task-modal').style.display = 'flex';
}

function submitTaskEdit() {
  requireAuthUser();
  const t = state.tasks.find(x => x.id === editId);
  if (!t) return;
  const nextTaskType = normalizeTaskCategory(document.getElementById('edit-t-type-category').value);
  const nextAssigneeId = Number(document.getElementById('edit-t-assignee').value);
  const groupChanged = normalizeTaskCategory(t) !== nextTaskType || String(t.assigneeId) !== String(nextAssigneeId);
  const nextSortOrder = groupChanged
    ? getNextSortOrderForGroup(state.tasks.filter(item => item.id !== editId), nextAssigneeId, nextTaskType)
    : getTaskSortOrder(t, 1);

  const updated = {
    name: document.getElementById('edit-t-name').value.trim() || t.name,
    taskType: nextTaskType,
    assigneeId: nextAssigneeId,
    sortOrder: nextSortOrder,
    goal: parseInt(document.getElementById('edit-t-goal').value, 10) || 0,
    prize: document.getElementById('edit-t-prize').value.trim(),
    type: document.getElementById('edit-t-type').value,
    points: parseInt(document.getElementById('edit-t-points').value, 10) || 0,
    dynamic: {
      min: parseInt(document.getElementById('edit-t-min').value, 10) || 2,
      max: parseInt(document.getElementById('edit-t-max').value, 10) || 10
    },
    desc: document.getElementById('edit-t-desc').value.trim()
  };
  Object.assign(t, updated);
  closeModals();
  runHouseholdMutation((tx, latest) => {
    const latestTasks = (latest.tasks || []).map(item => {
      if (item.id !== editId) return item;
      const lGroupChanged = normalizeTaskCategory(item) !== nextTaskType || String(item.assigneeId) !== String(nextAssigneeId);
      const lSortOrder = lGroupChanged
        ? getNextSortOrderForGroup((latest.tasks || []).filter(other => other.id !== editId), nextAssigneeId, nextTaskType)
        : getTaskSortOrder(item, nextSortOrder);
      return { ...item, ...updated, sortOrder: lSortOrder };
    });
    return { tasks: latestTasks };
  }, "Failed to update task:");
}

function deleteTask(id) {
  requireAuthUser();
  if (!confirm("Delete this task?")) return;
  state.tasks = state.tasks.filter(x => x.id !== id);
  runHouseholdMutation((tx, latest) => {
    const latestTasks = (latest.tasks || []).filter(x => x.id !== id);
    return { tasks: latestTasks };
  }, "Failed to delete task:");
}

function resetAllTaskChecks() {
  requireAuthUser();
  if (!confirm("Reset today's completion checkmarks across ALL tasks so they can be checked off again?")) return;
  const today = getLocalDateKey();
  state.tasks.forEach(t => {
    if (t.lastCompleted === today) {
      t.lastCompleted = null;
    }
  });
  state.approvals = [];
  state.logs = appendLog(state.logs, {
    memberName: 'All Members',
    role: 'adult',
    type: 'reset',
    taskName: 'Reset Daily Completion Checkmarks',
    pointsDelta: 0,
    unit: ''
  });
  runHouseholdMutation((tx, latest) => {
    const lToday = getLocalDateKey();
    const latestTasks = (latest.tasks || []).map(t =>
      t.lastCompleted === lToday ? { ...t, lastCompleted: null } : t
    );
    const nextLogs = appendLog(latest.logs, {
      memberName: 'All Members',
      role: 'adult',
      type: 'reset',
      taskName: 'Reset Daily Completion Checkmarks',
      pointsDelta: 0,
      unit: ''
    });
    return { tasks: latestTasks, approvals: [], logs: nextLogs };
  }, "Failed to reset daily task checks:");
}

function resetAllTaskGoals() {
  requireAuthUser();
  if (!confirm("Reset streak counts and completion dates across ALL tasks?")) return;
  state.tasks.forEach(t => {
    t.streak = 0;
    t.lastCompleted = null;
  });
  state.approvals = [];
  state.logs = appendLog(state.logs, {
    memberName: 'All Members',
    role: 'adult',
    type: 'reset',
    taskName: 'Reset All Streak Progress',
    pointsDelta: 0,
    unit: ''
  });
  runHouseholdMutation((tx, latest) => {
    const latestTasks = (latest.tasks || []).map(t => ({ ...t, streak: 0, lastCompleted: null }));
    const nextLogs = appendLog(latest.logs, {
      memberName: 'All Members',
      role: 'adult',
      type: 'reset',
      taskName: 'Reset All Streak Progress',
      pointsDelta: 0,
      unit: ''
    });
    return { tasks: latestTasks, approvals: [], logs: nextLogs };
  }, "Failed to reset streak goals:");
}

function saveFamilyName() {
  requireAuthUser();
  state.familyName = document.getElementById('family-name-input').value.trim();
  updateFields({ familyName: state.familyName });
  alert("Hub name updated!");
}

function saveCalendarUrl() {
  requireAuthUser();
  state.calendarUrl = document.getElementById('cal-url-input').value.trim();
  updateFields({ calendarUrl: state.calendarUrl });
  alert("Calendar URL updated!");
}

function toggleCalendarVisibility() {
  requireAuthUser();
  state.showCalendar = document.getElementById('show-calendar-toggle').checked;
  updateFields({ showCalendar: state.showCalendar });
}

function updateAdminCredentials() {
  requireAuthUser();
  const nextUser = document.getElementById('change-admin-user-input').value.trim();
  const nextPass = document.getElementById('change-pass-input').value.trim();
  if (!nextUser) return alert("Admin username cannot be empty.");
  if (!nextPass) return alert("Admin password cannot be empty.");
  state.adminUsername = nextUser;
  state.adminPasscode = nextPass;
  document.getElementById('change-pass-input').value = '';
  updateFields({ adminUsername: state.adminUsername, adminPasscode: state.adminPasscode });
  alert("Admin credentials updated!");
}

function exportData() {
  const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(state, null, 2));
  const dl = document.createElement('a');
  dl.setAttribute("href", dataStr);
  dl.setAttribute("download", "family_hub_backup.json");
  document.body.appendChild(dl);
  dl.click();
  dl.remove();
}

function importData(event) {
  requireAuthUser();
  const file = event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function(e) {
    try {
      const imported = JSON.parse(e.target.result);
      if (imported && Array.isArray(imported.members) && Array.isArray(imported.tasks)) {
        state = migrateLegacyFields({ ...state, ...imported });
        saveFullDocument();
        alert("Hub data restored successfully!");
      } else {
        alert("Invalid backup file format.");
      }
    } catch (err) {
      alert("Error reading JSON file.");
    }
  };
  reader.readAsText(file);
}

function nuclearReset() {
  requireAuthUser();
  if (!confirm("WARNING: This will erase ALL family members, tasks, points, logs, and settings from this browser AND Firebase! Continue?")) return;
  if (!confirm("Are you 100% sure? This cannot be undone.")) return;

  const freshState = {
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

  localStorage.removeItem('familyHubData');
  state = freshState;
  saveFullDocument();
  alert("System reset complete.");
}
