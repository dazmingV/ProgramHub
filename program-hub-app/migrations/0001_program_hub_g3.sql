BEGIN;

CREATE TABLE dictionary_term (
  id varchar(64) PRIMARY KEY,
  kind varchar(32) NOT NULL CHECK (kind IN ('customer', 'model', 'tube_count', 'feature', 'module')),
  canonical_name varchar(120) NOT NULL,
  aliases jsonb NOT NULL DEFAULT '[]'::jsonb,
  enabled boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT dictionary_term_kind_name_unique UNIQUE (kind, canonical_name),
  CONSTRAINT dictionary_term_aliases_array CHECK (jsonb_typeof(aliases) = 'array')
);

CREATE TABLE program (
  id varchar(64) PRIMARY KEY,
  source_path text NOT NULL UNIQUE,
  current_file_name varchar(255) NOT NULL,
  status varchar(16) NOT NULL CHECK (status IN ('active', 'inactive')),
  parse_status varchar(32) NOT NULL CHECK (parse_status IN ('structured', 'legacy_unstructured', 'naming_error')),
  current_revision_id varchar(64),
  business_updated_at timestamptz NOT NULL,
  synced_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE program_metadata (
  program_id varchar(64) PRIMARY KEY REFERENCES program(id) ON DELETE CASCADE,
  customer_id varchar(64) NOT NULL REFERENCES dictionary_term(id),
  customer_name varchar(120) NOT NULL,
  model_id varchar(64) NOT NULL REFERENCES dictionary_term(id),
  model_name varchar(120) NOT NULL,
  tube_count_id varchar(64) NOT NULL REFERENCES dictionary_term(id),
  tube_count_name varchar(120) NOT NULL,
  version varchar(64) NOT NULL
);

CREATE TABLE program_feature (
  program_id varchar(64) NOT NULL REFERENCES program(id) ON DELETE CASCADE,
  term_id varchar(64) NOT NULL REFERENCES dictionary_term(id),
  name_snapshot varchar(120) NOT NULL,
  PRIMARY KEY (program_id, term_id)
);

CREATE TABLE program_module (
  program_id varchar(64) NOT NULL REFERENCES program(id) ON DELETE CASCADE,
  term_id varchar(64) NOT NULL REFERENCES dictionary_term(id),
  name_snapshot varchar(120) NOT NULL,
  PRIMARY KEY (program_id, term_id)
);

CREATE TABLE file_revision (
  id varchar(64) PRIMARY KEY,
  program_id varchar(64) NOT NULL REFERENCES program(id) ON DELETE RESTRICT,
  sha256 char(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  storage_bucket_id varchar(255),
  storage_file_path text,
  status varchar(16) NOT NULL CHECK (status IN ('staged', 'available', 'rejected')),
  file_name_snapshot varchar(255) NOT NULL,
  source_updated_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  verified_at timestamptz,
  CONSTRAINT file_revision_storage_pair CHECK (
    (storage_bucket_id IS NULL AND storage_file_path IS NULL)
    OR (storage_bucket_id IS NOT NULL AND storage_file_path IS NOT NULL)
  ),
  CONSTRAINT file_revision_content_unique UNIQUE (program_id, sha256, size_bytes)
);

ALTER TABLE program
  ADD CONSTRAINT program_current_revision_fk
  FOREIGN KEY (current_revision_id) REFERENCES file_revision(id) ON DELETE RESTRICT;

CREATE TABLE download_record (
  id varchar(64) PRIMARY KEY,
  request_id varchar(100) NOT NULL,
  event varchar(32) NOT NULL DEFAULT 'download_requested' CHECK (event = 'download_requested'),
  miaoda_user_id varchar(128) NOT NULL,
  program_id varchar(64) NOT NULL REFERENCES program(id) ON DELETE RESTRICT,
  file_revision_id varchar(64) NOT NULL REFERENCES file_revision(id) ON DELETE RESTRICT,
  requested_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  serial_number varchar(128),
  file_name_snapshot varchar(255) NOT NULL,
  version_snapshot varchar(64),
  customer_snapshot varchar(120),
  model_snapshot varchar(120),
  tube_count_snapshot varchar(120),
  feature_snapshots jsonb NOT NULL DEFAULT '[]'::jsonb,
  module_snapshots jsonb NOT NULL DEFAULT '[]'::jsonb,
  CONSTRAINT download_feature_snapshots_array CHECK (jsonb_typeof(feature_snapshots) = 'array'),
  CONSTRAINT download_module_snapshots_array CHECK (jsonb_typeof(module_snapshots) = 'array'),
  CONSTRAINT download_user_request_unique UNIQUE (miaoda_user_id, request_id)
);

CREATE INDEX program_match_index
  ON program (status, parse_status, business_updated_at DESC);
CREATE INDEX program_metadata_match_index
  ON program_metadata (model_id, tube_count_id, customer_id);
CREATE INDEX file_revision_program_status_index
  ON file_revision (program_id, status);
CREATE INDEX download_record_user_time_index
  ON download_record (miaoda_user_id, requested_at DESC);
CREATE INDEX download_record_time_index
  ON download_record (requested_at DESC);

COMMIT;
