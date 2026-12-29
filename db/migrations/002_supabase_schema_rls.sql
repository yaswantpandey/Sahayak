-- Sahayak Highway Roadside Assist — Supabase PostgreSQL + PostGIS Schema & RLS
-- Run this script in Supabase Dashboard -> SQL Editor

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$ BEGIN
  CREATE TYPE public.user_role AS ENUM ('driver', 'mechanic', 'admin');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.user_status AS ENUM ('active', 'suspended', 'deleted');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.kyc_status AS ENUM ('unsubmitted', 'pending_verification', 'verified', 'rejected');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.kyc_doc_type AS ENUM ('gov_id', 'pan', 'workshop_photo', 'address_proof', 'gst_certificate');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.consent_purpose AS ENUM ('terms_service', 'location_active_job', 'kyc_verification', 'notifications');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Core user profile table linked optionally to Supabase auth.users
CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_uid UUID UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  email TEXT UNIQUE,
  phone_e164 TEXT UNIQUE,
  role public.user_role NOT NULL DEFAULT 'driver',
  name TEXT NOT NULL DEFAULT '',
  lang TEXT NOT NULL DEFAULT 'hi' CHECK (lang IN ('hi', 'en')),
  status public.user_status NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.driver_profiles (
  user_id UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  vehicle_type TEXT NOT NULL DEFAULT 'HCV',
  vehicle_reg_no TEXT NOT NULL DEFAULT '',
  emergency_contact_name TEXT NOT NULL DEFAULT '',
  emergency_contact_phone TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.mechanic_profiles (
  user_id UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  shop_name TEXT NOT NULL DEFAULT '',
  highway_corridor TEXT NOT NULL DEFAULT 'NH-48 Delhi–Jaipur',
  landmark TEXT NOT NULL DEFAULT '',
  shop_location GEOGRAPHY(POINT, 4326),
  last_location GEOGRAPHY(POINT, 4326),
  last_location_at TIMESTAMPTZ,
  skills TEXT[] NOT NULL DEFAULT ARRAY['tyre']::TEXT[],
  service_radius_km INTEGER NOT NULL DEFAULT 25 CHECK (service_radius_km BETWEEN 5 AND 100),
  is_online BOOLEAN NOT NULL DEFAULT FALSE,
  kyc_status public.kyc_status NOT NULL DEFAULT 'unsubmitted',
  kyc_rejection_reason TEXT,
  kyc_reviewed_by UUID REFERENCES public.users(id),
  kyc_reviewed_at TIMESTAMPTZ,
  rating_avg NUMERIC(3, 2) NOT NULL DEFAULT 0.00,
  completed_jobs INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mechanic_shop_location_gist
  ON public.mechanic_profiles USING GIST (shop_location);
CREATE INDEX IF NOT EXISTS idx_mechanic_last_location_gist
  ON public.mechanic_profiles USING GIST (last_location);
CREATE INDEX IF NOT EXISTS idx_mechanic_skills_gin
  ON public.mechanic_profiles USING GIN (skills);
CREATE INDEX IF NOT EXISTS idx_mechanic_online_verified
  ON public.mechanic_profiles (is_online, kyc_status)
  WHERE is_online = TRUE AND kyc_status = 'verified';

CREATE TABLE IF NOT EXISTS public.mechanic_kyc_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mechanic_id UUID NOT NULL REFERENCES public.mechanic_profiles(user_id) ON DELETE CASCADE,
  doc_type public.kyc_doc_type NOT NULL,
  masked_number TEXT NOT NULL DEFAULT '',
  file_name TEXT NOT NULL DEFAULT '',
  storage_key TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5242880),
  retention_until TIMESTAMPTZ,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.consent_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  purpose public.consent_purpose NOT NULL,
  policy_version TEXT NOT NULL DEFAULT '1.0',
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id BIGSERIAL PRIMARY KEY,
  actor_id UUID REFERENCES public.users(id),
  actor_role public.user_role,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  request_id TEXT,
  summary TEXT NOT NULL DEFAULT '',
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Enable Row Level Security (server uses service_role key; anon/client access stays strictly scoped)
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.driver_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mechanic_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mechanic_kyc_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consent_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- Users can read their own record only
DROP POLICY IF EXISTS users_select_self ON public.users;
CREATE POLICY users_select_self ON public.users
  FOR SELECT USING (auth_uid = auth.uid());

-- Drivers can read/update their own profile only
DROP POLICY IF EXISTS driver_self ON public.driver_profiles;
CREATE POLICY driver_self ON public.driver_profiles
  FOR ALL USING (
    EXISTS (SELECT 1 FROM public.users u WHERE u.id = user_id AND u.auth_uid = auth.uid())
  );

-- Mechanics can read/update their own profile (server enforces kyc_status & is_online gate)
DROP POLICY IF EXISTS mechanic_self_read ON public.mechanic_profiles;
CREATE POLICY mechanic_self_read ON public.mechanic_profiles
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.users u WHERE u.id = user_id AND u.auth_uid = auth.uid())
  );

-- Consents readable by owner
DROP POLICY IF EXISTS consents_self_read ON public.consent_records;
CREATE POLICY consents_self_read ON public.consent_records
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.users u WHERE u.id = user_id AND u.auth_uid = auth.uid())
  );

-- Private KYC storage bucket (run once if bucket does not exist)
INSERT INTO storage.buckets (id, name, public)
VALUES ('kyc-documents', 'kyc-documents', FALSE)
ON CONFLICT (id) DO NOTHING;

-- Append-only guard for audit logs
CREATE OR REPLACE FUNCTION public.prevent_audit_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_audit_mutation();
