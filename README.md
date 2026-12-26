# 🎄 NAVIDAD · Gen V Christmas Edition

Venta de anticipadas, control de ingreso y panel del staff para la fiesta de Navidad
**24/12/2026 · 23:59 hs · Casino de Prefectura · Itá Ibaté, Corrientes** · DJ Juanka Cassane.

Web estática (HTML + CSS + JS, publicada en **Vercel** desde la rama `main`), con base de datos en
**Supabase** y cobros con **Mercado Pago**, **transferencia** o **efectivo** (coordinado por WhatsApp o en puerta).

> **Estado actual (después del evento):** la venta online está **cerrada**; las 4 tandas, las conservadoras y el
> acceso por lista figuran **SOLD OUT**. Todos los datos de ventas, listas, invitados, venta en puerta e ingresos
> quedaron en Supabase (ver [Datos para balances](#datos-para-balances)).

---

## Índice
1. [Qué hace](#qué-hace)
2. [Archivos](#archivos)
3. [Configuración del evento (`js/config.js`)](#configuración-del-evento-jsconfigjs)
4. [Panel de staff](#panel-de-staff)
5. [Control de puerta sin internet](#control-de-puerta-sin-internet)
6. [Mercado Pago: comisión, retenciones y cuotas](#mercado-pago-comisión-retenciones-y-cuotas)
7. [Base de datos](#base-de-datos)
8. [Datos para balances](#datos-para-balances)
9. [Operaciones manuales (SQL)](#operaciones-manuales-sql)
10. [Puesta en marcha desde cero](#puesta-en-marcha-desde-cero)
11. [Tareas habituales](#tareas-habituales)
12. [La noche del evento](#la-noche-del-evento)
13. [Seguridad](#seguridad)
14. [Problemas frecuentes](#problemas-frecuentes)

---

## Qué hace

### Web pública (`index.html`)

**Venta de entradas**
- **Tandas que se encadenan solas**: Tanda Navideña de Regalo (25 × $6.000) → Tanda 1 ($10.000) →
  Tanda 2 ($12.000) → Tanda 3 ($15.000). Si una compra cruza el límite de una tanda, cada entrada se cobra al
  precio de la tanda que le toca. Después de las anticipadas, la entrada se vende en puerta ($20.000, configurable).
- **Solo descuentan cupo las entradas aprobadas**: las compras pendientes no ocupan lugar. Cuentan cuando el
  staff las aprueba (transferencia) o cuando Mercado Pago acredita el pago.
- **Entradas nominales con QR**: nombre, DNI y QR propio por entrada. Un DNI no puede tener dos entradas.
  Cada uno las ve en **"Mis entradas"** con su DNI (o con el link `/?dni=DNI`).
- **Pantalla de pago** (en este orden):
  1. **Transferencia — ⭐ RECOMENDADA**: sin recargo. Muestra alias/CVU y arma el mensaje de WhatsApp con el
     comprobante (si es una conservadora, el mensaje empieza con «🧊🧊 PASE CONSERVADORA (CONSER) 🧊🧊»).
  2. **Mercado Pago**: de a 1 entrada por compra, habilitación automática, con la etiqueta **"+10% comisión MP"**
     y un cartel que explica que es la comisión de Mercado Pago (no del organizador).
  3. **Efectivo**: cartel «¿Querés pagar en efectivo?» con botón a WhatsApp del organizador.
- **Pase Conservadora (CONSER)**: 1ra tanda 10 × $30.000 y 2da tanda 10 × $40.000. Requiere una entrada
  habilitada con el mismo DNI y aceptar el reglamento (botón «📋 Ver reglamento»). Tiene QR propio y no toca el
  cupo de entradas. Las tandas agotadas aparecen tachadas con sello SOLD OUT.

**FOMO con datos reales**
- Mensaje al entrar según la tanda actual, SOLD OUT animados, barra por tanda, marquesina y avisos en vivo
  cuando se suma gente o cambia la tanda.
- **Modo "últimos días"** (desde 10 días antes; rojo desde 3; "¡Mañana!" / "¡Es hoy!").
- **Contador de personas confirmadas** (visible desde 100) con los récords de Halloween como metas
  (300 anticipadas → 333 asistentes → "nuevo récord"). Suma anticipadas, listas, invitados y venta en puerta
  (no suma conservadoras) **más un extra fijo configurable** (`records.extra`, hoy +10).
- "+N personas se sumaron esta semana" (solo desde 10).
- Tandas agotadas: muestran el cupo completo configurado (`soldOutDisplay`: 25/25 y 100/100).

**Contenido**
- **Cambio de sede**: cartel «📢 ¡Cambiamos de sede! Ahora es en el Casino de Prefectura» arriba de las
  anticipadas (con «entrás con la misma entrada» y link al video de Instagram), sección propia con botón
  «▶ Ver el anuncio en Instagram» y aviso corto al ver las entradas y en «Mis entradas».
- DJ Juanka Cassane (Spotify Wrapped 2026), «El triple de lo que fue en Halloween» (Sonido x3, Iluminación x3,
  Escenario ¡Nuevo!, Carpa ¡Nuevo!), meme «Se busca», preguntas frecuentes.
- **«Invitá a tus amigos»**: comparte el link con un mensaje que dice cuántas quedan en la tanda.
- **Acceso por lista** («¿Venís con tu grupo de 10 o más?»): abre WhatsApp con los datos del grupo. Hoy está en
  **SOLD OUT** (`groups.soldOut`).
- Imagen para compartir el link (`img/og-navidad.jpg`) con fecha, sede y DJ.
- Pie: **HAVANNA CLUB × ALEJO LEGAL × GEN V**. **Acceso oculto al panel: 3 toques seguidos sobre "GEN V"**
  (o directo `/staff.html`).

### Panel de staff (`staff.html`)
Ver [Panel de staff](#panel-de-staff).

---

## Archivos

| Archivo | Para qué sirve |
|---|---|
| `index.html` | Web pública |
| `staff.html` | Panel del equipo |
| `sw.js` | Service worker: guarda el panel para abrirlo sin internet |
| `js/config.js` | **Datos del evento y textos configurables** (ver abajo) |
| `js/app.js` | Lógica de la web pública |
| `js/staff.js` | Lógica del panel (incluye modo sin internet y cola de sincronización) |
| `js/api.js` | Conexión con Supabase (y backend de prueba `?demo=1`) |
| `js/common.js` | Utilidades compartidas (tickets con QR, WhatsApp, avisos) |
| `css/styles.css`, `css/staff.css` | Estilos |
| `img/` | Foto del DJ, meme e imagen para compartir el link (`og-navidad.jpg`) |
| `supabase/migrations/001…008` | Base de datos (correr en orden) |
| `supabase/functions/mp-checkout` | Arma el pago de Mercado Pago y lo verifica al volver |
| `supabase/functions/mp-webhook` | Recibe los avisos de pago y habilita la entrada sola |
| `.github/workflows/supabase-keepalive.yml` | Consulta diaria para que Supabase no pause el proyecto |

Las versiones de CSS/JS se fuerzan con `?v=N` en `index.html` y `staff.html` (subir el número en cada cambio).

**Precios, cupos y tandas no están en el código**: viven en la tabla `xmas_tiers` de Supabase,
así la web muestra siempre lo mismo que se cobra.

---

## Configuración del evento (`js/config.js`)

| Clave | Qué se cambia |
|---|---|
| `event` | Nombre, fecha y hora (`dateISO`), sede (`venue`: Casino de Prefectura), ciudad, dress code |
| `event.collab` | Nombres del pie; **el último ("GEN V") es el acceso oculto al panel** |
| `event.venueChangeVideo` | Link al video de Instagram del cambio de sede (vacío = oculta el botón) |
| `transfer` | Titular, banco, CVU y alias que ve quien paga por transferencia |
| `whatsappPhone` | WhatsApp que recibe comprobantes, pedidos de listas y consultas por efectivo |
| `siteUrl` | Dirección pública de la web (se usa en los mensajes de WhatsApp) |
| `groups` | Acceso por lista: mínimo de personas, fecha límite y `soldOut` (true = SOLD OUT) |
| `conser` | Litros máximos y horario de ingreso (solo informativo) |
| `records` | Contador: desde cuántos se muestra, metas de Halloween, modo "últimos días" y `extra` (+N fijo) |
| `soldOutDisplay` | Cupo que se muestra en una tanda agotada (si se cerró antes de llenarse) |
| `extras` | Tarjeta "Próximamente" (se usa si la CONSER todavía no está en la base) |
| `links` | Grupo de WhatsApp, playlist, Instagram (vacío = oculto) |

Lo que se cambia **desde el panel** (sin tocar código): venta abierta o pausada, recargo de Mercado Pago y
precio de la entrada en puerta (Panel → **Resumen**).

---

## Panel de staff

Se entra con email y contraseña (Supabase Auth). Hay dos roles:
- **`admin`**: ve todo.
- **`door`** (puerta): ve solo **Puerta** y **Conservadoras**.

| Pestaña | Qué hace |
|---|---|
| **Puerta** | Escanear QR o buscar por DNI/código. Pantalla verde/naranja/roja con sonido. Si la persona tiene CONSER, aparece vinculada debajo («Dar ingreso CONSER»). **Venta en puerta** (nombre, DNI, efectivo / MP / transferencia / invitado, monto). Últimos ingresos. Planilla PDF de control. Cartel de **modo sin internet**. |
| **Conservadoras** | Pases vendidos, ingresados y pendientes; estado de la entrada vinculada; ingreso con un toque. |
| **Transferencias** | Órdenes pendientes por transferencia: aprobar (avisa si la tanda está llena o el DNI ya tiene entrada) o rechazar. Botón para avisar por WhatsApp. Las conservadoras se ven en **celeste con etiqueta 🧊 CONSER** y su mensaje de aprobación es propio («Tu pase de CONSERVADORA está HABILITADO»). |
| **Clientes** | Todas las órdenes con buscador y filtros (CONSER en celeste). **Exportar CSV** y **Lista completa (PDF)**. Deshacer un ingreso. Reenviar entradas por WhatsApp. |
| **Listas** | Listas con precio especial (egresados, grupos): pegar personas de golpe (`Nombre, DNI, WhatsApp`). Envío por WhatsApp. No consumen cupo de las tandas. |
| **Invitados** | Invitaciones de cortesía con QR (acuerdos, prensa, DJ, etc.), con motivo opcional. |
| **Resumen** | Anticipadas, puerta, listas, invitados, conservadoras, personas confirmadas, ingresos y recaudación por medio de pago; tabla por tanda; venta abierta/pausada; recargo MP (se carga el % que paga el cliente); precio de puerta. |

---

## Control de puerta sin internet

- El panel se guarda en el equipo con `sw.js` y **abre aunque no haya internet**.
- **Preparación (con internet)**: abrir `/staff.html` en Chrome o Edge (no incógnito), ingresar con el usuario de
  puerta y esperar el cartel verde **«✅ Listo para usar sin internet»**. Tocar **«Actualizar ahora»** lo más cerca
  posible del evento. **No cerrar sesión** (borra el modo sin internet).
- **Sin internet**: cartel amarillo **«📴 Modo sin internet»**. Se controla por DNI o QR con la copia guardada.
  Los ingresos y las **ventas en puerta** quedan en el equipo (contador «sin sincronizar»), no deja cargar un DNI
  que ya tiene entrada, y todo se sube solo cuando vuelve la conexión.
- También funciona con **wifi conectado pero sin internet**: tras el primer fallo, todo pasa directo al modo
  offline y reintenta cada 30 segundos.
- Límites: solo ve las ventas hasta la última actualización, y si hay varios equipos sin internet cada uno no ve
  los ingresos del otro hasta sincronizar (usar un solo equipo para el control).

---

## Mercado Pago: comisión, retenciones y cuotas

- **Costos reales por cobro**: comisión 6,29% + IVA = **7,61%**, más **retención de IIBB Corrientes 2,5%**.
- **Recargo al cliente: +10%** sobre el precio (ej.: $12.000 → $13.200). En el panel se carga **10**; la base guarda
  el equivalente `9,09` porque calcula `precio ÷ (1 − 9,09%)`, redondeado a $10. Con +10% el organizador recibe
  ≈ 98,9% del precio (ej.: $13.200 → ≈ $11.865 netos por una entrada de $12.000).
- Antes del cambio a +10% el recargo era 7,61% (cubría la comisión pero no la retención).
- **Cuotas**: «cuotas sin interés» está **desactivado** → el interés lo paga el cliente. ⚠️ **No tocar
  "Aplicar ajustes"** en el simulador de costos de Mercado Pago.
- Para revisar un pago: app de Mercado Pago → movimiento → **Detalle** (comisión, cuotas, retenciones).

---

## Base de datos

Tablas principales (Supabase, esquema `public`):

| Tabla | Qué guarda |
|---|---|
| `xmas_orders` | Una fila por compra/carga: comprador, DNI, `total`, `subtotal`, `surcharge` (recargo MP), `payment_method`, `door_payment`, `status`, `approved_at`, `list_id`, `admin_note`, datos de MP (`mp_payment_id`, `mp_status`) |
| `xmas_tickets` | Una fila por persona/pase: `order_id`, `tier_id`, `price`, titular (`holder_name`, `holder_dni`), `used_at` (ingreso) |
| `xmas_tiers` | Tandas y tipos (ver tabla de abajo) |
| `xmas_lists` | Listas con precio especial |
| `xmas_settings` | Venta abierta, recargo MP, precio de puerta, tiempos de reserva |
| `xmas_staff` | Usuarios del panel y su rol |
| `xmas_customers` | Resumen por cliente (compras, entradas aprobadas, total gastado) |

**Tipos de entrada (`xmas_tiers`)**

| `id` | Nombre | Tipo |
|---|---|---|
| 0 | Tanda Navideña de Regalo ($6.000) | entrada |
| 1 / 2 / 3 | Tanda 1 / 2 / 3 ($10.000 / $12.000 / $15.000) | entrada |
| 10 / 11 | Conservadora 1ra tanda ($30.000) / 2da tanda ($40.000) | conser |
| 96 | Lista | interno |
| 97 | Invitado | interno |
| 98 | PRUEBA (excluida de los conteos) | interno |
| 99 | Venta en puerta | interno |

**Medios de pago (`xmas_orders.payment_method`)**: `transfer`, `mercadopago`, `list` (lista; el medio real en
`door_payment`), `door` (venta en puerta; medio en `door_payment`: `efectivo`, `transferencia`, `mercadopago`,
`cortesia`) y `guest` (invitado, $0).

**Estados (`status`)**: `approved` (cuenta), `pending` (no cuenta; vence sola), `cancelled` (reemplazada o
cancelada por el comprador), `rejected` (rechazada por el staff).

---

## Datos para balances

- **Solo cuentan las órdenes `approved`.**
- **Recaudación** = suma de `xmas_orders.total` (incluye el recargo de MP); el precio de cada entrada está en
  `xmas_tickets.price` y el recargo en `xmas_orders.surcharge`.
- **Personas** = tickets aprobados que no son conservadoras ni `tier_id = 98`. **Conservadoras** = `tier_id` 10 y 11.
- **Ingresaron** = tickets con `used_at` no nulo.
- Montos de Mercado Pago **netos** (comisión y retenciones reales): consultar cada pago en la API de MP con
  `mp_payment_id` (`fee_details` y `charges_details`).
- Casos especiales cargados a mano (figuran en `admin_note`): reservas de conservadora a nombre del organizador
  a $0 (DNI `00000000`), reservas reasignadas y cobradas, cambios de titular y una entrada pasada a invitado
  (reserva del hotel del DJ).
- El extra del contador público (`records.extra`) y el cupo mostrado en tandas agotadas (`soldOutDisplay`)
  **no existen en la base**: no se suman en ningún balance.

---

## Operaciones manuales (SQL)

Se corren en Supabase → **SQL Editor** (con cuidado: cambian datos reales).

**Cambiar el titular de una entrada**
```sql
update public.xmas_tickets set holder_name = 'NUEVO NOMBRE', holder_dni = 'NUEVO_DNI'
 where holder_dni = 'DNI_ANTERIOR';
update public.xmas_orders set buyer_name = 'NUEVO NOMBRE', dni = 'NUEVO_DNI',
       admin_note = coalesce(admin_note || ' · ', '') || 'Reemplaza a NOMBRE (DNI_ANTERIOR)'
 where code = 'NAV-XXXXXX';
```

**Cerrar una tanda (SOLD OUT) sin cargar entradas falsas** — el cupo pasa a ser lo vendido:
```sql
update public.xmas_tiers set capacity = (
  select count(*) from public.xmas_tickets t join public.xmas_orders o on o.id = t.order_id
   where t.tier_id = 3 and o.status = 'approved') where id = 3;
```

**Pausar o abrir la venta online**: `update public.xmas_settings set sales_open = false;` (o desde el panel).

---

## Puesta en marcha desde cero

> El proyecto actual **ya está configurado**. Esta sección sirve si hay que rearmarlo en otro proyecto.

### 1. Base de datos
En Supabase → **SQL Editor**, correr **en orden** cada archivo de `supabase/migrations/`.
Todos se pueden volver a correr sin romper datos.

| Archivo | Qué agrega |
|---|---|
| `001_navidad_schema.sql` | Tablas, seguridad (RLS), tandas, compra, consulta por DNI, check-in |
| `002_solo_aprobadas_y_recargo_mp.sql` | Solo las aprobadas descuentan cupo; recargo de MP |
| `003_venta_en_puerta.sql` | Venta en puerta desde el panel |
| `004_precio_puerta_publico.sql` | Precio de puerta visible en la web |
| `005_invitaciones.sql` | Invitaciones de cortesía |
| `006_listas_y_contador.sql` | Listas con precio especial y contador de confirmados |
| `007_movimiento_semanal.sql` | Dato "+N esta semana" |
| `008_conservadoras.sql` | Venta de conservadoras (CONSER) |

### 2. Usuarios del staff
1. **Authentication → Users → Add user → Create new user** (email, contraseña, *Auto Confirm User*).
2. En el SQL Editor:
   ```sql
   insert into public.xmas_staff (user_id, role, name)
   select id, 'admin', 'Alejo' from auth.users where email = 'TU_EMAIL';

   insert into public.xmas_staff (user_id, role, name)
   select id, 'door', 'Puerta 1' from auth.users where email = 'EMAIL_PUERTA';
   ```
3. **Authentication → Sign In / Providers → Email**: desactivar *Allow new users to sign up*.

### 3. Mercado Pago
1. [Mercado Pago Developers](https://www.mercadopago.com.ar/developers/panel/app) → aplicación (Checkout Pro) →
   **Credenciales de producción** → **Access Token** (`APP_USR-…`).
2. Supabase → **Edge Functions → Secrets**: `MP_ACCESS_TOKEN`, `SITE_URL`, `EVENT_NAME`.
3. Supabase → **Edge Functions → Deploy a new function → Via Editor** (nombre exacto):
   - `mp-checkout`: pegar `supabase/functions/mp-checkout/index.ts`.
   - `mp-webhook`: pegar `supabase/functions/mp-webhook/index.ts` y **apagar "Enforce JWT Verification"**.
4. En Mercado Pago → **Webhooks** → URL `https://anubyojemmaybrcmzqdo.supabase.co/functions/v1/mp-webhook`,
   evento **Pagos**. Si muestra una clave secreta, cargarla como `MP_WEBHOOK_SECRET`.

### 4. Publicar
Los cambios en la rama `main` se publican solos en Vercel.

### 5. Probar sin tocar datos reales
`index.html?demo=1` y `staff.html?demo=1` funcionan con datos de prueba guardados en el navegador
(en el panel demo entra cualquier email; si contiene "puerta" entra con rol de puerta). `?demo=0` vuelve al modo real.

---

## Tareas habituales

| Tarea | Dónde |
|---|---|
| Aprobar transferencias | Panel → **Transferencias** |
| Pausar o abrir la venta online | Panel → **Resumen** → *Venta online abierta* |
| Cambiar recargo MP o precio de puerta | Panel → **Resumen** |
| Cargar un grupo / egresados | Panel → **Listas** |
| Mandar una invitación | Panel → **Invitados** |
| Backup de clientes | Panel → **Clientes** → *Exportar CSV* (el plan gratis de Supabase no hace backups) |
| Cambiar cupos o precios de tandas | Supabase → Table Editor → `xmas_tiers` |
| Poner SOLD OUT el acceso por lista | `js/config.js` → `groups.soldOut: true` |
| Cambiar el extra del contador | `js/config.js` → `records.extra` |

**Cambiar una contraseña olvidada:**
```sql
update auth.users
   set encrypted_password = extensions.crypt('NUEVA_CLAVE', extensions.gen_salt('bf')),
       updated_at = now()
 where email = 'EMAIL_DEL_USUARIO'
returning email;
```

---

## La noche del evento

1. **Antes de salir (con internet)**: preparar la compu de puerta para el [modo sin internet](#control-de-puerta-sin-internet)
   y bajar Panel → Puerta → **Planilla PDF** y Clientes → **Lista completa (PDF)** como respaldo.
2. En la puerta: buscar por DNI (o escanear el QR) y **verificar que el DNI físico coincida**.
3. Si la persona tiene CONSER, aparece debajo: **«Dar ingreso CONSER»** (el horario de las 2:45 es informativo).
4. Quien compra en la entrada: **Venta en puerta** (efectivo, MP, transferencia o invitado).
5. **Al terminar**: conectar la compu a internet para sincronizar y bajar **Lista completa (PDF)** y **CSV**.

---

## Seguridad
- El público **no puede** leer ni modificar órdenes: solo usa funciones controladas (comprar, ver disponibilidad,
  ver sus entradas por DNI). Teléfonos y emails nunca se exponen.
- Precios, cupos y aprobaciones se calculan en la base de datos, no en el navegador.
- Cada pago de Mercado Pago se verifica consultándolo a su API antes de habilitar la entrada.
- Cada QR sirve una sola vez, aunque haya varios equipos escaneando (con internet).
- El registro público de usuarios está desactivado y la tabla vieja de Halloween (`orders`) está cerrada al público.
- La clave pública de Supabase en `js/config.js` es pública por diseño: la seguridad está en las reglas (RLS).
- Si alguna vez se compartió un Access Token de Mercado Pago o un token de Supabase, regenerarlo
  (Mercado Pago → Credenciales / supabase.com/dashboard/account/tokens) y actualizarlo en Secrets.

---

## Problemas frecuentes

| Síntoma | Causa y solución |
|---|---|
| "La venta todavía no está habilitada" | Falta correr alguna migración en Supabase. |
| "La venta online está pausada" | `sales_open = false` (Panel → Resumen). |
| Pagar con Mercado Pago da error | La función no se llama exactamente `mp-checkout` / `mp-webhook`, o el `MP_ACCESS_TOKEN` es de una aplicación borrada. |
| Pagó con MP pero la entrada no se habilitó | Revisar el webhook en Mercado Pago. Mientras tanto, aprobar la orden a mano. |
| Una transferencia "desapareció" de pendientes | El comprador empezó otra compra con el mismo DNI (por ejemplo, cambió a MP) y la nueva reemplazó a la anterior (`cancelled`). Buscarla en Clientes y reactivarla si pagó. |
| Me llegó menos plata de un pago MP | Comisión 7,61% + retención IIBB Corrientes 2,5% (ver Detalle del movimiento). |
| El panel no deja entrar | Contraseña: ver "Cambiar una contraseña olvidada". Usuario sin rol: agregarlo a `xmas_staff`. |
| Sin internet el panel pide login | Ese equipo nunca ingresó con internet o se cerró sesión. Hay que ingresar una vez con conexión. |
| La página se pausa / no carga datos | Supabase → Restore project. La tarea diaria de GitHub lo evita. |
