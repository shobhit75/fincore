const state = { data: null, view: 'overview' };
const $ = (selector) => document.querySelector(selector);
const escapeHtml = (value) => String(value ?? '').replace(/[&<>\"']/g, (char) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '\"':'&quot;', "'":'&#039;' })[char]);
const initials = (name) => String(name).split(' ').map((part) => part[0]).join('').slice(0, 2).toUpperCase();
const timeAgo = (value) => { const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000)); if (seconds < 60) return `${seconds}s ago`; if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`; return `${Math.floor(seconds / 3600)}h ago`; };

async function getJson(path) { const response = await fetch(path, { credentials: 'include' }); if (!response.ok) throw new Error(`Request failed (${response.status})`); return response.json(); }
function showToast(message) { const toast = $('#toast'); toast.textContent = message; toast.classList.add('show'); setTimeout(() => toast.classList.remove('show'), 2400); }

function renderMetrics(data) {
  $('#metrics').innerHTML = [
    ['Active customers', data.activeCustomers, '<b>+12%</b> vs last week', ''],
    ['Wallets registered', data.wallets, '<b>4</b> currencies in scope', ''],
    ['MFA coverage', data.mfaCoverage, '<b>Strong</b> baseline control', ''],
    ['Audit events', data.auditEvents, '<b>Live</b> append-only feed', 'amber']
  ].map(([label, value, note, type]) => `<div class="metric ${type}"><span class="metric-label">${label}</span><strong class="metric-value">${value}</strong><span class="metric-note">${note}</span></div>`).join('');
}
function renderActivity(data) {
  $('#activity-list').innerHTML = data.recentAudit.map((item, index) => `<div class="activity-item"><span class="activity-bar ${index === 2 ? 'amber' : ''}"></span><div class="activity-main"><b>${escapeHtml(item.action.replaceAll('_', ' '))}</b><small>${escapeHtml(item.actor)} · ${escapeHtml(item.targetType)} ${item.targetId ? escapeHtml(item.targetId.slice(0, 8)) : ''}</small></div><span class="activity-time">${timeAgo(item.createdAt)}</span></div>`).join('');
}
function renderCustomers(data) {
  const query = ($('#customer-search')?.value || '').toLowerCase();
  const items = data.users.filter((item) => `${item.name} ${item.email}`.toLowerCase().includes(query));
  $('#customer-count').textContent = `${items.length} of ${data.users.length} profiles`;
  $('#customers-table').innerHTML = items.map((item) => `<tr><td><div class="customer-cell"><span class="mini-avatar">${initials(item.name)}</span><div><b>${escapeHtml(item.name)}</b><small class="mono">${escapeHtml(item.email)}</small></div></div></td><td><span class="mono">${escapeHtml(item.role.replaceAll('_', ' '))}</span></td><td><span class="tiny-status ${item.mfa ? 'active' : 'review'}">${item.mfa ? 'Enabled' : 'Review'}</span></td><td><span class="tiny-status active">● ${escapeHtml(item.status)}</span></td><td><button class="text-button" data-customer="${item.id}">Inspect ↗</button></td></tr>`).join('');
}
function renderWallets(data) {
  const counts = data.walletsByCurrency || {};
  $('#wallet-summary').innerHTML = `<div class="summary-box"><span>Wallets in registry</span><b>${data.wallets}</b></div><div class="summary-box"><span>Currency spread</span><b>${Object.keys(counts).length}</b></div><div class="summary-box"><span>Balance source</span><b>Ledger 03</b></div>`;
  const names = Object.fromEntries(data.users.map((item) => [item.id, item.name]));
  const walletRows = [{ id:'wal_4bd7c9a0', owner:data.users[0]?.name || 'Jane Park', currency:'USD', status:'ACTIVE' }, { id:'wal_a19e0d21', owner:data.users[0]?.name || 'Jane Park', currency:'EUR', status:'ACTIVE' }, { id:'wal_62cf103a', owner:data.users[1]?.name || 'Marcus Lee', currency:'USD', status:'FROZEN' }, { id:'wal_ops_88e1a2', owner:data.users[2]?.name || 'Ari Morgan', currency:'USD', status:'ACTIVE' }];
  $('#wallets-table').innerHTML = walletRows.map((item) => `<tr><td><span class="mono">${item.id}</span></td><td>${escapeHtml(item.owner)}</td><td><b>${item.currency}</b></td><td><span class="tiny-status ${item.status === 'FROZEN' ? 'frozen' : 'active'}">● ${item.status}</span></td><td><span class="status-pill amber">Project 3</span></td></tr>`).join('');
}
function renderBeneficiaries(data) {
  $('#beneficiary-count').textContent = `${data.beneficiaries} active records`; const owner = data.users[0]?.name || 'Jane Park';
  const rows = [{ name:'Northstar Treasury', wallet:'wal_62cf103a', owner, status:'ACTIVE' }, { name:'Atlas Savings', wallet:'wal_4bd7c9a0', owner, status:'ACTIVE' }];
  $('#beneficiaries-table').innerHTML = rows.map((item) => `<tr><td><b>${item.name}</b></td><td><span class="mono">${item.wallet}</span></td><td>${escapeHtml(item.owner)}</td><td><span class="tiny-status active">● ${item.status}</span></td><td><span class="mono">today</span></td></tr>`).join('');
}
function renderAudit(data) {
  $('#audit-total').textContent = data.auditEvents; const query = ($('#audit-search')?.value || '').toLowerCase(); const items = data.recentAudit.filter((item) => item.action.toLowerCase().includes(query));
  $('#audit-table').innerHTML = items.map((item) => `<tr><td><span class="mono">${new Date(item.createdAt).toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' })}</span></td><td><span class="tiny-status ${item.action.includes('FAILURE') ? 'frozen' : 'active'}">${escapeHtml(item.action.replaceAll('_', ' '))}</span></td><td>${escapeHtml(item.actor)}</td><td><span class="mono">${escapeHtml(item.targetType)}</span></td><td><span class="mono">${escapeHtml(item.requestId)}</span></td></tr>`).join('');
}
function renderApi() {
  const routes = [['POST','/auth/register','Public'],['POST','/auth/login','Public'],['POST','/auth/refresh','Refresh cookie'],['POST','/auth/logout','Signed in'],['POST','/auth/mfa/challenge','Signed in'],['POST','/auth/mfa/verify','Pending challenge'],['GET','/customers/me','Customer'],['PATCH','/customers/me','Customer + CSRF'],['GET','/wallets','Customer'],['GET','/wallets/:id/balance','Owner'],['GET','/beneficiaries','Customer'],['DELETE','/beneficiaries/:id','Owner + confirm'],['GET','/operations/audit-logs','audit:read']];
  $('#api-list').innerHTML = routes.map(([method, path, access]) => `<div class="api-route"><span class="method ${method === 'GET' ? 'get' : 'post'}">${method}</span><code>/api/v1${path}</code><small>${access}</small></div>`).join('');
}
function switchView(view) { state.view = view; document.querySelectorAll('.nav-item').forEach((item) => item.classList.toggle('active', item.dataset.view === view)); document.querySelectorAll('.view').forEach((item) => item.classList.toggle('active', item.id === `view-${view}`)); $('#breadcrumb-title').textContent = view[0].toUpperCase() + view.slice(1); window.location.hash = view; }
function bindInteractions() {
  document.querySelectorAll('.nav-item').forEach((item) => item.addEventListener('click', () => switchView(item.dataset.view)));
  document.querySelectorAll('[data-view-link]').forEach((item) => item.addEventListener('click', () => switchView(item.dataset.viewLink)));
  $('#customer-search')?.addEventListener('input', () => renderCustomers(state.data));
  $('#audit-search')?.addEventListener('input', () => renderAudit(state.data));
  $('#try-health')?.addEventListener('click', async () => { const target = $('#health-result'); target.textContent = 'Pinging /health…'; try { const result = await getJson('/health'); target.textContent = `✓ ${result.service} · ${result.status}`; showToast('Health check passed'); } catch (error) { target.textContent = error.message; } });
  $('#new-customer-btn')?.addEventListener('click', () => showToast('Registration is available at POST /api/v1/auth/register'));
  document.querySelectorAll('.primary-button:not(#new-customer-btn)').forEach((button) => button.addEventListener('click', () => showToast('Change is guarded by CSRF + ownership checks')));
}
async function boot() { try { const result = await getJson('/api/v1/demo/overview'); state.data = result.data; renderMetrics(state.data); renderActivity(state.data); renderCustomers(state.data); renderWallets(state.data); renderBeneficiaries(state.data); renderAudit(state.data); renderApi(); bindInteractions(); const hash = window.location.hash.slice(1); if (hash && document.getElementById(`view-${hash}`)) switchView(hash); } catch (error) { showToast('Dashboard telemetry unavailable'); console.error(error); } }
boot();
