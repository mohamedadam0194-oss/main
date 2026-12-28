import "server-only";
import { setupDocuments } from "@/domain/setup";
import { db } from "./firebase";

/** Safe to run again: existing records are never overwritten. */
export async function setupOrganization(orgId: string, opts: { fiscalYear: number }) {
  const root = db().doc(`organizations/${orgId}`);
  const docs = setupDocuments(opts.fiscalYear);
  await db().runTransaction(async (tx) => {
    const found = await tx.getAll(...docs.map((d) => root.collection(d.collection).doc(d.id)));
    docs.forEach((d, i) => {
      if (!found[i]!.exists) tx.create(found[i]!.ref, d.data);
    });
  });
}
