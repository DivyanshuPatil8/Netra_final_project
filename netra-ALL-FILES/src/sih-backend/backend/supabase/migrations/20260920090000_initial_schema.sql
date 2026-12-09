-- SIH26189 initial schema
BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TYPE role_name AS ENUM ('admin', 'investigator', 'analyst', 'viewer');
CREATE TYPE data_classification AS ENUM ('REAL_PUBLIC_DATA', 'ANONYMIZED_PUBLIC_DATA', 'AGGREGATE_STATISTICS', 'USER_UPLOADED_DATA', 'DEMO_ONLY');
CREATE TYPE relationship_type AS ENUM (
  'PERSON_KNOWS_PERSON',
  'PERSON_ASSOCIATED_WITH_CASE',
  'PERSON_OWNS_VEHICLE',
  'PERSON_CONNECTED_TO_PHONE',
  'PERSON_CONNECTED_TO_ORGANIZATION',
  'PERSON_PRESENT_AT_LOCATION',
  'PERSON_INVOLVED_IN_EVENT',
  'ORGANIZATION_CONNECTED_TO_CASE',
  'VEHICLE_ASSOCIATED_WITH_CASE',
  'CASE_OCCURRED_AT_LOCATION',
  'PERSON_COMMUNICATED_WITH_PERSON',
  'ORGANIZATION_CONNECTED_TO_ORGANIZATION'
);
CREATE TYPE import_status AS ENUM ('pending', 'processing', 'completed', 'partially_completed', 'failed');
CREATE TYPE match_status AS ENUM ('pending', 'confirmed', 'rejected');
CREATE TYPE evidence_status AS ENUM ('FACT', 'INFERENCE', 'UNKNOWN');

CREATE TABLE data_sources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_name TEXT NOT NULL,
  source_type TEXT,
  organization TEXT,
  dataset_name TEXT,
  dataset_version TEXT,
  source_url TEXT,
  publication_date DATE,
  downloaded_at TIMESTAMPTZ,
  license TEXT,
  description TEXT,
  checksum TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE data_import_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id UUID REFERENCES data_sources(id) ON DELETE SET NULL,
  filename TEXT NOT NULL,
  status import_status NOT NULL DEFAULT 'pending',
  total_rows INTEGER DEFAULT 0,
  successful_rows INTEGER DEFAULT 0,
  failed_rows INTEGER DEFAULT 0,
  duplicate_rows INTEGER DEFAULT 0,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  error_log JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE persons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name TEXT,
  aliases TEXT[],
  gender TEXT,
  date_of_birth DATE,
  nationality TEXT,
  occupation TEXT,
  source_id UUID REFERENCES data_sources(id) ON DELETE SET NULL,
  source_name TEXT,
  source_url TEXT,
  confidence_score NUMERIC(5,4) DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE phone_numbers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_number TEXT,
  person_id UUID REFERENCES persons(id) ON DELETE CASCADE,
  organization_id UUID,
  source_id UUID REFERENCES data_sources(id) ON DELETE SET NULL,
  source_name TEXT,
  source_url TEXT,
  is_anonymized BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  location_name TEXT,
  address TEXT,
  city TEXT,
  district TEXT,
  state TEXT,
  country TEXT,
  latitude NUMERIC(9,6),
  longitude NUMERIC(9,6),
  location_type TEXT,
  source_id UUID REFERENCES data_sources(id) ON DELETE SET NULL,
  source_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_name TEXT,
  organization_type TEXT,
  registration_number TEXT,
  location_id UUID REFERENCES locations(id) ON DELETE SET NULL,
  source_id UUID REFERENCES data_sources(id) ON DELETE SET NULL,
  source_name TEXT,
  source_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE vehicles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  registration_number TEXT,
  vehicle_type TEXT,
  manufacturer TEXT,
  model TEXT,
  color TEXT,
  owner_person_id UUID REFERENCES persons(id) ON DELETE SET NULL,
  source_id UUID REFERENCES data_sources(id) ON DELETE SET NULL,
  source_name TEXT,
  source_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE cases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_number TEXT,
  fir_number TEXT,
  case_title TEXT,
  crime_type TEXT,
  crime_category TEXT,
  description TEXT,
  police_station TEXT,
  district TEXT,
  state TEXT,
  incident_date DATE,
  registration_date DATE,
  status TEXT,
  court TEXT,
  source_id UUID REFERENCES data_sources(id) ON DELETE SET NULL,
  source_name TEXT,
  source_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_type TEXT,
  amount NUMERIC(18,2),
  currency TEXT,
  transaction_date TIMESTAMPTZ,
  sender_entity_id UUID,
  receiver_entity_id UUID,
  source_id UUID REFERENCES data_sources(id) ON DELETE SET NULL,
  source_name TEXT,
  source_url TEXT,
  is_anonymized BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE communications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  communication_type TEXT,
  timestamp TIMESTAMPTZ,
  source_id UUID REFERENCES data_sources(id) ON DELETE SET NULL,
  source_name TEXT,
  source_url TEXT,
  is_anonymized BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE communication_participants (
  communication_id UUID REFERENCES communications(id) ON DELETE CASCADE,
  entity_id UUID NOT NULL,
  participant_role TEXT,
  PRIMARY KEY (communication_id, entity_id, participant_role)
);

CREATE TABLE events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type TEXT,
  event_name TEXT,
  description TEXT,
  event_date DATE,
  start_time TIMESTAMPTZ,
  end_time TIMESTAMPTZ,
  location_id UUID REFERENCES locations(id) ON DELETE SET NULL,
  source_id UUID REFERENCES data_sources(id) ON DELETE SET NULL,
  source_name TEXT,
  source_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE entity_relationships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_entity_type TEXT NOT NULL,
  source_entity_id UUID NOT NULL,
  relationship_type relationship_type NOT NULL,
  target_entity_type TEXT NOT NULL,
  target_entity_id UUID NOT NULL,
  strength NUMERIC(5,4) DEFAULT 0,
  confidence_score NUMERIC(5,4) DEFAULT 0,
  first_observed TIMESTAMPTZ,
  last_observed TIMESTAMPTZ,
  source_id UUID REFERENCES data_sources(id) ON DELETE SET NULL,
  source_name TEXT,
  source_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE ncrb_court_disposal_statistics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  year INTEGER,
  state TEXT,
  crime_head TEXT,
  pending_previous_year INTEGER,
  sent_for_trial INTEGER,
  total_cases_for_trial INTEGER,
  cases_abated INTEGER,
  cases_withdrawn INTEGER,
  cases_compounded INTEGER,
  cases_plea_bargaining INTEGER,
  cases_quashed INTEGER,
  disposed_without_trial INTEGER,
  stayed_record_room INTEGER,
  convicted_previous_year INTEGER,
  convicted_current_year INTEGER,
  convicted_total INTEGER,
  discharged INTEGER,
  acquitted INTEGER,
  trials_completed INTEGER,
  disposed_by_courts INTEGER,
  pending_end_year INTEGER,
  conviction_rate NUMERIC(6,2),
  pendency_percentage NUMERIC(6,2),
  source_id UUID REFERENCES data_sources(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE entity_match_candidates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_a TEXT NOT NULL,
  entity_b TEXT NOT NULL,
  match_score NUMERIC(5,4) DEFAULT 0,
  matching_reason TEXT,
  status match_status NOT NULL DEFAULT 'pending',
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE investigations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT,
  created_by UUID,
  status TEXT DEFAULT 'draft',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE investigation_entities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  investigation_id UUID REFERENCES investigations(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  entity_id UUID NOT NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE investigation_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  investigation_id UUID REFERENCES investigations(id) ON DELETE CASCADE,
  note TEXT NOT NULL,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID,
  action TEXT NOT NULL,
  table_name TEXT,
  record_id UUID,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ip_metadata JSONB,
  action_details JSONB
);

CREATE TABLE entity_embeddings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type TEXT NOT NULL,
  entity_id UUID NOT NULL,
  embedding vector(1536),
  source_text TEXT,
  model TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE suspicious_patterns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pattern_id TEXT NOT NULL UNIQUE,
  pattern_type TEXT NOT NULL,
  involved_entities JSONB,
  evidence JSONB,
  source_ids UUID[] DEFAULT '{}',
  confidence_score NUMERIC(5,4) DEFAULT 0,
  detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE legal_restrictions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_type TEXT,
  resource_name TEXT,
  restriction TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_person_full_name ON persons USING gin (to_tsvector('english', coalesce(full_name, '')));
CREATE INDEX idx_person_aliases ON persons USING gin (aliases);
CREATE INDEX idx_cases_case_number ON cases (case_number);
CREATE INDEX idx_cases_crime_type ON cases (crime_type);
CREATE INDEX idx_cases_state ON cases (state);
CREATE INDEX idx_cases_district ON cases (district);
CREATE INDEX idx_cases_incident_date ON cases (incident_date);
CREATE INDEX idx_locations_city ON locations (city);
CREATE INDEX idx_locations_district ON locations (district);
CREATE INDEX idx_locations_state ON locations (state);
CREATE INDEX idx_organizations_name ON organizations (organization_name);
CREATE INDEX idx_vehicles_registration ON vehicles (registration_number);
CREATE INDEX idx_events_event_date ON events (event_date);
CREATE INDEX idx_relationship_source ON entity_relationships (source_entity_id, source_entity_type);
CREATE INDEX idx_relationship_target ON entity_relationships (target_entity_id, target_entity_type);
CREATE INDEX idx_sources_id ON data_sources (id);
CREATE INDEX idx_ncrb_year_state ON ncrb_court_disposal_statistics (year, state);
CREATE INDEX idx_ncrb_crime_head ON ncrb_court_disposal_statistics (crime_head);

CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER persons_updated_at
BEFORE UPDATE ON persons
FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER cases_updated_at
BEFORE UPDATE ON cases
FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER organizations_updated_at
BEFORE UPDATE ON organizations
FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER vehicles_updated_at
BEFORE UPDATE ON vehicles
FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER investigations_updated_at
BEFORE UPDATE ON investigations
FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

COMMIT;
