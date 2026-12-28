const FIELDS = { NEXT_PUBLIC_FIREBASE_API_KEY: "apiKey", NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: "authDomain", NEXT_PUBLIC_FIREBASE_PROJECT_ID: "projectId" } as const;

/** Firebase App Hosting supplies the web app settings while building, so no environment has to repeat them. */
export function webConfig(env: Record<string, string | undefined>): Record<string, string> {
  const hosted = JSON.parse(env.FIREBASE_WEBAPP_CONFIG || "{}") as Record<string, string | undefined>;
  const found = Object.entries(FIELDS).map(([name, field]) => [name, env[name] || hosted[field]] as const);
  return Object.fromEntries(found.filter((x): x is [keyof typeof FIELDS, string] => Boolean(x[1])));
}
