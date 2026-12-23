import { Suspense } from 'react';
import { requireSession } from '@/server/session';
import { TableSkeleton } from '@/components/ui/states';
import { createClient } from '@/lib/supabase/server';
import { UserForm } from './user-form';

async function Users() {
  await requireSession('/admin/users');
  const supabase = await createClient();
  const { data } = await supabase.from('profiles_api').select('id, full_name, role, active').order('full_name');
  return (
    <main className="p-6">
      <h1 className="text-section">Users</h1>
      <table className="mt-4 text-body"><thead><tr><th className="pe-6 text-start">Name</th><th className="pe-6 text-start">Role</th><th className="text-start">Active</th></tr></thead>
        <tbody>{(data ?? []).map((u) => <tr key={u.id}><td className="pe-6">{u.full_name}</td><td className="pe-6">{u.role}</td><td>{u.active ? 'yes' : 'no'}</td></tr>)}</tbody></table>
      <h2 className="mt-8 font-medium">Add user</h2>
      <UserForm />
    </main>
  );
}

export default function UsersPage() {
  return <Suspense fallback={<TableSkeleton rows={3} />}><Users /></Suspense>;
}
