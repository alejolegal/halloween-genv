// =====================================================================
//  Capa de datos. Toda la lógica de negocio sensible (precios, cupos,
//  aprobaciones) vive en la base de datos (funciones RPC de Supabase).
//  Agregando ?demo=1 a la URL se usa un backend local de prueba.
// =====================================================================
import { CONFIG } from './config.js';

const ERRORS = {
  VENTAS_CERRADAS: 'La venta online está cerrada en este momento.',
  METODO_INVALIDO: 'Elegí un método de pago válido.',
  NOMBRE_INVALIDO: 'Revisá los nombres: deben tener entre 3 y 80 caracteres.',
  DNI_INVALIDO: 'Revisá los DNI: deben tener entre 7 y 9 números, sin puntos.',
  TELEFONO_INVALIDO: 'Ingresá un WhatsApp válido (solo números, con característica).',
  EMAIL_INVALIDO: 'Ingresá un email válido.',
  CANTIDAD_INVALIDA: 'Cantidad de entradas inválida.',
  ASISTENTES_INVALIDOS: 'Completá los datos de cada asistente.',
  DNI_REPETIDO: 'Hay un DNI repetido entre los asistentes ({x}). Cada entrada es personal.',
  DNI_YA_REGISTRADO: 'El DNI {x} ya tiene una entrada confirmada. Buscala en "Mis entradas".',
  DEMASIADAS_PENDIENTES: 'Ya tenés compras pendientes con este WhatsApp. Pagalas o esperá que venzan.',
  MP_NO_DISPONIBLE: 'No pudimos abrir Mercado Pago en este momento. Probá pagar por transferencia o intentá en unos minutos.',
  MONTO_INVALIDO: 'Ingresá un monto válido.',
  CONSER_SIN_ENTRADA: 'Para comprar la CONSER, tu DNI tiene que tener una entrada habilitada. Comprá tu entrada primero (o esperá a que aprobemos tu transferencia).',
  CONSER_YA_TIENE: 'Ese DNI ya tiene su pase de conservadora.',
  CONSER_AGOTADA: 'Se agotaron los pases de conservadora.',
  REGLAMENTO_NO_ACEPTADO: 'Tenés que aceptar el reglamento de conservadoras.',
  LISTA_NO_ENCONTRADA: 'No encontramos esa lista. Actualizá la página.',
  CUPO_EXCEDIDO: 'La {x} ya está completa con las entradas aprobadas.',
  DNI_YA_APROBADO: 'El DNI {x} ya tiene una entrada aprobada en otra orden.',
  MP_UNA_ENTRADA: 'Con Mercado Pago se compra de a 1 entrada. Para varias, elegí transferencia.',
  SIN_CUPO: 'No quedan cupos suficientes para esa cantidad. Probá con menos entradas.',
  NO_AUTORIZADO: 'No tenés permisos para esta acción.',
  ORDEN_NO_ENCONTRADA: 'No encontramos esa orden.',
};

export function humanError(err) {
  const raw = String(err?.message || err || '');
  const known = [...raw.matchAll(/([A-Z][A-Z_]{4,})(?::([^\s,]+))?/g)].find((m) => ERRORS[m[1]]);
  if (known) return ERRORS[known[1]].replace('{x}', known[2] || '');
  if (/Failed to fetch|NetworkError|network/i.test(raw)) return 'Sin conexión. Revisá tu internet e intentá de nuevo.';
  if (/function .* does not exist|Could not find the function/i.test(raw)) {
    return 'La venta todavía no está habilitada. Volvé a intentar en unos minutos.';
  }
  console.error('Error no reconocido:', err);
  const detail = [err?.code, raw].filter(Boolean).join(' · ').slice(0, 120);
  return `Ocurrió un error inesperado. Intentá de nuevo.${detail ? ` (detalle: ${detail})` : ''}`;
}

function isDemo() {
  try {
    const p = new URLSearchParams(location.search);
    if (p.has('demo')) sessionStorage.setItem('xmas_demo', p.get('demo') === '0' ? '0' : '1');
    return sessionStorage.getItem('xmas_demo') === '1';
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------
//  SUPABASE
// ---------------------------------------------------------------------
function supabaseApi() {
  if (!window.supabase?.createClient) throw new Error('No se pudo cargar Supabase');
  const sb = window.supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey, {
    auth: { persistSession: true, storageKey: 'xmas-staff-auth' },
  });

  async function rpc(name, args) {
    const { data, error } = await sb.rpc(name, args);
    if (error) throw error;
    return data;
  }

  async function fn(name, body) {
    const { data, error } = await sb.functions.invoke(name, { body });
    if (error) {
      let detail = '';
      try { detail = (await error.context?.json())?.error || ''; } catch { /* noop */ }
      throw new Error(detail || error.message);
    }
    return data;
  }

  return {
    mode: 'supabase',
    salesStatus: () => rpc('xmas_sales_status'),
    createConserOrder: (buyer, method, accept) =>
      rpc('xmas_create_conser_order', { p_buyer: buyer, p_method: method, p_accept: !!accept }),
    createOrder: (buyer, attendees, method) =>
      rpc('xmas_create_order', { p_buyer: buyer, p_attendees: attendees, p_method: method }),
    orderStatus: (code, dni) => rpc('xmas_order_status', { p_code: code, p_dni: dni }),
    lookup: (dni) => rpc('xmas_lookup', { p_dni: dni }),
    cancelOrder: (code, dni) => rpc('xmas_cancel_order', { p_code: code, p_dni: dni }),
    mpCreate: async (code, dni) => (await fn('mp-checkout', { action: 'create', code, dni })).init_point,
    mpVerify: async (code, dni, paymentId) =>
      (await fn('mp-checkout', { action: 'verify', code, dni, payment_id: paymentId })).status,

    // ---- Staff
    async getSession() {
      const { data } = await sb.auth.getSession();
      const user = data.session?.user;
      if (!user) return null;
      const { data: staff, error } = await sb.from('xmas_staff').select('role, name').eq('user_id', user.id).maybeSingle();
      if (error) throw error;
      return { user, role: staff?.role || null, name: staff?.name || user.email };
    },
    async signIn(email, password) {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
      return this.getSession();
    },
    signOut: () => sb.auth.signOut(),
    async listOrders() {
      const all = [];
      const page = 1000;
      for (let from = 0; ; from += page) {
        const { data, error } = await sb
          .from('xmas_orders')
          .select('*, xmas_tickets(id, code, tier_id, price, seq, holder_name, holder_dni, used_at)')
          .order('created_at', { ascending: false })
          .range(from, from + page - 1);
        if (error) throw error;
        all.push(...data);
        if (data.length < page) break;
      }
      return all.map((o) => ({ ...o, tickets: (o.xmas_tickets || []).sort((a, b) => a.seq - b.seq) }));
    },
    listTiers: async () => {
      const { data, error } = await sb.from('xmas_tiers').select('*').order('sort');
      if (error) throw error;
      return data;
    },
    approveOrder: (id, force = false) => rpc('xmas_approve_order', { p_order_id: id, p_force: force }),
    async listLists() {
      const { data, error } = await sb.from('xmas_lists').select('*').order('created_at');
      if (error) throw error;
      return data;
    },
    createList: ({ name, price }) => rpc('xmas_create_list', { p_name: name, p_price: price }),
    addToList: ({ listId, people, payment }) => rpc('xmas_add_to_list', { p_list_id: listId, p_people: people, p_payment: payment }),
    revokeManual: (id) => rpc('xmas_revoke_manual', { p_order_id: id }),
    createGuest: ({ name, dni, phone, note }) =>
      rpc('xmas_create_guest', { p_name: name, p_dni: dni, p_phone: phone || null, p_note: note || null }),
    revokeGuest: (id) => rpc('xmas_revoke_guest', { p_order_id: id }),
    doorSale: ({ name, dni, payment, amount, checkIn }) =>
      rpc('xmas_door_sale', { p_name: name, p_dni: dni, p_payment: payment, p_amount: amount, p_check_in: checkIn }),
    rejectOrder: (id) => rpc('xmas_reject_order', { p_order_id: id }),
    checkIn: ({ code, ticketId }) => rpc('xmas_check_in', { p_code: code || null, p_ticket_id: ticketId || null }),
    undoCheckIn: (ticketId) => rpc('xmas_undo_check_in', { p_ticket_id: ticketId }),
    async getSettings() {
      const { data, error } = await sb.from('xmas_settings').select('*').maybeSingle();
      if (error) throw error;
      return data;
    },
    async updateSettings(patch) {
      const { error } = await sb.from('xmas_settings').update(patch).eq('id', true);
      if (error) throw error;
    },
    subscribe(onChange) {
      const ch = sb
        .channel('xmas-staff')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'xmas_orders' }, onChange)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'xmas_tickets' }, onChange)
        .subscribe();
      return () => sb.removeChannel(ch);
    },
  };
}

// ---------------------------------------------------------------------
//  DEMO (localStorage) — mismo contrato que Supabase, solo para pruebas
// ---------------------------------------------------------------------
function demoApi() {
  const KEY = 'xmas_demo_db_v1';
  const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const rand = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => ALPHA[b % 32]).join('');
  const now = () => Date.now();

  function load() {
    try {
      const db = JSON.parse(localStorage.getItem(KEY));
      if (db) return db;
    } catch { /* noop */ }
    return {
      settings: { sales_open: true, max_per_order: 4, transfer_hold_hours: 24, mp_hold_minutes: 30, mp_fee_percent: 0, door_price: 15000 },
      tiers: [
        { id: 0, name: 'Tanda Navideña de Regalo', subtitle: 'Solo 25 cupos · precio especial', price: 6000, capacity: 25, sort: 0, base: 25 },
        { id: 1, name: 'Tanda 1', subtitle: 'Preventa', price: 10000, capacity: 100, sort: 1, base: 78 },
        { id: 2, name: 'Tanda 2', subtitle: 'Preventa', price: 12000, capacity: 100, sort: 2, base: 0 },
        { id: 3, name: 'Tanda 3', subtitle: 'Última tanda', price: 15000, capacity: 100, sort: 3, base: 0 },
        { id: 10, name: 'Conservadora · 1ra tanda', subtitle: 'Pase Conservadora', price: 30000, capacity: 10, sort: 10, base: 7, kind: 'conser' },
        { id: 11, name: 'Conservadora · 2da tanda', subtitle: 'Pase Conservadora', price: 40000, capacity: 10, sort: 11, base: 0, kind: 'conser' },
      ],
      orders: [],
    };
  }
  const save = (db) => localStorage.setItem(KEY, JSON.stringify(db));
  const holds = (o) => o.status === 'approved' || (o.status === 'pending' && new Date(o.expires_at).getTime() > now());
  const eff = (o) => (o.status === 'pending' && new Date(o.expires_at).getTime() <= now() ? 'expired' : o.status);
  const used = (db, tierId) =>
    db.orders.filter((o) => o.status === 'approved').flatMap((o) => o.tickets).filter((t) => t.tier_id === tierId).length;
  const fail = (code) => { throw new Error(code); };
  const delay = (v) => new Promise((r) => setTimeout(() => r(v), 250));
  const publicOrder = (db, o, dni) => ({
    code: o.code, status: eff(o), payment_method: o.payment_method, total: o.total, quantity: o.quantity,
    buyer_name: o.buyer_name, dni: o.dni, expires_at: o.expires_at, created_at: o.created_at,
    mp_init_point: o.status === 'pending' ? o.mp_init_point || null : null,
    tickets: o.tickets
      .filter((t) => !dni || o.dni === dni || t.holder_dni === dni)
      .map((t) => ({
        code: o.status === 'approved' ? t.code : null, seq: t.seq, price: t.price,
        tier: db.tiers.find((x) => x.id === t.tier_id).name,
        holder_name: t.holder_name, holder_dni: t.holder_dni, used: !!t.used_at,
      })),
  });
  let listeners = [];
  const emit = () => listeners.forEach((l) => l());

  return {
    mode: 'demo',
    async salesStatus() {
      const db = load();
      const mk = (t) => {
        const sold = t.base + db.orders.filter((o) => o.status === 'approved').flatMap((o) => o.tickets).filter((x) => x.tier_id === t.id).length;
        return { ...t, sold, reserved: 0, remaining: Math.max(t.capacity - sold, 0) };
      };
      const tiers = db.tiers.filter((t) => t.is_active !== false && !t.kind).map(mk);
      const conser = db.tiers.filter((t) => t.kind === 'conser').map(mk);
      return delay({
        sales_open: db.settings.sales_open, max_per_order: db.settings.max_per_order, mp_fee_percent: db.settings.mp_fee_percent || 0, tiers,
        current_tier_id: tiers.find((t) => t.remaining > 0)?.id ?? null,
        conser, conser_current: conser.find((t) => t.remaining > 0)?.id ?? null,
        total_capacity: tiers.reduce((a, t) => a + t.capacity, 0),
        total_sold: tiers.reduce((a, t) => a + t.sold, 0),
        confirmed_total: tiers.reduce((a, t) => a + t.base, 0) + db.orders.filter((o) => o.status === 'approved').flatMap((o) => o.tickets).filter((t) => t.tier_id !== 98).length,
        sold_last_24h: 37, joined_last_7d: 23, last_sale_at: new Date(now() - 4 * 60000).toISOString(),
      });
    },
    async createOrder(buyer, attendees, method) {
      const db = load();
      if (!db.settings.sales_open) fail('VENTAS_CERRADAS');
      if (method === 'mercadopago' && attendees.length > 1) fail('MP_UNA_ENTRADA');
      const dni = String(buyer.dni).replace(/\D/g, '');
      if (!/^\d{7,9}$/.test(dni)) fail('DNI_INVALIDO');
      const dnis = attendees.map((a) => String(a.dni).replace(/\D/g, ''));
      dnis.forEach((d, i) => { if (dnis.indexOf(d) !== i) fail('DNI_REPETIDO:' + d); });
      const taken = db.orders.filter((o) => o.status === 'approved').flatMap((o) => o.tickets).find((t) => dnis.includes(t.holder_dni));
      if (taken) fail('DNI_YA_REGISTRADO:' + taken.holder_dni);
      db.orders.filter((o) => o.dni === dni && o.status === 'pending').forEach((o) => { o.status = 'cancelled'; });
      const tickets = [];
      for (const tier of db.tiers.filter((t) => !t.kind && t.is_active !== false)) {
        let left = tier.capacity - tier.base - used(db, tier.id);
        while (left-- > 0 && tickets.length < attendees.length) {
          const a = attendees[tickets.length];
          tickets.push({ id: crypto.randomUUID(), code: 'XM' + rand(10), tier_id: tier.id, price: tier.price,
            seq: tickets.length + 1, holder_name: a.name.trim(), holder_dni: String(a.dni).replace(/\D/g, ''), used_at: null });
        }
      }
      if (tickets.length < attendees.length) fail('SIN_CUPO');
      const hold = method === 'mercadopago' ? db.settings.mp_hold_minutes * 60000 : db.settings.transfer_hold_hours * 3600000;
      const order = {
        id: crypto.randomUUID(), code: 'NAV-' + rand(6), buyer_name: buyer.name.trim(), dni,
        phone: String(buyer.phone).replace(/\D/g, ''), email: buyer.email.trim().toLowerCase(),
        quantity: tickets.length, subtotal: tickets.reduce((a, t) => a + t.price, 0), payment_method: method,
        status: 'pending', expires_at: new Date(now() + hold).toISOString(), created_at: new Date().toISOString(), tickets,
      };
      const pct = method === 'mercadopago' ? Number(db.settings.mp_fee_percent || 0) : 0;
      order.total = pct > 0 ? Math.ceil(order.subtotal / (1 - pct / 100) / 10) * 10 : order.subtotal;
      order.surcharge = order.total - order.subtotal;
      db.orders.unshift(order);
      save(db); emit();
      return delay({ code: order.code, total: order.total, quantity: order.quantity, payment_method: method, expires_at: order.expires_at });
    },
    async createConserOrder(buyer, method, accept) {
      const db = load();
      if (!accept) fail('REGLAMENTO_NO_ACEPTADO');
      const dni = String(buyer.dni).replace(/\D/g, '');
      const approved = db.orders.filter((o) => o.status === 'approved').flatMap((o) => o.tickets);
      const kindOf = (id) => db.tiers.find((t) => t.id === id)?.kind;
      if (!approved.some((t) => t.holder_dni === dni && kindOf(t.tier_id) !== 'conser')) fail('CONSER_SIN_ENTRADA');
      if (approved.some((t) => t.holder_dni === dni && kindOf(t.tier_id) === 'conser')) fail('CONSER_YA_TIENE');
      const tier = db.tiers.filter((t) => t.kind === 'conser').find((t) => t.capacity - t.base - used(db, t.id) > 0);
      if (!tier) fail('CONSER_AGOTADA');
      const pct = method === 'mercadopago' ? Number(db.settings.mp_fee_percent || 0) : 0;
      const total = pct > 0 ? Math.ceil(tier.price / (1 - pct / 100) / 10) * 10 : tier.price;
      const hold = method === 'mercadopago' ? db.settings.mp_hold_minutes * 60000 : db.settings.transfer_hold_hours * 3600000;
      const order = { id: crypto.randomUUID(), code: 'NAV-' + rand(6), buyer_name: buyer.name.trim(), dni, phone: buyer.phone, email: buyer.email,
        quantity: 1, subtotal: tier.price, surcharge: total - tier.price, total, payment_method: method, status: 'pending',
        expires_at: new Date(now() + hold).toISOString(), created_at: new Date().toISOString(), admin_note: 'Pase Conservadora',
        tickets: [{ id: crypto.randomUUID(), code: 'XM' + rand(10), tier_id: tier.id, price: tier.price, seq: 1, holder_name: buyer.name.trim(), holder_dni: dni, used_at: null }] };
      db.orders.unshift(order); save(db); emit();
      return delay({ code: order.code, total, quantity: 1, payment_method: method, expires_at: order.expires_at });
    },
    async orderStatus(code, dni) {
      const db = load();
      const o = db.orders.find((x) => x.code === code && x.dni === dni);
      return delay(o ? publicOrder(db, o) : null);
    },
    async lookup(dni) {
      const db = load();
      return delay(db.orders
        .filter((o) => ['pending', 'approved'].includes(o.status) && (o.dni === dni || o.tickets.some((t) => t.holder_dni === dni)))
        .map((o) => publicOrder(db, o, dni)));
    },
    async cancelOrder(code, dni) {
      const db = load();
      const o = db.orders.find((x) => x.code === code && x.dni === dni && x.status === 'pending');
      if (o) { o.status = 'cancelled'; save(db); emit(); }
      return delay(!!o);
    },
    async mpCreate(code, dni) {
      return delay(`${location.pathname}?orden=${code}&dni=${dni}&payment_id=demo&status=approved`);
    },
    async mpVerify(code, dni, paymentId) {
      const db = load();
      const o = db.orders.find((x) => x.code === code && x.dni === dni);
      if (o && paymentId && o.status === 'pending') {
        Object.assign(o, { status: 'approved', approved_via: 'mercadopago', approved_at: new Date().toISOString(), mp_payment_id: 'demo' });
        save(db); emit();
      }
      return delay(o?.status);
    },

    // ---- Staff (demo: cualquier email; contiene "puerta" => rol puerta)
    async getSession() {
      const s = sessionStorage.getItem('xmas_demo_staff');
      return s ? JSON.parse(s) : null;
    },
    async signIn(email) {
      const s = { user: { email }, role: /puerta|door/i.test(email) ? 'door' : 'admin', name: email };
      sessionStorage.setItem('xmas_demo_staff', JSON.stringify(s));
      return s;
    },
    async signOut() { sessionStorage.removeItem('xmas_demo_staff'); },
    async listOrders() { return delay(load().orders.map((o) => ({ ...o }))); },
    async listTiers() { return load().tiers; },
    async approveOrder(id, force = false) {
      const db = load();
      const o = db.orders.find((x) => x.id === id);
      if (!force) {
        for (const tier of db.tiers.filter((t) => !t.kind && t.is_active !== false)) {
          const mine = o.tickets.filter((t) => t.tier_id === tier.id).length;
          if (mine && tier.base + used(db, tier.id) + mine > tier.capacity) fail('CUPO_EXCEDIDO:' + tier.name);
        }
      }
      Object.assign(o, { status: 'approved', approved_via: 'staff', approved_at: new Date().toISOString() });
      save(db); emit();
      return { ok: true };
    },
    async rejectOrder(id) {
      const db = load();
      const o = db.orders.find((x) => x.id === id && x.status === 'pending');
      if (o) o.status = 'rejected';
      save(db); emit();
      return !!o;
    },
    async checkIn({ code, ticketId }) {
      const db = load();
      const c = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      for (const o of db.orders) {
        const t = o.tickets.find((x) => (ticketId ? x.id === ticketId : x.code === c));
        if (!t) continue;
        const tier = db.tiers.find((x) => x.id === t.tier_id).name;
        if (o.status !== 'approved') return { result: 'not_approved', status: eff(o), holder_name: t.holder_name, holder_dni: t.holder_dni };
        if (t.used_at) return { result: 'used', used_at: t.used_at, ticket_id: t.id, code: t.code, holder_name: t.holder_name, holder_dni: t.holder_dni, tier };
        t.used_at = new Date().toISOString();
        save(db); emit();
        return { result: 'ok', ticket_id: t.id, code: t.code, holder_name: t.holder_name, holder_dni: t.holder_dni, tier, order_code: o.code, seq: t.seq, quantity: o.quantity };
      }
      return { result: 'not_found' };
    },
    async listLists() { return load().lists || []; },
    async createList({ name, price }) {
      const db = load();
      db.lists = db.lists || [];
      db.lists.push({ id: crypto.randomUUID(), name, price, is_active: true, created_at: new Date().toISOString() });
      save(db); emit();
      return { ok: true };
    },
    async addToList({ listId, people, payment }) {
      const db = load();
      const l = (db.lists || []).find((x) => x.id === listId);
      if (!l) fail('LISTA_NO_ENCONTRADA');
      if (!db.tiers.some((t) => t.id === 96)) db.tiers.push({ id: 96, name: 'Lista', price: 1, capacity: 0, sort: 96, base: 0, is_active: false });
      return people.map((p) => {
        const name = (p.name || '').trim();
        const dni = String(p.dni || '').replace(/\D/g, '');
        if (name.length < 3) return { name, dni, result: 'nombre_invalido' };
        if (!/^\d{7,9}$/.test(dni)) return { name, dni, result: 'dni_invalido' };
        if (db.orders.filter((o) => o.status === 'approved').flatMap((o) => o.tickets).some((t) => t.holder_dni === dni)) return { name, dni, result: 'ya_tiene_entrada' };
        const now = new Date().toISOString();
        const t = { id: crypto.randomUUID(), code: 'XM' + rand(10), tier_id: 96, price: l.price, seq: 1, holder_name: name, holder_dni: dni, used_at: null };
        db.orders.unshift({ id: crypto.randomUUID(), code: 'NAV-' + rand(6), buyer_name: name, dni, phone: p.phone || '', email: '', quantity: 1, subtotal: l.price, total: l.price,
          payment_method: 'list', door_payment: payment, list_id: l.id, status: 'approved', approved_via: 'staff', approved_at: now, expires_at: now, created_at: now, admin_note: l.name, tickets: [t] });
        save(db);
        return { name, dni, result: 'ok' };
      }).map((r, i, arr) => { if (i === arr.length - 1) emit(); return r; });
    },
    async revokeManual(id) {
      const db = load();
      const o = db.orders.find((x) => x.id === id && ['guest', 'list'].includes(x.payment_method));
      if (o) o.status = 'rejected';
      save(db); emit();
      return !!o;
    },
    async createGuest({ name, dni, phone, note }) {
      const db = load();
      if (!db.tiers.some((t) => t.id === 97)) db.tiers.push({ id: 97, name: 'Invitado', price: 1, capacity: 0, sort: 97, base: 0, is_active: false });
      if (db.orders.filter((o) => o.status === 'approved').flatMap((o) => o.tickets).some((t) => t.holder_dni === dni)) fail('DNI_YA_REGISTRADO:' + dni);
      const now = new Date().toISOString();
      const t = { id: crypto.randomUUID(), code: 'XM' + rand(10), tier_id: 97, price: 0, seq: 1, holder_name: name, holder_dni: dni, used_at: null };
      db.orders.unshift({ id: crypto.randomUUID(), code: 'NAV-' + rand(6), buyer_name: name, dni, phone: phone || '', email: '', quantity: 1, subtotal: 0, total: 0,
        payment_method: 'guest', status: 'approved', approved_via: 'staff', approved_at: now, expires_at: now, created_at: now, admin_note: note || null, tickets: [t] });
      save(db); emit();
      return { ok: true, code: t.code };
    },
    async revokeGuest(id) {
      const db = load();
      const o = db.orders.find((x) => x.id === id && x.payment_method === 'guest');
      if (o) o.status = 'rejected';
      save(db); emit();
      return !!o;
    },
    async doorSale({ name, dni, payment, amount, checkIn }) {
      const db = load();
      if (!db.tiers.some((t) => t.id === 99)) db.tiers.push({ id: 99, name: 'Venta en puerta', price: 1, capacity: 0, sort: 99, base: 0, is_active: false });
      const prev = db.orders.filter((o) => o.status === 'approved').flatMap((o) => o.tickets).find((t) => t.holder_dni === dni);
      if (prev) return { result: 'exists', ticket_id: prev.id, code: prev.code, holder_name: prev.holder_name, holder_dni: dni, tier: db.tiers.find((t) => t.id === prev.tier_id).name, used_at: prev.used_at };
      const total = payment === 'cortesia' ? 0 : amount;
      const now = new Date().toISOString();
      const t = { id: crypto.randomUUID(), code: 'XM' + rand(10), tier_id: 99, price: total, seq: 1, holder_name: name, holder_dni: dni, used_at: checkIn ? now : null };
      db.orders.unshift({ id: crypto.randomUUID(), code: 'NAV-' + rand(6), buyer_name: name, dni, phone: '', email: '', quantity: 1, subtotal: total, total,
        payment_method: 'door', door_payment: payment, status: 'approved', approved_via: 'staff', approved_at: now, expires_at: now, created_at: now, tickets: [t] });
      save(db); emit();
      return { result: 'ok', ticket_id: t.id, code: t.code, holder_name: name, holder_dni: dni, tier: 'Venta en puerta' };
    },
    async undoCheckIn(ticketId) {
      const db = load();
      db.orders.flatMap((o) => o.tickets).filter((t) => t.id === ticketId).forEach((t) => { t.used_at = null; });
      save(db); emit();
      return true;
    },
    async getSettings() { return load().settings; },
    async updateSettings(patch) { const db = load(); Object.assign(db.settings, patch); save(db); emit(); },
    subscribe(cb) {
      listeners.push(cb);
      const onStorage = (e) => e.key === KEY && cb();
      window.addEventListener('storage', onStorage);
      return () => { listeners = listeners.filter((l) => l !== cb); window.removeEventListener('storage', onStorage); };
    },
  };
}

function offlineApi() {
  const down = async () => { throw new Error('Failed to fetch'); };
  return new Proxy({ mode: 'offline', getSession: async () => null, subscribe: () => () => {} }, {
    get: (target, prop) => (prop in target ? target[prop] : down),
  });
}

function createApi() {
  if (isDemo()) return demoApi();
  try {
    return supabaseApi();
  } catch (e) {
    console.error(e);
    return offlineApi();
  }
}

export const api = createApi();
