import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { resolveTheme, THEME_SCRIPT, THEME_KEY } from '@/lib/theme';
import { isDevUiPath } from '@/lib/dev-ui';

vi.mock('@/lib/supabase/proxy', () => ({ updateSession: vi.fn(async () => new Response('session-handled', { status: 200 })) }));

describe('theme', () => {
  it('resolves light, dark and system', () => {
    expect(resolveTheme('light', true)).toBe('light'); expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('system', true)).toBe('dark'); expect(resolveTheme('system', false)).toBe('light');
  });
  it('the pre-paint script reads the saved choice and sets data-theme, with no external host', () => {
    expect(THEME_SCRIPT).toContain(THEME_KEY); expect(THEME_SCRIPT).toContain('documentElement.dataset.theme'); expect(THEME_SCRIPT).not.toMatch(/https?:\/\//);
  });
});

describe('sample screens (/dev/ui) never exist in production', () => {
  beforeEach(() => { vi.resetModules(); });
  it('recognises only the /dev/ui prefix', () => {
    expect(isDevUiPath('/dev/ui/kit')).toBe(true); expect(isDevUiPath('/dev/ui')).toBe(true);
    expect(isDevUiPath('/dev/uikit')).toBe(false); expect(isDevUiPath('/orders')).toBe(false);
  });
  it('production: the proxy answers 404, without a sign-in redirect and without touching the session', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const { proxy } = await import('@/proxy'); const { updateSession } = await import('@/lib/supabase/proxy');
    const res = await proxy(new NextRequest('https://example.test/dev/ui/dashboard'));
    expect(res.status).toBe(404); expect(updateSession).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
  it('development: the proxy lets the sample screens through without Supabase', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const { proxy } = await import('@/proxy'); const { updateSession } = await import('@/lib/supabase/proxy');
    const res = await proxy(new NextRequest('http://localhost/dev/ui/kit'));
    expect(res.status).toBe(200); expect(updateSession).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
  it('every other path still goes through the session gate', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const { proxy } = await import('@/proxy'); const { updateSession } = await import('@/lib/supabase/proxy');
    await proxy(new NextRequest('https://example.test/orders')); expect(updateSession).toHaveBeenCalledTimes(1);
    vi.unstubAllEnvs();
  });
});
