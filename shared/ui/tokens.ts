import type { QuadTokens } from './schema.js';

/**
 * V2 Clash Royale visual design tokens calibrated frame-by-frame from real Clash Royale videos
 * (cr_lobby_tabs.mp4, cr_live_match1.mp4, cr_official_classic.mp4, cr_deck_ui.mp4, cr_modern_ranked.mp4):
 * - Vibrant royal-blue 45-deg diamond checkerboard backdrop with top sky highlight & crisp vignette
 * - Supercell sunset-gold Battle button (#FFD42E -> #F58C00, deep #AD4D00 bevel lip)
 * - Brushed metallic slate-steel bottom nav bar (#43556D -> #2D3A4C, 1.45x + 10px raised active tab, #7AE2FF chevrons)
 * - 3 authentic battle tray skins: Classic Walnut-Oak (default), Modern Royal Blue, Obsidian Gold
 */
export const QUAD_UI_TOKENS: QuadTokens = {
  diamondBg: {
    tileLight: '#2E84DC',
    tileDark: '#236FC7',
    topGlow: '#52B4FF',
    vignette: '#0D3878',
    tileSize: 42
  },
  buttons: {
    gold: {
      top: '#FFD42E',
      bot: '#F58C00',
      lip: '#AD4D00',
      stroke: '#1C0F04',
      gloss: 0.58,
      text: '#FFFFFF'
    },
    blue: {
      top: '#52C2FF',
      bot: '#1A75E8',
      lip: '#0D4399',
      stroke: '#09172E',
      gloss: 0.48,
      text: '#FFFFFF'
    },
    green: {
      top: '#5BE860',
      bot: '#1FA334',
      lip: '#0E6B1E',
      stroke: '#09210F',
      gloss: 0.46,
      text: '#FFFFFF'
    },
    red: {
      top: '#FF5463',
      bot: '#D61E31',
      lip: '#8A0B1A',
      stroke: '#240509',
      gloss: 0.44,
      text: '#FFFFFF'
    },
    steel: {
      top: '#627996',
      bot: '#3E5169',
      lip: '#233042',
      stroke: '#101722',
      gloss: 0.34,
      text: '#FFFFFF'
    },
    dark_pill: {
      top: '#24354E',
      bot: '#152031',
      lip: '#0B121D',
      stroke: '#080D15',
      gloss: 0.2,
      text: '#F8FAFC'
    },
    recessed: {
      top: '#162D4D',
      bot: '#0E1F38',
      lip: '#2F568B',
      stroke: '#091324',
      gloss: 0.1,
      text: '#E2E8F0'
    }
  },
  trays: {
    wood: {
      top: '#825937',
      bot: '#462B18',
      bevel: '#BA8759',
      slotWell: '#331F12',
      nextBg: '#2A1A10',
      stroke: '#1C1008',
      grainAlpha: 0.16
    },
    royal: {
      top: '#2776E3',
      bot: '#0E3476',
      bevel: '#60B7FF',
      slotWell: '#102A58',
      nextBg: '#103069',
      stroke: '#071B42',
      grainAlpha: 0.0
    },
    obsidian: {
      top: '#2D374A',
      bot: '#121722',
      bevel: '#E5B85B',
      slotWell: '#0E131D',
      nextBg: '#161D2B',
      stroke: '#090C12',
      grainAlpha: 0.0
    }
  },
  navBar: {
    top: '#43556D',
    bot: '#2D3A4C',
    rim: '#738BA8',
    seam: '#1D2735',
    activeTop: '#6C87A8',
    activeBot: '#465D7A',
    arrow: '#7AE2FF',
    height: 78,
    activePop: 10,
    activeRatio: 1.45
  },
  rarity: {
    common: '#E2E8F0',
    rare: '#FB923C',
    epic: '#C026D3',
    legendary: '#FACC15'
  },
  elixir: {
    fillTop: '#FF8CFF',
    fillMid: '#ED3AE8',
    fillBot: '#990FA8',
    track: '#251034',
    goldRim: '#FACC15'
  }
};
