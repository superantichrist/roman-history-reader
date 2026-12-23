export const SETTINGS_KEY = 'roma-fontes-settings';
export const TEXT_SCALES = [0.9, 1, 1.12, 1.26, 1.42];

export type ReaderSettings = {
  size: number;
  font: 'sans' | 'serif';
  theme: 'light' | 'dark' | 'system';
  guides: 'open' | 'closed';
};

export const DEFAULT_SETTINGS: ReaderSettings = { size: 1, font: 'sans', theme: 'light', guides: 'open' };

export function parseSettings(raw: string | null): ReaderSettings {
  try {
    const value = JSON.parse(raw ?? 'null');
    if (!value || typeof value !== 'object') return DEFAULT_SETTINGS;
    return {
      size: Number.isInteger(value.size) && value.size >= 0 && value.size < TEXT_SCALES.length ? value.size : DEFAULT_SETTINGS.size,
      font: value.font === 'serif' ? 'serif' : 'sans',
      theme: value.theme === 'dark' || value.theme === 'system' ? value.theme : 'light',
      guides: value.guides === 'closed' ? 'closed' : 'open',
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function applySettings(settings: ReaderSettings) {
  const root = document.documentElement;
  const dark = settings.theme === 'dark' ||
    (settings.theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  root.dataset.theme = dark ? 'dark' : 'light';
  root.dataset.font = settings.font;
  root.style.setProperty('--reading-scale', String(TEXT_SCALES[settings.size]));
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#1b1815' : '#eee6d7');
}

/** Runs before the first paint so that a dark page never flashes white. */
export const SETTINGS_BOOT_SCRIPT = `try{var s=JSON.parse(localStorage.getItem('${SETTINGS_KEY}'))||{},r=document.documentElement;r.dataset.theme=s.theme==='dark'||s.theme==='system'&&matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';r.dataset.font=s.font==='serif'?'serif':'sans';r.style.setProperty('--reading-scale',${JSON.stringify(TEXT_SCALES)}[s.size]||1)}catch(e){}`;
