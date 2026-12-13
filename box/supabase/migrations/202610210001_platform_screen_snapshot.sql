begin;

create or replace function public.platform_screen_snapshot(p_center_id uuid, p_member_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public, auth as $$
declare
  result jsonb;
  zone text;
begin
  if not public.account_is_active() or public.current_account_role() is distinct from 'PLATFORM_ADMIN'::public.app_role then
    raise exception 'platform view denied' using errcode = '42501';
  end if;
  if p_center_id is null or not exists(select 1 from public.centers where id = p_center_id) then
    raise exception 'center not found' using errcode = 'P0002';
  end if;
  if p_member_id is not null and not exists (
    select 1 from public.accounts where id = p_member_id and center_id = p_center_id and role = 'MEMBER'
  ) then raise exception 'member outside center' using errcode = '42501'; end if;
  select timezone into zone from public.operation_centers where center_id = p_center_id;
  result := jsonb_build_object('referenceDate', to_char(now() at time zone coalesce(zone,'Asia/Seoul'),'YYYY-MM-DD'));
  result := result || jsonb_build_object('members', coalesce((
    select jsonb_agg(to_jsonb(profile) || coalesce(to_jsonb(member),'{}'::jsonb) || jsonb_build_object(
      'id',profile.user_id,'profile_id',profile.id,'account_status',account.status))
    from public.member_profiles profile join public.accounts account on account.id = profile.user_id
    left join public.operation_members member on member.member_id = profile.user_id and member.center_id = profile.center_id
    where profile.center_id = p_center_id and account.role = 'MEMBER'
      and (p_member_id is null or profile.user_id = p_member_id)), '[]'::jsonb));
  result := result || jsonb_build_object('products', coalesce((select jsonb_agg(to_jsonb(product))
    from public.operation_products product where product.center_id = p_center_id),'[]'::jsonb));
  result := result || jsonb_build_object('passes', coalesce((select jsonb_agg(to_jsonb(pass) || jsonb_build_object('history',coalesce((
    select jsonb_agg(to_jsonb(history) || jsonb_build_object('author',history.author_name) order by history.at,history.id)
    from public.operation_pass_history history where history.pass_id = pass.id and history.center_id = p_center_id),'[]'::jsonb)))
    from public.operation_passes pass where pass.center_id = p_center_id and (p_member_id is null or pass.member_id = p_member_id)), '[]'::jsonb));
  result := result || jsonb_build_object('attendance', coalesce((select jsonb_agg(to_jsonb(visit))
    from public.operation_attendance visit where visit.center_id = p_center_id and (p_member_id is null or visit.member_id = p_member_id)), '[]'::jsonb));
  result := result || jsonb_build_object('payments', coalesce((select jsonb_agg(to_jsonb(payment) || jsonb_build_object('adjustments',coalesce((
    select jsonb_agg(to_jsonb(adjustment) || jsonb_build_object('on',adjustment.on_date,'author',adjustment.author_name) order by adjustment.at,adjustment.id)
    from public.operation_adjustments adjustment where adjustment.payment_id = payment.id and adjustment.center_id = p_center_id),'[]'::jsonb)))
    from public.operation_payments payment where payment.center_id = p_center_id and (p_member_id is null or payment.member_id = p_member_id)), '[]'::jsonb));
  result := result || jsonb_build_object('notes', coalesce((select jsonb_agg(to_jsonb(note))
    from public.operation_notes note where note.center_id = p_center_id and p_member_id is null), '[]'::jsonb));
  result := result || jsonb_build_object('workouts', coalesce((select jsonb_agg(jsonb_build_object(
    'id',session.id,'member_id',session.user_id,'center_id',session.center_id,'started_at',session.started_at,
    'ended_at',session.ended_at,'has_recording',false,'recording_pending',false))
    from public.training_sessions session where session.center_id = p_center_id and (p_member_id is null or session.user_id = p_member_id)), '[]'::jsonb));
  result := result || jsonb_build_object('training_combos', coalesce((select jsonb_agg(to_jsonb(combo) order by combo.training_level,combo.name,combo.id)
    from public.training_combos combo where combo.center_id = p_center_id and p_member_id is null), '[]'::jsonb));
  result := result || jsonb_build_object('staff', coalesce((select jsonb_agg(jsonb_build_object(
    'id',account.id,'name',account.display_name,'username',account.username,'role',account.role,'status',account.status))
    from public.accounts account where account.center_id = p_center_id and account.role in ('CENTER_OWNER','COACH') and p_member_id is null), '[]'::jsonb));
  result := result || jsonb_build_object('center', (select jsonb_build_object('id',center.id,'name',center.name,'code',center.code,
    'phone',coalesce(details.phone,''),'address',coalesce(details.address,''),'weekday_hours',coalesce(details.weekday_hours,''),'weekend_hours',coalesce(details.weekend_hours,''))
    from public.centers center left join public.operation_center_details details on details.center_id = center.id where center.id = p_center_id));
  return result;
end $$;
revoke all on function public.platform_screen_snapshot(uuid,uuid) from public, anon;
grant execute on function public.platform_screen_snapshot(uuid,uuid) to authenticated;

commit;
