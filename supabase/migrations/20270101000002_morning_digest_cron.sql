-- 20270101000002_morning_digest_cron.sql
-- 毎朝 07:30 JST (22:30 UTC) に今日の予定・天気・買い物・期限間近タスクを LINE 通知する pg_cron ジョブ

create or replace function public.invoke_morning_digest()
returns bigint
language plpgsql
security definer
set search_path = public, vault, net
as $$
declare
  v_secret text;
  v_req_id bigint;
begin
  select decrypted_secret into v_secret
  from vault.decrypted_secrets
  where name = 'futari_cron_secret'
  limit 1;

  if v_secret is null then
    raise exception 'futari_cron_secret not found in vault';
  end if;

  select net.http_post(
    url := 'https://xnefpgjlkktztdjnwxiq.supabase.co/functions/v1/line-notify',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', v_secret
    ),
    body := jsonb_build_object('mode', 'daily_digest')
  ) into v_req_id;

  return v_req_id;
end;
$$;

revoke all on function public.invoke_morning_digest() from public, anon, authenticated;
grant execute on function public.invoke_morning_digest() to service_role;

do $$
declare
  v_job_id bigint;
begin
  select jobid into v_job_id
  from cron.job
  where jobname = 'futari-morning-digest'
  limit 1;
  if v_job_id is not null then
    perform cron.unschedule(v_job_id);
  end if;

  perform cron.schedule(
    'futari-morning-digest',
    '30 22 * * *',
    $job$select public.invoke_morning_digest();$job$
  );
end $$;
