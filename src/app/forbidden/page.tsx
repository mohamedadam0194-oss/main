export default function Forbidden() {
  return (
    <main className="mx-auto max-w-md p-8">
      <h1 className="text-section">Access denied</h1>
      <p className="mt-2 text-body">Your role does not permit this page. Contact an administrator if you need access.</p>
      <a className="mt-4 inline-block underline" href="/dashboard">Back to dashboard</a>
    </main>
  );
}
