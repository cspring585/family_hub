/* -------------------------------------------------------------------------
   PURE & SHARED DOMAIN LOGIC (BROWSER GLOBALS + NODE COMMONJS EXPORTS)
------------------------------------------------------------------------- */
const currencyMap = { kid: "tokens", teen: "minutes", adult: "" };

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeColor(color, fallback = '#0d9488') {
  return /^#[0-9a-fA-F]{6}$/.test(String(color || '')) ? color : fallback;
}

function normalizeCalendarUrl(rawUrl) {
  if (!rawUrl) return "";
  const trimmed = String(rawUrl).trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return "";
    parsed.searchParams.set('mode', 'AGENDA');
    return parsed.toString();
  } catch (err) {
    return "";
  }
}

function appendLog(logList, entry) {
  const authUser = typeof currentAuthUser !== 'undefined' ? currentAuthUser : null;
  const nextLogs = Array.isArray(logList) ? [...logList] : [];
  nextLogs.unshift({
    id: Date.now() + Math.floor(Math.random() * 1000),
    timestamp: new Date().toISOString(),
    actor: authUser?.displayName || authUser?.email || 'System',
    ...entry
  });
  return nextLogs.slice(0, 200);
}

function auditLogEntry(action, details = '') {
  return { memberName: 'Household', role: 'adult', type: 'audit', action, details, pointsDelta: 0, unit: '' };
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
    .filter(t => assigneeId === undefined ? true : t.assigneeId === assigneeId)
    .sort((a, b) => {
      const categoryOrder = (normalizeTaskCategory(a) === 'daily' ? 0 : 1) - (normalizeTaskCategory(b) === 'daily' ? 0 : 1);
      if (categoryOrder) return categoryOrder;
      const byName = String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' });
      return byName || (Number(a.id) || 0) - (Number(b.id) || 0);
    });
}

function getTaskCategoryGroups(tasks) {
  return ['daily', 'as-needed'].map(category => ({
    category, label: category === 'daily' ? 'Daily' : 'As Needed',
    tasks: tasks.filter(task => normalizeTaskCategory(task) === category)
  })).filter(group => group.tasks.length);
}

function renderDashboardTaskGroups(tasks, renderTask) {
  return getTaskCategoryGroups(tasks).map(group =>
    '<section style="margin-bottom:18px;"><h3 style="font-size:0.98rem; margin-bottom:10px; color:var(--text-muted);">' + group.label + '</h3><div class="member-task-grid">' + group.tasks.map(renderTask).join('') + '</div></section>'
  ).join('');
}

function migrateLegacyFields(data) {
  const migrated = { ...data };
  if (Array.isArray(migrated.chores) && (!Array.isArray(migrated.tasks) || migrated.tasks.length === 0)) {
    migrated.tasks = migrated.chores;
  }
  delete migrated.chores;
  delete migrated.choresVisible;
  delete migrated.tasksVisible;
  delete migrated.sitePassword;
  if (!Array.isArray(migrated.logs)) migrated.logs = [];
  if (!Array.isArray(migrated.streakAwards)) migrated.streakAwards = [];
  if (!migrated.taskTimers || typeof migrated.taskTimers !== 'object' || Array.isArray(migrated.taskTimers)) {
    migrated.taskTimers = {};
  }
  if (Array.isArray(migrated.tasks)) {
    migrated.tasks = migrated.tasks.map((t) => ({
      ...t,
      taskType: normalizeTaskCategory(t)
    }));
  }
  if (Array.isArray(migrated.approvals)) {
    migrated.approvals = migrated.approvals.map(({ choreId, choreName, ...rest }) => ({
      ...rest,
      taskId: rest.taskId ?? choreId,
      taskName: rest.taskName ?? choreName
    }));
  }
  return migrated;
}

function getYesterdayString(nowDate = new Date()) {
  const d = new Date(nowDate);
  d.setDate(d.getDate() - 1);
  return d.toDateString();
}

function getStreakAndRewardInfo(task, nowDate = new Date()) {
  const today = nowDate.toDateString();
  const yesterday = getYesterdayString(nowDate);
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

function getTaskTimersMap(doc = (typeof state !== 'undefined' ? state : {})) {
  return (doc && doc.taskTimers && typeof doc.taskTimers === 'object' && !Array.isArray(doc.taskTimers))
    ? doc.taskTimers
    : {};
}

function getTaskTimerEntry(taskId, doc = (typeof state !== 'undefined' ? state : {})) {
  return getTaskTimersMap(doc)[String(taskId)] || null;
}

function getTaskTimerElapsedMs(taskId, now = Date.now(), doc = (typeof state !== 'undefined' ? state : {})) {
  const entry = getTaskTimerEntry(taskId, doc);
  if (!entry) return 0;
  const base = Number(entry.accumulatedMs) || 0;
  if (entry.status === 'running' && entry.startedAt) {
    return Math.max(0, base + (now - Number(entry.startedAt)));
  }
  return Math.max(0, base);
}

function formatClockDuration(totalSeconds) {
  const secs = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hrs = Math.floor(secs / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  const remSecs = secs % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(remSecs).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
}

function formatDurationSummary(totalSeconds) {
  const secs = Math.max(0, Math.round(Number(totalSeconds) || 0));
  const mins = Math.floor(secs / 60);
  const remSecs = secs % 60;
  if (mins === 0) return `${remSecs}s`;
  return remSecs > 0 ? `${mins}m ${remSecs}s` : `${mins}m`;
}

function buildTaskCompletionPatch(doc, {
  taskId,
  useTimer = false,
  nowMs = Date.now(),
  approvalId = nowMs + Math.floor(Math.random() * 10000),
  wrapNewApproval = null
} = {}) {
  const safeDoc = doc || {};
  const tasks = safeDoc.tasks || [];
  const members = safeDoc.members || [];
  const task = tasks.find(t => t.id === taskId);
  if (!task) return null;
  const member = members.find(m => m.id === task.assigneeId);
  if (!member) return null;

  const nowDate = new Date(nowMs);
  const today = nowDate.toDateString();
  const completionTimestamp = nowDate.toISOString();

  const alreadyPending = (safeDoc.approvals || []).some(
    a => a.taskId === taskId && a.memberId === member.id
  );
  if (task.lastCompleted === today || alreadyPending) return null;

  const nextTimers = { ...getTaskTimersMap(safeDoc) };
  const timerKey = String(taskId);
  const hasTimerEntry = Object.prototype.hasOwnProperty.call(nextTimers, timerKey);
  let validDurationSeconds = null;
  if (useTimer && hasTimerEntry) {
    validDurationSeconds = Math.max(1, Math.round(getTaskTimerElapsedMs(taskId, nowMs, safeDoc) / 1000));
  }
  if (hasTimerEntry) delete nextTimers[timerKey];
  const durationLabel = validDurationSeconds ? formatDurationSummary(validDurationSeconds) : null;

  const targetDurationMinutes = Math.max(0, Number(task.durationMinutes) || 0);
  const info = getStreakAndRewardInfo(task, nowDate);
  const isAdult = member.role === 'adult';
  const loggedTaskName = durationLabel
    ? `${task.name} (⏱ ${durationLabel}${targetDurationMinutes > 0 ? ` / ${targetDurationMinutes}m` : ''})`
    : task.name;

  let updatedLogs = appendLog(safeDoc.logs, {
    memberName: member.name,
    role: member.role,
    type: 'completion',
    taskName: loggedTaskName,
    pointsDelta: info.earned,
    unit: currencyMap[member.role] || ''
  });
  let updatedAwards = Array.isArray(safeDoc.streakAwards) ? [...safeDoc.streakAwards] : [];
  const unlockedPrizes = [];

  const updatedTasks = tasks.map(t => {
    if (t.id !== taskId) return t;
    let nextGoalStreak = t.goalStreak || 0;
    if (isAdult && info.isDaily && (Number(t.goal) || 0) > 0) {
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
            id: nowMs + Math.floor(Math.random() * 1000),
            timestamp: completionTimestamp,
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
        unlockedPrizes.push({
          memberName: member.name,
          taskName: t.name,
          goal: Number(t.goal),
          prizeLabel
        });
        nextGoalStreak = 0;
      }
    }
    return {
      ...t,
      prevStreak: t.streak || 0,
      streak: info.effectiveStreak,
      prevLastCompleted: (t.lastCompleted && t.lastCompleted !== today)
        ? t.lastCompleted
        : ((t.prevLastCompleted && t.prevLastCompleted !== today) ? t.prevLastCompleted : null),
      prevCompletedAt: t.completedAt || null,
      completedAt: completionTimestamp,
      lastCompleted: today,
      goalStreak: nextGoalStreak
    };
  });

  if (isAdult) {
    return {
      patch: {
        members: members.map(m =>
          m.id === member.id ? { ...m, points: (Number(m.points) || 0) + info.earned } : m
        ),
        tasks: updatedTasks,
        logs: updatedLogs,
        streakAwards: updatedAwards,
        ...(hasTimerEntry ? { taskTimers: nextTimers } : {})
      },
      toastRole: member.role,
      unlockedPrizes
    };
  }

  const newApproval = {
    id: approvalId,
    memberId: member.id,
    memberName: member.name,
    role: member.role,
    taskId: task.id,
    taskName: task.name,
    points: info.earned,
    completedAt: completionTimestamp,
    wasConsecutive: info.isDaily && info.activeStreak > 0,
    ...(targetDurationMinutes > 0 ? { targetDurationMinutes } : {}),
    ...(validDurationSeconds ? { durationSeconds: validDurationSeconds, durationLabel } : {})
  };
  return {
    patch: {
      tasks: updatedTasks,
      logs: updatedLogs,
      approvals: wrapNewApproval
        ? wrapNewApproval(newApproval, safeDoc.approvals || [])
        : [...(safeDoc.approvals || []), newApproval],
      ...(hasTimerEntry ? { taskTimers: nextTimers } : {})
    },
    toastRole: member.role,
    unlockedPrizes
  };
}

function buildApprovalDecisionPatch(doc, { appId, approved, nowMs = Date.now() } = {}) {
  const safeDoc = doc || {};
  const approvals = safeDoc.approvals || [];
  const app = approvals.find(a => String(a.id) === String(appId));
  if (!app) return null;

  const nowDate = new Date(nowMs);
  const today = nowDate.toDateString();
  const timestamp = nowDate.toISOString();
  const targetTaskId = app.taskId;
  let updatedMembers = safeDoc.members || [];
  let updatedTasks = safeDoc.tasks || [];
  let updatedLogs = Array.isArray(safeDoc.logs) ? [...safeDoc.logs] : [];
  let updatedAwards = Array.isArray(safeDoc.streakAwards) ? [...safeDoc.streakAwards] : [];
  const nextTimers = { ...getTaskTimersMap(safeDoc) };
  let timersChanged = false;
  const unlockedPrizes = [];

  if (approved) {
    const member = updatedMembers.find(m => String(m.id) === String(app.memberId));
    const task = updatedTasks.find(t => String(t.id) === String(targetTaskId));
    const mName = member ? member.name : app.memberName;
    const mRole = member ? member.role : (app.role || 'kid');

    updatedMembers = updatedMembers.map(m =>
      String(m.id) === String(app.memberId) ? { ...m, points: (Number(m.points) || 0) + (Number(app.points) || 0) } : m
    );
    updatedLogs = appendLog(updatedLogs, {
      memberName: mName,
      role: mRole,
      type: 'approval',
      taskName: task ? task.name : app.taskName,
      pointsDelta: Number(app.points) || 0,
      unit: currencyMap[mRole] || ''
    });

    updatedTasks = updatedTasks.map(t => {
      if (String(t.id) !== String(targetTaskId)) return t;
      const isDaily = normalizeTaskCategory(t) === 'daily';
      let nextGoalStreak = t.goalStreak || 0;
      if (isDaily) {
        nextGoalStreak = app.wasConsecutive ? ((t.goalStreak || 0) + 1) : 1;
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
              id: nowMs + Math.floor(Math.random() * 1000),
              timestamp,
              memberId: app.memberId,
              memberName: mName,
              taskId: t.id,
              taskName: t.name,
              streakCount: t.goal,
              prize: prizeLabel,
              claimed: false
            },
            ...updatedAwards
          ].slice(0, 200);
          unlockedPrizes.push({
            memberName: mName,
            taskName: t.name,
            goal: t.goal,
            prizeLabel
          });
          nextGoalStreak = 0;
        }
      }
      return { ...t, goalStreak: nextGoalStreak };
    });
  } else {
    const member = updatedMembers.find(m => String(m.id) === String(app.memberId));
    const task = updatedTasks.find(t => String(t.id) === String(targetTaskId));
    updatedLogs = appendLog(updatedLogs, auditLogEntry(
      'Task completion rejected',
      (member ? member.name : app.memberName) + ': ' + (task ? task.name : app.taskName)
    ));
    updatedTasks = updatedTasks.map(t => {
      if (String(t.id) !== String(targetTaskId)) return t;
      const restoredLastCompleted = (t.prevLastCompleted && t.prevLastCompleted !== today)
        ? t.prevLastCompleted
        : null;
      return {
        ...t,
        lastCompleted: restoredLastCompleted,
        completedAt: restoredLastCompleted ? (t.prevCompletedAt || null) : null,
        prevLastCompleted: null,
        prevCompletedAt: null,
        streak: t.prevStreak !== undefined ? t.prevStreak : (t.streak || 0)
      };
    });
    if (Object.prototype.hasOwnProperty.call(nextTimers, String(targetTaskId))) {
      delete nextTimers[String(targetTaskId)];
      timersChanged = true;
    }
  }

  return {
    patch: {
      members: updatedMembers,
      tasks: updatedTasks,
      logs: updatedLogs,
      streakAwards: updatedAwards,
      approvals: approvals.filter(a => String(a.id) !== String(appId)),
      ...(timersChanged ? { taskTimers: nextTimers } : {})
    },
    unlockedPrizes
  };
}

function getWeatherIcon(code) {
  const c = Number(code);
  if (c === 0) return '☀️';
  if (c === 1 || c === 2) return '⛅';
  if (c === 3) return '☁️';
  if (c === 45 || c === 48) return '🌫️';
  if ((c >= 51 && c <= 67) || (c >= 80 && c <= 82)) return '🌧️';
  if ((c >= 71 && c <= 77) || (c >= 85 && c <= 86)) return '❄️';
  if (c >= 95) return '⛈️';
  return '⛅';
}

function formatWeatherHour(isoHourStr) {
  if (!isoHourStr || typeof isoHourStr !== 'string') return '';
  const timePart = isoHourStr.split('T')[1];
  if (!timePart) return '';
  const hour24 = parseInt(timePart.split(':')[0], 10);
  if (Number.isNaN(hour24)) return '';
  if (hour24 === 0) return '12 AM';
  if (hour24 < 12) return `${hour24} AM`;
  if (hour24 === 12) return '12 PM';
  return `${hour24 - 12} PM`;
}

function summarizeDailyWeather(forecast, nowDate = new Date()) {
  const currentTemp = Math.round(Number(forecast?.current?.temperature_2m));
  const highTemp = Math.round(Number(forecast?.daily?.temperature_2m_max?.[0]));
  const lowTemp = Math.round(Number(forecast?.daily?.temperature_2m_min?.[0]));
  if (Number.isNaN(currentTemp) || Number.isNaN(highTemp) || Number.isNaN(lowTemp)) {
    return null;
  }

  const times = Array.isArray(forecast?.hourly?.time) ? forecast.hourly.time : [];
  const temps = Array.isArray(forecast?.hourly?.temperature_2m) ? forecast.hourly.temperature_2m : [];
  const codes = Array.isArray(forecast?.hourly?.weather_code) ? forecast.hourly.weather_code : [];
  const probs = Array.isArray(forecast?.hourly?.precipitation_probability) ? forecast.hourly.precipitation_probability : [];

  const pad2 = (n) => String(n).padStart(2, '0');
  const todayPrefix = `${nowDate.getFullYear()}-${pad2(nowDate.getMonth() + 1)}-${pad2(nowDate.getDate())}`;
  const currentHourKey = `${todayPrefix}T${pad2(nowDate.getHours())}:00`;

  let peakProb = -1;
  let peakTime = '';
  for (let i = 0; i < times.length && i < probs.length; i++) {
    const tStr = String(times[i] || '');
    if (!tStr.startsWith(todayPrefix)) continue;
    const p = Number(probs[i]) || 0;
    if (tStr >= currentHourKey && p > peakProb) {
      peakProb = p;
      peakTime = formatWeatherHour(tStr);
    }
  }
  if (peakProb < 0) {
    for (let i = 0; i < times.length && i < probs.length; i++) {
      const tStr = String(times[i] || '');
      if (!tStr.startsWith(todayPrefix)) continue;
      const p = Number(probs[i]) || 0;
      if (p > peakProb) {
        peakProb = p;
        peakTime = formatWeatherHour(tStr);
      }
    }
  }
  if (peakProb < 0) {
    peakProb = Math.round(Number(forecast?.daily?.precipitation_probability_max?.[0]) || 0);
  }

  const hourly = [];
  for (let i = 0; i < times.length && hourly.length < 12; i++) {
    const tStr = String(times[i] || '');
    if (!tStr || tStr < currentHourKey) continue;
    const hTemp = Math.round(Number(temps[i]));
    if (Number.isNaN(hTemp)) continue;
    hourly.push({
      time: formatWeatherHour(tStr),
      temp: hTemp,
      icon: getWeatherIcon(codes[i]),
      rainChance: Math.max(0, Math.min(100, Math.round(Number(probs[i]) || 0)))
    });
  }

  return {
    currentTemp,
    highTemp,
    lowTemp,
    icon: getWeatherIcon(forecast?.current?.weather_code),
    rainChance: Math.max(0, Math.min(100, Math.round(peakProb))),
    rainTime: peakTime,
    hourly
  };
}

function sanitizeBackupState(rawState) {
  const sanitized = { ...rawState };
  delete sanitized.adminPasscode;
  delete sanitized.sitePassword;
  delete sanitized.tasksVisible;
  delete sanitized.choresVisible;
  delete sanitized.chores;
  return sanitized;
}

function normalizeAutoLockMinutes(value, fallback = 5) {
  if (value === 0 || value === '0') return 0;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : fallback;
}

function validateBackupPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, error: 'Backup must be a JSON object.' };
  }
  if (!Array.isArray(payload.members)) {
    return { valid: false, error: 'Backup is missing a valid members list.' };
  }
  const hasValidMembers = payload.members.every(
    m => m && typeof m === 'object' && !Array.isArray(m) && m.id !== undefined && typeof m.name === 'string' && m.name.trim() !== ''
  );
  if (!hasValidMembers) {
    return { valid: false, error: 'One or more members in the backup are invalid.' };
  }
  const tasksList = Array.isArray(payload.tasks)
    ? payload.tasks
    : (Array.isArray(payload.chores) ? payload.chores : null);
  if (!tasksList) {
    return { valid: false, error: 'Backup is missing a valid tasks list.' };
  }
  const hasValidTasks = tasksList.every(
    t => t && typeof t === 'object' && !Array.isArray(t) && t.id !== undefined && typeof t.name === 'string' && t.name.trim() !== ''
  );
  if (!hasValidTasks) {
    return { valid: false, error: 'One or more tasks in the backup are invalid.' };
  }
  for (const arrayKey of ['approvals', 'logs', 'streakAwards']) {
    if (payload[arrayKey] !== undefined && !Array.isArray(payload[arrayKey])) {
      return { valid: false, error: `Backup field "${arrayKey}" must be an array.` };
    }
  }
  if (payload.taskTimers !== undefined && (!payload.taskTimers || typeof payload.taskTimers !== 'object' || Array.isArray(payload.taskTimers))) {
    return { valid: false, error: 'Backup field "taskTimers" must be an object.' };
  }
  if (payload.weatherLocation !== undefined && payload.weatherLocation !== null && (typeof payload.weatherLocation !== 'object' || Array.isArray(payload.weatherLocation))) {
    return { valid: false, error: 'Backup field "weatherLocation" must be an object or null.' };
  }
  if (payload.familyName !== undefined && typeof payload.familyName !== 'string') {
    return { valid: false, error: 'Backup field "familyName" must be a string.' };
  }
  if (payload.calendarUrl !== undefined && typeof payload.calendarUrl !== 'string') {
    return { valid: false, error: 'Backup field "calendarUrl" must be a string.' };
  }
  if (payload.adminAutoLockMinutes !== undefined && (typeof payload.adminAutoLockMinutes !== 'number' || Number.isNaN(payload.adminAutoLockMinutes) || payload.adminAutoLockMinutes < 0)) {
    return { valid: false, error: 'Backup field "adminAutoLockMinutes" must be a non-negative number.' };
  }
  return { valid: true };
}

function diffNotificationEvents(baseline, nextState) {
  const approvals = Array.isArray(nextState?.approvals) ? nextState.approvals : [];
  const awards = Array.isArray(nextState?.streakAwards) ? nextState.streakAwards : [];
  const nextBaseline = {
    approvalIds: approvals.map(a => String(a.id)),
    awardIds: awards.map(a => String(a.id))
  };

  if (!baseline || !Array.isArray(baseline.approvalIds) || !Array.isArray(baseline.awardIds)) {
    return { nextBaseline, notifications: [] };
  }

  const prevApprovals = new Set(baseline.approvalIds.map(String));
  const prevAwards = new Set(baseline.awardIds.map(String));
  const notifications = [];

  for (const a of approvals) {
    if (prevApprovals.has(String(a.id))) continue;
    const memberName = a.memberName || 'Family Hub';
    const taskName = a.taskName || 'Task';
    const points = Number(a.points) || 0;
    const body = a.durationLabel
      ? `${memberName} completed "${taskName}" (⏱ ${a.durationLabel}) for +${points}.`
      : `${memberName} completed "${taskName}" for +${points}.`;
    notifications.push({
      tag: `approval-${a.id}`,
      title: `🔔 Approval Waiting — ${memberName}`,
      body,
      target: 'admin-approvals'
    });
  }

  for (const s of awards) {
    if (prevAwards.has(String(s.id)) || s.claimed) continue;
    const memberName = s.memberName || 'Member';
    const taskName = s.taskName || 'Task';
    const streakCount = Number(s.streakCount) || 0;
    const prize = s.prize || 'Streak Prize';
    notifications.push({
      tag: `prize-${s.id}`,
      title: '🎉 Streak Prize Unlocked!',
      body: `${memberName} completed "${taskName}" (${streakCount}d streak) and unlocked: ${prize}!`,
      target: 'admin-members'
    });
  }

  return { nextBaseline, notifications };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    currencyMap,
    escapeHtml,
    sanitizeColor,
    normalizeCalendarUrl,
    appendLog,
    auditLogEntry,
    formatTimestamp,
    normalizeTaskCategory,
    getMemberTasksSorted,
    getTaskCategoryGroups,
    renderDashboardTaskGroups,
    migrateLegacyFields,
    getYesterdayString,
    getStreakAndRewardInfo,
    getTaskTimersMap,
    getTaskTimerEntry,
    getTaskTimerElapsedMs,
    formatClockDuration,
    formatDurationSummary,
    buildTaskCompletionPatch,
    buildApprovalDecisionPatch,
    getWeatherIcon,
    formatWeatherHour,
    summarizeDailyWeather,
    sanitizeBackupState,
    normalizeAutoLockMinutes,
    validateBackupPayload,
    diffNotificationEvents
  };
}
