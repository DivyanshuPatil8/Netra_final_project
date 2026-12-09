-- Narrow, explicit access for legitimately public/anonymized network data.
begin;

create policy staff_read_phone_numbers on public.phone_numbers for select to authenticated
  using (public.has_role(array['admin','investigator','analyst']::public.app_role[]));
create policy staff_read_transactions on public.transactions for select to authenticated
  using (public.has_role(array['admin','investigator','analyst']::public.app_role[]));
create policy staff_read_communications on public.communications for select to authenticated
  using (public.has_role(array['admin','investigator','analyst']::public.app_role[]));
create policy staff_read_communication_participants on public.communication_participants for select to authenticated
  using (public.has_role(array['admin','investigator','analyst']::public.app_role[]));

-- A production project must use a separate database/project from development.
-- Demo data cannot be confused with operational sources because its classification
-- is mandatory on every registered source and surfaced to every consumer.
create or replace function public.source_provenance(source uuid)
returns jsonb language sql stable security invoker set search_path=public as $$
  select jsonb_build_object('source_id', id, 'source_name', source_name, 'dataset_name', dataset_name,
    'dataset_version', dataset_version, 'source_url', source_url, 'data_class', data_class,
    'publication_date', publication_date, 'checksum', checksum)
  from public.data_sources where id = source
$$;

commit;
