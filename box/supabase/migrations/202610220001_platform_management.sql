begin;

create or replace function public.operations_actor()
returns public.accounts language plpgsql stable security definer set search_path=public,auth as $$
declare actor public.accounts%rowtype;
begin
  select * into actor from public.accounts where id=auth.uid() and public.account_is_active()
    and role in ('PLATFORM_ADMIN','CENTER_OWNER','COACH','MEMBER');
  if actor.id is null then raise exception 'active operational account required' using errcode='42501'; end if;
  if actor.role='PLATFORM_ADMIN' then
    actor.center_id := nullif(current_setting('app.platform_center',true),'')::uuid;
    if actor.center_id is null or not exists(select 1 from public.centers where id=actor.center_id) then
      raise exception 'select an operational center' using errcode='42501';
    end if;
  end if;
  return actor;
end $$;

create or replace function public.platform_operations_mutate(p_center_id uuid,p_operation text,p_input jsonb,p_request_id text)
returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare result jsonb; previous_center text;
begin
  perform public.require_platform_admin();
  if not exists(select 1 from public.centers where id=p_center_id) then
    raise exception 'center not found' using errcode='P0002';
  end if;
  previous_center := current_setting('app.platform_center',true);
  perform set_config('app.platform_center',p_center_id::text,true);
  result := public.operations_mutate(p_operation,p_input,p_request_id);
  perform set_config('app.platform_center',coalesce(previous_center,''),true);
  return result;
end $$;
revoke all on function public.platform_operations_mutate(uuid,text,jsonb,text) from public,anon;
grant execute on function public.platform_operations_mutate(uuid,text,jsonb,text) to authenticated;

create or replace function public.platform_registration_prepare(p_center_id uuid,p_input jsonb,p_request_id text,p_secret_fingerprint text)
returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare result jsonb; previous_center text;
begin
  perform public.require_platform_admin();
  if not exists(select 1 from public.centers where id=p_center_id) then
    raise exception 'center not found' using errcode='P0002';
  end if;
  previous_center := current_setting('app.platform_center',true);
  perform set_config('app.platform_center',p_center_id::text,true);
  result := public.operations_registration_prepare(p_input,p_request_id,p_secret_fingerprint);
  perform set_config('app.platform_center',coalesce(previous_center,''),true);
  return result;
end $$;
revoke all on function public.platform_registration_prepare(uuid,jsonb,text,text) from public,anon;
grant execute on function public.platform_registration_prepare(uuid,jsonb,text,text) to authenticated;

create or replace function public.operations_mutate_before_combos(p_operation text,p_input jsonb,p_request_id text)
returns jsonb language plpgsql security definer set search_path=public,auth,extensions as $$
declare
  actor public.accounts%rowtype;
  previous public.operation_requests%rowtype;
  product public.operation_products%rowtype;
  details public.operation_center_details%rowtype;
  member public.operation_members%rowtype;
  pass public.operation_passes%rowtype;
  visit public.operation_attendance%rowtype;
  payment public.operation_payments%rowtype;
  identity uuid;
  start_day date;
  end_day date;
  event_day date;
  today date;
  zone text;
  action text;
  reason text;
  kind text;
  adjustment_amount bigint;
  refunded bigint;
  expected_version integer;
  before_state jsonb:='{}';
  result jsonb;
  signature text;
begin
  actor:=public.operations_actor();
  if actor.role='MEMBER' or (p_operation in ('product.save','payment.register','payment.adjust','member.delete','center.save') and actor.role not in ('CENTER_OWNER','PLATFORM_ADMIN')) then
    raise exception 'operation outside role' using errcode='42501';
  end if;
  if p_operation is null or p_operation not in ('product.save','pass.assign','pass.change','attendance.mark','attendance.cancel','payment.register','payment.adjust','note.add','member.update','member.delete','center.save') then
    raise exception 'unsupported operation' using errcode='22023';
  end if;
  perform public.operations_text(to_jsonb(p_request_id),'request_id',128);
  if jsonb_typeof(p_input) is distinct from 'object' then raise exception 'input object required' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor.id::text||':'||p_request_id,0));
  perform 1 from public.accounts where id=actor.id for share;
  actor:=public.operations_actor();
  signature:=jsonb_build_array(p_operation,p_input)::text;
  select * into previous from public.operation_requests where actor_id=actor.id and request_id=p_request_id;
  if found then
    if previous.center_id<>actor.center_id or previous.fingerprint<>encode(extensions.digest(signature,'sha256'),'hex') then
      raise exception 'request_id already used for different input' using errcode='23505';
    end if;
    return previous.result;
  end if;
  select timezone into zone from public.operation_centers where center_id=actor.center_id;
  today:=(now() at time zone coalesce(zone,'Asia/Seoul'))::date;
  identity:=coalesce(nullif(p_input->>'id','')::uuid,extensions.gen_random_uuid());
  if p_operation<>'center.save' and p_input ? 'id' and nullif(p_input->>'id','') is not null then
    expected_version:=public.operations_integer(p_input->'version',1,2147483647)::integer;
  end if;
  if p_operation='center.save' then
    if (p_input ? 'id' and p_input->>'id'<>actor.center_id::text) or (p_input ? 'center_id' and p_input->>'center_id'<>actor.center_id::text) then raise exception 'center outside scope' using errcode='42501'; end if;
    identity:=actor.center_id;
    perform 1 from public.centers where id=identity for update;
    select * into details from public.operation_center_details where id=identity for update;
    expected_version:=public.operations_integer(p_input->'version',0,2147483647)::integer;
    if expected_version<>coalesce(details.version,0) then raise exception 'stale center version' using errcode='23505'; end if;
    before_state:=coalesce(to_jsonb(details),'{}'::jsonb);
    if exists(select 1 from jsonb_each(p_input) field(key,value) where key in ('phone','address','weekday_hours','weekend_hours') and jsonb_typeof(value)<>'string') then raise exception 'invalid center field' using errcode='22023'; end if;
    insert into public.operation_center_details(id,center_id,phone,address,weekday_hours,weekend_hours,version)
      values(identity,identity,trim(coalesce(p_input->>'phone',details.phone,'')),trim(coalesce(p_input->>'address',details.address,'')),trim(coalesce(p_input->>'weekday_hours',details.weekday_hours,'')),trim(coalesce(p_input->>'weekend_hours',details.weekend_hours,'')),expected_version+1)
      on conflict(id) do update set phone=excluded.phone,address=excluded.address,weekday_hours=excluded.weekday_hours,weekend_hours=excluded.weekend_hours,version=excluded.version
      returning to_jsonb(operation_center_details.*) into result;
  elsif p_operation='product.save' then
    select * into product from public.operation_products where id=identity and center_id=actor.center_id for update;
    if nullif(p_input->>'id','') is not null and product.id is null then raise exception 'product not found' using errcode='P0002'; end if;
    if product.id is not null and product.version<>expected_version then raise exception 'stale product version' using errcode='23505'; end if;
    before_state:=coalesce(to_jsonb(product),'{}');
    kind:=p_input->>'kind';
    if kind is null or kind not in ('PERIOD','COUNT','TRIAL') then raise exception 'invalid product kind' using errcode='22023'; end if;
    insert into public.operation_products(id,center_id,name,kind,days,count,price,version)
      values(identity,actor.center_id,public.operations_text(p_input->'name','name',100),kind,
        public.operations_integer(p_input->'days',1,36500),public.operations_integer(p_input->'count',case when kind='PERIOD' then 0 else 1 end,1000000),
        public.operations_integer(p_input->'price'),coalesce(product.version,0)+1)
      on conflict(id) do update set name=excluded.name,kind=excluded.kind,days=excluded.days,count=excluded.count,price=excluded.price,version=excluded.version
      returning to_jsonb(operation_products.*) into result;
  elsif p_operation in ('pass.assign','attendance.mark','payment.register','note.add') then
    select * into member from public.operation_members where member_id=(p_input->>'member_id')::uuid and center_id=actor.center_id for update;
    if member.member_id is null then raise exception 'member not found' using errcode='P0002'; end if;
    if p_operation<>'attendance.mark' and member.deleted_on is not null then raise exception 'member is deleted' using errcode='23505'; end if;
    if p_operation in ('pass.assign','payment.register') then
      select * into product from public.operation_products where id=(p_input->>'product_id')::uuid and center_id=actor.center_id for share;
      if product.id is null then raise exception 'product not found' using errcode='P0002'; end if;
    end if;
    if p_operation='pass.assign' then
      start_day:=public.operations_day(p_input->>'start_on');
      end_day:=case when nullif(p_input->>'end_on','') is null then start_day+product.days-1 else public.operations_day(p_input->>'end_on') end;
      reason:=public.operations_text(p_input->'reason','reason');
      insert into public.operation_passes(id,center_id,member_id,product_id,start_on,end_on,remaining,status)
        values(identity,actor.center_id,member.member_id,product.id,start_day,end_day,case when product.kind='PERIOD' then null else product.count end,'ACTIVE') returning * into pass;
      insert into public.operation_pass_history(id,center_id,pass_id,action,reason,author_id,at,end_on,author_name)
        values(extensions.gen_random_uuid(),actor.center_id,identity,'ASSIGN',reason,actor.id,now(),end_day,actor.display_name);
      result:=to_jsonb(pass);
    elsif p_operation='attendance.mark' then
      event_day:=public.operations_day(p_input->>'visited_on');
      if event_day>today or member.joined_on is null or member.joined_on>event_day or member.deleted_on<=event_day then
        raise exception 'member was not registered on this date' using errcode='22023';
      end if;
      insert into public.operation_attendance(id,center_id,member_id,visited_on,status,reason,created_at)
        values(identity,actor.center_id,member.member_id,event_day,'PRESENT',public.operations_text(p_input->'reason','reason'),now()) returning to_jsonb(operation_attendance.*) into result;
    elsif p_operation='payment.register' then
      kind:=p_input->>'status';
      if kind is null or kind not in ('PAID','UNPAID') then raise exception 'invalid payment status' using errcode='22023'; end if;
      event_day:=case when kind='PAID' then public.operations_day(p_input->>'paid_on') else null end;
      if event_day>today then raise exception 'future payment' using errcode='22023'; end if;
      insert into public.operation_payments(id,center_id,member_id,product_id,amount,method,paid_on,status)
        values(identity,actor.center_id,member.member_id,product.id,public.operations_integer(p_input->'amount',1),p_input->>'method',event_day,kind) returning to_jsonb(operation_payments.*) into result;
    else
      insert into public.operation_notes(id,center_id,member_id,content,author_id,created_at,author_name)
        values(identity,actor.center_id,member.member_id,public.operations_text(p_input->'content','content',2000),actor.id,now(),actor.display_name) returning to_jsonb(operation_notes.*) into result;
    end if;
  elsif p_operation='pass.change' then
    select * into pass from public.operation_passes where id=identity and center_id=actor.center_id for update;
    if pass.id is null then raise exception 'pass not found' using errcode='P0002'; end if;
    if pass.version<>expected_version then raise exception 'stale pass version' using errcode='23505'; end if;
    select * into member from public.operation_members where member_id=pass.member_id for update;
    if member.deleted_on is not null then raise exception 'member is deleted' using errcode='23505'; end if;
    before_state:=to_jsonb(pass); action:=p_input->>'action'; reason:=public.operations_text(p_input->'reason','reason');
    if action is null or action not in ('PAUSE','RESUME','EXTEND','CANCEL') then raise exception 'invalid pass action' using errcode='22023'; end if;
    if pass.status='CANCELLED' or (action='PAUSE' and pass.status<>'ACTIVE') or (action='RESUME' and pass.status<>'PAUSED') then raise exception 'invalid pass state' using errcode='23505'; end if;
    end_day:=pass.end_on;
    if action='EXTEND' then
      end_day:=public.operations_day(p_input->>'end_on');
      if end_day<=pass.end_on then raise exception 'extension must move date forward' using errcode='22023'; end if;
    end if;
    update public.operation_passes set end_on=end_day,status=case action when 'PAUSE' then 'PAUSED' when 'RESUME' then 'ACTIVE' when 'CANCEL' then 'CANCELLED' else status end,version=version+1 where id=identity returning to_jsonb(operation_passes.*) into result;
    insert into public.operation_pass_history(id,center_id,pass_id,action,reason,author_id,at,previous_end_on,end_on,author_name)
      values(extensions.gen_random_uuid(),actor.center_id,identity,action,reason,actor.id,now(),pass.end_on,end_day,actor.display_name);
  elsif p_operation='attendance.cancel' then
    select * into visit from public.operation_attendance where id=identity and center_id=actor.center_id for update;
    if visit.id is null then raise exception 'attendance not found' using errcode='P0002'; end if;
    if visit.version<>expected_version or visit.status<>'PRESENT' then raise exception 'stale attendance state' using errcode='23505'; end if;
    before_state:=to_jsonb(visit);
    update public.operation_attendance set status='CANCELLED',reason=public.operations_text(p_input->'reason','reason'),cancelled_at=now(),version=version+1 where id=identity returning to_jsonb(operation_attendance.*) into result;
  elsif p_operation='payment.adjust' then
    select * into payment from public.operation_payments where id=identity and center_id=actor.center_id for update;
    if payment.id is null then raise exception 'payment not found' using errcode='P0002'; end if;
    if payment.version<>expected_version or payment.status in ('CANCELLED','REFUNDED') then raise exception 'stale payment state' using errcode='23505'; end if;
    action:=p_input->>'action'; event_day:=public.operations_day(p_input->>'on'); reason:=public.operations_text(p_input->'reason','reason');
    if action is null or action not in ('CANCEL','REFUND') or event_day>today or event_day<payment.paid_on then raise exception 'invalid payment adjustment' using errcode='22023'; end if;
    select coalesce(sum(adjustment.amount),0) into refunded from public.operation_adjustments adjustment where payment_id=identity;
    adjustment_amount:=case when action='REFUND' then public.operations_integer(p_input->'amount',1) else 0 end;
    if (action='REFUND' and (payment.paid_on is null or adjustment_amount+refunded>payment.amount)) or (action='CANCEL' and refunded>0) then raise exception 'invalid refund balance' using errcode='22023'; end if;
    before_state:=to_jsonb(payment);
    update public.operation_payments set status=case when action='CANCEL' then 'CANCELLED' when adjustment_amount+refunded=operation_payments.amount then 'REFUNDED' else 'PARTIAL_REFUND' end,version=version+1 where id=identity returning to_jsonb(operation_payments.*) into result;
    insert into public.operation_adjustments(id,center_id,payment_id,action,amount,reason,on_date,author_id,at,author_name)
      values(extensions.gen_random_uuid(),actor.center_id,identity,action,adjustment_amount,reason,event_day,actor.id,now(),actor.display_name);
  else
    select * into member from public.operation_members where member_id=identity and center_id=actor.center_id for update;
    if member.member_id is null then raise exception 'member not found' using errcode='P0002'; end if;
    if member.version<>expected_version or member.deleted_on is not null then raise exception 'stale member state' using errcode='23505'; end if;
    before_state:=to_jsonb(member);
    if p_operation='member.delete' then
      reason:=public.operations_text(p_input->'reason','reason');
      update public.operation_members set deleted_on=today,version=version+1 where member_id=identity returning to_jsonb(operation_members.*)||jsonb_build_object('reason',reason) into result;
      update public.accounts set status='SUSPENDED',token_version=token_version+1 where id=identity;
    else
      event_day:=coalesce(nullif(p_input->>'joined_on','')::date,member.joined_on);
      if event_day is distinct from member.joined_on then
        event_day:=public.operations_day(p_input->>'joined_on');
        reason:=public.operations_text(p_input->'reason','registration correction reason');
        if event_day>today or exists(select 1 from public.operation_attendance where member_id=identity and visited_on<event_day) then raise exception 'registration excludes existing attendance' using errcode='22023'; end if;
      end if;
      if nullif(p_input->>'pass_id','') is not null then
        select * into pass from public.operation_passes where id=(p_input->>'pass_id')::uuid and center_id=actor.center_id for update;
        if pass.id is null then raise exception 'pass not found' using errcode='P0002'; end if;
        if pass.member_id<>identity then raise exception 'pass does not belong to member' using errcode='42501'; end if;
        if pass.status='CANCELLED' or pass.version<>public.operations_integer(p_input->'pass_version',1) then raise exception 'stale or cancelled pass' using errcode='23505'; end if;
        end_day:=public.operations_day(p_input->>'end_on');
        if end_day<pass.start_on then raise exception 'end date precedes start date' using errcode='22023'; end if;
        if end_day<>pass.end_on then
          reason:=public.operations_text(p_input->'reason','expiry change reason');
          update public.operation_passes set end_on=end_day,version=version+1 where id=pass.id;
          insert into public.operation_pass_history(id,center_id,pass_id,action,reason,author_id,at,previous_end_on,end_on,author_name)
            values(extensions.gen_random_uuid(),actor.center_id,pass.id,'SET_END',reason,actor.id,now(),pass.end_on,end_day,actor.display_name);
        end if;
      elsif nullif(p_input->>'end_on','') is not null then
        raise exception 'select a pass before editing its end date' using errcode='22023';
      end if;
      perform public.update_member_profile(profile.id,(select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) from jsonb_each(p_input) where key in ('name','phone','birthdate','gender','height_cm','weight_kg','stance','injury_note','training_level')))
        from public.member_profiles profile where profile.user_id=identity;
      update public.operation_members set joined_on=event_day,version=member.version+1 where member_id=identity returning to_jsonb(operation_members.*) into result;
    end if;
  end if;
  insert into public.operation_audit(id,center_id,actor_id,operation,target_id,before_state,after_state,created_at)
    values(extensions.gen_random_uuid(),actor.center_id,actor.id,p_operation,identity::text,before_state,result,now());
  insert into public.operation_requests(actor_id,request_id,center_id,fingerprint,result,created_at)
    values(actor.id,p_request_id,actor.center_id,encode(extensions.digest(signature,'sha256'),'hex'),result,now());
  return result;
end $$;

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
  if actor.role not in ('CENTER_OWNER','PLATFORM_ADMIN') then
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

create or replace function public.operations_registration_prepare(p_input jsonb,p_request_id text,p_secret_fingerprint text)
returns jsonb language plpgsql security definer set search_path=public,auth,extensions as $$
declare
  actor public.accounts%rowtype;
  existing public.operation_registrations%rowtype;
  nonce uuid;
  product public.operation_products%rowtype;
  username text;
  display_name text;
  zone text;
  today date;
  joined date;
  start_day date;
  end_day date;
  profile_patch jsonb;
begin
  actor:=public.operations_actor();
  if actor.role not in ('CENTER_OWNER','PLATFORM_ADMIN') then raise exception 'center owner required' using errcode='42501'; end if;
  perform 1 from public.accounts where id=actor.id for share;
  actor:=public.operations_actor();
  perform public.operations_text(to_jsonb(p_request_id),'request_id',128);
  if p_secret_fingerprint is null or p_secret_fingerprint !~ '^[a-f0-9]{64}$' then raise exception 'invalid credential fingerprint' using errcode='22023'; end if;
  if jsonb_typeof(p_input) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_input) key
    where key not in ('username','email','name','phone','birthdate','gender','height_cm','weight_kg','stance','injury_note','training_level','joined_on','product_id','start_on','end_on')) then
    raise exception 'invalid registration input' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(actor.id::text||':'||p_request_id,0));
  select * into existing from public.operation_registrations where actor_id=actor.id and request_id=p_request_id for update;
  if found then
    if existing.center_id<>actor.center_id or existing.input<>p_input or existing.secret_fingerprint<>p_secret_fingerprint then
      raise exception 'request_id already used for different registration' using errcode='23505';
    end if;
    if existing.result is not null then return jsonb_build_object('result',existing.result); end if;
    if existing.actor_version<>actor.token_version then raise exception 'registration actor authorization changed' using errcode='42501'; end if;
    update public.account_provisioning set expires_at=now()+interval '10 minutes' where account_provisioning.nonce=existing.nonce;
    return jsonb_build_object('nonce',existing.nonce);
  end if;
  if exists(select 1 from public.operation_requests where actor_id=actor.id and request_id=p_request_id) then
    raise exception 'request_id is already used' using errcode='23505';
  end if;
  username:=lower(public.operations_text(p_input->'username','username',20));
  if username !~ '^[a-z0-9_]{4,20}$' then raise exception 'invalid username' using errcode='22023'; end if;
  display_name:=public.operations_text(p_input->'name','name',100);
  if p_input ? 'email' and (jsonb_typeof(p_input->'email')<>'string' or length(p_input->>'email')>254) then raise exception 'invalid contact email' using errcode='22023'; end if;
  if exists(select 1 from jsonb_each(p_input) field(key,value)
    where (key in ('phone','gender','stance','injury_note') and jsonb_typeof(value)<>'string')
      or (key in ('height_cm','weight_kg','training_level') and (jsonb_typeof(value)<>'number' or value::text !~ '^\d+$'))
      or (key='birthdate' and jsonb_typeof(value) not in ('string','null'))) then
    raise exception 'invalid profile field type' using errcode='22023';
  end if;
  if length(p_input->>'phone')>40 or length(p_input->>'gender')>40 or length(p_input->>'injury_note')>2000 then raise exception 'invalid profile length' using errcode='22023'; end if;
  if nullif(p_input->>'birthdate','') is not null then perform public.operations_day(p_input->>'birthdate'); end if;
  if p_input ? 'height_cm' then perform public.operations_integer(p_input->'height_cm',100,250); end if;
  if p_input ? 'weight_kg' then perform public.operations_integer(p_input->'weight_kg',25,300); end if;
  if p_input ? 'training_level' then perform public.operations_integer(p_input->'training_level',1,5); end if;
  if p_input ? 'stance' and p_input->>'stance' not in ('orthodox','southpaw') then raise exception 'invalid stance' using errcode='22023'; end if;
  select timezone into zone from public.operation_centers where center_id=actor.center_id;
  today:=(now() at time zone coalesce(zone,'Asia/Seoul'))::date;
  joined:=case when nullif(p_input->>'joined_on','') is null then today else public.operations_day(p_input->>'joined_on') end;
  if joined>today then raise exception 'future registration date' using errcode='22023'; end if;
  if nullif(p_input->>'product_id','') is not null then
    select * into product from public.operation_products where id=(p_input->>'product_id')::uuid and center_id=actor.center_id for share;
    if product.id is null then raise exception 'product not found' using errcode='P0002'; end if;
    start_day:=case when nullif(p_input->>'start_on','') is null then joined else public.operations_day(p_input->>'start_on') end;
    end_day:=case when nullif(p_input->>'end_on','') is null then start_day+product.days-1 else public.operations_day(p_input->>'end_on') end;
    if end_day<start_day then raise exception 'invalid pass dates' using errcode='22023'; end if;
  end if;
  nonce:=extensions.gen_random_uuid();
  insert into public.account_provisioning(nonce,username,contact_email,display_name,role,center_id,created_by,creator_token_version)
    values(nonce,username::extensions.citext,coalesce(p_input->>'email',''),display_name,'MEMBER',actor.center_id,actor.id,actor.token_version);
  insert into public.operation_registrations(actor_id,request_id,center_id,actor_version,nonce,input,prepared_fields,secret_fingerprint)
    values(actor.id,p_request_id,actor.center_id,actor.token_version,nonce,p_input,
      jsonb_build_object('joined_on',joined,'start_on',start_day,'end_on',end_day,'remaining',case when product.kind='PERIOD' then null else product.count end),p_secret_fingerprint);
  return jsonb_build_object('nonce',nonce);
end $$;

create or replace function public.update_member_profile(
  p_profile_id uuid,
  p_patch jsonb
)
returns setof public.member_profiles
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor public.accounts%rowtype;
  target public.member_profiles%rowtype;
  updated_target public.member_profiles%rowtype;
  unexpected_key text;
begin
  select * into actor from public.accounts where id = auth.uid() and public.account_is_active();
  select * into target from public.member_profiles where id = p_profile_id for update;
  if actor.id is null then
    raise exception 'active training account required' using errcode='42501';
  end if;
  if target.id is null then
    raise exception 'member profile not found';
  end if;
  if actor.role <> 'PLATFORM_ADMIN' and (target.center_id is distinct from actor.center_id or (target.user_id <> actor.id
     and actor.role not in ('CENTER_OWNER', 'COACH'))) then
    raise exception 'member profile is outside your access scope' using errcode='42501';
  end if;

  if p_patch is null or jsonb_typeof(p_patch)<>'object' then
    raise exception 'profile patch must be an object' using errcode='22023';
  end if;

  select key into unexpected_key
  from jsonb_object_keys(p_patch) as keys(key)
  where key not in (
    'name', 'phone', 'birthdate', 'gender', 'height_cm', 'weight_kg',
    'reach_cm', 'stance', 'injury_note', 'training_level'
  )
  limit 1;
  if unexpected_key is not null then
    raise exception 'unsupported profile field: %', unexpected_key;
  end if;
  if actor.role = 'MEMBER' and (p_patch ? 'reach_cm' or p_patch ? 'training_level') then
    raise exception 'members cannot change reach or training level' using errcode='42501';
  end if;

  if exists(select 1 from jsonb_each(p_patch) as field(key,value)
    where (key in ('name','phone','gender','stance','injury_note') and jsonb_typeof(value)<>'string')
       or (key in ('height_cm','weight_kg','reach_cm','training_level')
           and (jsonb_typeof(value)<>'number' or value::text !~ '^[0-9]+$'))
       or (key='birthdate' and jsonb_typeof(value) not in ('string','null'))) then
    raise exception 'invalid profile field type' using errcode='22023';
  end if;
  if (p_patch ? 'name' and length(btrim(p_patch->>'name')) not between 1 and 100)
     or length(p_patch->>'phone')>40 or length(p_patch->>'gender')>40
     or length(p_patch->>'injury_note')>2000 then
    raise exception 'invalid profile field length' using errcode='22023';
  end if;

  update public.member_profiles
  set name = case when p_patch ? 'name' then btrim(p_patch ->> 'name') else name end,
      phone = case when p_patch ? 'phone' then p_patch ->> 'phone' else phone end,
      birthdate = case when p_patch ? 'birthdate' then nullif(p_patch ->> 'birthdate', '')::date else birthdate end,
      gender = case when p_patch ? 'gender' then p_patch ->> 'gender' else gender end,
      height_cm = case when p_patch ? 'height_cm' then (p_patch ->> 'height_cm')::integer else height_cm end,
      weight_kg = case when p_patch ? 'weight_kg' then (p_patch ->> 'weight_kg')::integer else weight_kg end,
      reach_cm = case when p_patch ? 'reach_cm' then (p_patch ->> 'reach_cm')::integer else reach_cm end,
      stance = case when p_patch ? 'stance' then p_patch ->> 'stance' else stance end,
      injury_note = case when p_patch ? 'injury_note' then p_patch ->> 'injury_note' else injury_note end,
      training_level = case when p_patch ? 'training_level' then (p_patch ->> 'training_level')::integer else training_level end,
      updated_at = now()
  where id = target.id
  returning * into updated_target;

  return next updated_target;
end
$$;

create or replace function public.start_training_session(
  p_user_id uuid, p_camera_config jsonb default '[]',
  p_focus text default 'free_training', p_request_id text default null
)
returns setof public.training_sessions language plpgsql security invoker
set search_path=public,auth as $$
declare
  target public.accounts%rowtype;
  previous public.training_sessions%rowtype;
begin
  if not public.account_is_active() then
    raise exception 'active account required' using errcode='42501';
  end if;
  if p_focus is null or length(p_focus) not between 1 and 100
     or p_camera_config is null or jsonb_typeof(p_camera_config)<>'array'
     or jsonb_array_length(p_camera_config)>3
     or (p_request_id is not null and length(p_request_id) not between 1 and 128) then
    raise exception 'invalid session request' using errcode='22023';
  end if;
  select * into target from public.accounts where id=p_user_id and status='ACTIVE';
  if not found or (public.current_account_role()<>'PLATFORM_ADMIN' and
    (target.center_id is distinct from public.current_center_id()
    or (public.current_account_role()='MEMBER' and target.id<>auth.uid()))) then
    raise exception 'target is outside training scope' using errcode='42501';
  end if;
  if p_request_id is not null then
    perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || ':' || p_request_id,0));
    select * into previous from public.training_sessions
      where created_by=auth.uid() and request_id=p_request_id;
    if found then
      if (previous.user_id,previous.camera_config,previous.focus)
         is distinct from (p_user_id,p_camera_config,p_focus) then
        raise exception 'request_id already used for another request' using errcode='23505';
      end if;
      return next previous;
      return;
    end if;
  end if;
  return query insert into public.training_sessions(user_id,center_id,camera_config,focus,created_by,request_id)
    values(target.id,target.center_id,p_camera_config,p_focus,auth.uid(),p_request_id)
    returning *;
end
$$;

create policy sessions_platform_insert on public.training_sessions for insert to authenticated with check (
  public.account_is_active() and public.current_account_role()='PLATFORM_ADMIN'
  and exists(select 1 from public.accounts target where target.id=user_id and target.center_id=training_sessions.center_id and target.role='MEMBER' and target.status='ACTIVE')
);
create policy sessions_platform_update on public.training_sessions for update to authenticated
  using(public.account_is_active() and public.current_account_role()='PLATFORM_ADMIN')
  with check(public.account_is_active() and public.current_account_role()='PLATFORM_ADMIN');
create policy sessions_platform_delete on public.training_sessions for delete to authenticated
  using(public.account_is_active() and public.current_account_role()='PLATFORM_ADMIN');

create function public.audit_platform_training()
returns trigger language plpgsql security definer set search_path=public,auth,extensions as $$
declare record_state jsonb;
begin
  if public.account_is_active() and public.current_account_role()='PLATFORM_ADMIN' then
    record_state := case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
    insert into public.operation_audit(id,center_id,actor_id,operation,target_id,before_state,after_state,created_at)
      values(extensions.gen_random_uuid(),(record_state->>'center_id')::uuid,auth.uid(),'session.'||lower(tg_op),record_state->>'id',
        case when tg_op='INSERT' then '{}'::jsonb else to_jsonb(old) end,
        case when tg_op='DELETE' then '{}'::jsonb else to_jsonb(new) end,now());
  end if;
  return null;
end $$;
revoke all on function public.audit_platform_training() from public,anon,authenticated;
create trigger audit_platform_training after insert or update or delete on public.training_sessions
  for each row execute function public.audit_platform_training();

create or replace function public.finish_motion_round(p_session_id uuid,p_report jsonb)
returns setof public.training_sessions language plpgsql security definer set search_path=public,auth as $$
declare
  target public.training_sessions%rowtype;
  actor public.accounts%rowtype;
  normalized jsonb;
begin
  select * into actor from public.accounts where id=auth.uid() for share;
  if actor.id is null or not public.account_is_active() or actor.role not in ('PLATFORM_ADMIN','CENTER_OWNER','COACH','MEMBER') then
    raise exception 'active training role required' using errcode='42501';
  end if;
  select * into target from public.training_sessions where id=p_session_id and (actor.role='PLATFORM_ADMIN' or (center_id=actor.center_id
    and (actor.role in ('CENTER_OWNER','COACH') or user_id=actor.id))) for update;
  if target.id is null then raise exception 'session not found' using errcode='P0002'; end if;
  normalized := public.normalize_motion_report(p_report);
  if (normalized->>'duration_ms')::numeric > greatest(0,extract(epoch from (coalesce(target.ended_at,now())-target.started_at))*1000)+1000 then
    raise exception 'motion duration exceeds session' using errcode='22023';
  end if;
  if target.feedback_report<>'{}'::jsonb then
    if target.feedback_report<>normalized then raise exception 'round result already finalized' using errcode='23505'; end if;
    return next target; return;
  end if;
  update public.training_sessions set ended_at=coalesce(ended_at,now()),overall_score=coalesce((normalized->>'mean_quality')::integer,0),feedback_report=normalized
    where id=p_session_id returning * into target;
  insert into public.operation_audit(id,center_id,actor_id,operation,target_id,before_state,after_state,created_at)
    values(gen_random_uuid(),target.center_id,actor.id,'round.finish',p_session_id::text,'{}',jsonb_build_object('total_points',normalized->'total_points','events',jsonb_array_length(normalized->'events'),'status',normalized->>'status'),now());
  return next target;
end
$$;

create or replace function public.coach_prepare(p_request_id uuid,p_session_id uuid,p_model_id text,p_fingerprint text)
returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare actor public.accounts; workout public.training_sessions; previous public.coach_requests;
begin
  select * into actor from public.accounts where id=auth.uid() and public.account_is_active();
  if actor.id is null or actor.role not in ('PLATFORM_ADMIN','CENTER_OWNER','COACH','MEMBER') then
    raise exception 'coach access denied' using errcode='42501';
  end if;
  select * into workout from public.training_sessions where id=p_session_id
    and (actor.role='PLATFORM_ADMIN' or (center_id=actor.center_id and (actor.role in ('CENTER_OWNER','COACH') or user_id=actor.id)));
  if workout.id is null then raise exception 'session access denied' using errcode='42501'; end if;
  if workout.ended_at is null then raise exception 'round must be finished' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('coach-actor:'||actor.id::text,0));
  perform pg_advisory_xact_lock(hashtextextended('coach:'||workout.center_id::text,0));
  select * into previous from public.coach_requests where actor_id=actor.id and request_id=p_request_id;
  if previous.request_id is not null then
    if previous.session_id is distinct from p_session_id or previous.model_id<>p_model_id or previous.fingerprint<>p_fingerprint then
      raise exception 'request conflict' using errcode='23505';
    end if;
    return jsonb_build_object('duplicate',true,'status',previous.status);
  end if;
  if not exists(select 1 from public.coach_models where model_id=p_model_id and enabled) then
    raise exception 'model not allowed' using errcode='42501';
  end if;
  if (select count(*) from public.coach_requests where actor_id=actor.id and created_at>now()-interval '1 minute')>=6
    or (select count(*) from public.coach_requests where actor_id=actor.id and created_at>now()-interval '24 hours')>=60
    or (select count(*) from public.coach_requests where center_id=workout.center_id and created_at>now()-interval '24 hours')>=1000 then
    raise exception 'coach rate limit' using errcode='P0001';
  end if;
  insert into public.coach_requests(actor_id,request_id,center_id,session_id,model_id,fingerprint)
    values(actor.id,p_request_id,workout.center_id,workout.id,p_model_id,p_fingerprint);
  return jsonb_build_object('duplicate',false,'actor_id',actor.id,'session',jsonb_build_object(
    'started_at',extract(epoch from workout.started_at),'ended_at',extract(epoch from workout.ended_at),
    'feedback_report',workout.feedback_report));
end $$;

create or replace function public.coach_transcript(p_session_id uuid)
returns jsonb language plpgsql stable security invoker set search_path=public,auth as $$
declare result jsonb;
begin
  if not public.account_is_active() or public.current_account_role() not in ('PLATFORM_ADMIN','CENTER_OWNER','COACH','MEMBER')
    or not exists(select 1 from public.training_sessions where id=p_session_id and (public.current_account_role()='PLATFORM_ADMIN' or (center_id=public.current_center_id()
      and (public.current_account_role() in ('CENTER_OWNER','COACH') or user_id=auth.uid())))) then
    raise exception 'session access denied' using errcode='42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('request_id',request_id,'language',language,
    'question',question,'answer',answer,'asked_at',asked_at,'answered_at',answered_at)
    order by asked_at,request_id),'[]'::jsonb) into result
    from public.coach_transcripts where session_id=p_session_id;
  return jsonb_build_object('session_id',p_session_id,'turns',result);
end $$;

create policy coach_transcripts_platform_read on public.coach_transcripts for select to authenticated
  using(public.account_is_active() and public.current_account_role()='PLATFORM_ADMIN');

commit;

