// =====================================================================
//  WEB PÚBLICA · venta de anticipadas
// =====================================================================
import { CONFIG } from './config.js';
import { api, humanError } from './api.js';
import {
  $, $$, esc, money, onlyDigits, toast, copyText, openModal, closeModal,
  ticketCardHTML, renderQRCodes, downloadTicket, timeAgo,
} from './common.js';

const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const ORDER_KEY = 'xmas_last_order';

// Mensajes de bienvenida (se elige uno al azar en cada visita)
const WELCOME = [
  '✨ Después del brindis, hagamos historia una vez más. Esta vez vamos por todos los récords.',
];

const state = {
  status: null,       // respuesta de xmas_sales_status
  qty: 1,
  order: null,        // { code, dni, total, payment_method, expires_at }
  pollTimer: null,
};

// ---------------------------------------------------------------------
//  Textos del evento
// ---------------------------------------------------------------------
function fillEventTexts() {
  $$('[data-ev]').forEach((el) => {
    const v = CONFIG.event[el.dataset.ev];
    if (v) el.textContent = v;
  });
  const collab = CONFIG.event.collab;
  $('#footer-collab').innerHTML = collab.slice(0, -1).map((n) => `${esc(n)} × `).join('') +
    `<span id="staff-door">${esc(collab[collab.length - 1])}</span>`;

  // Acceso oculto al panel: 3 toques seguidos sobre "GEN V" en el pie de página
  let taps = 0;
  let tapTimer = null;
  $('#staff-door').addEventListener('click', () => {
    taps += 1;
    clearTimeout(tapTimer);
    if (taps >= 3) { taps = 0; location.href = 'staff.html'; return; }
    tapTimer = setTimeout(() => { taps = 0; }, 1200);
  });

  const links = [
    ['whatsappGroup', 'Comunidad de WhatsApp', 'Novedades y sorteos antes que nadie'],
    ['spotifyPlaylist', 'Playlist colaborativa', 'Sumá tus temas para la noche'],
    ['instagram', 'Instagram', 'Seguinos para no perderte nada'],
  ].filter(([k]) => CONFIG.links[k]);
  if (links.length) {
    const box = $('#community');
    box.hidden = false;
    box.innerHTML = links.map(([k, title, sub]) =>
      `<a class="community-link" href="${esc(CONFIG.links[k])}" target="_blank" rel="noopener"><b>${title}</b><small>${sub}</small><span>→</span></a>`).join('');
  }
}

// ---------------------------------------------------------------------
//  Cuenta regresiva
// ---------------------------------------------------------------------
function initCountdown() {
  const target = new Date(CONFIG.event.dateISO).getTime();
  const els = ['d', 'h', 'm', 's'].map((k) => $(`#cd-${k}`));
  const tick = () => {
    const diff = Math.max(0, target - Date.now());
    const parts = [
      Math.floor(diff / 86400000),
      Math.floor((diff % 86400000) / 3600000),
      Math.floor((diff % 3600000) / 60000),
      Math.floor((diff % 60000) / 1000),
    ];
    parts.forEach((v, i) => {
      const txt = String(v).padStart(2, '0');
      if (els[i].textContent !== txt) els[i].textContent = txt;
    });
  };
  tick();
  setInterval(tick, 1000);
}

// ---------------------------------------------------------------------
//  Nieve (canvas liviano) + luces navideñas
// ---------------------------------------------------------------------
function initSnow() {
  const canvas = $('#snow');
  const ctx = canvas.getContext('2d');
  let w, h, flakes;
  const MOBILE = window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 820;
  const count = () => Math.min(MOBILE ? 45 : 120, Math.round(window.innerWidth / (REDUCED_MOTION ? 30 : 10)));
  let lastW = 0;
  let running = false;
  const make = () => ({
    x: Math.random() * w, y: Math.random() * h,
    r: Math.random() * 2.2 + 0.6, s: Math.random() * 0.6 + 0.25,
    d: Math.random() * Math.PI * 2, o: Math.random() * 0.5 + 0.35,
  });
  function resize() {
    if (window.innerWidth === lastW && flakes) return; // ignorar cambios de alto (barra de Safari)
    lastW = window.innerWidth;
    const dpr = MOBILE ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
    w = window.innerWidth;
    h = Math.max(window.innerHeight, window.screen?.height || 0);
    canvas.width = w * dpr; canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    flakes = Array.from({ length: count() }, make);
  }
  function draw() {
    ctx.clearRect(0, 0, w, h);
    for (const f of flakes) {
      ctx.globalAlpha = f.o;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      if (!REDUCED_MOTION) {
        f.d += 0.01;
        f.y += f.s;
        f.x += Math.sin(f.d) * 0.35;
        if (f.y > h + 5) { f.y = -5; f.x = Math.random() * w; }
      }
    }
    if (!REDUCED_MOTION && !document.hidden) requestAnimationFrame(draw);
    else running = false;
  }
  const start = () => { if (!running && !REDUCED_MOTION) { running = true; requestAnimationFrame(draw); } };
  resize();
  window.addEventListener('resize', resize, { passive: true });
  document.addEventListener('visibilitychange', () => !document.hidden && start());
  if (REDUCED_MOTION) draw(); else start();

  const lights = $('.lights');
  const n = Math.min(28, Math.round(window.innerWidth / 42));
  lights.innerHTML = Array.from({ length: n }, (_, i) => `<i style="--i:${i}"></i>`).join('');
}

function initReveal() {
  const els = $$('.reveal');
  if (!('IntersectionObserver' in window) || REDUCED_MOTION) {
    els.forEach((el) => el.classList.add('in'));
    return;
  }
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      if (e.isIntersecting) {
        e.target.classList.add('in');
        io.unobserve(e.target);
      }
    });
  }, { threshold: 0.12 });
  els.forEach((el) => io.observe(el));
}

/** Pausa las animaciones de las secciones fuera de pantalla (ahorra memoria en celulares). */
function initOffscreenPause() {
  if (!('IntersectionObserver' in window)) return;
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => e.target.classList.toggle('offscreen', !e.isIntersecting));
  }, { rootMargin: '100px 0px' });
  $$('main > section, .marquee').forEach((el) => io.observe(el));
}

function celebrate() {
  if (REDUCED_MOTION || typeof window.confetti !== 'function') return;
  const colors = ['#e11d48', '#f5c451', '#ffffff', '#16a34a'];
  window.confetti({ particleCount: 140, spread: 80, origin: { y: 0.6 }, colors, zIndex: 9999 });
  setTimeout(() => window.confetti({ particleCount: 80, spread: 120, origin: { y: 0.4 }, colors, zIndex: 9999 }), 300);
}

// ---------------------------------------------------------------------
//  Estado de venta (tandas) + FOMO
// ---------------------------------------------------------------------
const currentTier = () => state.status?.tiers.find((t) => t.id === state.status.current_tier_id) || null;
const totalRemaining = () => state.status?.tiers.reduce((a, t) => a + t.remaining, 0) || 0;

async function loadStatus({ silent = false } = {}) {
  try {
    const prev = state.status;
    const next = await api.salesStatus();
    state.status = next;
    renderStatus();
    if (prev && silent) announceChanges(prev, next);
  } catch (err) {
    console.error(err);
    if (!state.status) {
      $('#live-tier').textContent = 'Venta online';
      $('#live-msg').textContent = humanError(err);
      $('#tiers').innerHTML = `<p class="empty">${esc(humanError(err))}</p>`;
    }
  }
}

function announceChanges(prev, next) {
  const prevTier = prev.tiers.find((t) => t.id === prev.current_tier_id);
  if (prev.current_tier_id !== next.current_tier_id && prevTier) {
    const nt = currentTier();
    toast(nt ? `🔥 ¡${prevTier.name} SOLD OUT! Arrancó ${nt.name} a ${money(nt.price)}` : '🔥 ¡SOLD OUT TOTAL!', 'hot', 7000);
    $$('.tier').forEach((el) => el.classList.add('flash'));
    return;
  }
  const delta = (next.confirmed_total ?? next.total_sold) - (prev.confirmed_total ?? prev.total_sold);
  const cur = currentTier();
  if (delta > 0 && cur) {
    toast(`🎟️ Se ${delta > 1 ? 'acaban de sumar' : 'acaba de sumar'} ${delta} persona${delta > 1 ? 's' : ''}. Quedan ${cur.remaining} en ${cur.name}`, 'hot');
  }
}

function renderStatus() {
  const s = state.status;
  const cur = currentTier();
  const soldOut = !cur;
  const closed = !s.sales_open;

  // Tarjeta en vivo
  const pct = cur ? Math.round(((cur.sold + cur.reserved) / Math.max(cur.capacity, 1)) * 100) : 100;
  $('#live-tier').textContent = soldOut ? 'SOLD OUT' : cur.name;
  $('#live-tier').classList.toggle('is-gift', cur?.sort === 0);
  const confirmed = (s.confirmed_total ?? s.total_sold) + (Number(CONFIG.records.extra) || 0);
  const showCount = confirmed >= CONFIG.records.showFrom;
  $('#live-sold-wrap').hidden = true; // el número se muestra una sola vez, en el contador del récord
  $('#live-sold').textContent = confirmed.toLocaleString('es-AR');
  renderRecord(confirmed);
  $('#live-progress').style.width = `${Math.max(pct, 4)}%`;
  let msg;
  if (closed) msg = 'La venta online está pausada en este momento.';
  else if (soldOut) msg = s.door_price ? `Se agotaron las anticipadas. Quedan entradas en puerta a ${money(s.door_price)}.` : 'Se agotaron todas las anticipadas. ¡Gracias!';
  else if (cur.remaining <= 10) msg = `🚨 Últimas ${cur.remaining} entradas de ${cur.name} a ${money(cur.price)}`;
  else msg = `Quedan ${cur.remaining} de ${cur.capacity} en ${cur.name} · después sube el precio`;
  // Movimiento de la semana (solo si el número suma)
  const week = s.joined_last_7d ?? 0;
  const weekEl = $('#live-week');
  weekEl.hidden = !(week >= CONFIG.records.weeklyFrom) || soldOut;
  if (!weekEl.hidden) weekEl.innerHTML = `📈 <b>+${week} personas</b> se sumaron esta semana`;
  $('#live-msg').textContent = msg;
  $('#live-card').classList.toggle('urgent', !!cur && cur.remaining <= 10);

  // CTA
  const cta = $('#hero-cta');
  cta.classList.toggle('disabled', soldOut || closed);
  $('#hero-cta-price').textContent = cur && !closed ? `· ${money(cur.price)}` : '';
  if (soldOut) cta.firstChild.textContent = 'Anticipadas agotadas ';
  $('#sticky-tier').textContent = cur ? `${cur.name} · quedan ${cur.remaining}` : 'Agotado';
  renderLastDays();
  $('#sticky-price').textContent = cur ? money(cur.price) : '—';
  $('#sticky-btn').disabled = soldOut || closed;

  // Aviso de precio en puerta
  const door = $('#door-note');
  door.hidden = !s.door_price;
  if (s.door_price) {
    door.innerHTML = `Solo hay <b>${s.total_capacity} anticipadas</b>. Después, la entrada se vende únicamente en puerta a <b>${money(s.door_price)}</b>.`;
  }

  // Tarjetas de tandas
  $('#tiers').innerHTML = s.tiers.map((t) => tierHTML(t, cur, closed)).join('') + extrasHTML();
  $('#invite-text').textContent = cur
    ? `Quedan ${cur.remaining} en ${cur.name} a ${money(cur.price)}. Pasales el link antes de que suba el precio.`
    : 'Pasales el link a tus amigos.';

  // Marquesina
  const bits = s.tiers.map((t) => {
    if (t.remaining === 0) return `${t.name} · SOLD OUT`;
    if (cur && t.id === cur.id) return `${t.name} · QUEDAN ${t.remaining}`;
    return `${t.name} · ${money(t.price)}`;
  });
  if (showCount) bits.push(`${confirmed} PERSONAS CONFIRMADAS`);
  bits.push(`${CONFIG.event.dateLabel.toUpperCase()} · ${CONFIG.event.venue.toUpperCase()}`);
  const line = bits.map((b) => `<span>${esc(b)}</span><i>✦</i>`).join('');
  $('#marquee-track').innerHTML = line + line;
}

/**
 * Un único número real (personas con entrada habilitada) contra dos récords
 * del evento anterior, en orden: anticipadas vendidas y asistencia total.
 */
let lastRecordValue = null;
function renderRecord(n) {
  const R = CONFIG.records;
  const box = $('#record');
  box.hidden = n < R.showFrom;
  if (box.hidden) return;
  const fmt = (v) => v.toLocaleString('es-AR');
  let goal;
  let title;
  let caption;
  if (n < R.presale) {
    goal = R.presale;
    title = `🔥 <b>${fmt(n)}</b> personas ya confirmadas`;
    caption = `En ${R.previousEvent} se vendieron ${fmt(R.presale)} anticipadas. Faltan <b>${fmt(R.presale - n)}</b> para superarlo.`;
  } else if (n < R.attendance) {
    goal = R.attendance;
    title = `🔥 <b>${fmt(n)}</b> personas confirmadas · ¡ya superamos las anticipadas de ${R.previousEvent}!`;
    caption = `Próximo récord: <b>${fmt(R.attendance)} personas</b>, la asistencia total de ${R.previousEvent}. Faltan <b>${fmt(R.attendance - n)}</b>.`;
  } else {
    goal = n;
    title = `🏆 ¡Nuevo récord! <b>${fmt(n)}</b> personas confirmadas`;
    caption = `Superamos las ${fmt(R.attendance)} personas de ${R.previousEvent}. Esta Navidad es historia.`;
  }
  $('#record-title').innerHTML = title;
  $('#record-caption').innerHTML = caption;
  $('#record-fill').style.width = `${Math.min(100, (n / goal) * 100)}%`;
  $('#record-goal').textContent = n >= R.attendance ? '🏆' : fmt(goal);
  box.classList.toggle('is-record', n >= R.attendance);
  if (lastRecordValue !== null && n > lastRecordValue) {
    box.classList.remove('bump');
    void box.offsetWidth;
    box.classList.add('bump');
  }
  lastRecordValue = n;
}

/** Mensaje al entrar: usa la escasez real (tanda agotada, cuántas quedan, próximo precio). */
function entryMessage() {
  const s = state.status;
  const cur = currentTier();
  if (!s || !cur) return WELCOME[0];
  const soldOut = s.tiers.filter((t) => t.sort < cur.sort && t.remaining === 0);
  const next = s.tiers.find((t) => t.sort > cur.sort);
  const after = next ? `antes de que suba a ${money(next.price)}` : `y después, solo en puerta${s.door_price ? ` a ${money(s.door_price)}` : ''}`;
  if (soldOut.length) {
    const last = soldOut[soldOut.length - 1];
    return `🔥 La ${last.name} se agotó. Quedan ${cur.remaining} en ${cur.name} ${after}.`;
  }
  if (cur.remaining <= 30) return `🔥 Quedan solo ${cur.remaining} en ${cur.name} ${after}.`;
  return WELCOME[0];
}

/** Días calendario (hora Argentina) que faltan para el evento. */
function daysToEvent() {
  const day = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(d);
  const a = new Date(day(new Date()));
  const b = new Date(day(new Date(CONFIG.event.dateISO)));
  return Math.round((b - a) / 86400000);
}

/** Modo "últimos días": aviso arriba de todo y en la barra fija de compra. */
function renderLastDays() {
  const s = state.status;
  const el = $('#lastdays');
  const R = CONFIG.records;
  const days = daysToEvent();
  const cur = currentTier();
  const active = !!cur && s?.sales_open && days >= 0 && days <= R.lastDaysFrom;
  el.hidden = !active;
  document.body.classList.toggle('last-days', active);
  document.body.classList.toggle('last-days-urgent', active && days <= R.urgentDays);
  if (!active) return;
  const door = s.door_price ? ` Después, solo en puerta a ${money(s.door_price)}.` : '';
  let text;
  if (days === 0) text = `🎄 <b>¡Es hoy!</b> Últimas anticipadas antes de la puerta.${door}`;
  else if (days === 1) text = `⏳ <b>¡Mañana es la fiesta!</b> Último día para conseguir tu anticipada.${door}`;
  else text = `⏳ <b>Quedan ${days} días</b> para conseguir tu anticipada.${door}`;
  el.innerHTML = `${text} <span>Comprar →</span>`;
  $('#sticky-tier').textContent = days <= 1
    ? `¡Último día! · ${cur.name} · quedan ${cur.remaining}`
    : `Últimos ${days} días · ${cur.name} · quedan ${cur.remaining}`;
}

// ---------------------------------------------------------------------
//  Acceso por lista para grupos de 10+ (pedido por WhatsApp)
// ---------------------------------------------------------------------
function initGroups() {
  const G = CONFIG.groups;
  const card = $('#group-cta');
  if (!G?.enabled || !card) return;
  const open = Date.now() < new Date(G.deadlineISO).getTime();
  card.hidden = !open && !G.soldOut;
  if (G.soldOut) {
    card.classList.add('is-sold');
    card.innerHTML = `
      <div>
        <b>👥 Acceso por lista</b>
        <p>Se completaron todos los cupos para grupos. Todavía podés sacar tu anticipada acá abajo.</p>
      </div>
      <span class="stamp">SOLD OUT</span>`;
    return;
  }
  if (!open) return;
  $$('[data-group="min"]').forEach((el) => { el.textContent = G.minPeople; });
  $$('[data-group="deadline"]').forEach((el) => { el.textContent = G.deadlineLabel; });
  $('#group-form').qty.min = G.minPeople;
  $('#group-form').qty.placeholder = `Mínimo ${G.minPeople}`;

  document.addEventListener('click', (e) => {
    if (!e.target.closest('[data-group-open]')) return;
    $('#group-form').hidden = false;
    $('#group-done').hidden = true;
    $('#group-error').textContent = '';
    openModal('modal-group');
  });

  $('#group-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target;
    const name = f.name.value.trim();
    const phone = onlyDigits(f.phone.value);
    const group = f.group.value.trim();
    const qty = Math.round(Number(f.qty.value));
    const note = f.note.value.trim();
    const err = $('#group-error');
    if (name.length < 3) return (err.textContent = 'Ingresá tu nombre y apellido.');
    if (!/^\d{8,15}$/.test(phone)) return (err.textContent = 'Ingresá un WhatsApp válido.');
    if (group.length < 2) return (err.textContent = 'Poné un nombre para el grupo.');
    if (!(qty >= G.minPeople)) return (err.textContent = `El acceso por lista es para grupos de ${G.minPeople} o más.`);
    err.textContent = '';
    const ev = CONFIG.event;
    const text = `Hola! 👥 Quiero pedir *acceso por lista* para ${ev.name} ${ev.edition} (${ev.dateLabel} · ${ev.venue}).\n\n` +
      `• Grupo: ${group}\n• Cantidad: ${qty} personas\n• Organizador: ${name}\n• WhatsApp: ${phone}` +
      (note ? `\n• Comentario: ${note}` : '') + '\n\n¿Me pasás el precio y cómo pagar? 🎄';
    const url = `https://wa.me/${CONFIG.whatsappPhone}?text=${encodeURIComponent(text)}`;
    $('#group-wsp').href = url;
    f.hidden = true;
    $('#group-done').hidden = false;
    if (!window.open(url, '_blank', 'noopener')) location.href = url;
  });
}

/** Extras (ej. CONSER) que se anuncian junto a las tandas. */
function extrasHTML() {
  const list = state.status?.conser || [];
  if (list.length) {
    const cur = conserTier();
    const sold = list.filter((t) => t.remaining === 0);
    const next = cur && list.find((t) => t.sort > cur.sort);
    const pct = cur ? Math.round((cur.sold / Math.max(cur.capacity, 1)) * 100) : 100;
    return `
      <article class="tier is-extra is-conser-live reveal in ${cur ? 'is-current' : 'is-sold'}">
        ${cur ? '<span class="tier-live"><i></i> EN VENTA</span>' : ''}
        <span class="extra-tag">CONSER</span>
        <h3 class="tier-name">Pase Conservadora</h3>
        <p class="tier-sub">${cur ? esc(cur.name.replace('Conservadora · ', '')) : 'Agotado'}</p>
        ${cur ? sold.map((t) => `<p class="conser-soldout"><s>${esc(t.name.replace('Conservadora · ', ''))} · ${money(t.price)}</s> <b>SOLD OUT</b></p>`).join('') : ''}
        <p class="tier-price">${money(cur ? cur.price : list[list.length - 1].price)}</p>
        ${cur ? `
          <div class="progress"><span style="width:${Math.max(pct, 4)}%"></span></div>
          <span class="tier-state hot">🧊 Quedan ${cur.remaining} de ${cur.capacity}${next ? ` · después ${money(next.price)}` : ' · últimos cupos'}</span>
          <button class="btn btn-conser btn-block" type="button" data-buy-conser>Comprar CONSER</button>
          <small class="tier-save">Requisito: tener tu entrada · Hasta ${CONFIG.conser.maxLiters} L · Ingreso hasta las ${CONFIG.conser.cutoffLabel}</small>
          <button type="button" class="btn-rules" data-rules>📋 Ver reglamento</button>`
        : '<span class="tier-state">Se agotaron todos los pases</span><span class="stamp">SOLD OUT</span>'}
      </article>`;
  }
  return (CONFIG.extras || []).filter((x) => x.status === 'soon').map((x) => `
    <article class="tier is-extra reveal in">
      <span class="tier-soon">⏳ PRÓXIMAMENTE</span>
      <span class="extra-tag">${esc(x.tag)}</span>
      <h3 class="tier-name">${esc(x.name)}</h3>
      <p class="tier-sub">${esc(x.subtitle || '')}</p>
      <p class="tier-price extra-price">Muy pronto</p>
      <span class="tier-state">🔒 ${esc(x.note || 'Disponible próximamente')}</span>
    </article>`).join('');
}

/** "Invitá a tus amigos": comparte el link con un mensaje que genera urgencia. */
async function shareInvite(kind) {
  const cur = currentTier();
  const url = location.origin + location.pathname;
  const ev = CONFIG.event;
  const hook = kind === 'bought' ? '¡Ya tengo mi entrada! 🎟️' : '¿Vamos? 👀';
  const urgency = cur
    ? `Quedan ${cur.remaining} en ${cur.name} a ${money(cur.price)} y después sube.`
    : 'Las anticipadas vuelan.';
  const text = `🎄 ${hook} ${ev.name} ${ev.edition} · ${ev.dateLabel} ${ev.timeLabel} · ${ev.venue}.\n${urgency}\nSacá la tuya acá:`;
  if (navigator.share) {
    try {
      await navigator.share({ title: `${ev.name} · ${ev.brand}`, text, url });
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return; // el usuario cerró el menú de compartir
    }
  }
  window.open(`https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`, '_blank', 'noopener');
}

function tierHTML(t, cur, closed) {
  const isCur = cur && t.id === cur.id;
  const isSold = t.remaining === 0;
  const isNext = !isSold && !isCur;
  const isGift = t.sort === 0;
  const pct = Math.round(((t.sold + t.reserved) / Math.max(t.capacity, 1)) * 100);
  const save = isCur ? nextPriceDiff(t) : 0;

  let foot;
  const shownCap = CONFIG.soldOutDisplay?.[t.id] || t.capacity;
  if (isSold) foot = `<span class="tier-state">Agotada · ${shownCap}/${shownCap}</span>`;
  else if (isCur) {
    foot = `
      <div class="progress"><span style="width:${Math.max(pct, 4)}%"></span></div>
      <span class="tier-state hot">${t.remaining <= 10 ? '🚨 ' : '🔥 '}Quedan ${t.remaining} de ${t.capacity}</span>
      <button class="btn btn-primary btn-block" type="button" data-buy ${closed ? 'disabled' : ''}>Comprar ahora</button>
      ${save > 0 ? `<small class="tier-save">Ahorrás ${money(save)} vs. la próxima tanda</small>` : ''}`;
  } else foot = '<span class="tier-state">🔒 Se habilita al agotarse la anterior</span>';

  return `
    <article class="tier reveal in ${isCur ? 'is-current' : ''} ${isSold ? 'is-sold' : ''} ${isNext ? 'is-next' : ''} ${isGift ? 'is-gift' : ''}">
      ${isGift ? '<span class="tier-ribbon">🎁 Regalo</span>' : ''}
      ${isCur ? '<span class="tier-live"><i></i> EN VENTA</span>' : ''}
      <h3 class="tier-name">${esc(t.name)}</h3>
      <p class="tier-sub">${esc(t.subtitle || '')}</p>
      <p class="tier-price">${money(t.price)}</p>
      ${foot}
      ${isSold ? '<span class="stamp">SOLD OUT</span>' : ''}
    </article>`;
}

function nextPriceDiff(t) {
  const next = state.status.tiers.find((x) => x.sort > t.sort);
  return next ? next.price - t.price : 0;
}

/** Previsualiza cómo se reparten N entradas entre tandas (el servidor es la fuente de verdad). */
function allocate(qty) {
  const lines = [];
  let left = qty;
  for (const t of state.status.tiers) {
    if (left <= 0) break;
    const take = Math.min(t.remaining, left);
    if (take > 0) lines.push({ name: t.name, price: t.price, qty: take });
    left -= take;
  }
  return { lines, total: lines.reduce((a, l) => a + l.price * l.qty, 0), ok: left <= 0 };
}

// ---------------------------------------------------------------------
//  Flujo de compra
// ---------------------------------------------------------------------
function showStep(id) {
  $$('#modal-buy .step').forEach((s) => { s.hidden = s.id !== id; });
  $('#modal-buy .modal-box').scrollTop = 0;
}

// Modo de compra: 'entrada' (tandas) o 'conser' (pase de conservadora)
const conserTier = () => state.status?.conser?.find((t) => t.id === state.status.conser_current) || null;
const isConser = () => state.mode === 'conser';
function subtotal() { return isConser() ? (conserTier()?.price || 0) : allocate(state.qty).total; }

function setMode(mode) {
  state.mode = mode;
  const c = mode === 'conser';
  $('#qty-box').hidden = c;
  $('#attendees').hidden = c;
  $('#conser-accept').hidden = !c;
  $('#conser-rules-btn').hidden = !c;
  $('#buy-title').textContent = c ? 'Pase Conservadora 🧊' : 'Tus entradas';
  $('#step-form').querySelector('legend').textContent = c ? 'Tus datos (el DNI tiene que tener una entrada habilitada)' : 'Tus datos (titular de la compra)';
}

async function openConser() {
  if (!state.status) await loadStatus();
  if (!state.status?.sales_open || !conserTier()) {
    toast('No hay pases de conservadora disponibles en este momento', 'info');
    return;
  }
  setMode('conser');
  state.qty = 1;
  $('#form-error').textContent = '';
  renderSummary();
  showStep('step-form');
  openModal('modal-buy');
}

function maxQty() {
  return Math.max(1, Math.min(state.status?.max_per_order || 4, totalRemaining()));
}

async function openBuy() {
  if (!state.status) await loadStatus();
  if (!state.status || !currentTier() || !state.status.sales_open) {
    toast('No hay entradas disponibles en este momento', 'info');
    return;
  }

  // ¿Hay una compra pendiente guardada? Retomarla.
  const saved = getSavedOrder();
  if (saved) {
    try {
      const o = await api.orderStatus(saved.code, saved.dni);
      if (o && o.status === 'pending') {
        state.order = o;
        openModal('modal-buy');
        showWait(o);
        toast('Tenés una compra pendiente. Podés completarla o cancelarla.', 'info');
        return;
      }
      if (!o || o.status !== 'approved') clearSavedOrder();
    } catch { /* sin conexión: seguimos */ }
  }

  setMode('entrada');
  state.qty = Math.min(state.qty, maxQty());
  renderQty();
  $('#form-error').textContent = '';
  showStep('step-form');
  openModal('modal-buy');
}

function renderQty() {
  $('#qty-val').textContent = state.qty;
  $('#qty-minus').disabled = state.qty <= 1;
  $('#qty-plus').disabled = state.qty >= maxQty();
  renderAttendees();
  renderSummary();
}

function renderAttendees() {
  const box = $('#attendees');
  const prev = $$('input', box).reduce((acc, i) => ({ ...acc, [i.name]: i.value }), {});
  const selfGoes = $('#self-goes')?.checked ?? true;
  let html = `
    <label class="check"><input type="checkbox" id="self-goes" ${selfGoes ? 'checked' : ''}> Una de las entradas es para mí</label>`;
  const start = selfGoes ? 2 : 1;
  for (let i = start; i <= state.qty; i++) {
    html += `
      <fieldset class="fields attendee">
        <legend>Entrada ${i} · asistente</legend>
        <label>Nombre y apellido<input name="a${i}-name" required minlength="3" maxlength="80" value="${esc(prev[`a${i}-name`] || '')}"></label>
        <label>DNI<input name="a${i}-dni" inputmode="numeric" required maxlength="10" value="${esc(prev[`a${i}-dni`] || '')}" placeholder="Sin puntos"></label>
      </fieldset>`;
  }
  box.innerHTML = html;
  $('#self-goes').addEventListener('change', renderAttendees);
}

function renderSummary() {
  if (isConser()) {
    const t = conserTier();
    const next = state.status.conser.find((x) => x.sort > (t?.sort ?? 99));
    $('#buy-tier-label').textContent = t ? `${t.name} · ${money(t.price)} · quedan ${t.remaining}` : '';
    $('#buy-summary').innerHTML = `
      <div><span>1 × Pase Conservadora (${esc(t?.name.replace('Conservadora · ', '') || '')})</span><span>${money(t?.price)}</span></div>
      <div class="summary-total"><span>Total</span><b>${money(t?.price)}</b></div>
      ${next ? `<small>Quedan ${t.remaining}: después sube a ${money(next.price)}.</small>` : ''}`;
    $('#pay-rules').innerHTML = payRulesHTML(t?.price || 0);
    return;
  }
  const a = allocate(state.qty);
  const cur = currentTier();
  $('#buy-tier-label').textContent = cur ? `${cur.name} · ${money(cur.price)} c/u · quedan ${cur.remaining}` : '';
  $('#buy-summary').innerHTML = `
    ${a.lines.map((l) => `<div><span>${l.qty} × ${esc(l.name)}</span><span>${money(l.qty * l.price)}</span></div>`).join('')}
    <div class="summary-total"><span>Total</span><b>${money(a.total)}</b></div>
    ${a.lines.length > 1 ? '<small>Tu compra combina dos tandas porque la actual está por agotarse.</small>' : ''}`;
  $('#pay-rules').innerHTML = payRulesHTML(a.total);
}

/** Reglas de pago visibles ANTES de pagar: transferencia sin recargo, MP con comisión de la app. */
function payRulesHTML(subtotal) {
  const pct = mpMarkupPct();
  const mp = pct > 0
    ? `se suma una <b>comisión de Mercado Pago del ${pct.toLocaleString('es-AR')}%</b>: no es un cargo nuestro${state.qty === 1 ? ` (en esta compra: ${money(mpTotalFor(subtotal) - subtotal)})` : ''}.`
    : 'sin recargo.';
  return `
    <b>Antes de pagar</b>
    <p>🏦 <b>Transferencia (recomendada): sin recargo.</b> Tu entrada se habilita cuando validamos el comprobante; si lo mandás por WhatsApp apenas transferís, suele ser en minutos.</p>
    <p>📱 <b>Mercado Pago:</b> entrada al instante y de a <b>1 entrada por compra</b>; ${mp}</p>
    <p>💵 <b>Efectivo:</b> escribinos por WhatsApp y lo coordinamos.</p>`;
}

function collectForm() {
  const f = $('#step-form');
  const val = (n) => (f.elements[n]?.value || '').trim();
  const buyer = { name: val('name'), dni: onlyDigits(val('dni')), phone: onlyDigits(val('phone')), email: val('email') };
  const errors = [];
  if (buyer.name.length < 3) errors.push('Ingresá tu nombre y apellido.');
  if (!/^\d{7,9}$/.test(buyer.dni)) errors.push('Tu DNI debe tener entre 7 y 9 números.');
  if (!/^\d{8,15}$/.test(buyer.phone)) errors.push('Ingresá un WhatsApp válido.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(buyer.email)) errors.push('Ingresá un email válido.');

  const selfGoes = $('#self-goes').checked;
  const attendees = selfGoes ? [{ name: buyer.name, dni: buyer.dni }] : [];
  for (let i = selfGoes ? 2 : 1; i <= state.qty; i++) {
    const a = { name: val(`a${i}-name`), dni: onlyDigits(val(`a${i}-dni`)) };
    if (a.name.length < 3 || !/^\d{7,9}$/.test(a.dni)) errors.push(`Completá nombre y DNI válido de la entrada ${i}.`);
    attendees.push(a);
  }
  const dnis = attendees.map((a) => a.dni);
  if (new Set(dnis).size !== dnis.length) errors.push('Cada entrada debe tener un DNI distinto.');
  return { buyer, attendees, errors };
}

function collectConser() {
  const f = $('#step-form');
  const val = (n) => (f.elements[n]?.value || '').trim();
  const buyer = { name: val('name'), dni: onlyDigits(val('dni')), phone: onlyDigits(val('phone')), email: val('email') };
  const errors = [];
  if (buyer.name.length < 3) errors.push('Ingresá tu nombre y apellido.');
  if (!/^\d{7,9}$/.test(buyer.dni)) errors.push('Tu DNI debe tener entre 7 y 9 números.');
  if (!/^\d{8,15}$/.test(buyer.phone)) errors.push('Ingresá un WhatsApp válido.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(buyer.email)) errors.push('Ingresá un email válido.');
  if (!f.elements.accept.checked) errors.push('Tenés que aceptar el reglamento de conservadoras.');
  return { buyer, attendees: [{ name: buyer.name, dni: buyer.dni }], errors, accept: f.elements.accept.checked };
}

let pendingPurchase = null;

function onSubmitForm(e) {
  e.preventDefault();
  const data = isConser() ? collectConser() : collectForm();
  if (data.errors.length) {
    $('#form-error').textContent = data.errors[0];
    return;
  }
  $('#form-error').textContent = '';
  pendingPurchase = data;
  $('#pay-total').innerHTML = isConser()
    ? `Pase Conservadora · Total <b>${money(subtotal())}</b>`
    : `${state.qty} entrada${state.qty > 1 ? 's' : ''} · Total <b>${money(subtotal())}</b>`;
  $('#pay-error').textContent = '';
  updatePayOptions();
  showStep('step-pay');
}

/** Mercado Pago solo permite 1 entrada por compra. */
function updatePayOptions() {
  const mp = $('[data-method="mercadopago"]');
  const blocked = !isConser() && state.qty > 1;
  mp.disabled = blocked;
  mp.classList.toggle('is-blocked', blocked);
  const sub = subtotal();
  const mpTotal = mpTotalFor(sub);
  const fee = mpTotal > sub ? ` · <b class="mp-warn">${money(mpTotal)}</b> (incluye comisión de Mercado Pago: ${money(mpTotal - sub)})` : '';
  $('#mp-note').innerHTML = blocked
    ? `<b class="mp-warn">Con Mercado Pago se compra de a 1 entrada.</b> Para ${state.qty} entradas elegí transferencia, o volvé y comprá de a una.`
    : `Tarjeta, débito o dinero en cuenta · <em>entrada al instante</em>${fee}`;
  $('#tr-note').innerHTML = `CVU / alias · <b class="mp-warn">${money(sub)}</b> · <em>sin recargo</em> · se habilita al validar el comprobante`;
  const pctTag = mpMarkupPct();
  $('#mp-fee-tag').hidden = pctTag <= 0;
  $('#mp-fee-tag').textContent = `+${pctTag.toLocaleString('es-AR')}% comisión MP`;
  $('#cash-wsp').href = `https://wa.me/${CONFIG.whatsappPhone}?text=${encodeURIComponent(`Hola! Quiero comprar ${isConser() ? 'el pase de conservadora (CONSER)' : `${state.qty} entrada(s)`} para ${CONFIG.event.name} ${CONFIG.event.edition} y pagar en efectivo 💵`)}`;

  // Cartel: el recargo es la comisión de Mercado Pago, no un cargo del organizador
  const info = $('#mp-fee-info');
  const pct = mpMarkupPct();
  info.hidden = blocked || pct <= 0;
  if (!info.hidden) {
    info.innerHTML = `<b>ℹ️ ¿Por qué cuesta más con Mercado Pago?</b>
      Pagando con Mercado Pago se suma una <b>comisión de Mercado Pago del ${pct.toLocaleString('es-AR')}%</b>
      (${money(mpTotal - sub)} en tu compra): <b>no es un cargo del organizador</b>.
      Pagando por <b>transferencia</b> abonás ${money(sub)}, sin recargo.`;
  }
}

/** Mismo cálculo que la base: recargo para recibir el precio completo tras la comisión de MP. */
/** Recargo que ve el cliente, en % sobre el precio (la base guarda el % "hacia adentro"). */
function mpMarkupPct() {
  const p = Number(state.status?.mp_fee_percent || 0);
  return p > 0 ? Math.round((1 / (1 - p / 100) - 1) * 1000) / 10 : 0;
}

function mpTotalFor(subtotal) {
  const pct = Number(state.status?.mp_fee_percent || 0);
  if (pct <= 0) return subtotal;
  return Math.ceil(subtotal / (1 - pct / 100) / 10) * 10;
}

async function onChooseMethod(method, btn) {
  if (!pendingPurchase) return showStep('step-form');
  if (method === 'mercadopago' && pendingPurchase.attendees.length > 1) return updatePayOptions();
  $$('.pay-option').forEach((b) => { b.disabled = true; });
  btn.classList.add('loading');
  $('#pay-error').textContent = '';
  try {
    const res = isConser()
      ? await api.createConserOrder(pendingPurchase.buyer, method, pendingPurchase.accept)
      : await api.createOrder(pendingPurchase.buyer, pendingPurchase.attendees, method);
    state.order = { ...res, dni: pendingPurchase.buyer.dni, buyer_name: pendingPurchase.buyer.name, status: 'pending' };
    saveOrder({ code: res.code, dni: pendingPurchase.buyer.dni });
    loadStatus({ silent: false });

    if (method === 'mercadopago') {
      btn.querySelector('small').textContent = 'Abriendo Mercado Pago…';
      let url;
      try {
        url = await api.mpCreate(res.code, pendingPurchase.buyer.dni);
      } catch (mpErr) {
        // Si Mercado Pago falla, la orden se cancela para no dejarla colgada
        api.cancelOrder(res.code, pendingPurchase.buyer.dni).catch(() => {});
        clearSavedOrder();
        throw new Error('MP_NO_DISPONIBLE ' + (mpErr?.message || ''));
      }
      window.location.href = url;
      return;
    }
    showTransfer(state.order);
  } catch (err) {
    console.error(err);
    $('#pay-error').textContent = humanError(err);
    if (/DNI|NOMBRE|CANTIDAD|SIN_CUPO/.test(err?.message || '')) loadStatus();
  } finally {
    $$('.pay-option').forEach((b) => { b.disabled = false; b.classList.remove('loading'); });
    updatePayOptions();
  }
}

function showTransfer(o) {
  const t = CONFIG.transfer;
  const hours = Math.max(1, Math.round((new Date(o.expires_at) - Date.now()) / 3600000));
  $('#tr-hold').textContent = `${hours} hs`;
  $('#tr-code').textContent = o.code;
  $('#tr-total').textContent = money(o.total);
  $('#tr-alias').textContent = t.alias;
  $('#tr-cvu').textContent = t.cvu;
  $('#tr-holder').textContent = t.holder;
  $('#tr-bank').textContent = `${t.bank} · Cuenta ${t.account}`;
  const text = isConser()
    ? `🧊🧊 PASE CONSERVADORA (CONSER) 🧊🧊\nHola! Hice la transferencia de la CONSERVADORA para ${CONFIG.event.name} ${CONFIG.event.edition}\n\n` +
      `• Orden: ${o.code}\n• Titular: ${o.buyer_name}\n• DNI: ${o.dni}\n• Monto: ${money(o.total)}\n\nAdjunto el comprobante.`
    : `Hola! Hice la transferencia para ${CONFIG.event.name} ${CONFIG.event.edition} 🎄\n\n` +
      `• Orden: ${o.code}\n• Titular: ${o.buyer_name}\n• DNI: ${o.dni}\n• Entradas: ${o.quantity}\n• Monto: ${money(o.total)}\n\nAdjunto el comprobante.`;
  $('#tr-wsp').href = `https://wa.me/${CONFIG.whatsappPhone}?text=${encodeURIComponent(text)}`;
  showStep('step-transfer');
  startPolling(); // si el staff aprueba mientras está abierta, se muestran las entradas solas
}

function showWait(o) {
  const isMp = o.payment_method === 'mercadopago';
  $('#wait-title').textContent = isMp ? 'Confirmando tu pago' : 'Estamos validando tu transferencia';
  $('#wait-text').textContent = isMp
    ? 'Si ya pagaste, tu entrada aparece en segundos. Si no, podés completar el pago.'
    : 'Apenas validemos el comprobante tus entradas se habilitan acá y en "Mis entradas". Podés cerrar esta ventana.';
  $('#wait-code').textContent = o.code;
  const pay = $('#wait-pay');
  pay.hidden = !(isMp && o.mp_init_point);
  if (o.mp_init_point) pay.href = o.mp_init_point;
  showStep('step-wait');
  startPolling();
}

function startPolling() {
  stopPolling();
  state.pollTimer = setInterval(() => checkOrder(true), 6000);
}
function stopPolling() {
  clearInterval(state.pollTimer);
  state.pollTimer = null;
}

async function checkOrder(silent = false) {
  if (!state.order) return;
  try {
    const o = await api.orderStatus(state.order.code, state.order.dni);
    if (!o) return;
    state.order = o;
    if (o.status === 'approved') {
      stopPolling();
      showTickets(o);
      celebrate();
      loadStatus();
    } else if (['rejected', 'cancelled', 'expired'].includes(o.status)) {
      stopPolling();
      clearSavedOrder();
      const label = { rejected: 'rechazada', cancelled: 'cancelada', expired: 'vencida' }[o.status];
      $('#wait-title').textContent = `Tu reserva fue ${label}`;
      $('#wait-text').textContent = 'Los lugares se liberaron. Podés iniciar una nueva compra.';
      $('#wait-pay').hidden = true;
      $('#wait-cancel').hidden = true;
      $('#wait-check').textContent = 'Nueva compra';
      $('#wait-check').onclick = () => { $('#wait-check').onclick = null; resetWaitUI(); state.order = null; openBuy(); };
    } else if (!silent) {
      toast('Tu pago todavía está en revisión', 'info');
    }
  } catch (err) {
    if (!silent) toast(humanError(err), 'error');
  }
}

function resetWaitUI() {
  $('#wait-cancel').hidden = false;
  $('#wait-check').textContent = 'Actualizar estado';
}

async function cancelPending() {
  if (!state.order || !confirm('¿Cancelar la reserva? Se liberan los lugares.')) return;
  try {
    await api.cancelOrder(state.order.code, state.order.dni);
    stopPolling();
    clearSavedOrder();
    state.order = null;
    closeModal('modal-buy');
    toast('Reserva cancelada', 'info');
    loadStatus();
  } catch (err) {
    toast(humanError(err), 'error');
  }
}

function showTickets(o, box = $('#tickets-box')) {
  const tickets = (o.tickets || []).filter((t) => t.code);
  box.innerHTML = tickets.map((t) => `
    <div class="ticket-wrap">
      ${ticketCardHTML(t, o)}
      <button type="button" class="btn btn-ghost btn-block btn-sm" data-download="${esc(t.code)}" data-holder="${esc(t.holder_name)}">Descargar entrada</button>
    </div>`).join('');
  if (box.id === 'tickets-box') showStep('step-tickets');
  renderQRCodes(box);
}

// ---------------------------------------------------------------------
//  Retorno desde Mercado Pago (?orden=...&dni=...&payment_id=...)
// ---------------------------------------------------------------------
async function handleReturnFromMp() {
  const p = new URLSearchParams(location.search);
  const code = p.get('orden');
  const dni = onlyDigits(p.get('dni'));
  if (!code || !dni) return false;
  const paymentId = p.get('payment_id') || p.get('collection_id');
  const mpStatus = p.get('status') || p.get('collection_status');
  history.replaceState(null, '', location.pathname + (api.mode === 'demo' ? '?demo=1' : ''));

  state.order = { code, dni, payment_method: 'mercadopago' };
  saveOrder({ code, dni });
  openModal('modal-buy');
  showWait({ code, payment_method: 'mercadopago' });

  if (paymentId && paymentId !== 'null') {
    try { await api.mpVerify(code, dni, paymentId); } catch (e) { console.warn(e); }
  }
  await checkOrder(true);
  if (state.order?.status === 'pending' && mpStatus && /rejected|failure|null/.test(mpStatus)) {
    toast('El pago no se completó. Podés reintentarlo.', 'error', 6000);
  }
  return true;
}

// ---------------------------------------------------------------------
//  Mis entradas (consulta por DNI)
// ---------------------------------------------------------------------
async function onLookup(e) {
  e?.preventDefault();
  const dni = onlyDigits($('#lookup-form').elements.dni.value);
  const out = $('#lookup-out');
  if (!/^\d{7,9}$/.test(dni)) {
    out.innerHTML = '<p class="form-error">Ingresá un DNI válido (7 a 9 números).</p>';
    return;
  }
  out.innerHTML = '<p class="muted">Buscando…</p>';
  try {
    const orders = await api.lookup(dni);
    if (!orders.length) {
      out.innerHTML = `<p class="muted">No encontramos entradas para el DNI <b>${esc(dni)}</b>.</p>`;
      return;
    }
    out.innerHTML = orders.map((o) => {
      const head = `<div class="lk-head"><b>Orden ${esc(o.code)}</b><span class="pill pill-${esc(o.status)}">${statusLabel(o)}</span></div>`;
      if (o.status === 'approved') {
        return `<div class="lk-order">${head}<div class="tickets-box" data-order="${esc(o.code)}"></div></div>`;
      }
      const extra = o.status === 'pending'
        ? (o.payment_method === 'mercadopago' && o.mp_init_point
          ? `<a class="btn btn-primary btn-sm" href="${esc(o.mp_init_point)}">Completar pago</a>`
          : `<small class="muted">Esperando validación de la transferencia (${money(o.total)}).</small>`)
        : '<small class="muted">La reserva venció y los lugares se liberaron.</small>';
      return `<div class="lk-order">${head}<p class="muted">${o.tickets.length} entrada(s) · ${o.tickets.map((t) => esc(t.holder_name)).join(', ')}</p>${extra}</div>`;
    }).join('');
    orders.filter((o) => o.status === 'approved').forEach((o) => showTickets(o, $(`[data-order="${CSS.escape(o.code)}"]`, out)));
  } catch (err) {
    out.innerHTML = `<p class="form-error">${esc(humanError(err))}</p>`;
  }
}

function statusLabel(o) {
  return { approved: 'Habilitada', pending: 'Pendiente', expired: 'Vencida', rejected: 'Rechazada', cancelled: 'Cancelada' }[o.status] || o.status;
}

// ---------------------------------------------------------------------
//  Persistencia local de la última compra
// ---------------------------------------------------------------------
function saveOrder(ref) { try { localStorage.setItem(ORDER_KEY, JSON.stringify(ref)); } catch { /* noop */ } }
function getSavedOrder() { try { return JSON.parse(localStorage.getItem(ORDER_KEY)); } catch { return null; } }
function clearSavedOrder() { try { localStorage.removeItem(ORDER_KEY); } catch { /* noop */ } }

// ---------------------------------------------------------------------
//  Eventos
// ---------------------------------------------------------------------
function bindEvents() {
  $('#btn-my-tickets').addEventListener('click', () => {
    $('#lookup-out').innerHTML = '';
    const saved = getSavedOrder();
    if (saved?.dni) $('#lookup-form').elements.dni.value = saved.dni;
    openModal('modal-lookup');
    if (saved?.dni) onLookup();
  });
  $('#lookup-form').addEventListener('submit', onLookup);

  $('#hero-cta').addEventListener('click', (e) => {
    e.preventDefault();
    if ($('#hero-cta').classList.contains('disabled')) return;
    openBuy();
  });
  $('#sticky-btn').addEventListener('click', openBuy);
  $('#tiers').addEventListener('click', (e) => {
    if (e.target.closest('[data-buy]')) openBuy();
    if (e.target.closest('[data-buy-conser]')) openConser();
  });
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-rules]')) { e.preventDefault(); openModal('modal-rules'); }
  });

  $('#qty-minus').addEventListener('click', () => { state.qty = Math.max(1, state.qty - 1); renderQty(); });
  $('#qty-plus').addEventListener('click', () => { state.qty = Math.min(maxQty(), state.qty + 1); renderQty(); });
  $('#step-form').addEventListener('submit', onSubmitForm);
  $$('.pay-option').forEach((b) => b.addEventListener('click', () => onChooseMethod(b.dataset.method, b)));
  $$('[data-back]').forEach((b) => b.addEventListener('click', () => showStep(b.dataset.back)));

  $$('[data-copy]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.copy;
    copyText(CONFIG.transfer[k], k === 'alias' ? 'Alias copiado' : 'CVU copiado');
  }));
  $('#tr-done').addEventListener('click', () => showWait(state.order));
  $('#tr-wsp').addEventListener('click', () => setTimeout(() => showWait(state.order), 400));
  $('#wait-check').addEventListener('click', () => checkOrder(false));
  $('#wait-cancel').addEventListener('click', cancelPending);
  $('#modal-buy').addEventListener('modal:close', stopPolling);

  document.addEventListener('click', (e) => {
    const d = e.target.closest('[data-download]');
    if (d) downloadTicket(d.dataset.download, d.dataset.holder);
    const sh = e.target.closest('[data-share]');
    if (sh) shareInvite(sh.dataset.share);
  });

  // Barra fija de compra cuando el CTA principal sale de pantalla
  const sticky = $('#sticky-buy');
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([en]) => { sticky.hidden = en.isIntersecting; }, { threshold: 0 }).observe($('#hero-cta'));
  }

  document.addEventListener('visibilitychange', () => { if (!document.hidden) loadStatus({ silent: true }); });
}

// ---------------------------------------------------------------------
//  DJ: tilt 3D + contadores animados
// ---------------------------------------------------------------------
function initDj() {
  const photo = $('#dj-photo');
  const card = $('#dj-card');
  if (!photo || !card) return;
  if (!REDUCED_MOTION && window.matchMedia('(pointer: fine)').matches) {
    card.addEventListener('pointermove', (e) => {
      const r = photo.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5;
      const y = (e.clientY - r.top) / r.height - 0.5;
      photo.style.setProperty('--ry', `${x * 10}deg`);
      photo.style.setProperty('--rx', `${-y * 10}deg`);
    });
    card.addEventListener('pointerleave', () => {
      photo.style.setProperty('--ry', '0deg');
      photo.style.setProperty('--rx', '0deg');
    });
  }

  const nums = $$('[data-count]', card);
  const run = () => nums.forEach((el) => {
    const end = Number(el.dataset.count);
    const dec = Number(el.dataset.decimals || 0);
    const fmt = (v) => v.toLocaleString('es-AR', { minimumFractionDigits: dec, maximumFractionDigits: dec });
    if (REDUCED_MOTION) { el.textContent = fmt(end); return; }
    const t0 = performance.now();
    const step = (t) => {
      const p = Math.min(1, (t - t0) / 1600);
      el.textContent = fmt(end * (1 - Math.pow(1 - p, 3)));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  if (!('IntersectionObserver' in window)) return run();
  const io = new IntersectionObserver(([en]) => { if (en.isIntersecting) { run(); io.disconnect(); } }, { threshold: 0.4 });
  io.observe(card);
}

// ---------------------------------------------------------------------
//  Cambio de sede
// ---------------------------------------------------------------------
function initVenueChange() {
  const url = CONFIG.event.venueChangeVideo;
  const ok = url && url.startsWith('http');
  $$('#venue-video, [data-venue-video]').forEach((a) => {
    if (ok) a.href = url;
    else a.hidden = true;
  });
}

// ---------------------------------------------------------------------
//  Inicio
// ---------------------------------------------------------------------
async function start() {
  fillEventTexts();
  initCountdown();
  initSnow();
  initReveal();
  initDj();
  initVenueChange();
  initOffscreenPause();
  initGroups();
  bindEvents();
  $('#wanted-cta')?.addEventListener('click', (e) => { e.preventDefault(); openBuy(); });
  if (api.mode === 'demo') toast('Modo demo: los datos son de prueba', 'info', 5000);

  await loadStatus();
  setInterval(() => !document.hidden && loadStatus({ silent: true }), 15000);

  const returned = await handleReturnFromMp();
  if (!returned) {
    const p = new URLSearchParams(location.search);
    const dni = onlyDigits(p.get('dni'));
    if (dni) {
      $('#lookup-form').elements.dni.value = dni;
      openModal('modal-lookup');
      onLookup();
    }
  }

  if (currentTier() && !new URLSearchParams(location.search).has('orden')) {
    setTimeout(() => toast(entryMessage(), 'hot', 7000), 2500);
  }
}

start();
