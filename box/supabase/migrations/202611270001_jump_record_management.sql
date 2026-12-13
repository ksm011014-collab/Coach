begin;

do $$ begin
  if to_regprocedure('public.operations_mutate_before_jump_delete(text,jsonb,text)') is null then
    alter function public.operations_mutate(text,jsonb,text) rename to operations_mutate_before_jump_delete;
  end if;
  if to_regprocedure('public.platform_screen_snapshot_before_jump_records(uuid,uuid)') is null then
    alter function public.platform_screen_snapshot(uuid,uuid) rename to platform_screen_snapshot_before_jump_records;
  end if;
end $$;
revoke all on function public.operations_mutate_before_jump_delete(text,jsonb,text) from public,anon,authenticated;
revoke all on function public.platform_screen_snapshot_before_jump_records(uuid,uuid) from public,anon,authenticated;

create or replace function public.platform_screen_snapshot(p_center_id uuid,p_member_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path=public,auth as $$
declare result jsonb;
begin
  result := public.platform_screen_snapshot_before_jump_records(p_center_id,p_member_id);
  return result || jsonb_build_object('jump_sessions',coalesce((select jsonb_agg(to_jsonb(session) order by session.started_at desc)
    from public.jump_sessions session where session.center_id=p_center_id
      and (p_member_id is null or session.member_id=p_member_id)),'[]'::jsonb));
end $$;
revoke all on function public.platform_screen_snapshot(uuid,uuid) from public,anon;
grant execute on function public.platform_screen_snapshot(uuid,uuid) to authenticated;

create or replace function public.operations_mutate(p_operation text,p_input jsonb,p_request_id text)
returns jsonb language plpgsql security definer set search_path=public,auth,extensions as $$
declare
  actor public.accounts%rowtype;
  session public.jump_sessions%rowtype;
  previous public.operation_requests%rowtype;
  identity uuid;
  signature text;
  result jsonb;
begin
  if p_operation is distinct from 'jump.delete' then
    return public.operations_mutate_before_jump_delete(p_operation,p_input,p_request_id);
  end if;
  actor := public.operations_actor();
  perform 1 from public.accounts where id=actor.id for share;
  actor := public.operations_actor();
  if actor.role not in ('CENTER_OWNER','COACH','MEMBER') then
    raise exception 'operation outside role' using errcode='42501';
  end if;
  perform public.operations_text(to_jsonb(p_request_id),'request_id',128);
  if jsonb_typeof(p_input) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_input) field where field <> 'id') then
    raise exception 'invalid delete input' using errcode='22023';
  end if;
  identity := public.operations_text(p_input->'id','id',36)::uuid;
  signature := encode(extensions.digest(jsonb_build_array(p_operation,p_input)::text,'sha256'),'hex');
  perform pg_advisory_xact_lock(hashtextextended(actor.id::text || ':' || p_request_id,0));
  select * into previous from public.operation_requests where actor_id=actor.id and request_id=p_request_id;
  if found then
    if previous.center_id is distinct from actor.center_id or previous.fingerprint <> signature then
      raise exception 'request_id already used for different input' using errcode='23505';
    end if;
    return previous.result;
  end if;
  select * into session from public.jump_sessions where id=identity for update;
  if not found or session.center_id is distinct from actor.center_id
    or (actor.role='MEMBER' and session.member_id<>actor.id) then
    raise exception 'record outside scope' using errcode='42501';
  end if;
  delete from public.jump_sessions where id=identity;
  result := jsonb_build_object('id',identity,'deleted',true);
  insert into public.operation_audit(id,center_id,actor_id,operation,target_id,before_state,after_state,created_at)
    values(extensions.gen_random_uuid(),actor.center_id,actor.id,p_operation,identity::text,to_jsonb(session),result,now());
  insert into public.operation_requests(actor_id,request_id,center_id,fingerprint,result,created_at)
    values(actor.id,p_request_id,actor.center_id,signature,result,now());
  return result;
end $$;
revoke all on function public.operations_mutate(text,jsonb,text) from public,anon;
grant execute on function public.operations_mutate(text,jsonb,text) to authenticated;

commit;
