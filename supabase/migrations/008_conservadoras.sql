-- =====================================================================
--  NAVIDAD GEN V · Actualización 008 · Venta de conservadoras (CONSER)
--   * 2 tandas propias: 10 a $30.000 y luego 10 a $40.000 (solo aprobadas
--     descuentan cupo, igual que las entradas).
--   * Requisito: el DNI debe tener una entrada habilitada. 1 pase por DNI.
--   * No tocan las tandas de entradas ni el contador de personas.
--  Idempotente. Requiere 001 a 007.
-- =====================================================================

alter table public.xmas_tiers add column if not exists kind text not null default 'entrada';
do $$
begin
  alter table public.xmas_tiers add constraint xmas_tiers_kind_chk check (kind in ('entrada', 'conser'));
exception when duplicate_object then null;
end $$;

insert into public.xmas_tiers (id, name, subtitle, price, capacity, sort, is_active, kind) values
  (10, 'Conservadora · 1ra tanda', 'Pase Conservadora', 30000, 10, 10, true, 'conser'),
  (11, 'Conservadora · 2da tanda', 'Pase Conservadora', 40000, 10, 11, true, 'conser')
on conflict (id) do nothing;

-- Las entradas solo se asignan a tandas de ENTRADA
create or replace function public.xmas_create_order(p_buyer jsonb, p_attendees jsonb, p_method text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  s            public.xmas_settings;
  v_name       text := btrim(coalesce(p_buyer->>'name', ''));
  v_dni        text := regexp_replace(coalesce(p_buyer->>'dni', ''), '\D', '', 'g');
  v_phone      text := regexp_replace(coalesce(p_buyer->>'phone', ''), '\D', '', 'g');
  v_email      text := lower(btrim(coalesce(p_buyer->>'email', '')));
  v_qty        integer;
  v_order_id   uuid;
  v_code       text;
  v_subtotal   integer := 0;
  v_surcharge  integer := 0;
  v_expires    timestamptz;
  v_att        jsonb;
  v_att_name   text;
  v_att_dni    text;
  v_dnis       text[] := '{}';
  v_taken      text;
  v_tier       record;
  v_left       integer;
  v_assigned   integer := 0;
  v_take       integer;
  v_seq        integer := 0;
  v_tcode      text;
begin
  perform pg_advisory_xact_lock(hashtext('xmas_sales'));

  select * into s from public.xmas_settings where id;
  if not coalesce(s.sales_open, false) then
    raise exception 'VENTAS_CERRADAS' using errcode = 'P0001';
  end if;
  if p_method not in ('mercadopago', 'transfer') then
    raise exception 'METODO_INVALIDO' using errcode = 'P0001';
  end if;
  if char_length(v_name) < 3 or char_length(v_name) > 80 then
    raise exception 'NOMBRE_INVALIDO' using errcode = 'P0001';
  end if;
  if v_dni !~ '^\d{7,9}$' then
    raise exception 'DNI_INVALIDO' using errcode = 'P0001';
  end if;
  if v_phone !~ '^\d{8,15}$' then
    raise exception 'TELEFONO_INVALIDO' using errcode = 'P0001';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(v_email) > 120 then
    raise exception 'EMAIL_INVALIDO' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_attendees) <> 'array' then
    raise exception 'ASISTENTES_INVALIDOS' using errcode = 'P0001';
  end if;

  v_qty := jsonb_array_length(p_attendees);
  if v_qty < 1 or v_qty > s.max_per_order then
    raise exception 'CANTIDAD_INVALIDA' using errcode = 'P0001';
  end if;
  if p_method = 'mercadopago' and v_qty > 1 then
    raise exception 'MP_UNA_ENTRADA' using errcode = 'P0001';
  end if;

  for v_att in select value from jsonb_array_elements(p_attendees) loop
    v_att_name := btrim(coalesce(v_att->>'name', ''));
    v_att_dni  := regexp_replace(coalesce(v_att->>'dni', ''), '\D', '', 'g');
    if char_length(v_att_name) < 3 or char_length(v_att_name) > 80 then
      raise exception 'NOMBRE_INVALIDO' using errcode = 'P0001';
    end if;
    if v_att_dni !~ '^\d{7,9}$' then
      raise exception 'DNI_INVALIDO' using errcode = 'P0001';
    end if;
    if v_att_dni = any(v_dnis) then
      raise exception 'DNI_REPETIDO:%', v_att_dni using errcode = 'P0001';
    end if;
    v_dnis := v_dnis || v_att_dni;
  end loop;

  -- Un DNI no puede tener dos entradas APROBADAS
  select t.holder_dni into v_taken
    from public.xmas_tickets t
    join public.xmas_orders o on o.id = t.order_id
   where t.holder_dni = any(v_dnis) and o.status = 'approved'
   limit 1;
  if v_taken is not null then
    raise exception 'DNI_YA_REGISTRADO:%', v_taken using errcode = 'P0001';
  end if;

  -- La nueva compra reemplaza las pendientes anteriores del mismo comprador
  update public.xmas_orders set status = 'cancelled',
         admin_note = coalesce(admin_note || ' · ', '') || 'Reemplazada por una compra nueva'
   where dni = v_dni and status = 'pending';

  v_expires := case when p_method = 'mercadopago'
                    then now() + make_interval(mins => s.mp_hold_minutes)
                    else now() + make_interval(hours => s.transfer_hold_hours) end;

  loop
    v_code := 'NAV-' || public.xmas_random_code(6);
    exit when not exists (select 1 from public.xmas_orders where code = v_code);
  end loop;

  insert into public.xmas_orders (code, buyer_name, dni, phone, email, quantity, total, payment_method, expires_at)
  values (v_code, v_name, v_dni, v_phone, v_email, v_qty, 0, p_method, v_expires)
  returning id into v_order_id;

  -- Tanda según entradas APROBADAS
  for v_tier in
    select tr.id, tr.name, tr.price, tr.capacity,
           (select count(*) from public.xmas_tickets t join public.xmas_orders o on o.id = t.order_id
             where t.tier_id = tr.id and o.status = 'approved') as used
      from public.xmas_tiers tr
     where tr.is_active and tr.kind = 'entrada'
     order by tr.sort
  loop
    exit when v_assigned >= v_qty;
    v_left := v_tier.capacity - v_tier.used;
    continue when v_left <= 0;
    v_take := least(v_left, v_qty - v_assigned);
    for i in 1 .. v_take loop
      v_seq := v_seq + 1;
      v_att := p_attendees -> (v_seq - 1);
      loop
        v_tcode := 'XM' || public.xmas_random_code(10);
        exit when not exists (select 1 from public.xmas_tickets where code = v_tcode);
      end loop;
      insert into public.xmas_tickets (code, order_id, tier_id, price, seq, holder_name, holder_dni)
      values (v_tcode, v_order_id, v_tier.id, v_tier.price, v_seq,
              btrim(v_att->>'name'), regexp_replace(v_att->>'dni', '\D', '', 'g'));
      v_subtotal := v_subtotal + v_tier.price;
    end loop;
    v_assigned := v_assigned + v_take;
  end loop;

  if v_assigned < v_qty then
    raise exception 'SIN_CUPO' using errcode = 'P0001';
  end if;

  -- Recargo MP: se calcula para que recibas el precio completo después de la comisión
  if p_method = 'mercadopago' and coalesce(s.mp_fee_percent, 0) > 0 then
    v_surcharge := (ceil(v_subtotal / (1 - s.mp_fee_percent / 100.0) / 10.0) * 10)::integer - v_subtotal;
  end if;

  update public.xmas_orders
     set subtotal = v_subtotal, surcharge = v_surcharge, total = v_subtotal + v_surcharge
   where id = v_order_id;

  return jsonb_build_object(
    'code', v_code, 'subtotal', v_subtotal, 'surcharge', v_surcharge, 'total', v_subtotal + v_surcharge,
    'quantity', v_qty, 'payment_method', p_method, 'expires_at', v_expires
  );
end;
$$;

-- Estado público: + conservadoras (aparte) y confirmados sin contarlas
create or replace function public.xmas_sales_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  result jsonb;
  s public.xmas_settings;
begin
  select * into s from public.xmas_settings where id;

  with counts as (
    select t.tier_id, count(*) filter (where o.status = 'approved') as sold
      from public.xmas_tickets t
      join public.xmas_orders o on o.id = t.order_id
     group by t.tier_id
  ),
  tiers as (
    select tr.id, tr.name, tr.subtitle, tr.price, tr.capacity, tr.sort,
           coalesce(c.sold, 0) as sold,
           0 as reserved,
           greatest(tr.capacity - coalesce(c.sold, 0), 0) as remaining
      from public.xmas_tiers tr
      left join counts c on c.tier_id = tr.id
     where tr.is_active and tr.kind = 'entrada'
  ),
  conser as (
    select tr.id, tr.name, tr.subtitle, tr.price, tr.capacity, tr.sort,
           coalesce(c.sold, 0) as sold,
           greatest(tr.capacity - coalesce(c.sold, 0), 0) as remaining
      from public.xmas_tiers tr
      left join counts c on c.tier_id = tr.id
     where tr.is_active and tr.kind = 'conser'
  )
  select jsonb_build_object(
    'sales_open',      coalesce(s.sales_open, false),
    'max_per_order',   coalesce(s.max_per_order, 4),
    'mp_fee_percent',  coalesce(s.mp_fee_percent, 0),
    'door_price',      coalesce(s.door_price, 0),
    'tiers',           coalesce((select jsonb_agg(to_jsonb(tiers) order by sort) from tiers), '[]'::jsonb),
    'conser',          coalesce((select jsonb_agg(to_jsonb(conser) order by sort) from conser), '[]'::jsonb),
    'conser_current',  (select id from conser where remaining > 0 order by sort limit 1),
    'current_tier_id', (select id from tiers where remaining > 0 order by sort limit 1),
    'total_capacity',  coalesce((select sum(capacity) from tiers), 0),
    'total_sold',      coalesce((select sum(sold) from tiers), 0),
    'confirmed_total', (select count(*) from public.xmas_tickets t
                          join public.xmas_orders o on o.id = t.order_id
                         where o.status = 'approved' and t.tier_id <> 98
                           and t.tier_id not in (select id from public.xmas_tiers where kind = 'conser')),
    'joined_last_7d',  (select count(*) from public.xmas_tickets t
                          join public.xmas_orders o on o.id = t.order_id
                         where o.status = 'approved' and t.tier_id <> 98
                           and t.tier_id not in (select id from public.xmas_tiers where kind = 'conser')
                           and o.approved_at > now() - interval '7 days'),
    'sold_last_24h',   (select count(*) from public.xmas_tickets t
                          join public.xmas_orders o on o.id = t.order_id
                         where o.status = 'approved' and t.tier_id <> 98
                           and t.tier_id not in (select id from public.xmas_tiers where kind = 'conser')
                           and o.approved_at > now() - interval '24 hours'),
    'last_sale_at',    (select max(o.approved_at) from public.xmas_orders o
                         where o.status = 'approved' and o.payment_method <> 'door'),
    'server_time',     now()
  ) into result;

  return result;
end;
$$;

-- ---------------------------------------------------------------------
-- Comprar pase de conservadora (público)
--   p_buyer = {"name","dni","phone","email"} · p_method = mercadopago|transfer
-- ---------------------------------------------------------------------
create or replace function public.xmas_create_conser_order(p_buyer jsonb, p_method text, p_accept boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  s           public.xmas_settings;
  v_name      text := btrim(coalesce(p_buyer->>'name', ''));
  v_dni       text := regexp_replace(coalesce(p_buyer->>'dni', ''), '\D', '', 'g');
  v_phone     text := regexp_replace(coalesce(p_buyer->>'phone', ''), '\D', '', 'g');
  v_email     text := lower(btrim(coalesce(p_buyer->>'email', '')));
  v_tier      record;
  v_code      text;
  v_tcode     text;
  v_order_id  uuid;
  v_surcharge integer := 0;
  v_expires   timestamptz;
begin
  perform pg_advisory_xact_lock(hashtext('xmas_sales'));
  select * into s from public.xmas_settings where id;

  if not coalesce(s.sales_open, false) then raise exception 'VENTAS_CERRADAS' using errcode = 'P0001'; end if;
  if not coalesce(p_accept, false) then raise exception 'REGLAMENTO_NO_ACEPTADO' using errcode = 'P0001'; end if;
  if p_method not in ('mercadopago', 'transfer') then raise exception 'METODO_INVALIDO' using errcode = 'P0001'; end if;
  if char_length(v_name) < 3 or char_length(v_name) > 80 then raise exception 'NOMBRE_INVALIDO' using errcode = 'P0001'; end if;
  if v_dni !~ '^\d{7,9}$' then raise exception 'DNI_INVALIDO' using errcode = 'P0001'; end if;
  if v_phone !~ '^\d{8,15}$' then raise exception 'TELEFONO_INVALIDO' using errcode = 'P0001'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(v_email) > 120 then raise exception 'EMAIL_INVALIDO' using errcode = 'P0001'; end if;

  -- Requisito: entrada habilitada con ese DNI
  if not exists (
    select 1 from public.xmas_tickets t
      join public.xmas_orders o on o.id = t.order_id
      join public.xmas_tiers tr on tr.id = t.tier_id
     where t.holder_dni = v_dni and o.status = 'approved' and tr.kind = 'entrada' and t.tier_id <> 98
  ) then
    raise exception 'CONSER_SIN_ENTRADA' using errcode = 'P0001';
  end if;

  -- 1 pase por DNI
  if exists (
    select 1 from public.xmas_tickets t
      join public.xmas_orders o on o.id = t.order_id
      join public.xmas_tiers tr on tr.id = t.tier_id
     where t.holder_dni = v_dni and o.status = 'approved' and tr.kind = 'conser'
  ) then
    raise exception 'CONSER_YA_TIENE' using errcode = 'P0001';
  end if;

  -- Reemplaza una compra de conservadora pendiente anterior del mismo DNI
  update public.xmas_orders o set status = 'cancelled',
         admin_note = coalesce(o.admin_note || ' · ', '') || 'Reemplazada por una compra nueva'
   where o.dni = v_dni and o.status = 'pending'
     and exists (select 1 from public.xmas_tickets t join public.xmas_tiers tr on tr.id = t.tier_id
                  where t.order_id = o.id and tr.kind = 'conser');

  select tr.id, tr.name, tr.price into v_tier
    from public.xmas_tiers tr
   where tr.is_active and tr.kind = 'conser'
     and tr.capacity > (select count(*) from public.xmas_tickets t join public.xmas_orders o on o.id = t.order_id
                         where t.tier_id = tr.id and o.status = 'approved')
   order by tr.sort
   limit 1;
  if not found then raise exception 'CONSER_AGOTADA' using errcode = 'P0001'; end if;

  if p_method = 'mercadopago' and coalesce(s.mp_fee_percent, 0) > 0 then
    v_surcharge := (ceil(v_tier.price / (1 - s.mp_fee_percent / 100.0) / 10.0) * 10)::integer - v_tier.price;
  end if;
  v_expires := case when p_method = 'mercadopago' then now() + make_interval(mins => s.mp_hold_minutes)
                    else now() + make_interval(hours => s.transfer_hold_hours) end;

  loop
    v_code := 'NAV-' || public.xmas_random_code(6);
    exit when not exists (select 1 from public.xmas_orders where code = v_code);
  end loop;
  loop
    v_tcode := 'XM' || public.xmas_random_code(10);
    exit when not exists (select 1 from public.xmas_tickets where code = v_tcode);
  end loop;

  insert into public.xmas_orders (code, buyer_name, dni, phone, email, quantity, subtotal, surcharge, total,
                                  payment_method, expires_at, admin_note)
  values (v_code, v_name, v_dni, v_phone, v_email, 1, v_tier.price, v_surcharge, v_tier.price + v_surcharge,
          p_method, v_expires, 'Pase Conservadora')
  returning id into v_order_id;

  insert into public.xmas_tickets (code, order_id, tier_id, price, seq, holder_name, holder_dni)
  values (v_tcode, v_order_id, v_tier.id, v_tier.price, 1, v_name, v_dni);

  return jsonb_build_object('code', v_code, 'subtotal', v_tier.price, 'surcharge', v_surcharge,
    'total', v_tier.price + v_surcharge, 'quantity', 1, 'payment_method', p_method, 'expires_at', v_expires,
    'tier', v_tier.name);
end;
$$;

-- Aprobación manual: el control de DNI duplicado compara solo tickets del mismo tipo
create or replace function public.xmas_approve_order(p_order_id uuid, p_note text default null, p_force boolean default false)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  o       public.xmas_orders;
  v_full  text;
  v_dni   text;
begin
  if not public.xmas_is_admin() then
    raise exception 'NO_AUTORIZADO' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('xmas_sales'));

  select * into o from public.xmas_orders where id = p_order_id for update;
  if not found then raise exception 'ORDEN_NO_ENCONTRADA' using errcode = 'P0001'; end if;
  if o.status = 'approved' then return jsonb_build_object('ok', true, 'already', true); end if;

  if not p_force then
    -- Duplicado = mismo DNI con otra entrada aprobada DEL MISMO TIPO
    -- (una conservadora va al mismo DNI que su entrada, eso es correcto)
    select t.holder_dni into v_dni
      from public.xmas_tickets t
      join public.xmas_tiers k on k.id = t.tier_id
      join public.xmas_tickets t2 on t2.holder_dni = t.holder_dni and t2.order_id <> t.order_id
      join public.xmas_tiers k2 on k2.id = t2.tier_id and k2.kind = k.kind
      join public.xmas_orders o2 on o2.id = t2.order_id and o2.status = 'approved'
     where t.order_id = o.id
     limit 1;
    if v_dni is not null then
      raise exception 'DNI_YA_APROBADO:%', v_dni using errcode = 'P0001';
    end if;

    select tr.name into v_full
      from public.xmas_tiers tr
      join (select tier_id, count(*) n from public.xmas_tickets where order_id = o.id group by tier_id) mine
        on mine.tier_id = tr.id
     where (select count(*) from public.xmas_tickets t join public.xmas_orders x on x.id = t.order_id
             where t.tier_id = tr.id and x.status = 'approved') + mine.n > tr.capacity
     limit 1;
    if v_full is not null then
      raise exception 'CUPO_EXCEDIDO:%', v_full using errcode = 'P0001';
    end if;
  end if;

  update public.xmas_orders
     set status = 'approved', approved_at = now(), approved_by = auth.uid(),
         approved_via = 'staff', admin_note = coalesce(p_note, admin_note)
   where id = p_order_id;

  return jsonb_build_object('ok', true, 'forced', p_force);
end;
$$;

revoke all on function public.xmas_approve_order(uuid, text, boolean) from public, anon;
grant execute on function public.xmas_approve_order(uuid, text, boolean) to authenticated;
revoke all on function public.xmas_create_order(jsonb, jsonb, text) from public;
grant execute on function public.xmas_create_order(jsonb, jsonb, text) to anon, authenticated;
revoke all on function public.xmas_sales_status() from public;
grant execute on function public.xmas_sales_status() to anon, authenticated;
revoke all on function public.xmas_create_conser_order(jsonb, text, boolean) from public;
grant execute on function public.xmas_create_conser_order(jsonb, text, boolean) to anon, authenticated;
