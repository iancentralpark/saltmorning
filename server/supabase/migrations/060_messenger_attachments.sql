-- Messenger file/image attachments (short-term retention, private bucket).
alter table public.messages
  add column if not exists attachment_path text,
  add column if not exists attachment_name text,
  add column if not exists attachment_type text,
  add column if not exists attachment_size integer,
  add column if not exists attachment_expired_at timestamptz;

create index if not exists messages_attachment_cleanup_idx
  on public.messages (created_at)
  where attachment_path is not null;

insert into storage.buckets (id, name, public, file_size_limit)
values ('messenger-files', 'messenger-files', false, 10485760)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit;
