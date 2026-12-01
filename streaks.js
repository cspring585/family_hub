function getLocalDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getYesterdayDateKey(date = new Date()) {
  const d = new Date(date);
  d.setDate(d.getDate() - 1);
  return getLocalDateKey(d);
}

function getStreakAndRewardInfo(task) {
  const today = getLocalDateKey();
  const yesterday = getYesterdayDateKey();
  const min = Number(task.dynamic?.min) || 2;
  const max = Number(task.dynamic?.max) || 10;

  let activeStreak = 0;
  if (task.lastCompleted === today || task.lastCompleted === yesterday) {
    activeStreak = task.streak || 1;
  }

  const effectiveStreak = task.lastCompleted === today ? activeStreak : activeStreak + 1;
  const step = Math.max(1, Math.round((max - min) / 4));
  const earned = task.type === 'dynamic'
    ? Math.max(min, max - ((effectiveStreak - 1) * step))
    : (Number(task.points) || 0);

  return { earned, effectiveStreak, activeStreak };
}
