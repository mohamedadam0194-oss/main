/**
 * Creates the organization settings and the first administrator.
 *   npm run bootstrap -- --email you@example.com --name "Your name" --year 2026
 * It creates no business data, and prints a one-time link to set the password.
 */
import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import { getApps, initializeApp, applicationDefault, cert } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { setupDocuments } from "../src/domain/setup";

const { values } = parseArgs({ options: { email: { type: "string" }, name: { type: "string" }, year: { type: "string" } } });
if (!values.email || !values.name || !values.year) throw new Error("Usage: npm run bootstrap -- --email <email> --name <name> --year <fiscal year>");

const emulated = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
const { FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY } = process.env;
if (!emulated && !FIREBASE_PROJECT_ID) throw new Error("Set FIREBASE_PROJECT_ID, or start the emulators and set FIRESTORE_EMULATOR_HOST and FIREBASE_AUTH_EMULATOR_HOST");
const projectId = emulated ? "demo-riwaq-erp" : FIREBASE_PROJECT_ID!;
if (!getApps().length)
  initializeApp(emulated ? { projectId } : { projectId, credential: FIREBASE_CLIENT_EMAIL && FIREBASE_PRIVATE_KEY ? cert({ projectId, clientEmail: FIREBASE_CLIENT_EMAIL, privateKey: FIREBASE_PRIVATE_KEY.replace(/\\n/g, "\n") }) : applicationDefault() });

const root = getFirestore().doc(`organizations/${process.env.ERP_ORG_ID || "riwaq-smart"}`);
await getFirestore().runTransaction(async (tx) => {
  const docs = setupDocuments(Number(values.year));
  const found = await tx.getAll(...docs.map((d) => root.collection(d.collection).doc(d.id)));
  docs.forEach((d, i) => {
    if (!found[i]!.exists) tx.create(found[i]!.ref, d.data);
  });
});
const auth = getAuth();
const user = (await auth.getUserByEmail(values.email).catch(() => null)) ?? (await auth.createUser({ email: values.email, displayName: values.name, password: randomBytes(24).toString("base64url") }));
await root.collection("users").doc(user.uid).set({ name: values.name, email: values.email, roles: ["super_admin"], active: true, createdBy: "bootstrap", createdAt: new Date().toISOString() }, { merge: true });
console.log(`Administrator ready on project ${projectId}. Set the password here:\n${await auth.generatePasswordResetLink(values.email)}`);
