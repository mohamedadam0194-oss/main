import { getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { setupDocuments } from "../../src/domain/setup";

export const PASSWORD = "Emulator-only-1";
const USERS: [string, string][] = [["accountant", "accountant"], ["cfo", "cfo"], ["director", "managing_director"], ["buyer", "purchasing_manager"], ["store", "warehouse_manager"], ["sales", "sales_manager"], ["rep", "sales_executive"]];

/** Emulator only: opens the current fiscal year and creates one sign-in per role. */
export default async function seed() {
  if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) throw new Error("End-to-end tests only run against emulators");
  if (!getApps().length) initializeApp({ projectId: "demo-riwaq-erp" });
  const root = getFirestore().doc("organizations/e2e");
  await getFirestore().recursiveDelete(root);
  const batch = getFirestore().batch();
  for (const d of setupDocuments(new Date().getFullYear())) batch.set(root.collection(d.collection).doc(d.id), d.data);
  for (const [name, role] of USERS) {
    const email = `${name}@example.test`;
    const user = (await getAuth().getUserByEmail(email).catch(() => null)) ?? (await getAuth().createUser({ email, password: PASSWORD }));
    batch.set(root.collection("users").doc(user.uid), { name, email, roles: [role], active: true });
  }
  await batch.commit();
}
