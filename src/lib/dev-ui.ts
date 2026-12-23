/** The /dev/ui sample screens exist only outside production builds. They render real view components with fixed sample data and never touch Supabase. */
export const DEV_UI_PREFIX = '/dev/ui';
export const isDevUiPath = (path: string) => path === DEV_UI_PREFIX || path.startsWith(DEV_UI_PREFIX + '/');
export const devUiEnabled = () => process.env.NODE_ENV !== 'production';
