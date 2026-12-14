import type { QuadTokens } from './schema.js';

/**
 * Color & proportion tokens calibrated directly from Clash Royale gameplay & lobby videos:
 * - Royal blue 45-deg diamond lobby background (cr_live_match1.mp4 00:04, cr_lobby_tabs.mp4 00:00)
 * - Supercell chunky 3D bevel extrusion buttons (gold, sky-blue, emerald, crimson, metallic steel)
 * - Flush steel bottom nav bar with 1.45x raised active tab & cyan arrows (cr_lobby_tabs.mp4)
 * - 3 authentic battle trays: Classic Walnut-Oak (default), Modern Royal Blue, Obsidian Gold
 */
export const QUAD_UI_TOKENS: QuadTokens = {
  diamondBg: {
    tileLight: '#2576CC',
    tileDark: '#1C62B5',
    topGlow: '#43A3FF',
    vignette: '#0A2E61',
    tileSize: 44
  },
  buttons: {
    gold: {
      top: '#FFE24D',
      bot: '#F59806',
      lip: '#A35100',
      stroke: '#1B1106',
      gloss: 0.54,
      text: '#FFFFFF'
    },
    blue: {
      top: '#52B8FF',
      bot: '#1D6EE0',
      lip: '#0E3E8C',
      stroke: '#0C1729',
      gloss: 0.46,
      text: '#FFFFFF'
    },
    green: {
      top: '#60E465',
      bot: '#229C35',
      lip: '#11611E',
      stroke: '#0B2110',
      gloss: 0.45,
      text: '#FFFFFF'
    },
    red: {
      top: '#FF6370',
      bot: '#CF2538',
      lip: '#85101F',
      stroke: '#24070C',
      gloss: 0.42,
      text: '#FFFFFF'
    },
    steel: {
      top: '#566F8F',
      bot: '#324359',
      lip: '#1C2736',
      stroke: '#101621',
      gloss: 0.3,
      text: '#FFFFFF'
    },
    dark_pill: {
      top: '#24344B',
      bot: '#162131',
      lip: '#0C131E',
      stroke: '#090E17',
      gloss: 0.18,
      text: '#F8FAFC'
    },
    recessed: {
      top: '#172943',
      bot: '#0F1C30',
      lip: '#2C4B76',
      stroke: '#0A1220',
      gloss: 0.08,
      text: '#E2E8F0'
    }
  },
  trays: {
    wood: {
      top: '#75533B',
      bot: '#3C2617',
      bevel: '#AB7E5A',
      slotWell: '#352115',
      nextBg: '#2C1E14',
      stroke: '#1F130B',
      grainAlpha: 0.14
    },
    royal: {
      top: '#2774DF',
      bot: '#0D306E',
      bevel: '#58AEFF',
      slotWell: '#102956',
      nextBg: '#113168',
      stroke: '#081D45',
      grainAlpha: 0.0
    },
    obsidian: {
      top: '#2D374A',
      bot: '#121722',
      bevel: '#DFB256',
      slotWell: '#0E131D',
      nextBg: '#161D2B',
      stroke: '#090C12',
      grainAlpha: 0.0
    }
  },
  navBar: {
    top: '#3D4F69',
    bot: '#233042',
    rim: '#6C86AD',
    seam: '#192230',
    activeTop: '#64BEFF',
    activeBot: '#246CD0',
    arrow: '#80EBFF',
    height: 80,
    activePop: 10,
    activeRatio: 1.45
  },
  rarity: {
    common: '#CBD5E1',
    rare: '#F59E0B',
    epic: '#C026D3',
    legendary: '#FACC15'
  },
  elixir: {
    fillTop: '#FF7AFC',
    fillMid: '#EC3AE8',
    fillBot: '#9B11AB',
    track: '#271134',
    goldRim: '#FACC15'
  }
};
