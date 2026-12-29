# Deployment

The app runs on **Vercel**, the database and sign-in on **Supabase**. Staging: steps 1 to 5 are done and the first administrator is named; the owner's first sign-in completes step 6. Staging and production are separate projects on both; production needs the owner's approval.

## Staging, in order

1. **Supabase project** `riwaq-erp-staging`, region Frankfurt (`eu-central-1`). The region cannot be changed later. If another region is used, change `regions` in `vercel.json` to the Vercel region next to it.
2. **Database.** Run the files in `supabase/migrations/` in order: `npx supabase link --project-ref <ref>` then `npx supabase db push`, or through a connected assistant.
3. **Sign-in settings** in Supabase, Authentication:
   - Sign In / Providers: turn off "Allow new users to sign up". Email stays on.
   - Email provider: minimum password length 10.
4. **Vercel project** `riwaq-erp-staging` from this repository, root directory `erp`, Node.js 22. The Vercel account needs a GitHub login with write access to the repository (Vercel, Account Settings, Authentication). The team is on the free Hobby plan, which Vercel's [terms](https://vercel.com/legal/terms) (section 4) limit to "personal or non-commercial use". A company ERP needs the Pro plan; the owner decides when to upgrade.
5. **Connection.** In the Supabase organisation, Integrations, install the Vercel integration and connect the two projects. It fills in `POSTGRES_URL`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SECRET_KEY`. Nobody copies a key. The integration fills in Vercel's "Production" environment only, so the staging project serves staging from there: **every merge to the default branch deploys to staging by itself.** Run a new migration on the staging database before merging the code that needs it. Preview deployments have no database.
6. **First administrator.** In Supabase, Authentication, Users, add a user with a password and "Auto Confirm User". Copy its user id into the Vercel variable `ERP_FIRST_ADMIN_UID`, then redeploy. The first sign-in with that account creates the settings, the chart of accounts and the twelve open periods of the current year, and makes the account administrator. The variable has no effect once the company has a user.
7. **Other people.** ERP, Settings, New user. Send each person their one-time link. It works once, for one hour. At least two people are needed, because nobody can approve their own rate or payment.

8. **Tax Authority (when available).** See `E_INVOICING.md`. Staging uses the ETA test system only.

Checks: open every page and report; repeat both worked examples from `ACCOUNTING_RULES.md` through the screens; run the reconciliation report; confirm that `<project>.supabase.co/rest/v1/journal_lines` gives nothing.

## Before production

- The accountant has approved the rules marked ◆ in `ACCOUNTING_RULES.md`; opening balances are agreed.
- Separate Supabase and Vercel projects. Preview deployments must never use the production database.
- A Supabase plan with daily backups, and a restore that has been tested. The Free plan has no backups to rely on and pauses a quiet project after about a week.
- Error monitoring and spending alerts are on.
- DNS changes for erp.riwaq-smart.com need the owner's approval.

## Rolling back

Promote the previous Vercel deployment. This does not undo data; correct postings with reversals. Migrations only move forward: undo one with a new migration.
