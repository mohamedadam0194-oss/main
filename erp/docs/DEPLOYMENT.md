# Deployment

The app runs on **Firebase App Hosting**. Nothing is deployed yet. Staging and production are separate Firebase projects; production needs the owner's approval.

| | Staging |
|---|---|
| Firebase project | `riwaq-erp-349cc` |
| Region, app and database | `europe-west4` |
| Backend name | `riwaq-erp` |
| App address | `https://riwaq-erp--riwaq-erp-349cc.europe-west4.hosted.app` |
| Short address, forwards to it | `https://riwaq-s-erp.web.app` |

The names matter: the addresses in `apphosting.staging.yaml` and `firebase.json` are built from them. If one differs, change both files.

## Staging: steps for the project owner

In the [Firebase console](https://console.firebase.google.com/project/riwaq-erp-349cc):

1. **Plan.** Upgrade to Blaze and set a budget alert.
2. **Firestore.** Create the `(default)` database in production mode, region `europe-west4`. The region is permanent.
3. **Authentication.** Turn on Email/Password. In Settings, User actions, turn off account creation by users.
4. **App Hosting.** Only a project owner can create the first backend. Region `europe-west4`, connect GitHub, choose this repository, root directory `/erp`, the branch that holds the reviewed code, backend name `riwaq-erp`, the existing web app. No secrets to enter.
5. In the backend's Settings, Environment, set the environment name to `staging`, save and roll out again. Without this name the app does not get its staging settings.

## Then, from a computer with access to the project

```bash
cd erp && npm ci
npx firebase deploy --project staging --only firestore          # rules and indexes; wait until indexes are ready
npx firebase deploy --project staging --only hosting:riwaq-s-erp  # the short address
FIREBASE_PROJECT_ID=riwaq-erp-349cc npm run bootstrap -- --email … --name … --year …
```

`bootstrap` needs credentials for the project: `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY` in the shell, or Google application default credentials. The app itself needs neither. Storage rules are deployed once Cloud Storage is in use.

Then repeat both worked examples in `ACCOUNTING_RULES.md` through the screens, open Reports and check that the books reconcile.

## How it is configured

- `apphosting.yaml` size and limits, for every environment. At most 4 instances, none kept running, so the first visit after a quiet period is slower.
- `apphosting.staging.yaml` staging values. Values set in the Firebase console win over both files.
- The browser's sign-in settings come from App Hosting while it builds (`src/lib/web-config.ts`).
- `APP_URL` is the public address. Requests that change data are accepted only from it or from the host the page was opened on.
- Each push to the live branch deploys. Run the pull request checks first.

## Known risks

- Firebase gives full support up to Next.js 15.2 and calls newer versions "preview". Version 16.5.3 packages and runs correctly with Firebase's build tool here; staging must confirm it.
- The emulator does not report missing indexes. Open every page and report on staging.

## Before production

- A separate Firebase project, marked as production in the console, with its own `apphosting.production.yaml`.
- Accountant has signed off the rules; opening balances are agreed.
- Firestore scheduled backups are on and a restore has been tested.
- Error monitoring and budget alerts are on.
- A custom domain such as `erp.riwaq-smart.com` is connected to the backend, with approval for the DNS change, and `APP_URL` is updated.
- Rollback: roll back to the previous rollout in App Hosting. This does not undo data; correct postings with reversals.
