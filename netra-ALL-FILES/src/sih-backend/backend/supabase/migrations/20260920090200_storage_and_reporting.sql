-- Dataset objects are private.  Downloads and writes occur through authenticated
-- Edge Functions; there is deliberately no public Storage policy.
begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('dataset-imports', 'dataset-imports', false, 52428800,
  array['text/csv','application/json','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict (id) do update set public = false;

create policy dataset_import_admin_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'dataset-imports' and public.has_role(array['admin']::public.app_role[]));
create policy dataset_import_admin_select on storage.objects for select to authenticated
  using (bucket_id = 'dataset-imports' and public.has_role(array['admin']::public.app_role[]));
create policy dataset_import_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'dataset-imports' and public.has_role(array['admin']::public.app_role[]));

create table public.generated_reports (
  id uuid primary key default gen_random_uuid(),
  investigation_id uuid not null references public.investigations(id) on delete cascade,
  generated_by uuid not null references auth.users(id),
  report jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.generated_reports enable row level security;
create policy reports_owner_read on public.generated_reports for select to authenticated
  using (generated_by = auth.uid() or public.has_role(array['admin']::public.app_role[]));
create policy reports_owner_insert on public.generated_reports for insert to authenticated
  with check (generated_by = auth.uid() and exists(select 1 from public.investigations i where i.id = investigation_id and i.created_by = auth.uid()));

create index generated_reports_investigation_idx on public.generated_reports(investigation_id, created_at desc);
commit;
