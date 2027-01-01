-- 20270101000001_evening_status_reminder_cron.sql
-- 毎日 17:30 JST (08:30 UTC) に夕飯・帰宅予定が未定のメンバーへ LINE リマインドを送る
-- pg_cron + pg_net + Supabase Vault（シークレットをコードに直書きしない安全設計）

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 1. Vault に cron 認証用シークレットが未登録なら 256-bit 乱数で自動生成
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'futari_cron_secret') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'futari_cron_secret',
      'Shared secret for scheduled pg_cron -> Edge Function calls'
    );
  end if;
end $$;

-- 2. Edge Function (service_role) から cron シークレットを照合する専用 RPC
create or replace function public.verify_cron_secret(p_secret text)
returns boolean
language plpgsql
security definer
set search_path = public, vault
as $$
declare
  v_expected text;
begin
  if p_secret is null or length(trim(p_secret)) < 16 then
    return false;
  end if;
  select decrypted_secret into v_expected
  from vault.decrypted_secrets
  where name = 'futari_cron_secret'
  limit 1;
  if v_expected is null then
    return false;
  end if;
  return p_secret = v_expected;
end;
$$;

revoke all on function public.verify_cron_secret(text) from public, anon, authenticated;
grant execute on function public.verify_cron_secret(text) to service_role;

-- 3. pg_cron から line-notify (evening_status_reminder) を呼び出す内部関数
create or replace function public.invoke_evening_status_reminder()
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
    body := jsonb_build_object('mode', 'evening_status_reminder')
  ) into v_req_id;

  return v_req_id;
end;
$$;

revoke all on function public.invoke_evening_status_reminder() from public, anon, authenticated;
grant execute on function public.invoke_evening_status_reminder() to service_role;

-- 4. 既存同名ジョブがあれば削除してから毎日 08:30 UTC (= 17:30 JST) で登録
do $$
declare
  v_job_id bigint;
begin
  select jobid into v_job_id
  from cron.job
  where jobname = 'futari-evening-status-reminder'
  limit 1;
  if v_job_id is not null then
    perform cron.unschedule(v_job_id);
  end if;

  perform cron.schedule(
    'futari-evening-status-reminder',
    '30 8 * * *',
    $job$select public.invoke_evening_status_reminder();$job$
  );
end $$;
