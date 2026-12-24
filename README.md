# 🎄 NAVIDAD · Gen V Christmas Edition

Venta de anticipadas, control de ingreso y panel del staff para la fiesta de Navidad
(24/12 · Casino de Prefectura · Itá Ibaté).

Web estática (HTML + CSS + JS, publicada en **Vercel**), con base de datos en **Supabase**
y cobros con **Mercado Pago** o **transferencia**.

---

## Índice
1. [Qué hace](#qué-hace)
2. [Archivos](#archivos)
3. [Configuración del evento (`js/config.js`)](#configuración-del-evento-jsconfigjs)
4. [Panel de staff](#panel-de-staff)
5. [Puesta en marcha desde cero](#puesta-en-marcha-desde-cero)
6. [Mercado Pago: comisión y cuotas](#mercado-pago-comisión-y-cuotas)
7. [Tareas habituales](#tareas-habituales)
8. [La noche del evento](#la-noche-del-evento)
9. [Seguridad](#seguridad)
10. [Problemas frecuentes](#problemas-frecuentes)

---

## Qué hace

### Web pública (`index.html`)
- **Tandas de anticipadas** que se encadenan solas: Tanda Navideña de Regalo (25 × $6.000) →
  Tanda 1 ($10.000) → Tanda 2 ($12.000) → Tanda 3 ($15.000). Total: **325 anticipadas**.
  Después, la entrada se vende solo en puerta (precio de puerta configurable, hoy $20.000).
  Si una compra cruza el límite de una tanda, cada entrada se cobra al precio de la tanda que le toca.
- **Solo descuentan cupo las entradas aprobadas**: las compras pendientes no ocupan lugar.
  Cuentan cuando las aprobás vos (transferencia) o cuando Mercado Pago acredita el pago.
- **Entradas nominales con QR**: cada entrada tiene nombre, DNI y su propio QR. Un DNI no puede tener
  dos entradas. Cada uno las ve en **"Mis entradas"** con su DNI.
- **Pago con Mercado Pago** (de a 1 entrada por compra, habilitación automática, con la comisión
  de la app sumada y explicada al cliente) o **transferencia** (sin recargo; la aprobás vos).
- **Pase Conservadora (CONSER)**: 10 a $30.000 y luego 10 a $40.000. Requiere tener una entrada
  habilitada con el mismo DNI y aceptar el reglamento. Tiene su propio QR y no toca el cupo de entradas.
- **FOMO con datos reales**:
  - mensaje al entrar ("La Tanda de Regalo se agotó. Quedan N en Tanda 1 antes de que suba a $12.000");
  - SOLD OUT animados, barra de cada tanda y marquesina;
  - avisos en vivo cuando se suma gente o cambia la tanda;
  - **modo "últimos días"** (desde 10 días antes; rojo desde 3 días antes; "¡Mañana!" / "¡Es hoy!");
  - **contador de personas confirmadas** (desde 100) con los récords de Halloween como metas: 300 → 333 → "nuevo récord";
  - "+N personas se sumaron esta semana" (solo desde 10).
- **"Invitá a tus amigos"**: comparte el link con un mensaje que incluye cuántas quedan en la tanda.
- **"¿Venís con tu grupo de 10 o más?"**: pedido de acceso por lista que abre el WhatsApp del
  organizador con los datos del grupo (se oculta solo al vencer la fecha límite).
- **Secciones del evento**: DJ Juanka Cassane (Spotify Wrapped 2026), "el triple de lo que fue en Halloween",
  aviso de cambio de sede (Casino de Prefectura) con link al video de Instagram, meme "Se busca" y preguntas frecuentes.
- **Acceso oculto al panel**: 3 toques seguidos sobre "GEN V" en el pie de página ("HAVANNA CLUB × ALEJO LEGAL × GEN V")
  (o directo `/staff.html`).

### Panel de staff (`staff.html`)
Ver [Panel de staff](#panel-de-staff).

---

## Archivos

| Archivo | Para qué sirve |
|---|---|
| `index.html` | Web pública |
| `staff.html` | Panel del equipo |
| `js/config.js` | **Datos del evento y textos configurables** (ver abajo) |
| `js/app.js` | Lógica de la web pública |
| `js/staff.js` | Lógica del panel |
| `js/api.js` | Conexión con Supabase (y backend de prueba `?demo=1`) |
| `js/common.js` | Utilidades compartidas (tickets con QR, WhatsApp, avisos) |
| `css/styles.css`, `css/staff.css` | Estilos |
| `img/` | Foto del DJ, meme e imagen para compartir el link (`og-navidad.jpg`) |
| `supabase/migrations/001…008` | Base de datos (correr en orden) |
| `supabase/functions/mp-checkout` | Arma el pago de Mercado Pago y lo verifica al volver |
| `supabase/functions/mp-webhook` | Recibe los avisos de pago y habilita la entrada sola |
| `.github/workflows/supabase-keepalive.yml` | Consulta diaria para que Supabase no pause el proyecto |

**Precios, cupos y tandas no están en el código**: viven en la tabla `xmas_tiers` de Supabase,
así la web muestra siempre lo mismo que se cobra.

---

## Configuración del evento (`js/config.js`)

| Sección | Qué se cambia |
|---|---|
| `event` | Nombre, fecha y hora (`dateISO`), lugar, ciudad, dress code, nombres del pie |
| `transfer` | Titular, banco, CVU y alias que ve quien paga por transferencia |
| `whatsappPhone` | WhatsApp que recibe comprobantes y pedidos de listas |
| `siteUrl` | Dirección pública de la web (se usa en los mensajes de WhatsApp) |
| `groups` | Acceso por lista: mínimo de personas y fecha límite (`deadlineISO`, `deadlineLabel`) |
| `conser` | Litros máximos y horario de ingreso (solo informativo) |
| `records` | Desde cuántos se muestra el contador, metas de Halloween, modo "últimos días" |
| `extras` | Tarjeta "Próximamente" (se usa si la CONSER todavía no está en la base) |
| `links` | Grupo de WhatsApp, playlist, Instagram (vacío = oculto) |

Lo que se cambia **desde el panel** (sin tocar código): venta abierta o pausada, % de comisión de
Mercado Pago y precio de la entrada en puerta (Panel → **Resumen**).

---

## Panel de staff

Se entra con email y contraseña (Supabase Auth). Hay dos roles:
- **`admin`**: ve todo.
- **`door`** (puerta): ve solo **Puerta** y **Conservadoras**.

| Pestaña | Qué hace |
|---|---|
| **Puerta** | Escanear QR con la cámara o buscar por DNI o código. Pantalla verde/naranja/roja con sonido. Si la persona tiene CONSER, aparece debajo con el botón "Dar ingreso CONSER". **Venta en puerta** (nombre, DNI, medio de pago, monto). Últimos ingresos. Planilla PDF de control. Funciona sin internet y sincroniza después. |
| **Conservadoras** | Pases vendidos, ingresados y pendientes; estado de la entrada vinculada; ingreso con un toque. |
| **Transferencias** | Órdenes pendientes por transferencia: aprobar (te avisa si la tanda está llena o el DNI ya tiene entrada) o rechazar. Botón para avisar por WhatsApp. |
| **Clientes** | Todas las órdenes con buscador y filtros. **Exportar CSV** y **Lista completa (PDF)**. Deshacer un ingreso. |
| **Listas** | Crear listas con precio especial (egresados, grupos) y pegar las personas de golpe (`Nombre, DNI, WhatsApp`). Envío por WhatsApp individual o al grupo. No consumen cupo de las tandas. |
| **Invitados** | Invitaciones de cortesía (acuerdos comerciales, campeones, prensa): entrada con QR sin marcar ingreso, para mandar por WhatsApp. |
| **Resumen** | Anticipadas vendidas, puerta, listas, invitados, conservadoras, personas confirmadas, ingresos y recaudación por medio de pago. Tabla por tanda. Venta abierta/pausada, % de comisión de MP y precio de puerta. |

---

## Puesta en marcha desde cero

> El proyecto actual **ya está configurado**. Esta sección sirve si hay que rearmarlo en otro proyecto.

### 1. Base de datos
En Supabase → **SQL Editor** → *New query*, correr **en orden** cada archivo de
`supabase/migrations/` (copiar todo, pegar y **Run**). Todos se pueden volver a correr sin romper datos.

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

Cupos y precios: **Table Editor → `xmas_tiers`**.

### 2. Usuarios del staff
1. **Authentication → Users → Add user → Create new user** (email, contraseña, tildar *Auto Confirm User*).
2. En el SQL Editor:
   ```sql
   insert into public.xmas_staff (user_id, role, name)
   select id, 'admin', 'Alejo' from auth.users where email = 'TU_EMAIL';

   insert into public.xmas_staff (user_id, role, name)
   select id, 'door', 'Puerta 1' from auth.users where email = 'EMAIL_PUERTA';
   ```
3. **Authentication → Sign In / Providers → Email**: desactivar *Allow new users to sign up*.

### 3. Mercado Pago
1. [Mercado Pago Developers](https://www.mercadopago.com.ar/developers/panel/app) → crear aplicación
   (Pagos online · Checkout Pro) → **Credenciales de producción** → copiar el **Access Token** (`APP_USR-…`).
2. Supabase → **Edge Functions → Secrets**:
   - `MP_ACCESS_TOKEN` = el Access Token de producción
   - `SITE_URL` = dirección pública de la web
   - `EVENT_NAME` = `Navidad Gen V`
3. Supabase → **Edge Functions → Deploy a new function → Via Editor**. **El nombre tiene que ser exacto**:
   - `mp-checkout`: pegar `supabase/functions/mp-checkout/index.ts` → **Deploy**.
   - `mp-webhook`: pegar `supabase/functions/mp-webhook/index.ts` → **Deploy**, y en su configuración
     **apagar "Enforce JWT Verification"**.
4. En la aplicación de Mercado Pago → **Webhooks** → modo productivo → URL
   `https://anubyojemmaybrcmzqdo.supabase.co/functions/v1/mp-webhook`, evento **Pagos**.
   Si muestra una **clave secreta**, cargarla en Secrets como `MP_WEBHOOK_SECRET`.

### 4. Publicar
Los cambios en la rama `main` se publican solos en Vercel.

### 5. Probar sin tocar datos reales
`index.html?demo=1` y `staff.html?demo=1` funcionan con datos de prueba guardados en el navegador
(en el panel demo entra cualquier email; si contiene "puerta" entra con rol de puerta). `?demo=0` vuelve al modo real.

---

## Mercado Pago: comisión y cuotas

- **Comisión**: 6,29% + IVA = 7,61%, más la retención de IIBB Corrientes (2,5%). El recargo al cliente está en **+10%** (cobro al instante); en el panel se carga ese % y la base guarda el equivalente (9,09). Se carga en Panel → Resumen → *Recargo por
  pagar con Mercado Pago*. La web la suma solo a quien paga con MP y le explica que es la comisión de la app.
  El cálculo es `precio ÷ (1 − recargo%)`, redondeado a $10 para arriba, así **te llega el precio completo**.
- **Cuotas**: en la cuenta de Mercado Pago está **desactivado "cuotas sin interés"**, así que **el interés lo
  paga el cliente** con su tarjeta y a vos te llega lo mismo que en un pago. ⚠️ **No tocar "Aplicar ajustes"** en el
  simulador de costos de Mercado Pago: puede volver a activar cuotas sin interés, y ese costo lo pagaría tu cuenta.
- Para revisar un pago: app de Mercado Pago → el movimiento → **Detalle** (comisión, costo de cuotas, retenciones).
- Retenciones de impuestos (Ingresos Brutos, etc.): dependen de tu situación fiscal. Consultalo con tu contador.

---

## Tareas habituales

| Tarea | Dónde |
|---|---|
| Aprobar transferencias | Panel → **Transferencias** (revisar 2 o 3 veces por día) |
| Pausar o abrir la venta online | Panel → **Resumen** → *Venta online abierta* |
| Cambiar % de comisión MP o precio de puerta | Panel → **Resumen** |
| Cargar un grupo / egresados | Panel → **Listas** |
| Mandar una invitación | Panel → **Invitados** |
| Backup de clientes | Panel → **Clientes** → *Exportar CSV* (guardarlo en Drive cada pocos días: el plan gratis de Supabase no hace backups) |
| Cambiar cupos o precios de tandas | Supabase → Table Editor → `xmas_tiers` |
| Cambiar la contraseña de un usuario del staff | Supabase → SQL Editor (ver abajo) |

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

1. **Antes de abrir**: Panel → Puerta → **Planilla PDF** (respaldo en papel) y Clientes → **Lista completa (PDF)**.
2. Celulares cargados, batería externa y datos móviles probados en el lugar.
3. En la puerta: escanear el QR (o buscar por DNI) y **verificar que el DNI físico coincida** con el nombre de la pantalla verde.
4. Si la persona tiene CONSER, aparece debajo: **"Dar ingreso CONSER"**. El horario de las 2:45 es informativo: el sistema no bloquea.
5. Quien compra en la entrada: **Venta en puerta** (efectivo, MP, transferencia o invitado en puerta).
6. Si se corta internet, el escáner sigue validando con la copia local y sincroniza después (contador "sin sincronizar").
7. **Al terminar**: Clientes → **Lista completa (PDF)** y **Exportar CSV** para el registro final.

---

## Seguridad
- El público **no puede** leer ni modificar órdenes: solo usa funciones controladas (comprar, ver
  disponibilidad, ver sus entradas por DNI). Teléfonos y emails nunca se exponen.
- Precios, cupos y aprobaciones se calculan en la base de datos, no en el navegador.
- Cada pago de Mercado Pago se verifica consultándolo a su API antes de habilitar la entrada.
- Cada QR sirve una sola vez, aunque haya varios celulares escaneando.
- El registro público de usuarios está desactivado y la tabla vieja de Halloween (`orders`) está cerrada al público.
- La clave pública de Supabase en `js/config.js` es pública por diseño: la seguridad está en las reglas (RLS).
- Si alguna vez compartiste un Access Token de Mercado Pago o un token de Supabase, podés regenerarlo
  (Mercado Pago → Credenciales / supabase.com/dashboard/account/tokens) y actualizarlo en Secrets.

---

## Problemas frecuentes

| Síntoma | Causa y solución |
|---|---|
| "La venta todavía no está habilitada" | Falta correr alguna migración en Supabase. Correr la que corresponda (ver tabla). |
| Pagar con Mercado Pago da error | La función no se llama exactamente `mp-checkout` / `mp-webhook`, o el `MP_ACCESS_TOKEN` es de una aplicación borrada. Revisar Edge Functions y Secrets. |
| Pagó con MP pero la entrada no se habilitó | Revisar el webhook en Mercado Pago (URL exacta y evento Pagos). Mientras tanto, aprobar la orden a mano en el panel. |
| Me llegó menos plata de un pago | Ver el detalle del movimiento en Mercado Pago: costo de cuotas o retenciones. |
| El panel no deja entrar | Contraseña: ver "Cambiar una contraseña olvidada". Usuario sin rol: agregarlo a `xmas_staff`. |
| La página se pausa / no carga datos | Supabase → Restore project. La tarea diaria de GitHub lo evita (si falla, GitHub avisa por mail). |

## Control de puerta sin internet

- El panel (`staff.html`) se guarda en el equipo con un *service worker* (`sw.js`) y abre aunque no haya internet.
- Requisito: **ingresar una vez con internet** en ese equipo (con el usuario de puerta) y dejar que cargue los datos.
  El cartel verde «✅ Listo para usar sin internet» indica que quedó preparado. No cerrar sesión después.
- Sin internet se controla por DNI o QR con la copia guardada; los ingresos y las ventas en puerta quedan en el equipo
  («sin sincronizar») y se suben solos cuando vuelve la conexión.
- Si se usan varios equipos sin internet a la vez, cada uno no ve los ingresos del otro hasta sincronizar.

