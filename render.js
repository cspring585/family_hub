function renderMemberTaskItem(t, todayKey, unit, cardColor) {
  const isAsNeeded = normalizeTaskCategory(t) === 'as-needed';
  const isDoneToday = t.lastCompleted === todayKey;
  const isLockedDone = !isAsNeeded && isDoneToday;
  const info = getStreakAndRewardInfo(t);
  const currentGoalStreak = info.activeStreak > 0 ? (t.goalStreak || 0) : 0;
  const pct = t.goal > 0 ? Math.min(100, Math.round((currentGoalStreak / t.goal) * 100)) : 0;
  const streakLabel = info.activeStreak > 0 ? ` • 🔥 ${info.activeStreak}d streak` : '';
  const rewardText = `${info.earned} ${unit}${streakLabel}`;
  const buttonLabel = isLockedDone ? '✓ Done' : (isAsNeeded && isDoneToday ? 'Complete Again' : 'Complete');

  return `
    <div class="task-item ${isLockedDone ? 'completed' : ''}">
      <div class="task-info" style="flex:1; padding-right:8px;">
        <h4>${t.name}</h4>
        <p>${t.desc ? t.desc + ' • ' : ''}<strong>${rewardText}</strong></p>
        ${t.goal > 0 ? `
          <p style="font-size:0.8rem; color:${cardColor}; font-weight:700; margin-top:6px;">
            🎁 ${t.prize || 'Streak Prize'}: ${currentGoalStreak}/${t.goal} days
          </p>
          <div class="goal-bar"><div class="goal-fill" style="width:${pct}%; background:${cardColor};"></div></div>
        ` : ''}
      </div>
      <button type="button" class="btn-check" ${isLockedDone ? 'disabled' : ''} onclick="completeTask(${t.id})">${buttonLabel}</button>
    </div>
  `;
}

function renderTaskRow(t, fallbackOrder = 0) {
  const logicLabel = t.type === 'dynamic' ? `D:${t.dynamic.min}-${t.dynamic.max}` : `S:${t.points}`;
  const orderVal = getTaskSortOrder(t, fallbackOrder);
  return `
    <tr>
      <td>
        <input
          type="text"
          inputmode="numeric"
          pattern="[0-9]*"
          class="task-order-input"
          value="${orderVal}"
          aria-label="Order for ${t.name}"
          oninput="this.value = this.value.replace(/\\D+/g, '')"
          onchange="updateTaskOrder(${t.id}, this.value)"
          onkeydown="if(event.key==='Enter'){ this.blur(); }"
        >
      </td>
      <td>
        <strong>${t.name}</strong>
        ${t.desc ? `<div style="font-size:0.85rem; color:var(--text-muted); margin-top:2px;">${t.desc}</div>` : ''}
      </td>
      <td>${t.goal ? t.goal + 'd' : 0}</td>
      <td>${t.prize || '--'}</td>
      <td>${logicLabel}</td>
      <td style="text-align:right; white-space:nowrap;">
        <button type="button" class="btn-outline-primary" style="padding:6px 12px; font-size:0.85rem;" onclick="openEditTask(${t.id})">Edit</button>
        <button type="button" class="btn-outline-danger" style="padding:6px 12px; font-size:0.85rem;" onclick="deleteTask(${t.id})">X</button>
      </td>
    </tr>
  `;
}

function renderDashboard(todayKey) {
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
    if (!calSlot.querySelector('iframe') || calSlot.querySelector('iframe').src !== embedUrl) {
      calSlot.innerHTML = `<iframe src="${embedUrl}"></iframe>`;
    }
  } else {
    calSlot.innerHTML = `<p style="color:var(--text-muted); text-align:center; padding:32px;">No calendar configured. Add a Google Calendar Embed URL in Settings.</p>`;
  }

  const tabsContainer = document.getElementById('member-tabs-container');
  const cardSlot = document.getElementById('selected-member-card-slot');

  if (state.members.length === 0) {
    tabsContainer.innerHTML = '';
    lastTabsSignature = '';
    cardSlot.innerHTML = '';
    lastCardSignature = '';
    cardSlot.classList.remove('show');
    return;
  }

  const tabsSignature = JSON.stringify({
    selectedMemberId,
    members: state.members.map(m => ({ id: m.id, name: m.name, role: m.role, points: m.points, color: m.color }))
  });
  if (tabsSignature !== lastTabsSignature) {
    lastTabsSignature = tabsSignature;
    tabsContainer.innerHTML = state.members.map(m => {
      const isActive = m.id === selectedMemberId;
      const unit = currencyMap[m.role] || '';
      const pointsBadge = m.role !== 'adult' ? ` <span class="member-tab-badge">${m.points} ${unit}</span>` : '';
      const memberColor = m.color || 'var(--primary)';
      return `
        <button
          type="button"
          class="member-tab-btn ${isActive ? 'active' : ''}"
          data-member-id="${m.id}"
          style="--member-color: ${memberColor};"
        >
          <span>${m.name}</span>${pointsBadge}
        </button>
      `;
    }).join('');
  }

  const activeMember = state.members.find(m => m.id === selectedMemberId);
  if (!activeMember) {
    cardSlot.innerHTML = '';
    lastCardSignature = '';
    cardSlot.classList.remove('show');
    return;
  }

  const memberTasks = state.tasks.filter(t => t.assigneeId === activeMember.id);
  const cardSignature = JSON.stringify({ todayKey, activeMember, memberTasks });
  if (cardSignature !== lastCardSignature) {
    lastCardSignature = cardSignature;
    const unit = currencyMap[activeMember.role] || '';
    const cardColor = activeMember.color || '#0d9488';
    const dailyTasks = sortTasksByOrder(memberTasks.filter(t => normalizeTaskCategory(t) === 'daily'));
    const asNeededTasks = sortTasksByOrder(memberTasks.filter(t => normalizeTaskCategory(t) === 'as-needed'));
    const completedTodayCount = dailyTasks.filter(t => t.lastCompleted === todayKey).length;
    const remainingTodayCount = Math.max(0, dailyTasks.length - completedTodayCount);

    let sectionsHtml = '';
    if (dailyTasks.length) {
      sectionsHtml += `
        <div class="task-group-section">
          <div class="task-group-header-row"><span class="task-group-heading">Daily Tasks</span></div>
          <div class="member-task-grid">${dailyTasks.map(t => renderMemberTaskItem(t, todayKey, unit, cardColor)).join('')}</div>
        </div>
      `;
    }
    if (asNeededTasks.length) {
      sectionsHtml += `
        <div class="task-group-section">
          <div class="task-group-header-row"><span class="task-group-heading">As Needed</span></div>
          <div class="member-task-grid">${asNeededTasks.map(t => renderMemberTaskItem(t, todayKey, unit, cardColor)).join('')}</div>
        </div>
      `;
    }
    if (!sectionsHtml) {
      sectionsHtml = `<p style="color:var(--text-muted); font-size:0.95rem; padding:12px 0;">No tasks assigned to ${activeMember.name}.</p>`;
    }

    cardSlot.innerHTML = `
      <div class="user-card" style="border-top-color: ${cardColor};">
        <div class="user-header">
          <span class="user-name">${activeMember.name}'s Task List</span>
          <div class="user-stats-group">
            <span class="user-stat-pill">✓ ${completedTodayCount} Done Today</span>
            <span class="user-stat-pill">⏳ ${remainingTodayCount} Remaining</span>
            ${activeMember.role !== 'adult' ? `<span class="user-points" style="background:${cardColor};">${activeMember.points} ${unit}</span>` : ''}
            <button type="button" class="btn-bonus-link" onclick="openBonusPointsAdmin(${activeMember.id})">+ Bonus Points</button>
            <button type="button" onclick="selectedMemberId = null; renderAll();" style="background:none; border:none; font-size:1.1rem; cursor:pointer; color:var(--text-muted); padding:4px 8px;" title="Close">✕</button>
          </div>
        </div>
        ${sectionsHtml}
      </div>
    `;
  }
  cardSlot.classList.add('show');
}

function renderStreakAwardsSection() {
  const filterBtn = document.getElementById('streak-filter-btn');
  if (filterBtn) {
    filterBtn.innerText = showOnlyUnclaimedAwards ? 'Filter: Needs Reward' : 'Filter: All';
  }

  const awardsSignature = JSON.stringify({ awards: state.streakAwards, showOnlyUnclaimedAwards });
  if (awardsSignature === lastStreakAwardsSignature) return;
  lastStreakAwardsSignature = awardsSignature;

  const awardsBody = document.getElementById('streak-awards-body');
  if (!awardsBody) return;

  const visibleAwards = showOnlyUnclaimedAwards
    ? state.streakAwards.filter(aw => !aw.claimed)
    : state.streakAwards;

  awardsBody.innerHTML = visibleAwards.length ? visibleAwards.map(aw => `
    <tr>
      <td style="color:var(--text-muted); font-size:0.88rem;">${formatTimestamp(aw.timestamp)}</td>
      <td><strong>${aw.memberName}</strong></td>
      <td>${aw.taskName} (${aw.streakDays}d)</td>
      <td><strong>${aw.prize || 'Prize'}</strong></td>
      <td><span class="log-pill ${aw.claimed ? 'approved' : 'completed'}">${aw.claimed ? 'Given' : 'Needs Reward'}</span></td>
      <td style="text-align:right; white-space:nowrap;">
        <button type="button" class="btn-outline-primary" style="padding:6px 12px; font-size:0.85rem;" onclick="toggleStreakAwardClaimed(${aw.id})">${aw.claimed ? 'Mark Unclaimed' : 'Mark Given'}</button>
        <button type="button" class="btn-outline-danger" style="padding:6px 12px; font-size:0.85rem;" onclick="deleteStreakAward(${aw.id})">X</button>
      </td>
    </tr>
  `).join('') : `<tr><td colspan="6" style="text-align:center; color:var(--text-muted);">${showOnlyUnclaimedAwards ? 'No pending streak rewards.' : 'No streak rewards unlocked yet.'}</td></tr>`;
}

function renderAdminFormsAndTables() {
  const familyNameInput = document.getElementById('family-name-input');
  if (familyNameInput && document.activeElement !== familyNameInput) {
    familyNameInput.value = state.familyName || '';
  }

  const calUrlInput = document.getElementById('cal-url-input');
  if (calUrlInput && document.activeElement !== calUrlInput) {
    calUrlInput.value = normalizeCalendarUrl(state.calendarUrl) || '';
  }

  const adminUserInput = document.getElementById('change-admin-user-input');
  if (adminUserInput && document.activeElement !== adminUserInput) {
    adminUserInput.value = state.adminUsername || 'admin';
  }

  const bonusMemberSelect = document.getElementById('bonus-member-select');
  if (bonusMemberSelect && document.activeElement !== bonusMemberSelect) {
    const prevVal = bonusMemberSelect.value;
    bonusMemberSelect.innerHTML = state.members.length
      ? state.members.map(m => `<option value="${m.id}">${m.name} (${m.points} pts)</option>`).join('')
      : `<option value="">No members available</option>`;
    if (prevVal && state.members.some(m => String(m.id) === prevVal)) {
      bonusMemberSelect.value = prevVal;
    }
  }

  const assigneeList = document.getElementById('t-assignee-list');
  if (assigneeList) {
    const currentlyChecked = Array.from(document.querySelectorAll('.t-assignee-cb:checked')).map(cb => Number(cb.value));
    assigneeList.innerHTML = state.members.length
      ? state.members.map(m => `
          <label style="display:flex; align-items:center; gap:8px; cursor:pointer; font-size:0.95rem; font-weight:normal; text-transform:none; color:var(--text);">
            <input type="checkbox" class="t-assignee-cb" value="${m.id}" ${currentlyChecked.includes(m.id) ? 'checked' : ''}>
            ${m.name}
          </label>
        `).join('')
      : `<span style="color:var(--text-muted); font-size:0.9rem;">Add family members first</span>`;
  }

  const editAssigneeSelect = document.getElementById('edit-t-assignee');
  if (editAssigneeSelect && document.activeElement !== editAssigneeSelect) {
    editAssigneeSelect.innerHTML = state.members.map(m => `<option value="${m.id}">${m.name}</option>`).join('');
  }

  const membersTableSignature = JSON.stringify(state.members);
  if (membersTableSignature !== lastMembersTableSignature) {
    lastMembersTableSignature = membersTableSignature;
    document.getElementById('member-list-body').innerHTML = state.members.map(m => `
      <tr>
        <td><strong>${m.name}</strong> <span style="display:inline-block; width:12px; height:12px; border-radius:2px; background:${m.color || '#0d9488'}; margin-left:8px; vertical-align:middle;"></span></td>
        <td style="text-transform:capitalize;">${m.role}</td>
        <td>${m.points}</td>
        <td style="text-align:right;">
          <button type="button" class="btn-outline-primary" style="padding:6px 12px; font-size:0.85rem;" onclick="openEditMember(${m.id})">Edit</button>
          <button type="button" class="btn-outline-danger" style="padding:6px 12px; font-size:0.85rem;" onclick="deleteMember(${m.id})">X</button>
        </td>
      </tr>
    `).join('');
  }

  renderStreakAwardsSection();

  const tasksTableSignature = JSON.stringify({ members: state.members, tasks: state.tasks });
  if (tasksTableSignature !== lastTasksTableSignature) {
    lastTasksTableSignature = tasksTableSignature;
    let groupedTasksHtml = '';

    const renderMemberTypeSubgroups = (memberTasks) => {
      const daily = sortTasksByOrder(memberTasks.filter(t => normalizeTaskCategory(t) === 'daily'));
      const asNeeded = sortTasksByOrder(memberTasks.filter(t => normalizeTaskCategory(t) === 'as-needed'));
      let html = '';
      if (daily.length) {
        html += `<tr class="type-subheader"><td colspan="6">Daily Tasks (${daily.length})</td></tr>`;
        html += daily.map((t, idx) => renderTaskRow(t, idx + 1)).join('');
      }
      if (asNeeded.length) {
        html += `<tr class="type-subheader"><td colspan="6">As Needed Tasks (${asNeeded.length})</td></tr>`;
        html += asNeeded.map((t, idx) => renderTaskRow(t, idx + 1)).join('');
      }
      return html;
    };

    state.members.forEach(m => {
      const memberTasks = state.tasks.filter(t => t.assigneeId === m.id);
      const mColor = m.color || '#0d9488';
      groupedTasksHtml += `
        <tr class="group-header" style="background: ${mColor}12; border-top: 2px solid ${mColor}35; border-bottom: 1px solid ${mColor}35;">
          <td colspan="6" style="color:var(--text);">${m.name.trim()}<span class="group-badge">${memberTasks.length} ${memberTasks.length === 1 ? 'task' : 'tasks'}</span></td>
        </tr>
      `;
      groupedTasksHtml += memberTasks.length
        ? renderMemberTypeSubgroups(memberTasks)
        : `<tr><td colspan="6" style="color:var(--text-muted); font-size:0.9rem; padding-left:24px;">No tasks assigned.</td></tr>`;
    });

    const memberIds = new Set(state.members.map(m => m.id));
    const unassignedTasks = state.tasks.filter(t => !memberIds.has(t.assigneeId));
    if (unassignedTasks.length) {
      groupedTasksHtml += `<tr class="group-header" style="background: rgba(100,100,100,0.1);"><td colspan="6">Unassigned<span class="group-badge">${unassignedTasks.length}</span></td></tr>` + renderMemberTypeSubgroups(unassignedTasks);
    }

    document.getElementById('task-list-body').innerHTML = groupedTasksHtml || `<tr><td colspan="6" style="text-align:center; color:var(--text-muted);">No tasks configured yet.</td></tr>`;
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
        <td><strong>${a.memberName}</strong></td>
        <td>
          ${a.taskName || a.choreName}
          ${a.completedAt ? `<div style="font-size:0.8rem; color:var(--text-muted); margin-top:2px;">Completed ${formatTimestamp(a.completedAt)}</div>` : ''}
        </td>
        <td>+${a.points}</td>
        <td style="text-align:right;">
          <button type="button" class="btn-check" style="padding:8px 14px; font-size:0.88rem;" onclick="handleApproval(${a.id}, true)">Approve</button>
          <button type="button" class="btn-outline-danger" style="padding:6px 12px; font-size:0.88rem;" onclick="handleApproval(${a.id}, false)">Reject</button>
        </td>
      </tr>
    `).join('') : `<tr><td colspan="4" style="text-align:center; color:var(--text-muted);">No pending approvals.</td></tr>`;
  }

  const logsSignature = JSON.stringify(state.logs);
  if (logsSignature !== lastLogsSignature) {
    lastLogsSignature = logsSignature;
    const logBody = document.getElementById('activity-log-body');
    if (logBody) {
      logBody.innerHTML = state.logs.length ? state.logs.map(entry => {
        const ptsNum = Number(entry.points) || 0;
        const ptsFormatted = ptsNum > 0 ? `+${ptsNum}` : `${ptsNum}`;
        const pillClass = entry.type === 'approved' ? 'approved'
          : entry.type === 'rejected' ? 'rejected'
          : entry.type === 'bonus' ? 'bonus'
          : entry.type === 'prize' ? 'prize'
          : 'completed';
        return `
          <tr>
            <td style="color:var(--text-muted); font-size:0.88rem;">${formatTimestamp(entry.timestamp)}</td>
            <td><strong>${entry.memberName}</strong></td>
            <td><span class="log-pill ${pillClass}">${entry.label}</span></td>
            <td>${entry.details || ''}</td>
            <td><strong>${ptsFormatted}</strong></td>
          </tr>
        `;
      }).join('') : `<tr><td colspan="5" style="text-align:center; color:var(--text-muted);">No activity logged yet.</td></tr>`;
    }
  }
}

function renderAll() {
  const adminBtn = document.getElementById('admin-header-btn');
  if (adminBtn) {
    adminBtn.classList.toggle('hidden', !currentAuthUser || firestorePermissionDenied);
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

  const activeHubName = (state.familyName && state.familyName.trim() !== "") ? state.familyName.trim() : "Family Hub";
  document.getElementById('header-brand-title').innerText = activeHubName;
  const footerTitleEl = document.getElementById('footer-brand-title');
  if (footerTitleEl) footerTitleEl.innerText = activeHubName;

  renderDashboard(getLocalDateKey());
  renderAdminFormsAndTables();
}