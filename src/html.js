export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

export function safeColor(value, fallback = '#0d9488') {
  const color = String(value ?? '');
  return /^#[0-9a-f]{6}$/i.test(color) ? color : fallback;
}

export function safeCalendarEmbedUrl(value) {
  try {
    const url = new URL(String(value ?? ''));
    if (url.protocol !== 'https:' || url.hostname !== 'calendar.google.com' || !/^\/calendar\/(?:u\/\d+\/)?embed\/?$/.test(url.pathname)) return '';
    url.searchParams.set('mode', 'AGENDA');
    return url.toString();
  } catch {
    return '';
  }
}
