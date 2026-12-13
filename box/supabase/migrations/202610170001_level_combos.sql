begin;

create table if not exists public.training_combos (
  id uuid primary key,
  center_id uuid not null references public.centers(id),
  training_level integer not null check (training_level between 1 and 5),
  name text not null check (length(btrim(name)) between 1 and 80),
  sequence text not null check (length(btrim(sequence)) between 1 and 500),
  version integer not null default 1 check (version > 0)
);
create index if not exists training_combos_center_level_idx on public.training_combos(center_id, training_level);
alter table public.training_combos enable row level security;
revoke all on public.training_combos from public, anon, authenticated;
grant select on public.training_combos to authenticated;
drop policy if exists training_combos_read on public.training_combos;
create policy training_combos_read on public.training_combos for select to authenticated using (
  public.account_is_active() and center_id = public.current_center_id()
  and public.current_account_role() in ('CENTER_OWNER', 'COACH')
);

do $$ begin
  if to_regprocedure('public.operations_snapshot_before_combos()') is null then
    alter function public.operations_snapshot() rename to operations_snapshot_before_combos;
  end if;
  if to_regprocedure('public.operations_mutate_before_combos(text,jsonb,text)') is null then
    alter function public.operations_mutate(text,jsonb,text) rename to operations_mutate_before_combos;
  end if;
end $$;
revoke all on function public.operations_mutate_before_combos(text,jsonb,text) from public, anon, authenticated;

create or replace function public.operations_snapshot()
returns jsonb language sql stable security invoker set search_path = public, auth as $$
  select public.operations_snapshot_before_combos() || jsonb_build_object('training_combos',
    coalesce((select jsonb_agg(to_jsonb(combo) order by combo.training_level, combo.name, combo.id)
      from public.training_combos combo), '[]'::jsonb));
$$;
revoke all on function public.operations_snapshot() from public, anon;
grant execute on function public.operations_snapshot() to authenticated;

create or replace function public.operations_mutate(p_operation text, p_input jsonb, p_request_id text)
returns jsonb language plpgsql security definer set search_path = public, auth, extensions as $$
declare
  actor public.accounts%rowtype;
  previous public.operation_requests%rowtype;
  combo public.training_combos%rowtype;
  identity uuid;
  expected_version integer;
  selected_level integer;
  combo_name text;
  combo_sequence text;
  signature text;
  before_state jsonb;
  result jsonb;
begin
  if p_operation is distinct from 'combo.save' then
    return public.operations_mutate_before_combos(p_operation, p_input, p_request_id);
  end if;
  actor := public.operations_actor();
  perform 1 from public.accounts where id = actor.id for share;
  actor := public.operations_actor();
  if actor.role <> 'CENTER_OWNER' then
    raise exception 'operation outside role' using errcode = '42501';
  end if;
  perform public.operations_text(to_jsonb(p_request_id), 'request_id', 128);
  if jsonb_typeof(p_input) is distinct from 'object' or exists (
    select 1 from jsonb_object_keys(p_input) field where field not in ('id','version','training_level','name','sequence')
  ) then raise exception 'invalid combo input' using errcode = '22023'; end if;
  identity := public.operations_text(p_input->'id', 'id', 36)::uuid;
  expected_version := public.operations_integer(p_input->'version', 0, 2147483647)::integer;
  selected_level := public.operations_integer(p_input->'training_level', 1, 5)::integer;
  combo_name := public.operations_text(p_input->'name', 'name', 80);
  combo_sequence := public.operations_text(p_input->'sequence', 'sequence', 500);
  signature := encode(extensions.digest(jsonb_build_array(p_operation,p_input)::text, 'sha256'), 'hex');
  perform pg_advisory_xact_lock(hashtextextended(actor.id::text || ':' || p_request_id, 0));
  select * into previous from public.operation_requests where actor_id = actor.id and request_id = p_request_id;
  if found then
    if previous.center_id <> actor.center_id or previous.fingerprint <> signature then
      raise exception 'request_id already used for different input' using errcode = '23505';
    end if;
    return previous.result;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('combo:' || identity::text, 0));
  select * into combo from public.training_combos where id = identity for update;
  if found and combo.center_id <> actor.center_id then
    raise exception 'combo outside center' using errcode = '42501';
  end if;
  if expected_version <> coalesce(combo.version, 0) then
    raise exception 'stale combo version' using errcode = '23505';
  end if;
  before_state := coalesce(to_jsonb(combo), '{}'::jsonb);
  insert into public.training_combos(id, center_id, training_level, name, sequence, version)
    values(identity, actor.center_id, selected_level, combo_name, combo_sequence, 1)
    on conflict(id) do update set training_level = excluded.training_level, name = excluded.name,
      sequence = excluded.sequence, version = training_combos.version + 1
    returning to_jsonb(training_combos.*) into result;
  insert into public.operation_audit(id, center_id, actor_id, operation, target_id, before_state, after_state, created_at)
    values(extensions.gen_random_uuid(), actor.center_id, actor.id, p_operation, identity::text, before_state, result, now());
  insert into public.operation_requests(actor_id, request_id, center_id, fingerprint, result, created_at)
    values(actor.id, p_request_id, actor.center_id, signature, result, now());
  return result;
end $$;
revoke all on function public.operations_mutate(text,jsonb,text) from public, anon;
grant execute on function public.operations_mutate(text,jsonb,text) to authenticated;

commit;
