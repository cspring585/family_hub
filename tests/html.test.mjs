import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, safeColor, safeCalendarEmbedUrl } from '../src/html.js';

test('escapeHtml encodes HTML and quoted attribute characters', () => {
  assert.equal(escapeHtml(`<img src=x onerror="alert('x')">`), '&lt;img src=x onerror=&quot;alert(&#39;x&#39;)&quot;&gt;');
});

test('safeColor accepts six digit colors and rejects injected values', () => {
  assert.equal(safeColor('#12abEF'), '#12abEF');
  assert.equal(safeColor('red; background:url(javascript:1)'), '#0d9488');
});

test('calendar iframe URL is limited to the HTTPS Google Calendar embed path', () => {
  assert.match(safeCalendarEmbedUrl('https://calendar.google.com/calendar/embed?src=family%40example.com'), /mode=AGENDA/);
  assert.equal(safeCalendarEmbedUrl('javascript:alert(1)'), '');
  assert.equal(safeCalendarEmbedUrl('https://example.com/calendar/embed'), '');
});
