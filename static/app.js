const state = { sessions: [], selected: null, source: 'all', filter: 'all', query: '', detail: null, view: 'overview' };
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
const kindLabel = { user: 'User', assistant: 'Assistant', tool_call: 'Tool call', tool_output: 'Tool output', execution: 'Run', skill: 'Skills', unknown: 'Unknown', meta: 'Meta' };
const kindIcon = { user: '↳', assistant: '✦', tool_call: '⌘', tool_output: '↪', execution: '›_', skill: '✧', unknown: '?', meta: '·' };

function sessionFiltered() {
  return state.sessions.filter(session => state.source === 'all' || session.provider === state.source);
}
function sessionReferenceIds(session) {
  return [session.id, session.resume_id].filter(Boolean);
}
function orderedSessionItems(sessions) {
  const byReference = new Map();
  const positions = new Map(sessions.map((session, index) => [session.id, index]));
  sessions.forEach(session => sessionReferenceIds(session).forEach(reference => byReference.set(reference, session)));
  const children = new Map();
  const roots = [];
  sessions.forEach(session => {
    const relation = session.subagent || {};
    const parent = byReference.get(relation.parent_thread_id);
    if (parent && parent.id !== session.id) {
      const siblings = children.get(parent.id) || [];
      siblings.push(session);
      children.set(parent.id, siblings);
    } else {
      roots.push(session);
    }
  });

  const ordered = [];
  const seen = new Set();
  const visit = (session, inheritedDepth = 0) => {
    if (seen.has(session.id)) return;
    seen.add(session.id);
    const relation = session.subagent || {};
    const parsedDepth = Number(relation.depth);
    const depth = relation.is_subagent
      ? Math.min(4, Math.max(1, Number.isFinite(parsedDepth) ? parsedDepth : inheritedDepth || 1))
      : inheritedDepth;
    ordered.push({ session, depth });
    (children.get(session.id) || [])
      .sort((first, second) => positions.get(first.id) - positions.get(second.id))
      .forEach(child => visit(child, depth + 1));
  };
  roots.sort((first, second) => positions.get(first.id) - positions.get(second.id)).forEach(session => visit(session));
  sessions.forEach(session => visit(session, Number((session.subagent || {}).depth) || 0));
  return ordered;
}
function statusLabel(status) {
  return status === 'archived' ? 'Archived' : 'Active';
}
function providerClass(provider) {
  return provider === 'Claude Code' ? 'claude' : provider === 'Copilot' ? 'copilot' : '';
}
function agentLogo(provider) {
  if (provider === 'Claude Code') {
    return '<span class="agent-logo claude" role="img" aria-label="Claude Code" title="Claude Code"><img class="agent-logo-image" src="/static/img/claude.svg" alt=""></span>';
  }
  if (provider === 'Codex') {
    return '<span class="agent-logo codex" role="img" aria-label="Codex" title="Codex"></span>';
  }
  const mark = provider === 'Copilot'
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6.5 12 3l8 3.5v11L12 21l-8-3.5z"></path><path d="m8 9 4-2 4 2v6l-4 2-4-2z"></path></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5a4.1 4.1 0 0 1 3.6 2.1l1.1 1.9 2.2-.2a4.1 4.1 0 1 1 1.8 3.8l-1.1 1.9 1.1 1.9a4.1 4.1 0 1 1-3.9 3.6l-2.2-.2-1.1 1.9a4.1 4.1 0 1 1-3.6-2.1H7.7l-1.1-1.9-2.2.2a4.1 4.1 0 1 1-1.8-3.8l1.1-1.9-1.1-1.9a4.1 4.1 0 1 1 3.9-3.6l2.2.2 1.1-1.9A4.1 4.1 0 0 1 12 3.5Z"></path><path d="m8.5 8.5 7 7m0-7-7 7"></path></svg>';
  return '<span class="agent-logo ' + providerClass(provider) + '" role="img" aria-label="' + esc(provider) + '" title="' + esc(provider) + '">' + mark + '</span>';
}
function sourceLogo(source) {
  return source === 'all' ? '' : agentLogo(source);
}
function fmtCardTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const today = new Date();
  const sameDay = date.getFullYear() === today.getFullYear()
    && date.getMonth() === today.getMonth()
    && date.getDate() === today.getDate();
  return sameDay
    ? pad(date.getHours()) + ':' + pad(date.getMinutes())
    : pad(date.getMonth() + 1) + '-' + pad(date.getDate());
}
function sessionStatusMarkup(session) {
  const archived = session.status === 'archived';
  const status = statusLabel(session.status);
  return '<span class="session-status-dot' + (archived ? ' archived' : '') + '" role="img" aria-label="' + esc(status) + '" title="' + esc(status) + '"></span><span class="session-time">' + esc(fmtCardTime(session.updated_at)) + '</span>';
}
function sessionModelMarkup(session) {
  const model = String(session.model || '').trim();
  if (!model) return '';
  return '<span class="session-meta-divider">·</span><span class="session-meta-model" title="' + esc(model) + '">' + esc(model) + '</span>';
}
function initializeSourcePills() {
  const labels = { all: 'All agents', Codex: 'Codex', 'Claude Code': 'Claude Code' };
  document.querySelectorAll('.source-pill').forEach(button => {
    const source = button.dataset.source;
    button.innerHTML = source === 'all' ? 'All' : sourceLogo(source);
    button.classList.toggle('source-all', source === 'all');
    button.title = labels[source] || source;
    button.setAttribute('aria-label', labels[source] || source);
  });
}
function setBreadcrumb(label = '') {
  const current = $('#crumb-session');
  const separator = $('#crumb-separator');
  if (!current) return;
  current.textContent = label;
  current.hidden = !label;
  if (separator) separator.hidden = !label;
  const overview = $('#crumb-overview');
  if (overview) overview.classList.toggle('active', !label);
}
function setForkAction(enabled) {
  const button = $('#fork-session');
  if (button) button.disabled = !enabled;
}
function renderSessionList() {
  const sessions = sessionFiltered();
  const orderedSessions = orderedSessionItems(sessions);
  $('#session-count').textContent = sessions.length;
  if (!sessions.length) {
    $('#session-list').innerHTML = '<div class="empty-side">没有发现符合条件的 session。<br>可通过 <code>SESSION_ROOTS</code> 添加目录。</div>';
    return;
  }
  $('#session-list').innerHTML = orderedSessions.map(({ session, depth }) => `
    <button class="session-item ${state.selected === session.id ? 'active' : ''} ${depth ? 'subagent' : ''}" style="--session-depth:${depth}" data-id="${esc(session.id)}">
      <span class="session-name">${agentLogo(session.provider)}<span class="session-name-text">${esc(session.name)}</span></span>
      <span class="session-meta">${sessionStatusMarkup(session)}${sessionModelMarkup(session)}</span>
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
    const candidate = preferredId || state.selected;
    state.selected = candidate && available.some(session => session.id === candidate) ? candidate : null;
    $('#scan-time').textContent = fmtDate(data.scanned_at);
    renderSessionList();
    if (state.selected) await selectSession(state.selected);
    else renderOverview();
  } catch (error) {
    $('#app-root').innerHTML = `<div class="error">${esc(error.message)}</div>`;
  }
}
async function selectSession(id) {
  state.selected = id;
  state.view = 'session';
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
  setBreadcrumb('');
  setForkAction(false);
  $('#app-root').innerHTML = `<div class="empty-state"><strong>No sessions found yet</strong>Agent Scope scans the standard local stores for JSONL sessions.<br><code>~/.codex/archived_sessions</code> · <code>~/.claude/projects</code><div class="discovery-note">Copilot storage varies by editor version. Add a folder to scan with <code>SESSION_ROOTS=/path/to/sessions</code> before starting the server.</div></div>`;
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
function formatOverviewDuration(milliseconds) {
  const minutes = Math.round(Math.max(0, Number(milliseconds) || 0) / 60000);
  if (!minutes) return '—';
  if (minutes < 60) return Math.max(1, minutes) + 'm';
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (hours < 24) return remainder ? hours + 'h ' + remainder + 'm' : hours + 'h';
  const days = Math.floor(hours / 24);
  const leftoverHours = hours % 24;
  return leftoverHours ? days + 'd ' + leftoverHours + 'h' : days + 'd';
}
function overviewMood(ratio, hasSignal) {
  if (!hasSignal) return { label: 'Boss,', detail: 'awaiting a signal.' };
  if (ratio < 10) return { label: 'Benevolent,', detail: 'agents breathe.' };
  if (ratio < 30) return { label: 'Considerate,', detail: 'a healthy rhythm.' };
  if (ratio < 50) return { label: 'Focused,', detail: 'a steady pace.' };
  if (ratio < 70) return { label: 'Demanding,', detail: 'wheels stay hot.' };
  return { label: 'Tyrant,', detail: 'no time off.' };
}
function overviewDayKey(date) {
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
}
function overviewStats(sessions) {
  const providers = new Map();
  const models = new Map();
  const activityByDay = new Map();
  let active = 0;
  let archived = 0;
  let subagents = 0;
  let totalEvents = 0;
  let totalSize = 0;
  let workSeconds = 0;
  let spanSeconds = 0;
  let firstTimestamp = Number.POSITIVE_INFINITY;
  let latestTimestamp = 0;

  sessions.forEach(session => {
    const provider = session.provider || 'Unknown';
    providers.set(provider, (providers.get(provider) || 0) + 1);
    const model = String(session.model || '').trim();
    if (model) models.set(model, (models.get(model) || 0) + 1);
    if (session.status === 'archived') archived += 1;
    else active += 1;
    if ((session.subagent || {}).is_subagent) subagents += 1;
    totalEvents += Number(session.event_count) || 0;
    totalSize += Number(session.size) || 0;

    const start = new Date(session.created_at).getTime();
    const end = new Date(session.updated_at).getTime();
    if (Number.isFinite(start)) firstTimestamp = Math.min(firstTimestamp, start);
    if (Number.isFinite(end)) {
      latestTimestamp = Math.max(latestTimestamp, end);
      const day = new Date(end);
      const key = overviewDayKey(day);
      const current = activityByDay.get(key) || { sessions: 0, events: 0 };
      current.sessions += 1;
      current.events += Number(session.event_count) || 0;
      activityByDay.set(key, current);
    }
    const observedWorkSeconds = Number(session.work_seconds);
    if (Number.isFinite(observedWorkSeconds)) workSeconds += Math.max(0, observedWorkSeconds);
    else if (Number.isFinite(start) && Number.isFinite(end) && end >= start) workSeconds += (end - start) / 1000;
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start) spanSeconds += (end - start) / 1000;
  });

  const anchor = new Date(latestTimestamp || Date.now());
  anchor.setHours(0, 0, 0, 0);
  const activity = [];
  for (let offset = 13; offset >= 0; offset -= 1) {
    const day = new Date(anchor);
    day.setDate(anchor.getDate() - offset);
    const value = activityByDay.get(overviewDayKey(day)) || { sessions: 0, events: 0 };
    activity.push({ label: pad(day.getMonth() + 1) + '-' + pad(day.getDate()), ...value });
  }
  const providersList = [...providers.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((first, second) => second.count - first.count || first.name.localeCompare(second.name));
  const modelsList = [...models.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((first, second) => second.count - first.count || first.name.localeCompare(second.name));
  return {
    total: sessions.length,
    active,
    archived,
    subagents,
    totalEvents,
    totalSize,
    workSeconds,
    spanSeconds,
    firstTimestamp: Number.isFinite(firstTimestamp) ? firstTimestamp : 0,
    latestTimestamp,
    providers: providersList,
    models: modelsList,
    activity,
    peakActivity: Math.max(1, ...activity.map(day => day.sessions)),
  };
}
function renderOverview() {
  state.view = 'overview';
  state.selected = null;
  state.detail = null;
  setBreadcrumb('');
  setForkAction(false);
  const sessions = sessionFiltered();
  const data = overviewStats(sessions);
  const workRatio = data.spanSeconds ? Math.min(100, Math.max(0, data.workSeconds / data.spanSeconds * 100)) : 0;
  const mood = overviewMood(workRatio, data.spanSeconds > 0);
  const providerRows = data.providers.length
    ? data.providers.map(item => {
        const width = Math.max(8, Math.round(item.count / Math.max(1, data.total) * 100));
        return '<div class="overview-row"><div class="overview-row-top"><div class="overview-row-label">' + agentLogo(item.name) + '<span>' + esc(item.name) + '</span></div><strong>' + item.count + '</strong></div><div class="overview-bar"><span style="width:' + width + '%"></span></div></div>';
      }).join('')
    : '<div class="overview-empty">No agent sessions indexed yet.</div>';
  const modelRows = data.models.length
    ? data.models.slice(0, 6).map((item, index) => {
        const width = Math.max(8, Math.round(item.count / Math.max(1, data.models[0].count) * 100));
        return '<div class="overview-row model-row"><div class="overview-row-top"><div class="overview-row-label"><span class="overview-rank">0' + (index + 1) + '</span><span class="overview-model-name" title="' + esc(item.name) + '">' + esc(item.name) + '</span></div><strong>' + item.count + '</strong></div><div class="overview-bar model-bar"><span style="width:' + width + '%"></span></div></div>';
      }).join('')
    : '<div class="overview-empty">Model metadata is not available.</div>';
  const activityBars = data.activity.map(day => {
    const height = day.sessions ? Math.max(10, Math.round(day.sessions / data.peakActivity * 100)) : 3;
    return '<div class="overview-day" title="' + esc(day.label + ' · ' + day.sessions + ' sessions · ' + day.events + ' events') + '"><div class="overview-day-bar"><span style="height:' + height + '%"></span></div><small>' + day.label + '</small></div>';
  }).join('');
  const range = data.firstTimestamp
    ? fmtDate(new Date(data.firstTimestamp).toISOString()) + ' → ' + fmtDate(new Date(data.latestTimestamp || data.firstTimestamp).toISOString())
    : 'No activity recorded yet';
  const latestSession = sessions.slice().sort((first, second) => new Date(second.updated_at).getTime() - new Date(first.updated_at).getTime())[0];
  $('#app-root').innerHTML = `
    <section class="overview-hero">
      <div class="overview-hero-copy"><h1><span class="accent">${esc(mood.label)}</span><br>${esc(mood.detail)}</h1><div class="overview-hero-foot"><span class="overview-live"><i></i> LOCAL INDEX</span><span>${data.latestTimestamp ? 'Last activity ' + esc(fmtDate(new Date(data.latestTimestamp).toISOString())) : 'Waiting for the first session'}</span></div></div>
      <div class="overview-orbit" aria-hidden="true"><div class="overview-orbit-ring" style="--work-ratio:${workRatio}%"></div><div class="overview-orbit-core"><strong>${Math.round(workRatio)}%</strong><span>WORK / SPAN</span></div><i class="orbit-dot orbit-dot-one"></i><i class="orbit-dot orbit-dot-two"></i></div>
    </section>
    <section class="overview-grid">
      <article class="panel overview-panel overview-activity"><div class="panel-head"><span class="panel-title">Activity horizon</span><span class="panel-caption">${esc(range)}</span></div><div class="overview-activity-body"><div class="overview-bars">${activityBars}</div><div class="overview-activity-note"><span><b>${fmtSize(data.totalSize)}</b> stored locally</span><span>${latestSession ? 'Latest · ' + esc(latestSession.name) : 'No latest session'}</span></div></div></article>
      <article class="panel overview-panel"><div class="panel-head"><span class="panel-title">Agent mix</span><span class="panel-caption">${data.total} sessions</span></div><div class="overview-panel-body">${providerRows}</div></article>
      <article class="panel overview-panel"><div class="panel-head"><span class="panel-title">Model roster</span><span class="panel-caption">${data.models.length} distinct</span></div><div class="overview-panel-body">${modelRows}</div></article>
    </section>`;
}
function renderMetaStrip(detail) {
  const metadata = detail.metadata || {};
  const relation = detail.subagent || {};
  const entries = [
    ...(relation.is_subagent ? [['Type', 'Sub Agent'], ['Role', relation.role], ['Agent', relation.agent_nickname], ['Depth', relation.depth]] : []),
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
function transferInfo(detail) {
  const pathValue = detail.path || '';
  const filename = (pathValue || `${detail.id}.jsonl`).split(/[\\/]/).pop() || `${detail.id}.jsonl`;
  if (detail.provider === 'Claude Code') {
    const projectRelative = detail.claude_project_suffix || '<relative-project-path>';
    const destinationCommand = `CLAUDE_PROJECT="$HOME/${projectRelative}"
PROJECT_KEY="$(printf '%s' "$CLAUDE_PROJECT" | sed 's#/#-#g')"
mkdir -p "$HOME/.claude/projects/$PROJECT_KEY"
mv "$HOME/Downloads/${filename}" "$HOME/.claude/projects/$PROJECT_KEY/${filename}"`;
    return {
      filename,
      targetPath: `$HOME/.claude/projects/$PROJECT_KEY/${filename}`,
      targetDir: '$HOME/.claude/projects/$PROJECT_KEY',
      resumeCommand: 'Open Claude Code from the same project directory',
      destinationCommand,
      claude: true,
    };
  }
  const codexPath = pathValue.match(/\/\.codex\/(sessions|archived_sessions)\/(.+)$/);
  const targetPath = detail.target_path || (codexPath ? `~/.codex/${codexPath[1]}/${codexPath[2]}` : `~/.codex/sessions/YYYY/MM/DD/${filename}`);
  const slash = targetPath.lastIndexOf('/');
  const targetDir = slash > 0 ? targetPath.slice(0, slash) : '~/.codex/sessions/YYYY/MM/DD';
  const destinationCommand = `mkdir -p ${targetDir}
mv ~/Downloads/${filename} ${targetPath}`;
  const resumeCommand = detail.resume_id ? `codex resume ${detail.resume_id}` : 'codex resume <session_id>';
  return { filename, targetPath, targetDir, resumeCommand, destinationCommand, claude: false };
}

function transferCode(label, command) {
  return `<div class="transfer-code"><div class="transfer-code-head"><span>${esc(label)}</span><button class="copy-btn" type="button" data-copy="${esc(command)}">Copy</button></div><pre><code>${esc(command)}</code></pre></div>`;
}

function renderShareView() {
  const detail = state.detail;
  setBreadcrumb('Session Transfer');
  setForkAction(false);
  const info = transferInfo(detail);
  const downloadUrl = `/api/session/download?id=${encodeURIComponent(detail.id)}`;
  const destinationCommand = info.destinationCommand;
  const destinationNote = info.claude ? '<div class="transfer-warning">The Claude project key is rebuilt from the destination machine’s $HOME. Change <code>CLAUDE_PROJECT</code> if the project lives elsewhere there.</div>' : '';
  $('#app-root').innerHTML = `
    <section class="hero transfer-hero">
      <button id="back-to-session" class="back-link" type="button">← Back to session</button>
      <h1>Continue this session elsewhere.</h1>
      <p class="hero-copy">Take the original JSONL with you. The source file stays untouched, and the destination can resume it in the agent's native storage.</p>
      <div class="transfer-summary"><span class="tag"><i class="provider-dot ${providerClass(detail.provider)}"></i>${esc(detail.provider)}</span><strong>${esc(detail.name)}</strong><span>${esc(info.filename)}</span><span>${esc(fmtSize(detail.size))}</span></div>
    </section>
    <section class="transfer-flow">
      <article class="transfer-step">
        <div class="step-number">01</div>
        <div class="step-body"><div class="step-kicker">Prepare the source</div><h2>Download the session file</h2><p>Download a read-only copy of this session's JSONL. Nothing is changed in the local session store.</p><a class="primary-btn" href="${downloadUrl}" download="${esc(info.filename)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m0 0 4-4m-4 4-4-4M5 20h14"></path></svg>Download .jsonl</a></div>
      </article>
      <article class="transfer-step">
        <div class="step-number">02</div>
        <div class="step-body"><div class="step-kicker">Move the handoff</div><h2>Send it to the other device</h2><p>Use AirDrop, a shared folder, scp, or any file transfer you already trust. Keep the filename unchanged.</p><div class="transfer-callout"><span class="callout-mark">i</span><span>The browser handoff below keeps the file on this server until the other computer downloads it.</span></div></div>
      </article>
      <article class="transfer-step transfer-choice-step">
        <div class="step-number">03</div>
        <div class="step-body"><div class="step-kicker">Choose a finish</div><h2>Terminal or browser?</h2><div class="transfer-options">
          <section class="transfer-option"><div class="option-kicker">Option A · Terminal</div><h3>Place it in the native folder</h3><p>After receiving the file on the other computer, run this there:</p>${transferCode('Destination commands', destinationCommand)}${destinationNote}</section>
          <section class="transfer-option"><div class="option-kicker">Option B · Browser handoff</div><h3>Generate a temporary link</h3><p>Open the link on the other computer. The link expires after 30 minutes and can be used to download this file.</p><button id="create-share" class="secondary-btn" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 12h8m-4-4 4 4-4 4"></path><path d="M5 5h5a4 4 0 0 1 4 4v1m5 9h-5a4 4 0 0 1-4-4v-1"></path></svg>Generate share link</button><div id="share-result"></div></section>
        </div></div>
      </article>
      <article class="transfer-step">
        <div class="step-number">04</div>
        <div class="step-body"><div class="step-kicker">Back in the agent</div><h2>Resume from the destination</h2><p>Once the file is in place, open a terminal on the other computer and run:</p>${transferCode('Resume command', info.resumeCommand)}${detail.resume_id ? '' : '<div class="transfer-warning">The native Codex session id was not found in this file. Replace <code>&lt;session_id&gt;</code> with the id Codex shows for the copied session.</div>'}</div>
      </article>
    </section>`;
  bindTransferActions();
}

function copyValue(value, button) {
  const finish = () => {
    const original = button.textContent;
    button.textContent = 'Copied';
    window.setTimeout(() => { button.textContent = original; }, 1400);
  };
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(value).then(finish).catch(() => {});
    return;
  }
  const input = document.createElement('textarea');
  input.value = value;
  input.style.position = 'fixed';
  input.style.opacity = '0';
  document.body.appendChild(input);
  input.select();
  document.execCommand('copy');
  input.remove();
  finish();
}

function createBrowserShare() {
  const button = $('#create-share');
  const result = $('#share-result');
  button.disabled = true;
  button.textContent = 'Creating link…';
  fetch('/api/share', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: state.detail.id }) })
    .then(response => response.json().then(data => ({ response, data })))
    .then(({ response, data }) => {
      if (!response.ok) throw new Error(data.error || 'Could not create share link');
      const shareUrl = new URL(`/share/${data.token}`, window.location.href).href;
      const localOnly = ['localhost', '127.0.0.1', '::1'].includes(window.location.hostname);
      const warning = localOnly
        ? '<div class="share-warning">This page is currently bound to localhost. For another computer, restart with <code>--host 0.0.0.0</code> and open the generated link using this computer’s LAN address.</div>'
        : '<div class="share-ready">The source server must stay running until the other computer finishes downloading.</div>';
      result.innerHTML = `<div class="share-result-card"><label for="share-link-input">Open this link on the other computer</label><div class="share-link-row"><input id="share-link-input" readonly value="${esc(shareUrl)}"><button id="copy-share-link" class="copy-btn" type="button">Copy</button></div><small>Temporary link · expires in 30 minutes</small>${warning}</div>`;
      $('#copy-share-link').addEventListener('click', event => copyValue(shareUrl, event.currentTarget));
      button.remove();
    })
    .catch(error => {
      result.innerHTML = `<div class="share-warning">${esc(error.message)}</div>`;
      button.disabled = false;
      button.textContent = 'Generate share link';
    });
}

function bindTransferActions() {
  $('#back-to-session').addEventListener('click', renderDetail);
  const shareButton = $('#create-share');
  if (shareButton) shareButton.addEventListener('click', createBrowserShare);
  document.querySelectorAll('.copy-btn[data-copy]').forEach(button => {
    button.addEventListener('click', () => copyValue(button.dataset.copy, button));
  });
}

function renderShareLanding(detail, token) {
  setBreadcrumb('Incoming Transfer');
  setForkAction(false);
  const info = transferInfo(detail);
  const destinationCommand = info.destinationCommand;
  const destinationNote = info.claude ? '<div class="transfer-warning">The Claude project key is rebuilt from the destination machine’s $HOME. Change <code>CLAUDE_PROJECT</code> if the project lives elsewhere there.</div>' : '';
  $('#session-count').textContent = '—';
  $('#scan-time').textContent = 'SHARED';
  $('#session-list').innerHTML = '<div class="empty-side">Shared session<br>Read-only transfer page</div>';
  $('#app-root').innerHTML = `
    <section class="hero transfer-hero share-landing-hero">
      <div class="eyebrow">Incoming session / temporary link</div>
      <h1>Bring this session onto this computer.</h1>
      <p class="hero-copy">Download the original JSONL, place it in the native folder, then resume it from your agent CLI.</p>
      <div class="transfer-summary"><span class="tag"><i class="provider-dot ${providerClass(detail.provider)}"></i>${esc(detail.provider)}</span><strong>${esc(detail.name)}</strong><span>${esc(info.filename)}</span><span>${esc(fmtSize(detail.size))}</span></div>
    </section>
    <section class="transfer-flow">
      <article class="transfer-step">
        <div class="step-number">01</div>
        <div class="step-body"><div class="step-kicker">On this computer</div><h2>Download the session</h2><p>This page only reads the shared source. It does not modify your local agent files automatically.</p><a class="primary-btn" href="/api/share/${encodeURIComponent(token)}/download" download="${esc(info.filename)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m0 0 4-4m-4 4-4-4M5 20h14"></path></svg>Download .jsonl</a></div>
      </article>
      <article class="transfer-step">
        <div class="step-number">02</div>
        <div class="step-body"><div class="step-kicker">On this computer</div><h2>Put it in the agent folder</h2><p>After the browser saves it to Downloads, run:</p>${transferCode('Destination commands', destinationCommand)}${destinationNote}</div>
      </article>
      <article class="transfer-step">
        <div class="step-number">03</div>
        <div class="step-body"><div class="step-kicker">Ready to continue</div><h2>Resume the session</h2><p>Run this command from a terminal:</p>${transferCode('Resume command', info.resumeCommand)}${detail.resume_id ? '' : '<div class="transfer-warning">Replace <code>&lt;session_id&gt;</code> with the native id if Codex does not recognize the placeholder.</div>'}</div>
      </article>
    </section>`;
  document.querySelectorAll('.copy-btn[data-copy]').forEach(button => button.addEventListener('click', () => copyValue(button.dataset.copy, button)));
}

function renderDetail() {
  const detail = state.detail;
  setBreadcrumb(detail.name);
  setForkAction(true);
  const counts = detail.counts || {};
  const tokens = detail.tokens || { available: false };
  const eventCount = detail.event_count || 0;
  const visibleEvents = getVisibleEvents();
  const status = detail.status === 'archived' ? 'archived' : 'active';
  const eventCaption = detail.truncated ? `${eventCount} normalized events · first 4,000 shown` : `${eventCount} normalized events`;
  const toolActivity = (counts.tool_call || 0) + (counts.tool_output || 0) + (counts.execution || 0);
  $('#app-root').innerHTML = `
    <section class="hero">
      <h1>${esc(detail.name)}</h1>
      <div class="hero-sub"><span class="tag"><i class="provider-dot ${providerClass(detail.provider)}"></i>${esc(detail.provider)}</span><span class="tag session-tag ${status}">${statusLabel(detail.status)}</span><span>${esc(detail.path)}</span><span class="meta-divider">·</span><span>created ${esc(fmtDate(detail.created_at))}</span><span class="meta-divider">·</span><span>updated ${esc(fmtDate(detail.updated_at))}</span></div>
      ${renderMetaStrip(detail)}
    </section>
    <section class="metrics">${metric('Messages', (counts.user || 0) + (counts.assistant || 0), 'user + assistant', 'teal')}${metric('Tool activity', toolActivity, 'calls · outputs · runs', 'amber')}${metric('Active span', formatDuration(detail.created_at, detail.updated_at), 'created → updated')}${metric('File size', fmtSize(detail.size), 'on disk')}${metric('Token total', tokens.available ? fmtToken(tokens.total) : 'Not available', tokens.available ? 'latest observed' : 'not recorded')}</section>
    <section class="token-section">${renderTokenPanel(tokens)}</section>
    ${renderReadout(detail)}
    <section class="timeline-section">
      <div class="timeline-toolbar"><div class="timeline-heading"><h2>Session timeline</h2><span id="visible-count">${visibleEvents.length} shown · ${eventCaption}</span></div><label class="search"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-4-4"></path></svg><input id="event-search" placeholder="Search this session…" value="${esc(state.query)}" /></label></div>
      <div class="filters">${filterButton('all', 'All', eventCount)}${filterButton('user', 'User', counts.user || 0)}${filterButton('assistant', 'Assistant', counts.assistant || 0)}${filterButton('skill', 'Skills', counts.skill || 0)}${filterButton('tools', 'Tools', (counts.tool_call || 0) + (counts.tool_output || 0))}${filterButton('execution', 'Runs', counts.execution || 0)}${filterButton('unknown', 'Unknown', counts.unknown || 0)}</div>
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
let activeEventModal = null;
function closeEventModal() {
  if (!activeEventModal) return;
  activeEventModal.remove();
  activeEventModal = null;
  document.body.classList.remove('modal-open');
  document.removeEventListener('keydown', handleEventModalKeydown);
}
function handleEventModalKeydown(event) {
  if (event.key === 'Escape') closeEventModal();
}
function openEventModal(eventIndex) {
  const sourceEvent = state.detail && state.detail.events && state.detail.events[eventIndex];
  if (!sourceEvent) return;
  closeEventModal();
  const text = sourceEvent.text || '(no text content)';
  const hasContent = Boolean(sourceEvent.text && sourceEvent.text.trim());
  const dataValue = sourceEvent.raw != null ? sourceEvent.raw : sourceEvent.detail;
  const hasData = dataValue != null;
  const dataText = hasData ? JSON.stringify(dataValue, null, 2) : '';
  const label = sourceEvent.label || kindLabel[sourceEvent.kind] || sourceEvent.kind;
  const dataLabel = sourceEvent.raw != null ? 'Raw JSON' : 'Event data';
  const dataMarkup = hasData
    ? '<section class="event-modal-section"><div class="event-modal-section-label">' + dataLabel + '</div><pre class="event-modal-raw">' + esc(dataText) + '</pre></section>'
    : '';
  const modal = document.createElement('div');
  modal.className = 'event-modal';
  modal.innerHTML = '<div class="event-modal-backdrop"></div><div class="event-modal-dialog" role="dialog" aria-modal="true" aria-labelledby="event-modal-title"><header class="event-modal-head"><div class="event-modal-heading"><div class="event-modal-kicker"><span class="kind-icon">' + (kindIcon[sourceEvent.kind] || '?') + '</span>' + esc(label) + '</div><h2 id="event-modal-title">' + esc(label) + '</h2><time>' + esc(fmtDate(sourceEvent.timestamp)) + '</time></div><button class="event-modal-close" type="button" aria-label="Close event details" title="Close">×</button></header><div class="event-modal-body"><section class="event-modal-section"><div class="event-modal-section-label">Content</div><div class="event-modal-content">' + esc(text) + '</div></section>' + dataMarkup + '</div></div>';
  if (!hasContent) modal.querySelector('.event-modal-body > .event-modal-section').remove();
  const modalKicker = modal.querySelector('.event-modal-kicker');
  modal.querySelector('#event-modal-title').prepend(modalKicker.querySelector('.kind-icon'));
  modalKicker.remove();
  document.body.appendChild(modal);
  activeEventModal = modal;
  document.body.classList.add('modal-open');
  document.addEventListener('keydown', handleEventModalKeydown);
  modal.querySelector('.event-modal-backdrop').addEventListener('click', closeEventModal);
  modal.querySelector('.event-modal-close').addEventListener('click', closeEventModal);
  modal.classList.add('visible');
  modal.querySelector('.event-modal-close').focus();
}
function bindEventActions() {
  document.querySelectorAll('.event-clickable').forEach(card => {
    card.addEventListener('click', () => openEventModal(Number(card.dataset.eventIndex)));
    card.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      openEventModal(Number(card.dataset.eventIndex));
    });
  });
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
  const rawValue = event.detail != null ? event.detail : event.raw;
  const long = text.length > 280 || rawValue != null;
  const eventIndex = state.detail && state.detail.events ? state.detail.events.indexOf(event) : -1;
  const label = event.label || kindLabel[event.kind] || event.kind;
  return '<article class="event event-clickable ' + esc(event.kind) + ' ' + (isMajorEvent(event) ? 'major-event' : '') + ' ' + (long ? 'has-detail' : '') + '" data-event-index="' + eventIndex + '" tabindex="0" role="button" aria-label="Open ' + esc(label) + ' details"><i class="event-dot"></i><div class="event-main"><div class="event-top"><div class="event-kind"><span class="kind-icon">' + (kindIcon[event.kind] || '?') + '</span>' + esc(label) + '</div></div><div class="event-text">' + esc(text) + '</div></div></article>';
}
function renderEvents(events) {
  if (!events.length) return '<div class="empty-state">没有匹配的事件。换一个关键词或过滤条件试试。</div>';
  return eventRows(events).map(row => {
    const ordered = [...row.events].sort((first, second) => Number(isMajorEvent(second)) - Number(isMajorEvent(first)));
    return `<div class="event-row ${row.compact ? 'compact-row' : 'major-row'}"><time class="event-group-time">${esc(fmtDate(row.events[0].timestamp))}</time><div class="event-group-cards">${ordered.map(renderEvent).join('')}</div></div>`;
  }).join('');
}
async function loadShareLanding(token) {
  $('#app-root').innerHTML = '<div class="loading">Reading shared session…</div>';
  document.querySelectorAll('.source-pill').forEach(button => { button.disabled = true; });
  try {
    const response = await fetch(`/api/share/${encodeURIComponent(token)}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not read shared session');
    renderShareLanding(data, token);
  } catch (error) {
    $('#app-root').innerHTML = `<div class="error">${esc(error.message)}</div>`;
  }
}

initializeSourcePills();
document.querySelectorAll('.source-pill').forEach(button => button.addEventListener('click', () => {
  state.source = button.dataset.source;
  document.querySelectorAll('.source-pill').forEach(item => item.classList.toggle('active', item === button));
  const available = sessionFiltered();
  const overviewActive = state.view === 'overview';
  if (!available.some(session => session.id === state.selected)) state.selected = overviewActive ? null : available[0] && available[0].id;
  renderSessionList();
  if (state.selected && !overviewActive) selectSession(state.selected);
  else if (overviewActive) renderOverview();
  else renderEmpty();
}));
$('#crumb-overview').addEventListener('click', () => {
  renderOverview();
  renderSessionList();
});
$('#fork-session').addEventListener('click', () => { if (state.detail) renderShareView(); });
$('#refresh').addEventListener('click', () => loadIndex(state.selected));
const shareToken = document.body.dataset.shareToken;
if (shareToken) loadShareLanding(shareToken);
else loadIndex();
