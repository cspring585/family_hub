const test = require('node:test');
const assert = require('node:assert/strict');
const {
  escapeHtml,
  sanitizeColor,
  normalizeCalendarUrl,
  normalizeTaskCategory,
  getMemberTasksSorted,
  getTaskCategoryGroups,
  migrateLegacyFields,
  getYesterdayString,
  getStreakAndRewardInfo,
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
} = require('../logic.js');

test('escapeHtml escapes HTML special characters safely', () => {
  assert.equal(
    escapeHtml(`<script>alert("x" & 'y')</script>`),
    '&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;'
  );
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(42), '42');
});

test('sanitizeColor accepts 6-digit hex and falls back otherwise', () => {
  assert.equal(sanitizeColor('#14b8a6'), '#14b8a6');
  assert.equal(sanitizeColor('#ABCDEF'), '#ABCDEF');
  assert.equal(sanitizeColor('red; onclick=alert(1)', '#0d9488'), '#0d9488');
  assert.equal(sanitizeColor('#fff', '#000000'), '#000000');
});

test('normalizeCalendarUrl enforces https and AGENDA mode', () => {
  assert.equal(normalizeCalendarUrl(''), '');
  assert.equal(normalizeCalendarUrl('http://calendar.google.com/embed'), '');
  assert.equal(normalizeCalendarUrl('javascript:alert(1)'), '');
  assert.equal(
    normalizeCalendarUrl('https://calendar.google.com/calendar/embed?src=test&mode=MONTH'),
    'https://calendar.google.com/calendar/embed?src=test&mode=AGENDA'
  );
});

test('migrateLegacyFields migrates chores/approvals and strips legacy secrets', () => {
  const migrated = migrateLegacyFields({
    chores: [{ id: 1, name: 'Make bed', scheduleType: 'as-needed' }],
    choresVisible: true,
    tasksVisible: true,
    sitePassword: 'secret',
    approvals: [{ id: 9, choreId: 1, choreName: 'Make bed', memberId: 2 }]
  });

  assert.equal('chores' in migrated, false);
  assert.equal('choresVisible' in migrated, false);
  assert.equal('tasksVisible' in migrated, false);
  assert.equal('sitePassword' in migrated, false);
  assert.equal(migrated.tasks.length, 1);
  assert.equal(migrated.tasks[0].taskType, 'as-needed');
  assert.deepEqual(migrated.approvals[0], {
    id: 9,
    memberId: 2,
    taskId: 1,
    taskName: 'Make bed'
  });
  assert.deepEqual(migrated.logs, []);
  assert.deepEqual(migrated.streakAwards, []);
  assert.deepEqual(migrated.taskTimers, {});
});

test('task sorting and category grouping place Daily before As Needed alphabetically', () => {
  const tasks = [
    { id: 3, assigneeId: 1, name: 'Vacuum', taskType: 'as-needed' },
    { id: 1, assigneeId: 1, name: 'Brush teeth', taskType: 'daily' },
    { id: 2, assigneeId: 1, name: 'Read book', taskType: 'daily' },
    { id: 4, assigneeId: 2, name: 'Other kid task', taskType: 'daily' }
  ];

  const sorted = getMemberTasksSorted(tasks, 1);
  assert.deepEqual(sorted.map(t => t.name), ['Brush teeth', 'Read book', 'Vacuum']);

  const groups = getTaskCategoryGroups(sorted);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].label, 'Daily');
  assert.deepEqual(groups[0].tasks.map(t => t.name), ['Brush teeth', 'Read book']);
  assert.equal(groups[1].label, 'As Needed');
  assert.deepEqual(groups[1].tasks.map(t => t.name), ['Vacuum']);
  assert.equal(normalizeTaskCategory({ category: 'AS-NEEDED' }), 'as-needed');
});

test('getStreakAndRewardInfo handles daily streak continuity, breaks, dynamic decay, and as-needed tasks', () => {
  const now = new Date(2026, 11, 15, 12, 0, 0);
  const today = now.toDateString();
  const yesterday = getYesterdayString(now);

  // Day 1 (never completed)
  const freshDynamic = {
    taskType: 'daily',
    type: 'dynamic',
    points: 5,
    dynamic: { max: 10, min: 2 },
    streak: 0,
    lastCompleted: null
  };
  assert.deepEqual(getStreakAndRewardInfo(freshDynamic, now), {
    earned: 10,
    effectiveStreak: 1,
    activeStreak: 0,
    isDaily: true
  });

  // Continued from yesterday (streak 2 -> day 3 => 6 points)
  const continuedDynamic = { ...freshDynamic, streak: 2, lastCompleted: yesterday };
  assert.deepEqual(getStreakAndRewardInfo(continuedDynamic, now), {
    earned: 6,
    effectiveStreak: 3,
    activeStreak: 2,
    isDaily: true
  });

  // Deep streak clamps at min floor (2)
  const deepDynamic = { ...freshDynamic, streak: 8, lastCompleted: yesterday };
  assert.deepEqual(getStreakAndRewardInfo(deepDynamic, now), {
    earned: 2,
    effectiveStreak: 9,
    activeStreak: 8,
    isDaily: true
  });

  // Same-day remains idempotent at current streak
  const completedToday = { ...freshDynamic, streak: 2, lastCompleted: today };
  assert.deepEqual(getStreakAndRewardInfo(completedToday, now), {
    earned: 8,
    effectiveStreak: 2,
    activeStreak: 2,
    isDaily: true
  });

  // Broken streak resets to day 1 (max)
  const twoDaysAgo = new Date(2026, 11, 13, 12, 0, 0).toDateString();
  const brokenDynamic = { ...freshDynamic, streak: 4, lastCompleted: twoDaysAgo };
  assert.deepEqual(getStreakAndRewardInfo(brokenDynamic, now), {
    earned: 10,
    effectiveStreak: 1,
    activeStreak: 0,
    isDaily: true
  });

  // As-needed static task does not increment daily streak
  const asNeededStatic = { taskType: 'as-needed', type: 'static', points: 7, streak: 0, lastCompleted: null };
  assert.deepEqual(getStreakAndRewardInfo(asNeededStatic, now), {
    earned: 7,
    effectiveStreak: 0,
    activeStreak: 0,
    isDaily: false
  });
});

test('timer elapsed math and duration formatters work accurately', () => {
  const doc = {
    taskTimers: {
      '101': { accumulatedMs: 65000, startedAt: 10000, status: 'running' },
      '102': { accumulatedMs: 45000, startedAt: null, status: 'paused' }
    }
  };
  assert.equal(getTaskTimerElapsedMs(101, 20000, doc), 75000);
  assert.equal(getTaskTimerElapsedMs(102, 20000, doc), 45000);
  assert.equal(getTaskTimerElapsedMs(999, 20000, doc), 0);

  assert.equal(formatClockDuration(0), '00:00');
  assert.equal(formatClockDuration(125), '02:05');
  assert.equal(formatClockDuration(3665), '1:01:05');

  assert.equal(formatDurationSummary(45), '45s');
  assert.equal(formatDurationSummary(900), '15m');
  assert.equal(formatDurationSummary(915), '15m 15s');
});

test('backup sanitization and validation reject malformed payloads and strip admin secrets', () => {
  const sanitized = sanitizeBackupState({
    familyName: 'Spring',
    adminPasscode: '9999',
    sitePassword: 'old',
    chores: [],
    tasks: [],
    members: []
  });
  assert.equal('adminPasscode' in sanitized, false);
  assert.equal('sitePassword' in sanitized, false);
  assert.equal('chores' in sanitized, false);

  assert.equal(validateBackupPayload(null).valid, false);
  assert.equal(validateBackupPayload({ members: [{ id: 1, name: '' }], tasks: [] }).valid, false);
  assert.equal(validateBackupPayload({ members: [{ id: 1, name: 'Sam' }], tasks: [{ id: 2 }] }).valid, false);
  assert.equal(validateBackupPayload({ members: [{ id: 1, name: 'Sam' }], tasks: [], logs: 'bad' }).valid, false);
  assert.equal(validateBackupPayload({ members: [{ id: 1, name: 'Sam' }], tasks: [], adminAutoLockMinutes: -1 }).valid, false);
  assert.equal(validateBackupPayload({ members: [{ id: 1, name: 'Sam' }], tasks: [], adminAutoLockMinutes: '5' }).valid, false);
  assert.equal(
    validateBackupPayload({
      members: [{ id: 1, name: 'Sam', role: 'kid', points: 10 }],
      tasks: [{ id: 2, name: 'Clean room', assigneeId: 1 }],
      taskTimers: {},
      weatherLocation: null,
      familyName: 'Spring',
      calendarUrl: '',
      adminAutoLockMinutes: 10
    }).valid,
    true
  );

  assert.equal(normalizeAutoLockMinutes(undefined), 5);
  assert.equal(normalizeAutoLockMinutes('invalid', 5), 5);
  assert.equal(normalizeAutoLockMinutes(-3, 5), 5);
  assert.equal(normalizeAutoLockMinutes(0), 0);
  assert.equal(normalizeAutoLockMinutes('0'), 0);
  assert.equal(normalizeAutoLockMinutes('15'), 15);
  assert.equal(normalizeAutoLockMinutes(7.6), 8);
});

test('weather helpers summarize current temp, rain peak, and 12-hour forecast', () => {
  assert.equal(getWeatherIcon(0), '☀️');
  assert.equal(getWeatherIcon(61), '🌧️');
  assert.equal(getWeatherIcon(95), '⛈️');
  assert.equal(formatWeatherHour('2026-12-15T00:00'), '12 AM');
  assert.equal(formatWeatherHour('2026-12-15T12:00'), '12 PM');
  assert.equal(formatWeatherHour('2026-12-15T15:00'), '3 PM');

  const now = new Date(2026, 11, 15, 10, 15, 0);
  const summary = summarizeDailyWeather({
    current: { temperature_2m: 54.6, weather_code: 61 },
    daily: { temperature_2m_max: [61.2], temperature_2m_min: [43.8], precipitation_probability_max: [70] },
    hourly: {
      time: ['2026-12-15T09:00', '2026-12-15T10:00', '2026-12-15T11:00'],
      temperature_2m: [50, 55, 58],
      weather_code: [3, 61, 1],
      precipitation_probability: [10, 65, 20]
    }
  }, now);

  assert.equal(summary.currentTemp, 55);
  assert.equal(summary.highTemp, 61);
  assert.equal(summary.lowTemp, 44);
  assert.equal(summary.rainChance, 65);
  assert.equal(summary.rainTime, '10 AM');
  assert.equal(summary.hourly.length, 2);
  assert.deepEqual(summary.hourly[0], { time: '10 AM', temp: 55, icon: '🌧️', rainChance: 65 });
});

test('buildTaskCompletionPatch awards adult immediately and unlocks streak prizes', () => {
  const now = new Date(2026, 11, 15, 12, 0, 0);
  const nowMs = now.getTime();
  const yesterday = getYesterdayString(now);

  const doc = {
    members: [{ id: 1, name: 'Parent', role: 'adult', points: 10 }],
    tasks: [{
      id: 50,
      name: 'Walk dog',
      assigneeId: 1,
      taskType: 'daily',
      type: 'static',
      points: 5,
      goal: 3,
      prize: 'Coffee',
      streak: 2,
      goalStreak: 2,
      lastCompleted: yesterday
    }],
    approvals: [],
    logs: [],
    streakAwards: [],
    taskTimers: {}
  };

  const result = buildTaskCompletionPatch(doc, { taskId: 50, nowMs });
  assert.ok(result);
  assert.equal(result.patch.members[0].points, 15);
  assert.equal(result.patch.tasks[0].lastCompleted, now.toDateString());
  assert.equal(result.patch.tasks[0].streak, 3);
  assert.equal(result.patch.tasks[0].goalStreak, 0);
  assert.equal(result.patch.streakAwards.length, 1);
  assert.equal(result.unlockedPrizes.length, 1);
  assert.equal(result.unlockedPrizes[0].prizeLabel, 'Coffee');

  // Duplicate same-day completion is ignored
  const duplicate = buildTaskCompletionPatch({ ...doc, ...result.patch }, { taskId: 50, nowMs });
  assert.equal(duplicate, null);
});

test('kid timed completion -> approval grants points/prize, and rejection resets cleanly (#38 regression)', () => {
  const now = new Date(2026, 11, 15, 12, 0, 0);
  const nowMs = now.getTime();
  const yesterday = getYesterdayString(now);

  const baseDoc = {
    members: [{ id: 2, name: 'Leo', role: 'kid', points: 20 }],
    tasks: [{
      id: 77,
      name: 'Piano practice',
      assigneeId: 2,
      taskType: 'daily',
      type: 'static',
      durationMinutes: 15,
      points: 8,
      goal: 2,
      prize: 'Lego set',
      streak: 1,
      goalStreak: 1,
      lastCompleted: yesterday,
      prevLastCompleted: null
    }],
    approvals: [],
    logs: [],
    streakAwards: [],
    taskTimers: {
      '77': { accumulatedMs: 900000, startedAt: null, status: 'paused' }
    }
  };

  // Step 1: Kid finishes timed task
  const completed = buildTaskCompletionPatch(baseDoc, {
    taskId: 77,
    useTimer: true,
    nowMs,
    approvalId: 9001
  });
  assert.ok(completed);
  assert.equal(completed.patch.approvals.length, 1);
  assert.equal(completed.patch.approvals[0].targetDurationMinutes, 15);
  assert.equal(completed.patch.approvals[0].durationSeconds, 900);
  assert.equal(completed.patch.approvals[0].durationLabel, '15m');
  assert.equal(completed.patch.taskTimers['77'], undefined);
  assert.equal(completed.patch.tasks[0].prevLastCompleted, yesterday);

  const afterSubmit = { ...baseDoc, ...completed.patch };

  // Step 2A: Approval awards points and unlocks goal prize
  const approvedResult = buildApprovalDecisionPatch(afterSubmit, { appId: '9001', approved: true, nowMs });
  assert.ok(approvedResult);
  assert.equal(approvedResult.patch.members[0].points, 28);
  assert.equal(approvedResult.patch.approvals.length, 0);
  assert.equal(approvedResult.patch.tasks[0].goalStreak, 0);
  assert.equal(approvedResult.patch.streakAwards.length, 1);
  assert.equal(approvedResult.unlockedPrizes[0].prizeLabel, 'Lego set');

  // Step 2B: Rejection on same-day stale prevLastCompleted resets task cleanly instead of showing Approved
  const corruptedPrevTodayDoc = {
    ...afterSubmit,
    tasks: afterSubmit.tasks.map(t => ({ ...t, prevLastCompleted: now.toDateString() })),
    taskTimers: { '77': { accumulatedMs: 5000, startedAt: null, status: 'paused' } }
  };
  const rejectedResult = buildApprovalDecisionPatch(corruptedPrevTodayDoc, { appId: 9001, approved: false, nowMs });
  assert.ok(rejectedResult);
  assert.equal(rejectedResult.patch.approvals.length, 0);
  assert.equal(rejectedResult.patch.tasks[0].lastCompleted, null);
  assert.equal(rejectedResult.patch.tasks[0].prevLastCompleted, null);
  assert.equal(rejectedResult.patch.tasks[0].streak, 1);
  assert.equal(rejectedResult.patch.taskTimers['77'], undefined);

  // Step 2C: Rejection when prevLastCompleted was yesterday restores yesterday
  const rejectedRestoreResult = buildApprovalDecisionPatch(afterSubmit, { appId: 9001, approved: false, nowMs });
  assert.equal(rejectedRestoreResult.patch.tasks[0].lastCompleted, yesterday);
});

test('diffNotificationEvents seeds silently first, then emits only new approvals and unclaimed prizes', () => {
  const initialState = {
    approvals: [{ id: 10, memberName: 'Leo', taskName: 'Read', points: 5 }],
    streakAwards: [{ id: 20, memberName: 'Leo', taskName: 'Read', streakCount: 5, prize: 'Ice Cream', claimed: false }]
  };

  // Initial load seeds baseline without spamming notifications
  const seeded = diffNotificationEvents(null, initialState);
  assert.equal(seeded.notifications.length, 0);
  assert.deepEqual(seeded.nextBaseline, { approvalIds: ['10'], awardIds: ['20'] });

  // No changes -> no notifications
  const unchanged = diffNotificationEvents(seeded.nextBaseline, initialState);
  assert.equal(unchanged.notifications.length, 0);

  // New approval with timer duration + new unclaimed prize + new claimed prize (ignored)
  const updatedState = {
    approvals: [
      ...initialState.approvals,
      { id: 11, memberName: 'Maya', taskName: 'Piano', points: 10, durationLabel: '15m' }
    ],
    streakAwards: [
      { id: 21, memberName: 'Maya', taskName: 'Piano', streakCount: 7, prize: 'Movie Night', claimed: false },
      { id: 22, memberName: 'Maya', taskName: 'Bed', streakCount: 3, prize: 'Sticker', claimed: true },
      ...initialState.streakAwards
    ]
  };

  const diff = diffNotificationEvents(unchanged.nextBaseline, updatedState);
  assert.equal(diff.notifications.length, 2);
  assert.equal(diff.notifications[0].tag, 'approval-11');
  assert.equal(diff.notifications[0].target, 'admin-approvals');
  assert.match(diff.notifications[0].body, /⏱ 15m/);
  assert.equal(diff.notifications[1].tag, 'prize-21');
  assert.equal(diff.notifications[1].target, 'admin-members');
  assert.match(diff.notifications[1].body, /Movie Night/);
});
