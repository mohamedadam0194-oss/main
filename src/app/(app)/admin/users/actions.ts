'use server';
import { revalidatePath } from 'next/cache';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireSession } from '@/server/session';
import { createUserSchema } from '@/server/admin-users';

export type CreateUserState = { ok?: boolean; error?: string };

export async function createUser(_prev: CreateUserState | undefined, form: FormData): Promise<CreateUserState> {
  const me = await requireSession('/admin/users'); // re-verified on every action call, never trusted from the page
  const parsed = createUserSchema.safeParse({
    email: form.get('email'), fullName: form.get('fullName'), role: form.get('role'),
    departmentId: form.get('departmentId') || null, password: form.get('password'),
  });
  if (!parsed.success) return { error: 'Check the fields: ' + parsed.error.issues.map((i) => i.path.join('.')).join(', ') };
  const v = parsed.data;
  const admin = createAdminClient();
  const created = await admin.auth.admin.createUser({ email: v.email, password: v.password, email_confirm: true });
  if (created.error || !created.data.user) return { error: 'Could not create the sign-in account (it may already exist).' };
  const uid = created.data.user.id;
  const { error } = await admin.rpc('admin_upsert_profile', { p_actor: me.id, p_user: uid, p_full_name: v.fullName, p_role: v.role, p_department: v.departmentId ?? undefined, p_active: true });
  if (error) {
    // Compensate: do not leave an auth user without a profile.
    await admin.auth.admin.deleteUser(uid);
    return { error: 'Could not save the profile; the sign-in account was rolled back.' };
  }
  revalidatePath('/admin/users');
  return { ok: true };
}
