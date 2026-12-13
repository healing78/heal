export const THEME_STORAGE_KEY = 'healing78_ui_theme_v2';
export const DEFAULT_THEME = 'rose';

export const LARGE_SCALE_STORAGE_KEY = 'healing78_large_font_scale_v1';
export const DEFAULT_LARGE_SCALE = 2;

export const LARGE_SCALE_OPTIONS = [
  { id: 1, shortLabel: '1단계', label: '크게 (110%)' },
  { id: 2, shortLabel: '2단계', label: '더 크게 (118%)' },
  { id: 3, shortLabel: '3단계', label: '아주 크게 (126%)' }
];

export const THEME_OPTIONS = [
  {
    id: 'rose',
    shortLabel: '로즈',
    label: '힐링 로즈 (화사함)',
    themeColor: '#e11d48',
    showDecorations: true
  },
  {
    id: 'mono',
    shortLabel: '무채색',
    label: '오피스 모노 (무채색)',
    themeColor: '#1e293b',
    showDecorations: false
  },
  {
    id: 'excel',
    shortLabel: '엑셀',
    label: '엑셀 시트 (업무모드)',
    themeColor: '#107c41',
    showDecorations: false
  },
  {
    id: 'large',
    shortLabel: '큰글',
    label: '큰글씨 (고대비)',
    themeColor: '#0f172a',
    showDecorations: false
  }
];

export function getSavedTheme() {
  if (typeof window === 'undefined') return DEFAULT_THEME;
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (THEME_OPTIONS.some((t) => t.id === saved)) {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_THEME;
}

export function getSavedLargeScale() {
  if (typeof window === 'undefined') return DEFAULT_LARGE_SCALE;
  try {
    const raw = Number(window.localStorage.getItem(LARGE_SCALE_STORAGE_KEY));
    if (LARGE_SCALE_OPTIONS.some((opt) => opt.id === raw)) {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_LARGE_SCALE;
}

export function saveAndApplyLargeScale(scale) {
  const num = Number(scale);
  const valid =
    LARGE_SCALE_OPTIONS.find((opt) => opt.id === num) ||
    LARGE_SCALE_OPTIONS.find((opt) => opt.id === DEFAULT_LARGE_SCALE);

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(LARGE_SCALE_STORAGE_KEY, String(valid.id));
    } catch {
      // ignore storage errors
    }
  }

  if (typeof document !== 'undefined') {
    const currentTheme = document.documentElement.getAttribute('data-theme');
    if (currentTheme === 'large') {
      document.documentElement.setAttribute('data-large-scale', String(valid.id));
    }
  }

  return valid.id;
}

export function saveAndApplyTheme(themeId, largeScale) {
  const validTheme =
    THEME_OPTIONS.find((t) => t.id === themeId) || THEME_OPTIONS[0];
  const resolvedScale =
    LARGE_SCALE_OPTIONS.find((opt) => opt.id === Number(largeScale))?.id ||
    getSavedLargeScale();

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, validTheme.id);
    } catch {
      // ignore storage errors
    }
  }

  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', validTheme.id);
    if (validTheme.id === 'large') {
      document.documentElement.setAttribute(
        'data-large-scale',
        String(resolvedScale)
      );
    } else {
      document.documentElement.removeAttribute('data-large-scale');
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', validTheme.themeColor);
    }
  }

  return validTheme.id;
}
