# Sahayak — Production Release & Operations Checklist (Phase 7)

## 1. Environments & Secrets
Configure strictly via secret manager / host env vars (never commit secrets):
- `SESSION_SECRET` (random 32+ bytes)
- `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_JWKS_URL`
- `ADMIN_EMAILS`, `ADMIN_PHONES`
- `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` (for live online checkout)
- `SMS_PROVIDER`, `SMS_API_KEY`, `SMS_SENDER_ID` (MSG91/Exotel DLT template)
- `ALLOWED_ORIGIN` (strict production origin, no wildcards)

## 2. Maps & Routing Policy Compliance
- Replace public `tile.openstreetmap.org` URL in `src/components/HighwayMap.tsx` with a hosted OSM tile provider (e.g., Protomaps / MapTiler / Stadia Maps) or self-hosted tile server before high-volume traffic.
- Point geocoding to self-hosted or commercial **Nominatim** and truck routing to **Valhalla** (`costing: "truck"`).
- Always retain visible `© OpenStreetMap contributors` attribution.

## 3. Monitoring & Probes
- Liveness: `GET /api/v1/health`
- Readiness & Metrics: `GET /api/v1/ready` (uptime, RSS MB, connected Socket.IO clients, active/escalated jobs, open disputes)
- Connect uptime alerts, structured JSON logs, and error tracking (Sentry/OpenTelemetry).

## 4. Security & DPDP Act 2023 Verification
- Role-based access control & object-level ownership on every `/api/v1/*` route and Socket.IO room join.
- Arrival OTP hashed with `scrypt` + timing-safe comparison + 5-attempt cap.
- Share-live-location tokens expire after 6h and revoke immediately when jobs finish or cancel.
- Account export (`POST /api/v1/me/data-export`) and erasure (`DELETE /api/v1/me`) available in Profile.

## 5. Pilot Feedback Loop (NH-48 Corridor)
- Track median SOS-to-accept time, widening-radius escalation rate, quote approval rate, and arrival OTP success rate.
- Review open disputes daily in Admin → Disputes and record resolution notes in the immutable Audit Log.
