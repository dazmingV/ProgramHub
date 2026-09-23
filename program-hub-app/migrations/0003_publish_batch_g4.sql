BEGIN;

CREATE TABLE publish_batch (
  id varchar(64) PRIMARY KEY,
  publisher_id varchar(128) NOT NULL,
  repository_id varchar(128) NOT NULL,
  repository_relative_path text NOT NULL,
  svn_revision varchar(64) NOT NULL,
  manifest_hash varchar(64) NOT NULL,
  previous_manifest_hash varchar(64),
  status varchar(16) NOT NULL CHECK (status IN ('draft', 'uploading', 'committed', 'failed')),
  manifest jsonb NOT NULL,
  committed_at timestamptz,
  error_code varchar(64),
  error_message text,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT publish_batch_manifest_object CHECK (jsonb_typeof(manifest) = 'object'),
  CONSTRAINT publish_batch_idempotency_unique UNIQUE (publisher_id, repository_id, manifest_hash)
);

CREATE TABLE publish_item (
  id varchar(64) PRIMARY KEY,
  batch_id varchar(64) NOT NULL REFERENCES publish_batch(id) ON DELETE CASCADE,
  path text NOT NULL,
  from_path text,
  action varchar(16) NOT NULL CHECK (action IN ('add', 'replace', 'rename', 'remove')),
  sha256 varchar(64),
  size_bytes bigint,
  source_time timestamptz,
  parse_status varchar(32) NOT NULL CHECK (parse_status IN ('structured', 'legacy_unstructured', 'naming_error')),
  program_id varchar(64),
  file_revision_id varchar(64),
  error_code varchar(64),
  rename_confirmed boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT publish_item_sha256_format CHECK (sha256 IS NULL OR sha256 ~ '^[a-f0-9]{64}$'),
  CONSTRAINT publish_item_size_positive CHECK (size_bytes IS NULL OR size_bytes > 0)
);

CREATE INDEX publish_item_batch_index ON publish_item (batch_id);
CREATE INDEX publish_batch_repository_status_index
  ON publish_batch (repository_id, status, committed_at DESC);

COMMIT;
