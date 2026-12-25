// =====================================================================
//  CONFIGURACIÓN DEL EVENTO — editá solo este archivo para cambiar datos.
//  Los precios y cupos de cada tanda viven en la base (tabla xmas_tiers),
//  así la web siempre muestra lo mismo que se cobra.
// =====================================================================
export const CONFIG = {
  // --- Supabase (la anon key es pública por diseño; la seguridad está en RLS)
  supabaseUrl: 'https://anubyojemmaybrcmzqdo.supabase.co',
  supabaseAnonKey:
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFudWJ5b2plbW1heWJyY216cWRvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTA1OTg3NjUsImV4cCI6MjEwNjE3NDc2NX0.JH3fXRo8esF9s9G7sXNQr2L_5JPg2ppYrbOx26MDS-E',

  // --- Evento (fecha, hora y lugar confirmados)
  event: {
    name: 'NAVIDAD',
    edition: 'Christmas Edition',
    year: '2026',
    brand: 'GEN V',
    dateISO: '2026-12-24T23:59:00-03:00',
    dateLabel: '24 de diciembre',
    timeLabel: '23:59 hs',
    venue: 'Casino de Prefectura',
    city: 'Itá Ibaté, Corrientes',
    dressCode: 'Toque navideño: rojo, blanco, verde o dorado',
    collab: ['HAVANNA CLUB', 'ALEJO LEGAL', 'GEN V'], // el último (GEN V) abre el panel con 3 toques
    venueChangeVideo: 'https://www.instagram.com/p/DhTdiDUSi1X/', // video de Instagram anunciando el cambio de sede
  },

  // --- Transferencia bancaria (habilitación manual desde el panel)
  transfer: {
    holder: 'Alejo Legal',
    bank: 'Prex',
    account: '13263579',
    cvu: '0000013000032132635795',
    alias: 'alejolegal.prex',
  },

  // --- Contacto
  whatsappPhone: '5493781441325', // recibe comprobantes de transferencia
  siteUrl: 'https://alejolegal.com/', // se usa en el mensaje de aprobación

  // --- Extras que se muestran junto a las tandas.
  //     status: 'soon' = "Próximamente" (sin compra) · 'off' = oculto
  extras: [
    {
      id: 'conser',
      tag: 'CONSER',
      name: 'Pase Conservadora',
      subtitle: 'Entrá con tu conservadora a la fiesta',
      status: 'soon',
      note: 'Cupos muy limitados · Atento al lanzamiento',
    },
  ],

  // --- Pedido de acceso por lista para grupos (va a tu WhatsApp)
  groups: {
    enabled: true,
    minPeople: 10,
    deadlineISO: '2026-12-24T17:00:00-03:00', // después de esta fecha la tarjeta se oculta sola
    deadlineLabel: 'hasta el 24/12 a las 17 hs',
    soldOut: true,   // true = la tarjeta muestra SOLD OUT y no se pueden pedir más listas
  },

  // --- Conservadoras (CONSER)
  conser: {
    maxLiters: 34,
    cutoffLabel: '2:45 hs', // solo informativo (no bloquea ni vence tickets)
  },

  // --- Contador público de "personas confirmadas" y récords a superar
  records: {
    showFrom: 100,       // el número se muestra recién desde esta cantidad
    weeklyFrom: 10,      // "+N se sumaron esta semana" se muestra desde esta cantidad
    lastDaysFrom: 10,    // modo "últimos días" desde N días antes del evento
    urgentDays: 3,       // desde N días antes, el aviso se pone rojo
    previousEvent: 'Halloween',
    presale: 300,        // anticipadas vendidas en Halloween (1ra meta)
    attendance: 333,     // asistencia total de Halloween (2da meta)
    extra: 10,           // personas que se suman SOLO al contador público (ingresos por lista fuera del sistema). El panel muestra los números reales.
  },

  // Cupo que se muestra en una tanda agotada (si se cerró antes de llenarse)
  soldOutDisplay: { 0: 25, 1: 100, 2: 100, 3: 100 },

  // --- Links opcionales (dejar '' para ocultarlos)
  links: {
    whatsappGroup: '',
    spotifyPlaylist: '',
    instagram: '',
  },
};
