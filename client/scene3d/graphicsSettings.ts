export type QualityPreset = 'ultra' | 'high' | 'medium' | 'low' | 'custom';

export interface GraphicsSettings {
  preset: QualityPreset;
  shadowQuality: 'high' | 'medium' | 'off';
  dprCap: 2 | 1.5 | 1;
  antialias: boolean;
  glassBlur: boolean;
  particleDensity: 'full' | 'reduced';
}

export const GRAPHICS_SETTINGS_STORAGE_KEY = 'quad_royale_graphics_v1';

export const DEFAULT_GRAPHICS_SETTINGS: GraphicsSettings = {
  preset: 'high',
  shadowQuality: 'high',
  dprCap: 2,
  antialias: true,
  glassBlur: true,
  particleDensity: 'full'
};

export const QUALITY_PRESETS: Record<Exclude<QualityPreset, 'custom'>, GraphicsSettings> = {
  ultra: {
    preset: 'ultra',
    shadowQuality: 'high',
    dprCap: 2,
    antialias: true,
    glassBlur: true,
    particleDensity: 'full'
  },
  high: {
    preset: 'high',
    shadowQuality: 'high',
    dprCap: 2,
    antialias: true,
    glassBlur: true,
    particleDensity: 'full'
  },
  medium: {
    preset: 'medium',
    shadowQuality: 'medium',
    dprCap: 1.5,
    antialias: true,
    glassBlur: true,
    particleDensity: 'full'
  },
  low: {
    preset: 'low',
    shadowQuality: 'off',
    dprCap: 1,
    antialias: false,
    glassBlur: false,
    particleDensity: 'reduced'
  }
};

function isValidPreset(v: unknown): v is QualityPreset {
  return v === 'ultra' || v === 'high' || v === 'medium' || v === 'low' || v === 'custom';
}

function isValidShadowQuality(v: unknown): v is GraphicsSettings['shadowQuality'] {
  return v === 'high' || v === 'medium' || v === 'off';
}

function isValidDprCap(v: unknown): v is GraphicsSettings['dprCap'] {
  return v === 2 || v === 1.5 || v === 1;
}

function isValidParticleDensity(v: unknown): v is GraphicsSettings['particleDensity'] {
  return v === 'full' || v === 'reduced';
}

export function loadGraphicsSettings(): GraphicsSettings {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { ...DEFAULT_GRAPHICS_SETTINGS };
    }
    const raw = window.localStorage.getItem(GRAPHICS_SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_GRAPHICS_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<GraphicsSettings> | null;
    if (!parsed || typeof parsed !== 'object') {
      return { ...DEFAULT_GRAPHICS_SETTINGS };
    }
    return {
      preset: isValidPreset(parsed.preset) ? parsed.preset : DEFAULT_GRAPHICS_SETTINGS.preset,
      shadowQuality: isValidShadowQuality(parsed.shadowQuality)
        ? parsed.shadowQuality
        : DEFAULT_GRAPHICS_SETTINGS.shadowQuality,
      dprCap: isValidDprCap(parsed.dprCap) ? parsed.dprCap : DEFAULT_GRAPHICS_SETTINGS.dprCap,
      antialias:
        typeof parsed.antialias === 'boolean'
          ? parsed.antialias
          : DEFAULT_GRAPHICS_SETTINGS.antialias,
      glassBlur:
        typeof parsed.glassBlur === 'boolean'
          ? parsed.glassBlur
          : DEFAULT_GRAPHICS_SETTINGS.glassBlur,
      particleDensity: isValidParticleDensity(parsed.particleDensity)
        ? parsed.particleDensity
        : DEFAULT_GRAPHICS_SETTINGS.particleDensity
    };
  } catch {
    return { ...DEFAULT_GRAPHICS_SETTINGS };
  }
}

export function saveGraphicsSettings(settings: GraphicsSettings): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(GRAPHICS_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota or private-mode access errors
  }
}
