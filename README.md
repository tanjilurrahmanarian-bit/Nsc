# NSC Strangers

A responsive, student-verified anonymous chat app for Narsingdi Science College. Built with React, Vite and Supabase.

## Run locally

1. Install Node.js (LTS).
2. Copy `.env.example` to `.env.local`.
3. Add your Supabase project URL, publishable/anon key and admin email to `.env.local`.
4. Run:

```bash
npm install
npm run dev
```

Create a production build with `npm run build`.

## Deploy on Vercel

Import this GitHub repository into Vercel. Vercel should detect Vite automatically. Use `npm run build` as the build command and `dist` as the output directory. Add these environment variables in Vercel Project Settings → Environment Variables:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`
- `VITE_ADMIN_EMAIL`

Then redeploy. The repository intentionally does not include a production environment file or any private credentials.

## Supabase

The app uses Supabase Auth for the admin, a private `id-cards` Storage bucket, RPC functions for verification/matching, and Realtime Broadcast/Presence for chat. `supabase/schema.sql` is included as a schema reference. Do not rerun it against an already configured production database unless you have reviewed the migration.

To authorize an admin, assign `app_metadata.role = admin` to the intended Supabase Auth user using a trusted server-side/admin process. Never put a service-role key or admin password in frontend code or a `VITE_` variable.

## Safety and privacy

- Student card photos are private; review and delete them after the verification decision.
- Chat is anonymous text-only. Do not share passwords, addresses, phone numbers or other private information.
- Reports should be reviewed by a responsible college administrator.
- This is a lightweight community prototype, not a full identity-verification or abuse-prevention system. Supervise the service before public launch.
