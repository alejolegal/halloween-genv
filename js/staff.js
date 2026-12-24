// =====================================================================
//  PANEL DE STAFF · aprobaciones, clientes y control de ingreso
// =====================================================================
import { CONFIG } from './config.js';
import { api, humanError } from './api.js';
import { $, $$, esc, money, onlyDigits, toast, formatDateTime, timeAgo, whatsappLink } from './common.js';

const CACHE_KEY = 'xmas_door_cache_v1';
const QUEUE_KEY = 'xmas_door_queue_v1';
const SALES_KEY = 'xmas_door_sales_queue_v1'; // ventas en puerta hechas sin internet
const PROFILE_KEY = 'xmas_staff_offline_profile_v1'; // para abrir el panel sin internet
const NET_TIMEOUT = 5000;
const isNetErr = (err) => /fetch|network|load failed|timeout|offline|internet/i.test(String(err?.message || err || ''));
// Wifi conectado pero sin internet: después de un fallo, los siguientes ingresos van directo al modo offline
let netDownUntil = 0;
const noNet = () => !navigator.onLine || Date.now() < netDownUntil || !!state.session?.offline;
const markNetDown = () => { netDownUntil = Date.now() + 60000; };
const withTimeout = (p, ms = NET_TIMEOUT) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

const state = {
  session: null,
  orders: [],
  tiers: [],
  lists: [],
  tab: 'door',
  justApproved: new Map(), // id -> order (para mostrar el botón de WhatsApp)
  scanner: null,
  lastScan: { code: '', at: 0 },
  online: navigator.onLine,
};

const isAdmin = () => state.session?.role === 'admin';
const tierName = (id) => state.tiers.find((t) => t.id === id)?.name
  || ({ 96: 'Lista', 97: 'Invitado', 98: 'Prueba', 99: 'Venta en puerta' }[id]) || `Tanda ${id}`;
const isConserTier = (id) => state.tiers.find((t) => t.id === id)?.kind === 'conser' || id === 10 || id === 11;
const listName = (o) => state.lists.find((l) => l.id === o.list_id)?.name || o.admin_note || 'Lista';
const effStatus = (o) => (o.status === 'pending' && new Date(o.expires_at) <= new Date() ? 'expired' : o.status);
const DOOR_TIER = 99;
const GUEST_TIER = 97;
const LIST_TIER = 96;
const INTERNAL_TIERS = [96, 97, 98, 99]; // lista, invitado, prueba, puerta: no son anticipadas
const DOOR_PAY = { efectivo: 'Efectivo', mercadopago: 'Mercado Pago', transferencia: 'Transferencia', cortesia: 'Invitado' };
const payLabel = (o) => (o.payment_method === 'door' ? `Puerta · ${DOOR_PAY[o.door_payment] || ''}`
  : o.payment_method === 'guest' ? 'Invitado'
    : o.payment_method === 'list' ? `Lista · ${listName(o)}`
    : o.payment_method === 'mercadopago' ? 'MP' : 'Transf.');
const STATUS_LABEL = { approved: 'Aprobada', pending: 'Pendiente', expired: 'Vencida', rejected: 'Rechazada', cancelled: 'Cancelada' };

// ---------------------------------------------------------------------
//  Sonido + vibración para la puerta
// ---------------------------------------------------------------------
let audioCtx;
function beep(kind) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const notes = kind === 'ok' ? [[880, 0], [1320, 0.09]] : kind === 'warn' ? [[520, 0], [520, 0.18]] : [[160, 0]];
    notes.forEach(([f, t]) => {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = kind === 'error' ? 'sawtooth' : 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0.25, audioCtx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + t + (kind === 'error' ? 0.45 : 0.15));
      o.connect(g).connect(audioCtx.destination);
      o.start(audioCtx.currentTime + t);
      o.stop(audioCtx.currentTime + t + 0.5);
    });
  } catch { /* noop */ }
  navigator.vibrate?.(kind === 'ok' ? 80 : [120, 80, 120]);
}

// ---------------------------------------------------------------------
//  Sesión
// ---------------------------------------------------------------------
async function init() {
  bindEvents();
  updateNet();
  registerSW();
  let netFail = !navigator.onLine;
  if (!netFail) {
    state.session = await withTimeout(api.getSession()).catch((err) => { netFail = isNetErr(err) || true; return null; });
  }
  if (state.session?.role) { saveProfile(state.session); return showApp(); }
  // Sin internet: se usa el último usuario que ingresó en esta compu
  const prof = loadProfile();
  // Sesión vencida + wifi sin internet: getSession devuelve vacío sin error -> comprobar conexión real
  if (!netFail && !state.session && prof) netFail = !(await reachable());
  if (netFail && prof) {
    state.session = { ...prof, offline: true };
    toast('Sin internet: usando los datos guardados en este equipo', 'info', 6000);
    return showApp();
  }
  showLogin(state.session && !state.session.role ? 'Tu usuario no tiene permisos de staff.'
    : netFail ? 'Sin internet. Para usar el panel sin conexión, primero hay que ingresar una vez con internet en este equipo.' : '');
}

async function reachable() {
  try {
    await withTimeout(fetch(`${CONFIG.supabaseUrl}/auth/v1/health`, { headers: { apikey: CONFIG.supabaseAnonKey }, cache: 'no-store' }), 4000);
    return true;
  } catch { return false; }
}

function saveProfile(s) {
  try { localStorage.setItem(PROFILE_KEY, JSON.stringify({ role: s.role, name: s.name, at: Date.now() })); } catch { /* noop */ }
}
function loadProfile() {
  try { return JSON.parse(localStorage.getItem(PROFILE_KEY)); } catch { return null; }
}

/** Se abrió sin internet: cuando vuelve la conexión, recupera la sesión real y sincroniza. */
async function tryResumeSession(loud = false) {
  const s = await withTimeout(api.getSession()).catch(() => null);
  if (s?.role) {
    state.session = s;
    saveProfile(s);
    netDownUntil = 0;
    try { unsubscribe = api.subscribe(debounce(refresh, 800)); } catch { /* noop */ }
    toast('☁️ Volvió internet: sincronizando…', 'info');
    await syncQueue();
    return true;
  }
  if (loud && s === null && navigator.onLine) {
    toast('Volvió internet. Si no sincroniza, cerrá sesión y volvé a ingresar.', 'info', 8000);
  }
  renderOffline();
  return false;
}

function registerSW() {
  if (!('serviceWorker' in navigator) || api.mode === 'demo') return;
  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('sw', err));
}

function showLogin(msg = '') {
  $('#view-app').hidden = true;
  $('#view-login').hidden = false;
  $('#login-error').textContent = msg;
  if (api.mode === 'demo') $('#login-error').textContent = 'Modo demo: cualquier email/clave. Usá "puerta@..." para ver el rol de puerta.';
}

async function onLogin(e) {
  e.preventDefault();
  const f = e.target;
  const btn = f.querySelector('button[type=submit]');
  btn.disabled = true;
  $('#login-error').textContent = '';
  try {
    state.session = await api.signIn(f.email.value.trim(), f.password.value);
    if (!state.session?.role) {
      await api.signOut();
      throw new Error('NO_AUTORIZADO');
    }
    saveProfile(state.session);
    f.reset();
    showApp();
  } catch (err) {
    $('#login-error').textContent = /Invalid login/i.test(err?.message) ? 'Email o contraseña incorrectos.' : humanError(err);
  } finally {
    btn.disabled = false;
  }
}

let unsubscribe = null;
let refreshTimer = null;
async function showApp() {
  $('#view-login').hidden = true;
  $('#view-app').hidden = false;
  $('#st-user').textContent = `${state.session.name} · ${isAdmin() ? 'Administrador' : 'Puerta'}`;
  $$('[data-admin]').forEach((el) => { el.hidden = !isAdmin(); });

  loadCache();
  renderAll();
  renderOffline();
  if (!state.session.offline) {
    await refresh();
    try { unsubscribe = api.subscribe(debounce(refresh, 800)); } catch { /* sin internet */ }
  }
  refreshTimer = setInterval(async () => {
    if (state.session?.offline) { if (navigator.onLine) await tryResumeSession(); return; }
    const ok = await refresh();
    if (ok && (getQueue().length || getSalesQueue().length)) syncQueue();
  }, 30000);
  syncQueue();
}

async function logout() {
  if ((getQueue().length || getSalesQueue().length)
    && !confirm('Hay ingresos o ventas sin sincronizar en este equipo. Si cerrás sesión se van a sincronizar recién cuando vuelvas a entrar. ¿Cerrar igual?')) return;
  try { localStorage.removeItem(PROFILE_KEY); } catch { /* noop */ }
  stopScanner();
  unsubscribe?.();
  clearInterval(refreshTimer);
  await api.signOut().catch(() => {});
  state.session = null;
  showLogin();
}

// ---------------------------------------------------------------------
//  Datos
// ---------------------------------------------------------------------
async function refresh() {
  if (!navigator.onLine || state.session?.offline) { renderOffline(); return false; }
  try {
    const [orders, tiers, lists] = await withTimeout(Promise.all([
      api.listOrders(), api.listTiers(), isAdmin() ? api.listLists().catch(() => []) : [],
    ]), 20000);
    // Los ingresos hechos sin internet que todavía no subieron se mantienen marcados
    const pending = new Map(getQueue().map((q) => [q.ticketId, q.at]));
    orders.forEach((o) => (o.tickets || []).forEach((t) => { if (!t.used_at && pending.has(t.id)) t.used_at = pending.get(t.id); }));
    state.orders = orders;
    state.tiers = tiers;
    state.lists = lists;
    state.cacheAt = Date.now();
    netDownUntil = 0;
    mergeLocalSales();
    saveCache();
    renderAll();
    renderOffline();
    return true;
  } catch (err) {
    console.warn('refresh', err);
    if (isNetErr(err)) markNetDown(); else netDownUntil = 0;
    renderOffline();
    return false;
  }
}

function saveCache() {
  try {
    const orders = state.orders.filter((o) => !o.local);
    localStorage.setItem(CACHE_KEY, JSON.stringify({ at: state.cacheAt || Date.now(), orders, tiers: state.tiers }));
  } catch { /* noop */ }
}
function loadCache() {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY));
    if (c) { state.orders = c.orders || []; state.tiers = c.tiers || []; state.cacheAt = c.at; }
  } catch { /* noop */ }
  mergeLocalSales();
}

// ---- Ventas en puerta sin internet: se guardan en el equipo y se suben al volver la conexión
const getSalesQueue = () => { try { return JSON.parse(localStorage.getItem(SALES_KEY)) || []; } catch { return []; } };
const setSalesQueue = (q) => { try { localStorage.setItem(SALES_KEY, JSON.stringify(q)); } catch { /* noop */ } };

function mergeLocalSales() {
  state.orders = state.orders.filter((o) => !o.local);
  const local = getSalesQueue().map((s) => ({
    id: s.id, local: true, code: 'SIN-SYNC', buyer_name: s.name, dni: s.dni, phone: '', email: '',
    quantity: 1, total: s.amount, subtotal: s.amount, payment_method: 'door', door_payment: s.payment,
    status: 'approved', created_at: s.at, approved_at: s.at, expires_at: s.at,
    tickets: [{ id: s.id, code: 'SIN-SYNC', tier_id: DOOR_TIER, price: s.amount, seq: 1, holder_name: s.name, holder_dni: s.dni, used_at: s.checkIn ? s.at : null }],
  }));
  state.orders = [...local, ...state.orders];
}

/** Cartel del modo sin internet en la pestaña Puerta. */
function renderOffline() {
  const box = $('#offline-box');
  if (!box) return;
  const pend = getQueue().length + getSalesQueue().length;
  const at = state.cacheAt ? new Date(state.cacheAt) : null;
  const when = at ? at.toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
  const online = !noNet();
  box.className = `offline-box ${online ? 'is-on' : 'is-off'}`;
  box.innerHTML = online
    ? `<b>✅ Listo para usar sin internet</b><span>Datos guardados en este equipo: ${when}${pend ? ` · <b>${pend}</b> para sincronizar` : ''}</span>
       <button class="btn btn-ghost btn-sm" type="button" id="offline-sync">Actualizar ahora</button>`
    : `<b>📴 Modo sin internet</b><span>Se controla con los datos guardados (${when}) · Los ingresos quedan guardados en este equipo${pend ? ` (<b>${pend}</b> pendientes)` : ''} y se suben solos cuando vuelva la conexión.</span>`;
}
const getQueue = () => { try { return JSON.parse(localStorage.getItem(QUEUE_KEY)) || []; } catch { return []; } };
const setQueue = (q) => { try { localStorage.setItem(QUEUE_KEY, JSON.stringify(q)); } catch { /* noop */ } };

function allTickets() {
  return state.orders.flatMap((o) => (o.tickets || []).map((t) => ({ ...t, order: o })));
}

function renderConser() {
  const box = $('#conser-list');
  if (!box) return;
  const all = allTickets().filter((t) => isConserTier(t.tier_id) && ['approved', 'pending'].includes(effStatus(t.order)));
  const ok = all.filter((t) => t.order.status === 'approved');
  $('#conser-sold').textContent = ok.length;
  $('#conser-in').textContent = ok.filter((t) => t.used_at).length;
  $('#conser-pend').textContent = all.length - ok.length;
  $('#count-conser').textContent = ok.filter((t) => !t.used_at).length;
  const q = ($('#conser-q').value || '').trim().toLowerCase();
  const list = all.filter((t) => !q || `${t.holder_name} ${t.holder_dni}`.toLowerCase().includes(q))
    .sort((a, b) => a.holder_name.localeCompare(b.holder_name, 'es'));
  box.innerHTML = list.map((t) => {
    const approved = t.order.status === 'approved';
    const entrada = allTickets().find((x) => x.holder_dni === t.holder_dni && !isConserTier(x.tier_id) && x.order.status === 'approved');
    return `
      <div class="door-card ${t.used_at ? 'used' : approved ? 'ok' : 'bad'} is-conser">
        <div>
          <b>🧊 ${esc(t.holder_name)}</b>
          <small>DNI ${esc(t.holder_dni)} · ${esc(tierName(t.tier_id).replace('Conservadora · ', ''))} · ${esc(payLabel(t.order))}</small>
          <small>${entrada ? `🎟️ Entrada ${entrada.used_at ? `✅ ingresó ${formatDateTime(entrada.used_at)}` : 'habilitada · sin ingresar'}` : '⚠️ Sin entrada habilitada'}</small>
        </div>
        ${!approved ? '<span class="tag tag-bad">Pendiente de pago</span>'
          : t.used_at ? `<span class="tag tag-used">Ingresó ${formatDateTime(t.used_at)}</span>`
            : `<button class="btn btn-primary btn-sm" data-checkin="${esc(t.id)}">Dar ingreso</button>`}
      </div>`;
  }).join('') || '<p class="muted">Todavía no hay conservadoras vendidas.</p>';
}

function renderAll() {
  renderDoorStats();
  renderRecent();
  renderConser();
  if (isAdmin()) {
    renderPending();
    renderOrders();
    renderGuests();
    renderLists();
    renderSummary();
  }
}

// ---------------------------------------------------------------------
//  Tabs
// ---------------------------------------------------------------------
function switchTab(tab) {
  state.tab = tab;
  $$('.st-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $$('.st-view').forEach((v) => { v.hidden = v.id !== `tab-${tab}`; });
  if (tab !== 'door') stopScanner();
}

// ---------------------------------------------------------------------
//  PUERTA
// ---------------------------------------------------------------------
function renderDoorStats() {
  const tickets = allTickets().filter((t) => t.order.status === 'approved' && !isConserTier(t.tier_id));
  $('#door-in').textContent = tickets.filter((t) => t.used_at).length;
  $('#door-total').textContent = tickets.length;
  $('#door-queue').textContent = getQueue().length + getSalesQueue().length;
}

function renderRecent() {
  const recent = allTickets().filter((t) => t.used_at).sort((a, b) => new Date(b.used_at) - new Date(a.used_at)).slice(0, 15);
  $('#door-recent').innerHTML = recent.length
    ? recent.map((t) => `<div class="row"><div><b>${esc(t.holder_name)}</b><small>DNI ${esc(t.holder_dni)} · ${esc(tierName(t.tier_id))}</small></div><small>${timeAgo(t.used_at)}</small></div>`).join('')
    : '<p class="muted">Todavía no ingresó nadie.</p>';
}

async function doCheckIn({ code, ticketId }) {
  if (String(ticketId || '').startsWith('local-')) return localSaleCheckIn(ticketId);
  if (noNet()) return offlineCheckIn({ code, ticketId });
  try {
    const res = await withTimeout(api.checkIn({ code, ticketId }));
    // reflejar en memoria para no esperar el refresh
    if (res.result === 'ok') {
      const t = allTickets().find((x) => x.id === res.ticket_id);
      if (t) {
        const real = t.order.tickets.find((x) => x.id === t.id);
        real.used_at = new Date().toISOString();
      }
      saveCache();
    }
    return res;
  } catch (err) {
    if (!isNetErr(err)) throw err;
    markNetDown();
    renderOffline();
    return offlineCheckIn({ code, ticketId });
  }
}

/** Ingreso de una venta en puerta hecha sin internet (todavía no existe en la base). */
function localSaleCheckIn(id) {
  const q = getSalesQueue();
  const s = q.find((x) => x.id === id);
  if (!s) return { result: 'not_found', offline: true };
  const base = { ticket_id: id, code: 'SIN-SYNC', holder_name: s.name, holder_dni: s.dni, tier: 'Puerta', offline: true };
  if (s.checkIn) return { ...base, result: 'used', used_at: s.at };
  s.checkIn = true;
  setSalesQueue(q);
  mergeLocalSales();
  return { ...base, result: 'ok' };
}

/** Sin internet: valida contra la copia local y deja el ingreso en cola. */
function offlineCheckIn({ code, ticketId }) {
  const c = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const t = allTickets().find((x) => (ticketId ? x.id === ticketId : x.code === c));
  if (!t) return { result: 'not_found', offline: true };
  const base = { ticket_id: t.id, code: t.code, holder_name: t.holder_name, holder_dni: t.holder_dni, tier: tierName(t.tier_id), offline: true };
  if (t.order.status !== 'approved') return { ...base, result: 'not_approved', status: effStatus(t.order) };
  const real = t.order.tickets.find((x) => x.id === t.id);
  if (real.used_at) return { ...base, result: 'used', used_at: real.used_at };
  real.used_at = new Date().toISOString();
  setQueue([...getQueue(), { ticketId: t.id, at: real.used_at }]);
  saveCache();
  renderOffline();
  return { ...base, result: 'ok' };
}

let syncing = false;
async function syncQueue() {
  if (syncing || !navigator.onLine || state.session?.offline) return;
  syncing = true;
  try {
    // 1) ventas en puerta hechas sin internet
    const sales = getSalesQueue();
    const restSales = [];
    let okSales = 0;
    for (const s of sales) {
      try {
        await withTimeout(api.doorSale({ name: s.name, dni: s.dni, payment: s.payment, amount: s.amount, checkIn: !!s.checkIn }), 10000);
        okSales += 1;
      } catch (err) {
        if (isNetErr(err)) restSales.push(s);
        else toast(`No se pudo subir la venta de ${s.name}: ${humanError(err)}`, 'error', 8000);
      }
    }
    setSalesQueue(restSales);
    // 2) ingresos marcados sin internet
    const q = getQueue();
    const rest = [];
    for (const item of q) {
      try { await withTimeout(api.checkIn({ ticketId: item.ticketId }), 10000); } catch (err) { if (isNetErr(err)) rest.push(item); }
    }
    setQueue(rest);
    const done = okSales + q.length - rest.length;
    if (done) toast(`☁️ Sincronizados ${done} movimientos hechos sin internet`, 'success');
  } finally {
    syncing = false;
  }
  await refresh();
  renderDoorStats();
}

/** Tickets del mismo DNI vinculados al escaneado: entrada <-> conservadora. */
function linkedTickets(res) {
  if (!res.holder_dni) return { entradas: [], conser: [] };
  const mine = allTickets().filter((t) => t.holder_dni === res.holder_dni && t.order.status === 'approved' && t.id !== res.ticket_id);
  return { entradas: mine.filter((t) => !isConserTier(t.tier_id)), conser: mine.filter((t) => isConserTier(t.tier_id)) };
}

function linkedHTML(res) {
  if (!['ok', 'used'].includes(res.result)) return '';
  const scannedIsConser = /^Conservadora/.test(res.tier || '');
  const { entradas, conser } = linkedTickets(res);
  if (scannedIsConser) {
    if (!entradas.length) return '<div class="scan-link bad">⚠️ <b>No tiene entrada habilitada</b> con este DNI</div>';
    return entradas.map((t) => `<div class="scan-link">🎟️ <b>Entrada</b> · ${esc(tierName(t.tier_id))} · ${t.used_at
      ? `ingresó ${formatDateTime(t.used_at)}` : `<span>sin ingresar</span> <button class="btn btn-sm" type="button" data-scan-checkin="${esc(t.id)}">Dar ingreso</button>`}</div>`).join('');
  }
  if (!conser.length) return '';
  return conser.map((t) => `<div class="scan-link conser">🧊 <b>Tiene CONSER</b> · ${esc(tierName(t.tier_id).replace('Conservadora · ', ''))} · ${t.used_at
    ? `ingresó ${formatDateTime(t.used_at)}` : `<span>sin ingresar</span> <button class="btn btn-sm" type="button" data-scan-checkin="${esc(t.id)}">Dar ingreso CONSER</button>`}</div>`).join('');
}

function showScanResult(res) {
  const el = $('#scan-result');
  const kind = res.result === 'ok' ? 'ok' : ['used', 'exists'].includes(res.result) ? 'warn' : 'error';
  const title = {
    ok: '✅ ADELANTE',
    used: '⚠️ YA INGRESÓ',
    not_found: '❌ QR NO VÁLIDO',
    not_approved: '⛔ NO HABILITADA',
    exists: 'ℹ️ YA TIENE ENTRADA',
  }[res.result] || '❌ ERROR';
  const detail = res.result === 'used'
    ? `Ingresó ${formatDateTime(res.used_at)}`
    : res.result === 'not_approved' ? `Orden ${STATUS_LABEL[res.status] || res.status}` : '';
  el.className = `scan-result is-${kind}`;
  el.innerHTML = `
    <div class="scan-card">
      <h2>${title}</h2>
      ${res.holder_name ? `<p class="scan-name">${esc(res.holder_name)}</p><p class="scan-dni">DNI <b>${esc(res.holder_dni)}</b></p>` : ''}
      ${res.tier ? `<p class="scan-tier">${esc(res.tier)}</p>` : ''}
      ${detail ? `<p class="scan-detail">${esc(detail)}</p>` : ''}
      ${res.result === 'ok' ? '<p class="scan-detail">Verificá que el DNI físico coincida</p>' : ''}
      ${res.offline ? '<p class="scan-detail">Modo sin conexión · se sincroniza luego</p>' : ''}
      ${linkedHTML(res)}
      <button class="btn btn-block btn-lg" type="button" data-scan-next>Siguiente</button>
    </div>`;
  el.hidden = false;
  beep(kind);
  renderDoorStats();
  renderRecent();
  clearTimeout(showScanResult.t);
  const hasLink = /data-scan-checkin/.test(el.innerHTML);
  showScanResult.t = setTimeout(hideScanResult, hasLink ? 12000 : kind === 'ok' ? 2500 : 6000);
}
function hideScanResult() {
  $('#scan-result').hidden = true;
  if (state.scanner) state.scanner.resume?.();
}

async function startScanner() {
  if (typeof window.Html5Qrcode === 'undefined') {
    toast('No se pudo cargar el lector de QR. Usá la búsqueda por DNI.', 'error');
    return;
  }
  $('#scanner-wrap').hidden = false;
  $('#btn-scan').hidden = true;
  state.scanner = new window.Html5Qrcode('qr-reader', { verbose: false });
  try {
    await state.scanner.start(
      { facingMode: 'environment' },
      { fps: 12, qrbox: (w, h) => { const s = Math.floor(Math.min(w, h) * 0.75); return { width: s, height: s }; } },
      onScan,
      () => {},
    );
  } catch (err) {
    console.error(err);
    toast('No pudimos abrir la cámara. Revisá los permisos del navegador.', 'error', 6000);
    stopScanner();
  }
}

async function onScan(text) {
  const code = String(text).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const now = Date.now();
  if (!$('#scan-result').hidden) return;
  if (code === state.lastScan.code && now - state.lastScan.at < 4000) return;
  state.lastScan = { code, at: now };
  try { state.scanner.pause(true); } catch { /* noop */ }
  try {
    showScanResult(await doCheckIn({ code }));
  } catch (err) {
    showScanResult({ result: 'error' });
    toast(humanError(err), 'error');
  }
}

function stopScanner() {
  const s = state.scanner;
  state.scanner = null;
  $('#scanner-wrap').hidden = true;
  $('#btn-scan').hidden = false;
  if (s) s.stop().then(() => s.clear()).catch(() => {});
}

function onDoorSearch(e) {
  e?.preventDefault();
  const raw = $('#door-form').q.value.trim();
  const q = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const digits = onlyDigits(raw);
  const out = $('#door-results');
  if (!q) { out.innerHTML = ''; return; }

  const matches = allTickets().filter((t) =>
    t.code === q || t.order.code.replace('-', '') === q || (digits.length >= 6 && (t.holder_dni === digits || t.order.dni === digits)));
  if (!matches.length) {
    out.innerHTML = `<div class="door-empty">❌ Sin entradas para <b>${esc(raw)}</b></div>`;
    beep('error');
    return;
  }
  // Agrupar por persona: primero la entrada y debajo su CONSER
  matches.sort((a, b) => (a.holder_dni === b.holder_dni
    ? Number(isConserTier(a.tier_id)) - Number(isConserTier(b.tier_id))
    : a.holder_name.localeCompare(b.holder_name, 'es')));
  const pendingIds = matches.filter((t) => t.order.status === 'approved' && !t.used_at).map((t) => t.id);
  out.innerHTML = `
    ${pendingIds.length > 1 ? `<button class="btn btn-primary btn-block" data-checkin-all="${pendingIds.join(',')}">Dar ingreso a todas (${pendingIds.length})</button>` : ''}
    ${matches.map((t) => {
      const st = effStatus(t.order);
      const ok = st === 'approved';
      return `
        <div class="door-card ${t.used_at ? 'used' : ok ? 'ok' : 'bad'} ${isConserTier(t.tier_id) ? 'is-conser' : ''}">
          <div>
            <b>${isConserTier(t.tier_id) ? '🧊 CONSER · ' : ''}${esc(t.holder_name)}</b>
            <small>DNI ${esc(t.holder_dni)} · ${esc(tierName(t.tier_id))} · ${esc(t.code)}</small>
            ${t.order.dni !== t.holder_dni ? `<small>Comprada por ${esc(t.order.buyer_name)} (${esc(t.order.dni)})</small>` : ''}
          </div>
          ${t.used_at ? `<span class="tag tag-used">Ingresó ${timeAgo(t.used_at)}</span>`
            : ok ? `<button class="btn btn-primary btn-sm" data-checkin="${esc(t.id)}">Dar ingreso</button>`
              : `<span class="tag tag-bad">${STATUS_LABEL[st]}</span>`}
        </div>`;
    }).join('')}`;
}

async function onDoorAction(e) {
  const one = e.target.closest('[data-checkin]');
  const all = e.target.closest('[data-checkin-all]');
  if (!one && !all) return;
  const ids = one ? [one.dataset.checkin] : all.dataset.checkinAll.split(',');
  e.target.disabled = true;
  let last;
  for (const id of ids) {
    try { last = await doCheckIn({ ticketId: id }); } catch (err) { toast(humanError(err), 'error'); }
  }
  if (last) {
    if (ids.length > 1 && last.result === 'ok') {
      beep('ok');
      toast(`✅ ${ids.length} ingresos registrados`, 'success');
    } else showScanResult(last);
  }
  onDoorSearch();
  renderDoorStats();
  renderRecent();
}

// ---------------------------------------------------------------------
//  LISTAS (precio especial: egresados, promos, grupos)
// ---------------------------------------------------------------------
/** Una persona por línea: "Nombre Apellido, DNI, WhatsApp" (coma, punto y coma o tab). */
function parsePeople(text) {
  return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
    let parts = line.split(/[;,\t]/).map((p) => p.trim()).filter(Boolean);
    if (parts.length === 1) {
      const m = line.match(/^(.*?)[\s-]+(\d[\d.\s]{6,11}\d)(?:\s+(\+?\d[\d\s-]{7,}))?$/);
      parts = m ? [m[1], m[2], m[3] || ''] : [line, ''];
    }
    return { name: parts[0] || '', dni: onlyDigits(parts[1]), phone: onlyDigits(parts[2]) };
  });
}

const LIST_RESULT = { ok: '✅ cargado', ya_tiene_entrada: '⚠️ ya tenía entrada', dni_invalido: '❌ DNI inválido', nombre_invalido: '❌ nombre inválido' };

function groupMessage(list, orders) {
  const base = CONFIG.siteUrl.replace(/\/$/, '');
  return `🎄 ${CONFIG.event.name} ${CONFIG.event.edition} · ${list.name}\n📅 ${CONFIG.event.dateLabel} · ${CONFIG.event.timeLabel} · ${CONFIG.event.venue}\n\n` +
    `Estas son las entradas del grupo (cada uno abre la suya con su DNI):\n\n` +
    orders.map((o) => `• ${o.buyer_name}: ${base}/?dni=${o.dni}`).join('\n') +
    `\n\nEntrada personal: presentar QR + DNI en la puerta. ¡Los esperamos!`;
}

function renderLists() {
  const box = $('#lists-box');
  if (!box) return;
  const open = new Set($$('#lists-box details[open]').map((d) => d.dataset.id));
  // Conservar lo que se está escribiendo/pegando si llega una actualización en vivo
  const drafts = Object.fromEntries($$('#lists-box form.list-add').map((f) => [f.dataset.list, {
    text: f.people.value, payment: f.payment.value, results: $('.list-results', f).innerHTML,
    focused: f.contains(document.activeElement),
  }]));
  box.innerHTML = state.lists.map((l) => {
    const orders = state.orders.filter((o) => o.list_id === l.id && o.status === 'approved');
    const inside = orders.filter((o) => o.tickets?.[0]?.used_at).length;
    return `
      <details class="order" data-id="${esc(l.id)}" ${open.has(l.id) ? 'open' : ''}>
        <summary>
          <div><b>${esc(l.name)}</b><small>${money(l.price)} por persona</small></div>
          <div class="order-side"><span class="pill pill-approved">${orders.length} persona${orders.length === 1 ? '' : 's'}</span>
            <small>${money(orders.reduce((a, o) => a + o.total, 0))} · ${inside} ingresaron</small></div>
        </summary>
        <form class="list-add" data-list="${esc(l.id)}">
          <label>Pegá las personas, una por línea: <b>Nombre Apellido, DNI, WhatsApp</b> (WhatsApp opcional)
            <textarea class="field" name="people" rows="5" placeholder="Juan Pérez, 40111222, 3794123456&#10;Ana Gómez, 40111333"></textarea></label>
          <div class="pay-chips">
            <label><input type="radio" name="payment" value="transferencia" checked><span>🏦 Transferencia</span></label>
            <label><input type="radio" name="payment" value="efectivo"><span>💵 Efectivo</span></label>
            <label><input type="radio" name="payment" value="mercadopago"><span>📱 Mercado Pago</span></label>
          </div>
          <button class="btn btn-primary btn-sm" type="submit">Cargar y habilitar</button>
          <div class="list-results"></div>
        </form>
        ${orders.length ? `<a class="btn btn-wsp btn-sm" target="_blank" rel="noopener" href="${esc(whatsappLink('', groupMessage(l, orders)))}">Mandar todas las entradas al grupo</a>` : ''}
        <ul class="order-tickets list-people">${orders.map((o) => `
          <li><b>${esc(o.buyer_name)}</b> · DNI ${esc(o.dni)} ${o.tickets?.[0]?.used_at ? '· ✅ ingresó' : ''}
            <a href="${esc(whatsappLink(o.phone, guestMessage(o.buyer_name, o.dni).replace('Tenés una invitación', 'Ya tenés tu entrada')))}" target="_blank" rel="noopener">WhatsApp</a>
            <button class="btn btn-link btn-sm" data-revoke-manual="${esc(o.id)}">anular</button></li>`).join('')}
        </ul>
      </details>`;
  }).join('') || '<p class="muted">Todavía no creaste listas.</p>';
  $$('#lists-box form.list-add').forEach((f) => {
    const d = drafts[f.dataset.list];
    if (!d) return;
    f.people.value = d.text;
    const radio = f.querySelector(`input[name=payment][value="${d.payment}"]`);
    if (radio) radio.checked = true;
    $('.list-results', f).innerHTML = d.results;
    if (d.focused) f.people.focus();
  });
}

async function onListCreate(e) {
  e.preventDefault();
  const f = e.target;
  const name = f.name.value.trim();
  const price = Math.round(Number(f.price.value));
  const err = $('#list-error');
  if (name.length < 3) return (err.textContent = 'Ponele un nombre a la lista.');
  if (!(price >= 0)) return (err.textContent = 'Ingresá un precio válido.');
  err.textContent = '';
  try {
    await api.createList({ name, price });
    f.reset();
    f.price.value = 7000;
    toast(`Lista "${name}" creada ✓`, 'success');
    await refresh();
  } catch (e2) {
    err.textContent = humanError(e2);
  }
}

async function onListAdd(e) {
  const f = e.target.closest('form.list-add');
  if (!f) return;
  e.preventDefault();
  const people = parsePeople(f.people.value);
  const out = $('.list-results', f);
  if (!people.length) { out.innerHTML = '<p class="form-error">Pegá al menos una persona.</p>'; return; }
  const btn = f.querySelector('button[type=submit]');
  btn.disabled = true;
  try {
    const res = await api.addToList({ listId: f.dataset.list, people, payment: f.payment.value });
    const ok = res.filter((r) => r.result === 'ok').length;
    out.innerHTML = `<p><b>${ok} de ${res.length} cargadas.</b></p><ul class="order-tickets">${res.map((r) =>
      `<li>${esc(r.name || '(sin nombre)')} · ${esc(r.dni || '-')} → ${LIST_RESULT[r.result] || esc(r.result)}</li>`).join('')}</ul>`;
    if (ok) {
      f.people.value = '';
      toast(`✅ ${ok} persona${ok > 1 ? 's' : ''} habilitada${ok > 1 ? 's' : ''}`, 'success');
      await refresh();
    }
  } catch (err) {
    out.innerHTML = `<p class="form-error">${esc(humanError(err))}</p>`;
  } finally {
    btn.disabled = false;
  }
}

async function onListAction(e) {
  const rv = e.target.closest('[data-revoke-manual]');
  if (!rv) return;
  e.preventDefault();
  const o = state.orders.find((x) => x.id === rv.dataset.revokeManual);
  if (!o || !confirm(`¿Anular la entrada de ${o.buyer_name}? Su QR deja de funcionar.`)) return;
  try {
    await api.revokeManual(o.id);
    toast('Entrada anulada', 'info');
    await refresh();
  } catch (err) {
    toast(humanError(err), 'error');
  }
}

// ---------------------------------------------------------------------
//  INVITACIONES (acuerdos comerciales): entrada habilitada, sin ingreso
// ---------------------------------------------------------------------
function guestMessage(name, dni) {
  const url = `${CONFIG.siteUrl.replace(/\/$/, '')}/?dni=${dni}`;
  return `Hola ${String(name).split(' ')[0]}! 🎄 Tenés una invitación para ${CONFIG.event.name} ${CONFIG.event.edition} ${CONFIG.event.year}.\n\n` +
    `📅 ${CONFIG.event.dateLabel} · ${CONFIG.event.timeLabel}\n📍 ${CONFIG.event.venue} · ${CONFIG.event.city}\n\n` +
    `Tu entrada con QR: ${url}\n\nPresentala junto a tu DNI en la puerta. ¡Te esperamos!`;
}

function renderGuests() {
  const q = ($('#guests-q')?.value || '').trim().toLowerCase();
  const all = state.orders.filter((o) => o.payment_method === 'guest' && o.status === 'approved');
  const list = all.filter((o) => !q || [o.buyer_name, o.dni, o.admin_note].join(' ').toLowerCase().includes(q));
  $('#guests-count').textContent = `${all.length} ${all.length === 1 ? 'invitación activa' : 'invitaciones activas'} · ${all.filter((o) => o.tickets?.[0]?.used_at).length} ya ingresaron`;
  $('#guests-list').innerHTML = list.map((o) => {
    const t = o.tickets?.[0] || {};
    return `
      <div class="order">
        <div class="order-head">
          <b>${esc(o.buyer_name)}</b>
          ${t.used_at ? `<span class="pill pill-approved">Ingresó ${formatDateTime(t.used_at)}</span>` : '<span class="pill pill-pending">Sin ingresar</span>'}
        </div>
        <small class="muted">DNI ${esc(o.dni)}${o.phone ? ` · 📱 ${esc(o.phone)}` : ''}${o.admin_note ? ` · ${esc(o.admin_note)}` : ''} · <code>${esc(t.code || '')}</code></small>
        <div class="order-actions">
          <a class="btn btn-wsp btn-sm" target="_blank" rel="noopener" href="${esc(whatsappLink(o.phone, guestMessage(o.buyer_name, o.dni)))}">Enviar por WhatsApp</a>
          <button class="btn btn-ghost btn-sm" data-revoke="${esc(o.id)}">Anular</button>
        </div>
      </div>`;
  }).join('') || '<p class="muted">Todavía no hay invitaciones.</p>';
}

async function onGuestSubmit(e) {
  e.preventDefault();
  const f = e.target;
  const name = f.name.value.trim();
  const dni = onlyDigits(f.dni.value);
  const phone = onlyDigits(f.phone.value);
  const note = f.note.value.trim();
  const err = $('#guest-error');
  if (name.length < 3) return (err.textContent = 'Ingresá nombre y apellido.');
  if (!/^\d{7,9}$/.test(dni)) return (err.textContent = 'El DNI debe tener entre 7 y 9 números.');
  if (phone && !/^\d{8,15}$/.test(phone)) return (err.textContent = 'Revisá el WhatsApp (solo números, con característica).');
  const btn = f.querySelector('button[type=submit]');
  btn.disabled = true;
  err.textContent = '';
  try {
    await api.createGuest({ name, dni, phone, note });
    f.reset();
    const box = $('#guest-created');
    box.hidden = false;
    box.innerHTML = `
      <div class="order done">
        <div><b>✅ Invitación creada para ${esc(name)}</b><small>DNI ${esc(dni)}${note ? ` · ${esc(note)}` : ''}</small></div>
        <a class="btn btn-wsp btn-sm" target="_blank" rel="noopener" href="${esc(whatsappLink(phone, guestMessage(name, dni)))}">Enviar por WhatsApp</a>
      </div>`;
    toast('Invitación creada ✓', 'success');
    await refresh();
  } catch (e2) {
    err.textContent = humanError(e2);
  } finally {
    btn.disabled = false;
  }
}

async function onGuestAction(e) {
  const rv = e.target.closest('[data-revoke]');
  if (!rv) return;
  const o = state.orders.find((x) => x.id === rv.dataset.revoke);
  if (!o || !confirm(`¿Anular la invitación de ${o.buyer_name}? Su QR deja de funcionar.`)) return;
  rv.disabled = true;
  try {
    await api.revokeGuest(o.id);
    toast('Invitación anulada', 'info');
    await refresh();
  } catch (err) {
    toast(humanError(err), 'error');
    rv.disabled = false;
  }
}

// ---------------------------------------------------------------------
//  VENTA EN PUERTA
// ---------------------------------------------------------------------
async function openDoorSale() {
  stopScanner();
  const f = $('#door-sale-form');
  f.reset();
  $('#door-sale-error').textContent = '';
  f.hidden = false;
  try {
    const s = await api.getSettings();
    f.amount.value = Number(s?.door_price || 0) || '';
  } catch { /* noop */ }
  f.name.focus();
}

function closeDoorSale() {
  $('#door-sale-form').hidden = true;
}

async function onDoorSale(e) {
  e.preventDefault();
  const f = e.target;
  const name = f.name.value.trim();
  const dni = onlyDigits(f.dni.value);
  const payment = f.payment.value;
  const amount = payment === 'cortesia' ? 0 : Math.round(Number(f.amount.value));
  const err = $('#door-sale-error');
  if (name.length < 3) return (err.textContent = 'Ingresá nombre y apellido.');
  if (!/^\d{7,9}$/.test(dni)) return (err.textContent = 'El DNI debe tener entre 7 y 9 números.');
  if (payment !== 'cortesia' && !(amount > 0)) return (err.textContent = 'Ingresá el monto cobrado.');
  const btn = f.querySelector('button[type=submit]');
  btn.disabled = true;
  err.textContent = '';
  const offlineSale = () => {
    const dup = allTickets().find((t) => t.holder_dni === dni && !isConserTier(t.tier_id) && t.order.status === 'approved');
    if (dup) {
      showScanResult({ ticket_id: dup.id, holder_name: dup.holder_name, holder_dni: dup.holder_dni, tier: tierName(dup.tier_id), code: dup.code, result: dup.used_at ? 'used' : 'exists', used_at: dup.used_at, offline: true });
      err.textContent = `Este DNI ya tenía entrada (${tierName(dup.tier_id)}). No se cargó otra.`;
      return;
    }
    const at = new Date().toISOString();
    setSalesQueue([...getSalesQueue(), { id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, name, dni, payment, amount, checkIn: f.checkin.checked, at }]);
    mergeLocalSales();
    beep('ok');
    toast(`✅ ${name} registrado sin internet · ${DOOR_PAY[payment]}${amount ? ' ' + money(amount) : ''} · se sube al volver la conexión`, 'success', 6000);
    closeDoorSale();
    renderAll();
    renderOffline();
  };
  if (noNet()) { offlineSale(); btn.disabled = false; return; }
  try {
    const res = await withTimeout(api.doorSale({ name, dni, payment, amount, checkIn: f.checkin.checked }));
    if (res.result === 'exists') {
      showScanResult({ ...res, result: res.used_at ? 'used' : 'exists' });
      err.textContent = `Este DNI ya tenía entrada (${res.tier}). No se cargó otra.`;
      return;
    }
    beep('ok');
    toast(`✅ ${name} registrado · ${DOOR_PAY[payment]}${amount ? ' ' + money(amount) : ''}`, 'success');
    closeDoorSale();
    await refresh();
  } catch (e2) {
    if (isNetErr(e2)) { markNetDown(); offlineSale(); }
    else err.textContent = humanError(e2);
  } finally {
    btn.disabled = false;
  }
}

// ---------------------------------------------------------------------
//  PDF: lista completa de asistentes (todas las entradas habilitadas)
// ---------------------------------------------------------------------
const TYPE_ORDER = ['Regalo', 'Tanda 1', 'Tanda 2', 'Tanda 3', 'Puerta', 'Invitado'];

function ticketType(t, o) {
  if (o.payment_method === 'list') return `Lista · ${listName(o)}`.slice(0, 24);
  if (t.tier_id === GUEST_TIER || o.payment_method === 'guest') return 'Invitado';
  if (t.tier_id === DOOR_TIER) return o.door_payment === 'cortesia' ? 'Invitado' : 'Puerta';
  return tierName(t.tier_id).replace('Tanda Navideña de Regalo', 'Regalo');
}

function ticketPayment(o) {
  if (o.payment_method === 'mercadopago') return 'Mercado Pago';
  if (o.payment_method === 'transfer') return 'Transferencia';
  if (o.payment_method === 'guest') return o.admin_note ? `Invitado · ${o.admin_note}`.slice(0, 22) : 'Invitado';
  if (o.payment_method === 'list') return { transferencia: 'Transf. (lista)', efectivo: 'Efectivo (lista)', mercadopago: 'MP (lista)' }[o.door_payment] || 'Lista';
  return { efectivo: 'Efectivo (puerta)', mercadopago: 'MP (puerta)', transferencia: 'Transf. (puerta)', cortesia: 'Invitado' }[o.door_payment] || 'Puerta';
}

function exportFullPDF() {
  if (!window.jspdf) return toast('Cargando módulo PDF… probá de nuevo', 'info');
  const rows = state.orders
    .filter((o) => o.status === 'approved')
    .flatMap((o) => (o.tickets || []).filter((t) => t.tier_id !== 98).map((t) => ({
      name: t.holder_name, dni: t.holder_dni, type: ticketType(t, o), pay: ticketPayment(o),
      amount: t.price + (o.quantity === 1 ? (o.surcharge || 0) : 0),
      buyer: o.dni !== t.holder_dni ? o.buyer_name : '', phone: o.phone || '', order: o.code,
      inAt: t.used_at,
    })))
    .sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
  if (!rows.length) return toast('Todavía no hay entradas habilitadas', 'info');

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF('l', 'mm', 'a4'); // horizontal
  const W = 297;
  const X = { n: 10, name: 20, dni: 82, type: 104, pay: 124, amount: 156, buyer: 178, phone: 222, order: 246, inAt: 268 };
  const count = (k) => rows.filter((r) => r.type === k).length;
  const people = rows.filter((r) => !r.type.startsWith('Conservadora'));
  const inside = people.filter((r) => r.inAt).length;
  const total = rows.reduce((a, r) => a + r.amount, 0);
  const hhmm = (iso) => new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });

  // Encabezado
  doc.setFillColor(15, 42, 31); doc.rect(0, 0, W, 30, 'F');
  doc.setTextColor(245, 196, 81); doc.setFont('helvetica', 'bold'); doc.setFontSize(15);
  doc.text(`${CONFIG.event.name} ${CONFIG.event.edition} ${CONFIG.event.year} · Lista completa de asistentes`, 10, 12);
  doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
  doc.text(`${CONFIG.event.dateLabel} · ${CONFIG.event.venue} · ${CONFIG.event.city}   |   Emitido: ${new Date().toLocaleString('es-AR')}`, 10, 19);
  doc.text(`Total personas: ${people.length}   ·   Conservadoras: ${rows.length - people.length}   ·   Ingresaron: ${inside}   ·   ${TYPE_ORDER.map((k) => `${k}: ${count(k)}`).join('   ·   ')}   ·   Recaudado: ${money(total)}`, 10, 25);

  const header = (y) => {
    doc.setFillColor(232, 236, 233); doc.rect(8, y - 4.5, W - 16, 7, 'F');
    doc.setTextColor(20, 20, 20); doc.setFont('helvetica', 'bold'); doc.setFontSize(8);
    [['#', 'n'], ['TITULAR', 'name'], ['DNI', 'dni'], ['TIPO', 'type'], ['PAGO', 'pay'], ['MONTO', 'amount'],
      ['COMPRADO POR', 'buyer'], ['WHATSAPP', 'phone'], ['ORDEN', 'order'], ['INGRESO', 'inAt']]
      .forEach(([label, k]) => doc.text(label, X[k], y));
    doc.setFont('helvetica', 'normal');
  };

  let y = 38;
  header(y); y += 7;
  rows.forEach((r, i) => {
    if (y > 200) {
      doc.addPage(); y = 14; header(y); y += 7;
    }
    if (i % 2 === 1) { doc.setFillColor(246, 248, 247); doc.rect(8, y - 4, W - 16, 6, 'F'); }
    doc.setTextColor(20, 20, 20);
    doc.text(String(i + 1), X.n, y);
    doc.text(r.name.slice(0, 34), X.name, y);
    doc.text(r.dni, X.dni, y);
    if (r.type === 'Invitado') doc.setTextColor(150, 90, 0);
    else if (r.type === 'Puerta') doc.setTextColor(170, 20, 50);
    doc.text(r.type, X.type, y);
    doc.setTextColor(20, 20, 20);
    doc.text(r.pay, X.pay, y);
    doc.text(r.amount ? money(r.amount) : '-', X.amount, y);
    doc.text(r.buyer.slice(0, 24), X.buyer, y);
    doc.text(r.phone, X.phone, y);
    doc.text(r.order, X.order, y);
    if (r.inAt) { doc.setTextColor(21, 128, 61); doc.text(`Sí ${hhmm(r.inAt)}`, X.inAt, y); }
    else { doc.setTextColor(150, 150, 150); doc.text('No', X.inAt, y); }
    y += 6;
  });

  // Números de página
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p); doc.setFontSize(7); doc.setTextColor(140, 140, 140);
    doc.text(`Página ${p} de ${pages}`, W - 30, 205);
  }
  doc.save(`Lista_completa_Navidad_${new Date().toISOString().slice(0, 10)}.pdf`);
}

function exportPDF() {
  if (!window.jspdf) return toast('Cargando módulo PDF… probá de nuevo', 'info');
  const rows = allTickets().filter((t) => t.order.status === 'approved')
    .sort((a, b) => a.holder_name.localeCompare(b.holder_name, 'es'));
  if (!rows.length) return toast('No hay entradas aprobadas', 'info');
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF('p', 'mm', 'a4');
  const header = (y) => {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8);
    ['#', 'TITULAR', 'DNI', 'TANDA', 'CÓDIGO', 'OK'].forEach((h, i) => doc.text(h, [14, 22, 92, 118, 152, 188][i], y));
    doc.line(14, y + 2, 196, y + 2);
    doc.setFont('helvetica', 'normal');
  };
  doc.setFont('helvetica', 'bold'); doc.setFontSize(13);
  doc.text(`${CONFIG.event.name} ${CONFIG.event.edition} ${CONFIG.event.year} · Control de ingreso`, 14, 15);
  doc.setFontSize(9); doc.setFont('helvetica', 'normal');
  doc.text(`${rows.length} entradas · emitido ${new Date().toLocaleString('es-AR')}`, 14, 21);
  let y = 30;
  header(y); y += 7;
  rows.forEach((t, i) => {
    if (y > 285) { doc.addPage(); y = 15; header(y); y += 7; }
    doc.text(String(i + 1), 14, y);
    doc.text(t.holder_name.slice(0, 34), 22, y);
    doc.text(t.holder_dni, 92, y);
    doc.text(tierName(t.tier_id).replace('Tanda Navideña de Regalo', 'Regalo'), 118, y);
    doc.text(t.code, 152, y);
    doc.rect(188, y - 3.5, 4, 4);
    if (t.used_at) doc.text('x', 189, y - 0.3);
    y += 6;
  });
  doc.save(`Puerta_Navidad_${new Date().toISOString().slice(0, 10)}.pdf`);
}

// ---------------------------------------------------------------------
//  TRANSFERENCIAS PENDIENTES
// ---------------------------------------------------------------------
function orderTicketsHTML(o) {
  return (o.tickets || []).map((t) => `<li>${esc(t.holder_name)} · DNI ${esc(t.holder_dni)} · ${esc(tierName(t.tier_id))} ${money(t.price)}</li>`).join('');
}

const isConserOrder = (o) => (o.tickets || []).some((t) => isConserTier(t.tier_id));
const conserTag = (o) => (isConserOrder(o) ? '<span class="tag-conser">🧊 CONSER</span> ' : '');

function approvalMessage(o) {
  const url = `${CONFIG.siteUrl.replace(/\/$/, '')}/?dni=${o.dni}`;
  if (isConserOrder(o)) {
    return `Hola ${o.buyer_name.split(' ')[0]}! 🧊 Tu pase de CONSERVADORA (CONSER) para ${CONFIG.event.name} ${CONFIG.event.edition} está HABILITADO.\n\n` +
      `Orden ${o.code}.\nTu pase con QR: ${url}\n\nRecordá: va junto con tu entrada (mismo DNI), conservadora de hasta ${CONFIG.conser?.maxLiters || 34} L y se respeta el reglamento. ¡Nos vemos!`;
  }
  return `Hola ${o.buyer_name.split(' ')[0]}! 🎄 Tu pago para ${CONFIG.event.name} ${CONFIG.event.edition} fue APROBADO.\n\n` +
    `Orden ${o.code} · ${o.quantity} entrada(s).\nTus entradas con QR: ${url}\n\nIngreso con DNI físico. ¡Nos vemos!`;
}

function renderPending() {
  const list = state.orders
    .filter((o) => o.payment_method === 'transfer' && (o.status === 'pending' || state.justApproved.has(o.id)))
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  $('#count-pending').textContent = list.filter((o) => o.status === 'pending').length;
  $('#pending-list').innerHTML = list.length ? list.map((o) => {
    const st = effStatus(o);
    if (state.justApproved.has(o.id) && o.status === 'approved') {
      return `<div class="order done ${isConserOrder(o) ? 'is-conser' : ''}"><div><b>✅ ${conserTag(o)}${esc(o.code)} aprobada</b><small>${esc(o.buyer_name)} · ${money(o.total)}</small></div>
        <a class="btn btn-wsp btn-sm" target="_blank" rel="noopener" href="${esc(whatsappLink(o.phone, approvalMessage(o)))}">Avisar por WhatsApp</a></div>`;
    }
    return `
      <div class="order ${st === 'expired' ? 'expired' : ''} ${isConserOrder(o) ? 'is-conser' : ''}">
        <div class="order-head">
          <b>${conserTag(o)}${esc(o.code)}</b>
          <b class="order-total">${money(o.total)}</b>
        </div>
        <p>${esc(o.buyer_name)} · DNI ${esc(o.dni)} · <a href="${esc(whatsappLink(o.phone, `Hola ${o.buyer_name}, te escribo por tu orden ${o.code} 🎄`))}" target="_blank" rel="noopener">${esc(o.phone)}</a></p>
        <ul class="order-tickets">${orderTicketsHTML(o)}</ul>
        <small class="muted">${formatDateTime(o.created_at)} · ${st === 'expired' ? '⚠️ reserva vencida (el cupo ya se liberó)' : `vence ${formatDateTime(o.expires_at)}`}</small>
        <div class="order-actions">
          <button class="btn btn-primary btn-sm" data-approve="${esc(o.id)}">Aprobar</button>
          <button class="btn btn-ghost btn-sm" data-reject="${esc(o.id)}">Rechazar</button>
        </div>
      </div>`;
  }).join('') : '<p class="muted">No hay transferencias pendientes 🎉</p>';
}

async function onPendingAction(e) {
  const ap = e.target.closest('[data-approve]');
  const rj = e.target.closest('[data-reject]');
  if (!ap && !rj) return;
  const id = (ap || rj).dataset.approve || (ap || rj).dataset.reject;
  const o = state.orders.find((x) => x.id === id);
  if (!o) return;
  if (ap && !confirm(`¿Aprobar ${o.code} de ${o.buyer_name} por ${money(o.total)}?\nVerificá que el dinero haya ingresado.`)) return;
  if (rj && !confirm(`¿Rechazar ${o.code}? Se liberan ${o.quantity} lugar(es).`)) return;
  (ap || rj).disabled = true;
  try {
    if (ap) {
      try {
        await api.approveOrder(id);
      } catch (err) {
        if (!/CUPO_EXCEDIDO|DNI_YA_APROBADO/.test(err?.message || '')) throw err;
        if (!confirm(`${humanError(err)}\n\n¿Aprobar igual? (por ejemplo, si ya cobraste esta orden)`)) {
          (ap || rj).disabled = false;
          return;
        }
        await api.approveOrder(id, true);
      }
      state.justApproved.set(id, true);
      toast('Orden aprobada ✓', 'success');
    } else {
      await api.rejectOrder(id);
      toast('Orden rechazada', 'info');
    }
    await refresh();
  } catch (err) {
    toast(humanError(err), 'error');
    (ap || rj).disabled = false;
  }
}

// ---------------------------------------------------------------------
//  CLIENTES / ÓRDENES
// ---------------------------------------------------------------------
function filteredOrders() {
  const q = $('#orders-q').value.trim().toLowerCase();
  const st = $('#orders-status').value;
  const m = $('#orders-method').value;
  return state.orders.filter((o) => {
    if (st && effStatus(o) !== st) return false;
    if (m && o.payment_method !== m) return false;
    if (!q) return true;
    const hay = [o.code, o.buyer_name, o.dni, o.phone, o.email, ...(o.tickets || []).flatMap((t) => [t.holder_name, t.holder_dni, t.code])]
      .join(' ').toLowerCase();
    return hay.includes(q);
  });
}

function renderOrders() {
  const list = filteredOrders();
  const customers = new Set(list.map((o) => o.dni)).size;
  $('#orders-count').textContent = `${list.length} órdenes · ${customers} clientes`;
  const open = new Set($$('#orders-list details[open]').map((d) => d.dataset.id));
  $('#orders-list').innerHTML = list.slice(0, 300).map((o) => {
    const st = effStatus(o);
    return `
      <details class="order ${isConserOrder(o) ? 'is-conser' : ''}" data-id="${esc(o.id)}" ${open.has(o.id) ? 'open' : ''}>
        <summary>
          <div><b>${conserTag(o)}${esc(o.buyer_name)}</b><small>${esc(o.code)} · DNI ${esc(o.dni)} · ${isConserOrder(o) ? 'conservadora' : `${o.quantity} entr.`}</small></div>
          <div class="order-side"><span class="pill pill-${st}">${STATUS_LABEL[st]}</span><small>${money(o.total)} · ${esc(payLabel(o))}</small></div>
        </summary>
        <p class="muted">📱 <a href="${esc(whatsappLink(o.phone, ''))}" target="_blank" rel="noopener">${esc(o.phone)}</a> · ✉️ ${esc(o.email)} · ${formatDateTime(o.created_at)}</p>
        ${o.surcharge ? `<p class="muted">Incluye recargo Mercado Pago: ${money(o.surcharge)}</p>` : ''}
        ${o.admin_note ? `<p class="note">${esc(o.admin_note)}</p>` : ''}
        <ul class="order-tickets">${(o.tickets || []).map((t) => `<li>${esc(t.holder_name)} · DNI ${esc(t.holder_dni)} · ${esc(tierName(t.tier_id))} · <code>${esc(t.code)}</code> ${t.used_at ? `· ✅ ingresó ${formatDateTime(t.used_at)} <button class="btn btn-link btn-sm" data-undo="${esc(t.id)}">deshacer</button>` : ''}</li>`).join('')}</ul>
        <div class="order-actions">
          ${o.status === 'pending' ? `<button class="btn btn-primary btn-sm" data-approve="${esc(o.id)}">Aprobar</button><button class="btn btn-ghost btn-sm" data-reject="${esc(o.id)}">Rechazar</button>` : ''}
          ${o.status === 'approved' ? `<a class="btn btn-wsp btn-sm" target="_blank" rel="noopener" href="${esc(whatsappLink(o.phone, approvalMessage(o)))}">${isConserOrder(o) ? 'Reenviar pase CONSER' : 'Reenviar entradas'}</a>` : ''}
        </div>
      </details>`;
  }).join('') || '<p class="muted">Sin resultados.</p>';
}

async function onOrdersAction(e) {
  const undo = e.target.closest('[data-undo]');
  if (undo) {
    e.preventDefault();
    if (!confirm('¿Deshacer el ingreso de esta entrada?')) return;
    try { await api.undoCheckIn(undo.dataset.undo); toast('Ingreso revertido', 'info'); await refresh(); } catch (err) { toast(humanError(err), 'error'); }
    return;
  }
  onPendingAction(e);
}

function exportCSV() {
  const head = ['orden', 'estado', 'pago', 'fecha', 'comprador', 'dni_comprador', 'whatsapp', 'email', 'total_orden',
    'codigo_entrada', 'tanda', 'precio', 'titular', 'dni_titular', 'ingreso'];
  const rows = filteredOrders().flatMap((o) => (o.tickets || []).map((t) => [
    o.code, STATUS_LABEL[effStatus(o)], payLabel(o), formatDateTime(o.created_at), o.buyer_name, o.dni, o.phone, o.email, o.total,
    t.code, tierName(t.tier_id), t.price, t.holder_name, t.holder_dni, t.used_at ? formatDateTime(t.used_at) : '',
  ]));
  const csv = [head, ...rows].map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `clientes_navidad_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------------------------------------------------------------------
//  RESUMEN
// ---------------------------------------------------------------------
async function renderSummary() {
  const approved = state.orders.filter((o) => o.status === 'approved');
  const pending = state.orders.filter((o) => effStatus(o) === 'pending');
  const allApproved = approved.flatMap((o) => o.tickets || []);
  const conserTickets = allApproved.filter((t) => isConserTier(t.tier_id));
  const tickets = allApproved.filter((t) => !isConserTier(t.tier_id)); // personas (sin conservadoras)
  const rev = (m) => approved.filter((o) => !m || o.payment_method === m).reduce((a, o) => a + o.total, 0);
  const door = approved.filter((o) => o.payment_method === 'door');
  const doorRev = (p) => door.filter((o) => o.door_payment === p).reduce((a, o) => a + o.total, 0);
  const presale = tickets.filter((t) => !INTERNAL_TIERS.includes(t.tier_id));
  const capacity = state.tiers.filter((t) => !INTERNAL_TIERS.includes(t.id) && !isConserTier(t.id)).reduce((a, t) => a + t.capacity, 0);
  const conserCap = state.tiers.filter((t) => isConserTier(t.id)).reduce((a, t) => a + t.capacity, 0);
  const conserRev = approved.filter((o) => (o.tickets || []).some((t) => isConserTier(t.tier_id))).reduce((a, o) => a + o.total, 0);
  const guests = approved.filter((o) => o.payment_method === 'guest' || (o.payment_method === 'door' && o.door_payment === 'cortesia'));
  const listOrders = approved.filter((o) => o.payment_method === 'list');

  $('#kpis').innerHTML = [
    ['Anticipadas vendidas', `${presale.length}<small>/${capacity}</small>`],
    ['Vendidas en puerta', door.filter((o) => o.door_payment !== 'cortesia').length],
    ['Total personas', tickets.length],
    ['Ingresaron', tickets.filter((t) => t.used_at).length],
    ['Pendientes de pago', pending.reduce((a, o) => a + o.quantity, 0)],
    ['Recaudado total', money(rev())],
    ['Online · Mercado Pago', money(rev('mercadopago'))],
    ['Online · Transferencias', money(rev('transfer'))],
    ['Puerta · Efectivo', money(doorRev('efectivo'))],
    ['Puerta · MP / Transf.', money(doorRev('mercadopago') + doorRev('transferencia'))],
    ['Invitados', guests.length],
    ['Por lista', `${listOrders.length}<small> · ${money(listOrders.reduce((a, o) => a + o.total, 0))}</small>`],
    ['Personas confirmadas', tickets.filter((t) => t.tier_id !== 98).length],
    ['Conservadoras', `${conserTickets.length}<small>/${conserCap} · ${money(conserRev)}</small>`],
    ['Clientes', new Set(approved.map((o) => o.dni)).size],
  ].map(([k, v]) => `<div class="kpi"><small>${k}</small><b>${v}</b></div>`).join('');

  $('#tier-table').innerHTML = `
    <div class="tt-row tt-head"><span>Tanda</span><span>Precio</span><span>Vend.</span><span>Pend.</span><span>Cupo</span></div>
    ${state.tiers.filter((t) => t.id !== 98).map((t) => {
      const sold = tickets.filter((x) => x.tier_id === t.id).length;
      const res = pending.flatMap((o) => o.tickets || []).filter((x) => x.tier_id === t.id).length;
      const pct = Math.min(100, Math.round((sold / Math.max(t.capacity, 1)) * 100)); // solo aprobadas
      if (INTERNAL_TIERS.includes(t.id)) {
        return `<div class="tt-row"><span>${esc(t.name)}</span><span>—</span><span>${sold}</span><span>—</span><span>—</span></div>`;
      }
      return `<div class="tt-row"><span>${esc(t.name)}</span><span>${money(t.price)}</span><span>${sold}</span><span>${res}</span><span>${t.capacity}</span>
        <div class="progress tt-bar"><span style="width:${pct}%"></span></div></div>`;
    }).join('')}`;

  try {
    const s = await api.getSettings();
    $('#sales-open').checked = !!s?.sales_open;
    if (document.activeElement !== $('#mp-fee')) $('#mp-fee').value = toMarkup(Number(s?.mp_fee_percent || 0));
    if (document.activeElement !== $('#door-price')) $('#door-price').value = Number(s?.door_price || 0);
    renderFeePreview();
  } catch { /* noop */ }
}

// En el panel se carga el recargo que paga el cliente (+10% = precio × 1,10).
// La base guarda el equivalente "hacia adentro" (precio ÷ (1 − p)), que da exactamente ese total.
const toMarkup = (p) => (p > 0 ? Math.round((1 / (1 - p / 100) - 1) * 1000) / 10 : 0);
const fromMarkup = (m) => (m > 0 ? Math.round((1 - 1 / (1 + m / 100)) * 10000) / 100 : 0);

function renderFeePreview() {
  const pct = fromMarkup(Number(String($('#mp-fee').value).replace(',', '.')) || 0);
  const sold = (id) => state.orders.filter((o) => o.status === 'approved').flatMap((o) => o.tickets || []).filter((t) => t.tier_id === id).length;
  const base = state.tiers.find((t) => sold(t.id) < t.capacity)?.price || state.tiers[0]?.price || 10000;
  const total = pct > 0 ? Math.ceil(base / (1 - pct / 100) / 10) * 10 : base;
  $('#mp-fee-preview').textContent = pct > 0
    ? `Ej.: entrada de ${money(base)} → el cliente paga ${money(total)} con Mercado Pago (+${money(total - base)}). Después de la comisión (7,61%) y la retención de IIBB Corrientes (2,5%) te quedan ≈ ${money(Math.round(total * (1 - 0.1011)))}.`
    : 'Sin recargo: el cliente paga el mismo precio y la comisión de Mercado Pago la absorbés vos.';
}

// ---------------------------------------------------------------------
//  Eventos
// ---------------------------------------------------------------------
function updateNet() {
  state.online = navigator.onLine;
  const el = $('#net-status');
  el.textContent = state.online ? '● En línea' : '● Sin conexión';
  el.className = `net ${state.online ? 'on' : 'off'}`;
}

function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

function bindEvents() {
  $('#login-form').addEventListener('submit', onLogin);
  $('#btn-logout').addEventListener('click', logout);
  $$('.st-tabs button').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));

  $('#btn-scan').addEventListener('click', startScanner);
  $('#btn-scan-stop').addEventListener('click', stopScanner);
  $('#scan-result').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-scan-checkin]');
    if (!b) return hideScanResult();
    b.disabled = true;
    try {
      const r = await doCheckIn({ ticketId: b.dataset.scanCheckin });
      showScanResult(r);
    } catch (err) {
      toast(humanError(err), 'error');
      b.disabled = false;
    }
  });
  $('#door-form').addEventListener('submit', onDoorSearch);
  $('#btn-door-sale').addEventListener('click', openDoorSale);
  $('#btn-door-sale-cancel').addEventListener('click', closeDoorSale);
  $('#door-sale-form').addEventListener('submit', onDoorSale);
  $('#door-sale-form').addEventListener('change', (e) => {
    if (e.target.name === 'payment') {
      const f = $('#door-sale-form');
      f.amount.disabled = f.payment.value === 'cortesia';
    }
  });
  $('#door-price-save').addEventListener('click', async () => {
    const v = Math.round(Number($('#door-price').value));
    if (!(v >= 0)) return toast('Ingresá un monto válido', 'error');
    try {
      await api.updateSettings({ door_price: v });
      toast(`Precio en puerta: ${money(v)}`, 'success');
    } catch (err) {
      toast(humanError(err), 'error');
    }
  });
  $('#door-results').addEventListener('click', onDoorAction);
  $('#conser-list').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-checkin]');
    if (!b) return;
    b.disabled = true;
    try { showScanResult(await doCheckIn({ ticketId: b.dataset.checkin })); } catch (err) { toast(humanError(err), 'error'); }
    renderConser();
  });
  $('#conser-q').addEventListener('input', debounce(renderConser, 150));
  $('#btn-pdf').addEventListener('click', exportPDF);

  $('#pending-list').addEventListener('click', onPendingAction);
  $('#orders-list').addEventListener('click', onOrdersAction);
  ['#orders-q', '#orders-status', '#orders-method'].forEach((s) => $(s).addEventListener('input', debounce(renderOrders, 200)));
  $('#btn-csv').addEventListener('click', exportCSV);
  $('#btn-full-pdf').addEventListener('click', exportFullPDF);
  $('#guest-form').addEventListener('submit', onGuestSubmit);
  $('#list-form').addEventListener('submit', onListCreate);
  $('#lists-box').addEventListener('submit', onListAdd);
  $('#lists-box').addEventListener('click', onListAction);
  $('#guests-list').addEventListener('click', onGuestAction);
  $('#guests-q').addEventListener('input', debounce(renderGuests, 200));

  $('#mp-fee').addEventListener('input', renderFeePreview);
  $('#mp-fee-save').addEventListener('click', async () => {
    const v = Number(String($('#mp-fee').value).replace(',', '.'));
    if (!(v >= 0 && v <= 40)) return toast('Ingresá un porcentaje entre 0 y 40', 'error');
    try {
      await api.updateSettings({ mp_fee_percent: fromMarkup(v) });
      toast(v ? `Recargo de Mercado Pago: ${v}%` : 'Mercado Pago sin recargo', 'success');
    } catch (err) {
      toast(humanError(err), 'error');
    }
  });

  $('#sales-open').addEventListener('change', async (e) => {
    try {
      await api.updateSettings({ sales_open: e.target.checked });
      toast(e.target.checked ? 'Venta abierta' : 'Venta pausada', 'success');
    } catch (err) {
      e.target.checked = !e.target.checked;
      toast(humanError(err), 'error');
    }
  });

  window.addEventListener('online', async () => {
    updateNet();
    if (state.session?.offline) { await tryResumeSession(true); return; }
    syncQueue();
  });
  window.addEventListener('offline', () => { updateNet(); renderOffline(); });
  document.addEventListener('click', (e) => { if (e.target.closest('#offline-sync')) syncQueue().then(() => toast('Datos actualizados', 'success')); });
}

init();
