# Sahayak on Vercel

Use Node 24 and npm. Keep package-lock.json in sync with package.json. Google AI Studio should pull main before the next push. Preserve vercel.json, api/, scripts/, server/ and .github/workflows/ when syncing generated changes.

Run `npm ci` and `VERCEL=1 npm run verify` to check the hosted build. This runs a source credential check, TypeScript, unit and API tests, a high-severity npm audit gate, the Vite PWA build and the Express server bundle. Vercel must run this same command for every production build. GitHub checks run independently. After connecting this repository in the project's Git settings, main is the production branch. Use pull requests for preview builds.

## Hosted pilot

Use the Supabase project configured for Sahayak. Apply 004, 005 and 006 once. Migrations 001–003 are separate design drafts and are not dependencies. The runtime table is reserved with access denied to app users. Profile requests use the signed-in user's Supabase access token and row-level security. No service role key is required. Set SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY and APP_URL for production. Keep production data out of previews. Allow APP_URL/auth/callback in Supabase Auth URL settings and set Site URL to APP_URL. Google login needs an enabled Google provider. Confirm an email address before attempting password login.

The Vercel deployment currently supports account registration and profiles only. It must never promise emergency response, dispatch jobs, accept payments or collect KYC in this mode. The full workflow and simulated OTPs remain available in local development. Do not use local test accounts in production. Use GET /api/v1/health, /api/v1/ready and /api/v1/me to verify liveness, integrations and access denial (401). For rollback, select a previously verified production deployment in Vercel. Roll back database changes separately after checking compatibility.
