begin;

create table public.account_recovery_requests (
  id uuid primary key,
  purpose text not null check (purpose in ('find_id','reset_password')),
  email_hash text not null check (email_hash ~ '^[a-f0-9]{64}$'),
  code_hash text not null check (code_hash ~ '^[a-f0-9]{64}$'),
  account_ids uuid[] not null,
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now()+interval '10 minutes',
  consumed_at timestamptz,
  completed_at timestamptz
);
create index account_recovery_email_time on public.account_recovery_requests(email_hash,created_at);
create index account_recovery_created on public.account_recovery_requests(created_at);
alter table public.account_recovery_requests enable row level security;
revoke all on public.account_recovery_requests from public,anon,authenticated;

create function public.account_recovery_issue(p_id uuid,p_purpose text,p_email text,p_email_hash text,p_code_hash text,p_username text)
returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare identities uuid[];
begin
  if p_purpose is null or p_purpose not in ('find_id','reset_password') or p_email is null
    or length(p_email) not between 3 and 254 or p_email_hash is null or p_email_hash !~ '^[a-f0-9]{64}$'
    or p_code_hash is null or p_code_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'invalid recovery request' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('account-recovery-issue',0));
  delete from public.account_recovery_requests where created_at<now()-interval '1 day';
  if (select count(*) from public.account_recovery_requests where created_at>now()-interval '1 hour')>=200
    or (select count(*) from public.account_recovery_requests where email_hash=p_email_hash and created_at>now()-interval '1 hour')>=5
    or exists(select 1 from public.account_recovery_requests where email_hash=p_email_hash and created_at>now()-interval '1 minute') then
    raise exception 'recovery rate limit' using errcode='P0001';
  end if;
  select coalesce(array_agg(id),'{}'::uuid[]) into identities from public.accounts
    where lower(btrim(contact_email))=lower(btrim(p_email))
      and (p_purpose='find_id' or username::text=p_username);
  insert into public.account_recovery_requests(id,purpose,email_hash,code_hash,account_ids)
    values(p_id,p_purpose,p_email_hash,p_code_hash,identities);
  return jsonb_build_object('deliver',cardinality(identities)>0);
end $$;

create function public.account_recovery_verify(p_id uuid,p_purpose text,p_email text,p_email_hash text,p_code_hash text)
returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare challenge public.account_recovery_requests; matches jsonb;
begin
  select * into challenge from public.account_recovery_requests where id=p_id for update;
  if challenge.id is null or challenge.consumed_at is not null or challenge.expires_at<=now() or challenge.attempts>=5 then
    return jsonb_build_object('verified',false);
  end if;
  update public.account_recovery_requests set attempts=attempts+1 where id=p_id;
  if challenge.purpose is distinct from p_purpose or challenge.email_hash is distinct from p_email_hash or challenge.code_hash is distinct from p_code_hash then
    return jsonb_build_object('verified',false);
  end if;
  update public.account_recovery_requests set consumed_at=now() where id=p_id;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'username',username) order by username),'[]'::jsonb) into matches
    from public.accounts where id=any(challenge.account_ids) and lower(btrim(contact_email))=lower(btrim(p_email));
  if jsonb_array_length(matches)=0 or (p_purpose='reset_password' and jsonb_array_length(matches)<>1) then
    return jsonb_build_object('verified',false);
  end if;
  return jsonb_build_object('verified',true,'accounts',matches);
end $$;

create function public.account_recovery_complete(p_id uuid,p_account_id uuid)
returns void language plpgsql security definer set search_path=public,auth as $$
declare challenge public.account_recovery_requests; target public.accounts;
begin
  select * into challenge from public.account_recovery_requests where id=p_id for update;
  if challenge.id is null or challenge.purpose<>'reset_password' or challenge.consumed_at is null
    or p_account_id is null or not p_account_id=any(challenge.account_ids) then
    raise exception 'recovery verification required' using errcode='42501';
  end if;
  if challenge.completed_at is not null then return; end if;
  update public.accounts set token_version=token_version+1 where id=p_account_id returning * into target;
  update public.account_recovery_requests set completed_at=now() where id=p_id;
  update public.account_recovery_requests set consumed_at=coalesce(consumed_at,now())
    where account_ids && array[p_account_id] and id<>p_id;
  insert into public.audit_logs(actor_id,center_id,target_type,target_id,action,after_state)
    values(target.id,target.center_id,'ACCOUNT',target.id::text,'PASSWORD_RECOVERY_COMPLETED',jsonb_build_object('method','email_code'));
end $$;
revoke all on function public.account_recovery_issue(uuid,text,text,text,text,text),
  public.account_recovery_verify(uuid,text,text,text,text),public.account_recovery_complete(uuid,uuid) from public,anon,authenticated;
grant execute on function public.account_recovery_issue(uuid,text,text,text,text,text),
  public.account_recovery_verify(uuid,text,text,text,text),public.account_recovery_complete(uuid,uuid) to service_role;

commit;
