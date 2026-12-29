-- Sprint 2–4 PostgreSQL + PostGIS schema for Sahayak roadside assistance
-- Run after 001_sprint1_postgis.sql and 002_supabase_schema_rls.sql

CREATE TABLE IF NOT EXISTS service_jobs (
  id TEXT PRIMARY KEY,
  client_request_id TEXT,
  driver_id UUID NOT NULL REFERENCES users(id),
  mechanic_id UUID REFERENCES users(id),
  problem_type TEXT NOT NULL CHECK (problem_type IN ('tyre','engine','brake','electrical','battery','fuel','towing')),
  notes TEXT NOT NULL DEFAULT '',
  landmark TEXT NOT NULL,
  driver_location GEOGRAPHY(Point, 4326) NOT NULL,
  mechanic_location GEOGRAPHY(Point, 4326),
  search_radius_km INTEGER NOT NULL DEFAULT 15,
  escalated_to_admin BOOLEAN NOT NULL DEFAULT FALSE,
  escalated_reason TEXT,
  status TEXT NOT NULL CHECK (status IN ('requested','accepted','en_route','arrived','repairing','completed','cancelled')),
  arrival_otp_hash TEXT NOT NULL,
  arrival_otp_salt TEXT NOT NULL,
  arrival_otp_verified_at TIMESTAMPTZ,
  distance_km NUMERIC(6,1),
  eta_minutes INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  accepted_at TIMESTAMPTZ,
  en_route_at TIMESTAMPTZ,
  arrived_at TIMESTAMPTZ,
  repairing_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_jobs_driver_location ON service_jobs USING GIST (driver_location);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON service_jobs (status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_driver_client_req
  ON service_jobs (driver_id, client_request_id)
  WHERE client_request_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS job_quotes (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES service_jobs(id) ON DELETE CASCADE,
  mechanic_id UUID NOT NULL REFERENCES users(id),
  callout_fee_inr INTEGER NOT NULL CHECK (callout_fee_inr >= 0),
  labour_inr INTEGER NOT NULL CHECK (labour_inr >= 0),
  parts_inr INTEGER NOT NULL CHECK (parts_inr >= 0),
  total_inr INTEGER NOT NULL CHECK (total_inr >= 0),
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS job_payments (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES service_jobs(id) ON DELETE CASCADE,
  amount_inr INTEGER NOT NULL CHECK (amount_inr >= 0),
  method TEXT NOT NULL CHECK (method IN ('razorpay','upi_direct','cash')),
  status TEXT NOT NULL CHECK (status IN ('created','paid','failed')),
  provider_order_id TEXT,
  provider_ref TEXT,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS job_ratings (
  id TEXT PRIMARY KEY,
  job_id TEXT UNIQUE NOT NULL REFERENCES service_jobs(id) ON DELETE CASCADE,
  driver_id UUID NOT NULL REFERENCES users(id),
  mechanic_id UUID NOT NULL REFERENCES users(id),
  stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
  comment TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS job_disputes (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES service_jobs(id) ON DELETE CASCADE,
  raised_by_id UUID NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open','resolved')),
  resolution_notes TEXT,
  resolved_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS job_chat_messages (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES service_jobs(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES users(id),
  text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS job_share_links (
  token_hash TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES service_jobs(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Example PostGIS matching query used by production dispatch:
-- SELECT m.user_id, ST_Distance(m.shop_location, j.driver_location) / 1000.0 AS dist_km
-- FROM mechanic_profiles m
-- JOIN service_jobs j ON j.id = $1
-- WHERE m.kyc_status = 'verified'
--   AND m.is_online = TRUE
--   AND j.problem_type = ANY(m.skills)
--   AND ST_DWithin(m.shop_location, j.driver_location, j.search_radius_km * 1000)
-- ORDER BY dist_km ASC;
