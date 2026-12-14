alter table public.meta_comments
  add column if not exists bid_validation_reason text,
  add column if not exists bid_previous_highest integer,
  add column if not exists bid_next_minimum integer,
  add column if not exists bid_reply_meta_id text,
  add column if not exists bid_reply_kind text,
  add column if not exists bid_reply_sent_at timestamptz;

-- Avoid replying retroactively to old comments when this feature is enabled.
update public.meta_comments
set bid_reply_sent_at = now()
where bid_reply_sent_at is null;

create index if not exists meta_comments_bid_review_idx
  on public.meta_comments(publication_item_id, meta_created_at)
  where bid_reply_sent_at is null;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'tcg-seller-auction-bid-review') then
    perform cron.unschedule('tcg-seller-auction-bid-review');
  end if;

  perform cron.schedule(
    'tcg-seller-auction-bid-review',
    '*/30 * * * *',
    $job$
      select net.http_post(
        url := 'https://nagcnefqvcadjfnguywt.supabase.co/functions/v1/automation-worker',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-cron-secret', (select value from private.internal_secrets where name = 'cron_secret')
        ),
        body := '{"action":"validate_bids"}'::jsonb,
        timeout_milliseconds := 55000
      );
    $job$
  );
end $$;
