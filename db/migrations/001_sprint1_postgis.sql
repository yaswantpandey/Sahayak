-- Sahayak Highway Roadside Assist — Sprint 1 PostgreSQL + PostGIS Migration
-- Matches Phase 1 ER Diagram (auth, roles, profiles, mechanic KYC, DPDP consents, immutable audit logs)

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$ BEGIN
  CREATE TYPE user_role AS ENUM ('driver', 'mechanic', 'admin');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE user_status AS ENUM ('active', 'suspended', 'deleted');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE kyc_status AS ENUM ('unsubmitted', 'pending_verification', 'verified', 'rejected');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE kyc_doc_type AS ENUM ('gov_id', 'pan', 'workshop_photo', 'address_proof', 'gst_certificate');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE consent_purpose AS ENUM ('terms_service', 'location_active_job', 'kyc_verification', 'notifications');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_e164 TEXT UNIQUE NOT NULL,
  role user_role NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  lang TEXT NOT NULL DEFAULT 'hi' CHECK (lang IN ('hi', 'en')),
  status user_status NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS driver_profiles (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  vehicle_type TEXT NOT NULL DEFAULT 'HCV',
  vehicle_reg_no TEXT NOT NULL DEFAULT '',
  emergency_contact_name TEXT NOT NULL DEFAULT '',
  emergency_contact_phone TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS mechanic_profiles (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  shop_name TEXT NOT NULL DEFAULT '',
  highway_corridor TEXT NOT NULL DEFAULT '',
  landmark TEXT NOT NULL DEFAULT '',
  shop_location GEOGRAPHY(POINT, 4326),
  last_location GEOGRAPHY(POINT, 4326),
  last_location_at TIMESTAMPTZ,
  skills TEXT[] NOT NULL DEFAULT ARRAY['tyre']::TEXT[],
  service_radius_km INTEGER NOT NULL DEFAULT 25 CHECK (service_radius_km BETWEEN 5 AND 100),
  is_online BOOLEAN NOT NULL DEFAULT FALSE,
  kyc_status kyc_status NOT NULL DEFAULT 'unsubmitted',
  kyc_rejection_reason TEXT,
  kyc_reviewed_by UUID REFERENCES users(id),
  kyc_reviewed_at TIMESTAMPTZ,
  rating_avg NUMERIC(3, 2) NOT NULL DEFAULT 0.00,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mechanic_shop_location_gist
  ON mechanic_profiles USING GIST (shop_location);
CREATE INDEX IF NOT EXISTS idx_mechanic_last_location_gist
  ON mechanic_profiles USING GIST (last_location);
CREATE INDEX IF NOT EXISTS idx_mechanic_skills_gin
  ON mechanic_profiles USING GIN (skills);
CREATE INDEX IF NOT EXISTS idx_mechanic_online_verified
  ON mechanic_profiles (is_online, kyc_status) WHERE is_online = TRUE AND kyc_status = 'verified';

CREATE TABLE IF NOT EXISTS mechanic_kyc_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mechanic_id UUID NOT NULL REFERENCES mechanic_profiles(user_id) ON DELETE CASCADE,
  doc_type kyc_doc_type NOT NULL,
  masked_number TEXT NOT NULL DEFAULT '',
  storage_key TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5242880),
  retention_until TIMESTAMPTZ,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS consent_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose consent_purpose NOT NULL,
  policy_version TEXT NOT NULL DEFAULT '1.0',
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_consents_user ON consent_records (user_id, purpose);

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  actor_id UUID REFERENCES users(id),
  actor_role user_role,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  request_id TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Enforce append-only audit logs at the database layer
CREATE OR REPLACE FUNCTION prevent_audit_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_audit_mutation();
