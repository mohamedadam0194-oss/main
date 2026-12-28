import { initializeApp, deleteApp } from "firebase/app";
import { afterAll, describe, expect, test } from "vitest";
import { connectFirestoreEmulator, doc, getDoc, getFirestore, setDoc } from "firebase/firestore";

const app = initializeApp({ projectId: process.env.GCLOUD_PROJECT ?? "demo-riwaq-erp", apiKey: "demo" }, "rules");
const client = getFirestore(app);
const [host, port] = process.env.FIRESTORE_EMULATOR_HOST!.split(":");
connectFirestoreEmulator(client, host!, Number(port), { mockUserToken: { sub: "intruder", role: "super_admin" } });
afterAll(() => deleteApp(app));

describe("Firestore security rules", () => {
  test.each(["organizations/o/journalEntries/x", "organizations/o/exchangeRates/x", "organizations/o/users/intruder", "organizations/o/auditLogs/x", "anything/x"])(
    "a signed-in browser cannot read or write %s",
    async (path) => {
      await expect(getDoc(doc(client, path))).rejects.toMatchObject({ code: "permission-denied" });
      await expect(setDoc(doc(client, path), { a: 1 })).rejects.toMatchObject({ code: "permission-denied" });
    },
  );
});
