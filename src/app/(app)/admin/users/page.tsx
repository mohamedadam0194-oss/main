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
      <h1 className="text-lg font-semibold">Users</h1>
      <table className="mt-4 text-sm"><thead><tr><th className="pr-6 text-left">Name</th><th className="pr-6 text-left">Role</th><th className="text-left">Active</th></tr></thead>
        <tbody>{(data ?? []).map((u) => <tr key={u.id}><td className="pr-6">{u.full_name}</td><td className="pr-6">{u.role}</td><td>{u.active ? 'yes' : 'no'}</td></tr>)}</tbody></table>
      <h2 className="mt-8 font-medium">Add user</h2>
      <UserForm />
    </main>
  );
}

export default function UsersPage() {
  return <Suspense fallback={<TableSkeleton rows={3} />}><Users /></Suspense>;
}
