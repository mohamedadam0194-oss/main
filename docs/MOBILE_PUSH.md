# Phone push (Firebase) — owner setup

The app and server code are ready. Push switches on when both pieces below exist. Neither value is ever sent through chat.

1. **Firebase project** (console.firebase.google.com): create a project, add an *Android app* with package name `com.eelaf.salesops`.
2. **`google-services.json`**: download it from that Android app's settings and add it to the repository at `mobile/android/app/google-services.json` (it is client configuration, not a secret). Pushing it rebuilds the APK automatically; install the new APK from the new GitHub release.
3. **Service account** (Firebase → Project settings → Service accounts → *Generate new private key*): in Vercel → Settings → Environment Variables, add `FIREBASE_SERVICE_ACCOUNT` (Production) and paste the **entire JSON file** as the value. Redeploy. This key is secret: never commit it or send it in chat.

How it works: the app asks permission and registers the phone (`device_tokens`); each hand-off notification row is pushed once (`claim_push_batch`) right after the action that created it; dead tokens are removed automatically.
