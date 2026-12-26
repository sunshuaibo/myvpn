const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const esc = (value = '') => String(value).replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[char]);
const adminIndex = location.pathname.indexOf('/admin');
const BASE_PATH = adminIndex >= 0 ? location.pathname.slice(0, adminIndex).replace(/\/$/, '') : '';
const API_ROOT = `${BASE_PATH}/api`;
const state = {
  accessToken: localStorage.getItem('myvpn.accessToken'),
  refreshToken: localStorage.getItem('myvpn.refreshToken'),
  user: null, view: 'overview', analyticsCategory: 'all', domainRules: [], domainCategories: [], users: [], nodes: [], subscriptions: [], patches: [], observedNodes: { items: [], summary: null, days: 30, includeIgnored: false }, importSources: [], nodeHealth: { summary: null, config: null, running: false },
  tokens: {}, pages: { users: 1, nodes: 1, subscriptions: 1, patches: 1, audit: 1, analytics: 1, announcements: 1, 'client-config': 1, crashes: 1, 'device-list': 1, feedback: 1 },
};
let deviceRefreshTimer = null;
let nodeRefreshTimer = null;
let deviceListTimer = null;
let nodeLoadBusy = 0; let deviceListBusy = 0; let devicesBusy = 0;
let nodeReqSeq = 0; let deviceListReqSeq = 0; let devicesReqSeq = 0; let observedReqSeq = 0;
let feedbackTypingTimer = null;
const titles = { overview: ['DASHBOARD', '概览'], 'device-list': ['DEVICES', '设备列表'], devices: ['DEVICES', '设备在线'], users: ['IDENTITIES', '用户管理'], nodes: ['INFRASTRUCTURE', '节点管理'], subscriptions: ['ACCESS', '订阅管理'], patches: ['DISTRIBUTION', '补丁通道'], audit: ['TRACEABILITY', '审计日志'], analytics: ['INSIGHTS', '访问排行'], announcements: ['BROADCAST', '公告通知'], 'client-config': ['CLIENT', '客户端配置'], downloads: ['DISTRIBUTION', '软件下载'], crashes: ['DIAGNOSTICS', '诊断日志'], feedback: ['SUPPORT', '问题反馈'], 'domain-categories': ['CLASSIFY', '域名分类'] };

function saveSession(payload) {
  state.accessToken = payload.accessToken;
  state.refreshToken = payload.refreshToken;
  state.user = payload.user ?? state.user;
  localStorage.setItem('myvpn.accessToken', payload.accessToken);
  localStorage.setItem('myvpn.refreshToken', payload.refreshToken);
}

function clearSession() {
  state.accessToken = null; state.refreshToken = null; state.user = null;
  localStorage.removeItem('myvpn.accessToken'); localStorage.removeItem('myvpn.refreshToken');
}

async function refreshSession() {
  if (!state.refreshToken) throw new Error('登录已过期');
  const response = await fetch(`${API_ROOT}/auth/refresh`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken: state.refreshToken }),
  });
  if (!response.ok) { clearSession(); showLogin(); throw new Error('登录已过期，请重新登录'); }
  const payload = await response.json();
  saveSession(payload);
  return payload;
}

async function api(path, { method = 'GET', body, retry = true, responseType = 'json', timeoutMs = 30000, signal } = {}) {
  const headers = {};
  if (state.accessToken) headers.authorization = `Bearer ${state.accessToken}`;
  let payload = body;
  if (body !== undefined && !(body instanceof FormData)) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const controller = new AbortController();
  let timedOut = false;
  const timer = timeoutMs > 0 ? setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs) : null;
  const onAbort = () => { try { controller.abort(); } catch {} };
  if (signal) { if (signal.aborted) controller.abort(); else signal.addEventListener('abort', onAbort, { once: true }); }
  try {
    const response = await fetch(`${API_ROOT}${path}`, { method, headers, body: payload, credentials: 'same-origin', signal: controller.signal });
    if (response.status === 401 && retry && state.refreshToken && path !== '/auth/refresh') {
      await refreshSession();
      return await api(path, { method, body, retry: false, responseType, timeoutMs, signal });
    }
    if (!response.ok) {
      let problem;
      try { problem = await response.json(); } catch { problem = null; }
      const error = new Error(problem?.error?.message || `请求失败（${response.status}）`);
      error.code = problem?.error?.code; error.details = problem?.error?.details; error.status = response.status;
      if (response.status === 401 && path !== '/auth/login') { clearSession(); showLogin(); }
      throw error;
    }
    if (response.status === 204) return null;
    if (responseType === 'blob') return await response.blob();
    if (responseType === 'text') return await response.text();
    return await response.json();
  } catch (error) {
    if (timedOut) { const timeoutError = new Error(`请求超时（${Math.max(1, Math.round(timeoutMs / 1000))} 秒），请检查网络后重试`); timeoutError.code = 'TIMEOUT'; throw timeoutError; }
    if (signal?.aborted || controller.signal.aborted) { const abortError = new Error('请求已取消'); abortError.code = 'ABORTED'; throw abortError; }
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

function toast(message, type = 'success') {
  const item = document.createElement('div');
  item.className = `toast ${type}`; item.dataset.testid = `toast-${type}`; item.textContent = message;
  $('#toast-region').append(item);
  setTimeout(() => item.remove(), 4200);
}

function formatDate(value, withTime = true) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('zh-CN', withTime
    ? { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }
    : { year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

function formatFullDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(date);
}

function formatClock(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
}

// 设备列表「软件状态 / VPN 状态」：离线显示最后离线时间（显式上报/超时估算），在线保留历史上次离线；悬停显示完整时间与来源。
function deviceStatusCell(online, onlineLabel, offlineAt, source, estimated) {
  const clockAt = offlineAt ? formatClock(offlineAt) : '';
  const shortAt = offlineAt ? formatDate(offlineAt, true) : '';
  const fullAt = offlineAt ? formatFullDate(offlineAt) : '';
  const sourceLabel = estimated || source === 'timeout' ? '超时估算（最后心跳 + 有效超时）' : (source === 'explicit' ? '即时上报' : '');
  const tip = fullAt ? `${fullAt}${sourceLabel ? ` · ${sourceLabel}` : ''}` : '';
  if (online) {
    return `<span class="chip" style="white-space:nowrap">${esc(onlineLabel)}</span>${offlineAt ? `<div class="cell-sub" title="${esc(tip)}">上次离线 ${esc(shortAt)}${estimated ? '（估算）' : ''}</div>` : ''}`;
  }
  if (!offlineAt) return '<span class="chip" style="white-space:nowrap">离线</span>';
  const shortSource = estimated || source === 'timeout' ? '超时估算' : (source === 'explicit' ? '即时上报' : '');
  return `<span class="chip" style="white-space:nowrap">离线 · 最后 ${esc(clockAt)}</span><div class="cell-sub" title="${esc(tip)}">${esc(shortSource || '离线')}</div>`;
}

function domainDisplayHost(hostValue) {
  const host = String(hostValue || '');
  if (host === 'ip:legacy') return '旧版未识别域名流量';
  if (host.startsWith('ip:')) return `IP ${host.slice(3)}`;
  return host;
}

function domainCategoryBadge(row) {
  const name = row.categoryDisplayName || row.categoryName || row.category || '未分类';
  const color = /^#[0-9a-f]{6}$/i.test(String(row.categoryColor || '')) ? row.categoryColor : '#94a3b8';
  return `<span class="domain-cat-badge" style="--cat-color:${esc(color)}" title="域名分类：${esc(name)}"><i></i>${esc(name)}</span>`;
}

function formatBytes(value) {
  const bytes = Number(value || 0);
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** index).toFixed(index ? 1 : 0)} ${units[index]}`;
}
// 概览流量卡使用十进制 SI 单位（与后台/用户核算的 1.61 GB、2.32 GB 口径一致，避免二进制 GiB 显示成 1.5/2.2 GB 引起误读）
function formatTrafficBytes(value) {
  const bytes = Number(value || 0);
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1000)), units.length - 1);
  return `${(bytes / 1000 ** index).toFixed(index ? 2 : 0)} ${units[index]}`;
}

function datetimeLocal(value) {
  if (!value) return '';
  const date = new Date(value);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function roleBadge(role) { return `<span class="badge ${role === 'admin' ? 'admin' : ''}">${role === 'admin' ? '管理员' : '用户'}</span>`; }
function statusBadge(active, activeText = '正常', disabledText = '禁用') { return `<span class="badge ${active ? 'active' : 'disabled'}">${active ? activeText : disabledText}</span>`; }
function emptyRow(columns, text = '暂无数据') { return `<tr><td colspan="${columns}" class="empty-row">${esc(text)}</td></tr>`; }
function loadingRow(columns) { return `<tr><td colspan="${columns}" class="loading-row">正在加载真实数据…</td></tr>`; }

// 静默刷新/局部更新工具：内容相同完全不碰 DOM；只替换变化的区块/行，保留滚动位置与焦点
function setHtmlIfChanged(element, html) {
  if (!element) return false;
  if (element.innerHTML === html) return false;
  element.innerHTML = html; return true;
}
function createRowFromHtml(html) {
  const holder = document.createElement('tbody'); holder.innerHTML = String(html).trim();
  return holder.firstElementChild;
}
function renderKeyedRows(body, rows, { diff = false, emptyHtml = '' } = {}) {
  if (!body) return false;
  if (!rows.length) {
    if (diff && body.__emptyHtml === emptyHtml && body.children.length <= 1) return false;
    if (!diff || body.innerHTML !== emptyHtml) body.innerHTML = emptyHtml;
    body.__emptyHtml = emptyHtml; return true;
  }
  const canDiff = diff && body.children.length > 0 && [...body.children].every((row) => row.dataset.rowKey !== undefined && row.__rowHtml !== undefined);
  if (!canDiff) {
    body.innerHTML = rows.map((row) => row.html).join('');
    [...body.children].forEach((element, index) => { element.__rowHtml = rows[index].html; });
    body.__emptyHtml = null; return true;
  }
  let changed = false;
  const existing = new Map([...body.children].map((element) => [String(element.dataset.rowKey), element]));
  const desired = [];
  for (const row of rows) {
    let element = existing.get(String(row.key));
    if (!element) { element = createRowFromHtml(row.html); element.__rowHtml = row.html; changed = true; }
    else if (element.__rowHtml !== row.html) { const replacement = createRowFromHtml(row.html); replacement.__rowHtml = row.html; element.replaceWith(replacement); element = replacement; changed = true; }
    desired.push(element);
  }
  const wanted = new Set(desired);
  for (const old of [...body.children]) if (!wanted.has(old)) { old.remove(); changed = true; }
  for (let index = 0; index < desired.length; index += 1) {
    const current = body.children[index];
    if (current !== desired[index]) { body.insertBefore(desired[index], current || null); changed = true; }
  }
  body.__emptyHtml = null; return changed;
}
function isAutoRefreshBlocked(viewSelector) {
  if (document.hidden) return true;
  if (document.querySelector('#modal')?.open) return true;
  const active = document.activeElement;
  if (active && active.closest?.(viewSelector) && ['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON', 'A'].includes(active.tagName)) return true;
  return false;
}

function showLogin() {
  $('#app-shell').hidden = true; $('#login-view').hidden = false;
  $('#login-error').textContent = '';
}

function showShell() {
  $('#login-view').hidden = true; $('#app-shell').hidden = false;
  $('#user-email').textContent = state.user.email;
  $('#user-email').title = state.user.email;
  $('#user-role').textContent = state.user.role === 'admin' ? '管理员' : '普通用户';
  $('#user-avatar').textContent = state.user.email.charAt(0).toUpperCase();
const allowed = state.user.role === 'admin' ? ['overview', 'users', 'nodes', 'subscriptions', 'patches', 'audit', 'analytics', 'announcements', 'client-config', 'crashes', 'devices', 'downloads', 'device-list', 'feedback', 'domain-categories'] : ['subscriptions'];
  $$('.nav-item').forEach((button) => { button.hidden = !allowed.includes(button.dataset.view); });
  navigate(allowed.includes(state.view) ? state.view : allowed[0]);
}

async function navigate(view) {
  state.view = view;
  if (view !== 'feedback') closeFeedbackSocket();
  $$('.view').forEach((section) => { section.hidden = section.id !== `view-${view}`; });
  $$('.nav-item').forEach((button) => button.classList.toggle('active', button.dataset.view === view));
  $('#page-eyebrow').textContent = titles[view][0]; $('#page-title').textContent = titles[view][1];
const loaders = { overview: loadOverview, 'device-list': loadDeviceList, devices: loadDevices, users: loadUsers, nodes: loadNodes, subscriptions: loadSubscriptions, patches: loadPatches, audit: loadAudit, analytics: loadAnalytics, announcements: loadAnnouncements, 'client-config': loadClientConfig, downloads: loadDownloads, crashes: loadCrashes, feedback: loadFeedback, 'domain-categories': loadDomainCategories };
  try { await loaders[view](); } catch (error) { toast(error.message, 'error'); }
  if (deviceRefreshTimer) { clearInterval(deviceRefreshTimer); deviceRefreshTimer = null; }
  if (nodeRefreshTimer) { clearInterval(nodeRefreshTimer); nodeRefreshTimer = null; }
  if (deviceListTimer) { clearInterval(deviceListTimer); deviceListTimer = null; }
if (view === 'device-list') {
  deviceListTimer = setInterval(() => {
    if (state.view !== 'device-list' || deviceListBusy > 0 || isAutoRefreshBlocked('#view-device-list')) return;
    loadDeviceList({ auto: true }).catch(() => {});
  }, 5000);
}
if (view === 'nodes') {
  nodeRefreshTimer = setInterval(() => {
    // 自动刷新静默：不显示 loading、不刷新「用户使用过的节点」、不打断正在操作的下拉/输入/按钮焦点
    if (state.view !== 'nodes' || nodeLoadBusy > 0 || isAutoRefreshBlocked('#view-nodes')) return;
    loadNodes({ auto: true }).catch(() => {});
  }, 5000);
}
if (view === 'devices') {
  deviceRefreshTimer = setInterval(() => {
    if (state.view !== 'devices' || devicesBusy > 0 || isAutoRefreshBlocked('#view-devices')) return;
    loadDevices({ auto: true }).catch(() => {});
  }, 5000);
}
}

function openModal({ title, subtitle = '', body, submitText = '保存', testid = 'modal-form', onSubmit }) {
  const modal = $('#modal');
  $('#modal-content').innerHTML = `<form id="modal-form" data-testid="${testid}"><div class="modal-head"><div><h2>${esc(title)}</h2><p class="muted">${esc(subtitle)}</p></div><button type="button" class="modal-close" data-modal-close aria-label="关闭">×</button></div><div id="modal-fields">${body}</div><p class="form-error" id="modal-error" data-testid="modal-error"></p><div class="modal-actions"><button type="button" class="button secondary" data-modal-close>取消</button><button type="submit" class="button primary" data-testid="modal-submit">${esc(submitText)}</button></div></form>`;
  $$('[data-modal-close]', modal).forEach((button) => button.addEventListener('click', () => modal.close()));
  $('#modal-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = $('[type="submit"]', event.currentTarget);
    submit.disabled = true; $('#modal-error').textContent = '';
    try {
      const afterClose = await onSubmit(new FormData(event.currentTarget), event.currentTarget);
      modal.close();
      if (typeof afterClose === 'function') afterClose();
    }
    catch (error) { $('#modal-error').textContent = error.message; }
    finally { submit.disabled = false; }
  });
  modal.showModal();
}

function confirmAction(title, message, confirmText = '确认') {
  $('#confirm-title').textContent = title; $('#confirm-message').textContent = message; $('#confirm-ok').textContent = confirmText;
  const dialog = $('#confirm-dialog'); dialog.showModal();
  return new Promise((resolve) => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'), { once: true }));
}

function pagination(target, data, kind) {
  const element = $(target); if (!element) return;
  const html = !data ? '' : data.totalPages <= 1
    ? `<span>共 ${data.total} 条</span>`
    : `<span>共 ${data.total} 条 · ${data.page}/${data.totalPages} 页</span><button class="button secondary small" data-page-kind="${kind}" data-page="${data.page - 1}" ${data.page <= 1 ? 'disabled' : ''}>上一页</button><button class="button secondary small" data-page-kind="${kind}" data-page="${data.page + 1}" ${data.page >= data.totalPages ? 'disabled' : ''}>下一页</button>`;
  if (element.__paginationHtml === html) return;
  element.innerHTML = html; element.__paginationHtml = html;
}

async function loadOverview() {
  $('#stats-cards').innerHTML = emptyRow(1, '正在加载…');
  const stats = await api('/stats/overview');
  const live = await api('/stats/live');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const ranking = await api(`/analytics/domains?from=${today}&to=${today}&limit=10`);
  const deviceTrafficToday = stats.deviceTrafficToday || { upload: 0, download: 0, total: 0 };
  const domainTrafficToday = stats.domainTrafficToday || { upload: 0, download: 0, total: 0 };
  const cards = [
    ['设备总数', stats.devices.total, `今日新增 ${stats.devices.today} · 近 7 日新增 ${stats.devices.last7Days}`, '♙'],
    ['今日新增设备', stats.devices.today, '今日首次上报的匿名设备', '↗'],
    ['节点数量', stats.nodes.total, `已启用 ${stats.nodes.enabled} 个`, '⌘'],
    ['今日累计流量', formatTrafficBytes(deviceTrafficToday.total), `<span class="stat-note-line" data-testid="stat-device-traffic-today"><strong>设备流量（心跳汇总）</strong> · ↑ ${formatTrafficBytes(deviceTrafficToday.upload)} · ↓ ${formatTrafficBytes(deviceTrafficToday.download)}</span><span class="stat-note-line" data-testid="stat-domain-traffic-today">域名流量（客户端域名统计）：↑ ${formatTrafficBytes(domainTrafficToday.upload)} · ↓ ${formatTrafficBytes(domainTrafficToday.download)}</span>`, '↕'],
    ['当前在线设备流量', formatTrafficBytes(live.currentTraffic.total), `设备最近上报（心跳/实时）· ↑ ${formatTrafficBytes(live.currentTraffic.upload)} · ↓ ${formatTrafficBytes(live.currentTraffic.download)}`, '⇄'],
  ];
  $('#stats-cards').innerHTML = cards.map(([label, value, note, icon]) => `<article class="stat-card"><div class="stat-top"><span>${label}</span><span class="stat-icon">${icon}</span></div><div class="stat-value" data-testid="stat-${label}">${value}</div><div class="stat-note">${note}</div></article>`).join('');
  renderChart(stats.deviceTrend);
  const total = stats.protocolDistribution.reduce((sum, item) => sum + item.count, 0);
  $('#protocol-distribution').innerHTML = stats.protocolDistribution.length ? stats.protocolDistribution.map((item) => `<div class="protocol-item"><div class="protocol-meta"><span>${esc(item.protocol)}</span><span>${item.count} 个</span></div><progress class="bar" max="${total}" value="${item.count}" aria-label="${esc(item.protocol)} ${item.count} 个"></progress></div>`).join('') : '<p class="muted">暂无节点，请先创建节点。</p>';
  renderSiteRanking(ranking.items || []);
}

function renderSiteRanking(items) {
  const body = $('#site-ranking-body');
  if (!body) return;
  if (!items.length) { body.innerHTML = emptyRow(5, '今日暂无访问记录'); return; }
  body.innerHTML = items.map((row, index) => {
    const host = String(row.host || '');
    const isIp = host.startsWith('ip:');
    const display = domainDisplayHost(host);
    const letter = isIp ? 'IP' : host.slice(0, 1).toUpperCase();
    const icon = isIp ? '' : `<img class="site-favicon" data-host="${esc(host)}" src="https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64" alt="" loading="lazy">`;
    return `<tr data-ranking-host="${esc(host)}"><td class="mono">#${index + 1}</td><td><div class="site-cell"><span class="site-icon">${esc(letter)}${icon}</span><span class="site-name">${esc(display)}</span></div></td><td>${domainCategoryBadge(row)}</td><td>${Number(row.requests || 0).toLocaleString()}</td><td><div>${formatBytes(row.upload || 0)} ↑ · ${formatBytes(row.download || 0)} ↓</div></td></tr>`;
  }).join('');
  $$('#site-ranking-body img.site-favicon').forEach((img) => img.addEventListener('error', () => {
    if (!img.dataset.tried) {
      img.dataset.tried = '1';
      img.src = `https://icons.duckduckgo.com/ip3/${encodeURIComponent(img.dataset.host || '')}.ico`;
    } else {
      img.style.display = 'none';
    }
  }));
}

function renderChart(items) {
  if (!items.length) { $('#registration-chart').innerHTML = '<div class="chart-empty">暂无趋势数据</div>'; return; }
  const width = 760, height = 230, left = 36, top = 20, bottom = 38, right = 12;
  const max = Math.max(1, ...items.map((item) => item.count));
  const x = (index) => left + index * ((width - left - right) / (items.length - 1));
  const y = (count) => top + (max - count) * ((height - top - bottom) / max);
  const points = items.map((item, index) => `${x(index).toFixed(1)},${y(item.count).toFixed(1)}`).join(' ');
  const area = `M ${x(0)} ${height - bottom} L ${points.replaceAll(',', ' ').replaceAll(' ', ' ')} L ${x(items.length - 1)} ${height - bottom} Z`;
  const lines = [0, .5, 1].map((ratio) => `<line x1="${left}" y1="${top + ratio * (height - top - bottom)}" x2="${width - right}" y2="${top + ratio * (height - top - bottom)}" stroke="#283140" stroke-dasharray="3 5"/>`).join('');
  const dots = items.map((item, index) => `<circle cx="${x(index)}" cy="${y(item.count)}" r="3" fill="#a797ff"><title>${item.date}: ${item.count}</title></circle>`).join('');
  const labels = items.map((item, index) => index % 3 === 0 || index === items.length - 1 ? `<text x="${x(index)}" y="${height - 12}" fill="#68758a" font-size="10" text-anchor="middle">${item.date.slice(5)}</text>` : '').join('');
  $('#registration-chart').innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="近14天设备数量趋势" data-testid="registration-svg"><defs><linearGradient id="chartGradient" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8b7cf8" stop-opacity=".35"/><stop offset="1" stop-color="#8b7cf8" stop-opacity="0"/></linearGradient></defs>${lines}<path d="${area}" fill="url(#chartGradient)"/><polyline points="${points}" fill="none" stroke="#a797ff" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>${dots}${labels}<text x="4" y="${top + 4}" fill="#68758a" font-size="10">${max}</text><text x="18" y="${height - bottom + 4}" fill="#68758a" font-size="10">0</text></svg>`;
}

function auditRowShort(row) { return `<tr><td>${formatDate(row.createdAt)}</td><td>${esc(row.actorEmail || '系统')}</td><td><span class="chip">${esc(row.action)}</span></td><td>${esc(row.targetType)} #${esc(row.targetId || '—')}</td><td class="mono">${esc(row.ip || '—')}</td></tr>`; }

function deviceListRowHtml(row) {
  const softwareStatus = deviceStatusCell(row.softwareOnline, '软件在线', row.lastAppOfflineAt, row.lastAppOfflineSource, row.lastAppOfflineEstimated);
  const vpnStatus = deviceStatusCell(row.vpnOnline, 'VPN 在线', row.lastVpnOfflineAt, row.lastVpnOfflineSource, row.lastVpnOfflineEstimated);
  const policy = row.banned ? '<div class="cell-sub">已封禁</div>' : (row.note ? `<div class="cell-sub">${esc(row.note)}</div>` : '');
  return `<tr data-row-key="${esc(row.deviceId)}" data-device-row="${esc(row.deviceId)}" class="${(state.feedback.deviceHighlight === row.deviceId) ? 'device-row-highlight' : ''}"><td class="mono">${esc(row.deviceId)}</td><td>${esc(row.deviceModel || '未知型号')}<div class="cell-sub">${esc(row.deviceName || '')}</div>${policy}</td><td>${esc(row.platform)} / ${esc(row.appVersion)}</td><td class="mono">${esc(row.lastIp || '—')}${row.ipLocation ? `<div class="cell-sub">IP属地：${esc(row.ipLocation)}</div>` : ''}</td><td>${softwareStatus}</td><td>${vpnStatus}</td><td>${row.vpnOnline ? esc(row.nodeName || row.nodeKey || '未连接') : '未连接'}</td><td class="mono" title="${esc(row.fingerprint)}">${esc(row.fingerprint ? row.fingerprint.slice(0, 12) + '…' : '—')}</td><td>${formatDate(row.firstSeenAt)}</td><td>${formatDate(row.lastSeenAt)}</td><td class="align-right"><div class="actions"><button class="button secondary small" data-action="device-history" data-id="${esc(row.deviceId)}" data-testid="device-history-button">访问历史</button><button class="button secondary small" data-action="device-policy" data-id="${esc(row.deviceId)}">设置</button><button class="button secondary small" data-action="device-notify" data-id="${esc(row.deviceId)}">发通知</button><button class="button ghost small" data-action="device-delete" data-id="${esc(row.deviceId)}">删除</button></div></td></tr>`;
}

async function loadDeviceList(options = {}) {
  const auto = options.auto === true; const body = $('#device-list-body');
  if (auto && (deviceListBusy > 0 || state.view !== 'device-list')) return;
  const seq = ++deviceListReqSeq; deviceListBusy += 1;
  try {
    if (!auto && body && state.view === 'device-list') body.innerHTML = loadingRow(11);
    const search = (state.deviceListSearch || '').trim();
    const data = await api(`/admin/devices?page=${state.pages['device-list'] || 1}&pageSize=30&search=${encodeURIComponent(search)}`);
    if (seq !== deviceListReqSeq) return;
    if (auto && state.view !== 'device-list') return;
    state.deviceList = data.items;
    const rows = data.items.map((row) => ({ key: String(row.deviceId), html: deviceListRowHtml(row) }));
    renderKeyedRows(body, rows, { diff: auto, emptyHtml: emptyRow(11, '暂无设备') });
    pagination('#device-list-pagination', data.pagination, 'device-list');
  } catch (error) {
    if (auto) return;
    if (seq === deviceListReqSeq && body && state.view === 'device-list') body.innerHTML = emptyRow(11, error.message);
    throw error;
  } finally { deviceListBusy = Math.max(0, deviceListBusy - 1); }
}

let trafficChartInstance = null;
let trafficChartQuery = '';
let echartsPromise = null;

function ensureECharts() {
  if (window.echarts) return Promise.resolve(window.echarts);
  if (!echartsPromise) {
    echartsPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'echarts.min.js';
      script.async = true;
      script.onload = () => resolve(window.echarts);
      script.onerror = () => reject(new Error('图表库加载失败'));
      document.head.appendChild(script);
    });
  }
  return echartsPromise;
}

function renderTrafficChart(items, bucketMinutes = 1, resetZoom = false) {
  const box = $('#traffic-chart');
  if (!box) return;
  if (!window.echarts) {
    box.innerHTML = '<div class="muted compact">图表库加载失败，请刷新页面</div>';
    return;
  }
  if (!items.length) {
    if (trafficChartInstance) { trafficChartInstance.dispose(); trafficChartInstance = null; }
    box.innerHTML = '<div class="muted compact">暂无流量数据</div>';
    return;
  }
  if (!trafficChartInstance) trafficChartInstance = window.echarts.init(box);
  const rate = (bytes) => Number(bytes || 0) * 8 / (bucketMinutes * 60 * 1e6);
  const inbound = items.map((item) => [new Date(item.minute).getTime(), rate(item.download)]);
  const outbound = items.map((item) => [new Date(item.minute).getTime(), rate(item.upload)]);
  const option = {
    animation: false,
    color: ['#57dd73', '#6b7cff'],
    grid: { left: 62, right: 20, top: 42, bottom: 48 },
    legend: { top: 4, right: 20, data: ['进(Mbps)', '出(Mbps)'], textStyle: { color: '#aab4c5', fontSize: 12 } },
    tooltip: {
      trigger: 'axis', axisPointer: { type: 'line' },
      backgroundColor: 'rgba(18,24,34,.96)', borderColor: '#354052', textStyle: { color: '#e5ebf5', fontSize: 12 },
      valueFormatter: (value) => `${Number(value || 0).toFixed(2)} Mbps`,
    },
    xAxis: {
      type: 'time', boundaryGap: false,
      axisLine: { lineStyle: { color: '#2c3648' } }, axisTick: { show: false },
      axisLabel: { color: '#7d8aa0', hideOverlap: true },
      splitLine: { show: false },
    },
    yAxis: {
      type: 'value', name: 'Mbps', nameTextStyle: { color: '#7d8aa0', fontSize: 11 },
      axisLabel: { color: '#7d8aa0', formatter: '{value} Mbps' },
      splitLine: { lineStyle: { color: 'rgba(125,138,160,.15)', type: 'dashed' } },
    },
    series: [
      { name: '进(Mbps)', type: 'line', showSymbol: false, data: inbound, lineStyle: { width: 1.6 }, sampling: 'lttb', emphasis: { focus: 'series' } },
      { name: '出(Mbps)', type: 'line', showSymbol: false, data: outbound, lineStyle: { width: 1.6 }, sampling: 'lttb', emphasis: { focus: 'series' } },
    ],
  };
  if (resetZoom) {
    option.dataZoom = [{
      type: 'inside', xAxisIndex: 0, filterMode: 'none',
      zoomOnMouseWheel: true, moveOnMouseWheel: false, moveOnMouseMove: true,
      start: 0, end: 100, throttle: 50,
    }];
  }
  trafficChartInstance.setOption(option, { notMerge: resetZoom, lazyUpdate: true });
  requestAnimationFrame(() => trafficChartInstance?.resize());
}

window.addEventListener('resize', () => trafficChartInstance?.resize());

async function loadDevices(options = {}) {
  const auto = options.auto === true;
  if (auto && (devicesBusy > 0 || state.view !== 'devices')) return;
  const seq = ++devicesReqSeq; devicesBusy += 1;
  try {
    const [live, history, candidates] = await Promise.all([api('/stats/live'), api('/stats/device-history'), api('/admin/devices/candidates')]);
    if (seq !== devicesReqSeq) return;
    if (auto && state.view !== 'devices') return;
    setHtmlIfChanged($('#device-live-cards'), [
      ['软件在线', live.softwareOnline, 'App 前台心跳有效', '◉'],
      ['VPN 在线', live.vpnOnline, '当前已连接 VPN', '⇄'],
      ['今日新增设备', live.todayNew, '今日首次上报', '＋'],
      ['设备总数', live.totalDevices, '匿名安装设备', '◈'],
      ['当前连接流量', formatBytes(live.currentTraffic.total), `↑ ${formatBytes(live.currentTraffic.upload)} · ↓ ${formatBytes(live.currentTraffic.download)}`, '↕'],
    ].map(([label, value, note, icon]) => `<article class="stat-card"><div class="stat-top"><span>${label}</span><span class="stat-icon">${icon}</span></div><div class="stat-value">${value}</div><div class="stat-note">${note}</div></article>`).join(''));
    renderKeyedRows($('#live-node-body'), live.byNode.map((row) => ({ key: String(row.nodeKey || row.nodeName || ''), html: `<tr data-row-key="${esc(row.nodeKey || row.nodeName || '')}"><td>${esc(row.nodeName || row.nodeKey)}<div class="cell-sub mono">${esc(row.nodeKey)}</div></td><td>${row.devices}</td></tr>` })), { diff: auto, emptyHtml: emptyRow(2, '当前没有 VPN 在线设备') });
    const versions = new Map();
    for (const row of live.byVersion.software) {
      const key = `${row.platform}|${row.appVersion}`;
      const item = versions.get(key) || { platform: row.platform, appVersion: row.appVersion, software: 0, vpn: 0 };
      item.software = row.devices; versions.set(key, item);
    }
    for (const row of live.byVersion.vpn) {
      const key = `${row.platform}|${row.appVersion}`;
      const item = versions.get(key) || { platform: row.platform, appVersion: row.appVersion, software: 0, vpn: 0 };
      item.vpn = row.devices; versions.set(key, item);
    }
    renderKeyedRows($('#live-version-body'), [...versions.values()].map((row) => ({ key: `${row.platform}|${row.appVersion}`, html: `<tr data-row-key="${esc(row.platform)}|${esc(row.appVersion)}"><td>${esc(row.platform)} / ${esc(row.appVersion)}</td><td>${row.software}</td><td>${row.vpn}</td></tr>` })), { diff: auto, emptyHtml: emptyRow(3, '暂无在线版本数据') });
    renderKeyedRows($('#live-device-body'), live.devices.map((row) => ({ key: String(row.deviceId), html: `<tr data-row-key="${esc(row.deviceId)}"><td class="mono">${esc(row.deviceId)}</td><td>${esc(row.deviceModel || '未知型号')}<div class="cell-sub">${esc(row.deviceName || '')}</div></td><td>${esc(row.platform)} / ${esc(row.appVersion)}</td><td>${row.vpnConnected ? '<span class="chip">VPN 在线</span>' : '<span class="chip">软件在线</span>'}</td><td>${esc(row.nodeName || row.nodeKey || '—')}</td><td>${formatDate(row.lastSeenAt)}</td></tr>` })), { diff: auto, emptyHtml: emptyRow(6, '当前没有在线设备') });
    renderKeyedRows($('#device-history-body'), history.daily.map((row) => ({ key: String(row.day), html: `<tr data-row-key="${esc(row.day)}"><td>${esc(row.day)}</td><td>${row.newDevices}</td><td>${row.activeDevices}</td><td>${row.vpnDevices}</td></tr>` })), { diff: auto, emptyHtml: emptyRow(4, '暂无设备历史数据') });
    const mergeRows = candidates.items.flatMap((group) => {
      const target = group.devices[0];
      return group.devices.slice(1).map((source) => ({ key: String(source.deviceId), html: `<tr data-row-key="${esc(source.deviceId)}"><td class="mono">${esc(group.fingerprint.slice(0, 16))}…</td><td class="mono">${esc(source.deviceId)}<div class="cell-sub">合并目标：${esc(target.deviceId)}</div></td><td>${esc(source.platform)} / ${esc(source.appVersion)}</td><td>${formatDate(source.lastSeenAt)}</td><td class="align-right"><button class="button secondary small" data-action="device-merge" data-source="${esc(source.deviceId)}" data-target="${esc(target.deviceId)}">合并到最新设备</button></td></tr>` })) ;
    });
    renderKeyedRows($('#merge-candidates-body'), mergeRows, { diff: auto, emptyHtml: emptyRow(5, '暂无重复设备候选') });
    // 自动静默刷新不重绘图表 canvas，避免闪烁；图表在进入页面/手动刷新时加载
    if (!auto) await loadTrafficChart().catch(() => {});
  } catch (error) {
    if (auto) return;
    toast(error.message, 'error'); throw error;
  } finally { devicesBusy = Math.max(0, devicesBusy - 1); }
}

let trafficMode = 'preset';
let trafficMinutes = 60;
let trafficFrom = '';
let trafficTo = '';

function localInputValue(ms) {
  const d = new Date(ms); const pad = (v) => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fillTrafficRange(minutes) {
  const to = new Date(); to.setSeconds(0, 0);
  const from = new Date(to.getTime() - minutes * 60000);
  const fromInput = $('#traffic-from'); const toInput = $('#traffic-to');
  if (fromInput) fromInput.value = localInputValue(from.getTime());
  if (toInput) toInput.value = localInputValue(to.getTime());
}

function setTrafficPreset(minutes) {
  trafficMode = 'preset'; trafficMinutes = minutes;
  fillTrafficRange(minutes);
  loadTrafficChart().catch((error) => toast(error.message, 'error'));
}

function queryTraffic() {
  const from = $('#traffic-from')?.value; const to = $('#traffic-to')?.value;
  if (!from || !to) { toast('请选择开始和结束时间', 'error'); return; }
  const fromMs = new Date(from).getTime(); const toMs = new Date(to).getTime();
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) { toast('结束时间必须晚于开始时间', 'error'); return; }
  if (toMs - fromMs > 31 * 24 * 60 * 60 * 1000) { toast('时间范围最大 31 天', 'error'); return; }
  trafficMode = 'custom'; trafficFrom = new Date(fromMs).toISOString(); trafficTo = new Date(toMs).toISOString();
  loadTrafficChart().catch((error) => toast(error.message, 'error'));
}

async function loadTrafficChart() {
  if (!$('#traffic-from')?.value) fillTrafficRange(trafficMinutes);
  const query = trafficMode === 'custom'
    ? `from=${encodeURIComponent(trafficFrom)}&to=${encodeURIComponent(trafficTo)}`
    : `minutes=${Math.min(Math.max(trafficMinutes, 15), 1440)}`;
  const [series] = await Promise.all([api('/stats/live/traffic-series?' + query), ensureECharts()]);
  const resetZoom = query !== trafficChartQuery;
  trafficChartQuery = query;
  renderTrafficChart(series.items || [], series.bucketMinutes || 1, resetZoom);
}

function openDevicePolicy(deviceId) {
  const device = (state.deviceList || []).find((item) => item.deviceId === deviceId);
  if (!device) return toast('设备不存在', 'error');
  openModal({
    title: '设备设置', subtitle: device.deviceModel || deviceId, submitText: '保存设置', testid: 'device-policy-form',
    body: `<label class="field"><span>设备备注</span><input name="note" maxlength="500" value="${esc(device.note || '')}"></label><label class="check-label"><input type="checkbox" name="banned" ${device.banned ? 'checked' : ''}> 已封禁</label><label class="check-label"><input type="checkbox" name="banConnect" ${device.banConnect ? 'checked' : ''}> 禁止连接（新客户端生效）</label><label class="check-label"><input type="checkbox" name="banNotifications" ${device.banNotifications ? 'checked' : ''}> 停止发送公告和系统通知</label><label class="check-label"><input type="checkbox" name="banStats" ${device.banStats ? 'checked' : ''}> 停止统计心跳和流量</label>`,
    onSubmit: async (form) => {
      await api(`/admin/devices/${encodeURIComponent(deviceId)}/policy`, { method: 'PATCH', body: {
        note: form.get('note') || '', banned: formElementChecked(form, 'banned'), banConnect: formElementChecked(form, 'banConnect'),
        banNotifications: formElementChecked(form, 'banNotifications'), banStats: formElementChecked(form, 'banStats'),
      } });
      toast('设备设置已保存'); await loadDeviceList();
    },
  });
}

let deviceHistoryState = null;

function fbwHistoryDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  if (total < 60) return `${total} 秒`;
  const hours = Math.floor(total / 3600); const minutes = Math.floor((total % 3600) / 60);
  return hours > 0 ? `${hours} 小时 ${minutes} 分` : `${minutes} 分 ${total % 60} 秒`;
}

async function openDeviceHistory(deviceId) {
  const summary = (state.deviceList || []).find((item) => item.deviceId === deviceId) || { deviceId };
  const modal = $('#modal'); if (modal.open) modal.close();
  modal.classList.add('history-modal');
  const view = { deviceId, days: 7, data: null, loading: false, error: '' };
  deviceHistoryState = view;
  let render; let loadHistory;
  const closeHistory = () => { if (modal.open) modal.close(); };
  render = () => {
    const data = view.data; const device = data?.device || summary;
    const titleName = device.deviceName || device.deviceModel || device.deviceId || deviceId;
    const platform = device.platform || summary.platform || ''; const version = device.appVersion || summary.appVersion || '';
    const subtitle = [device.deviceModel || summary.deviceModel || '', platform, version ? `v${version}` : ''].filter(Boolean).join(' · ');
    const rangeButtons = [1, 7, 30].map((n) => `<button type="button" class="domain-chip history-days-btn${view.days === n ? ' active' : ''}" data-history-days="${n}" data-testid="history-days-${n}"><span>近 ${n} 天</span></button>`).join('');
    let content = '';
    if (view.loading) content = '<div class="fbw-empty" data-testid="device-history-loading">正在加载访问历史…</div>';
    else if (view.error) content = `<div class="fbw-empty" data-testid="device-history-error">加载失败：${esc(view.error)} <button type="button" class="fbw-retry-btn" data-history-retry data-testid="history-retry">点击重试</button></div>`;
    else if (data) {
      if (!data.daily || !data.daily.length) content = '<div class="fbw-empty" data-testid="device-history-empty">暂无访问记录（需客户端升级后上报）</div>';
      else content = data.daily.map((group) => {
        const activity = group.activity;
        const activityHtml = activity ? `<div class="history-activity" data-testid="history-activity"><span class="chip">软件活跃 ${activity.appActive ? '是' : '否'}</span><span class="chip">VPN 活跃 ${activity.vpnActive ? '是' : '否'}</span><span class="chip">会话 ${esc(fbwHistoryDuration(activity.sessionSeconds))}</span><span class="cell-sub">当日心跳流量 ↑ ${formatBytes(activity.upload)} · ↓ ${formatBytes(activity.download)}</span></div>` : '';
        const nodes = group.nodes || [];
        const nodesHtml = nodes.length ? `<div class="history-nodes"><span>连接节点</span>${nodes.map((node) => `<span class="chip">${esc(node.nodeName || node.nodeKey || '未知节点')} · ${esc(fbwHistoryDuration(node.sessionSeconds))} · ↑ ${formatBytes(node.upload)} ↓ ${formatBytes(node.download)}</span>`).join('')}</div>` : '';
        const rows = group.domains.length
          ? `<div class="table-wrap"><table class="history-table"><thead><tr><th>网站 / 域名</th><th>分类</th><th>次数</th><th>上行</th><th>下行</th></tr></thead><tbody>${group.domains.map((item) => `<tr data-history-host="${esc(item.host)}"><td><span class="cell-title">${esc(domainDisplayHost(item.host))}</span></td><td>${domainCategoryBadge(item)}</td><td>${Number(item.requests || 0).toLocaleString('zh-CN')}</td><td>${formatBytes(item.upload || 0)}</td><td>${formatBytes(item.download || 0)}</td></tr>`).join('')}</tbody></table></div>`
          : '<div class="fbw-empty history-empty-domains" data-testid="device-history-empty">暂无访问记录（需客户端升级后上报）</div>';
        return `<section class="history-day" data-history-day="${esc(group.day)}"><div class="history-day-head"><div><strong>${esc(group.day)}</strong><span class="cell-sub">域名 ${Number(group.summary.domainCount || 0)} 个 · ${Number(group.summary.requests || 0).toLocaleString('zh-CN')} 次 · ↑ ${formatBytes(group.summary.upload)} · ↓ ${formatBytes(group.summary.download)}</span></div></div>${activityHtml}${nodesHtml}${rows}</section>`;
      }).join('');
    }
    const totalsHtml = data ? `<div class="history-totals" data-testid="history-totals">近 ${view.days} 天：${Number(data.totals.requests || 0).toLocaleString('zh-CN')} 次 · ↑ ${formatBytes(data.totals.upload)} · ↓ ${formatBytes(data.totals.download)} · 软件活跃 ${data.totals.appActiveDays} 天 / VPN 活跃 ${data.totals.vpnActiveDays} 天</div>` : '';
    $('#modal-content').innerHTML = `<div class="device-history-shell" data-testid="device-history-modal"><div class="modal-head"><div><h2>访问历史</h2><p>${esc(titleName)}${subtitle ? ` · ${esc(subtitle)}` : ''}<br><span class="muted compact">${esc(deviceId)}</span></p></div><button type="button" class="modal-close" data-history-close aria-label="关闭">×</button></div><div class="history-toolbar"><div class="history-range">${rangeButtons}</div>${totalsHtml}</div><div class="history-content" data-testid="device-history-content">${content}</div><p class="muted compact history-caveat">按客户端上报的域名统计，分类来自后台「域名分类」规则；旧版客户端未携带 deviceId 时仅计入全局排行，设备访问历史为空属正常。设备已清理/无记录时显示为空。</p></div>`;
    const shell = $('#modal-content');
    shell.querySelector('[data-history-close]')?.addEventListener('click', closeHistory);
    shell.querySelectorAll('[data-history-days]').forEach((btn) => btn.addEventListener('click', () => { const next = Number(btn.dataset.historyDays); if (view.days === next && !view.error) return; view.days = next; loadHistory(); }));
    shell.querySelector('[data-history-retry]')?.addEventListener('click', loadHistory);
  };
  loadHistory = async () => {
    view.loading = true; view.error = ''; render();
    try {
      const data = await api(`/admin/devices/${encodeURIComponent(deviceId)}/history?days=${view.days}`, { timeoutMs: 15000 });
      if (deviceHistoryState !== view) return;
      view.data = data; view.loading = false; render();
    } catch (error) {
      if (deviceHistoryState !== view) return;
      view.loading = false; view.error = error?.message || '加载失败'; render();
    }
  };
  modal.addEventListener('close', () => { modal.classList.remove('history-modal'); if (deviceHistoryState === view) deviceHistoryState = null; }, { once: true });
  modal.showModal();
  await loadHistory();
}

function formElementChecked(form, name) { return form.get(name) === 'on'; }

function openDeviceNotify(deviceId) {
  const device = (state.deviceList || []).find((item) => item.deviceId === deviceId);
  if (!device) return toast('设备不存在', 'error');
  openModal({
    title: '发送单设备通知', subtitle: device.deviceModel || deviceId, submitText: '发送', testid: 'device-notify-form',
    body: '<label class="field"><span>通知标题</span><input name="title" maxlength="120" required></label><label class="field"><span>通知内容</span><textarea name="body" rows="4" maxlength="2000" required></textarea></label>',
    onSubmit: async (form) => {
      await api('/announcements', { method: 'POST', body: { title: form.get('title'), body: form.get('body'), targetDeviceIds: [deviceId] } });
      toast('单设备通知已发送');
    },
  });
}

async function loadUsers() {
  $('#users-body').innerHTML = loadingRow(6);
  try {
    const query = new URLSearchParams(new FormData($('#user-filter')));
    for (const [key, value] of [...query]) if (!value) query.delete(key);
    query.set('page', state.pages.users); query.set('pageSize', 20);
    const data = await api(`/users?${query}`); state.users = data.items;
    $('#users-body').innerHTML = data.items.length ? data.items.map((user) => `<tr data-testid="user-row-${user.id}"><td class="mono">#${user.id}</td><td><div class="cell-title">${esc(user.email)}</div><div class="cell-sub">${user.id === state.user.id ? '当前登录账号' : '账号凭证由 scrypt 保护'}</div></td><td>${roleBadge(user.role)}</td><td>${statusBadge(user.status === 'active')}</td><td>${formatDate(user.createdAt)}</td><td><div class="actions"><button class="button secondary small" data-action="user-edit" data-id="${user.id}" data-testid="user-edit-${user.id}">编辑</button><button class="button secondary small" data-action="user-password" data-id="${user.id}">重置密码</button><button class="button ghost small" data-action="user-delete" data-id="${user.id}" data-testid="user-delete-${user.id}">删除</button></div></td></tr>`).join('') : emptyRow(6, '没有匹配的用户');
    pagination('#users-pagination', data.pagination, 'users');
  } catch (error) { $('#users-body').innerHTML = emptyRow(6, error.message); throw error; }
}

function openUserForm(user) {
  openModal({
    title: user ? '编辑用户' : '新建用户', subtitle: user ? user.email : '创建可登录后台的账号', testid: user ? 'user-edit-form' : 'user-create-form',
    body: `${user ? '' : '<label class="field"><span>邮箱</span><input name="email" type="email" required autocomplete="off" data-testid="user-form-email"></label><label class="field"><span>初始密码</span><input name="password" type="password" minlength="8" required data-testid="user-form-password"><small class="field-hint">至少 8 个字符，建议使用随机强密码。</small></label>'}<div class="form-grid"><label class="field"><span>角色</span><select name="role" data-testid="user-form-role"><option value="user" ${user?.role === 'user' || !user ? 'selected' : ''}>普通用户</option><option value="admin" ${user?.role === 'admin' ? 'selected' : ''}>管理员</option></select></label><label class="field"><span>状态</span><select name="status" data-testid="user-form-status"><option value="active" ${user?.status !== 'disabled' ? 'selected' : ''}>正常</option><option value="disabled" ${user?.status === 'disabled' ? 'selected' : ''}>禁用</option></select></label></div>`,
    onSubmit: async (form) => {
      const data = Object.fromEntries(form);
      if (user) await api(`/users/${user.id}`, { method: 'PATCH', body: { role: data.role, status: data.status } });
      else await api('/users', { method: 'POST', body: data });
      toast(user ? '用户已更新' : '用户已创建'); await loadUsers();
    },
  });
}

function openPasswordForm(user) {
  openModal({ title: '重置密码', subtitle: `${user.email} 的刷新会话将全部失效`, testid: 'user-password-form', submitText: '重置密码', body: '<label class="field"><span>新密码</span><input name="password" type="password" minlength="8" required autocomplete="new-password" data-testid="user-new-password"></label>', onSubmit: async (form) => { await api(`/users/${user.id}/password`, { method: 'POST', body: { password: form.get('password') } }); toast('密码已重置'); } });
}

function nodeHealthBadgeHtml(node) {
  if (!node.isFree) return '<span class="chip health-badge unknown">不检测</span>';
  if (node.autoDisabledByHealth) return '<span class="chip health-badge auto-off">已自动停用</span>';
  if (node.healthStatus === 'healthy') return '<span class="chip health-badge healthy">正常</span>';
  if (node.healthStatus === 'unhealthy') return '<span class="chip health-badge unhealthy">异常</span>';
  if (node.healthStatus === 'skipped') return '<span class="chip health-badge skipped">跳过（UDP 未验证）</span>';
  return '<span class="chip health-badge unknown">未探测</span>';
}
function nodeHealthCellHtml(node) {
  const lines = [];
  if (!node.isFree) lines.push('仅平台免费节点检测');
  else {
    if (node.healthCheckedAt) lines.push(`最近检测 ${esc(formatDate(node.healthCheckedAt))}${node.healthLatencyMs !== null && node.healthLatencyMs !== undefined ? ` · ${Number(node.healthLatencyMs)}ms` : ''}`);
    if (Number(node.healthFailCount || 0) > 0) lines.push(`连续失败 ${Number(node.healthFailCount)} 次`);
    if (node.healthLastError) lines.push(esc(node.healthLastError));
    if (!node.healthCheckedAt && !node.healthLastError) lines.push('等待首次检测');
  }
  return `${nodeHealthBadgeHtml(node)}<div class="cell-sub health-cell-sub" data-testid="node-health-info-${node.id}">${lines.join('<br>')}</div>`;
}
async function loadNodeHealth() {
  const box = $('#node-health-summary'); if (!box) return;
  try {
    const data = await api('/admin/nodes/health'); state.nodeHealth = { summary: data.summary, config: data.config, running: data.running, lastRunAt: data.lastRunAt };
    const summary = data.summary || {}; const cfg = data.config || {};
    box.innerHTML = `<span>共 <strong>${Number(summary.total || 0)}</strong> 个节点</span><span class="chip health-badge healthy">正常 ${Number(summary.healthy || 0)}</span><span class="chip health-badge unhealthy">异常 ${Number(summary.unhealthy || 0)}</span><span class="chip health-badge skipped">跳过 ${Number(summary.skipped || 0)}</span><span class="chip health-badge unknown">未探测 ${Number(summary.unknown || 0)}</span><span class="chip health-badge auto-off">健康自动停用 ${Number(summary.autoDisabled || 0)}</span>${data.lastRunAt ? `<span class="muted">最近检测 ${esc(formatDate(data.lastRunAt))}</span>` : ''}${data.running ? '<span class="chip">检测中…</span>' : ''}`;
    const intervalInput = $('#node-health-config-form [name="nodeHealthCheckIntervalMinutes"]'); if (intervalInput) intervalInput.value = cfg.intervalMinutes ?? 30;
    const thresholdInput = $('#node-health-config-form [name="nodeHealthFailThreshold"]'); if (thresholdInput) thresholdInput.value = cfg.failThreshold ?? 3;
  } catch (error) { box.innerHTML = `<span class="muted">加载可用性检测状态失败：${esc(error.message)}</span>`; }
}

function nodeRowHtml(node) {
  return `<tr data-row-key="${node.id}" data-testid="node-row-${node.id}"><td><div class="cell-title">${esc(node.name)}${node.isFree ? ' <span class="chip">平台免费</span>' : ''}</div><div class="cell-sub">${esc(node.remarks || node.shareLink || '')}</div></td><td><span class="chip">${esc(node.protocol)}</span></td><td><span class="mono">${esc(node.server)}:${node.port}</span></td><td>${node.sortOrder}</td><td>${node.onlineDevices ?? 0}</td><td>${nodeHealthCellHtml(node)}</td><td>${statusBadge(node.enabled, '已启用', '已停用')}</td><td><div class="actions"><button class="button secondary small" data-action="node-edit" data-id="${node.id}" data-testid="node-edit-${node.id}">编辑</button><button class="button secondary small" data-action="node-toggle" data-id="${node.id}" data-testid="node-toggle-${node.id}">${node.enabled ? '停用' : '启用'}</button><button class="button ghost small" data-action="node-delete" data-id="${node.id}">删除</button></div></td></tr>`;
}

async function loadNodes(options = {}) {
  const auto = options.auto === true; const body = $('#nodes-body');
  if (auto && (nodeLoadBusy > 0 || state.view !== 'nodes')) return;
  const seq = ++nodeReqSeq; nodeLoadBusy += 1;
  try {
    if (!auto && body && state.view === 'nodes') body.innerHTML = loadingRow(6);
    const query = new URLSearchParams(new FormData($('#node-filter')));
    for (const [key, value] of [...query]) if (!value) query.delete(key);
    query.set('page', state.pages.nodes); query.set('pageSize', 50);
    const data = await api(`/nodes?${query}`);
    if (seq !== nodeReqSeq) return;
    if (auto && state.view !== 'nodes') return;
    state.nodes = data.items;
    const rows = data.items.map((node) => ({ key: String(node.id), html: nodeRowHtml(node) }));
    renderKeyedRows(body, rows, { diff: auto, emptyHtml: emptyRow(8, '没有匹配的节点') });
    pagination('#nodes-pagination', data.pagination, 'nodes');
    // 自动刷新只静默更新平台节点表（有变化才局部替换行）；不刷新「用户使用过的节点」，不重显 loading
    if (!auto) { loadObservedNodes().catch(() => {}); loadNodeImportSources().catch(() => {}); loadNodeHealth().catch(() => {}); }
  } catch (error) {
    if (seq !== nodeReqSeq) return;
    if (auto) return;
    if (body && state.view === 'nodes') body.innerHTML = emptyRow(8, error.message);
    throw error;
  } finally { nodeLoadBusy = Math.max(0, nodeLoadBusy - 1); }
}

function observedNodeRowHtml(item) {
  const key = esc(item.nodeKey);
  const displayName = item.nodeName || item.nodeKey || '未命名节点';
  const status = item.ignored
    ? '<span class="chip observed-status ignored">已忽略</span>'
    : item.inLibrary
      ? `<span class="chip observed-status lib">已在节点库（#${esc(String(item.libraryNodeId))}）</span>${item.libraryNodeName ? `<div class="cell-sub">${esc(item.libraryNodeName)}</div>` : ''}`
      : '<span class="chip observed-status pending">待收录</span>';
  const actions = [];
  if (!item.inLibrary && !item.ignored && item.parseable) actions.push(`<button class="button primary small" type="button" data-action="observed-node-collect" data-observed-key="${key}" data-testid="observed-collect">收录为平台节点</button>`);
  if (!item.inLibrary && !item.ignored) actions.push(`<button class="button secondary small" type="button" data-action="observed-node-ignore" data-observed-key="${key}" data-testid="observed-ignore">忽略</button>`);
  if (item.ignored) actions.push(`<button class="button secondary small" type="button" data-action="observed-node-restore" data-observed-key="${key}" data-testid="observed-restore">恢复</button>`);
  const configNote = item.configAvailable
    ? `<div class="cell-sub"><span class="chip observed-config-chip">含完整配置${item.protocol ? ` · ${esc(item.protocol)}` : ''}</span></div>`
    : '<div class="cell-sub">仅节点信息（需手动补全凭证）</div>';
  const usageText = (Number(item.usageCount || 0) > 0 || Number(item.daysUsed || 0) > 0)
    ? `${Number(item.usageCount || 0)} 次 / ${Number(item.daysUsed || 0)} 天`
    : item.configAvailable ? `心跳 0 次<div class="cell-sub">配置上报 ${Number(item.configReportCount || 0)} 次</div>` : '0 次 / 0 天';
  return `<tr data-row-key="${key}" data-observed-row="${key}" data-config-available="${item.configAvailable ? 'true' : 'false'}" data-testid="observed-node-row"><td><div class="cell-title">${esc(displayName)}</div><div class="cell-sub mono">${key}</div>${configNote}</td><td>${Number(item.deviceCount || 0)} 台</td><td>${usageText}</td><td><div>会话 ${esc(fbwHistoryDuration(item.totalSessionSeconds))}</div><div class="cell-sub">↑ ${formatBytes(item.totalUpload || 0)} · ↓ ${formatBytes(item.totalDownload || 0)}</div></td><td>${esc(item.lastUsedDay || '—')}<div class="cell-sub">首次 ${esc(item.firstUsedDay || '—')}</div></td><td>${status}${item.parseable === false ? '<div class="cell-sub">地址无法解析，暂不可直接收录</div>' : ''}</td><td><div class="actions">${actions.join('')}</div></td></tr>`;
}

function observedSummaryHtml(data) {
  return `<span class="chip">近 ${esc(String(data.days))} 天</span><span class="chip observed-chip pending">待收录 ${esc(String(data.summary?.pending ?? 0))}</span><span class="chip observed-chip lib">已在节点库 ${esc(String(data.summary?.inLibrary ?? 0))}</span><span class="chip observed-chip ignored">已忽略 ${esc(String(data.summary?.ignored ?? 0))}</span><span class="cell-sub">数据来自客户端心跳日汇总；心跳不含凭证，收录前请手动补全协议参数</span>`;
}

async function loadObservedNodes(options = {}) {
  const body = $('#observed-nodes-body'); if (!body) return;
  if (!state.observedNodes) state.observedNodes = { items: [], summary: null, days: 30, includeIgnored: false, loaded: false };
  const daysSelect = $('#observed-days'); const showIgnored = $('#observed-show-ignored');
  const days = Math.min(365, Math.max(1, Number(daysSelect?.value || state.observedNodes.days || 30)));
  const includeIgnored = Boolean(showIgnored?.checked);
  state.observedNodes.days = days; state.observedNodes.includeIgnored = includeIgnored;
  const showLoading = options.forceLoading === true || state.observedNodes.loaded !== true;
  const seq = ++observedReqSeq;
  const summaryEl = $('#observed-summary');
  if (showLoading) { body.innerHTML = loadingRow(7); if (summaryEl) summaryEl.textContent = '正在读取用户心跳节点…'; }
  try {
    const data = await api(`/admin/nodes/observed?days=${days}&includeIgnored=${includeIgnored ? '1' : '0'}`);
    if (seq !== observedReqSeq) return;
    state.observedNodes.items = data.items || []; state.observedNodes.summary = data.summary || null; state.observedNodes.loaded = true; state.observedNodes.loadedData = data;
    if (summaryEl) setHtmlIfChanged(summaryEl, observedSummaryHtml(data));
    const rows = (data.items || []).map((item) => ({ key: item.nodeKey, html: observedNodeRowHtml(item) }));
    const ignoredHint = !includeIgnored && Number(data.summary?.ignored || 0) > 0 ? `存在 ${Number(data.summary.ignored)} 个已忽略候选，可勾选「显示已忽略」查看并恢复` : '暂无用户使用过的节点记录（客户端升级并携带 nodeKey/nodeName 后出现）';
    // 首次加载/手动点刷新显示 loading；切天数、忽略/恢复等操作静默做行级 diff，不整表重绘
    renderKeyedRows(body, rows, { diff: !showLoading, emptyHtml: emptyRow(7, ignoredHint) });
  } catch (error) {
    if (seq !== observedReqSeq) return;
    if (summaryEl) summaryEl.textContent = '候选节点加载失败';
    body.innerHTML = `<tr><td colspan="7" class="empty-row" data-testid="observed-nodes-error">加载失败：${esc(error.message)} <button class="fbw-retry-btn" type="button" data-action="refresh-observed-nodes">点击重试</button></td></tr>`;
  }
}

function nodeImportSourceRowHtml(source) {
  const id = Number(source.id); const counts = source.lastCounts || {};
  const status = source.lastStatus === 'running' ? '<span class="chip observed-status pending">刷新中…</span>'
    : source.lastStatus === 'error' ? `<span class="chip observed-status ignored">失败</span>${source.lastError ? `<div class="cell-sub" data-testid="node-import-error" style="max-width:260px;white-space:normal">${esc(source.lastError)}</div>` : ''}`
    : source.lastStatus === 'ok' ? '<span class="chip observed-status lib">正常</span>'
    : '<span class="chip">尚未抓取</span>';
  const result = source.lastStatus === 'ok' ? `新增 ${Number(counts.new || 0)} · 更新 ${Number(counts.updated || 0)} · 重启用 ${Number(counts.reEnabled || 0)} · 停用 ${Number(counts.disabled || 0)} · 未变 ${Number(counts.unchanged || 0)}${counts.invalid || counts.skipped ? ` · 跳过 ${Number(counts.invalid || 0) + Number(counts.skipped || 0)}` : ''}` : '';
  const last = source.lastFetchedAt ? `${esc(formatDate(source.lastFetchedAt))}${result ? `<div class="cell-sub">${esc(result)}</div>` : ''}` : '<span class="muted">—</span>';
  const next = source.enabled && source.nextRunAt ? `<div class="cell-sub">下次 ${esc(formatDate(source.nextRunAt))}${source.consecutiveFailures ? ` · 连续失败 ${Number(source.consecutiveFailures)}` : ''}</div>` : '';
  return `<tr data-row-key="${id}" data-import-source-row="${id}" data-testid="node-import-source-row"><td><div class="cell-title">${esc(source.name)}${source.enabled ? '' : ' <span class="chip">已停用</span>'}</div><div class="cell-sub mono" style="max-width:360px;white-space:normal;word-break:break-all">${esc(source.urlMasked || '')}</div><div class="cell-sub">默认新节点：${source.defaultEnabled ? '启用' : '停用'} · is_free=1</div></td><td>${status}</td><td>每 ${Number(source.intervalHours)} 小时${next}</td><td>${last}</td><td class="align-right"><div class="actions" style="justify-content:flex-end;flex-wrap:wrap"><button class="button secondary small" type="button" data-action="node-import-test" data-id="${id}" data-testid="node-import-test-${id}">测试连接</button><button class="button primary small" type="button" data-action="node-import-refresh" data-id="${id}" data-testid="node-import-refresh-${id}">立即刷新</button><button class="button secondary small" type="button" data-action="node-import-edit" data-id="${id}" data-testid="node-import-edit-${id}">编辑</button><button class="button ghost small" type="button" data-action="node-import-delete" data-id="${id}" data-testid="node-import-delete-${id}">删除</button></div></td></tr>`;
}

async function loadNodeImportSources(options = {}) {
  const body = $('#node-import-sources-body'); if (!body) return;
  if (options.forceLoading) body.innerHTML = loadingRow(5);
  try {
    const data = await api('/admin/node-import-sources');
    state.importSources = data.items || [];
    const rows = state.importSources.map((source) => ({ key: String(source.id), html: nodeImportSourceRowHtml(source) }));
    renderKeyedRows(body, rows, { diff: !options.forceLoading && body.children.length > 0 && [...body.children].every((el) => el.dataset.rowKey !== undefined), emptyHtml: emptyRow(5, '暂无导入源，点击「新增导入源」添加免费节点订阅') });
  } catch (error) {
    body.innerHTML = `<tr><td colspan="5" class="empty-row" data-testid="node-import-error">加载导入源失败：${esc(error.message)} <button class="fbw-retry-btn" type="button" data-action="refresh-node-import-sources">点击重试</button></td></tr>`;
  }
}

function openNodeImportSourceForm(source = null) {
  const editing = Boolean(source);
  openModal({
    title: editing ? '编辑免费节点导入源' : '新增免费节点导入源', subtitle: '支持分享链接（明文/Base64）、sing-box JSON（outbounds）、Clash YAML（proxies）',
    testid: 'node-import-source-form', submitText: '保存',
    body: `<div class="form-grid"><label class="field"><span>名称</span><input name="name" required maxlength="120" value="${esc(source?.name || '')}" data-testid="node-import-form-name"></label><label class="field"><span>刷新间隔（小时，1-720）</span><input name="intervalHours" type="number" required min="1" max="720" value="${Number(source?.intervalHours || 6)}" data-testid="node-import-form-interval"></label></div><label class="field"><span>订阅 URL（仅 http/https，最大 5MB，超时15秒）</span><input name="url" required maxlength="2048" value="${esc(source?.url || '')}" placeholder="https://example.com/subscription" data-testid="node-import-form-url"><small class="field-hint">订阅 URL 可能包含 token：仅在管理员 API/编辑框可见，列表打码、错误信息与审计日志脱敏。</small></label><label class="check-label"><input type="checkbox" name="enabled" data-testid="node-import-form-enabled" ${source?.enabled !== false ? 'checked' : ''}>启用该导入源（按间隔自动刷新）</label><label class="check-label"><input type="checkbox" name="defaultEnabled" data-testid="node-import-form-default-enabled" ${source?.defaultEnabled !== false ? 'checked' : ''}>新导入节点默认启用（is_free 始终为 1；源中消失的节点会停用而非删除）</label>`,
    onSubmit: async (form) => {
      const body = { name: form.get('name'), url: form.get('url'), intervalHours: Number(form.get('intervalHours')), enabled: form.has('enabled'), defaultEnabled: form.has('defaultEnabled') };
      const data = await api(editing ? `/admin/node-import-sources/${source.id}` : '/admin/node-import-sources', { method: editing ? 'PATCH' : 'POST', body });
      toast(editing ? '导入源已更新' : '导入源已创建，可点击「立即刷新」抓取'); await loadNodeImportSources();
      return data;
    },
  });
}

function openNodeForm(node, observed = null) {
  const editing = Boolean(node); const collecting = !editing && Boolean(observed);
  const defaultConfig = { uuid: '', security: 'auto', type: 'ws', path: '/' };
  const hasObservedConfig = collecting && observed.configAvailable === true && observed.config && typeof observed.config === 'object' && !Array.isArray(observed.config);
  const prefill = editing ? {
    name: node.name || '', server: node.server || '', port: Number(node.port) || 443,
    protocol: node.protocol || 'vless', enabled: node.enabled !== false, isFree: Boolean(node.isFree),
    sortOrder: Number(node.sortOrder) || 0, config: node.config || defaultConfig, shareLink: node.shareLink || '', remarks: node.remarks || '',
  } : collecting ? (() => {
    const protocol = hasObservedConfig && ['vless', 'vmess', 'anytls', 'hysteria2', 'trojan', 'shadowsocks'].includes(observed.protocol) ? observed.protocol : 'vless';
    return {
      name: String(observed.nodeName || observed.configNodeName || observed.server || observed.nodeKey || '').slice(0, 120),
      server: String(observed.server || ''), port: Number(observed.port) || 443, protocol,
      // 安全默认：即使有完整配置也默认停用、不免费；由管理员核对并按需勾选启用/免费后保存
      enabled: false, isFree: false, sortOrder: 0,
      config: hasObservedConfig ? observed.config : defaultConfig,
      shareLink: hasObservedConfig ? (observed.shareLink || '') : '',
      remarks: hasObservedConfig
        ? `来源：客户端上报的完整节点配置（${observed.nodeKey}${observed.protocol ? ` · ${observed.protocol}` : ''}）；请核对全部参数并按需勾选启用/免费后保存。`
        : `来源：用户心跳使用的节点候选（${observed.nodeKey}）；心跳不含协议凭证，请补全协议参数与分享链接后再启用。`,
    };
  })() : {
    name: '', server: '', port: 443, protocol: 'vless', enabled: true, isFree: false, sortOrder: 0,
    config: defaultConfig, shareLink: '', remarks: '',
  };
  openModal({
    title: editing ? '编辑节点' : collecting ? '收录用户节点' : '新增节点',
    subtitle: collecting ? (hasObservedConfig ? '已预填客户端上报的完整配置（协议/地址/凭证/分享链接）；请核对参数并按需勾选启用/免费后保存' : '心跳仅提供节点名称与地址，不含凭证；请手动选择协议并补全协议参数后保存') : '分享链接留空时，根据协议标准字段自动生成',
    testid: editing ? 'node-edit-form' : collecting ? 'node-collect-form' : 'node-create-form',
    body: `<div class="form-grid"><label class="field"><span>节点名称</span><input name="name" required maxlength="120" value="${esc(prefill.name || '')}" data-testid="node-form-name"></label><label class="field"><span>协议</span><select name="protocol" data-testid="node-form-protocol">${['vless', 'vmess', 'anytls', 'hysteria2', 'trojan', 'shadowsocks'].map((protocol) => `<option value="${protocol}" ${prefill.protocol === protocol ? 'selected' : ''}>${protocol}</option>`).join('')}</select></label><label class="field"><span>服务器</span><input name="server" required value="${esc(prefill.server || '')}" placeholder="node.example.com" data-testid="node-form-server"></label><label class="field"><span>端口</span><input name="port" type="number" required min="1" max="65535" value="${prefill.port || 443}" data-testid="node-form-port"></label><label class="field"><span>排序值</span><input name="sortOrder" type="number" value="${prefill.sortOrder || 0}"></label><label class="field"><span>状态</span><select name="enabled" data-testid="node-form-enabled"><option value="true" ${prefill.enabled === true ? 'selected' : ''}>启用</option><option value="false" ${prefill.enabled !== true ? 'selected' : ''}>停用</option></select></label></div><label class="check-label"><input type="checkbox" name="isFree" data-testid="node-form-free" ${prefill.isFree ? 'checked' : ''}>作为平台免费节点下发给所有用户</label>${node?.importSourceId ? `<label class="check-label"><input type="checkbox" name="nameCustomized" data-testid="node-form-name-customized" ${node.nameCustomized ? 'checked' : ''}>保留自定义名称（不随订阅导入源覆盖；想重新跟随源时取消勾选并保存）</label>` : ''}<label class="field"><span>协议配置 JSON</span><textarea name="config" spellcheck="false" data-testid="node-form-config">${esc(JSON.stringify(prefill.config || defaultConfig, null, 2))}</textarea><small class="field-hint">VLESS/VMess 需要 uuid；AnyTLS/Hysteria2/Trojan 需要 password；Shadowsocks 需要 method 与 password。心跳候选没有这些凭证，必须由管理员手动补全。</small></label><label class="field"><span>分享链接（可选）</span><textarea name="shareLink" spellcheck="false" placeholder="留空自动生成" data-testid="node-form-share">${esc(prefill.shareLink || '')}</textarea></label><label class="field"><span>备注</span><input name="remarks" maxlength="2000" value="${esc(prefill.remarks || '')}" data-testid="node-form-remarks"></label>`,
    onSubmit: async (form) => {
      let config;
      try { config = JSON.parse(form.get('config')); } catch { throw new Error('协议配置不是有效 JSON'); }
      const body = { name: form.get('name'), protocol: form.get('protocol'), server: form.get('server'), port: Number(form.get('port')), sortOrder: Number(form.get('sortOrder')), enabled: form.get('enabled') === 'true', isFree: form.has('isFree'), config, shareLink: form.get('shareLink') || null, remarks: form.get('remarks') };
      if (editing && node.importSourceId && body.name === node.name && node.nameCustomized && !form.has('nameCustomized')) body.nameCustomized = false;
      await api(editing ? `/nodes/${node.id}` : '/nodes', { method: editing ? 'PATCH' : 'POST', body });
      toast(editing ? '节点已更新' : collecting ? '已收录到平台节点库' : '节点已创建'); await loadNodes();
    },
  });
}

async function loadSubscriptions() {
  $('#subscriptions-body').innerHTML = loadingRow(7);
  try {
    const query = new URLSearchParams({ page: state.pages.subscriptions, pageSize: 20 });
    const data = await api(`/subscriptions?${query}`); state.subscriptions = data.items;
    $('#subscriptions-body').innerHTML = data.items.length ? data.items.map((sub) => `<tr data-testid="subscription-row-${sub.id}"><td><div class="cell-title">${esc(sub.name)}</div><div class="cell-sub">最近使用：${formatDate(sub.lastUsedAt)}</div></td><td>${esc(sub.userEmail)}</td><td>${sub.nodes.length} 个节点</td><td>${formatDate(sub.expiresAt)}</td><td>${statusBadge(sub.enabled && (!sub.expiresAt || Date.parse(sub.expiresAt) > Date.now()), '有效', '不可用')}</td><td><span class="mono">${esc(sub.tokenPrefix)}…</span></td><td><div class="actions"><button class="button secondary small" data-action="subscription-copy" data-id="${sub.id}" data-testid="subscription-copy-${sub.id}">复制链接</button><button class="button secondary small" data-action="subscription-edit" data-id="${sub.id}">编辑</button><button class="button secondary small" data-action="subscription-rotate" data-id="${sub.id}" data-testid="subscription-rotate-${sub.id}">轮换</button><button class="button ghost small" data-action="subscription-delete" data-id="${sub.id}">删除</button></div></td></tr>`).join('') : emptyRow(7, '暂无订阅，点击创建开始');
    pagination('#subscriptions-pagination', data.pagination, 'subscriptions');
  } catch (error) { $('#subscriptions-body').innerHTML = emptyRow(7, error.message); throw error; }
}

async function subscriptionForm(sub) {
  try {
    const nodeData = await api('/nodes?page=1&pageSize=100');
    let users = [];
    if (state.user.role === 'admin') users = (await api('/users?page=1&pageSize=100')).items;
    const selected = new Set(sub?.nodes.map((node) => node.id) || []);
    openModal({
      title: sub ? '编辑订阅' : '创建订阅', subtitle: '公开输出为 Base64 分享链接列表，可直接用于 iOS', testid: sub ? 'subscription-edit-form' : 'subscription-create-form',
      body: `${!sub && state.user.role === 'admin' ? `<label class="field"><span>所属用户</span><select name="userId" data-testid="subscription-form-user">${users.map((user) => `<option value="${user.id}">${esc(user.email)}</option>`).join('')}</select></label>` : ''}<label class="field"><span>订阅名称</span><input name="name" required maxlength="120" value="${esc(sub?.name || '')}" data-testid="subscription-form-name"></label><div class="field"><span>分配节点（${selected.size} 已选）</span><div class="checkbox-grid" data-testid="subscription-node-list">${nodeData.items.length ? nodeData.items.map((node) => `<label class="checkbox-item"><input type="checkbox" name="nodeIds" value="${node.id}" ${selected.has(node.id) ? 'checked' : ''}><span>${esc(node.name)}<small>${esc(node.protocol)} · ${esc(node.server)}:${node.port}</small></span></label>`).join('') : '<p class="muted">暂无可用节点</p>'}</div></div><label class="field"><span>到期时间（留空为永不过期）</span><input name="expiresAt" type="datetime-local" value="${datetimeLocal(sub?.expiresAt)}" data-testid="subscription-form-expiry"></label><label class="check-label"><input type="checkbox" name="enabled" ${sub?.enabled !== false ? 'checked' : ''}>启用此订阅</label>`,
      onSubmit: async (form) => {
        const body = { name: form.get('name'), nodeIds: form.getAll('nodeIds').map(Number), enabled: form.has('enabled'), expiresAt: form.get('expiresAt') ? new Date(form.get('expiresAt')).toISOString() : null };
        if (!sub && state.user.role === 'admin') body.userId = Number(form.get('userId'));
        const result = await api(sub ? `/subscriptions/${sub.id}` : '/subscriptions', { method: sub ? 'PATCH' : 'POST', body });
        if (result.token) state.tokens[result.subscription.id] = result.token;
        toast(sub ? '订阅已更新' : '订阅已创建'); await loadSubscriptions();
        if (result.token) return () => showToken(result.subscription, result.token);
        return undefined;
      },
    });
  } catch (error) { toast(error.message, 'error'); }
}

function publicSubscriptionUrl(token) { return `${location.origin}${BASE_PATH}/s/${token}`; }
function showToken(subscription, token) {
  const url = publicSubscriptionUrl(token);
  openModal({ title: '保存公开订阅链接', subtitle: `${subscription.name} · token 只显示这一次`, submitText: '复制链接', testid: 'subscription-token-form', body: `<div class="token-display"><label class="field"><span>公开 URL</span><input class="token-input" id="public-token-url" readonly value="${esc(url)}" data-testid="public-subscription-url"></label><p class="muted compact">关闭后后台只保留 token 前缀与 SHA256 哈希。轮换后旧链接立即失效。</p></div>`, onSubmit: async () => { await copyText(url); toast('订阅链接已复制'); } });
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); }
  catch { const input = document.createElement('textarea'); input.value = text; document.body.append(input); input.select(); document.execCommand('copy'); input.remove(); }
}

async function loadPatches() {
  $('#patches-body').innerHTML = loadingRow(7);
  try {
    const query = new URLSearchParams(new FormData($('#patch-filter')));
    for (const [key, value] of [...query]) if (!value) query.delete(key);
    query.set('page', state.pages.patches); query.set('pageSize', 20);
    const data = await api(`/patches?${query}`); state.patches = data.items;
    const statuses = { draft: '待发布', active: '已激活', superseded: '历史版本', rolled_back: '已回滚' };
    $('#patches-body').innerHTML = data.items.length ? data.items.map((patch) => `<tr data-testid="patch-row-${patch.id}"><td><div class="cell-title">v${esc(patch.version)}</div><div class="cell-sub">最低 App：${esc(patch.minAppVersion || '不限')} · ${formatDate(patch.createdAt)}</div></td><td><span class="chip">${esc(patch.channel)}</span><div class="cell-sub">${esc(patch.packageType)}</div></td><td>${formatBytes(patch.size)}</td><td><span class="mono truncate" title="${esc(patch.sha256)}">${esc(patch.sha256)}</span></td><td>${esc(patch.uploaderEmail || '已删除用户')}</td><td><span class="badge ${patch.status === 'active' ? 'active' : patch.status}">${statuses[patch.status]}</span></td><td><div class="actions"><button class="button secondary small" data-action="patch-download" data-id="${patch.id}">下载</button>${patch.status !== 'active' ? `<button class="button secondary small" data-action="patch-activate" data-id="${patch.id}" data-testid="patch-activate-${patch.id}">发布</button>` : `<button class="button secondary small" data-action="patch-rollback" data-id="${patch.id}" data-testid="patch-rollback-${patch.id}">回滚</button>`}<button class="button ghost small" data-action="patch-delete" data-id="${patch.id}">删除</button></div></td></tr>`).join('') : emptyRow(7, '暂无补丁包');
    pagination('#patches-pagination', data.pagination, 'patches');
  } catch (error) { $('#patches-body').innerHTML = emptyRow(7, error.message); throw error; }
}

function openPatchUpload() {
  openModal({
    title: '上传补丁包', subtitle: 'JSON ≤1MB · ZIP / IPA ≤30MB · ZIP 解压后 ≤100MB', submitText: '上传并校验', testid: 'patch-upload-form',
    body: `<label class="field"><span>补丁文件</span><input name="file" type="file" accept=".json,.zip,.ipa" required data-testid="patch-file"></label><div class="form-grid"><label class="field"><span>版本号</span><input name="version" required placeholder="1.2.0" data-testid="patch-version"></label><label class="field"><span>通道</span><select name="channel" data-testid="patch-channel"><option value="stable">Stable</option><option value="beta">Beta</option></select></label><label class="field"><span>包类型</span><select name="packageType"><option value="config">远程配置</option><option value="zip">ZIP 补丁</option><option value="ipa">IPA 安装包</option></select></label><label class="field"><span>最低 App 版本（可选）</span><input name="minAppVersion" placeholder="1.0.0"></label></div><label class="field"><span>发布说明</span><textarea name="notes" maxlength="5000" placeholder="本次更新内容…"></textarea></label><p class="field-hint">系统只保存文件并计算 SHA256，不执行或自动安装包内任何内容。JSON 配置可即时下发；IPA/ZIP 仅提示安装，不热执行。</p>`,
    onSubmit: async (form) => {
      const file = form.get('file');
      if (file.name.toLowerCase().endsWith('.json') && file.size > 1024 * 1024) throw new Error('JSON 配置超过 1MB 限制');
      if (file.size > 30 * 1024 * 1024) throw new Error('文件超过 30MB 限制');
      await api('/patches', { method: 'POST', body: form });
      toast('补丁包已上传并校验'); await loadPatches();
    },
  });
}

async function downloadPatch(patch) {
  try {
  const blob = await api(`/patches/${patch.id}/download`, { responseType: 'blob', timeoutMs: 180000 });
    const url = URL.createObjectURL(blob); const link = document.createElement('a');
    link.href = url; link.download = patch.originalName; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000); toast('补丁下载已开始');
  } catch (error) { toast(error.message, 'error'); }
}

async function loadDownloads() {
  try {
    const [android, ios] = await Promise.all([api('/app/latest/android'), api('/app/latest/ios')]);
    const cards = [android, ios].map((item) => {
      const url = location.origin + BASE_PATH + item.downloadPath;
      return `<article class="panel"><div class="panel-head"><div><h2>${item.platform === 'android' ? 'Android' : 'iOS'} ${esc(item.version)}</h2><p>${esc(item.assetName || '')}</p></div></div><p class="muted compact">大小：${formatBytes(item.size)} · 来源：${item.source === 'local' ? '后台本地文件' : 'GitHub 代理'}</p><p class="mono compact" style="word-break:break-all">${esc(item.sha256)}</p><p><a class="button primary small" href="${esc(url)}" target="_blank" rel="noopener">下载安装包</a> <button class="button secondary small" data-action="copy-download" data-url="${esc(url)}">复制直链</button></p></article>`;
    }).join('');
    $('#download-cards').innerHTML = cards;
  } catch (error) { $('#download-cards').innerHTML = emptyRow(1, error.message); throw error; }
}

async function loadClientConfig() {
  try {
    const data = await api('/admin/client-config');
    const form = $('#client-config-form');
    for (const key of ['nodeCheckIntervalSeconds','appHeartbeatIntervalSeconds','vpnHeartbeatIntervalSeconds','onlineTimeoutSeconds','deviceRetentionDays','liveRetentionHours','freeNodesRefreshMinutes','trafficReportIntervalSeconds']) {
      const input = form?.querySelector(`[name="${key}"]`);
      if (input) input.value = data[key];
    }
    if (form?.querySelector('[name="connectGateEnabled"]')) form.querySelector('[name="connectGateEnabled"]').checked = !!data.connectGate?.enabled;
    if (form?.querySelector('[name="connectMinAndroidVersion"]')) form.querySelector('[name="connectMinAndroidVersion"]').value = data.connectGate?.minAndroidVersion || '';
    if (form?.querySelector('[name="connectMinIosVersion"]')) form.querySelector('[name="connectMinIosVersion"]').value = data.connectGate?.minIosVersion || '';
    if (form?.querySelector('[name="connectNoticeTitle"]')) form.querySelector('[name="connectNoticeTitle"]').value = data.connectGate?.noticeTitle || '';
    if (form?.querySelector('[name="connectNoticeBody"]')) form.querySelector('[name="connectNoticeBody"]').value = data.connectGate?.noticeBody || '';
    if (form?.querySelector('[name="freeNodesGateEnabled"]')) form.querySelector('[name="freeNodesGateEnabled"]').checked = !!data.freeNodesGate?.enabled;
    if (form?.querySelector('[name="freeNodesMinAndroidVersion"]')) form.querySelector('[name="freeNodesMinAndroidVersion"]').value = data.freeNodesGate?.minAndroidVersion || '';
    if (form?.querySelector('[name="freeNodesMinIosVersion"]')) form.querySelector('[name="freeNodesMinIosVersion"]').value = data.freeNodesGate?.minIosVersion || '';
    if (form?.querySelector('[name="forceAndroidUpdate"]')) form.querySelector('[name="forceAndroidUpdate"]').checked = !!data.forceUpdate?.android?.enabled;
    if (form?.querySelector('[name="forceAndroidMinVersion"]')) form.querySelector('[name="forceAndroidMinVersion"]').value = data.forceUpdate?.android?.minimumVersion || '';
    if (form?.querySelector('[name="forceIosUpdate"]')) form.querySelector('[name="forceIosUpdate"]').checked = !!data.forceUpdate?.ios?.enabled;
    if (form?.querySelector('[name="forceIosMinVersion"]')) form.querySelector('[name="forceIosMinVersion"]').value = data.forceUpdate?.ios?.minimumVersion || '';
    if (form?.querySelector('[name="announcementPollIntervalSeconds"]')) form.querySelector('[name="announcementPollIntervalSeconds"]').value = data.announcement?.pollIntervalSeconds ?? 60;
    const speedTest = data.speedTest || {};
    if (form?.querySelector('[name="speedTestEnabled"]')) form.querySelector('[name="speedTestEnabled"]').checked = speedTest.enabled !== false;
    for (const [name, value] of [
      ['speedTestDownloadUrl', speedTest.downloadUrl || ''], ['speedTestUploadUrl', speedTest.uploadUrl || ''],
      ['speedTestLatencyTestUrl', speedTest.latencyTestUrl || ''],
      ['speedTestDurationSeconds', speedTest.durationSeconds ?? 10], ['speedTestMaxBytes', speedTest.maxBytes ?? 52428800],
      ['speedTestMaxConcurrent', speedTest.maxConcurrent ?? 3],
    ]) { const input = form?.querySelector(`[name="${name}"]`); if (input) input.value = value; }
  if (form?.querySelector('[name="feedbackRetentionDays"]')) form.querySelector('[name="feedbackRetentionDays"]').value = data.feedback?.retentionDays ?? 30;
  if (form?.querySelector('[name="feedbackClosedRetentionDays"]')) form.querySelector('[name="feedbackClosedRetentionDays"]').value = data.feedback?.closedRetentionDays ?? 7;
  if (form?.querySelector('[name="feedbackAutoCloseDays"]')) form.querySelector('[name="feedbackAutoCloseDays"]').value = data.feedback?.autoCloseDays ?? 7;
  if (form?.querySelector('[name="feedbackClientCacheDays"]')) form.querySelector('[name="feedbackClientCacheDays"]').value = data.feedback?.feedbackClientCacheDays ?? data.feedback?.clientCacheDays ?? 7;
  if (form?.querySelector('[name="feedbackCleanupIntervalHours"]')) form.querySelector('[name="feedbackCleanupIntervalHours"]').value = data.feedback?.cleanupIntervalHours ?? 6;
  if (form?.querySelector('[name="feedbackUserCloseEnabled"]')) form.querySelector('[name="feedbackUserCloseEnabled"]').checked = data.feedback?.userCloseEnabled !== false;
  if (form?.querySelector('[name="feedbackE2eeTempViewTtlSeconds"]')) form.querySelector('[name="feedbackE2eeTempViewTtlSeconds"]').value = data.feedback?.e2eeTempViewTtlSeconds ?? 120;
  if (form?.querySelector('[name="feedbackE2eeTempBackgroundTtlSeconds"]')) form.querySelector('[name="feedbackE2eeTempBackgroundTtlSeconds"]').value = data.feedback?.e2eeTempBackgroundTtlSeconds ?? 180;
  if (form?.querySelector('[name="feedbackAttachmentMemCacheMB"]')) form.querySelector('[name="feedbackAttachmentMemCacheMB"]').value = data.feedback?.attachmentMemCacheMB ?? 24;
  if (form?.querySelector('[name="feedbackImageMemCacheMB"]')) form.querySelector('[name="feedbackImageMemCacheMB"]').value = data.feedback?.imageMemCacheMB ?? 12;
    if (form?.querySelector('[name="notificationTitleTemplate"]')) form.querySelector('[name="notificationTitleTemplate"]').value = data.announcement?.titleTemplate || '{title}';
    const checks = {
      generalAnnouncementsEnabled: data.announcement?.generalEnabled, nodeDisableNotificationsEnabled: data.announcement?.nodeDisableEnabled,
      uiHideAddNode: data.ui?.hideAddNode, uiHideScanQr: data.ui?.hideScanQr, uiHideSubscriptions: data.ui?.hideSubscriptions,
      uiHideUpdateButton: data.ui?.hideUpdateButton, uiHideHomeStats: data.ui?.hideHomeStats, uiHideAnnouncementEntry: data.ui?.hideAnnouncementEntry,
      privacyDeviceHeartbeatEnabled: data.privacy?.deviceHeartbeatEnabled, privacyDomainStatsEnabled: data.privacy?.domainStatsEnabled,
      privacyDiagnosticLogsEnabled: data.privacy?.diagnosticLogsEnabled, usedNodeReportEnabled: data.usedNodeReportEnabled !== false, trafficReportEnabled: data.trafficReportEnabled !== false,
    };
    for (const [key, value] of Object.entries(checks)) { const input = form?.querySelector(`[name="${key}"]`); if (input) input.checked = value !== false; }
  } catch (error) { toast(error.message, 'error'); throw error; }
}

async function loadAnnouncements() {
  $('#announcements-body').innerHTML = loadingRow(7);
  try {
    const data = await api('/announcements');
    const devices = await api('/admin/devices');
    const target = $('#announcement-form [name="targetDeviceIds"]');
    if (target) {
      const chosen = new Set([...target.selectedOptions].map((option) => option.value));
      target.innerHTML = devices.items.map((device) => `<option value="${esc(device.deviceId)}">${esc(device.deviceModel || '未知型号')} · ${esc(device.platform)} · ${esc(device.appVersion)} · ${esc(device.deviceId.slice(0, 8))}</option>`).join('');
      for (const option of target.options) option.selected = chosen.has(option.value);
    }
    const history = await api('/announcements/system-history');
    $('#system-history-body').innerHTML = history.items.length ? history.items.map((row) => `<tr><td>${formatDate(row.createdAt)}</td><td class="mono">${esc(row.deviceId)}</td><td>${esc(row.nodeKey || '—')}</td><td>${esc(row.title)}<div class="cell-sub">${esc(row.body)}</div></td><td>${row.deliveredAt ? formatDate(row.deliveredAt) : '未送达'}</td></tr>`).join('') : emptyRow(5, '暂无系统通知');
    $('#announcements-body').innerHTML = data.items.length ? data.items.map((row) => {
      const targets = row.audience === 'devices'
        ? (row.targets || []).map((target) => `${target.deviceModel || target.deviceId}${target.deviceName ? ' · ' + target.deviceName : ''}${target.delivered ? '（已显示）' : target.received ? '（未显示）' : '（未送达）'}`).join('、') || '指定设备'
        : '全部设备';
      return `<tr><td class="mono">#${row.id}</td><td><div class="cell-title">${esc(row.title)}</div></td><td><div class="truncate" style="max-width:360px" title="${esc(row.body)}">${esc(row.body)}</div></td><td><div class="cell-sub" style="max-width:280px;white-space:normal" title="${esc(targets)}">${esc(targets)}</div></td><td>${row.sentDevices ?? row.receivedDevices ?? 0}</td><td>${row.deliveredDevices ?? 0}</td><td><span class="chip">${row.active ? '生效' : '停用'}</span></td><td>${formatDate(row.createdAt)}</td><td class="align-right"><button class="button ghost small" data-action="announcement-toggle" data-id="${row.id}" data-active="${row.active ? '1' : '0'}">${row.active ? '停用' : '启用'}</button><button class="button ghost small" data-action="announcement-delete" data-id="${row.id}">删除</button></td></tr>`;
    }).join('') : emptyRow(9, '暂无公告');
  } catch (error) { $('#announcements-body').innerHTML = emptyRow(6, error.message); throw error; }
}

const DOMAIN_CATEGORY_CHIP_LABELS = { web: '网站', app: '软件', system: '系统', stun: 'STUN', unknown: '未分类' };

async function loadAnalytics() {
  $('#analytics-body').innerHTML = loadingRow(6);
  try {
    const query = new URLSearchParams(new FormData($('#analytics-filter')));
    for (const [key, value] of [...query]) if (!value) query.delete(key);
    if (state.analyticsCategory && state.analyticsCategory !== 'all') query.set('category', state.analyticsCategory); else query.delete('category');
    query.set('limit', '200');
    const data = await api(`/analytics/domains?${query}`);
    const sort = $('#analytics-filter').elements.sort.value;
    const items = [...data.items].sort((a, b) => (Number(b[sort]) || 0) - (Number(a[sort]) || 0));
    const summary = Array.isArray(data.categorySummary) ? data.categorySummary : [];
    const activeCategory = state.analyticsCategory || 'all';
    const totalDomains = summary.reduce((sum, item) => sum + Number(item.domainCount || 0), 0);
    const chips = [
      { category: 'all', label: '全部', title: '全部访问', color: '#94a3b8', domainCount: totalDomains },
      ...summary.map((item) => ({ ...item, label: DOMAIN_CATEGORY_CHIP_LABELS[item.category] || item.name || item.category, title: item.name || item.category })),
    ];
    const chipsElement = $('#analytics-category-chips');
    if (chipsElement) {
      chipsElement.innerHTML = chips.map((chip) => `<button type="button" class="domain-chip${chip.category === activeCategory ? ' active' : ''}" data-analytics-category="${esc(chip.category)}" data-testid="analytics-chip-${esc(chip.category)}" title="${esc(chip.title || chip.label)}：${Number(chip.domainCount || 0)} 个主域名" style="--cat-color:${esc(/^#[0-9a-f]{6}$/i.test(chip.color || '') ? chip.color : '#94a3b8')}"><span class="dot"></span><span>${esc(chip.label)}</span><span class="count">${Number(chip.domainCount || 0)}</span></button>`).join('');
      chipsElement.onclick = (event) => {
        const button = event.target.closest('[data-analytics-category]');
        if (!button) return;
        state.analyticsCategory = button.dataset.analyticsCategory || 'all';
        loadAnalytics().catch((error) => toast(error.message, 'error'));
      };
    }
    const activeName = activeCategory === 'all' ? '全部访问' : (summary.find((item) => item.category === activeCategory)?.name || activeCategory);
    $('#analytics-cards').innerHTML = [
      ['连接次数', Number(data.total.requests).toLocaleString('zh-CN'), `${activeName} · 所选日期范围`, '⇅'],
      ['下行流量', formatBytes(data.total.download), activeName, '↓'],
      ['上行流量', formatBytes(data.total.upload), activeName, '↑'],
      ['域名数量', items.length, '当前筛选有记录的主域名', '▤'],
    ].map(([label, value, note, icon]) => `<article class="stat-card"><div class="stat-top"><span>${label}</span><span class="stat-icon">${icon}</span></div><div class="stat-value">${value}</div><div class="stat-note">${note}</div></article>`).join('');
    $('#analytics-body').innerHTML = items.length ? items.map((row, index) => `<tr data-analytics-host="${esc(row.host)}" data-category="${esc(row.category || '')}"><td class="mono">#${index + 1}</td><td><div class="cell-title">${esc(domainDisplayHost(row.host))}</div></td><td>${domainCategoryBadge(row)}</td><td>${Number(row.requests).toLocaleString('zh-CN')}</td><td>${formatBytes(row.upload)}</td><td>${formatBytes(row.download)}</td></tr>`).join('') : emptyRow(6, activeCategory === 'all' ? '暂无访问流量数据' : '当前分类暂无访问流量数据');
  } catch (error) { $('#analytics-body').innerHTML = emptyRow(6, error.message); throw error; }
}

async function loadDomainCategories() {
  const rulesBody = $('#domain-rules-body');
  if (!rulesBody) return;
  rulesBody.innerHTML = loadingRow(7);
  try {
    const [rulesData, categoriesData] = await Promise.all([api('/analytics/domain-rules'), api('/analytics/domain-categories')]);
    state.domainRules = rulesData.items || [];
    state.domainCategories = categoriesData.items || [];
    const categoryOptions = state.domainCategories.map((category) => `<option value="${esc(category.code)}">${esc(category.name)}（${esc(category.code)}）</option>`).join('');
    const categorySelect = $('#domain-rule-category');
    if (categorySelect) {
      const previous = categorySelect.value;
      categorySelect.innerHTML = categoryOptions;
      if (previous && [...categorySelect.options].some((option) => option.value === previous)) categorySelect.value = previous;
    }
    rulesBody.innerHTML = state.domainRules.length ? state.domainRules.map((rule) => `<tr data-rule-id="${rule.id}"><td><span class="mono">${esc(rule.pattern)}</span></td><td>${rule.matchType === 'exact' ? '精确' : '后缀'}</td><td>${domainCategoryBadge({ categoryDisplayName: rule.label ? `${rule.categoryName} · ${rule.label}` : rule.categoryName, categoryColor: rule.categoryColor })}</td><td>${esc(rule.label || '—')}</td><td><span class="chip">${rule.enabled ? '启用' : '停用'}</span></td><td>${formatDate(rule.updatedAt)}</td><td class="align-right"><button class="button secondary small" type="button" data-domain-action="rule-edit" data-id="${rule.id}">编辑</button><button class="button ghost small" type="button" data-domain-action="rule-delete" data-id="${rule.id}">删除</button></td></tr>`).join('') : emptyRow(7, '暂无分类规则');
    const categoriesBody = $('#domain-categories-body');
    if (categoriesBody) {
      categoriesBody.innerHTML = state.domainCategories.map((category) => `<tr data-category-code="${esc(category.code)}"><td class="mono">${esc(category.code)}</td><td><input class="domain-cat-input" data-cat-field="name" value="${esc(category.name)}" maxlength="40" aria-label="分类名称 ${esc(category.code)}"></td><td><input class="domain-cat-color-input" data-cat-field="color" value="${esc(category.color)}" pattern="^#[0-9a-fA-F]{6}$" maxlength="7" aria-label="分类颜色 ${esc(category.code)}"></td><td>${category.builtin ? '<span class="chip">内置</span>' : '<span class="chip">自定义</span>'}<div class="cell-sub">${Number(category.ruleCount || 0)} 条规则</div></td><td class="align-right"><button class="button secondary small" type="button" data-domain-action="category-save" data-code="${esc(category.code)}">保存</button>${category.builtin ? '' : `<button class="button ghost small" type="button" data-domain-action="category-delete" data-code="${esc(category.code)}">删除</button>`}</td></tr>`).join('');
    }
    const ruleForm = $('#domain-rule-form');
    const resetRuleForm = () => {
      const idInput = $('#domain-rule-id'); if (idInput) idInput.value = '';
      const submit = $('#domain-rule-submit'); if (submit) submit.textContent = '添加规则';
      const cancel = $('#domain-rule-cancel'); if (cancel) cancel.hidden = true;
    };
    if (ruleForm) {
      ruleForm.onsubmit = async (event) => {
        event.preventDefault();
        const data = new FormData(ruleForm);
        const ruleId = String(data.get('id') || '').trim();
        const payload = {
          pattern: String(data.get('pattern') || ''), matchType: String(data.get('matchType') || 'suffix'),
          category: String(data.get('category') || ''), label: String(data.get('label') || ''),
          enabled: ruleForm.querySelector('[name="enabled"]')?.checked === true,
        };
        try {
          if (ruleId) { await api(`/analytics/domain-rules/${encodeURIComponent(ruleId)}`, { method: 'PATCH', body: payload }); toast('规则已更新'); }
          else { await api('/analytics/domain-rules', { method: 'POST', body: payload }); toast('规则已添加'); }
          ruleForm.reset(); resetRuleForm(); await loadDomainCategories();
        } catch (error) { toast(error.message, 'error'); }
      };
      const cancel = $('#domain-rule-cancel');
      if (cancel) cancel.onclick = () => { ruleForm.reset(); resetRuleForm(); };
    }
    const categoryForm = $('#domain-category-form');
    if (categoryForm) {
      categoryForm.onsubmit = async (event) => {
        event.preventDefault();
        const data = new FormData(categoryForm);
        try {
          await api('/analytics/domain-categories', { method: 'POST', body: { code: String(data.get('code') || ''), name: String(data.get('name') || ''), color: String(data.get('color') || '') } });
          toast('分类已新增'); categoryForm.reset(); const colorInput = categoryForm.querySelector('[name="color"]'); if (colorInput) colorInput.value = '#a78bfa';
          await loadDomainCategories();
        } catch (error) { toast(error.message, 'error'); }
      };
    }
    rulesBody.onclick = async (event) => {
      const button = event.target.closest('[data-domain-action]'); if (!button) return;
      const action = button.dataset.domainAction; const ruleId = Number(button.dataset.id);
      try {
        if (action === 'rule-edit') {
          const rule = state.domainRules.find((item) => item.id === ruleId); if (!rule) return;
          $('#domain-rule-id').value = String(rule.id); $('#domain-rule-pattern').value = rule.pattern;
          $('#domain-rule-matchType').value = rule.matchType; $('#domain-rule-category').value = rule.category;
          $('#domain-rule-label').value = rule.label || ''; $('#domain-rule-enabled').checked = rule.enabled;
          $('#domain-rule-submit').textContent = '保存修改'; $('#domain-rule-cancel').hidden = false;
          ruleForm?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } else if (action === 'rule-delete') {
          const rule = state.domainRules.find((item) => item.id === ruleId); if (!rule) return;
          if (!await confirmAction('删除分类规则', `确认删除规则「${rule.pattern}」（${rule.matchType === 'exact' ? '精确' : '后缀'}）？删除后相关域名会按剩余规则重新分类。`, '删除')) return;
          await api(`/analytics/domain-rules/${rule.id}`, { method: 'DELETE' }); toast('规则已删除'); await loadDomainCategories();
        }
      } catch (error) { toast(error.message, 'error'); }
    };
    const categoriesBodyHandler = $('#domain-categories-body');
    if (categoriesBodyHandler) categoriesBodyHandler.onclick = async (event) => {
      const button = event.target.closest('[data-domain-action]'); if (!button) return;
      const action = button.dataset.domainAction; const code = button.dataset.code;
      try {
        if (action === 'category-save') {
          const row = button.closest('tr');
          const name = row.querySelector('[data-cat-field="name"]').value; const color = row.querySelector('[data-cat-field="color"]').value;
          await api(`/analytics/domain-categories/${encodeURIComponent(code)}`, { method: 'PATCH', body: { name, color } });
          toast('分类已保存'); await loadDomainCategories();
        } else if (action === 'category-delete') {
          if (!await confirmAction('删除分类', `确认删除自定义分类「${code}」？仅未被任何规则引用的自定义分类可删除。`, '删除')) return;
          await api(`/analytics/domain-categories/${encodeURIComponent(code)}`, { method: 'DELETE' }); toast('分类已删除'); await loadDomainCategories();
        }
      } catch (error) { toast(error.message, 'error'); }
    };
  } catch (error) { rulesBody.innerHTML = emptyRow(7, error.message); throw error; }
}

function humanLogMessage(row) {
  const raw = String(row.message || '');
  if (!raw.startsWith('event:')) return raw || '无消息';
  const body = raw.slice(6);
  const [name, ...rest] = body.split(' ');
  const extra = rest.join(' ');
  const node = (extra.match(/node=([^ ]+)/) || [])[1];
  const map = {
    connect_click: node ? `点击了连接按钮（节点：${node}${/running=true/.test(extra) ? '，当时已连接' : '，当时未连接'}）` : '点击了连接按钮',
    prepare: /already-granted/.test(extra) ? 'VPN 权限已具备' : '正在申请 VPN 权限',
    core_loading: '正在加载 VPN 内核',
    core_platform_done: '内核平台初始化完成',
    core_touch_done: '内核启动流程完成',
    core_server_created: '内核服务已创建',
    core_setup_done: '内核初始化完成',
    start_vpn: node ? `开始连接节点：${node}` : '开始连接 VPN',
    connect_success: '连接成功',
    connect_failed: `连接失败：${extra || '未知原因'}`,
    service_on_start: 'VPN 服务已启动',
    connect_again: '正在尝试重新连接',
  };
  if (name === 'connect_click' && /请升级到最新版/.test(extra)) {
    return '连接失败：当前版本过低，请升级到最新版';
  }
  if (map[name]) return map[name];
  if (name === 'prepare' && /already-granted/.test(extra)) return 'VPN 权限已具备';
  return `连接过程：${name}${extra ? '（' + extra + '）' : ''}`;
}

async function loadCrashes() {
  $('#crashes-body').innerHTML = loadingRow(7);
  try {
    const kind = $('#crash-kind-filter')?.value || 'result';
    const query = new URLSearchParams({ page: String(state.pages.crashes || 1), pageSize: '30', kind });
    const data = await api('/crashes?' + query);
    const items = data.items;
    $('#crashes-body').innerHTML = items.length ? items.map((row) => {
      const messageText = String(row.message || '');
      const isEvent = messageText.startsWith('event:');
      const isUpgradeFailure = messageText.startsWith('event:connect_click') && /请升级到最新版/.test(messageText);
      const isSuccess = messageText.startsWith('event:connect_success');
      const outcomeLabel = row.firstConnect ? '首次连接' : isSuccess ? '连接成功' : isUpgradeFailure ? '连接失败' : messageText.startsWith('event:connect_failed') ? '连接失败' : '连接事件';
      return `<tr><td>${formatDate(row.createdAt)}</td><td><div class="cell-title">${esc(row.platform || '—')}</div><div class="cell-sub">${esc(row.appVersion || '—')}</div></td><td>${esc(row.device || '—')}<div class="cell-sub">${esc(row.osVersion || '')}</div></td><td><span class="chip">${isEvent ? outcomeLabel : '崩溃'}</span></td><td><details><summary>${esc(row.firstConnect ? '首次连接成功' : humanLogMessage(row))}</summary><pre class="mono" style="white-space:pre-wrap;max-height:260px;overflow:auto">${esc(row.stack || row.message || '')}</pre></details></td><td class="mono">${esc(row.ip || '—')}</td><td class="align-right"><button class="button ghost small" data-action="crash-delete" data-id="${row.id}">删除</button></td></tr>`;
    }).join('') : emptyRow(7, kind === 'crash' ? '暂无崩溃日志' : '暂无连接事件');
    pagination('#crashes-pagination', data.pagination, 'crashes');
  } catch (error) { $('#crashes-body').innerHTML = emptyRow(7, error.message); throw error; }
}

async function loadAudit() {
  $('#audit-body').innerHTML = loadingRow(6);
  try {
    const query = new URLSearchParams(new FormData($('#audit-filter')));
    for (const [key, value] of [...query]) if (!value) query.delete(key);
    query.set('page', state.pages.audit); query.set('pageSize', 30);
    const data = await api(`/audit?${query}`);
    $('#audit-body').innerHTML = data.items.length ? data.items.map((row) => `<tr><td>${formatDate(row.createdAt)}</td><td><div class="cell-title">${esc(row.actorEmail || '系统')}</div><div class="cell-sub">ID ${row.actorId || '—'}</div></td><td><span class="chip">${esc(row.action)}</span></td><td>${esc(row.targetType)} #${esc(row.targetId || '—')}</td><td class="mono">${esc(row.ip || '—')}</td><td><span class="mono truncate" title="${esc(JSON.stringify(row.detail))}">${esc(JSON.stringify(row.detail))}</span></td></tr>`).join('') : emptyRow(6, '没有匹配的审计记录');
    pagination('#audit-pagination', data.pagination, 'audit');
  } catch (error) { $('#audit-body').innerHTML = emptyRow(6, error.message); throw error; }
}

$('#crash-kind-filter').addEventListener('change', () => { state.pages.crashes = 1; loadCrashes().catch(() => {}); });

$('#client-config-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const formElement = event.currentTarget;
  const form = new FormData(formElement);
  try {
    const body = {};
    for (const key of ['nodeCheckIntervalSeconds','appHeartbeatIntervalSeconds','vpnHeartbeatIntervalSeconds','onlineTimeoutSeconds','deviceRetentionDays','liveRetentionHours','announcementPollIntervalSeconds','feedbackRetentionDays','feedbackClosedRetentionDays','feedbackAutoCloseDays','feedbackClientCacheDays','feedbackCleanupIntervalHours','feedbackE2eeTempViewTtlSeconds','feedbackE2eeTempBackgroundTtlSeconds','feedbackAttachmentMemCacheMB','feedbackImageMemCacheMB','speedTestDurationSeconds','speedTestMaxBytes','speedTestMaxConcurrent','freeNodesRefreshMinutes','trafficReportIntervalSeconds']) {
      body[key] = Number(form.get(key));
    }
    body.notificationTitleTemplate = String(form.get('notificationTitleTemplate') || '{title}');
    for (const key of ['generalAnnouncementsEnabled','nodeDisableNotificationsEnabled','uiHideAddNode','uiHideScanQr','uiHideSubscriptions','uiHideUpdateButton','uiHideHomeStats','uiHideAnnouncementEntry','privacyDeviceHeartbeatEnabled','privacyDomainStatsEnabled','privacyDiagnosticLogsEnabled','usedNodeReportEnabled','trafficReportEnabled','feedbackUserCloseEnabled','speedTestEnabled']) {
      body[key] = formElement.querySelector(`[name="${key}"]`)?.checked === true;
    }
    body.connectGateEnabled = formElement.querySelector('[name="connectGateEnabled"]')?.checked || false;
    body.connectMinAndroidVersion = formElement.querySelector('[name="connectMinAndroidVersion"]')?.value || '';
    body.connectMinIosVersion = formElement.querySelector('[name="connectMinIosVersion"]')?.value || '';
    body.connectNoticeTitle = formElement.querySelector('[name="connectNoticeTitle"]')?.value || '';
    body.connectNoticeBody = formElement.querySelector('[name="connectNoticeBody"]')?.value || '';
    body.freeNodesGateEnabled = formElement.querySelector('[name="freeNodesGateEnabled"]')?.checked || false;
    body.freeNodesMinAndroidVersion = formElement.querySelector('[name="freeNodesMinAndroidVersion"]')?.value || '';
    body.freeNodesMinIosVersion = formElement.querySelector('[name="freeNodesMinIosVersion"]')?.value || '';
    body.forceAndroidUpdate = formElement.querySelector('[name="forceAndroidUpdate"]')?.checked || false;
    body.forceAndroidMinVersion = formElement.querySelector('[name="forceAndroidMinVersion"]')?.value || '';
    body.forceIosUpdate = formElement.querySelector('[name="forceIosUpdate"]')?.checked || false;
    body.forceIosMinVersion = formElement.querySelector('[name="forceIosMinVersion"]')?.value || '';
    body.speedTestDownloadUrl = formElement.querySelector('[name="speedTestDownloadUrl"]')?.value?.trim() || '';
    body.speedTestUploadUrl = formElement.querySelector('[name="speedTestUploadUrl"]')?.value?.trim() || '';
    body.speedTestLatencyTestUrl = formElement.querySelector('[name="speedTestLatencyTestUrl"]')?.value?.trim() || '';
    await api('/admin/client-config', { method: 'PUT', body });
    await loadClientConfig();
    toast('客户端配置已保存');
  } catch (error) { toast(error.message, 'error'); }
});

$('#announcement-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const formElement = event.currentTarget;
  const form = new FormData(formElement);
  try {
    const targetSelect = formElement.querySelector('[name="targetDeviceIds"]');
    const targetDeviceIds = targetSelect ? [...targetSelect.selectedOptions].map((option) => option.value) : [];
    const audience = form.get('audience');
    await api('/announcements', { method: 'POST', body: { title: form.get('title'), body: form.get('body'), targetDeviceIds: audience === 'devices' ? targetDeviceIds : [] } });
    formElement.reset(); toast('公告已发布'); await loadAnnouncements();
  } catch (error) { toast(error.message, 'error'); }
});

$('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('[type="submit"]', event.currentTarget); button.disabled = true;
  $('#login-error').textContent = '';
  try {
    const form = new FormData(event.currentTarget);
    const payload = await api('/auth/login', { method: 'POST', body: { email: form.get('email'), password: form.get('password') }, retry: false });
    saveSession(payload); showShell(); toast('登录成功');
  } catch (error) { $('#login-error').textContent = error.message; }
  finally { button.disabled = false; }
});

$('#logout-button').addEventListener('click', async () => {
  try { await api('/auth/logout', { method: 'POST', body: { refreshToken: state.refreshToken } }); } catch { /* local logout still completes */ }
  clearSession(); showLogin(); toast('已退出登录');
});

$('.nav').addEventListener('click', (event) => { const button = event.target.closest('[data-view]'); if (button) navigate(button.dataset.view); });
$('#content').addEventListener('click', (event) => { const button = event.target.closest('[data-go]'); if (button) navigate(button.dataset.go); });
for (const [selector, loader] of [['#user-filter', loadUsers], ['#node-filter', loadNodes], ['#patch-filter', loadPatches], ['#audit-filter', loadAudit], ['#analytics-filter', loadAnalytics]]) {
  $(selector).addEventListener('submit', (event) => { event.preventDefault(); loader().catch((error) => toast(error.message, 'error')); });
}
const nodeHealthConfigForm = $('#node-health-config-form'); if (nodeHealthConfigForm) nodeHealthConfigForm.addEventListener('submit', async (event) => {
  event.preventDefault(); const form = new FormData(nodeHealthConfigForm);
  try {
    await api('/admin/client-config', { method: 'PUT', body: { nodeHealthCheckIntervalMinutes: Number(form.get('nodeHealthCheckIntervalMinutes')), nodeHealthFailThreshold: Number(form.get('nodeHealthFailThreshold')) } });
    toast('可用性检测配置已保存'); await loadNodeHealth();
  } catch (error) { toast(error.message, 'error'); }
});
for (const selector of ['#observed-days', '#observed-show-ignored']) {
  const element = $(selector); if (element) element.addEventListener('change', () => { loadObservedNodes().catch((error) => toast(error.message, 'error')); });
}

$('#content').addEventListener('click', async (event) => {
  const pageButton = event.target.closest('[data-page-kind]');
  if (pageButton && !pageButton.disabled) {
    const kind = pageButton.dataset.pageKind; state.pages[kind] = Number(pageButton.dataset.page);
    return navigate(kind);
  }
  const button = event.target.closest('[data-action]'); if (!button) return;
  const action = button.dataset.action; const itemId = Number(button.dataset.id);
  try {
    if (action === 'announcement-toggle') { const active = button.dataset.active === '1'; await api(`/announcements/${itemId}`, { method: 'PATCH', body: { active: !active } }); toast(active ? '公告已停用' : '公告已启用'); await loadAnnouncements(); return; }
    if (action === 'announcement-delete') { if (await confirmAction('删除公告', '确认删除这条公告？', '删除')) { await api(`/announcements/${itemId}`, { method: 'DELETE' }); toast('公告已删除'); await loadAnnouncements(); } return; }
    if (action === 'copy-download') { await copyText(button.dataset.url); return toast('下载直链已复制'); }
    if (action === 'refresh-device-list') { await loadDeviceList(); return; }
    if (action === 'device-history') { await openDeviceHistory(String(button.dataset.id)); return; }
    if (action === 'device-policy') { openDevicePolicy(button.dataset.id); return; }
    if (action === 'feedback-open') {
      const targetId = Number(button.dataset.id);
      if (Number(state.feedback.activeId) === targetId && state.feedback.active && !state.feedback.active._loading && !state.feedback.active._loadError) { renderFeedbackActive(); return; }
      await openFeedbackThread(targetId); return;
    }
    if (action === 'feedback-open-device') { await openDeviceFromFeedback(button.dataset.id); return; }
    if (action === 'clear-device-search') { state.deviceListSearch = ''; state.pages['device-list'] = 1; const input = $('#device-list-search'); if (input) input.value = ''; await loadDeviceList(); return; }
    if (action === 'feedback-e2ee-key') { await openAdminE2eeModal(); return; }
    if (action === 'feedback-e2ee-attach') { const fileInput = $('#feedback-reply-file'); if (fileInput && !fileInput.disabled) fileInput.click(); return; }
    if (action === 'feedback-e2ee-attachment-clear') { state.feedback.pendingAttachment = null; renderFeedbackActive(); return; }
    if (action === 'feedback-decrypt-retry') {
      const active = state.feedback.active; if (!active || active._loading) return;
      decryptFeedbackE2EE(active.thread.id, { force: true, retryFailed: true }).catch(() => {}); return;
    }
    if (action === 'feedback-attachment-retry') { await retryFeedbackAttachment(state.feedback.active, itemId); return; }
    if (action === 'feedback-message-retry') { await retryFeedbackTextMessage(state.feedback.active, itemId); return; }
    if (action === 'feedback-types') { await openFeedbackTypes(); return; }
    if (action === 'refresh-feedback') { await loadFeedback(); return; }
    if (action === 'feedback-clear-decrypt-cache') {
      if (!await confirmAction('清除本地解密缓存', '将清除当前浏览器保存的全部 E2EE 已解密文本与附件明文缓存（IndexedDB + 内存），不影响服务器消息、管理员密钥与客户端缓存配置。确定清除？', '清除')) return;
      const active = state.feedback.active;
      const reopenId = active && !active._loading && !active._loadError && fbwIsE2ee(active.thread) ? active.thread.id : null;
      const cleared = await fbwClearAllDecryptCache();
      toast(`已清除本地解密缓存（文本 ${cleared.texts} 条、附件 ${cleared.attachments} 个）`);
      if (reopenId) await openFeedbackThread(reopenId, { connect: false });
      return;
    }
    if (action === 'feedback-toggle-status') {
      const active = state.feedback.active; if (!active) return;
      if (active._loading) return;
      const thread = active.thread; const closed = fbwIsClosedThread(thread);
      if (closed) {
        if (!await confirmAction('重新打开会话', '重新打开后用户与管理员可以继续发送消息与附件。', '重新打开')) return;
        const res = await api(`/admin/feedback/threads/${thread.id}/reopen`, { method: 'POST', body: {} });
        toast('会话已重新打开');
        state.feedback.threads = state.feedback.threads.map((row) => row.id === thread.id ? { ...row, ...(res.thread || {}) } : row);
        await loadFeedbackThreadsOnly(); await openFeedbackThread(thread.id, { connect: false });
      } else {
        if (!await confirmAction('结束会话', '结束后用户与管理员都不能再发送消息、上传附件或回复；已结束会话将在保留期满后被自动清理。', '结束会话')) return;
        const res = await api(`/admin/feedback/threads/${thread.id}/close`, { method: 'POST', body: {} });
        state.feedback.pendingAttachment = null;
        toast('会话已结束');
        state.feedback.threads = state.feedback.threads.map((row) => row.id === thread.id ? { ...row, ...(res.thread || {}) } : row);
        await loadFeedbackThreadsOnly(); await openFeedbackThread(thread.id, { connect: false });
      }
      renderFeedbackCleanupInfo();
      return;
    }
    if (action === 'feedback-cleanup-now') {
      const info = state.feedback.cleanup || {};
      const autoDays = Number(info.autoCloseDays ?? 7);
      const closedDays = Number(info.closedRetentionDays ?? 7);
      const inactiveDays = Number(info.retentionDays ?? 30);
      const message = `将${autoDays > 0 ? `自动结束超过 ${autoDays} 天无新内容的会话，并` : ''}删除已结束满 ${closedDays} 天或超过 ${inactiveDays} 天无活动的会话及其附件、E2EE 信封与上传记录。此操作不可恢复。`;
      if (!await confirmAction('立即清理过期会话', message, '立即清理')) return;
      button.disabled = true;
      try {
        const res = await api('/admin/feedback/cleanup/run', { method: 'POST', body: {} });
        state.feedback.cleanup = res; renderFeedbackCleanupInfo(res);
        const r = res.lastCleanup || {};
        toast(`清理完成：删除 ${Number(r.threads || 0)} 个会话${r.autoClosed ? `，自动结束 ${Number(r.autoClosed)} 个会话` : ''}`);
        await loadFeedback();
      } catch (error) { toast(error.message || '清理失败，请稍后重试', 'error'); }
      finally { button.disabled = false; }
      return;
    }
    if (action === 'save-feedback-permissions') {
      const active = state.feedback.active; if (!active) return;
      if (fbwIsClosedThread(active.thread)) { toast('该反馈会话已结束，无法修改发送权限', 'error'); return; }
      const allowImage = $('#feedback-perm-image')?.checked === true; const allowFile = $('#feedback-perm-file')?.checked === true; const allowVideo = $('#feedback-perm-video')?.checked === true; const fileMaxMB = Number($('#feedback-perm-max')?.value) || 5; const videoMaxMB = Number($('#feedback-perm-video-max')?.value) || 30;
      await api(`/admin/feedback/threads/${active.thread.id}/permissions`, { method: 'PATCH', body: { allowImage, allowFile, allowVideo, fileMaxMB, videoMaxMB } });
      toast('发送权限已保存'); await openFeedbackThread(active.thread.id, { connect: false }); return;
    }
    if (action === 'device-notify') { openDeviceNotify(button.dataset.id); return; }
    if (action === 'device-delete') {
      const device = (state.deviceList || []).find((item) => item.deviceId === button.dataset.id);
      if (await confirmAction('删除设备', `确认删除设备 ${device?.deviceModel || button.dataset.id}？历史统计仍保留。`, '删除')) {
        await api(`/admin/devices/${encodeURIComponent(button.dataset.id)}`, { method: 'DELETE' }); toast('设备已删除'); await loadDeviceList();
      }
      return;
    }
    if (action === 'refresh-downloads') { await loadDownloads(); return; }
    if (action === 'refresh-crashes') { location.reload(); return; }
    if (action === 'traffic-query') { queryTraffic(); return; }
    if (action === 'traffic-preset') { setTrafficPreset(Number(button.dataset.minutes) || 60); return; }
    if (action === 'device-merge') { const source = button.dataset.source; const target = button.dataset.target; if (await confirmAction('合并设备', '确认把旧设备记录合并到最新设备？合并后旧设备 ID 不再显示，历史统计保留。', '确认合并')) { const result = await api('/admin/devices/merge', { method: 'POST', body: { sourceDeviceId: source, targetDeviceId: target } }); toast('设备已合并'); await loadDevices(); } return; }
    if (action === 'crash-delete') { if (await confirmAction('删除崩溃日志', '确认删除这条记录？', '删除')) { await api(`/crashes/${itemId}`, { method: 'DELETE' }); toast('已删除'); await loadCrashes(); } return; }
    if (action === 'user-create') return openUserForm();
    if (action === 'user-edit') return openUserForm(state.users.find((item) => item.id === itemId));
    if (action === 'user-password') return openPasswordForm(state.users.find((item) => item.id === itemId));
    if (action === 'user-delete') {
      const user = state.users.find((item) => item.id === itemId);
      if (await confirmAction('删除用户', `将永久删除 ${user.email} 及其订阅，操作会写入审计。`, '删除用户')) { await api(`/users/${itemId}`, { method: 'DELETE' }); toast('用户已删除'); await loadUsers(); }
      return;
    }
    if (action === 'node-create') return openNodeForm();
    if (action === 'node-edit') return openNodeForm(state.nodes.find((item) => item.id === itemId));
    if (action === 'node-health-run') {
      if (button.disabled) return; button.disabled = true;
      try { const data = await api('/admin/nodes/health/run', { method: 'POST', body: {} }); const c = data.summary || {}; toast(`检测完成：正常 ${Number(c.healthy || 0)} · 异常 ${Number(c.unhealthy || 0)} · 跳过 ${Number(c.skipped || 0)} · 自动停用 ${Number(c.disabled || 0)} · 自动恢复 ${Number(c.restored || 0)}`); await Promise.all([loadNodes(), loadNodeHealth()]); } finally { button.disabled = false; }
      return;
    }
    if (action === 'node-import-create') return openNodeImportSourceForm();
    if (action === 'node-import-edit') return openNodeImportSourceForm((state.importSources || []).find((item) => Number(item.id) === itemId));
    if (action === 'refresh-node-import-sources') { await loadNodeImportSources({ forceLoading: true }); return; }
    if (action === 'node-import-test') {
      const button = event.target.closest('[data-id]'); if (button) button.disabled = true;
      try { const data = await api(`/admin/node-import-sources/${itemId}/test`, { method: 'POST', body: {} }); if (data.ok) toast(`连接成功：${data.format || ''} 解析 ${Number(data.validCount || 0)} 个有效节点${data.invalidCount ? `（跳过 ${data.invalidCount} 个无效）` : ''}`); else toast(`测试失败：${data.error || '抓取失败'}`, 'error'); } finally { if (button) button.disabled = false; }
      return;
    }
    if (action === 'node-import-refresh') {
      const button = event.target.closest('[data-id]'); if (button) button.disabled = true;
      try { const data = await api(`/admin/node-import-sources/${itemId}/refresh`, { method: 'POST', body: {} }); const c = data.result?.counts || {}; if (data.ok) toast(data.result?.skippedNodes ? '刷新完成：内容未变化，未写入节点' : `刷新完成：新增 ${Number(c.new || 0)} · 更新 ${Number(c.updated || 0)} · 重启用 ${Number(c.reEnabled || 0)} · 停用 ${Number(c.disabled || 0)}`); else toast(`刷新失败：${data.result?.error || '抓取失败'}`, 'error'); await loadNodes(); } finally { if (button) button.disabled = false; }
      return;
    }
    if (action === 'node-import-delete') {
      const source = (state.importSources || []).find((item) => Number(item.id) === itemId) || { id: itemId };
      if (!await confirmAction('删除导入源', `删除「${source.name || '#' + itemId}」后，其导入的平台免费节点将全部停用（不物理删除）；手建节点与用户使用过的候选不受影响。确认删除？`, '确认删除')) return;
      await api(`/admin/node-import-sources/${itemId}`, { method: 'DELETE' }); toast('导入源已删除，相关导入节点已停用'); await loadNodes(); return;
    }
    if (action === 'observed-node-collect') {
      const key = button.dataset.observedKey; const item = (state.observedNodes?.items || []).find((entry) => entry.nodeKey === key);
      if (!item) return toast('候选节点已刷新，请重试', 'error');
      return openNodeForm(null, item);
    }
    if (action === 'observed-node-ignore') {
      const key = button.dataset.observedKey; const item = (state.observedNodes?.items || []).find((entry) => entry.nodeKey === key);
      if (!item) return toast('候选节点已刷新，请重试', 'error');
      if (!await confirmAction('忽略候选节点', `忽略后「${item.nodeName || item.nodeKey}」将从待收录列表隐藏，可在「显示已忽略」中恢复；不会影响用户心跳记录或已入库节点。`, '忽略')) return;
      await api('/admin/nodes/observed/ignore', { method: 'POST', body: { nodeKey: item.nodeKey } });
      toast('已忽略该候选节点'); await loadObservedNodes(); return;
    }
    if (action === 'observed-node-restore') {
      const key = button.dataset.observedKey; if (!key) return;
      await api('/admin/nodes/observed/restore', { method: 'POST', body: { nodeKey: key } });
      toast('已恢复该候选节点'); await loadObservedNodes(); return;
    }
    if (action === 'refresh-observed-nodes') { await loadObservedNodes({ forceLoading: true }); return; }
    if (action === 'node-toggle') {
      const node = state.nodes.find((item) => item.id === itemId);
      if (node.enabled) {
        const reason = window.prompt('停用理由（会作为公告发给客户端）', '节点已停用，请切换其他节点');
        if (reason === null) return;
        await api(`/nodes/${itemId}`, { method: 'PATCH', body: { enabled: false, disableReason: reason } });
        toast('节点已停用，公告已发布');
      } else {
        await api(`/nodes/${itemId}`, { method: 'PATCH', body: { enabled: true } });
        toast('节点已启用');
      }
      return loadNodes();
    }
    if (action === 'node-delete') { const node = state.nodes.find((item) => item.id === itemId); if (await confirmAction('删除节点', `确认删除 ${node.name}？相关订阅将不再输出此节点。`, '删除节点')) { await api(`/nodes/${itemId}`, { method: 'DELETE' }); toast('节点已删除'); await loadNodes(); } return; }
    if (action === 'subscription-create') return subscriptionForm();
    if (action === 'subscription-edit') return subscriptionForm(state.subscriptions.find((item) => item.id === itemId));
    if (action === 'subscription-copy') { const sub = state.subscriptions.find((item) => item.id === itemId); const token = state.tokens[itemId]; if (!token) return toast('原始 token 未保存在服务器，请点击“轮换”生成并复制新链接', 'error'); await copyText(publicSubscriptionUrl(token)); return toast('订阅链接已复制'); }
    if (action === 'subscription-rotate') { const sub = state.subscriptions.find((item) => item.id === itemId); if (await confirmAction('轮换 Token', `${sub.name} 的旧公开链接将立即失效。`, '轮换并生成链接')) { const result = await api(`/subscriptions/${itemId}/rotate`, { method: 'POST' }); state.tokens[itemId] = result.token; showToken(result.subscription, result.token); await loadSubscriptions(); } return; }
    if (action === 'subscription-delete') { const sub = state.subscriptions.find((item) => item.id === itemId); if (await confirmAction('删除订阅', `确认删除 ${sub.name}？公开链接将失效。`, '删除订阅')) { await api(`/subscriptions/${itemId}`, { method: 'DELETE' }); toast('订阅已删除'); await loadSubscriptions(); } return; }
    if (action === 'patch-upload') return openPatchUpload();
    if (action === 'patch-download') return downloadPatch(state.patches.find((item) => item.id === itemId));
    if (action === 'patch-activate') { const patch = state.patches.find((item) => item.id === itemId); if (await confirmAction('发布补丁', `将 ${patch.channel} 通道切换到 v${patch.version}，当前激活版会成为历史版本。`, '发布版本')) { await api(`/patches/${itemId}/activate`, { method: 'POST' }); toast('补丁已发布'); await loadPatches(); } return; }
    if (action === 'patch-rollback') { if (await confirmAction('回滚补丁', '当前激活版将回滚，系统会恢复最近的历史版本。', '确认回滚')) { await api(`/patches/${itemId}/rollback`, { method: 'POST' }); toast('补丁已回滚'); await loadPatches(); } return; }
    if (action === 'patch-delete') { const patch = state.patches.find((item) => item.id === itemId); if (await confirmAction('删除补丁', `删除 v${patch.version} 的元数据和分发文件。`, '删除补丁')) { await api(`/patches/${itemId}`, { method: 'DELETE' }); toast('补丁已删除'); await loadPatches(); } return; }
  } catch (error) { toast(error.message, 'error'); }
});


// ===== 问题反馈会话（反馈会话 · 客户支持工作台，WebSocket 实时） =====
  state.feedback = { threads: [], activeId: null, active: null, socket: null, retryTimer: null, pingTimer: null, connecting: false, sending: false, conn: 'idle', typing: {}, pendingAttachment: null, attachmentBusy: null, cleanup: null, attachmentCache: new Map(), attachmentCacheBytes: 0, textCache: new Map(), clientCacheDays: null };
state.deviceListSearch = '';

let fbwOpenSeq = 0;
let fbwOpenAbortController = null;
let fbwDecryptSeq = 0;
const FBW_ATTACHMENT_TIMEOUT_MS = 20000;
const FBW_LARGE_ATTACHMENT_TIMEOUT_MS = 60000;
const FBW_CACHE_DB_NAME = 'myvpn-admin-feedback-decrypt';
const FBW_CACHE_DB_VERSION = 1;
const FBW_CACHE_DEFAULT_ATTACHMENT_MB = 512;
const FBW_CACHE_DEFAULT_ATTACHMENT_ITEMS = 100;
const FBW_CACHE_DEFAULT_TEXT_ITEMS = 5000;
const FBW_CACHE_MEMORY_ATTACHMENT_MB = 256;
const FBW_CACHE_MAINTENANCE_INTERVAL_MS = 30 * 60 * 1000;
let fbwCacheDbPromise = null;
let fbwCacheMaintenanceTimer = null;
const FBW_PLATFORM = { ios: 'iOS', android: 'Android' };

function fbwPad(value) { return String(value).padStart(2, '0'); }
function fbwDate(value) { const date = new Date(value); return Number.isNaN(date.getTime()) ? null : date; }
function fbwClock(value) {
  const date = fbwDate(value); if (!date) return '—';
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return `${fbwPad(date.getHours())}:${fbwPad(date.getMinutes())}`;
  const yesterday = new Date(now); yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return '昨天';
  return `${fbwPad(date.getMonth() + 1)}/${fbwPad(date.getDate())}`;
}
function fbwStamp(value) {
  const date = fbwDate(value); if (!date) return '—';
  const now = new Date(); const hm = `${fbwPad(date.getHours())}:${fbwPad(date.getMinutes())}`;
  if (date.toDateString() === now.toDateString()) return hm;
  return `${fbwPad(date.getMonth() + 1)}/${fbwPad(date.getDate())} ${hm}`;
}
function fbwPlatform(thread) {
  const raw = String(thread?.platform || '').trim();
  if (!raw) return '未知平台';
  return FBW_PLATFORM[raw.toLowerCase()] || raw;
}
// 会话头像：当前会话用 M（MyVPN 品牌色），列表里其它 Android 显示 A，其余显示 ?
function fbwAvatar(thread, active = true) {
  if (active) return 'M';
  const platform = String(thread?.platform || '').toLowerCase();
  if (platform === 'android') return 'A';
  const model = String(thread?.deviceModel || '');
  if (/android/i.test(model)) return 'A';
  return '?';
}
function fbwStatus(thread) {
  const status = String(thread?.status || '').toLowerCase();
  if (status === 'closed' || status === 'resolved' || status === 'done') return { text: '已结束', cls: 'done' };
  if (status === 'open') return { text: '待处理', cls: '' };
  return { text: '处理中', cls: '' };
}
function fbwIsClosedThread(thread) { return String(thread?.status || '').toLowerCase() === 'closed'; }
function fbwThreadClosed(active) { return Boolean(active && fbwIsClosedThread(active.thread)); }
function fbwCloseReasonLabel(reason) { return reason === 'auto' ? '自动结束' : (reason === 'user' ? '用户结束' : '人工结束'); }
function fbwThreadTitle(row) { return `${row.categoryName || '其他'} · ${row.deviceModel || '未知设备'}`; }
function fbwPreview(row) {
  const text = String(row.lastMessage || '').replace(/\s+/g, ' ').trim();
  if (text) return text;
  if (row.lastMessageAt) {
    const type = row.lastMessageType;
    if (type === 'image') return '[图片]';
    if (type === 'video') return '[视频]';
    if (type === 'file') return '[文件]';
    if ((row.encryptionMode || 'server') === 'e2ee') return '[加密消息]';
  }
  return String(row.description || '').replace(/\s+/g, ' ').trim() || '暂无消息';
}
function fbwThreadMeta(row) {
  const parts = [fbwClock(row.lastMessageAt || row.updatedAt)];
  const images = Number(row.imageCount || 0);
  const unread = Number(row.unreadAdmin || 0);
  if (images > 0) parts.push(`${images} 张图片`);
  else if (unread > 0) parts.push('未读');
  return parts.join(' · ');
}
function fbwKv(label, value, cls = '') {
  const text = value === undefined || value === null || value === '' ? '—' : String(value);
  return `<div class="fbw-kv"><span>${esc(label)}</span><b class="${cls}" title="${esc(text)}">${esc(text)}</b></div>`;
}

function setFeedbackConnection(status) {
  state.feedback.conn = status;
  const pill = $('#feedback-conn'); const text = $('#feedback-conn-text');
  if (!pill || !text) return;
  pill.classList.toggle('online', status === 'online');
  pill.classList.toggle('pending', status === 'pending');
  pill.classList.toggle('offline', status === 'offline');
  text.textContent = status === 'online' ? 'WebSocket 已连接 · 实时'
    : status === 'pending' ? 'WebSocket 连接中…'
      : status === 'offline' ? '连接已断开 · 重连中' : 'WebSocket 未连接';
}
function fbwScheduleReconnect() {
  if (state.view !== 'feedback' || state.feedback.retryTimer) return;
  state.feedback.retryTimer = setTimeout(() => { state.feedback.retryTimer = null; connectFeedbackSocket().catch(() => {}); }, 3000);
}
function closeFeedbackSocket() {
  fbwAbortOpenThread();
  fbwCancelActiveDecrypt();
  if (state.feedback.retryTimer) { clearTimeout(state.feedback.retryTimer); state.feedback.retryTimer = null; }
  if (state.feedback.pingTimer) { clearInterval(state.feedback.pingTimer); state.feedback.pingTimer = null; }
  if (state.feedback.socket) {
    const socket = state.feedback.socket; state.feedback.socket = null;
    try { socket.onopen = null; socket.onmessage = null; socket.onclose = null; socket.onerror = null; socket.close(); } catch {}
  }
  state.feedback.connecting = false;
  setFeedbackConnection('idle');
}

async function openDeviceFromFeedback(deviceId) {
  if (!deviceId) return;
  state.feedback.deviceHighlight = deviceId;
  state.deviceListSearch = deviceId;
  state.pages['device-list'] = 1;
  await navigate('device-list');
  const input = $('#device-list-search'); if (input) input.value = deviceId;
  const row = [...document.querySelectorAll('[data-device-row]')].find((el) => el.dataset.deviceRow === deviceId);
  if (row) { row.scrollIntoView({ block: 'center', behavior: 'smooth' }); row.classList.add('device-row-highlight'); }
}

function renderFeedbackCleanupInfo(data) {
  const el = $('#feedback-cleanup-info'); if (!el) return;
  const d = data || state.feedback.cleanup;
  if (!d) { el.textContent = '清理任务状态加载中…'; return; }
  const last = d.lastCleanupAt ? `${formatDate(d.lastCleanupAt)} · 删除 ${Number(d.lastCleanup?.threads || 0)} 个会话` : '尚未执行';
  const next = d.nextCleanupAt ? formatDate(d.nextCleanupAt) : '—';
  const autoCloseDays = Number(d.autoCloseDays || 0);
  el.innerHTML = `<div><b>自动清理</b>${d.running ? '（执行中…）' : ''} · 上次：${esc(last)} · 下次：${esc(next)}</div><div>已结束满 ${esc(String(d.closedRetentionDays ?? 7))} 天删除 · 无活动满 ${esc(String(d.retentionDays ?? 30))} 天删除 · ${autoCloseDays > 0 ? `超过 ${esc(String(autoCloseDays))} 天无新内容自动结束` : '自动结束已关闭'}</div>`;
}
async function loadFeedbackCleanupInfo() {
  try { const data = await api('/admin/feedback/cleanup'); state.feedback.cleanup = data; renderFeedbackCleanupInfo(data); }
  catch { const el = $('#feedback-cleanup-info'); if (el && !state.feedback.cleanup) el.textContent = '清理任务状态暂不可用'; }
}

async function loadFeedback() {
  loadFeedbackCleanupInfo();
  fbwEnsureCacheMaintenanceTimer();
  const [data] = await Promise.all([api('/admin/feedback/threads'), fbwRunCacheMaintenance().catch(() => {})]);
  state.feedback.threads = data.items || [];
  await fbwSyncCacheWithThreadList(state.feedback.threads).catch(() => {});
  if (state.feedback.activeId && !state.feedback.threads.some((row) => row.id === state.feedback.activeId)) state.feedback.activeId = null;
  if (!state.feedback.activeId && state.feedback.threads.length) state.feedback.activeId = state.feedback.threads[0].id;
  renderFeedbackThreads();
  if (state.feedback.activeId) await openFeedbackThread(state.feedback.activeId, { connect: false });
  else { state.feedback.active = null; renderFeedbackEmpty(); }
  connectFeedbackSocket().catch(() => {});
}

function renderFeedbackThreads() {
  const q = ($('#feedback-search')?.value || '').trim().toLowerCase();
  const haystack = (row) => [row.deviceModel, row.categoryName, row.description, row.lastMessage, row.deviceId, row.platform, row.appVersion, row.status, row.closeReason, fbwStatus(row).text, row.closeReason === 'auto' ? '自动结束' : (row.closeReason === 'user' ? '用户结束 用户自行结束' : '人工结束')].join(' ').toLowerCase();
  const items = state.feedback.threads.filter((row) => !q || haystack(row).includes(q));
  const box = $('#feedback-thread-list');
  if (!box) return;
  box.innerHTML = items.length ? items.map((row) => {
    const active = row.id === state.feedback.activeId;
    const closed = fbwIsClosedThread(row);
    const typing = !closed && (state.feedback.typing[row.id] || 0) > Date.now();
    const preview = typing ? '对方正在输入…' : fbwPreview(row);
    const dot = active || (!closed && Number(row.unreadAdmin || 0) > 0);
    const badge = closed ? `<span class="fbw-tstate" title="${row.closeReason === 'auto' ? '超过保留期无新内容，系统自动结束' : (row.closeReason === 'user' ? '用户自行结束会话' : '管理员人工结束')}">${row.closeReason === 'auto' ? '已结束·自动' : (row.closeReason === 'user' ? '已结束·用户' : '已结束·人工')}</span>` : '';
    return `<button type="button" class="fbw-thread${active ? ' active' : ''}${closed ? ' closed' : ''}" data-action="feedback-open" data-id="${row.id}"><span class="fbw-tav">${esc(fbwAvatar(row, active))}</span><span class="fbw-tcopy"><span class="fbw-tname">${esc(fbwThreadTitle(row))}</span><span class="fbw-tpreview${typing ? ' typing' : ''}">${esc(preview)}</span><span class="fbw-tmeta">${esc(fbwThreadMeta(row))}${badge}</span></span>${dot ? `<span class="fbw-unread" title="${active ? '当前会话' : '有未读消息'}"></span>` : ''}</button>`;
  }).join('') : `<div class="fbw-empty">${q ? '没有匹配的反馈会话' : '暂无用户反馈'}</div>`;
  const active = state.feedback.active;
  if (active) {
    const hasTyping = (state.feedback.typing[active.thread.id] || 0) > Date.now();
    const typingEl = $('#feedback-typing'); if (typingEl) typingEl.textContent = hasTyping ? '对方正在输入…' : '';
  }
}

const FBW_ENCRYPTED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const FBW_ENCRYPTED_VIDEO_TYPES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);
// E2EE 加密附件：只使用解密后生成的 Blob objectURL，绝不把 OSS 密文 URL 直接塞进 img/video
function fbwEncryptedAttachmentHtml(row) {
  const att = row._attachment || { state: 'decrypting' };
  const isAdminBubble = row.sender === 'admin';
  const sideClass = isAdminBubble ? 'fbw-side-admin' : 'fbw-side-user';
  if (att.state !== 'ready') {
    const decrypting = att.state !== 'failed';
    if (decrypting) return `<div class="fbw-attach-state${isAdminBubble ? ' admin' : ''} ${sideClass} decrypting" data-testid="e2ee-attachment-decrypting" title="${esc(att.message || '')}"><span class="fbw-locked-ico" aria-hidden="true">🔒</span><span>正在解密加密附件…</span></div>`;
    return `<div class="fbw-attach-state${isAdminBubble ? ' admin' : ''} ${sideClass} failed" data-testid="e2ee-attachment-failed" title="${esc(att.message || '')}"><span class="fbw-locked-ico" aria-hidden="true">🔒</span><span>加密附件 · 解密失败</span><button type="button" class="fbw-retry-btn" data-action="feedback-attachment-retry" data-id="${row.id}">点击重试</button></div>`;
  }
  const url = esc(att.url || '');
  const name = esc(att.name || '附件');
  const mime = String(att.mime || '').toLowerCase();
  if (row.attachmentType === 'image' && FBW_ENCRYPTED_IMAGE_TYPES.has(mime)) {
    return `<div class="fbw-image fbw-image-decrypted ${sideClass}" title="${esc(att.name || '')}"><img src="${url}" alt="${name}" data-testid="e2ee-attachment-image"></div>`;
  }
  if (row.attachmentType === 'video' && FBW_ENCRYPTED_VIDEO_TYPES.has(mime)) {
    return `<video class="fbw-video ${sideClass}" controls preload="metadata" src="${url}" data-testid="e2ee-attachment-video"></video>`;
  }
  // file 类型、未知 MIME 或不在安全内联白名单内的类型：只提供 Blob 下载（download 属性），不内联渲染
  return `<a class="fbw-file ${sideClass}" href="${url}" download="${name}" rel="noopener" data-testid="e2ee-attachment-download"><span aria-hidden="true">📎</span><span class="fbw-file-name">${name}</span><span class="fbw-file-size">${esc(formatBytes(att.size ?? row.attachmentSize))}</span></a>`;
}

function feedbackMessageHtml(row) {
  const isAdmin = row.sender === 'admin';
  const role = isAdmin ? '管理员' : '用户';
  const sideClass = isAdmin ? 'fbw-side-admin' : 'fbw-side-user';
  const stamp = fbwStamp(row.createdAt);
  const readStatus = isAdmin ? `<span class="fbw-read ${row.userReadAt ? 'read' : ''}">${row.userReadAt ? '已读' : '未读'}</span>` : '';
  const label = `<span class="fbw-msg-label"><span>${role} · ${esc(stamp)}</span>${readStatus}</span>`;
  const body = String(row.body || '');
  const encrypted = Boolean(row.ciphertext);
  const hasAttachment = Boolean(row.attachmentUrl);
  let html = '';
  if (body || row._undecrypted || !hasAttachment) {
    let content = body ? `<div class="fbw-msg-text">${esc(body)}</div>` : '';
    let stateClass = '';
    if (encrypted && !body) {
      if (row._undecrypted) {
        stateClass = ' locked';
        content = `<div class="fbw-locked-text" data-testid="e2ee-locked" title="当前浏览器缺少该会话的管理员私钥，或密文已损坏"><span class="fbw-locked-ico" aria-hidden="true">🔒</span><span>加密消息 · 无法解密</span><button type="button" class="fbw-retry-btn" data-action="feedback-message-retry" data-id="${row.id}">点击重试</button></div>`;
      } else {
        stateClass = ' pending';
        content = '<div class="fbw-locked-text" data-testid="e2ee-decrypting"><span class="fbw-locked-ico" aria-hidden="true">🔒</span><span>正在解密…</span></div>';
      }
    }
    html += `<div class="fbw-msg ${isAdmin ? 'admin' : 'user'}${stateClass}" data-msg-id="${row.id}">${label}${content}</div>`;
  }
  if (hasAttachment) {
    if (!body) html += `<div class="fbw-attach-label ${sideClass}">${role} · ${esc(stamp)}</div>`;
    if (row.attachmentEncrypted) {
      html += fbwEncryptedAttachmentHtml(row);
    } else {
      // 旧本地附件为相对 URL（拼 BASE_PATH）；OSS 明文附件的签名 GET 是绝对 https URL，直接使用
      const rawUrl = String(row.attachmentUrl || '');
      const url = /^https?:\/\//i.test(rawUrl) ? esc(rawUrl) : `${BASE_PATH}${esc(rawUrl)}`;
      const name = esc(row.attachmentName || '附件');
      if (row.attachmentType === 'image') html += `<a class="fbw-image ${sideClass}" href="${url}" target="_blank" rel="noopener" title="点击查看原图"><img src="${url}" alt="${name}" loading="lazy"></a>`;
      else if (row.attachmentType === 'video') html += `<video class="fbw-video ${sideClass}" controls preload="metadata" src="${url}"></video>`;
      else html += `<a class="fbw-file ${sideClass}" href="${url}" target="_blank" rel="noopener"><span aria-hidden="true">📎</span><span class="fbw-file-name">${name}</span><span class="fbw-file-size">${esc(formatBytes(row.attachmentSize))}</span></a>`;
    }
  }
  return html;
}
function fbwBindImageFallbacks(root) {
  $$('.fbw-image img', root).forEach((img) => {
    const mark = () => img.closest('.fbw-image')?.classList.add('broken');
    if (img.complete && img.naturalWidth === 0) mark();
    img.addEventListener('error', mark, { once: true });
  });
}

function feedbackPermissionsHtml(thread, closed = false) {
  const checked = (value) => value ? ' checked' : '';
  const disabled = closed ? ' disabled' : '';
  const fileMax = Math.min(Math.max(Number(thread.fileMaxMB) || 5, 1), 50);
  const videoMax = Math.min(Math.max(Number(thread.videoMaxMB) || 30, 1), 200);
  return `<label class="fbw-perm-row"><span>允许发送图片</span><input id="feedback-perm-image" class="fbw-switch-input" type="checkbox"${checked(thread.filePermissionImage)}${disabled}><span class="fbw-switch" aria-hidden="true"></span></label>`
    + `<label class="fbw-perm-row"><span>允许发送文件</span><input id="feedback-perm-file" class="fbw-switch-input" type="checkbox"${checked(thread.filePermissionFile)}${disabled}><span class="fbw-switch" aria-hidden="true"></span></label>`
    + `<label class="fbw-perm-row"><span>允许发送视频</span><input id="feedback-perm-video" class="fbw-switch-input" type="checkbox"${checked(thread.filePermissionVideo)}${disabled}><span class="fbw-switch" aria-hidden="true"></span></label>`
    + `<div class="fbw-perm-size"><div class="fbw-size-head"><span>文件大小上限</span><span class="fbw-size-hint" title="最大 50MB">后台配置</span></div><label class="fbw-size-field"><span>默认</span><span class="fbw-size-val"><input id="feedback-perm-max" type="number" min="1" max="50" step="1" value="${fileMax}" aria-label="文件大小上限（MB）"${disabled}><em>MB</em></span></label></div>`
    + `<div class="fbw-perm-size"><div class="fbw-size-head"><span>视频大小上限</span><span class="fbw-size-hint" title="最大 200MB">后台配置</span></div><label class="fbw-size-field"><span>默认</span><span class="fbw-size-val"><input id="feedback-perm-video-max" type="number" min="1" max="200" step="1" value="${videoMax}" aria-label="视频大小上限（MB）"${disabled}><em>MB</em></span></label></div>`
    + `<button class="fbw-perm-save" type="button" data-action="save-feedback-permissions"${disabled}>${closed ? '会话已结束 · 权限只读' : '保存权限'}</button>`;
}

function renderFeedbackActive() {
  const active = state.feedback.active;
  if (!active) { renderFeedbackEmpty(); return; }
  const thread = active.thread || {};
  const presence = active.presence || {};
  const inChat = Boolean(presence.inChat && presence.lastSeen && Date.now() - presence.lastSeen < 15000);
  const status = fbwStatus(thread);
  const closed = fbwIsClosedThread(thread);
  const e2ee = (thread.encryptionMode || 'server') === 'e2ee';
  const lifecycleLabel = closed ? '重新打开' : '结束会话';
  const lifecycleTitle = closed ? '重新打开会话，恢复收发消息' : '结束会话（结束后双方只读）';
  const closedHint = closed ? `<span class="fbw-closed-hint" data-testid="feedback-closed-hint">已结束 · 仅可查看历史消息 · ${esc(fbwCloseReasonLabel(thread.closeReason))}</span>` : '';
  $('#feedback-chat-head').innerHTML = `<div class="fbw-chat-av">${esc(fbwAvatar(thread))}</div><div class="fbw-chat-title"><div class="fbw-chat-namerow"><span class="fbw-chat-name">${esc(fbwThreadTitle(thread))}</span><span class="fbw-tag ${status.cls}" data-testid="feedback-status-tag">${esc(status.text)}</span>${e2ee ? '<span class="fbw-tag e2ee">🔒 端到端加密</span>' : ''}</div><div class="fbw-chat-sub"><span id="feedback-presence" class="fbw-presence ${inChat ? 'online' : ''}">● ${inChat ? '用户正在聊天页' : '用户未在聊天页'}</span><span id="feedback-typing" class="fbw-typing">${(state.feedback.typing[thread.id] || 0) > Date.now() ? '对方正在输入…' : ''}</span>${closedHint}</div></div><button class="fbw-chat-action" id="feedback-head-toggle" type="button" data-action="feedback-toggle-status" data-testid="feedback-head-toggle" data-closed="${closed ? '1' : '0'}" title="${lifecycleTitle}">${lifecycleLabel}</button><span class="fbw-cid">#FB-${esc(String(thread.id ?? ''))}</span>`;
  updateFeedbackE2eeAlert(active);
  const msgBox = $('#feedback-messages');
  if (active._loading) msgBox.innerHTML = '<div class="fbw-empty" data-testid="feedback-chat-loading">正在加载会话…</div>';
  else if (active._loadError) msgBox.innerHTML = `<div class="fbw-empty" data-testid="feedback-chat-load-error">加载会话失败：${esc(active._loadError)} <button type="button" class="fbw-retry-btn" data-action="feedback-open" data-id="${esc(String(active.thread?.id || ''))}">点击重试</button></div>`;
  else msgBox.innerHTML = (active.messages || []).length ? (active.messages || []).map(feedbackMessageHtml).join('') : '<div class="fbw-empty">暂无消息</div>';
  fbwBindImageFallbacks(msgBox);
  msgBox.scrollTop = msgBox.scrollHeight;

  const d = active.device || {};
  const model = thread.deviceModel || d.deviceModel || '未知设备';
  const platform = fbwPlatform(thread);
  const version = thread.appVersion || d.appVersion || '';
  const ip = thread.ip || d.lastIp || '—';
  const nodeName = thread.nodeName || d.nodeName || '未连接';
  const lastError = thread.lastError || '—';
  $('#feedback-device').innerHTML = `<div class="fbw-device-name" title="${esc(model)}">${esc(model)}</div><div class="fbw-device-line">${esc(platform)}${version ? ` ${esc(version)}` : ''} · IP ${esc(ip)}</div><div class="fbw-kv"><span>当前节点</span><b title="${esc(nodeName)}">${esc(nodeName)}</b></div><div class="fbw-kv"><span>最近错误</span><b title="${esc(lastError)}">${esc(lastError)}</b></div>`;
  $('#feedback-permissions').innerHTML = feedbackPermissionsHtml(thread, closed);

  const detail = [];
  detail.push(fbwKv('设备 ID', thread.deviceId || d.deviceId || '—', 'mono'));
  detail.push(fbwKv('平台 / 版本', `${platform} / ${version || '—'}`));
  detail.push(fbwKv('IP / 属地', `${thread.ip || d.lastIp || '—'}${thread.ipLocation ? ' · ' + thread.ipLocation : ''}`));
  detail.push(fbwKv('软件 / VPN', `${d.softwareOnline ? '软件在线' : '软件离线'} · ${d.vpnOnline ? 'VPN 在线' : 'VPN 离线'}`));
  if (thread.contact) detail.push(fbwKv('联系方式', thread.contact));
  detail.push(fbwKv('硬件指纹', d.fingerprint || '—', 'mono'));
  detail.push(fbwKv('首次 / 最后在线', `${formatDate(d.firstSeenAt)} / ${formatDate(d.lastSeenAt)}`));
  detail.push(fbwKv('最近连接错误', thread.lastError || '—'));
  if (closed) detail.push(fbwKv('会话结束', `${fbwCloseReasonLabel(thread.closeReason)} · ${formatDate(thread.closedAt)}${thread.closedBy ? ` · 管理员 #${thread.closedBy}` : ''}`));
  const deviceId = thread.deviceId || d.deviceId || '';
  if (deviceId) detail.push(`<button class="fbw-extra-btn" type="button" data-action="feedback-open-device" data-id="${esc(deviceId)}">在设备列表查看该设备</button>`);
  $('#feedback-device-extra').innerHTML = detail.join('');
  const logs = active.logs || [];
  const logCount = $('#feedback-log-count'); if (logCount) logCount.textContent = String(logs.length);
  $('#feedback-logs').innerHTML = logs.length ? logs.map((row) => `<details class="fbw-log"><summary><span>${esc(formatDate(row.createdAt))} · ${esc(row.message?.startsWith('event:') ? humanLogMessage(row) : '崩溃')}</span></summary><pre>${esc(row.message || '')}</pre></details>`).join('') : '<div class="fbw-empty-side">暂无诊断日志</div>';
  const input = $('#feedback-reply-input');
  const send = $('#feedback-reply-form button[type="submit"]');
  if (closed && state.feedback.pendingAttachment && Number(state.feedback.pendingAttachment.threadId) === Number(thread.id)) state.feedback.pendingAttachment = null;
  const blocked = fbwReplyBlocked(active);
  const busy = state.feedback.attachmentBusy;
  const busyHere = Boolean(busy && Number(busy.threadId) === Number(thread.id));
  if (input) {
    input.disabled = blocked || busyHere;
    input.placeholder = active._loading ? '正在加载会话…' : (closed ? '会话已结束，无法回复' : (blocked ? '无法回复：缺少该会话的管理员私钥或正在解密' : (e2ee ? '回复用户…（内容将端到端加密）' : '回复用户…')));
  }
  if (send) send.disabled = blocked || busyHere;
  // task-19: 会话头部主按钮 + 右侧「当前反馈」区「会话状态」主按钮，选中会话即醒目显示
  const lifecycleBox = $('#feedback-lifecycle'); if (lifecycleBox) { lifecycleBox.hidden = false; lifecycleBox.dataset.closed = closed ? '1' : '0'; }
  const lifecycleStatus = $('#feedback-lifecycle-status');
  if (lifecycleStatus) {
    lifecycleStatus.textContent = closed ? `已结束 · ${fbwCloseReasonLabel(thread.closeReason)}` : status.text;
    lifecycleStatus.className = `fbw-tag ${closed ? 'done' : status.cls}`;
    lifecycleStatus.dataset.closed = closed ? '1' : '0';
  }
  const lifecycleHint = $('#feedback-lifecycle-hint');
  if (lifecycleHint) lifecycleHint.textContent = closed ? '当前会话只读，仅可查看历史消息；可随时重新打开恢复对话。' : '结束后用户与管理员只能查看历史消息；已结束会话到期自动清理。';
  document.querySelectorAll('[data-action="feedback-toggle-status"]').forEach((btn) => {
    btn.hidden = false; btn.textContent = lifecycleLabel; btn.title = lifecycleTitle; btn.dataset.closed = closed ? '1' : '0';
  });
  // 管理员加密附件入口：仅 E2EE 会话显示；加密附件先在浏览器用线程密钥加密，再 presign→PUT→随回复提交
  const attachBtn = $('#feedback-reply-attach');
  const fileInput = $('#feedback-reply-file');
  if (attachBtn) { attachBtn.hidden = !e2ee || closed; attachBtn.disabled = blocked || busyHere; attachBtn.title = closed ? '会话已结束，无法发送附件' : '添加加密附件（用会话密钥加密后直传 OSS）'; }
  if (fileInput) fileInput.disabled = blocked || !e2ee || busyHere || closed;
  const chip = $('#feedback-attachment-chip');
  if (chip) {
    const pending = state.feedback.pendingAttachment;
    if (closed) { chip.hidden = true; chip.innerHTML = ''; }
    else if (e2ee && busyHere) {
      chip.hidden = false;
      chip.innerHTML = `<span class="fbw-attach-chip-ico" aria-hidden="true">🔒</span><span class="fbw-attach-chip-name">正在加密并上传 ${esc(busy.name || '附件')}…</span>`;
    } else if (e2ee && pending && Number(pending.threadId) === Number(thread.id)) {
      chip.hidden = false;
      chip.innerHTML = `<span class="fbw-attach-chip-ico" aria-hidden="true">🔒</span><span class="fbw-attach-chip-name" title="${esc(pending.name)}">${esc(pending.name)}</span><span class="fbw-attach-chip-size">${esc(formatBytes(pending.size))}</span><button type="button" class="fbw-attach-chip-x" data-action="feedback-e2ee-attachment-clear" aria-label="移除待发送的加密附件">×</button>`;
    } else { chip.hidden = true; chip.innerHTML = ''; }
  }
  renderFeedbackThreads();
}

function renderFeedbackEmpty() {
  const head = $('#feedback-chat-head'); if (head) head.innerHTML = '<div class="fbw-chat-title"><div class="fbw-chat-namerow"><span class="fbw-chat-name">选择一个反馈会话</span></div><div class="fbw-chat-sub">消息会实时推送到这里</div></div>';
  const box = $('#feedback-messages'); if (box) box.innerHTML = '<div class="fbw-empty">暂无反馈会话</div>';
  const device = $('#feedback-device'); if (device) device.innerHTML = '<div class="fbw-empty-side">选择左侧会话查看设备信息</div>';
  const perms = $('#feedback-permissions'); if (perms) perms.innerHTML = '<div class="fbw-empty-side">暂无权限配置</div>';
  const extra = $('#feedback-device-extra'); if (extra) extra.innerHTML = '';
  const logs = $('#feedback-logs'); if (logs) logs.innerHTML = '';
  const count = $('#feedback-log-count'); if (count) count.textContent = '0';
  const alert = $('#feedback-e2ee-alert'); if (alert) { alert.hidden = true; alert.innerHTML = ''; alert.className = 'fbw-e2ee-alert'; }
  const input = $('#feedback-reply-input'); if (input) { input.disabled = true; input.placeholder = '选择会话后回复…'; }
  const send = $('#feedback-reply-form button[type="submit"]'); if (send) send.disabled = true;
  const attachBtn = $('#feedback-reply-attach'); if (attachBtn) { attachBtn.hidden = true; attachBtn.disabled = true; }
  const chip = $('#feedback-attachment-chip'); if (chip) { chip.hidden = true; chip.innerHTML = ''; }
  const lifecycleBox = $('#feedback-lifecycle'); if (lifecycleBox) lifecycleBox.hidden = true;
  const lifecycleStatus = $('#feedback-lifecycle-status'); if (lifecycleStatus) { lifecycleStatus.textContent = '未选择'; lifecycleStatus.className = 'fbw-tag'; }
  document.querySelectorAll('[data-action="feedback-toggle-status"]').forEach((btn) => { btn.hidden = true; });
  renderFeedbackThreads();
}

async function openFeedbackThread(id, options = {}) {
  const targetId = Number(id);
  if (!Number.isInteger(targetId) || targetId < 1) return;
  const switchStart = performance.now();
  const seq = ++fbwOpenSeq;
  const switching = !state.feedback.active || Number(state.feedback.activeId) !== targetId;
  fbwAbortOpenThread();
  const controller = new AbortController();
  fbwOpenAbortController = controller;
  if (switching) {
    // 切换会话即时响应：先取消旧会话的解密与下载，立即选中新会话并显示加载态；旧请求结果按 seq 丢弃
    fbwCancelActiveDecrypt();
    const summary = state.feedback.threads.find((row) => Number(row.id) === targetId) || { id: targetId };
    state.feedback.activeId = targetId;
    state.feedback.active = { thread: { ...summary }, messages: [], presence: null, device: null, _loading: true, _e2ee: { state: fbwIsE2ee(summary) ? 'decrypting' : 'none' } };
    renderFeedbackThreads();
    renderFeedbackActive();
  }
  let data; let tDetailMs = 0;
  try {
    const detailStart = performance.now();
    data = await api(`/admin/feedback/threads/${targetId}`, { timeoutMs: 15000, signal: controller.signal });
    tDetailMs = performance.now() - detailStart;
  } catch (error) {
    if (seq !== fbwOpenSeq || state.view !== 'feedback' || error?.code === 'ABORTED') return;
    if (/反馈会话不存在/.test(error?.message || '')) { fbwPurgeThreadCache(targetId).catch(() => {}); state.feedback.threads = state.feedback.threads.filter((row) => Number(row.id) !== targetId); renderFeedbackThreads(); }
    if (state.feedback.active?._loading) { state.feedback.active._loading = false; state.feedback.active._loadError = error?.message || '加载会话失败'; renderFeedbackActive(); }
    toast(error?.message || '加载会话失败，请重试', 'error');
    return;
  } finally {
    if (fbwOpenAbortController === controller) fbwOpenAbortController = null;
  }
  if (seq !== fbwOpenSeq || state.view !== 'feedback') return;
  fbwCancelActiveDecrypt();
  state.feedback.activeId = targetId; state.feedback.active = data; data._decrypted = false;
  if (fbwIsClosedThread(data.thread)) state.feedback.pendingAttachment = null;
  const isE2ee = (data.thread?.encryptionMode || 'server') === 'e2ee';
  data._e2ee = isE2ee ? { state: 'decrypting' } : { state: 'none' };
  const hydrationStart = performance.now();
  data._cacheInfo = isE2ee ? await fbwHydrateThreadCache(data).catch(() => ({ textHits: 0, attachmentHits: 0, textMisses: 0, attachmentMisses: 0 })) : null;
  const hydrationMs = performance.now() - hydrationStart;
  if (seq !== fbwOpenSeq || state.view !== 'feedback') return;
  const idx = state.feedback.threads.findIndex((row) => row.id === targetId); if (idx >= 0) state.feedback.threads[idx] = { ...data.thread, unreadAdmin: 0 };
  const firstRenderStart = performance.now();
  renderFeedbackActive();
  const firstRenderMs = performance.now() - firstRenderStart;
  data._perf = { switchStart, tDetail: tDetailMs || 0, hydrationMs, textHits: Number(data._cacheInfo?.textHits || 0), attachmentHits: Number(data._cacheInfo?.attachmentHits || 0), textMisses: Number(data._cacheInfo?.textMisses || 0), attachmentMisses: Number(data._cacheInfo?.attachmentMisses || 0), firstRenderMs, lastRenderMs: firstRenderMs, decryptStartedAt: 0 };
  if (!isE2ee) fbwPerfLog(data, 'complete');
  if (isE2ee) decryptFeedbackE2EE(targetId).catch(() => {});
  if (options.connect !== false) connectFeedbackSocket().catch(() => {});
}

async function loadFeedbackThreadsOnly() {
  const data = await api('/admin/feedback/threads'); state.feedback.threads = data.items || [];
  renderFeedbackThreads();
  fbwSyncCacheWithThreadList(state.feedback.threads).catch(() => {});
}

async function connectFeedbackSocket() {
  if (state.view !== 'feedback' || state.feedback.socket || state.feedback.connecting) return;
  state.feedback.connecting = true;
  setFeedbackConnection('pending');
  try {
    const ticket = await api('/admin/feedback/ws-ticket', { method: 'POST' });
    if (state.view !== 'feedback' || state.feedback.socket) return;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(`${proto}//${location.host}${BASE_PATH}/ws/feedback?ticket=${encodeURIComponent(ticket.ticket)}`);
    state.feedback.socket = socket;
    socket.onopen = () => { if (state.feedback.socket === socket) setFeedbackConnection('online'); };
    socket.onerror = () => { if (state.feedback.socket === socket) setFeedbackConnection('offline'); };
    socket.onclose = () => {
      if (state.feedback.socket === socket) state.feedback.socket = null;
      if (state.feedback.pingTimer) { clearInterval(state.feedback.pingTimer); state.feedback.pingTimer = null; }
      if (state.view === 'feedback') { setFeedbackConnection('offline'); fbwScheduleReconnect(); }
    };
    socket.onmessage = async (event) => {
      let data; try { data = JSON.parse(event.data); } catch { return; }
      try {
        if (data.type === 'connected') { if (state.feedback.socket === socket) setFeedbackConnection('online'); return; }
        if (data.type === 'pong') return;
        if (data.type === 'thread.typing') {
          state.feedback.typing[data.threadId] = data.isTyping ? Date.now() + 3500 : 0;
          renderFeedbackThreads();
          clearTimeout(feedbackTypingTimer);
          feedbackTypingTimer = setTimeout(() => { if (state.view === 'feedback') renderFeedbackThreads(); }, 3600);
          return;
        }
        if (data.type === 'thread.created') { await loadFeedbackThreadsOnly(); return; }
        if (data.type === 'message.new') { await loadFeedbackThreadsOnly(); if (state.feedback.activeId === data.threadId) await openFeedbackThread(data.threadId, { connect: false }); return; }
        if (data.type === 'thread.read') {
          const row = state.feedback.threads.find((item) => item.id === data.threadId);
          if (data.reader === 'admin') { if (row) { row.unreadAdmin = 0; renderFeedbackThreads(); } return; }
          if (row) row.unreadUser = 0;
          if (state.feedback.activeId === data.threadId) await openFeedbackThread(data.threadId, { connect: false });
          return;
        }
        if (data.type === 'thread.permissions') { if (state.feedback.active?.thread.id === data.threadId) { Object.assign(state.feedback.active.thread, { filePermissionImage: data.filePermissionImage, filePermissionFile: data.filePermissionFile, filePermissionVideo: data.filePermissionVideo, fileMaxMB: data.fileMaxMB, videoMaxMB: data.videoMaxMB }); renderFeedbackActive(); } return; }
        if (data.type === 'thread.presence') {
          if (state.feedback.active?.thread.id === data.threadId) {
            state.feedback.active.presence = { inChat: data.inChat, lastSeen: data.at || 0 };
            const el = $('#feedback-presence'); if (el) { el.textContent = data.inChat ? '● 用户正在聊天页' : '● 用户未在聊天页'; el.classList.toggle('online', !!data.inChat); }
          }
          return;
        }
        if (data.type === 'thread.e2ee') { await loadFeedbackThreadsOnly(); if (state.feedback.activeId === data.threadId) await openFeedbackThread(data.threadId, { connect: false }); return; }
        if (data.type === 'thread.closed' || data.type === 'thread.reopened') {
          const closed = data.type === 'thread.closed';
          await loadFeedbackThreadsOnly();
          const active = state.feedback.active;
          if (active && Number(active.thread?.id) === Number(data.threadId)) {
            const updatedThread = data.thread && typeof data.thread === 'object' ? data.thread : {};
            for (const key of ['status', 'closedAt', 'closedBy', 'closeReason', 'updatedAt', 'lastMessage', 'lastMessageAt', 'lastMessageSender', 'lastMessageType', 'unreadAdmin', 'unreadUser', 'imageCount', 'attachmentCount']) {
              if (updatedThread[key] !== undefined) active.thread[key] = updatedThread[key];
            }
            if (updatedThread.status === undefined) active.thread.status = closed ? 'closed' : (data.status || 'open');
            if (!closed) { active.thread.closedAt = null; active.thread.closedBy = null; active.thread.closeReason = null; }
            if (closed) state.feedback.pendingAttachment = null;
            renderFeedbackActive();
          }
          return;
        }
      } catch {}
    };
    if (state.feedback.pingTimer) clearInterval(state.feedback.pingTimer);
    state.feedback.pingTimer = setInterval(() => { if (state.feedback.socket === socket && socket.readyState === 1) { try { socket.send(JSON.stringify({ type: 'ping' })); } catch {} } }, 20000);
  } catch (error) {
    if (state.view === 'feedback') { setFeedbackConnection('offline'); fbwScheduleReconnect(); }
    throw error;
  } finally {
    state.feedback.connecting = false;
  }
}

async function openFeedbackTypes() {
  const data = await api('/admin/feedback/types');
  openModal({ title: '问题反馈类型', subtitle: '每行一个类型；保存后客户端动态更新', submitText: '保存类型', testid: 'feedback-types-form', body: `<label class="field"><span>类型列表</span><textarea name="types" rows="8">${esc(data.items.map((item) => item.name).join('\n'))}</textarea></label><p class="muted compact">已停用或删除的类型不影响历史反馈；旧反馈保留提交时的类型名称。</p>`, onSubmit: async (form) => {
    const names = String(form.get('types') || '').split('\n').map((v) => v.trim()).filter(Boolean);
    const existing = await api('/admin/feedback/types');
    for (const item of existing.items) if (!names.includes(item.name)) await api(`/admin/feedback/types/${item.id}`, { method: 'DELETE' });
    for (const name of names) if (!existing.items.some((item) => item.name === name)) await api('/admin/feedback/types', { method: 'POST', body: { name } });
    toast('问题类型已保存');
  } });
}

$('#feedback-search')?.addEventListener('input', renderFeedbackThreads);
const fbwReplyInput = $('#feedback-reply-input');
fbwReplyInput?.addEventListener('input', () => { fbwReplyInput.style.height = 'auto'; fbwReplyInput.style.height = `${Math.min(Math.max(fbwReplyInput.scrollHeight, 34), 96)}px`; });
fbwReplyInput?.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); $('#feedback-reply-form')?.requestSubmit(); }
});
$('#feedback-reply-form')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const active = state.feedback.active; const input = $('#feedback-reply-input'); const body = input?.value.trim();
  if (!active) { toast('请先选择反馈会话', 'error'); return; }
  if (fbwThreadClosed(active)) { toast('该反馈会话已结束，无法回复', 'error'); return; }
  if (fbwReplyBlocked(active)) { toast(active._e2ee?.message || '正在解密会话密钥，请稍候再试', 'error'); return; }
  const isE2ee = fbwIsE2ee(active.thread);
  const pending = isE2ee && state.feedback.pendingAttachment && Number(state.feedback.pendingAttachment.threadId) === Number(active.thread.id) ? state.feedback.pendingAttachment : null;
  if (state.feedback.attachmentBusy && Number(state.feedback.attachmentBusy.threadId) === Number(active.thread.id)) { toast('加密附件正在上传，请稍候再发送', 'error'); return; }
  if (!body && !pending) { toast(isE2ee ? '请输入回复内容或添加加密附件' : '请输入回复内容', 'error'); return; }
  if (state.feedback.sending) return;
  const button = event.currentTarget.querySelector('button[type="submit"]');
  state.feedback.sending = true; if (button) button.disabled = true;
  try {
    let payload;
    if (isE2ee) {
      payload = {};
      if (body) Object.assign(payload, await encryptFeedbackForThread(active, body));
      if (pending) { payload.attachmentKey = pending.attachmentKey; payload.attachmentNonce = pending.attachmentNonce; payload.attachmentType = pending.kind; }
    } else payload = { body };
    await api(`/admin/feedback/threads/${active.thread.id}/messages`, { method: 'POST', body: payload });
    if (pending) state.feedback.pendingAttachment = null;
    if (input) { input.value = ''; input.style.height = ''; }
    await loadFeedbackThreadsOnly();
    if (state.feedback.activeId === active.thread.id) await openFeedbackThread(active.thread.id, { connect: false });
  } catch (error) { toast(error.message, 'error'); }
  finally {
    state.feedback.sending = false;
    const sendButton = $('#feedback-reply-form button[type="submit"]');
    if (sendButton && state.feedback.active) sendButton.disabled = fbwReplyBlocked(state.feedback.active);
  }
});

// 管理员加密附件：选文件 → 浏览器内用线程密钥封装 MVFB + AES-256-GCM → presign → PUT 密文到 OSS → 待发送
$('#feedback-reply-file')?.addEventListener('change', async (event) => {
  const input = event.currentTarget;
  const file = input.files && input.files[0]; input.value = '';
  if (!file) return;
  const active = state.feedback.active;
  if (!active || !fbwIsE2ee(active.thread)) { toast('仅端到端加密会话支持加密附件', 'error'); return; }
  if (fbwThreadClosed(active)) { toast('该反馈会话已结束，无法发送附件', 'error'); return; }
  if (fbwReplyBlocked(active)) { toast(active._e2ee?.message || '当前会话暂不可加密附件', 'error'); return; }
  if (state.feedback.attachmentBusy || state.feedback.sending) return;
  const threadId = active.thread.id;
  state.feedback.attachmentBusy = { threadId, name: file.name || '附件' };
  renderFeedbackActive();
  try {
    const prepared = await prepareEncryptedReplyAttachment(active, file);
    // 上传期间 WebSocket 事件可能刷新同一个会话（active 对象被替换），按 threadId 判断而不是对象引用
    if (state.feedback.activeId === threadId && !fbwThreadClosed(state.feedback.active)) {
      state.feedback.pendingAttachment = { threadId, ...prepared };
      toast('加密附件已就绪，点击发送即可随回复提交');
    }
  } catch (error) { toast(error.message || '加密附件处理失败，请重试', 'error'); }
  finally { state.feedback.attachmentBusy = null; if (state.feedback.activeId === threadId) renderFeedbackActive(); }
});

// ===== 后台 E2EE 管理员密钥与会话加解密 =====
// 私钥只保存在当前浏览器：myvpn.e2ee.admin.keys = [{ id, label, publicJwk, privateJwk, createdAt }]；
// myvpn.e2ee.admin 是旧版单密钥对象，只用于一次性迁移读取。
const E2EE_STORAGE_KEY = 'myvpn.e2ee.admin';
const E2EE_RING_KEY = 'myvpn.e2ee.admin.keys';
class E2eeError extends Error {
  constructor(code, message) { super(message); this.name = 'E2eeError'; this.code = code; }
}
function b64(bytes) { let s = ''; bytes = new Uint8Array(bytes); for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]); return btoa(s); }
function unb64(value) { const raw = atob(value || ''); const out = new Uint8Array(raw.length); for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i); return out; }
function fbwIsE2ee(thread) { return (thread?.encryptionMode || 'server') === 'e2ee'; }
function fbwNewKeyLabel() { return `后台浏览器 · ${navigator.platform || 'Web'}`; }
// 无密钥/解密失败/解密中时禁止回复：不能在没有会话密钥的情况下把明文发进加密会话，也不能用错误密钥继续加密
function fbwReplyBlocked(active) {
  if (!active?.thread) return true;
  if (active._loading || active._loadError) return true;
  if (fbwIsClosedThread(active.thread)) return true;
  if (!fbwIsE2ee(active.thread)) return false;
  const stateName = active._e2ee?.state || 'decrypting';
  return !(stateName === 'ready' || stateName === 'partial');
}
function e2eeWriteRing(ring) { try { localStorage.setItem(E2EE_RING_KEY, JSON.stringify(ring)); } catch {} }
function e2eeReadRing() {
  let ring = [];
  try {
    const parsed = JSON.parse(localStorage.getItem(E2EE_RING_KEY) || '[]');
    if (Array.isArray(parsed)) ring = parsed.filter((item) => item && Number.isInteger(Number(item.id)) && Number(item.id) > 0 && item.privateJwk && typeof item.privateJwk === 'object');
  } catch {}
  if (!ring.length) {
    try {
      const legacy = JSON.parse(localStorage.getItem(E2EE_STORAGE_KEY) || 'null');
      if (legacy?.id && legacy.privateJwk) {
        ring = [{ id: Number(legacy.id), label: legacy.label || '', publicJwk: legacy.publicJwk || null, privateJwk: legacy.privateJwk, createdAt: legacy.createdAt || '' }];
        e2eeWriteRing(ring);
      }
    } catch {}
  }
  return ring;
}

// 生成新的管理员密钥对：公钥上传服务器（下发给客户端），私钥只留在本机私钥环
async function createAdminE2eeKey(label) {
  const pair = await crypto.subtle.generateKey({ name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['encrypt', 'decrypt']);
  const pub = await crypto.subtle.exportKey('jwk', pair.publicKey); const priv = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const name = String(label || '').trim().slice(0, 80) || fbwNewKeyLabel();
  const res = await api('/admin/feedback/e2ee/keys', { method: 'POST', body: { label: name, publicKey: JSON.stringify(pub) } });
  const entry = { id: Number(res.id), label: name, publicJwk: pub, privateJwk: priv, createdAt: new Date().toISOString() };
  const ring = e2eeReadRing().filter((item) => Number(item.id) !== entry.id); ring.push(entry); e2eeWriteRing(ring);
  try { localStorage.setItem(E2EE_STORAGE_KEY, JSON.stringify({ id: entry.id, label: entry.label, publicJwk: pub, privateJwk: priv })); } catch {}
  return entry;
}

// 用本机私钥环里与信封匹配的私钥解开线程 AES-256 密钥（不自动生成新密钥：新密钥解不开旧会话，只会造成误解）
async function e2eeUnwrapThreadKey(active) {
  const envelopes = Array.isArray(active?.envelopes) ? active.envelopes : [];
  const ring = e2eeReadRing();
  if (!ring.length) throw new E2eeError('missing-local-key', '当前浏览器没有保存管理员私钥，无法解密该会话');
  const candidates = [];
  for (const entry of ring) {
    const env = envelopes.find((item) => Number(item.adminKeyId) === Number(entry.id));
    if (env) candidates.push({ entry, env });
  }
  if (!candidates.length) throw new E2eeError('no-envelope', '当前管理员密钥没有该会话的密钥信封');
  let raw = null; let matchedKeyId = null;
  for (const { entry, env } of candidates) {
    try {
      const privateKey = await crypto.subtle.importKey('jwk', entry.privateJwk, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['decrypt']);
      const unwrapped = new Uint8Array(await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, privateKey, unb64(env.ciphertext)));
      if (unwrapped.byteLength !== 32) throw new Error('会话密钥长度不是 256 位');
      raw = unwrapped; matchedKeyId = Number(entry.id); break;
    } catch { /* 尝试私钥环里的下一把 */ }
  }
  if (!raw) throw new E2eeError('unwrap-failed', '会话密钥无法用本机私钥解开（密钥不匹配或本机私钥已损坏）');
  const key = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  return { key, raw, keyId: matchedKeyId };
}

// 持有线程密钥的管理员为「后来新增且尚无信封的启用公钥」补发信封（服务端只增不改），让多管理员/密钥轮换后新密钥也能解密旧会话
async function fbwBackfillEnvelopes(active, rawKey, signal) {
  try {
    if (signal?.aborted) return;
    const id = Number(active.thread?.id);
    if (!Number.isInteger(id) || id < 1) return;
    const keys = (await api('/feedback/e2ee/keys', { timeoutMs: 15000, signal })).items || [];
    const existing = new Set((active.envelopes || []).map((item) => Number(item.adminKeyId)));
    const missing = keys.filter((item) => !existing.has(Number(item.id)));
    if (!missing.length) return;
    const envelopes = [];
    for (const item of missing) {
      try {
        const pub = await crypto.subtle.importKey('jwk', JSON.parse(item.publicKey), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
        const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, pub, rawKey));
        envelopes.push({ adminKeyId: Number(item.id), ephemeralKey: 'rsa-oaep-256', nonce: b64(crypto.getRandomValues(new Uint8Array(12))), ciphertext: b64(cipher) });
      } catch (error) { console.warn('为管理员密钥补发信封失败', item.id, error); }
    }
    if (!envelopes.length) return;
    if (signal?.aborted) return;
    const res = await api(`/admin/feedback/threads/${id}/e2ee/envelopes`, { method: 'POST', body: { envelopes }, timeoutMs: 15000, signal });
    if (Number(res?.added || 0) > 0 && state.feedback.active === active) active.envelopes = [...(active.envelopes || []), ...envelopes.filter((item) => !existing.has(item.adminKeyId))];
  } catch (error) { if (error?.code !== 'ABORTED') console.warn('补发管理员密钥信封失败（不影响本次解密）', error); }
}

function updateFeedbackE2eeAlert(active) {
  const alert = $('#feedback-e2ee-alert');
  if (!alert) return;
  const st = active?._e2ee || { state: 'none' };
  const clear = () => { alert.hidden = true; alert.innerHTML = ''; alert.className = 'fbw-e2ee-alert'; delete alert.dataset.state; };
  if (!fbwIsE2ee(active?.thread) || ['none', 'decrypting', 'ready'].includes(st.state)) { clear(); return; }
  let tone = 'error'; let title = '无法解密此会话'; let detail = '当前浏览器无法解密该会话的加密消息。';
  if (st.state === 'no-key') {
    title = st.reason === 'no-envelope' ? '当前管理员密钥没有该会话的密钥信封' : '当前浏览器没有该会话的管理员私钥';
    detail = st.reason === 'no-envelope'
      ? '该会话的密钥信封只发给了其他管理员密钥（例如当前密钥是在会话创建之后生成的）。可请持有该会话密钥的管理员打开一次会话补发信封，或换回创建会话时的浏览器。'
      : '加密消息只能在使用原浏览器（保存着原管理员私钥）时查看。请换回原来的浏览器，或让仍持有该会话密钥的管理员打开一次会话补发信封。';
  } else if (st.state === 'partial') {
    tone = 'warn'; title = '部分加密消息无法解密'; detail = st.message || '有加密消息无法用当前会话密钥解开。';
  } else if (st.state === 'error') {
    title = '会话密钥解密失败';
    detail = st.reason === 'unexpected' ? (st.message || detail) : '本机管理员私钥无法解开该会话的密钥信封（密钥不匹配或本机私钥已损坏）。加密消息无法显示，回复也已暂停，避免用错误的密钥继续发送。';
  }
  alert.className = `fbw-e2ee-alert ${tone}`;
  alert.dataset.state = st.state;
  alert.innerHTML = `<span class="fbw-e2ee-alert-ico" aria-hidden="true">🔒</span><div class="fbw-e2ee-alert-text"><strong>${esc(title)}</strong><span>${esc(detail)}</span></div><div class="fbw-e2ee-alert-actions"><button type="button" class="fbw-e2ee-alert-btn" data-action="feedback-decrypt-retry" data-testid="feedback-decrypt-retry">重试解密</button><button type="button" class="fbw-e2ee-alert-btn" data-action="feedback-e2ee-key">管理加密密钥</button></div>`;
  alert.hidden = false;
}

function fbwCacheCapacity() {
  const read = (key, fallback) => { try { const value = Number(localStorage.getItem(key)); return Number.isFinite(value) && value > 0 ? value : fallback; } catch { return fallback; } };
  const attachmentMB = Math.max(64, Math.min(4096, read('myvpn.feedbackCacheMaxMB', FBW_CACHE_DEFAULT_ATTACHMENT_MB)));
  return {
    memoryBytes: Math.min(attachmentMB, FBW_CACHE_MEMORY_ATTACHMENT_MB) * 1024 * 1024,
    attachmentBytes: attachmentMB * 1024 * 1024,
    attachmentItems: Math.max(20, Math.min(1000, Math.floor(read('myvpn.feedbackCacheMaxItems', FBW_CACHE_DEFAULT_ATTACHMENT_ITEMS)))),
    textItems: Math.max(500, Math.min(50000, Math.floor(read('myvpn.feedbackCacheMaxTextItems', FBW_CACHE_DEFAULT_TEXT_ITEMS)))),
  };
}

function fbwHashString(value) {
  const text = String(value ?? '');
  let h1 = 0x811c9dc5; let h2 = 0x9e3779b9;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ code, 2246822519) >>> 0;
    h2 = ((h2 << 13) | (h2 >>> 19)) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}-${text.length}`;
}
function fbwTextFingerprint(msg) { return fbwHashString(`${msg?.ciphertext || ''}|${msg?.nonce || ''}`); }
function fbwAttachmentFingerprint(msg) { return fbwHashString(`${msg?.attachmentNonce || ''}|${fbwAttachmentObjectKey(msg) || ''}`); }
// 普通附件 20s 超时；大于 5MB 的大视频给足 60s（仍是有界超时），避免慢网络下大附件反复超时无法落入持久缓存
function fbwAttachmentTimeoutMs(msg) { return Number(msg?.attachmentSize || 0) > 5 * 1024 * 1024 ? FBW_LARGE_ATTACHMENT_TIMEOUT_MS : FBW_ATTACHMENT_TIMEOUT_MS; }
function fbwTextCacheKey(threadId, msg) { return `${Number(threadId)}:${Number(msg?.id)}:${fbwTextFingerprint(msg)}`; }
function fbwAttachmentCacheKey(threadId, msg) { return `${Number(threadId)}:${Number(msg?.id)}:${fbwAttachmentFingerprint(msg)}`; }

function fbwIdbRequest(request) {
  return new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
}
function fbwTxDone(tx) {
  return new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted')); });
}
function fbwOpenCacheDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (fbwCacheDbPromise) return fbwCacheDbPromise;
  fbwCacheDbPromise = new Promise((resolve, reject) => {
    let request;
    try { request = indexedDB.open(FBW_CACHE_DB_NAME, FBW_CACHE_DB_VERSION); } catch (error) { reject(error); return; }
    request.onupgradeneeded = () => {
      const db = request.result;
      const ensureStore = (name) => {
        const store = db.objectStoreNames.contains(name) ? request.transaction.objectStore(name) : db.createObjectStore(name, { keyPath: 'key' });
        for (const indexName of ['threadId', 'updatedAt', 'keyId']) if (!store.indexNames.contains(indexName)) store.createIndex(indexName, indexName, { unique: false });
        return store;
      };
      ensureStore('texts'); ensureStore('attachments'); ensureStore('attachmentMeta');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('IndexedDB blocked'));
  }).catch((error) => { console.warn('本地解密缓存 IndexedDB 不可用，仅使用内存缓存', error?.message || error); return null; });
  return fbwCacheDbPromise;
}

function fbwReleaseAttachmentUrl(att) { if (att?.url) { try { URL.revokeObjectURL(att.url); } catch {} } }
function fbwAttachmentUrlInUse(url) {
  if (!url) return false;
  for (const msg of state.feedback.active?.messages || []) if (msg._attachment?.url === url) return true;
  return false;
}
function fbwStoreAttachmentMemory(threadId, msg, att) {
  if (!att || !['ready', 'failed'].includes(att.state)) return att;
  const cap = fbwCacheCapacity();
  const key = fbwAttachmentCacheKey(threadId, msg);
  const existing = state.feedback.attachmentCache.get(key);
  if (existing) {
    if (existing === att) { state.feedback.attachmentCache.delete(key); state.feedback.attachmentCache.set(key, att); return att; }
    state.feedback.attachmentCache.delete(key);
    if (existing.state === 'ready') { state.feedback.attachmentCacheBytes -= Number(existing.size || 0); if (!fbwAttachmentUrlInUse(existing.url)) fbwReleaseAttachmentUrl(existing); }
  }
  att.updatedAt = att.updatedAt || Date.now();
  state.feedback.attachmentCache.set(key, att);
  if (att.state === 'ready') state.feedback.attachmentCacheBytes += Number(att.size || 0);
  while ((state.feedback.attachmentCacheBytes > cap.memoryBytes || state.feedback.attachmentCache.size > cap.attachmentItems) && state.feedback.attachmentCache.size > 0) {
    const [oldKey, oldAtt] = state.feedback.attachmentCache.entries().next().value;
    if (oldKey === key) break;
    state.feedback.attachmentCache.delete(oldKey);
    if (oldAtt?.state === 'ready') { state.feedback.attachmentCacheBytes -= Number(oldAtt.size || 0); if (!fbwAttachmentUrlInUse(oldAtt.url)) fbwReleaseAttachmentUrl(oldAtt); }
  }
  return att;
}

async function fbwTouchAttachmentMeta(key) {
  const db = await fbwOpenCacheDb(); if (!db) return;
  try {
    const tx = db.transaction('attachmentMeta', 'readwrite'); const store = tx.objectStore('attachmentMeta');
    const request = store.get(key);
    request.onsuccess = () => { const record = request.result; if (record) { record.updatedAt = Date.now(); store.put(record); } };
    await fbwTxDone(tx);
  } catch {}
}

async function fbwPrunePersistentAttachments() {
  const db = await fbwOpenCacheDb(); if (!db) return;
  const cap = fbwCacheCapacity();
  try {
    const entries = await fbwIdbRequest(db.transaction('attachmentMeta', 'readonly').objectStore('attachmentMeta').getAll());
    let total = entries.reduce((sum, entry) => sum + Number(entry.size || 0), 0);
    if (total <= cap.attachmentBytes && entries.length <= cap.attachmentItems) return;
    const oldest = [...entries].sort((a, b) => Number(a.updatedAt || 0) - Number(b.updatedAt || 0));
    const remove = [];
    while (remove.length < oldest.length && (total > cap.attachmentBytes || entries.length - remove.length > cap.attachmentItems)) {
      const entry = oldest[remove.length]; remove.push(entry); total -= Number(entry.size || 0);
    }
    const tx = db.transaction(['attachments', 'attachmentMeta'], 'readwrite');
    const attachments = tx.objectStore('attachments'); const meta = tx.objectStore('attachmentMeta');
    for (const entry of remove) { attachments.delete(entry.key); meta.delete(entry.key); }
    await fbwTxDone(tx);
  } catch (error) { console.warn('附件缓存 LRU 清理失败', error?.message || error); }
}

async function fbwPersistAttachment(threadId, msg, att, keyId) {
  if (!att || att.state !== 'ready' || !att.blob) return;
  const db = await fbwOpenCacheDb(); if (!db) return;
  const cap = fbwCacheCapacity(); const bytes = Number(att.size || 0);
  if (bytes > cap.attachmentBytes) return;
  const key = fbwAttachmentCacheKey(threadId, msg); const now = Date.now();
  const record = { key, threadId: Number(threadId), messageId: Number(msg.id), fingerprint: fbwAttachmentFingerprint(msg), keyId: keyId ?? null, name: att.name || '附件', mime: att.mime || '', type: att.type || msg.attachmentType || 'file', size: bytes, blob: att.blob, createdAt: now, updatedAt: now };
  try {
    const tx = db.transaction(['attachments', 'attachmentMeta'], 'readwrite');
    tx.objectStore('attachments').put(record);
    tx.objectStore('attachmentMeta').put({ key, threadId: record.threadId, keyId: record.keyId, size: bytes, updatedAt: now });
    await fbwTxDone(tx);
    att.persisted = true;
    await fbwPrunePersistentAttachments();
    await fbwPrunePersistentTexts();
  } catch (error) { console.warn('附件缓存持久化失败（仍保留内存缓存）', error?.message || error); }
}

async function fbwPrunePersistentTexts() {
  const db = await fbwOpenCacheDb(); if (!db) return;
  const cap = fbwCacheCapacity();
  try {
    const count = await fbwIdbRequest(db.transaction('texts', 'readonly').objectStore('texts').count());
    if (count <= cap.textItems) return;
    let remove = count - cap.textItems;
    const tx = db.transaction('texts', 'readwrite'); const store = tx.objectStore('texts');
    const cursorRequest = store.index('updatedAt').openCursor();
    cursorRequest.onsuccess = () => { const cursor = cursorRequest.result; if (!cursor || remove <= 0) return; store.delete(cursor.primaryKey); remove -= 1; cursor.continue(); };
    await fbwTxDone(tx);
  } catch (error) { console.warn('文本缓存 LRU 清理失败', error?.message || error); }
}

async function fbwPersistTextCache(key, record) {
  const db = await fbwOpenCacheDb(); if (!db) return;
  try {
    const tx = db.transaction('texts', 'readwrite');
    tx.objectStore('texts').put({ ...record, key });
    await fbwTxDone(tx);
    await fbwPrunePersistentTexts();
  } catch (error) { console.warn('文本缓存持久化失败（仍保留内存缓存）', error?.message || error); }
}

function fbwStoreTextCache(threadId, msg, plaintext, keyId) {
  if (typeof plaintext !== 'string') return;
  const key = fbwTextCacheKey(threadId, msg); const now = Date.now();
  const record = { key, threadId: Number(threadId), messageId: Number(msg.id), fingerprint: fbwTextFingerprint(msg), plaintext, keyId: keyId ?? null, createdAt: now, updatedAt: now };
  state.feedback.textCache.set(key, record);
  while (state.feedback.textCache.size > fbwCacheCapacity().textItems) {
    const oldest = state.feedback.textCache.keys().next().value; if (oldest === undefined) break; state.feedback.textCache.delete(oldest);
  }
  fbwPersistTextCache(key, record).catch(() => {});
}

function fbwStoreAttachment(threadId, msg, att, keyId) {
  if (!att || !['ready', 'failed'].includes(att.state)) return att;
  if (att.state === 'ready') {
    if (att.keyId === undefined && keyId !== undefined) att.keyId = keyId;
    fbwStoreAttachmentMemory(threadId, msg, att);
    if (!att.persisted && att.blob) fbwPersistAttachment(threadId, msg, att, att.keyId ?? keyId).catch(() => {});
  } else {
    fbwStoreAttachmentMemory(threadId, msg, att);
  }
  return att;
}

// 首次打开/刷新页面时加载持久缓存：文本命中直接设 body，附件命中从 IndexedDB Blob 生成 objectURL（不请求 OSS、不解密）
async function fbwHydrateThreadCache(active) {
  const result = { textHits: 0, attachmentHits: 0, textMisses: 0, attachmentMisses: 0 };
  const threadId = Number(active?.thread?.id);
  if (!active || !Number.isInteger(threadId) || !fbwIsE2ee(active.thread)) return result;
  const ring = e2eeReadRing(); const envelopes = Array.isArray(active.envelopes) ? active.envelopes : [];
  const hasCandidate = ring.some((entry) => envelopes.some((env) => Number(env.adminKeyId) === Number(entry.id)));
  if (!hasCandidate) { await fbwPurgeThreadCache(threadId).catch(() => {}); return result; }
  const db = await fbwOpenCacheDb();
  for (const msg of active.messages || []) {
    if (msg.ciphertext) {
      const key = fbwTextCacheKey(threadId, msg);
      const memory = state.feedback.textCache.get(key);
      if (memory && typeof memory.plaintext === 'string') {
        memory.updatedAt = Date.now(); state.feedback.textCache.delete(key); state.feedback.textCache.set(key, memory);
        msg.body = memory.plaintext; msg._decrypted = true; msg._cacheHit = true; result.textHits += 1;
      } else {
        let hit = false;
        if (db) {
          try {
            const record = await fbwIdbRequest(db.transaction('texts', 'readonly').objectStore('texts').get(key));
            if (record && typeof record.plaintext === 'string') {
              msg.body = record.plaintext; msg._decrypted = true; msg._cacheHit = true; result.textHits += 1;
              state.feedback.textCache.set(key, { ...record, updatedAt: Date.now() }); hit = true;
            }
          } catch (error) { console.warn('读取文本缓存失败', error?.message || error); }
        }
        if (!hit) result.textMisses += 1;
      }
    }
    if (msg.attachmentEncrypted) {
      const key = fbwAttachmentCacheKey(threadId, msg);
      let hit = state.feedback.attachmentCache.get(key);
      if (hit && (hit.state === 'ready' || hit.state === 'failed')) {
        hit.updatedAt = Date.now(); fbwStoreAttachmentMemory(threadId, msg, hit); msg._attachment = hit; msg._cacheHit = true; result.attachmentHits += 1; continue;
      }
      if (db) {
        try {
          const record = await fbwIdbRequest(db.transaction('attachments', 'readonly').objectStore('attachments').get(key));
          if (record && record.blob instanceof Blob) {
            const att = { state: 'ready', url: URL.createObjectURL(record.blob), blob: record.blob, name: record.name || '附件', mime: record.mime || '', type: record.type || msg.attachmentType || 'file', size: Number(record.size || record.blob.size || 0), keyId: record.keyId ?? null, persisted: true, updatedAt: Date.now() };
            fbwStoreAttachmentMemory(threadId, msg, att); msg._attachment = att; msg._cacheHit = true; result.attachmentHits += 1;
            fbwTouchAttachmentMeta(key).catch(() => {}); continue;
          }
        } catch (error) { console.warn('读取附件缓存失败', error?.message || error); }
      }
      result.attachmentMisses += 1;
    }
  }
  return result;
}

async function fbwPurgeThreadCache(threadId) {
  const tid = Number(threadId); if (!Number.isInteger(tid)) return { texts: 0, attachments: 0 };
  let memoryTexts = 0; let memoryAttachments = 0;
  for (const key of [...state.feedback.textCache.keys()]) if (key.startsWith(`${tid}:`)) { state.feedback.textCache.delete(key); memoryTexts += 1; }
  for (const [key, att] of [...state.feedback.attachmentCache.entries()]) if (key.startsWith(`${tid}:`)) {
    state.feedback.attachmentCache.delete(key);
    if (att.state === 'ready') { state.feedback.attachmentCacheBytes -= Number(att.size || 0); fbwReleaseAttachmentUrl(att); }
    memoryAttachments += 1;
  }
  let dbTexts = 0; let dbAttachments = 0;
  const db = await fbwOpenCacheDb();
  if (db) {
    try {
      const tx = db.transaction(['texts', 'attachments', 'attachmentMeta'], 'readwrite');
      const deletesFor = (storeName, counterSetter) => {
        const store = tx.objectStore(storeName);
        const request = store.index('threadId').getAllKeys(IDBKeyRange.only(tid));
        request.onsuccess = () => { for (const key of request.result || []) { store.delete(key); counterSetter(); } };
      };
      deletesFor('texts', () => { dbTexts += 1; });
      deletesFor('attachments', () => { dbAttachments += 1; });
      deletesFor('attachmentMeta', () => {});
      await fbwTxDone(tx);
    } catch (error) { console.warn('删除 thread 本地缓存失败', error?.message || error); }
  }
  return { texts: Math.max(memoryTexts, dbTexts), attachments: Math.max(memoryAttachments, dbAttachments) };
}

async function fbwPurgeCacheForKey(keyId) {
  let memoryTexts = 0; let memoryAttachments = 0;
  const id = Number(keyId);
  for (const [key, record] of [...state.feedback.textCache.entries()]) if (Number(record.keyId) === id) { state.feedback.textCache.delete(key); memoryTexts += 1; }
  for (const [key, att] of [...state.feedback.attachmentCache.entries()]) if (Number(att.keyId) === id) {
    state.feedback.attachmentCache.delete(key);
    if (att.state === 'ready') { state.feedback.attachmentCacheBytes -= Number(att.size || 0); if (!fbwAttachmentUrlInUse(att.url)) fbwReleaseAttachmentUrl(att); }
    memoryAttachments += 1;
  }
  let dbTexts = 0; let dbAttachments = 0;
  const db = await fbwOpenCacheDb();
  if (db) {
    try {
      const tx = db.transaction(['texts', 'attachments', 'attachmentMeta'], 'readwrite');
      const deletesFor = (storeName, counter) => {
        const store = tx.objectStore(storeName);
        const request = store.index('keyId').getAllKeys(IDBKeyRange.only(id));
        request.onsuccess = () => { for (const key of request.result || []) { store.delete(key); if (counter) counter(); } };
      };
      deletesFor('texts', () => { dbTexts += 1; });
      deletesFor('attachments', () => { dbAttachments += 1; });
      deletesFor('attachmentMeta', null);
      await fbwTxDone(tx);
    } catch (error) { console.warn('清理密钥对应缓存失败', error?.message || error); }
  }
  return { texts: Math.max(memoryTexts, dbTexts), attachments: Math.max(memoryAttachments, dbAttachments) };
}

async function fbwClearAllDecryptCache() {
  let memoryTexts = state.feedback.textCache.size; let memoryAttachments = state.feedback.attachmentCache.size;
  for (const att of state.feedback.attachmentCache.values()) if (att.state === 'ready') fbwReleaseAttachmentUrl(att);
  state.feedback.textCache.clear(); state.feedback.attachmentCache.clear(); state.feedback.attachmentCacheBytes = 0;
  let texts = memoryTexts; let attachments = memoryAttachments;
  const db = await fbwOpenCacheDb();
  if (db) {
    try {
      const textCount = await fbwIdbRequest(db.transaction('texts', 'readonly').objectStore('texts').count());
      const attCount = await fbwIdbRequest(db.transaction('attachments', 'readonly').objectStore('attachments').count());
      const tx = db.transaction(['texts', 'attachments', 'attachmentMeta'], 'readwrite');
      tx.objectStore('texts').clear(); tx.objectStore('attachments').clear(); tx.objectStore('attachmentMeta').clear();
      await fbwTxDone(tx);
      texts = textCount; attachments = attCount;
    } catch (error) { console.warn('清空本地解密缓存失败', error?.message || error); }
  }
  return { texts, attachments };
}

async function fbwGetCachedThreadIds() {
  const ids = new Set();
  for (const key of state.feedback.attachmentCache.keys()) ids.add(Number(String(key).split(':')[0]));
  for (const key of state.feedback.textCache.keys()) ids.add(Number(String(key).split(':')[0]));
  const db = await fbwOpenCacheDb();
  if (db) {
    for (const storeName of ['texts', 'attachments']) {
      try {
        await new Promise((resolve, reject) => {
          const request = db.transaction(storeName, 'readonly').objectStore(storeName).index('threadId').openKeyCursor();
          request.onsuccess = () => { const cursor = request.result; if (!cursor) { resolve(); return; } ids.add(Number(cursor.key)); cursor.continue(); };
          request.onerror = () => reject(request.error);
        });
      } catch {}
    }
  }
  return [...ids].filter(Number.isFinite);
}

// 服务端列表已无该 thread（被清理删除）→ 立即清除该 thread 的文本与附件本地缓存
async function fbwSyncCacheWithThreadList(threads) {
  const alive = new Set((threads || []).map((row) => Number(row.id)));
  const cached = await fbwGetCachedThreadIds();
  for (const threadId of cached) if (!alive.has(threadId)) await fbwPurgeThreadCache(threadId);
}

async function fbwPruneDecryptCache() {
  const days = Number(state.feedback.clientCacheDays);
  if (!Number.isFinite(days) || days <= 0) return { days, pruned: false, texts: 0, attachments: 0 };
  const cutoff = Date.now() - days * 86400000;
  let texts = 0; let attachments = 0;
  for (const [key, record] of [...state.feedback.textCache.entries()]) if (Number(record.updatedAt || 0) < cutoff) { state.feedback.textCache.delete(key); texts += 1; }
  for (const [key, att] of [...state.feedback.attachmentCache.entries()]) if (Number(att.updatedAt || 0) < cutoff) {
    state.feedback.attachmentCache.delete(key);
    if (att.state === 'ready') { state.feedback.attachmentCacheBytes -= Number(att.size || 0); if (!fbwAttachmentUrlInUse(att.url)) fbwReleaseAttachmentUrl(att); }
    attachments += 1;
  }
  const db = await fbwOpenCacheDb();
  if (db) {
    try {
      const range = IDBKeyRange.upperBound(cutoff, true);
      const tx = db.transaction(['texts', 'attachments', 'attachmentMeta'], 'readwrite');
      const textStore = tx.objectStore('texts'); const attStore = tx.objectStore('attachments'); const metaStore = tx.objectStore('attachmentMeta');
      const textCursor = textStore.index('updatedAt').openKeyCursor(range);
      textCursor.onsuccess = () => { const cursor = textCursor.result; if (!cursor) return; textStore.delete(cursor.primaryKey); texts += 1; cursor.continue(); };
      const attCursor = attStore.index('updatedAt').openKeyCursor(range);
      attCursor.onsuccess = () => { const cursor = attCursor.result; if (!cursor) return; attStore.delete(cursor.primaryKey); metaStore.delete(cursor.primaryKey); attachments += 1; cursor.continue(); };
      const metaCursor = metaStore.index('updatedAt').openKeyCursor(range);
      metaCursor.onsuccess = () => { const cursor = metaCursor.result; if (!cursor) return; metaStore.delete(cursor.primaryKey); cursor.continue(); };
      await fbwTxDone(tx);
    } catch (error) { console.warn('按保留期清理本地解密缓存失败', error?.message || error); }
  }
  return { days, pruned: true, texts, attachments };
}

async function fbwLoadClientCachePolicy() {
  try {
    const config = await api('/client-config', { timeoutMs: 10000 });
    const raw = config?.feedback?.feedbackClientCacheDays ?? config?.feedback?.clientCacheDays;
    const days = Number(raw);
    state.feedback.clientCacheDays = Number.isFinite(days) && days >= 0 ? Math.min(Math.floor(days), 3650) : 7;
  } catch {
    if (state.feedback.clientCacheDays === null || state.feedback.clientCacheDays === undefined) state.feedback.clientCacheDays = 7;
  }
  return state.feedback.clientCacheDays;
}
async function fbwRunCacheMaintenance() {
  await fbwLoadClientCachePolicy();
  await fbwPruneDecryptCache();
  await fbwPrunePersistentAttachments();
  await fbwPrunePersistentTexts();
}
function fbwEnsureCacheMaintenanceTimer() {
  if (fbwCacheMaintenanceTimer) return;
  fbwCacheMaintenanceTimer = setInterval(() => { if (state.view === 'feedback') fbwRunCacheMaintenance().catch(() => {}); }, FBW_CACHE_MAINTENANCE_INTERVAL_MS);
}

function fbwCancelActiveDecrypt() {
  const controller = state.feedback.active?._decrypt?.controller;
  if (controller) { try { controller.abort(); } catch {} }
  fbwDecryptSeq += 1;
}

function fbwAbortOpenThread() {
  if (fbwOpenAbortController) { try { fbwOpenAbortController.abort(); } catch {} fbwOpenAbortController = null; }
}

// 从签名 GET 绝对 URL 还原 objectKey（仅用于调用同源管理员密文读取接口）
function fbwAttachmentObjectKey(row) {
  try { return decodeURIComponent(new URL(row.attachmentUrl, location.origin).pathname.replace(/^\/+/, '')); }
  catch { return ''; }
}

// MVFB v1 附件明文封装：MVFB(4) | version=1(1) | headerLen uint32 BE(4) | header JSON(UTF-8) | payload
function fbwParseAttachmentBundle(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < 9) throw new Error('加密附件封装过短');
  if (!(bytes[0] === 0x4d && bytes[1] === 0x56 && bytes[2] === 0x46 && bytes[3] === 0x42)) throw new Error('加密附件封装魔数不匹配');
  if (bytes[4] !== 1) throw new Error('不支持的加密附件封装版本');
  const headerLen = new DataView(bytes.buffer, bytes.byteOffset + 5, 4).getUint32(0, false);
  if (headerLen < 2 || 9 + headerLen > bytes.byteLength) throw new Error('加密附件封装头长度无效');
  let header;
  try { header = JSON.parse(new TextDecoder().decode(bytes.subarray(9, 9 + headerLen))); }
  catch { throw new Error('加密附件封装头不是有效 JSON'); }
  if (!header || typeof header !== 'object' || Array.isArray(header)) throw new Error('加密附件封装头无效');
  const type = String(header.type || '');
  if (!['image', 'video', 'file'].includes(type)) throw new Error('加密附件封装类型无效');
  const name = String(header.name || '').trim().slice(0, 255) || '附件';
  const mime = String(header.mime || '').toLowerCase().split(';')[0].trim();
  if (!/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(mime)) throw new Error('加密附件封装 MIME 无效');
  const payload = bytes.slice(9 + headerLen);
  if (!Number.isInteger(header.size) || header.size !== payload.byteLength) throw new Error('加密附件封装的 payload 大小不符');
  return { name, mime, type, size: payload.byteLength, bytes: payload };
}

function fbwBuildAttachmentBundle(name, mime, type, fileBytes) {
  const safeName = String(name || '附件').trim().slice(0, 255) || '附件';
  const header = new TextEncoder().encode(JSON.stringify({ name: safeName, mime, type, size: fileBytes.byteLength }));
  const bundle = new Uint8Array(9 + header.byteLength + fileBytes.byteLength);
  bundle.set([0x4d, 0x56, 0x46, 0x42], 0); bundle[4] = 1;
  new DataView(bundle.buffer).setUint32(5, header.byteLength, false);
  bundle.set(header, 9); bundle.set(fileBytes, 9 + header.byteLength);
  return { bundle, name: safeName };
}

// 拉密文（同源管理员接口，仅密文字节）→ AES-256-GCM（iv=attachmentNonce）→ 校验 MVFB → Blob objectURL
// 附件下载受超时/切换会话取消控制（AbortController），失败抛可读错误给独立附件状态机。
async function fbwDecryptEncryptedAttachment(msg, key, { signal, timeoutMs = FBW_ATTACHMENT_TIMEOUT_MS } = {}) {
  const abortIfNeeded = () => { if (signal?.aborted) { const error = new Error('请求已取消'); error.code = 'ABORTED'; throw error; } };
  abortIfNeeded();
  const objectKey = fbwAttachmentObjectKey(msg);
  if (!objectKey) throw new Error('缺少加密附件对象位置');
  let nonce;
  try { nonce = unb64(msg.attachmentNonce || ''); } catch { throw new Error('加密附件 nonce 无效'); }
  if (!nonce || nonce.byteLength !== 12) throw new Error('加密附件 nonce 无效');
  const blob = await api(`/admin/feedback/attachments/object?key=${encodeURIComponent(objectKey)}`, { responseType: 'blob', timeoutMs, signal });
  abortIfNeeded();
  const cipher = new Uint8Array(await blob.arrayBuffer());
  abortIfNeeded();
  let plain;
  try { plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, cipher)); }
  catch { throw new Error('加密附件解密失败（密钥不匹配或密文损坏）'); }
  abortIfNeeded();
  const att = fbwParseAttachmentBundle(plain);
  if (att.type !== msg.attachmentType) throw new Error('加密附件声明类型与解密内容不一致');
  const inlineSafe = (att.type === 'image' && FBW_ENCRYPTED_IMAGE_TYPES.has(att.mime)) || (att.type === 'video' && FBW_ENCRYPTED_VIDEO_TYPES.has(att.mime));
  const plainBlob = new Blob([att.bytes], { type: inlineSafe ? att.mime : 'application/octet-stream' });
  const objectUrl = URL.createObjectURL(plainBlob);
  return { state: 'ready', url: objectUrl, blob: plainBlob, name: att.name, mime: att.mime, type: att.type, size: att.size };
}

// 按每条消息/附件的实时状态汇总会话级状态；附件下载中不阻止文本显示，也不阻止已拿到线程密钥后的回复。
function fbwComputeE2eeSummary(active) {
  let failedMessages = 0; let decryptedMessages = 0; let attachmentFailed = 0; let attachmentsDecrypted = 0; let attachmentsPending = 0; let attachmentsTotal = 0;
  for (const msg of active?.messages || []) {
    if (msg.ciphertext) {
      if (msg._undecrypted) failedMessages += 1;
      else if (msg.body || msg._decrypted) decryptedMessages += 1;
    }
    if (msg.attachmentEncrypted) {
      attachmentsTotal += 1;
      const st = msg._attachment?.state;
      if (st === 'ready') attachmentsDecrypted += 1;
      else if (st === 'failed') attachmentFailed += 1;
      else attachmentsPending += 1;
    }
  }
  const problems = [];
  if (failedMessages) problems.push(`共 ${failedMessages} 条加密消息无法解密（密钥不匹配或密文损坏）`);
  if (attachmentFailed) problems.push(`共 ${attachmentFailed} 个加密附件无法解密（密钥不匹配或密文损坏）`);
  if (problems.length) {
    active._e2ee = { state: 'partial', failed: failedMessages + attachmentFailed, failedMessages, failedAttachments: attachmentFailed, decrypted: decryptedMessages, attachmentsDecrypted, attachmentsPending, attachmentsTotal,
      message: `${problems.join('；')}${(decryptedMessages || attachmentsDecrypted) ? '，其余已正常显示。' : '。'}` };
  } else {
    active._e2ee = { state: 'ready', decrypted: decryptedMessages, attachmentsDecrypted, attachmentsPending, attachmentsTotal };
  }
}

// 可观测性：每次切换缓存命中/解密/渲染耗时写入 console 与 window.__fbwPerfLogs
function fbwPerfLog(active, stage, extra = {}) {
  const perf = active?._perf;
  if (!perf) return null;
  const now = performance.now();
  if (stage === 'text' || stage === 'error') perf.tDecryptText = now - Number(perf.decryptStartedAt || now);
  if (stage === 'complete') perf.tAttachment = now - Number(perf.decryptStartedAt || now);
  const totalText = (active.messages || []).filter((msg) => msg.ciphertext).length;
  const totalAttachments = (active.messages || []).filter((msg) => msg.attachmentEncrypted).length;
  const textHits = Number(perf.textHits || 0); const attachmentHits = Number(perf.attachmentHits || 0);
  const textMisses = Number(perf.textMisses || 0); const attachmentMisses = Number(perf.attachmentMisses || 0);
  const result = {
    event: 'switch', stage, threadId: Number(active.thread?.id),
    cacheHit: (textHits + attachmentHits) > 0 && textMisses === 0 && attachmentMisses === 0,
    textCacheHit: `${textHits}/${totalText}`, attachmentCacheHit: `${attachmentHits}/${totalAttachments}`,
    t_detail: Math.round(Number(perf.tDetail || 0)),
    t_cache_hydrate: Math.round(Number(perf.hydrationMs || 0)),
    t_decrypt_text: Math.round(Number(perf.tDecryptText || 0)),
    t_attachment: Math.round(Number(perf.tAttachment || 0)),
    t_render: Math.round(Number(perf.lastRenderMs || 0)),
    t_render_first: Math.round(Number(perf.firstRenderMs || 0)),
    t_switch: Math.round(now - Number(perf.switchStart || now)),
    ...extra,
  };
  window.__fbwPerfLogs = window.__fbwPerfLogs || [];
  window.__fbwPerfLogs.push(result); if (window.__fbwPerfLogs.length > 100) window.__fbwPerfLogs.shift();
  console.info('[fbw-switch]', JSON.stringify(result));
  return result;
}

async function decryptFeedbackE2EE(id, options = {}) {
  const active = state.feedback.active;
  if (!active || Number(active.thread?.id) !== Number(id)) return;
  if (active._decrypted && !options.force) return;
  fbwCancelActiveDecrypt();
  const seq = fbwDecryptSeq;
  const controller = new AbortController();
  active._decrypt = { seq, controller, key: null, keyId: null };
  active._decrypted = true;
  if (!fbwIsE2ee(active.thread)) { active._e2ee = { state: 'none' }; return; }
  const isCurrent = () => state.view === 'feedback' && state.feedback.active === active && active._decrypt?.seq === seq && !controller.signal.aborted;
  if (active._perf) active._perf.decryptStartedAt = performance.now();
  // 重试/首次解密时重置未成功的条目为进行中；已成功的文本/缓存附件保留，避免重复下载
  let resetChanged = false;
  for (const msg of active.messages || []) {
    if (msg.ciphertext && !msg.body && msg._undecrypted) { delete msg._undecrypted; resetChanged = true; }
    if (msg.attachmentEncrypted && msg._attachment?.state !== 'ready') {
      const cacheKey = fbwAttachmentCacheKey(active.thread.id, msg);
      const cached = state.feedback.attachmentCache.get(cacheKey);
      if (options.retryFailed && cached?.state === 'failed') { state.feedback.attachmentCache.delete(cacheKey); resetChanged = true; }
      const nextAttachment = (!options.retryFailed && cached?.state === 'failed') ? cached : { state: 'decrypting' };
      if (msg._attachment?.state !== nextAttachment.state) resetChanged = true;
      msg._attachment = nextAttachment;
    }
  }
  if (resetChanged && isCurrent()) renderFeedbackActive();
  try {
    let threadKey;
    try { threadKey = await e2eeUnwrapThreadKey(active); }
    catch (error) {
      if (!isCurrent()) return;
      const code = error instanceof E2eeError ? error.code : 'unwrap-failed';
      active._e2ee = { state: code === 'unwrap-failed' ? 'error' : 'no-key', reason: code, message: error?.message || '无法解密该会话' };
      // 缺密钥/无信封/解不开：立即进入锁定态，同时清除该会话本地明文缓存，绝不显示无法验证密钥的缓存明文
      fbwPurgeThreadCache(active.thread.id).catch(() => {});
      for (const msg of active.messages || []) {
        if (msg.ciphertext) { msg.body = ''; delete msg._decrypted; delete msg._cacheHit; msg._undecrypted = true; }
        if (msg.attachmentEncrypted) msg._attachment = { state: 'failed', message: '会话密钥不可用，无法解密加密附件' };
      }
      renderFeedbackActive();
      fbwPerfLog(active, 'error', { error: code });
      return;
    }
    if (!isCurrent()) return;
    active._decrypt.key = threadKey.key;
    active._decrypt.keyId = threadKey.keyId ?? null;
    const decryptKeyId = active._decrypt.keyId;
    fbwBackfillEnvelopes(active, threadKey.raw, controller.signal).catch(() => {});
    // 1) 先并行独立解密文本消息（每条独立 try/catch，互不阻塞），成功/失败立即可见
    const textTasks = [];
    for (const msg of active.messages || []) {
      if (!msg.ciphertext) continue;
      if (msg.body) { msg._decrypted = true; continue; }
      textTasks.push((async () => {
        try {
          const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(msg.nonce) }, threadKey.key, unb64(msg.ciphertext));
          if (!isCurrent()) return;
          const plaintext = new TextDecoder().decode(plain);
          msg.body = plaintext; msg._decrypted = true; delete msg._undecrypted; msg._cacheHit = false;
          fbwStoreTextCache(active.thread.id, msg, plaintext, decryptKeyId);
        } catch {
          if (!isCurrent()) return;
          msg.body = ''; msg._undecrypted = true;
        }
      })());
    }
    await Promise.all(textTasks);
    if (!isCurrent()) return;
    // 关键：不等附件下载，文本消息立即渲染；会话状态 ready/partial，回复不被附件阻塞
    fbwComputeE2eeSummary(active);
    const textRenderStart = performance.now();
    renderFeedbackActive();
    if (active._perf) active._perf.lastRenderMs = performance.now() - textRenderStart;
    fbwPerfLog(active, 'text');
    // 2) 附件独立并行下载/解密：每条独立 try/catch + 20s 超时 + 可取消；完成/失败/超时逐个更新界面，不阻塞其它消息
    const tasks = [];
    for (const msg of active.messages || []) {
      if (!msg.attachmentEncrypted) continue;
      if (msg._attachment?.state === 'ready' || msg._attachment?.state === 'failed') continue; // 命中会话内附件缓存（含上次超时/失败态，需用户点重试才重新下载）
      msg._attachment = { state: 'decrypting' };
      tasks.push((async () => {
        try {
          const att = await fbwDecryptEncryptedAttachment(msg, threadKey.key, { signal: controller.signal, timeoutMs: fbwAttachmentTimeoutMs(msg) });
          if (!isCurrent()) { try { URL.revokeObjectURL(att.url); } catch {} return; }
          fbwStoreAttachment(active.thread.id, msg, att, decryptKeyId);
          msg._attachment = att;
        } catch (error) {
          if (!isCurrent() || error?.code === 'ABORTED') return;
          msg._attachment = { state: 'failed', message: error?.message || '加密附件无法解密' };
          fbwStoreAttachment(active.thread.id, msg, msg._attachment);
        }
        if (isCurrent()) { fbwComputeE2eeSummary(active); const renderStart = performance.now(); renderFeedbackActive(); if (active._perf) active._perf.lastRenderMs = performance.now() - renderStart; }
      })());
    }
    await Promise.allSettled(tasks);
    if (isCurrent()) fbwPerfLog(active, 'complete');
  } catch (error) {
    if (!isCurrent()) return;
    fbwPurgeThreadCache(active.thread.id).catch(() => {});
    active._e2ee = { state: 'error', reason: 'unexpected', message: `解密会话时出现异常：${error?.message || '未知错误'}` };
    for (const msg of active.messages || []) {
      if (msg.ciphertext && !msg.body) msg._undecrypted = true;
      if (msg.attachmentEncrypted) msg._attachment = { state: 'failed', message: '解密会话时出现异常，无法解密加密附件' };
    }
    renderFeedbackActive();
    fbwPerfLog(active, 'error', { error: 'unexpected' });
  }
}

// 单个失败附件重试：使用当前会话线程密钥，独立更新该附件状态（不重下/不影响其它消息）
async function retryFeedbackAttachment(active, msgId) {
  if (!active || state.feedback.active !== active) return;
  const msg = (active.messages || []).find((item) => Number(item.id) === Number(msgId));
  if (!msg || !msg.attachmentEncrypted) return;
  const key = active._decrypt?.key; const seq = active._decrypt?.seq; const signal = active._decrypt?.controller?.signal;
  if (!key || !signal || signal.aborted) { return decryptFeedbackE2EE(active.thread.id, { force: true, retryFailed: true }).catch(() => {}); }
  const isCurrent = () => state.view === 'feedback' && state.feedback.active === active && active._decrypt?.seq === seq && !signal.aborted;
  msg._attachment = { state: 'decrypting' }; fbwComputeE2eeSummary(active); renderFeedbackActive();
  try {
    const att = await fbwDecryptEncryptedAttachment(msg, key, { signal, timeoutMs: fbwAttachmentTimeoutMs(msg) });
    if (!isCurrent()) { try { URL.revokeObjectURL(att.url); } catch {} return; }
    fbwStoreAttachment(active.thread.id, msg, att, active._decrypt?.keyId); msg._attachment = att;
  } catch (error) {
    if (!isCurrent() || error?.code === 'ABORTED') return;
    msg._attachment = { state: 'failed', message: error?.message || '加密附件无法解密' };
    fbwStoreAttachment(active.thread.id, msg, msg._attachment);
  }
  if (isCurrent()) { fbwComputeE2eeSummary(active); renderFeedbackActive(); }
}

// 单条失败文本消息重试：独立 try/catch；失败显示「无法解密 · 点击重试」
async function retryFeedbackTextMessage(active, msgId) {
  if (!active || state.feedback.active !== active) return;
  const msg = (active.messages || []).find((item) => Number(item.id) === Number(msgId));
  if (!msg || !msg.ciphertext) return;
  const key = active._decrypt?.key; const seq = active._decrypt?.seq; const signal = active._decrypt?.controller?.signal;
  if (!key || !signal || signal.aborted) { return decryptFeedbackE2EE(active.thread.id, { force: true, retryFailed: true }).catch(() => {}); }
  const isCurrent = () => state.view === 'feedback' && state.feedback.active === active && active._decrypt?.seq === seq && !signal.aborted;
  delete msg._undecrypted; msg.body = ''; renderFeedbackActive();
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(msg.nonce) }, key, unb64(msg.ciphertext));
    if (!isCurrent()) return;
    const plaintext = new TextDecoder().decode(plain);
    msg.body = plaintext; msg._decrypted = true; delete msg._undecrypted; msg._cacheHit = false;
    fbwStoreTextCache(active.thread.id, msg, plaintext, active._decrypt?.keyId);
  } catch {
    if (!isCurrent()) return;
    msg.body = ''; msg._undecrypted = true;
  }
  if (isCurrent()) { fbwComputeE2eeSummary(active); renderFeedbackActive(); }
}

// 管理员回复加密附件：浏览器内 MVFB 封装 + AES-256-GCM → presign(application/octet-stream, size=密文长) → PUT 密文到 OSS
async function prepareEncryptedReplyAttachment(active, file) {
  const { key } = await e2eeUnwrapThreadKey(active);
  const raw = new Uint8Array(await file.arrayBuffer());
  const mime = String(file.type || '').toLowerCase().split(';')[0].trim() || 'application/octet-stream';
  const kind = mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : 'file';
  const thread = active.thread || {};
  const configuredMb = kind === 'video' ? (Number(thread.videoMaxMB) || 30) : (Number(thread.fileMaxMB) || 5);
  const limitMb = kind === 'image' ? 3 : Math.min(configuredMb, 60);
  const label = kind === 'image' ? '图片' : kind === 'video' ? '视频' : '文件';
  if (raw.byteLength > limitMb * 1024 * 1024) throw new Error(`${label}不能超过 ${limitMb}MB`);
  const { bundle, name } = fbwBuildAttachmentBundle(file.name || '附件', mime, kind, raw);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const cipherBytes = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, bundle));
  if (cipherBytes.byteLength > limitMb * 1024 * 1024) throw new Error(`${label}（含加密封装开销）不能超过 ${limitMb}MB`);
  const presign = await api('/feedback/attachments/presign', { method: 'POST', body: { deviceId: thread.deviceId, purpose: 'message', threadId: thread.id, kind, filename: file.name || '附件', mime: 'application/octet-stream', size: cipherBytes.byteLength } });
  let putResponse;
  try {
    putResponse = await fetch(presign.uploadUrl, { method: presign.method || 'PUT', headers: presign.headers || { 'Content-Type': 'application/octet-stream' }, body: cipherBytes });
  } catch { throw new Error('加密附件上传失败（网络错误），请重试'); }
  if (!putResponse.ok) throw new Error(`加密附件上传失败（OSS ${putResponse.status}），请重试`);
  return { attachmentKey: presign.objectKey, attachmentNonce: b64(nonce), kind, name, size: cipherBytes.byteLength };
}
async function encryptFeedbackForThread(active, plaintext) {
  const { key } = await e2eeUnwrapThreadKey(active);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext));
  return { ciphertext: b64(cipher), nonce: b64(iv) };
}

async function openAdminE2eeModal() {
  let keys = []; let loadError = '';
  try { const data = await api('/admin/feedback/e2ee/keys'); keys = data.items || []; }
  catch (error) { loadError = error.message; }
  const ring = e2eeReadRing();
  const localIds = new Set(ring.map((item) => Number(item.id)));
  const activeKeys = keys.filter((item) => !item.revokedAt);
  const activeLocal = activeKeys.filter((item) => localIds.has(Number(item.id)));
  const rows = keys.length ? keys.map((item) => {
    const local = localIds.has(Number(item.id));
    return `<div class="e2ee-key-row${item.revokedAt ? ' revoked' : ''}" data-key-id="${esc(item.id)}" data-testid="e2ee-key-row"><div class="e2ee-key-main"><div class="e2ee-key-title"><b>#${esc(item.id)}</b><span class="e2ee-key-label">${esc(item.label || '管理员设备')}</span>${item.revokedAt ? '<span class="e2ee-key-tag revoked">已吊销</span>' : '<span class="e2ee-key-tag active">启用中</span>'}${local ? '<span class="e2ee-key-tag local">本机有私钥</span>' : ''}</div><div class="e2ee-key-meta">创建于 ${esc(formatDate(item.createdAt))}${item.revokedAt ? ` · 吊销于 ${esc(formatDate(item.revokedAt))}` : ''}</div></div>${item.revokedAt ? '' : `<button type="button" class="e2ee-key-revoke" data-action="e2ee-revoke-key" data-id="${esc(item.id)}">吊销</button>`}</div>`;
  }).join('') : '<div class="e2ee-keys-empty">尚未创建管理员密钥。生成后，客户端新建的加密反馈才会把会话密钥加密给管理员。</div>';
  const warnings = [];
  if (!keys.length) warnings.push('尚无管理员密钥：客户端暂时无法创建端到端加密反馈（会明确说明原因，由用户决定是否改用明文）。');
  else if (!activeLocal.length) warnings.push('当前浏览器没有启用中的管理员私钥：新的加密会话暂时无法发给此浏览器。点击「生成新密钥」即可；新密钥只对之后创建的会话生效，历史会话需要原私钥。');
  const modal = $('#modal'); if (modal.open) modal.close();
  openModal({
    title: '管理员加密密钥',
    subtitle: '端到端加密会话的管理员密钥（私钥只保存在当前浏览器）',
    submitText: '生成新密钥',
    testid: 'admin-e2ee-form',
    body: `<div class="e2ee-modal-note">🔐 管理员公钥会下发给客户端，用于加密每个加密会话的会话密钥；<b>私钥只保存在当前浏览器（localStorage），不会上传服务器</b>。吊销后该公钥不再下发给新会话，历史加密会话仍可用本机原私钥解密。请勿在公用电脑上生成密钥。</div>${loadError ? `<p class="e2ee-modal-error" data-testid="e2ee-keys-error">读取密钥列表失败：${esc(loadError)}</p>` : ''}${warnings.map((item) => `<p class="e2ee-modal-warn" data-testid="e2ee-keys-warning">⚠️ ${esc(item)}</p>`).join('')}<div class="e2ee-keys-head"><span>当前管理员密钥</span><span class="e2ee-keys-count">启用 ${activeKeys.length} · 共 ${keys.length}</span></div><div class="e2ee-key-list" data-testid="e2ee-key-list">${rows}</div><label class="field e2ee-label-field"><span>新密钥名称（可选）</span><input name="label" type="text" maxlength="80" placeholder="${esc(fbwNewKeyLabel())}" autocomplete="off"></label><p class="muted compact e2ee-modal-foot">生成后请保留本机浏览器数据：清除站点数据或使用无痕窗口会导致私钥丢失，历史加密消息将无法解密。</p>`,
    onSubmit: async (form) => {
      const label = String(form.get('label') || '').trim();
      const entry = await createAdminE2eeKey(label);
      toast(`已生成管理员密钥 #${entry.id}`);
      return () => { openAdminE2eeModal().catch((error) => toast(error.message, 'error')); };
    },
  });
  const fields = $('#modal-fields');
  if (fields) fields.addEventListener('click', async (event) => {
    const button = event.target.closest?.('[data-action="e2ee-revoke-key"]');
    if (!button) return;
    event.preventDefault();
    const id = Number(button.dataset.id);
    const confirmed = await confirmAction('吊销管理员密钥', `吊销后 #${id} 将不再收到新会话的密钥信封；历史加密会话仍可用本机原私钥解密。确定吊销？`, '确认吊销');
    if (!confirmed) return;
    button.disabled = true;
    try {
      await api(`/admin/feedback/e2ee/keys/${id}`, { method: 'DELETE' });
      const cleared = await fbwPurgeCacheForKey(id).catch(() => ({ texts: 0, attachments: 0 }));
      toast(`管理员密钥 #${id} 已吊销，已清除对应本地解密缓存（文本 ${cleared.texts} 条、附件 ${cleared.attachments} 个）`);
      modal.close();
      openAdminE2eeModal().catch((error) => toast(error.message, 'error'));
    } catch (error) { button.disabled = false; toast(error.message, 'error'); }
  });
}

async function init() {
  try { console.info('[myvpn-admin] build', document.querySelector('[data-testid="admin-build"]')?.textContent?.trim() || 'unknown'); } catch {}
  if (!state.accessToken || !state.refreshToken) { showLogin(); return; }
  try { const { user } = await api('/auth/me'); state.user = user; showShell(); }
  catch { if (!state.refreshToken) showLogin(); }
}

init();
