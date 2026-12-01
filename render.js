function renderHeaderAndBadges() {
  const displayBrandName = (state.familyName && state.familyName.trim()) ? state.familyName.trim() : "Family Hub";
  const headerBrand = document.getElementById('header-brand-title');
  const footerBrand = document.getElementById('footer-brand-title');
  if (headerBrand) headerBrand.innerText = displayBrandName;
  if (footerBrand) footerBrand.innerText = displayBrandName;
  document.title = displayBrandName;

  const badgeEl = document.getElementById('badge-count');
  const flagEl = document.getElementById('header-approval-flag');
  const flagCountEl = document.getElementById('header-approval-count');
  const adminBtn = document.getElementById('admin-header-btn');

  if (firestorePermissionDenied) {
    if (badgeEl) badgeEl.innerText = '0';
    if (flagEl) flagEl.classList.add('hidden');
    if (adminBtn) adminBtn.classList.add('hidden');
    return;
  }

  const count = (state.approvals || []).length;
  if (badgeEl) badgeEl.innerText = count;
  if (flagCountEl) flagCountEl.innerText = count;
  if (flagEl) {
    flagEl.classList.toggle('hidden', count === 0);
  }
  if (adminBtn) {
    adminBtn.classList.remove('hidden');
  }
}

function renderMemberTabs() {
  const container = document.getElementById('member-tabs-container');
  if (!container) return;

  if (!Array.isArray(state.members) || state.members.length === 0) {
    lastTabsSignature = 'empty';
    container.innerHTML = `<span style="color:var(--text-muted); font-size:0.9rem;">No members added yet.</span>`;
    return;
  }

  const tabsSig = JSON.stringify(
    state.members.map(m => [m.id, m.name, m.role, m.color, m.points, String(selectedMemberId) === String(m.id)])
  );
  if (tabsSig === lastTabsSignature) return;
  lastTabsSignature = tabsSig;

  container.innerHTML = state.members.map(m => {
    const unit = currencyMap[m.role] || '';
    const pts = Number(m.points) || 0;
    const isSelected = String(selectedMemberId) === String(m.id);
    const accent = m.color || '#0d9488';
    return `
      <button type="button"
        class="member-tab-btn ${isSelected ? 'active' : ''}"
        data-member-id="${m.id}"
        style="--member-accent:${accent};">
        <span>${m.name}</span>
        <span class="member-tab-pts">${pts}${unit ? ' ' + unit : ''}</span>
      </button>
    `;
  }).join('');
}

function renderMemberTaskItem(t, today) {
  const isDoneToday = t.lastCompleted === today;
  const isPending = (state.approvals || []).some(a => String(a.taskId) === String(t.id));
  const { earned, effectiveStreak, activeStreak } = getStreakAndRewardInfo(t);
  const goal = Number(t.goal) || 0;
  const shownStreak = isDoneToday ? (t.streak || 0) : activeStreak;
  const isAsNeeded = normalizeTaskCategory(t) === 'as-needed';

  let statusBadge = '';
  if (isDoneToday) {
    statusBadge = `<span class="status-badge done">✓ Done Today</span>`;
  } else if (isPending) {
    statusBadge = `<span class="status-badge pending">⏳ Pending Approval</span>`;
  } else {
    statusBadge = `<span class="status-badge reward">+${earned} pts</span>`;
  }

  const streakText = isAsNeeded
    ? 'As-needed task'
    : (goal > 0
      ? `Streak: ${shownStreak}/${goal} days${t.prize ? ` • Prize: ${t.prize}` : ''}`
      : (shownStreak > 0 ? `Streak: ${shownStreak}d` : ''));

  const nextStreakPreview = isAsNeeded ? shownStreak : effectiveStreak;
  const willUnlockPrize = !isDoneToday && !isPending && goal > 0 && nextStreakPreview >= goal;

  return `
    <div class="chore-item ${isDoneToday ? 'completed-today' : ''} ${isPending ? 'pending-approval' : ''}">
      <input type="checkbox"
        class="chore-checkbox"
        ${(isDoneToday || isPending) ? 'checked' : ''}
        ${(isDoneToday || isPending) ? 'disabled' : ''}
        onchange="toggleTask(${t.id})">
      <div class="chore-info">
        <div class="chore-title">${t.name}</div>
        ${t.desc ? `<div class="chore-desc">${t.desc}</div>` : ''}
        ${streakText ? `<div class="chore-streak">${streakText}${willUnlockPrize ? ' • Unlocks prize!' : ''}</div>` : ''}
      </div>
      ${statusBadge}
    </div>
  `;
}

function renderSelectedMemberCard() {
  const slot = document.getElementById('selected-member-card-slot');
  if (!slot) return;

  if (selectedMemberId === null || selectedMemberId === undefined) {
    lastCardSignature = 'none';
    slot.innerHTML = '';
    return;
  }

  const member = (state.members || []).find(m => String(m.id) === String(selectedMemberId));
  if (!member) {
    selectedMemberId = null;
    lastCardSignature = 'none';
    slot.innerHTML = '';
    return;
  }

  const today = getLocalDateKey();
  const memberTasks = sortTasksByOrder((state.tasks || []).filter(t => String(t.assigneeId) === String(member.id)));
  const dailyTasks = memberTasks.filter(t => normalizeTaskCategory(t) === 'daily');
  const asNeededTasks = memberTasks.filter(t => normalizeTaskCategory(t) === 'as-needed');

  const cardSig = JSON.stringify({
    member,
    today,
    dailyTasks,
    asNeededTasks,
    approvals: (state.approvals || []).filter(a => String(a.memberId) === String(member.id))
  });
  if (cardSig === lastCardSignature && slot.innerHTML.trim() !== '') return;
  lastCardSignature = cardSig;

  const unit = currencyMap[member.role] || '';
  const pts = Number(member.points) || 0;
  const accent = member.color || '#0d9488';

  const dailyHtml = dailyTasks.length > 0
    ? dailyTasks.map(t => renderMemberTaskItem(t, today)).join('')
    : `<div class="empty-tasks-note">No daily tasks assigned yet.</div>`;

  const asNeededHtml = asNeededTasks.length > 0
    ? asNeededTasks.map(t => renderMemberTaskItem(t, today)).join('')
    : `<div class="empty-tasks-note">No as-needed tasks assigned yet.</div>`;

  slot.innerHTML = `
    <div class="member-card" style="border-top: 5px solid ${accent}; margin-top: 14px;">
      <div class="member-header">
        <div>
          <div class="member-name">${member.name}</div>
          <div class="member-role">${member.role}</div>
        </div>
        <div class="points-pill" style="background:${accent};">${pts}${unit ? ' ' + unit : ''}</div>
      </div>
      <div class="task-group-heading">Daily Tasks</div>
      <div class="chore-list">${dailyHtml}</div>
      <div class="task-group-heading" style="margin-top:16px;">As Needed</div>
      <div class="chore-list">${asNeededHtml}</div>
    </div>
  `;
}

function renderCalendar() {
  const calWrapper = document.getElementById('calendar-card-wrapper');
  const calSlot = document.getElementById('calendar-slot');
  const calBody = document.getElementById('cal-body');
  const calIcon = document.getElementById('cal-icon');
  const toggleEl = document.getElementById('show-calendar-toggle');

  if (toggleEl) toggleEl.checked = state.showCalendar !== false;
  if (calWrapper) {
    calWrapper.classList.toggle('hidden', state.showCalendar === false);
  }
  if (calBody) {
    calBody.style.display = state.calVisible === false ? 'none' : 'block';
  }
  if (calIcon) {
    calIcon.innerText = state.calVisible === false ? '+' : '−';
  }
  if (!calSlot) return;

  const normalizedUrl = normalizeCalendarUrl(state.calendarUrl);
  if (!normalizedUrl) {
    calSlot.innerHTML = `<div style="padding:20px; color:var(--text-muted); text-align:center;">No calendar URL configured yet. Add one in Settings.</div>`;
    return;
  }

  const existingIframe = calSlot.querySelector('iframe');
  if (!existingIframe || existingIframe.getAttribute('src') !== normalizedUrl) {
    calSlot.innerHTML = `<iframe src="${normalizedUrl}" style="border:0; width:100%; height:460px; border-radius:4px;" frameborder="0" scrolling="no" title="Family Calendar"></iframe>`;
  }
}

function renderDashboard() {
  renderMemberTabs();
  renderSelectedMemberCard();
  renderCalendar();
}

function renderApprovals() {
  const tbody = document.getElementById('approval-list-body');
  if (!tbody) return;
  const approvals = state.approvals || [];
  const sig = JSON.stringify(approvals);
  if (sig === lastApprovalsSignature) return;
  lastApprovalsSignature = sig;

  if (approvals.length === 0) {
    tbody.innerHTML = `<tr><td colspan="4" style="text-align:center; color:var(--text-muted); padding:24px;">No pending approvals.</td></tr>`;
    return;
  }

  tbody.innerHTML = approvals.map(a => {
    const unit = currencyMap[a.role] || 'pts';
    return `
      <tr>
        <td><strong>${a.memberName}</strong></td>
        <td>${a.taskName}</td>
        <td>+${a.points} ${unit}</td>
        <td style="text-align:right; white-space:nowrap;">
          <button type="button" class="btn-approve" onclick="handleApproval(${a.id}, true)">✓ Approve</button>
          <button type="button" class="btn-deny" onclick="handleApproval(${a.id}, false)">✕ Deny</button>
        </td>
      </tr>
    `;
  }).join('');
}

function renderLogs() {
  const tbody = document.getElementById('activity-log-body');
  if (!tbody) return;
  const logs = state.logs || [];
  const sig = JSON.stringify(logs);
  if (sig === lastLogsSignature) return;
  lastLogsSignature = sig;

  if (logs.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; color:var(--text-muted); padding:24px;">No activity logged yet.</td></tr>`;
    return;
  }

  tbody.innerHTML = logs.map(entry => {
    let eventLabel = 'Activity';
    if (entry.type === 'completion') eventLabel = 'Completed';
    else if (entry.type === 'approval') eventLabel = 'Approved';
    else if (entry.type === 'bonus') eventLabel = 'Bonus / Adjustment';
    else if (entry.type === 'prize') eventLabel = 'Streak Unlocked';
    else if (entry.type === 'reset') eventLabel = 'System Reset';

    const details = entry.prize
      ? `${entry.taskName || ''} • Prize: ${entry.prize}`
      : (entry.taskName || '');

    const delta = Number(entry.pointsDelta) || 0;
    const ptsText = delta === 0
      ? '—'
      : `${delta > 0 ? '+' : ''}${delta}${entry.unit ? ' ' + entry.unit : ''}`;

    return `
      <tr>
        <td style="white-space:nowrap; color:var(--text-muted);">${formatTimestamp(entry.timestamp)}</td>
        <td><strong>${entry.memberName || 'System'}</strong></td>
        <td>${eventLabel}</td>
        <td>${details}</td>
        <td style="font-weight:700;">${ptsText}</td>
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
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; color:var(--text-muted); padding:20px;">${emptyMsg}</td></tr>`;
    return;
  }

  tbody.innerHTML = filteredAwards.map(award => {
    const statusBadge = award.claimed
      ? `<span class="status-badge done">Claimed</span>`
      : `<span class="status-badge pending">Needs Reward</span>`;
    const actionLabel = award.claimed ? 'Mark Unclaimed' : 'Mark Claimed';
    return `
      <tr>
        <td style="white-space:nowrap; color:var(--text-muted);">${formatTimestamp(award.timestamp)}</td>
        <td><strong>${award.memberName || 'Member'}</strong></td>
        <td>${award.taskName || 'Task'} (${award.streakCount || 0}d)</td>
        <td><strong>${award.prize || 'Streak Prize'}</strong></td>
        <td>${statusBadge}</td>
        <td style="text-align:right; white-space:nowrap;">
          <button type="button" class="btn-outline-primary" style="padding:5px 10px; font-size:0.8rem;" onclick="toggleStreakAwardClaimed(${award.id})">${actionLabel}</button>
        </td>
      </tr>
    `;
  }).join('');
}

function renderAdminFormsAndTables() {
  const members = state.members || [];
  const tasks = sortTasksByOrder(state.tasks || []);

  const bonusSelect = document.getElementById('bonus-member-select');
  if (bonusSelect) {
    const prevVal = bonusSelect.value;
    bonusSelect.innerHTML = `<option value="">Select member...</option>` + members.map(m =>
      `<option value="${m.id}">${m.name}</option>`
    ).join('');
    if (prevVal && members.some(m => String(m.id) === String(prevVal))) {
      bonusSelect.value = prevVal;
    }
  }

  const assigneeList = document.getElementById('t-assignee-list');
  if (assigneeList) {
    const checkedIds = new Set(
      [...assigneeList.querySelectorAll('input[type="checkbox"]:checked')].map(cb => String(cb.value))
    );
    assigneeList.innerHTML = members.length > 0
      ? members.map(m => `
          <label style="display:inline-flex; align-items:center; gap:6px; cursor:pointer; font-weight:600; font-size:0.9rem;">
            <input type="checkbox" value="${m.id}" ${checkedIds.has(String(m.id)) ? 'checked' : ''}>
            <span>${m.name}</span>
          </label>
        `).join('')
      : `<span style="color:var(--text-muted); font-size:0.85rem;">Add a member first.</span>`;
  }

  const memberBody = document.getElementById('member-list-body');
  if (memberBody) {
    const memSig = JSON.stringify(members);
    if (memSig !== lastMembersTableSignature) {
      lastMembersTableSignature = memSig;
      memberBody.innerHTML = members.length > 0
        ? members.map(m => {
            const unit = currencyMap[m.role] || '';
            return `
              <tr>
                <td><span style="display:inline-block; width:12px; height:12px; border-radius:2px; background:${m.color || '#0d9488'}; margin-right:8px;"></span><strong>${m.name}</strong></td>
                <td style="text-transform:capitalize;">${m.role}</td>
                <td>${Number(m.points) || 0}${unit ? ' ' + unit : ''}</td>
                <td style="text-align:right; white-space:nowrap;">
                  <button type="button" class="btn-edit" onclick="openEditMember(${m.id})">Edit</button>
                  <button type="button" class="btn-deny" onclick="deleteMember(${m.id})">Delete</button>
                </td>
              </tr>
            `;
          }).join('')
        : `<tr><td colspan="4" style="text-align:center; color:var(--text-muted); padding:20px;">No members yet.</td></tr>`;
    }
  }

  const taskBody = document.getElementById('task-list-body');
  if (taskBody) {
    const taskSig = JSON.stringify({ tasks, members });
    if (taskSig !== lastTasksTableSignature) {
      lastTasksTableSignature = taskSig;
      taskBody.innerHTML = tasks.length > 0
        ? tasks.map(t => {
            const assignee = members.find(m => String(m.id) === String(t.assigneeId));
            const assigneeLabel = assignee ? assignee.name : 'Unassigned';
            const catLabel = normalizeTaskCategory(t) === 'as-needed' ? 'As Needed' : 'Daily';
            const logicLabel = t.type === 'dynamic'
              ? `Dynamic (${t.dynamic?.min ?? 2}-${t.dynamic?.max ?? 10})`
              : `Static (${Number(t.points) || 0})`;
            return `
              <tr>
                <td style="white-space:nowrap;">
                  <button type="button" class="btn-edit" style="padding:4px 8px;" onclick="moveTaskOrder(${t.id}, 'up')">↑</button>
                  <button type="button" class="btn-edit" style="padding:4px 8px;" onclick="moveTaskOrder(${t.id}, 'down')">↓</button>
                </td>
                <td>
                  <strong>${t.name}</strong>
                  <div style="font-size:0.8rem; color:var(--text-muted);">${assigneeLabel} • ${catLabel}</div>
                </td>
                <td>${Number(t.goal) > 0 ? `${t.goal}d` : '—'}</td>
                <td>${t.prize || '—'}</td>
                <td>${logicLabel}</td>
                <td style="text-align:right; white-space:nowrap;">
                  <button type="button" class="btn-edit" onclick="openEditTask(${t.id})">Edit</button>
                  <button type="button" class="btn-deny" onclick="deleteTask(${t.id})">Delete</button>
                </td>
              </tr>
            `;
          }).join('')
        : `<tr><td colspan="6" style="text-align:center; color:var(--text-muted); padding:20px;">No tasks configured yet.</td></tr>`;
    }
  }

  const famInput = document.getElementById('family-name-input');
  if (famInput && document.activeElement !== famInput) {
    famInput.value = state.familyName || '';
  }
  const calInput = document.getElementById('cal-url-input');
  if (calInput && document.activeElement !== calInput) {
    calInput.value = state.calendarUrl || '';
  }
  const adminUserInput = document.getElementById('change-admin-user-input');
  if (adminUserInput && document.activeElement !== adminUserInput) {
    adminUserInput.value = state.adminUsername || 'admin';
  }

  renderStreakAwardsSection();
}

function renderAll() {
  renderHeaderAndBadges();

  const restrictedNotice = document.getElementById('access-restricted-notice');
  const mainSections = ['dashboard', 'admin-approvals', 'admin-logs', 'admin-tasks', 'admin-members', 'admin-settings'];

  if (firestorePermissionDenied) {
    if (restrictedNotice) restrictedNotice.classList.remove('hidden');
    mainSections.forEach(id => {
      const el = document.getElementById(id);
      if (el) el.classList.add('hidden');
    });
    return;
  }

  if (restrictedNotice) restrictedNotice.classList.add('hidden');

  const activeNav = document.querySelector('.nav-btn.active');
  const activeSectionId = activeNav && activeNav.id
    ? activeNav.id.replace(/^nav-/, '')
    : 'dashboard';

  if (activeSectionId !== 'dashboard' && !isUnlocked) {
    showSection('dashboard', document.getElementById('nav-dashboard'));
  } else {
    mainSections.forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      if (id === activeSectionId) {
        el.classList.remove('hidden');
      } else {
        el.classList.add('hidden');
      }
    });
  }

  renderDashboard();
  if (isUnlocked) {
    renderApprovals();
    renderLogs();
    renderAdminFormsAndTables();
  }
}
