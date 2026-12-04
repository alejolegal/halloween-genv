-- =====================================================================
--  NAVIDAD GEN V · Actualización 006 · Listas + contador de confirmados
--   * Listas con precio especial (egresados, promos, grupos): el admin las
--     crea y carga a las personas cuando le pagan; quedan habilitadas con QR.
--     NO consumen cupo de las tandas.
--   * xmas_sales_status devuelve confirmed_total: todas las personas con
--     entrada habilitada (anticipadas + listas + invitados + puerta).
--  Idempotente: se puede correr más de una vez. Requiere 001 a 005.
-- =====================================================================

-- Tanda interna "Lista" (inactiva: no aparece en la web pública)
insert into public.xmas_tiers (id, name, subtitle, price, capacity, sort, is_active)
values (96, 'Lista', 'Entrada por lista', 1, 0, 96, false)
on conflict (id) do nothing;

create table if not exists public.xmas_lists (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (char_length(name) between 3 and 60),
  price      integer not null check (price >= 0),
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.xmas_lists enable row level security;
drop policy if exists xmas_lists_staff on public.xmas_lists;
create policy xmas_lists_staff on public.xmas_lists for select using (public.xmas_is_staff());
revoke all on public.xmas_lists from anon;
revoke insert, update, delete on public.xmas_lists from authenticated;
grant select on public.xmas_lists to authenticated;

alter table public.xmas_orders add column if not exists list_id uuid references public.xmas_lists (id);
create index if not exists xmas_orders_list_idx on public.xmas_orders (list_id);

alter table public.xmas_orders drop constraint if exists xmas_orders_payment_method_check;
alter table public.xmas_orders add constraint xmas_orders_payment_method_check
  check (payment_method in ('mercadopago', 'transfer', 'door', 'guest', 'list'));

-- ---------------------------------------------------------------------
-- Crear lista (admin)
-- ---------------------------------------------------------------------
create or replace function public.xmas_create_list(p_name text, p_price integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if not public.xmas_is_admin() then
    raise exception 'NO_AUTORIZADO' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_name, ''))) < 3 then
    raise exception 'NOMBRE_INVALIDO' using errcode = 'P0001';
  end if;
  if coalesce(p_price, -1) < 0 or p_price > 1000000 then
    raise exception 'MONTO_INVALIDO' using errcode = 'P0001';
  end if;
  insert into public.xmas_lists (name, price) values (btrim(p_name), p_price) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

-- ---------------------------------------------------------------------
-- Cargar personas a una lista (admin). Cada persona queda HABILITADA con su
-- propio QR. Devuelve el resultado por persona (ok / ya tenía entrada / error).
--   p_people = [{"name": "...", "dni": "...", "phone": "..."}]
--   p_payment = 'transferencia' | 'efectivo' | 'mercadopago'
-- ---------------------------------------------------------------------
create or replace function public.xmas_add_to_list(p_list_id uuid, p_people jsonb, p_payment text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  l        public.xmas_lists;
  v_p      jsonb;
  v_name   text;
  v_dni    text;
  v_phone  text;
  v_code   text;
  v_tcode  text;
  v_order  uuid;
  v_out    jsonb := '[]'::jsonb;
begin
  if not public.xmas_is_admin() then
    raise exception 'NO_AUTORIZADO' using errcode = '42501';
  end if;
  if p_payment not in ('transferencia', 'efectivo', 'mercadopago') then
    raise exception 'METODO_INVALIDO' using errcode = 'P0001';
  end if;
  select * into l from public.xmas_lists where id = p_list_id;
  if not found then raise exception 'LISTA_NO_ENCONTRADA' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_people) <> 'array' or jsonb_array_length(p_people) = 0 or jsonb_array_length(p_people) > 300 then
    raise exception 'ASISTENTES_INVALIDOS' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtext('xmas_sales'));

  for v_p in select value from jsonb_array_elements(p_people) loop
    v_name  := btrim(coalesce(v_p->>'name', ''));
    v_dni   := regexp_replace(coalesce(v_p->>'dni', ''), '\D', '', 'g');
    v_phone := regexp_replace(coalesce(v_p->>'phone', ''), '\D', '', 'g');

    if char_length(v_name) < 3 or char_length(v_name) > 80 then
      v_out := v_out || jsonb_build_object('name', v_name, 'dni', v_dni, 'result', 'nombre_invalido'); continue;
    end if;
    if v_dni !~ '^\d{7,9}$' then
      v_out := v_out || jsonb_build_object('name', v_name, 'dni', v_dni, 'result', 'dni_invalido'); continue;
    end if;
    if v_phone <> '' and v_phone !~ '^\d{8,15}$' then v_phone := ''; end if;
    if exists (select 1 from public.xmas_tickets t join public.xmas_orders o on o.id = t.order_id
                where t.holder_dni = v_dni and o.status = 'approved') then
      v_out := v_out || jsonb_build_object('name', v_name, 'dni', v_dni, 'result', 'ya_tiene_entrada'); continue;
    end if;

    loop
      v_code := 'NAV-' || public.xmas_random_code(6);
      exit when not exists (select 1 from public.xmas_orders where code = v_code);
    end loop;
    loop
      v_tcode := 'XM' || public.xmas_random_code(10);
      exit when not exists (select 1 from public.xmas_tickets where code = v_tcode);
    end loop;

    insert into public.xmas_orders (code, buyer_name, dni, phone, email, quantity, subtotal, total,
                                    payment_method, door_payment, list_id, status, expires_at,
                                    approved_at, approved_by, approved_via, admin_note)
    values (v_code, v_name, v_dni, v_phone, '', 1, l.price, l.price, 'list', p_payment, l.id, 'approved',
            now(), now(), auth.uid(), 'staff', l.name)
    returning id into v_order;

    insert into public.xmas_tickets (code, order_id, tier_id, price, seq, holder_name, holder_dni)
    values (v_tcode, v_order, 96, l.price, 1, v_name, v_dni);

    v_out := v_out || jsonb_build_object('name', v_name, 'dni', v_dni, 'phone', v_phone, 'result', 'ok', 'order_id', v_order);
  end loop;

  return v_out;
end;
$$;

-- Anular una entrada cargada a mano (invitado o lista)
create or replace function public.xmas_revoke_manual(p_order_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  if not public.xmas_is_admin() then
    raise exception 'NO_AUTORIZADO' using errcode = '42501';
  end if;
  update public.xmas_orders
     set status = 'rejected', admin_note = coalesce(admin_note || ' · ', '') || 'Anulada'
   where id = p_order_id and payment_method in ('guest', 'list') and status = 'approved';
  return found;
end;
$$;

-- ---------------------------------------------------------------------
-- Estado público: + confirmed_total (personas con entrada habilitada)
-- ---------------------------------------------------------------------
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
     where tr.is_active
  )
  select jsonb_build_object(
    'sales_open',      coalesce(s.sales_open, false),
    'max_per_order',   coalesce(s.max_per_order, 4),
    'mp_fee_percent',  coalesce(s.mp_fee_percent, 0),
    'door_price',      coalesce(s.door_price, 0),
    'tiers',           coalesce((select jsonb_agg(to_jsonb(tiers) order by sort) from tiers), '[]'::jsonb),
    'current_tier_id', (select id from tiers where remaining > 0 order by sort limit 1),
    'total_capacity',  coalesce((select sum(capacity) from tiers), 0),
    'total_sold',      coalesce((select sum(sold) from tiers), 0),
    'confirmed_total', (select count(*) from public.xmas_tickets t
                          join public.xmas_orders o on o.id = t.order_id
                         where o.status = 'approved' and t.tier_id <> 98),
    'sold_last_24h',   (select count(*) from public.xmas_tickets t
                          join public.xmas_orders o on o.id = t.order_id
                         where o.status = 'approved' and t.tier_id <> 98
                           and o.approved_at > now() - interval '24 hours'),
    'last_sale_at',    (select max(o.approved_at) from public.xmas_orders o
                         where o.status = 'approved' and o.payment_method <> 'door'),
    'server_time',     now()
  ) into result;

  return result;
end;
$$;

revoke all on function public.xmas_sales_status() from public;
grant execute on function public.xmas_sales_status() to anon, authenticated;
revoke all on function public.xmas_create_list(text, integer) from public, anon;
grant execute on function public.xmas_create_list(text, integer) to authenticated;
revoke all on function public.xmas_add_to_list(uuid, jsonb, text) from public, anon;
grant execute on function public.xmas_add_to_list(uuid, jsonb, text) to authenticated;
revoke all on function public.xmas_revoke_manual(uuid) from public, anon;
grant execute on function public.xmas_revoke_manual(uuid) to authenticated;
