import "server-only";
import { applicationDefault, cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, type Firestore } from "firebase-admin/firestore";

const NAME = "riwaq-erp";

function app(): App {
  const existing = getApps().find((a) => a.name === NAME);
  if (existing) return existing;
  const emulated = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
  if (emulated && process.env.APP_ENV === "production") throw new Error("Refusing to use emulators when APP_ENV=production");
  if (emulated) return initializeApp({ projectId: process.env.GCLOUD_PROJECT || "demo-riwaq-erp" }, NAME);
  const { FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY } = process.env;
  if (!FIREBASE_PROJECT_ID) throw new Error("FIREBASE_PROJECT_ID is not set. See .env.example.");
  const credential =
    FIREBASE_CLIENT_EMAIL && FIREBASE_PRIVATE_KEY
      ? cert({ projectId: FIREBASE_PROJECT_ID, clientEmail: FIREBASE_CLIENT_EMAIL, privateKey: FIREBASE_PRIVATE_KEY.replace(/\\n/g, "\n") })
      : applicationDefault();
  return initializeApp({ projectId: FIREBASE_PROJECT_ID, credential }, NAME);
}

let cached: Firestore | undefined;
export function db(): Firestore {
  if (!cached) {
    cached = getFirestore(app());
    try {
      cached.settings({ ignoreUndefinedProperties: true });
    } catch {
      // Already configured by a previous hot reload of this module.
    }
  }
  return cached;
}
export const auth = () => getAuth(app());
