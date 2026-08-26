const state = { sessions: [], selected: null, source: 'all', filter: 'all', query: '', detail: null };
const $ = selector => document.querySelector(selector);
const esc = (value = '') => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'
}[char]));
const pad = value => String(value).padStart(2, '0');
const comma = value => String(Math.round(Number(value) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const fmtSize = bytes => {
  const value = Number(bytes) || 0;
  return value < 1024 ? `${value} B` : value < 1048576 ? `${(value / 1024).toFixed(1)} KB` : `${(value / 1048576).toFixed(1)} MB`;
};
const fmtToken = value => value == null ? '—' : comma(value);
const fmtDate = value => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
const kindLabel = { user: 'User', assistant: 'Assistant', tool_call: 'Tool call', tool_output: 'Tool output', execution: 'Run', unknown: 'Unknown', meta: 'Meta' };
const kindIcon = { user: '↳', assistant: '✦', tool_call: '⌘', tool_output: '↪', execution: '›_', unknown: '?', meta: '·' };

function sessionFiltered() {
  return state.sessions.filter(session => state.source === 'all' || session.provider === state.source);
}
function statusLabel(status) {
  return status === 'archived' ? 'Archived' : 'Active';
}
function providerClass(provider) {
  return provider === 'Claude Code' ? 'claude' : provider === 'Copilot' ? 'copilot' : '';
}
function renderSessionList() {
  const sessions = sessionFiltered();
  $('#session-count').textContent = sessions.length;
  if (!sessions.length) {
    $('#session-list').innerHTML = '<div class="empty-side">没有发现符合条件的 session。<br>可通过 <code>SESSION_ROOTS</code> 添加目录。</div>';
    return;
  }
  $('#session-list').innerHTML = sessions.map(session => `
    <button class="session-item ${state.selected === session.id ? 'active' : ''}" data-id="${esc(session.id)}">
      <span class="session-name">${esc(session.name)}</span>
      <span class="session-meta"><i class="provider-dot ${providerClass(session.provider)}"></i>${esc(session.provider)} <span>·</span> ${esc(fmtDate(session.updated_at))}</span>
      <span class="session-state ${session.status === 'archived' ? 'archived' : ''}">${statusLabel(session.status)}</span>
    </button>
  `).join('');
  document.querySelectorAll('.session-item').forEach(button => button.addEventListener('click', () => selectSession(button.dataset.id)));
}
async function loadIndex(preferredId) {
  $('#app-root').innerHTML = '<div class="loading">Scanning local stores…</div>';
  try {
    const response = await fetch('/api/sessions');
    if (!response.ok) throw new Error('Could not load sessions');
    const data = await response.json();
    state.sessions = data.sessions || [];
    const available = sessionFiltered();
    state.selected = preferredId || state.selected || (available[0] && available[0].id) || null;
    $('#scan-time').textContent = fmtDate(data.scanned_at);
    renderSessionList();
    if (state.selected && state.sessions.some(session => session.id === state.selected)) await selectSession(state.selected);
    else { state.selected = null; renderEmpty(); }
  } catch (error) {
    $('#app-root').innerHTML = `<div class="error">${esc(error.message)}</div>`;
  }
}
async function selectSession(id) {
  state.selected = id;
  state.detail = null;
  renderSessionList();
  $('#app-root').innerHTML = '<div class="loading">Reading session events…</div>';
  try {
    const response = await fetch(`/api/session?id=${encodeURIComponent(id)}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not read session');
    state.detail = data;
    renderDetail();
  } catch (error) {
    $('#app-root').innerHTML = `<div class="error">${esc(error.message)}</div>`;
  }
}
function renderEmpty() {
  $('#app-root').innerHTML = `<div class="empty-state"><strong>No sessions found yet</strong>Trace scans the standard local stores for JSONL sessions.<br><code>~/.codex/archived_sessions</code> · <code>~/.claude/projects</code><div class="discovery-note">Copilot storage varies by editor version. Add a folder to scan with <code>SESSION_ROOTS=/path/to/sessions</code> before starting the server.</div></div>`;
}
function metric(label, value, note, cls = '') {
  return `<div class="metric ${cls}"><div class="metric-label">${esc(label)}</div><div class="metric-value">${esc(value)}</div><div class="metric-note">${esc(note)}</div></div>`;
}
function formatDuration(start, end) {
  const from = new Date(start).getTime();
  const to = new Date(end).getTime();
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return '—';
  const minutes = Math.round((to - from) / 60000);
  if (minutes < 1) return '< 1 min';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder ? `${hours}h ${remainder}m` : `${hours}h`;
}
function renderMetaStrip(detail) {
  const metadata = detail.metadata || {};
  const entries = [
    ['Workspace', metadata.workspace], ['Model', metadata.model], ['Branch', metadata.branch],
    ['Version', metadata.version], ['Origin', metadata.origin], ['Source', metadata.source],
  ].filter(([, value]) => value);
  if (!entries.length) return '';
  return `<div class="meta-strip">${entries.map(([label, value]) => `<span><b>${esc(label)}</b><code title="${esc(value)}">${esc(value)}</code></span>`).join('')}</div>`;
}
function renderTokenPanel(tokens) {
  if (!tokens || !tokens.available) {
    return '<div class="panel token-panel"><div class="panel-head"><span class="panel-title">Token usage</span><span class="panel-caption">not recorded in this session</span></div><div class="token-empty"><strong>Not available</strong><span>This session format does not expose token counts.</span></div></div>';
  }
  const contextPercent = Number.isFinite(Number(tokens.context_percent)) ? Math.min(100, Math.max(0, Number(tokens.context_percent))) : 0;
  const contextNote = tokens.context_window ? `${fmtToken(tokens.context_tokens)} / ${fmtToken(tokens.context_window)} context` : 'latest observed context';
  const contextLabel = tokens.context_percent == null ? 'context % unavailable' : String(contextPercent) + '% of window';
  return `<div class="panel token-panel"><div class="panel-head"><span class="panel-title">Token usage</span><span class="panel-caption">${esc(tokens.source || 'session metadata')}</span></div><div class="token-grid"><div><span class="token-label">Input</span><strong>${fmtToken(tokens.input)}</strong></div><div><span class="token-label">Output</span><strong>${fmtToken(tokens.output)}</strong></div><div><span class="token-label">Cached input</span><strong>${fmtToken(tokens.cached_input)}</strong></div><div><span class="token-label">Total</span><strong>${fmtToken(tokens.total)}</strong></div></div><div class="token-meter"><span style="width:${contextPercent}%"></span></div><div class="token-foot"><span>${esc(contextNote)}</span><span>${esc(contextLabel)}</span></div></div>`;
}
function renderReadout(detail) {
  const readout = detail.readout || {};
  if (!readout.first_request && !readout.last_response) return '';
  const panel = (title, text, cls) => `<div class="panel readout ${cls}"><div class="panel-head"><span class="panel-title">${title}</span><span class="panel-caption">derived from timeline</span></div><div class="readout-text">${esc(text || '—')}</div></div>`;
  return `<section class="readout-grid">${panel('Opening request', readout.first_request, 'opening-request')}${panel('Latest response', readout.last_response, 'latest-response')}</section>`;
}
function renderDetail() {
  const detail = state.detail;
  const counts = detail.counts || {};
  const tokens = detail.tokens || { available: false };
  const eventCount = detail.event_count || 0;
  const visibleEvents = getVisibleEvents();
  const status = detail.status === 'archived' ? 'archived' : 'active';
  const eventCaption = detail.truncated ? `${eventCount} normalized events · first 4,000 shown` : `${eventCount} normalized events`;
  const toolActivity = (counts.tool_call || 0) + (counts.tool_output || 0) + (counts.execution || 0);
  $('#app-root').innerHTML = `
    <section class="hero">
      <div class="eyebrow">Selected session / ${esc(detail.id)}</div>
      <h1>${esc(detail.name)}</h1>
      <div class="hero-sub"><span class="tag"><i class="provider-dot ${providerClass(detail.provider)}"></i>${esc(detail.provider)}</span><span class="tag session-tag ${status}">${statusLabel(detail.status)}</span><span>${esc(detail.path)}</span><span class="meta-divider">·</span><span>created ${esc(fmtDate(detail.created_at))}</span><span class="meta-divider">·</span><span>updated ${esc(fmtDate(detail.updated_at))}</span></div>
      ${renderMetaStrip(detail)}
    </section>
    <section class="metrics">${metric('Messages', (counts.user || 0) + (counts.assistant || 0), 'user + assistant', 'teal')}${metric('Tool activity', toolActivity, 'calls · outputs · runs', 'amber')}${metric('Active span', formatDuration(detail.created_at, detail.updated_at), 'created → updated')}${metric('File size', fmtSize(detail.size), 'on disk')}${metric('Token total', tokens.available ? fmtToken(tokens.total) : 'Not available', tokens.available ? 'latest observed' : 'not recorded')}</section>
    <section class="token-section">${renderTokenPanel(tokens)}</section>
    ${renderReadout(detail)}
    <section class="timeline-section">
      <div class="timeline-toolbar"><div class="timeline-heading"><h2>Session timeline</h2><span id="visible-count">${visibleEvents.length} shown · ${eventCaption}</span></div><label class="search"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-4-4"></path></svg><input id="event-search" placeholder="Search this session…" value="${esc(state.query)}" /></label></div>
      <div class="filters">${filterButton('all', 'All', eventCount)}${filterButton('user', 'User', counts.user || 0)}${filterButton('assistant', 'Assistant', counts.assistant || 0)}${filterButton('tools', 'Tools', (counts.tool_call || 0) + (counts.tool_output || 0))}${filterButton('execution', 'Runs', counts.execution || 0)}${filterButton('unknown', 'Unknown', counts.unknown || 0)}</div>
      <div id="timeline" class="timeline">${renderEvents(visibleEvents)}</div>
    </section>`;
  $('#event-search').addEventListener('input', event => { state.query = event.target.value; renderTimelineOnly(); });
  document.querySelectorAll('.filter').forEach(button => button.addEventListener('click', () => { state.filter = button.dataset.filter; renderDetail(); }));
  bindEventActions();
}
function filterButton(key, label, count) {
  return `<button class="filter ${state.filter === key ? 'active' : ''}" data-filter="${key}">${label}<span class="count">${count}</span></button>`;
}
function getVisibleEvents() {
  const query = state.query.trim().toLowerCase();
  return (state.detail.events || []).filter(event => {
    const filterOk = state.filter === 'all' || (state.filter === 'tools' ? ['tool_call', 'tool_output'].includes(event.kind) : event.kind === state.filter);
    const searchable = `${event.label || ''} ${event.text || ''} ${JSON.stringify(event.detail || event.raw || '')}`.toLowerCase();
    return filterOk && (!query || searchable.includes(query));
  });
}
function bindEventActions() {
  document.querySelectorAll('.event-action').forEach(button => button.addEventListener('click', () => {
    const event = button.closest('.event');
    event.classList.toggle('expanded');
    button.setAttribute('aria-expanded', String(event.classList.contains('expanded')));
  }));
}
function renderTimelineOnly() {
  const events = getVisibleEvents();
  const count = $('#visible-count');
  if (count) count.textContent = `${events.length} shown`;
  const timeline = $('#timeline');
  if (timeline) timeline.innerHTML = renderEvents(events);
  bindEventActions();
}
function sameMoment(first, second) {
  const firstTime = new Date(first.timestamp).getTime();
  const secondTime = new Date(second.timestamp).getTime();
  return Number.isFinite(firstTime) && Number.isFinite(secondTime) && Math.abs(secondTime - firstTime) <= 8000;
}
function isMajorEvent(event) {
  return ['user', 'assistant', 'execution', 'tool_output'].includes(event.kind);
}
function eventRows(events) {
  const rows = [];
  events.forEach(event => {
    const current = rows[rows.length - 1];
    const previous = current && current.events[current.events.length - 1];
    if (current && previous && sameMoment(previous, event)) current.events.push(event);
    else rows.push({ events: [event] });
  });
  return rows.map(row => ({ ...row, compact: row.events.every(event => !isMajorEvent(event)) }));
}
function renderEvent(event) {
  const text = event.text || '(no text content)';
  const detail = event.detail || event.raw;
  const jsonDetail = detail ? esc(JSON.stringify(detail, null, 2)) : '';
  const long = text.length > 280 || Boolean(detail);
  const actionLabel = jsonDetail ? 'Expand details' : 'Show more';
  const actionIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg>';
  const detailMarkup = jsonDetail ? '<pre class="raw-detail">' + jsonDetail + '</pre>' : '';
  const actionMarkup = long ? '<div class="event-tools"><button class="event-action" type="button" aria-label="' + esc(actionLabel) + '" title="' + esc(actionLabel) + '" aria-expanded="false">' + actionIcon + '</button></div>' : '';
  return `<article class="event ${esc(event.kind)} ${isMajorEvent(event) ? 'major-event' : ''} ${long ? 'has-detail' : ''}"><i class="event-dot"></i><div class="event-main"><div class="event-top"><div class="event-kind"><span class="kind-icon">${kindIcon[event.kind] || '?'}</span>${esc(event.label || kindLabel[event.kind] || event.kind)}</div></div><div class="event-text">${esc(text)}</div>${detailMarkup}${actionMarkup}</div></article>`;
}
function renderEvents(events) {
  if (!events.length) return '<div class="empty-state">没有匹配的事件。换一个关键词或过滤条件试试。</div>';
  return eventRows(events).map(row => {
    const ordered = [...row.events].sort((first, second) => Number(isMajorEvent(second)) - Number(isMajorEvent(first)));
    return `<div class="event-row ${row.compact ? 'compact-row' : 'major-row'}"><time class="event-group-time">${esc(fmtDate(row.events[0].timestamp))}</time><div class="event-group-cards">${ordered.map(renderEvent).join('')}</div></div>`;
  }).join('');
}
document.querySelectorAll('.source-pill').forEach(button => button.addEventListener('click', () => {
  state.source = button.dataset.source;
  document.querySelectorAll('.source-pill').forEach(item => item.classList.toggle('active', item === button));
  const available = sessionFiltered();
  if (!available.some(session => session.id === state.selected)) state.selected = available[0] && available[0].id;
  renderSessionList();
  if (state.selected) selectSession(state.selected);
  else renderEmpty();
}));
$('#refresh').addEventListener('click', () => loadIndex(state.selected));
loadIndex();
