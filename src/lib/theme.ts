export type ThemeChoice = 'light' | 'dark' | 'system';
export const THEME_KEY = 'so-theme';

/** Resolves a stored choice to the concrete theme to paint. */
export function resolveTheme(choice: ThemeChoice, systemDark: boolean): 'light' | 'dark' { return choice === 'system' ? (systemDark ? 'dark' : 'light') : choice; }

/** Inline script run before first paint (the CSP allows inline scripts from this origin only). Kept dependency-free. */
export const THEME_SCRIPT = `(function(){try{var c=localStorage.getItem('${THEME_KEY}')||'system';var d=c==='dark'||(c==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.dataset.theme=d?'dark':'light';}catch(e){}})();`;
