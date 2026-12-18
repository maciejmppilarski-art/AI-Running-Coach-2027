-- Coach 2027 foundation
-- Additive migration: preserves all existing tables and rows.
-- GPS coordinates are intentionally excluded from the canonical samples table by default.

CREATE TABLE IF NOT EXISTS activities (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sport_type TEXT NOT NULL CHECK (sport_type IN ('run', 'ride', 'swim', 'strength', 'other')),
  started_at TIMESTAMPTZ NOT NULL,
  duration_seconds NUMERIC(12, 3),
  moving_time_seconds NUMERIC(12, 3),
  distance_m NUMERIC(14, 3),
  elevation_gain_m NUMERIC(10, 3),
  avg_heart_rate SMALLINT,
  max_heart_rate SMALLINT,
  avg_cadence NUMERIC(8, 2),
  max_cadence NUMERIC(8, 2),
  avg_speed_mps NUMERIC(10, 4),
  max_speed_mps NUMERIC(10, 4),
  avg_power_watts NUMERIC(10, 2),
  normalized_power_watts NUMERIC(10, 2),
  calories INTEGER,
  device_name TEXT,
  identity_status TEXT NOT NULL DEFAULT 'confirmed'
    CHECK (identity_status IN ('confirmed', 'needs_review')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_activities_user_started
  ON activities(user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_activities_user_sport_started
  ON activities(user_id, sport_type, started_at DESC);

CREATE TABLE IF NOT EXISTS activity_sources (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  activity_id BIGINT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('strava', 'fit', 'manual')),
  external_id TEXT NOT NULL,
  source_checksum CHAR(64),
  match_status TEXT NOT NULL DEFAULT 'new'
    CHECK (match_status IN ('new', 'matched', 'needs_review', 'manual')),
  match_reason TEXT,
  raw_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, source, external_id)
);

CREATE INDEX IF NOT EXISTS idx_activity_sources_activity
  ON activity_sources(activity_id);
CREATE INDEX IF NOT EXISTS idx_activity_sources_source
  ON activity_sources(user_id, source);

CREATE TABLE IF NOT EXISTS fit_files (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sha256 CHAR(64) NOT NULL,
  original_filename TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes > 0),
  parser_name TEXT NOT NULL DEFAULT 'fit-file-parser',
  parser_version TEXT NOT NULL DEFAULT '6.2.10',
  protocol_version NUMERIC(5, 2),
  profile_version INTEGER,
  parse_status TEXT NOT NULL DEFAULT 'parsed'
    CHECK (parse_status IN ('parsed', 'failed', 'needs_review')),
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, sha256)
);

CREATE TABLE IF NOT EXISTS fit_file_activities (
  fit_file_id BIGINT NOT NULL REFERENCES fit_files(id) ON DELETE CASCADE,
  activity_id BIGINT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
  session_index INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(fit_file_id, activity_id),
  UNIQUE(fit_file_id, session_index)
);

CREATE TABLE IF NOT EXISTS activity_laps (
  id BIGSERIAL PRIMARY KEY,
  activity_id BIGINT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
  lap_index INTEGER NOT NULL,
  started_at TIMESTAMPTZ,
  duration_seconds NUMERIC(12, 3),
  moving_time_seconds NUMERIC(12, 3),
  distance_m NUMERIC(14, 3),
  avg_heart_rate SMALLINT,
  max_heart_rate SMALLINT,
  avg_cadence NUMERIC(8, 2),
  avg_speed_mps NUMERIC(10, 4),
  max_speed_mps NUMERIC(10, 4),
  avg_power_watts NUMERIC(10, 2),
  calories INTEGER,
  UNIQUE(activity_id, lap_index)
);

CREATE INDEX IF NOT EXISTS idx_activity_laps_activity
  ON activity_laps(activity_id, lap_index);

CREATE TABLE IF NOT EXISTS activity_samples (
  activity_id BIGINT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
  sample_index INTEGER NOT NULL,
  recorded_at TIMESTAMPTZ,
  elapsed_seconds NUMERIC(12, 3),
  distance_m NUMERIC(14, 3),
  speed_mps NUMERIC(10, 4),
  altitude_m NUMERIC(10, 3),
  heart_rate SMALLINT,
  cadence NUMERIC(8, 2),
  power_watts NUMERIC(10, 2),
  temperature_c NUMERIC(6, 2),
  vertical_oscillation_mm NUMERIC(8, 3),
  stance_time_ms NUMERIC(8, 3),
  PRIMARY KEY(activity_id, sample_index)
);

CREATE INDEX IF NOT EXISTS idx_activity_samples_recorded
  ON activity_samples(activity_id, recorded_at);

CREATE TABLE IF NOT EXISTS import_jobs (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('strava', 'fit', 'manual')),
  status TEXT NOT NULL CHECK (status IN ('processing', 'completed', 'needs_review', 'failed')),
  original_filename TEXT,
  source_checksum CHAR(64),
  result JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_import_jobs_user_started
  ON import_jobs(user_id, started_at DESC);
