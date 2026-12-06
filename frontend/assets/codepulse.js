'use strict';

const main = document.querySelector('#main');
const notice = document.querySelector('#notice');
const scan = document.querySelector('#poll');
const bell = document.querySelector('#bell');
const bellPanel = document.querySelector('#bell-panel');
const readAll = document.querySelector('#bell-read');
const alertStorageKey = 'codepulse-alerts-read-through';
let readThrough = '';
try { readThrough = localStorage.getItem(alertStorageKey) || ''; } catch {}
const severity = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
let incidents = [];
let services = [];
let stats = {};
let generation = 0;
let refreshTimer;
let toastTimer;
let hasConnected = false;
const liveSeen = new Set();
const pendingLive = new Map();
const incidentLimit = 200;

function renderHTML(target, markup) {
  target.replaceChildren(DOMPurify.sanitize(markup, {
    USE_PROFILES: {html:true},
    RETURN_DOM_FRAGMENT: true,
    ADD_ATTR: ['target'],
    FORBID_TAGS: ['iframe','style']
  }));
}
let heroFrame = 0;

const html = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
const serviceLabel = name => /^(hackathon\s*ps|demo\s*commerce)$/i.test(name || '')
  ? 'Fault Studio'
  : (services.find(service => service.name === name)?.display_name || name || 'Unknown service');
const pretty = value => String(value ?? '').replace(/_/g, ' ');
const date = value => value && !Number.isNaN(Date.parse(value))
  ? new Date(value).toLocaleString([], {month:'short', day:'numeric', hour:'2-digit', minute:'2-digit'}) : '—';
const errors = item => (item.error_types ?? []).filter(error => error !== 'NONE');
const badge = value => `<span class="pill ${String(value).toLowerCase().replace(/[^a-z]/g, '')}">${html(pretty(value))}</span>`;
const href = (path, params) => `${path}?${new URLSearchParams(Object.entries(params).filter(([,v]) => v)).toString()}`;
const incidentURL = incident => `/incidents/${Number(incident.id)}`;
const traceURL = (trace, service) => href('/logs', {trace_id:trace, service});
const heading = (title, description = '') =>
  `<header class="page-head"><h1>${html(title)}</h1>${description ? `<p>${html(description)}</p>` : ''}</header>`;
const empty = text => `<p class="empty">${html(text)}</p>`;
const panel = (title, content, action = '') =>
  `<section class="panel"><header><h2>${html(title)}</h2>${action}</header>${content}</section>`;
const link = (url, label) => `<a href="${html(url)}" data-nav>${html(label)}</a>`;
const safeGithub = value => {
  try {
    const url = new URL(value);
    return url.origin === 'https://github.com' ? url.href : '';
  } catch { return ''; }
};
const githubLink = item => safeGithub(item.pr_url)
  ? `<a href="${html(safeGithub(item.pr_url))}" target="_blank" rel="noopener noreferrer">PR #${html(item.pr_number)}</a>`
  : badge(item.pr_status === 'none' || !item.pr_status ? 'No PR' : item.pr_status);

async function api(url, options) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : `Request failed (${response.status})`);
  return data;
}

function table(columns, rows, message) {
  return rows.length ? `<div class="table-scroll"><table><thead><tr>${columns.map(c => `<th scope="col">${html(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(cells =>
    `<tr>${cells.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : empty(message);
}

function cards(items) {
  return `<dl class="cards">${items.map(([label, value, icon]) => `<div class="card">
    <dt>${html(label)}</dt>
    <dd><span class="card-value">${html(value)}</span>
      ${icon ? `<span class="card-icon ui-icon" aria-hidden="true">${html(icon)}</span>` : ''}
    </dd>
  </div>`).join('')}</dl>`;
}

function servicesSelect(current) {
  return `<label>Service<select name="service"><option value="">All services</option>${services.map(service =>
    `<option value="${html(service.name)}" ${service.name === current ? 'selected' : ''}>${html(serviceLabel(service.name))}</option>`).join('')}</select></label>`;
}

function incidentTable(items) {
  return table(['Incident', 'Severity', 'Service', 'Detected', 'Status'], items.map(i => [
    link(incidentURL(i), pretty(errors(i).at(0) || 'Incident')) + ` <code>${html(i.trace_id)}</code>`,
    badge(i.blast_radius), html(serviceLabel(i.service_name)), date(i.detected_at), badge(i.resolved ? 'Resolved' : 'Open')
  ]), 'No incidents match these filters.');
}

function overview() {
  const bySeverity = stats.by_severity ?? {};
  const healthy = services.filter(service => service.health?.status === 'UP').length;
  const serviceCount = services.length;
  const serviceName = serviceCount === 1 ? (services[0].name === 'Default' && serviceLabel('Default') === 'Default'
    ? 'Configured backend' : serviceLabel(services[0].name))
    : `${serviceCount} monitored services`;
  const rows = services.map(service => [
    html(serviceLabel(service.name)), badge(service.health?.status || 'Unknown'), date(service.last_success)
  ]);
  const status = healthy === serviceCount && serviceCount ? 'All monitored services operational'
    : `${healthy} of ${serviceCount} services operational`;
  const hero = `<div class="hero-stage">
    <section class="diagnostics-hero editorial-hero" data-head-mode="loading">
      <div class="hero-log-wall" data-log-wall aria-hidden="true"></div>
      <div class="hero-art" aria-hidden="true">
        <div class="hero-angle"></div>
        <div class="hero-front"></div>
        <div class="hero-gaze">
          <div class="hero-gaze-body"></div>
          <div class="hero-gaze-head"></div>
        </div>
      </div>
      <div class="hero-copy">
        <p class="hero-eyebrow"><span aria-hidden="true"></span>${html(serviceName)} · Log diagnostics</p>
        <h1>Read the signal. <span>Trace the failure.</span></h1>
        <a class="editorial-hero-link" href="/logs" data-nav>Open log explorer <span aria-hidden="true">↗</span></a>
        <p class="hero-status">Follow incoming events from the first warning to the incident behind it.</p>
        <p class="editorial-health">${html(status)}</p>
      </div>
    </section>
  </div>`;
  const metrics = cards([['Open incidents', stats.open_incidents ?? 0, 'emergency'],
    ['Critical', bySeverity.CRITICAL ?? 0, 'warning'],
    ['High severity', bySeverity.HIGH ?? 0, 'priority_high'],
    ['Services online', `${healthy}/${serviceCount}`, 'monitor_heart']]);
  const recent = incidents.slice(0,6).map(i => `<a class="incident-feed-item" href="${incidentURL(i)}" data-nav>
    <span class="event-dot ${html(String(i.blast_radius).toLowerCase())}" aria-hidden="true"></span>
    <span><strong>${html(pretty(errors(i).at(0) || 'Incident'))}</strong><small>${html(i.trace_id)} · ${date(i.detected_at)}</small></span>
    ${badge(i.blast_radius)}<span class="row-arrow" aria-hidden="true">↗</span>
  </a>`).join('');
  const health = table(['Service', 'Status', 'Last sync'], rows, 'No services configured.');
  const mix = severityRing(bySeverity);
  const runningLogs = `<section class="running-logs" aria-labelledby="running-log-title">
    <header><div><h2 id="running-log-title">Recent log events</h2><p data-log-source>Latest captured logs</p></div>
      <div class="running-log-actions">
        <button type="button" data-log-pause>Pause backdrop</button>
        ${link('/logs', 'View all logs')}
      </div>
    </header>
    <div data-log-cards>${empty('Loading log events…')}</div>
  </section>`;
  return hero + runningLogs + metrics + `<div class="overview-grid">${panel('Recent incidents', recent || empty('No incidents yet.'), link('/incidents','View all'))}
    <div>${panel('Service health', health)}${panel('Severity distribution', mix)}</div></div>`;
}

let overviewLogs = [];
let overviewLogSource = '';
let overviewLogState = 'loading';
let overviewLogRequest;
let backdropPaused = false;

function logStripCard(entry, interactive) {
  const level = String(entry.level || 'Unknown').toUpperCase();
  const severityClass = ['ERROR', 'WARN', 'INFO'].includes(level) ? level.toLowerCase() : 'other';
  const label = entry.error_type && entry.error_type !== 'NONE' ? pretty(entry.error_type) : entry.service || 'Log event';
  const content = `<span class="log-card-meta"><span class="log-card-level ${severityClass}">${html(level)}</span>
    <time>${html(date(entry.timestamp))}</time></span>
    <strong>${html(label)}</strong><span class="log-card-message">${html(entry.message)}</span>`;
  return interactive && entry.trace_id
    ? `<a class="running-log-card" href="${html(traceURL(entry.trace_id, entry.source_service))}" data-nav>${content}</a>`
    : `<div class="running-log-card">${content}</div>`;
}

function syncLogPauseButtons() {
  const action = backdropPaused ? 'Resume' : 'Pause';
  document.querySelectorAll('[data-log-pause]').forEach(button => {
    button.disabled = !overviewLogs.length;
    if (button.classList.contains('workspace-log-toggle')) {
      button.setAttribute('aria-label', `${action} log backdrop`);
      button.title = `${action} log backdrop`;
      button.querySelector('.ui-icon').textContent = backdropPaused ? 'play_arrow' : 'pause';
    } else {
      button.textContent = `${action} backdrop`;
    }
  });
}

function renderRecentLogs() {
  const cards = main.querySelector('[data-log-cards]');
  if (!cards) return;
  main.querySelector('[data-log-source]').textContent = overviewLogSource || 'Latest captured logs';
  if (!overviewLogs.length) {
    const message = {loading: 'Loading log events…', empty: 'Waiting for new log events.', error: 'Log events are temporarily unavailable.'};
    renderHTML(cards, empty(message[overviewLogState]));
    return;
  }
  const row = overviewLogs.slice(0, 3).map(entry => logStripCard(entry, true)).join('');
  renderHTML(cards, `<div class="running-log-row">${row}</div>`);
}

function logBackdrop() {
  if (!overviewLogs.length) return '';
  const columns = [0, 1, 2].map(column => {
    const stack = overviewLogs.filter((_, index) => index % 3 === column);
    const entries = stack.length ? stack : overviewLogs;
    const tiles = Array.from({length: 4}, (_, index) => logStripCard(entries[index % entries.length], false)).join('');
    const repeated = `<div class="hero-log-stack">${tiles}</div>`.repeat(3);
    return `<div class="hero-log-column"><div class="hero-log-track">${repeated}</div></div>`;
  }).join('');
  return `<div class="hero-log-grid">${columns}</div>`;
}

function renderLogBackdrops(walls) {
  const markup = logBackdrop();
  for (const wall of walls) {
    wall.classList.toggle('is-paused', backdropPaused);
    renderHTML(wall, markup);
  }
}

function refreshRunningLogs() {
  if (overviewLogRequest) return;
  const source = services.find(service => serviceLabel(service.name) === 'Fault Studio');
  overviewLogSource = source ? `${serviceLabel(source.name)} · Latest captured logs` : '';
  overviewLogRequest = api(href('/api/logs', {service: source?.name, limit: 12}))
    .then(({logs}) => {
      const next = Array.isArray(logs) ? logs : [];
      if (JSON.stringify(next) === JSON.stringify(overviewLogs) && overviewLogState === 'ready') return;
      overviewLogs = next;
      overviewLogState = next.length ? 'ready' : 'empty';
      renderRecentLogs();
      renderLogBackdrops(document.querySelectorAll('[data-log-wall]'));
      syncLogPauseButtons();
    }).catch(() => {
      if (overviewLogs.length) return;
      overviewLogState = 'error';
      renderRecentLogs();
    }).finally(() => { overviewLogRequest = undefined; });
}

function severityRing(counts) {
  const colors = ['#e17591','#eaa46d','#d8be74','#9681e6'];
  const countsByLevel = severity.map(label => counts?.[label] || 0);
  const total = countsByLevel.reduce((sum,count) => sum+count,0);
  let angle = 0;
  const slices = countsByLevel.map((count,index) => {
    const start = angle;
    angle += total ? count / total * 360 : 0;
    return `${colors[index]} ${start}deg ${angle}deg`;
  });
  return `<div class="severity-mix"><div class="donut" style="--segments:${total ? slices.join(',') : 'var(--border) 0deg 360deg'}">
    <span><strong>${total}</strong><small>incidents</small></span></div><ul>${severity.map((label,index) =>
      `<li><i style="background:${colors[index]}"></i><span>${label.toLowerCase()}</span><strong>${countsByLevel[index]}</strong></li>`).join('')}</ul></div>`;
}

function incidentList(params) {
  const q = (params.get('q') || '').toLowerCase();
  const service = params.get('service') || '';
  const level = params.get('severity') || '';
  const results = incidents.filter(i => (!service || i.service_name === service)
    && (!level || i.blast_radius === level)
    && (!q || [i.trace_id, i.root_cause, ...errors(i)].some(v => String(v ?? '').toLowerCase().includes(q))));
  return heading('Incidents', 'Find a detected incident and trace the events behind it.')
    + `<form class="filters" data-filter><label>Search<input name="q" maxlength="200" value="${html(params.get('q') || '')}" placeholder="Trace, error, or root cause"></label>${servicesSelect(service)}
      <label>Severity<select name="severity"><option value="">All severities</option>${severity.map(s => `<option ${s===level?'selected':''}>${s}</option>`).join('')}</select></label><button>Apply filters</button></form>`
    + panel('Incident list', incidentTable(results));
}

async function incidentDetail(id) {
  const i = await api(`/api/incidents/${id}`);
  const raw = i.raw_logs ?? [];
  const supporting = raw.filter(log => ['ERROR','WARN'].includes(log.level) || errors(i).includes(log.error_type));
  const mode = i.root_cause?.includes('rule-based analysis') ? 'Rule-based fallback' : 'Analysis';
  return `<div class="back">${link('/incidents', '← Incidents')}</div>`
    + heading(pretty(errors(i).at(0) || 'Incident'), `${serviceLabel(i.service_name)} · ${i.trace_id} · ${date(i.detected_at)}`)
    + `<p class="legend">${badge(i.blast_radius)} ${badge(mode)} ${badge(i.resolved ? 'Resolved' : 'Open')}</p><br>`
    + `<div class="split">${panel('Root cause', `<p class="panel-body">${html(i.root_cause)}</p>`)}
      ${panel('Suggested fix', `<p class="panel-body">${html(i.fix_suggestion)}</p>`)}</div>`
    + panel('Supporting log events', logsTable(supporting.slice(0,3), false), link(traceURL(i.trace_id, i.service_name),'Open trace'))
    + panel('Incident timeline', logsTable(raw, false))
    + panel('GitHub report', `<div class="panel-body actions">${githubLink(i)} ${link(href('/pull-requests',{incident:i.id}), 'Preview incident PR')}${i.resolved ? '' : `<button type="button" data-resolve="${id}">Mark resolved</button>`}</div>`);
}

function logsTable(rows, showTrace = true) {
  const cols = showTrace ? ['Time', 'Level', 'Source', 'Trace ID', 'Message'] : ['Time', 'Level', 'Source', 'Message'];
  return table(cols, rows.map(row => [
    date(row.timestamp), badge(row.level || 'Unknown'), html(serviceLabel(row.service || row.source_service)),
    ...(showTrace ? [row.trace_id ? link(traceURL(row.trace_id,row.source_service), row.trace_id) : '—'] : []),
    `<div class="log-message">${row.error_type && row.error_type !== 'NONE' ? `<code>${html(row.error_type)}</code><br>` : ''}${html(row.message)}</div>`
  ]), 'No log events match this view.');
}

async function logsPage(params) {
  const q = params.get('q') || '';
  const service = params.get('service') || '';
  const level = params.get('level') || '';
  const trace = params.get('trace_id') || '';
  const result = await api(href('/api/logs', {q, service, level, trace_id:trace}));
  const linked = trace ? incidents.filter(i => i.trace_id === trace && (!service || i.service_name === service)) : [];
  const linkedPanel = !trace ? '' : panel('Linked incidents', linked.length ? incidentTable(linked) : empty('No linked incident in the recent incident list.'));
  return heading('Logs', 'Search recent structured events and open a trace for its full timeline.')
    + `<form class="filters" data-filter><label>Search<input name="q" maxlength="200" value="${html(q)}" placeholder="Message or error type"></label>
      <label>Trace ID<input name="trace_id" value="${html(trace)}" placeholder="Exact trace ID"></label>${servicesSelect(service)}
      <label>Level<select name="level"><option value="">All levels</option>${['ERROR','WARN','INFO','DEBUG'].map(s => `<option ${s===level?'selected':''}>${s}</option>`).join('')}</select></label><button>Apply filters</button></form>`
    + linkedPanel + panel(`${result.logs.length} of ${result.matched} matching events`, logsTable(result.logs));
}

function rank(values, label = pretty) {
  const sorted = Object.entries(values || {}).sort((a,b) => b[1]-a[1]).slice(0,8);
  const max = Math.max(1,...sorted.map(([,count]) => count));
  return sorted.length ? `<div class="panel-body">${sorted.map(([name,count]) =>
    `<div class="rank-row"><span>${html(label(name))}</span><strong>${html(count)}</strong><div><i style="width:${count / max * 100}%"></i></div></div>`).join('')}</div>`
    : empty('No activity in this period.');
}

async function analytics(params) {
  const service = params.get('service') || '';
  const hours = params.get('hours') || '';
  const data = await api(href('/api/analytics',{service,hours}));
  const timeline = data.timeline ?? [];
  const latest = timeline.at(-1)?.hour;
  const period = Math.min(Number(hours) || 24, 24);
  const hoursByKey = new Map(timeline.map(point => [point.hour, point]));
  const anchor = latest ? Date.parse(latest + ':00:00Z') : Number.NaN;
  const visible = Number.isFinite(anchor) ? Array.from({length:period}, (_,index) => {
    const hour = new Date(anchor - (period - index - 1) * 3600000).toISOString().slice(0,13);
    return hoursByKey.get(hour) || {hour,total:0};
  }) : [];
  const max = Math.max(1,...visible.map(point => point.total));
  const chart = visible.length ? `<div class="panel-body"><div class="chart" aria-label="Incidents by hour and severity">${visible.map((point, index) =>
    `<div title="${html(point.hour)} UTC · ${point.total} incidents"><div class="chart-stack">${severity.slice().reverse().map(s =>
    `<i class="${s.toLowerCase()}" style="height:${(point[s] || 0) / max * 100}%" title="${s}: ${point[s] || 0}"></i>`).join('')}</div><small>${(index % 4 === 0 || index === visible.length - 1) ? html(point.hour.slice(11) + ':00') : '&nbsp;'}</small></div>`).join('')}</div>
    <div class="legend">${severity.map(badge).join('')} <span class="muted">${visible.length} hours through latest activity · UTC</span></div></div>` : empty('No incidents in this period.');
  return heading('Analytics', 'Compare incident volume, severity, and recurring errors.')
    + `<form class="filters" data-filter>${servicesSelect(service)}<label>Range<select name="hours"><option value="">All time</option>
    ${[['1','Last hour'],['24','Last 24 hours'],['168','Last 7 days']].map(([v,n]) => `<option value="${v}" ${hours===v?'selected':''}>${n}</option>`).join('')}</select></label><button>Apply filters</button></form>`
    + cards([['Incidents',data.total],['Open',data.open],['Critical',data.by_blast_radius?.CRITICAL || 0],['PRs created',data.by_pr_status?.created || 0]])
    + `<div class="analytics-grid">${panel('Severity trend',chart)}${panel('Severity distribution',severityRing(data.by_blast_radius))}</div>`
    + `<div class="split">${panel('Top recurring errors',rank(data.by_error_type))}${panel('Incidents by service',rank(data.by_service, serviceLabel))}</div>`;
}

function groupAlerts(items) {
  const groups = new Map();
  items.forEach(i => {
    const key = JSON.stringify([i.service_name,i.blast_radius,errors(i).slice().sort()]);
    const group = groups.get(key) || {recent:i, first:i.detected_at,last:i.detected_at,count:0};
    group.first = i.detected_at < group.first ? i.detected_at : group.first;
    group.last = i.detected_at > group.last ? i.detected_at : group.last;
    group.count++;
    groups.set(key,group);
  });
  return [...groups.values()];
}

function notifications() {
  return heading('Notifications', 'Repeated incidents are grouped by service, severity and error type.')
    + panel('Alert history', table(['Group', 'Severity', 'Repeats', 'First seen', 'Last seen'], groupAlerts(incidents).map(g => [
      link(incidentURL(g.recent), pretty(errors(g.recent).at(0) || 'Incident')) + ` · ${html(serviceLabel(g.recent.service_name))}`,
      badge(g.recent.blast_radius), html(g.count), date(g.first), date(g.last)
    ]), 'No alerts have been recorded.'));
}

function renderBell() {
  const unread = incidents.filter(incident => incident.detected_at > readThrough).length;
  const count = document.querySelector('#bell-count');
  count.hidden = unread === 0;
  count.textContent = unread > 99 ? '99+' : unread;
  bell.setAttribute('aria-label', unread ? `Notifications, ${unread} unread` : 'Notifications');
  if (bellPanel.hidden) return;
  document.querySelector('#bell-summary').textContent = unread ? `${unread} unread` : 'You’re all caught up';
  readAll.disabled = unread === 0;
  const groups = groupAlerts(incidents).slice(0,6);
  const markup = groups.length ? groups.map(group => {
    const incident = group.recent;
    const title = pretty(errors(incident).at(0) || 'Incident');
    return `<a data-nav class="bell-item${group.last > readThrough ? ' unread' : ''}" href="${incidentURL(incident)}">
      <span class="bell-dot" aria-hidden="true"></span>
      <span class="bell-item-copy"><strong>${html(title)}</strong>
        <small>${html(serviceLabel(incident.service_name))} · ${date(group.last)}${group.count > 1 ? ` · ${group.count} occurrences` : ''}</small>
      </span>
      ${badge(incident.blast_radius)}
    </a>`;
  }).join('') : empty('No notifications yet.');
  renderHTML(document.querySelector('#bell-items'), markup);
}

function setBellOpen(open) {
  bellPanel.hidden = !open;
  bell.setAttribute('aria-expanded', String(open));
  if (open) renderBell();
}

async function pullRequests(params) {
  const id = Number(params.get('incident'));
  const show = Number.isSafeInteger(id) && id > 0;
  const preview = show ? await api(`/api/incidents/${id}/pr-preview`) : null;
  const active = preview?.pending || preview?.pr_status === 'created';
  const create = !preview ? '' : panel('Review incident report', `<div class="panel-body">
    <p><strong>${html(preview.title)}</strong></p><p class="muted">${html(preview.repo || 'Target repository is not configured')}</p>
    <pre class="report">${html(preview.report)}</pre>
    ${active ? `<p>${preview.pending ? 'Creating the PR…' : githubLink(preview)}</p>` :
      !preview.enabled ? `<p class="muted">${badge('Setup required')} Configure ${(preview.missing_settings || ['server credentials']).map(name => `<code>${html(name)}</code>`).join(' and ')} on the server to open GitHub PRs.</p>` :
      `<form class="actions" data-pr="${id}"><label class="secret">Operator key<input name="operator" type="password" required autocomplete="off"></label><button class="primary">Approve and create PR</button></form>`}
    <p data-pr-result class="muted" role="status"></p>
    </div>`, link(incidentURL({id}),'Back to incident'));
  return heading('GitHub PRs', 'Review and approve incident reports before they are opened on GitHub.') + create
    + panel('Recent incident reports', table(['Incident', 'Severity', 'GitHub status', 'Report'], incidents.slice(0,30).map(i => [
      link(incidentURL(i), pretty(errors(i).at(0) || 'Incident')), badge(i.blast_radius), githubLink(i), link(href('/pull-requests',{incident:i.id}),'Preview')
    ]), 'No incidents available to report.'));
}

function activePath() {
  return location.pathname.startsWith('/incidents/') ? '/incidents' : location.pathname;
}

async function render(animate = false) {
  const current = ++generation;
  const params = new URLSearchParams(location.search);
  const path = activePath();
  const navigation = [...document.querySelectorAll('nav [data-nav]')];
  document.querySelector('#page-name').textContent = navigation.find(a => a.pathname === path)?.getAttribute('aria-label') || 'Overview';
  navigation.forEach(a => {
    if (a.pathname === path) a.setAttribute('aria-current','page');
    else a.removeAttribute('aria-current');
  });
  try {
    let markup;
    if (/^\/incidents\/\d+$/.test(location.pathname)) markup = await incidentDetail(Number(location.pathname.split('/').at(-1)));
    else if (path === '/incidents') markup = incidentList(params);
    else if (path === '/logs') markup = await logsPage(params);
    else if (path === '/analytics') markup = await analytics(params);
    else if (path === '/notifications') markup = notifications();
    else if (path === '/pull-requests') markup = await pullRequests(params);
    else markup = overview();
    if (current !== generation) return;
    const previousWall = path === '/' ? main.querySelector('[data-log-wall]') : null;
    const previousLogs = path === '/' ? main.querySelector('.running-logs') : null;
    renderHTML(main, markup);
    if (previousWall && previousLogs) {
      main.querySelector('[data-log-wall]')?.replaceWith(previousWall);
      main.querySelector('.running-logs')?.replaceWith(previousLogs);
    } else if (path === '/') {
      renderRecentLogs();
      renderLogBackdrops(main.querySelectorAll('[data-log-wall]'));
      syncLogPauseButtons();
    }
    updateHeroScroll();
    prepareDoctorHero();
    if (animate) {
      main.classList.remove('enter');
      requestAnimationFrame(() => main.classList.add('enter'));
    }
  } catch (error) {
    if (current === generation) {
      const message = document.createElement('p');
      message.className = 'error-state';
      message.textContent = error.message;
      main.replaceChildren(message);
    }
  }
}

function updateHeroScroll() {
  const hero = main.querySelector('.diagnostics-hero');
  if (!hero) return;
  const availableScroll = document.documentElement.scrollHeight - innerHeight;
  const travel = Math.max(1, Math.min(190, availableScroll));
  const progress = Math.min(1, Math.max(0, scrollY / travel));
  const eased = progress * progress * (3 - 2 * progress);
  hero.style.setProperty('--doctor-shift', `${eased * 100}%`);
  hero.dataset.doctorPose = progress >= .55 ? 'front' : 'angle';
}

function scheduleHeroScroll() {
  if (heroFrame) return;
  heroFrame = requestAnimationFrame(() => {
    heroFrame = 0;
    updateHeroScroll();
  });
}

const reducedGazeMotion = matchMedia('(prefers-reduced-motion: reduce)');
let gazeFrame = 0;
let gazePointer;
let doctorModule;
let doctorHead;

function renderGaze(hero) {
  const normalize = (value, size) => Math.max(-1, Math.min(1, value / size * 2 - 1));
  const x = gazePointer ? normalize(gazePointer.clientX, innerWidth) : 0;
  const y = gazePointer ? normalize(gazePointer.clientY, innerHeight) : 0;
  const active = doctorHead?.turn(hero.querySelector('.hero-gaze-head'), x, y);
  hero.dataset.headMode = active ? '3d' : 'image';
}

function prepareDoctorHero() {
  const hero = main.querySelector('.diagnostics-hero');
  if (!hero) return;
  if (doctorHead) {
    renderGaze(hero);
    return;
  }
  doctorModule ??= import('/assets/doctor-head-3d.js?v=steady-3d').then(module => {
    doctorHead = module.createDoctorHead();
  }).catch(() => {});
  void doctorModule.then(() => {
    if (hero.isConnected) renderGaze(hero);
  });
}

function lookTowardPointer({clientX, clientY}) {
  gazePointer = {clientX, clientY};
  if (gazeFrame) return;
  gazeFrame = requestAnimationFrame(() => {
    gazeFrame = 0;
    const hero = main.querySelector('.diagnostics-hero');
    if (hero && doctorHead) renderGaze(hero);
  });
}

function resetGaze() {
  cancelAnimationFrame(gazeFrame);
  gazeFrame = 0;
  gazePointer = undefined;
  const hero = main.querySelector('.diagnostics-hero');
  if (hero && doctorHead) renderGaze(hero);
}

window.addEventListener('pointermove', event => {
  if (event.pointerType !== 'touch' && !reducedGazeMotion.matches) lookTowardPointer(event);
}, {passive:true});
window.addEventListener('pointerdown', event => {
  if (event.pointerType === 'touch' && !event.target.closest('a, button, input, select, textarea')) {
    lookTowardPointer(event);
  }
}, {passive:true});
document.documentElement.addEventListener('pointerleave', event => {
  if (event.pointerType !== 'touch') resetGaze();
}, {passive:true});
window.addEventListener('blur', resetGaze);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) resetGaze();
});
reducedGazeMotion.addEventListener('change', resetGaze);

function navigate(url) {
  setBellOpen(false);
  history.pushState({}, '', url);
  window.scrollTo(0, 0);
  void render(true);
}

const sidebarViewport = matchMedia('(max-width: 620px)');
const sidebarToggle = document.querySelector('.sidebar-toggle');
const shell = document.querySelector('.shell');
let desktopSidebarOpen = false;
let mobileSidebarOpen = false;

function syncSidebar() {
  const open = sidebarViewport.matches ? mobileSidebarOpen : desktopSidebarOpen;
  const label = open ? 'Collapse sidebar' : 'Expand sidebar';
  shell.dataset.sidebarOpen = String(open);
  sidebarToggle.setAttribute('aria-expanded', String(open));
  sidebarToggle.setAttribute('aria-label', label);
  sidebarToggle.title = label;
}

sidebarToggle.addEventListener('click', () => {
  if (sidebarViewport.matches) mobileSidebarOpen = !mobileSidebarOpen;
  else desktopSidebarOpen = !desktopSidebarOpen;
  syncSidebar();
});
sidebarViewport.addEventListener('change', syncSidebar);
syncSidebar();

async function refresh() {
  const [fetched, fetchedServices, fetchedStats] = await Promise.all([
    api(`/api/incidents?limit=${incidentLimit}`), api('/api/services'), api('/api/stats')
  ]);
  for (const incident of fetched) pendingLive.delete(incident.id);
  incidents = [...fetched, ...pendingLive.values()].sort((a,b) =>
    b.detected_at.localeCompare(a.detected_at) || b.id - a.id).slice(0,incidentLimit);
  services = fetchedServices;
  stats = fetchedStats;
  renderBell();
  void refreshRunningLogs();
}

function refreshSoon() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(async () => {
    try {
      await refresh();
      if (!main.querySelector(':focus') && !main.querySelector('[data-pr] input')?.value) await render();
    } catch (error) { showNotice(error.message); }
  },800);
}

function showNotice(message) {
  notice.textContent = message;
  notice.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { notice.hidden = true; },4500);
}

function receiveIncident(incident) {
  if (liveSeen.has(incident.id) || incidents.some(item => item.id === incident.id)) return;
  if (liveSeen.size >= 300) liveSeen.delete(liveSeen.values().next().value);
  if (pendingLive.size >= incidentLimit) pendingLive.delete(pendingLive.keys().next().value);
  liveSeen.add(incident.id);
  pendingLive.set(incident.id, incident);
  incidents = [incident, ...incidents].slice(0,incidentLimit);
  renderBell();
  if (incident.detected_at > readThrough && !bell.classList.contains('has-new-alert')) {
    bell.classList.add('has-new-alert');
    setTimeout(() => bell.classList.remove('has-new-alert'), 950);
  }
}

function connect() {
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  const dot = document.querySelector('#connection-dot');
  const label = document.querySelector('#connection-text');
  ws.onopen = () => {
    dot.classList.add('live');
    label.textContent = 'Live';
    if (hasConnected) refreshSoon();
    hasConnected = true;
  };
  ws.onmessage = ({data}) => {
    const message = JSON.parse(data);
    if (message.type === 'new_incident') receiveIncident(message.incident);
    if (['new_incident','log_update','pr_update','resolved'].includes(message.type)) refreshSoon();
  };
  ws.onclose = () => {
    dot.classList.remove('live');
    label.textContent = 'Reconnecting';
    setTimeout(connect,3000);
  };
}

document.addEventListener('click', async event => {
  const pauseLogs = event.target.closest('[data-log-pause]');
  if (pauseLogs) {
    backdropPaused = !backdropPaused;
    document.querySelectorAll('[data-log-wall]').forEach(wall => wall.classList.toggle('is-paused', backdropPaused));
    syncLogPauseButtons();
    return;
  }
  const a = event.target.closest('a[data-nav]');
  if (a && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
    event.preventDefault();
    if (sidebarViewport.matches && a.closest('#workspace-nav')) {
      mobileSidebarOpen = false;
      syncSidebar();
    }
    navigate(a.href);
  }
  const resolve = event.target.closest('[data-resolve]');
  if (resolve) {
    resolve.disabled = true;
    try {
      await api(`/api/incidents/${resolve.dataset.resolve}/resolve`, {method:'POST'});
      await refresh();
      await render();
    } catch (error) { showNotice(error.message); resolve.disabled = false; }
  }
});

main.addEventListener('submit', async event => {
  const form = event.target;
  if (form.matches('[data-filter]')) {
    event.preventDefault();
    navigate(href(location.pathname, Object.fromEntries(new FormData(form))));
  }
  if (form.matches('[data-pr]')) {
    event.preventDefault();
    const button = form.querySelector('button');
    const input = form.elements.operator;
    const result = main.querySelector('[data-pr-result]');
    button.disabled = true;
    const key = input.value;
    input.value = '';
    try {
      await api(`/api/incidents/${form.dataset.pr}/create-pr`, {method:'POST',headers:{'X-PR-Operator-Token':key}});
      result.textContent = 'GitHub PR creation started.';
      await render();
    } catch (error) { result.textContent = error.message; button.disabled = false; }
  }
});

bell.addEventListener('click', () => setBellOpen(bellPanel.hidden));
readAll.addEventListener('click', () => {
  readThrough = incidents.reduce((latest, incident) =>
    incident.detected_at > latest ? incident.detected_at : latest, readThrough);
  try { localStorage.setItem(alertStorageKey, readThrough); } catch {}
  renderBell();
});
document.addEventListener('pointerdown', event => {
  if (!bellPanel.hidden && !event.target.closest('.bell-wrap')) setBellOpen(false);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !bellPanel.hidden) {
    setBellOpen(false);
    bell.focus();
  }
});
window.addEventListener('storage', event => {
  if (event.key !== alertStorageKey) return;
  readThrough = event.newValue || '';
  renderBell();
});

scan.addEventListener('click', async () => {
  scan.disabled = true;
  try {
    await api('/api/analyze-now',{method:'POST'});
    showNotice('Log scan requested.');
    setTimeout(refreshSoon,1500);
  } catch (error) { showNotice(error.message); }
  finally { setTimeout(() => {scan.disabled = false;},1500); }
});
window.addEventListener('popstate', () => { setBellOpen(false); void render(); });
window.addEventListener('scroll', scheduleHeroScroll, {passive:true});
window.addEventListener('resize', scheduleHeroScroll);
refresh().then(() => render(true)).catch(error => { main.textContent = error.message; });
setInterval(refreshSoon,30000);
connect();
