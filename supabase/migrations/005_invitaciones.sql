-- =====================================================================
--  NAVIDAD GEN V · Actualización 005 · Invitaciones
--  Entradas de invitado (acuerdos comerciales, campeones, prensa, etc.):
--  quedan habilitadas pero SIN marcar ingreso, con su QR, y se envían por
--  WhatsApp. Se controlan en la puerta igual que cualquier entrada.
--  Idempotente: se puede correr más de una vez.
-- =====================================================================

-- Tanda interna "Invitado" (inactiva: no aparece en la web pública)
insert into public.xmas_tiers (id, name, subtitle, price, capacity, sort, is_active)
values (97, 'Invitado', 'Invitación de la organización', 1, 0, 97, false)
on conflict (id) do nothing;

-- Nuevo medio 'guest'
alter table public.xmas_orders drop constraint if exists xmas_orders_payment_method_check;
alter table public.xmas_orders add constraint xmas_orders_payment_method_check
  check (payment_method in ('mercadopago', 'transfer', 'door', 'guest'));

-- Corrección: los invitados cargados ANTES del evento desde "Venta en puerta"
-- quedaron marcados como ingresados. Se pasan a invitación normal y se les
-- quita el ingreso (el evento todavía no ocurrió).
update public.xmas_tickets t
   set tier_id = 97, used_at = null, checked_in_by = null
  from public.xmas_orders o
 where o.id = t.order_id
   and o.payment_method = 'door' and o.door_payment = 'cortesia'
   and o.created_at < timestamptz '2026-12-24 18:00:00-03';
update public.xmas_orders
   set payment_method = 'guest', door_payment = null
 where payment_method = 'door' and door_payment = 'cortesia'
   and created_at < timestamptz '2026-12-24 18:00:00-03';

-- Crear invitación (solo administrador)
create or replace function public.xmas_create_guest(
  p_name text, p_dni text, p_phone text default null, p_note text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_name   text := btrim(coalesce(p_name, ''));
  v_dni    text := regexp_replace(coalesce(p_dni, ''), '\D', '', 'g');
  v_phone  text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_note   text := nullif(btrim(coalesce(p_note, '')), '');
  v_taken  record;
  v_code   text;
  v_tcode  text;
  v_order  uuid;
begin
  if not public.xmas_is_admin() then
    raise exception 'NO_AUTORIZADO' using errcode = '42501';
  end if;
  if char_length(v_name) < 3 or char_length(v_name) > 80 then
    raise exception 'NOMBRE_INVALIDO' using errcode = 'P0001';
  end if;
  if v_dni !~ '^\d{7,9}$' then
    raise exception 'DNI_INVALIDO' using errcode = 'P0001';
  end if;
  if v_phone <> '' and v_phone !~ '^\d{8,15}$' then
    raise exception 'TELEFONO_INVALIDO' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtext('xmas_sales'));

  select t.code, tr.name as tier into v_taken
    from public.xmas_tickets t
    join public.xmas_orders o on o.id = t.order_id
    join public.xmas_tiers tr on tr.id = t.tier_id
   where t.holder_dni = v_dni and o.status = 'approved'
   limit 1;
  if found then
    raise exception 'DNI_YA_REGISTRADO:%', v_dni using errcode = 'P0001';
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
                                  payment_method, status, expires_at, approved_at, approved_by,
                                  approved_via, admin_note)
  values (v_code, v_name, v_dni, v_phone, '', 1, 0, 0, 'guest', 'approved', now(), now(),
          auth.uid(), 'staff', v_note)
  returning id into v_order;

  insert into public.xmas_tickets (code, order_id, tier_id, price, seq, holder_name, holder_dni)
  values (v_tcode, v_order, 97, 0, 1, v_name, v_dni);

  return jsonb_build_object('ok', true, 'order_id', v_order, 'order_code', v_code, 'code', v_tcode,
                            'holder_name', v_name, 'holder_dni', v_dni, 'phone', v_phone);
end;
$$;

-- Anular una invitación (solo administrador)
create or replace function public.xmas_revoke_guest(p_order_id uuid)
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
     set status = 'rejected', admin_note = coalesce(admin_note || ' · ', '') || 'Invitación anulada'
   where id = p_order_id and payment_method = 'guest' and status = 'approved';
  return found;
end;
$$;

revoke all on function public.xmas_create_guest(text, text, text, text) from public, anon;
grant execute on function public.xmas_create_guest(text, text, text, text) to authenticated;
revoke all on function public.xmas_revoke_guest(uuid) from public, anon;
grant execute on function public.xmas_revoke_guest(uuid) to authenticated;
