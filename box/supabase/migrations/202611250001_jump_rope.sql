begin;

create table if not exists public.jump_sessions (
  id uuid primary key default extensions.gen_random_uuid(),
  center_id uuid not null references public.centers(id),
  member_id uuid not null references public.accounts(id),
  actor_id uuid not null references public.accounts(id),
  request_id text not null check (length(request_id) between 1 and 128),
  started_at timestamptz not null,
  duration_ms integer not null check (duration_ms between 1 and 14400000),
  jump_count integer not null check (jump_count between 0 and 100000),
  pace numeric generated always as (jump_count::numeric * 60000 / duration_ms) stored,
  created_at timestamptz not null default now(),
  unique(actor_id, request_id)
);
create index if not exists jump_sessions_member_date on public.jump_sessions(center_id, member_id, started_at desc);
alter table public.jump_sessions enable row level security;
revoke all on public.jump_sessions from public, anon, authenticated;
grant select on public.jump_sessions to authenticated;
drop policy if exists jump_sessions_read on public.jump_sessions;
create policy jump_sessions_read on public.jump_sessions for select to authenticated using (
  public.account_is_active() and center_id = public.current_center_id()
  and (public.current_account_role() in ('CENTER_OWNER', 'COACH')
    or (public.current_account_role() = 'MEMBER' and member_id = auth.uid()))
);

do $$ begin
  if to_regprocedure('public.operations_snapshot_before_jumps()') is null then
    alter function public.operations_snapshot() rename to operations_snapshot_before_jumps;
  end if;
  if to_regprocedure('public.operations_mutate_before_jumps(text,jsonb,text)') is null then
    alter function public.operations_mutate(text,jsonb,text) rename to operations_mutate_before_jumps;
  end if;
end $$;
create or replace function public.operations_snapshot()
returns jsonb language sql stable security invoker set search_path = public, auth as $$
  select public.operations_snapshot_before_jumps() || jsonb_build_object('jump_sessions',
    coalesce((select jsonb_agg(to_jsonb(session) order by session.started_at desc)
      from public.jump_sessions session), '[]'::jsonb));
$$;
revoke all on function public.operations_snapshot() from public, anon;
grant execute on function public.operations_snapshot() to authenticated;

revoke all on function public.operations_mutate_before_jumps(text,jsonb,text) from public, anon, authenticated;
create or replace function public.operations_mutate(p_operation text, p_input jsonb, p_request_id text)
returns jsonb language plpgsql security definer set search_path = public, auth, extensions as $$
declare
  actor public.accounts%rowtype;
  member public.accounts%rowtype;
  saved public.jump_sessions%rowtype;
  member_identity uuid;
  started timestamptz;
  duration integer;
  jumps integer;
begin
  if p_operation is distinct from 'jump.save' then
    return public.operations_mutate_before_jumps(p_operation, p_input, p_request_id);
  end if;
  actor := public.operations_actor();
  perform 1 from public.accounts where id = actor.id for share;
  actor := public.operations_actor();
  if actor.role not in ('CENTER_OWNER','COACH','MEMBER') then
    raise exception 'operation outside role' using errcode = '42501';
  end if;
  perform public.operations_text(to_jsonb(p_request_id), 'request_id', 128);
  if jsonb_typeof(p_input) is distinct from 'object' or exists (
    select 1 from jsonb_object_keys(p_input) field where field not in ('member_id','started_at','duration_ms','jump_count')
  ) then raise exception 'invalid jump input' using errcode = '22023'; end if;
  member_identity := public.operations_text(p_input->'member_id', 'member_id', 36)::uuid;
  started := public.operations_text(p_input->'started_at', 'started_at', 40)::timestamptz;
  duration := public.operations_integer(p_input->'duration_ms', 1, 14400000)::integer;
  jumps := public.operations_integer(p_input->'jump_count', 0, 100000)::integer;
  if not isfinite(started) or started > now() + interval '5 minutes' then
    raise exception 'invalid start time' using errcode = '22023';
  end if;
  select * into member from public.accounts where id = member_identity for share;
  if not found or member.role <> 'MEMBER' or member.status <> 'ACTIVE'
    or member.center_id is distinct from actor.center_id
    or (actor.role = 'MEMBER' and member.id <> actor.id) then
    raise exception 'member outside scope' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(actor.id::text || ':jump:' || p_request_id, 0));
  select * into saved from public.jump_sessions where actor_id = actor.id and request_id = p_request_id;
  if found then
    if saved.center_id is distinct from actor.center_id or saved.member_id <> member_identity
      or saved.started_at <> started or saved.duration_ms <> duration or saved.jump_count <> jumps then
      raise exception 'request_id already used for different input' using errcode = '23505';
    end if;
    return to_jsonb(saved);
  end if;
  insert into public.jump_sessions(center_id, member_id, actor_id, request_id, started_at, duration_ms, jump_count)
    values(actor.center_id, member_identity, actor.id, p_request_id, started, duration, jumps) returning * into saved;
  insert into public.operation_audit(id, center_id, actor_id, operation, target_id, before_state, after_state, created_at)
    values(extensions.gen_random_uuid(), actor.center_id, actor.id, p_operation, saved.id::text, '{}'::jsonb, to_jsonb(saved), now());
  return to_jsonb(saved);
end $$;
revoke all on function public.operations_mutate(text,jsonb,text) from public, anon;
grant execute on function public.operations_mutate(text,jsonb,text) to authenticated;

commit;
