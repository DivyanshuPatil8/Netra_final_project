-- Harden the initial prototype for a clean Supabase project.  This migration contains no seed data.
begin;

create type app_role as enum ('admin', 'investigator', 'analyst', 'viewer');
alter table data_sources add column if not exists data_class data_classification not null default 'REAL_PUBLIC_DATA', add column if not exists created_by uuid references auth.users(id);
alter table data_import_jobs add column if not exists created_by uuid references auth.users(id), alter column source_id set not null;
alter table persons add column if not exists original_record jsonb, alter column source_id set not null, alter column source_name set not null, alter column source_url set not null;
alter table organizations add column if not exists original_record jsonb, alter column source_id set not null, alter column source_name set not null, alter column source_url set not null;
alter table locations add column if not exists original_record jsonb, alter column source_id set not null, alter column source_url set not null;
alter table vehicles add column if not exists original_record jsonb, alter column source_id set not null, alter column source_name set not null, alter column source_url set not null;
alter table cases add column if not exists original_record jsonb, alter column source_id set not null, alter column source_name set not null, alter column source_url set not null;
alter table events add column if not exists original_record jsonb, alter column source_id set not null, alter column source_name set not null, alter column source_url set not null;
alter table entity_relationships add column if not exists original_record jsonb, alter column source_id set not null, alter column source_name set not null, alter column source_url set not null;
alter table ncrb_court_disposal_statistics add column if not exists original_record jsonb, alter column source_id set not null;
alter table phone_numbers add constraint phone_numbers_organization_fk foreign key (organization_id) references organizations(id) on delete cascade;
alter table transactions add column if not exists original_record jsonb, alter column source_id set not null, alter column source_name set not null, alter column source_url set not null;
alter table communications add column if not exists original_record jsonb, alter column source_id set not null, alter column source_name set not null, alter column source_url set not null;
alter table entity_embeddings add column if not exists source_id uuid references data_sources(id) on delete restrict, alter column source_id set not null;
alter table entity_relationships alter column relationship_type type text using relationship_type::text;
drop type relationship_type;
alter table entity_relationships add constraint relationship_type_format check (relationship_type ~ '^[A-Z][A-Z0-9_]{2,99}$'), add constraint relationship_not_self check (source_entity_type <> target_entity_type or source_entity_id <> target_entity_id);

create table user_profiles (id uuid primary key references auth.users(id) on delete cascade, role app_role not null default 'viewer', created_at timestamptz not null default now(), updated_at timestamptz not null default now());
alter table entity_match_candidates alter column entity_a type jsonb using jsonb_build_object('reference', entity_a), alter column entity_b type jsonb using jsonb_build_object('reference', entity_b);

create index if not exists idx_cases_fts on cases using gin(to_tsvector('simple', concat_ws(' ',case_number,case_title,crime_type,crime_category,district,state)));
create index if not exists idx_relationship_type on entity_relationships(relationship_type);
create index if not exists idx_embeddings_vector on entity_embeddings using ivfflat(embedding vector_cosine_ops) with (lists=100);

create or replace function set_updated_at_column() returns trigger language plpgsql security invoker set search_path = public as $$ begin new.updated_at = now(); return new; end $$;
create trigger profiles_updated_at before update on user_profiles for each row execute function set_updated_at_column();
create or replace function current_app_role() returns app_role language sql stable security definer set search_path = public as $$ select role from user_profiles where id=auth.uid() $$;
create or replace function has_role(required app_role[]) returns boolean language sql stable security definer set search_path = public as $$ select coalesce(current_app_role() = any(required),false) $$;
create or replace function audit_change() returns trigger language plpgsql security definer set search_path = public as $$ begin insert into audit_logs(user_id,action,table_name,record_id,action_details) values(auth.uid(),tg_op,tg_table,coalesce(new.id,old.id),jsonb_build_object('source_id',coalesce(to_jsonb(new)->>'source_id',to_jsonb(old)->>'source_id'))); return coalesce(new,old); end $$;
create trigger audit_cases after insert or update or delete on cases for each row execute function audit_change();
create trigger audit_relationships after insert or update or delete on entity_relationships for each row execute function audit_change();

create or replace function entity_network(p_entity_type text, p_entity_id uuid, p_depth integer default 1)
returns table(nodes jsonb, edges jsonb, metadata jsonb) language plpgsql stable security invoker set search_path=public as $$
declare safe_depth integer := greatest(1,least(coalesce(p_depth,1),3));
begin
 if p_entity_type not in ('person','organization','vehicle','case','location','event','phone','transaction','communication') then raise exception 'invalid entity type'; end if;
 return query with recursive walk(entity_type,entity_id,depth,path) as (
  select p_entity_type,p_entity_id,0,array[p_entity_type || ':' || p_entity_id::text]
  union all
  select case when r.source_entity_type=w.entity_type and r.source_entity_id=w.entity_id then r.target_entity_type else r.source_entity_type end,
         case when r.source_entity_type=w.entity_type and r.source_entity_id=w.entity_id then r.target_entity_id else r.source_entity_id end,w.depth+1,
         w.path || (case when r.source_entity_type=w.entity_type and r.source_entity_id=w.entity_id then r.target_entity_type||':'||r.target_entity_id::text else r.source_entity_type||':'||r.source_entity_id::text end)
  from walk w join entity_relationships r on (r.source_entity_type=w.entity_type and r.source_entity_id=w.entity_id) or (r.target_entity_type=w.entity_type and r.target_entity_id=w.entity_id)
  where w.depth<safe_depth and not ((case when r.source_entity_type=w.entity_type and r.source_entity_id=w.entity_id then r.target_entity_type||':'||r.target_entity_id::text else r.source_entity_type||':'||r.source_entity_id::text end)=any(w.path))
 ), dn as (select distinct entity_type,entity_id from walk), re as (select distinct r.* from entity_relationships r join dn a on (a.entity_type=r.source_entity_type and a.entity_id=r.source_entity_id) join dn b on (b.entity_type=r.target_entity_type and b.entity_id=r.target_entity_id))
 select coalesce((select jsonb_agg(jsonb_build_object('id',entity_id,'type',entity_type,'label',entity_type||':'||entity_id,'confidence',0,'source_count',0)) from dn),'[]'::jsonb),coalesce((select jsonb_agg(jsonb_build_object('source',source_entity_id,'target',target_entity_id,'relationship',relationship_type,'strength',strength,'confidence',confidence_score,'sources',jsonb_build_array(jsonb_build_object('id',source_id,'name',source_name,'url',source_url)))) from re),'[]'::jsonb),jsonb_build_object('depth',safe_depth,'total_nodes',(select count(*) from dn),'total_edges',(select count(*) from re));
end $$;

-- Explicitly enable RLS everywhere.  No anonymous policy is granted.
alter table user_profiles, data_sources, data_import_jobs, persons, phone_numbers, locations, organizations, vehicles, cases, transactions, communications, communication_participants, events, entity_relationships, ncrb_court_disposal_statistics, entity_match_candidates, investigations, investigation_entities, investigation_notes, entity_embeddings, suspicious_patterns, audit_logs enable row level security;
create policy staff_read_sources on data_sources for select to authenticated using(has_role(array['admin','investigator','analyst','viewer']::app_role[]));
create policy staff_read_persons on persons for select to authenticated using(has_role(array['admin','investigator','analyst','viewer']::app_role[]));
create policy staff_read_organizations on organizations for select to authenticated using(has_role(array['admin','investigator','analyst','viewer']::app_role[]));
create policy staff_read_locations on locations for select to authenticated using(has_role(array['admin','investigator','analyst','viewer']::app_role[]));
create policy staff_read_vehicles on vehicles for select to authenticated using(has_role(array['admin','investigator','analyst','viewer']::app_role[]));
create policy staff_read_cases on cases for select to authenticated using(has_role(array['admin','investigator','analyst','viewer']::app_role[]));
create policy staff_read_events on events for select to authenticated using(has_role(array['admin','investigator','analyst','viewer']::app_role[]));
create policy staff_read_relationships on entity_relationships for select to authenticated using(has_role(array['admin','investigator','analyst','viewer']::app_role[]));
create policy staff_read_stats on ncrb_court_disposal_statistics for select to authenticated using(has_role(array['admin','investigator','analyst','viewer']::app_role[]));
create policy staff_read_patterns on suspicious_patterns for select to authenticated using(has_role(array['admin','investigator','analyst','viewer']::app_role[]));
create policy admin_sources on data_sources for all to authenticated using(has_role(array['admin']::app_role[])) with check(has_role(array['admin']::app_role[]));
create policy admin_persons on persons for all to authenticated using(has_role(array['admin']::app_role[])) with check(has_role(array['admin']::app_role[]));
create policy admin_cases on cases for all to authenticated using(has_role(array['admin']::app_role[])) with check(has_role(array['admin']::app_role[]));
create policy admin_relationships on entity_relationships for all to authenticated using(has_role(array['admin']::app_role[])) with check(has_role(array['admin']::app_role[]));
create policy admin_import_jobs on data_import_jobs for all to authenticated using(has_role(array['admin']::app_role[])) with check(has_role(array['admin']::app_role[]));
create policy admin_locations on locations for all to authenticated using(has_role(array['admin']::app_role[])) with check(has_role(array['admin']::app_role[]));
create policy admin_organizations on organizations for all to authenticated using(has_role(array['admin']::app_role[])) with check(has_role(array['admin']::app_role[]));
create policy admin_vehicles on vehicles for all to authenticated using(has_role(array['admin']::app_role[])) with check(has_role(array['admin']::app_role[]));
create policy admin_events on events for all to authenticated using(has_role(array['admin']::app_role[])) with check(has_role(array['admin']::app_role[]));
create policy admin_phone_numbers on phone_numbers for all to authenticated using(has_role(array['admin']::app_role[])) with check(has_role(array['admin']::app_role[]));
create policy admin_transactions on transactions for all to authenticated using(has_role(array['admin']::app_role[])) with check(has_role(array['admin']::app_role[]));
create policy admin_communications on communications for all to authenticated using(has_role(array['admin']::app_role[])) with check(has_role(array['admin']::app_role[]));
create policy admin_communication_participants on communication_participants for all to authenticated using(has_role(array['admin']::app_role[])) with check(has_role(array['admin']::app_role[]));
create policy analyst_match_candidates on entity_match_candidates for all to authenticated using(has_role(array['admin','analyst']::app_role[])) with check(has_role(array['admin','analyst']::app_role[]));
create policy analyst_patterns on suspicious_patterns for all to authenticated using(has_role(array['admin','analyst']::app_role[])) with check(has_role(array['admin','analyst']::app_role[]));
create policy analyst_embeddings on entity_embeddings for all to authenticated using(has_role(array['admin','analyst']::app_role[])) with check(has_role(array['admin','analyst']::app_role[]));
create policy profile_self on user_profiles for select to authenticated using(id=auth.uid());
create policy investigation_owner on investigations for all to authenticated using(created_by=auth.uid() or has_role(array['admin']::app_role[])) with check(created_by=auth.uid() or has_role(array['admin']::app_role[]));
create policy investigation_entities_owner on investigation_entities for all to authenticated using(exists(select 1 from investigations i where i.id=investigation_id and (i.created_by=auth.uid() or has_role(array['admin']::app_role[])))) with check(exists(select 1 from investigations i where i.id=investigation_id and (i.created_by=auth.uid() or has_role(array['admin']::app_role[]))));
create policy investigation_notes_owner on investigation_notes for all to authenticated using(exists(select 1 from investigations i where i.id=investigation_id and (i.created_by=auth.uid() or has_role(array['admin']::app_role[])))) with check(created_by=auth.uid());
create policy audit_admin_read on audit_logs for select to authenticated using(has_role(array['admin']::app_role[]));
commit;
