# Deployment

Nothing is deployed. Staging and production each need their own Firebase project. Production needs the owner's approval.

## Staging, in order

1. Create a Firebase project for staging. Turn on Firestore (production mode, choose the region with care: it cannot change later) and Authentication with email and password. Turn off public sign-up.
2. Deploy rules and indexes and wait until the indexes are ready:
   `npx firebase deploy --only firestore,storage --project <staging project>`
3. Create a Vercel project with root directory `erp`. Set the variables in `.env.example` for that environment. `FIREBASE_PRIVATE_KEY` and `FIREBASE_CLIENT_EMAIL` are secrets. Leave the emulator variables empty. Set `APP_ENV=staging`.
4. Create the first administrator from a trusted computer with the staging credentials in the shell: `npm run bootstrap -- --email … --name … --year …`
5. Repeat both worked examples in `ACCOUNTING_RULES.md` through the screens, then open Reports and check that the books reconcile.

## Before production

- Accountant has signed off the rules; opening balances are agreed.
- Firestore scheduled backups are on and a restore has been tested.
- Every query has run on a real Firestore project. The emulator does not report missing indexes.
- Error monitoring and budget alerts are on.
- Rollback: promote the previous Vercel deployment. This does not undo data; correct postings with reversals.
