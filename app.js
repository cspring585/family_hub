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
      .then((reg) => setInterval(() => reg.update(), 15 * 60 * 1000))
      .catch((err) => console.error('Service Worker registration failed:', err));
  });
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

function initTheme() {
  const savedTheme = localStorage.getItem('familyHubTheme');
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  applyTheme(savedTheme || (prefersDark ? 'dark' : 'light'));
}

function updateClock() {
  const now = new Date();
  const clockEl = document.getElementById('clock');
  if (clockEl) {
    clockEl.innerText = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
}

const memberTabsContainer = document.getElementById('member-tabs-container');
if (memberTabsContainer) {
  memberTabsContainer.addEventListener('click', (e) => {
    const btn = e.target.closest('.member-tab-btn');
    if (!btn) return;
    const rawId = btn.dataset.memberId;
    const memberId = Number(rawId);
    const resolvedId = Number.isNaN(memberId) ? rawId : memberId;
    selectedMemberId = (String(selectedMemberId) === String(resolvedId)) ? null : resolvedId;
    lastTabsSignature = '';
    lastCardSignature = '';
    renderAll();
  });
}

document.querySelectorAll('.modal-overlay').forEach((overlay) => {
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeModals();
  });
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeModals();
});

auth.onAuthStateChanged((user) => {
  currentAuthUser = user;
  firestorePermissionDenied = false;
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

initTheme();
checkSiteGate();
handleRedirectResult();
setInterval(updateClock, 1000);
updateClock();
renderAll();
