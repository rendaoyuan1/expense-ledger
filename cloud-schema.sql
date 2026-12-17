-- Consumption records and receipts are private and owned by the authenticated user.
create table if not exists public.expense_records (
  id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

alter table public.expense_records enable row level security;
revoke all on public.expense_records from anon, authenticated;
grant select, insert, update, delete on public.expense_records to authenticated;

drop policy if exists expense_records_select_own on public.expense_records;
create policy expense_records_select_own on public.expense_records
  for select to authenticated using (auth.uid() = user_id);
drop policy if exists expense_records_insert_own on public.expense_records;
create policy expense_records_insert_own on public.expense_records
  for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists expense_records_update_own on public.expense_records;
create policy expense_records_update_own on public.expense_records
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists expense_records_delete_own on public.expense_records;
create policy expense_records_delete_own on public.expense_records
  for delete to authenticated using (auth.uid() = user_id);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 12582912, array['image/jpeg','image/png','image/webp','image/gif','application/pdf'])
on conflict (id) do update set public = false, file_size_limit = 12582912,
  allowed_mime_types = array['image/jpeg','image/png','image/webp','image/gif','application/pdf'];

drop policy if exists receipts_select_own on storage.objects;
create policy receipts_select_own on storage.objects
  for select to authenticated using (
    bucket_id = 'receipts' and (storage.foldername(name))[1] = auth.uid()::text
  );
drop policy if exists receipts_insert_own on storage.objects;
create policy receipts_insert_own on storage.objects
  for insert to authenticated with check (
    bucket_id = 'receipts' and (storage.foldername(name))[1] = auth.uid()::text
  );
drop policy if exists receipts_update_own on storage.objects;
create policy receipts_update_own on storage.objects
  for update to authenticated using (
    bucket_id = 'receipts' and (storage.foldername(name))[1] = auth.uid()::text
  ) with check (
    bucket_id = 'receipts' and (storage.foldername(name))[1] = auth.uid()::text
  );
drop policy if exists receipts_delete_own on storage.objects;
create policy receipts_delete_own on storage.objects
  for delete to authenticated using (
    bucket_id = 'receipts' and (storage.foldername(name))[1] = auth.uid()::text
  );

-- Enable the realtime feed used to refresh records on another signed-in device.
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'expense_records') then
    alter publication supabase_realtime add table public.expense_records;
  end if;
end $$;

