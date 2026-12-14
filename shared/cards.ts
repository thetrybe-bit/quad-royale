import type { CardDef, CardId, UnitKind, UnitStats } from './types.js';

export const WEAK_WILD_DOG_STATS: UnitStats = {
  kind: 'weak_wild_dog',
  name: '削弱野狗',
  layer: 'ground',
  hp: 115,
  damage: 34,
  attackInterval: 0.6,
  range: 0.85,
  moveSpeed: 2.4,
  targets: 'ground',
  radius: 0.34,
  deployTime: 0.25,
  tags: ['ground']
};

export const BUYI_WILD_DOG_STATS: UnitStats = {
  kind: 'buyi_wild_dog',
  name: '布依野狗',
  layer: 'ground',
  hp: 200,
  damage: 52,
  attackInterval: 0.6,
  range: 0.9,
  moveSpeed: 2.15,
  targets: 'buildings',
  radius: 0.42,
  deployTime: 0.25,
  tags: ['ground', 'charger'],
  chargeOnEnemyHalf: true,
  chargeSpeedMultiplier: 1.6,
  chargeDamageMultiplier: 1.5
};

export const CARD_DEFS: Record<CardId, CardDef> = {
  wild_dog: {
    id: 'wild_dog',
    name: '野狗',
    cost: 2,
    kind: 'unit',
    rarity: 'common',
    summary: '2费高速地面单位，低血量但攻速极快，见人就乱咬一通。',
    counterTip: '适合低费切后排、补刀与拉扯；惧怕高伤范围伤害和电击塔。',
    accentColor: '#f59e0b',
    tags: ['ground'],
    unit: {
      kind: 'wild_dog',
      name: '野狗',
      layer: 'ground',
      hp: 260,
      damage: 58,
      attackInterval: 0.55,
      range: 0.9,
      moveSpeed: 2.5,
      targets: 'ground',
      radius: 0.42,
      deployTime: 0.7,
      tags: ['ground']
    }
  },
  disco_zombie: {
    id: 'disco_zombie',
    name: '舞王僵尸',
    cost: 6,
    kind: 'unit',
    rarity: 'legendary',
    summary: '6费召唤核心：双手举起足球跳舞，落地即召唤3只削弱版野狗并周期续召！',
    counterTip: '召唤海压制力极强，可丢电磁脉冲弹清场+打断，或用远程定点收割。',
    accentColor: '#10b981',
    tags: ['ground', 'summoner'],
    unit: {
      kind: 'disco_zombie',
      name: '舞王僵尸',
      layer: 'ground',
      hp: 920,
      damage: 105,
      attackInterval: 1.2,
      range: 3.8,
      moveSpeed: 1.25,
      targets: 'both',
      radius: 0.62,
      deployTime: 1.0,
      tags: ['ground', 'summoner'],
      projectileSpeed: 9.5,
      projectileStyle: 'soccer',
      summonInterval: 8.5,
      summonCount: 3
    }
  },
  hidden_spikes: {
    id: 'hidden_spikes',
    name: '隐形地刺',
    cost: 2,
    kind: 'trap',
    rarity: 'rare',
    summary: '2费真隐形陷阱：对手完全看不见！踩中后弹出尖刺造成范围伤害与减速。',
    counterTip: '【特殊克制】双倍暴击并打断正在冲锋的单位！怕社团侦察机反隐与电磁盲扫。',
    accentColor: '#06b6d4',
    tags: ['stealth_trap'],
    trap: {
      armTime: 0.6,
      lifetime: 28,
      charges: 2,
      rearmCooldown: 0.9,
      triggerRadius: 1.6,
      damageRadius: 1.9,
      damage: 150,
      slowFactor: 0.55,
      slowDuration: 2.0,
      counterChargerMultiplier: 2.0,
      counterSlowFactor: 0.4,
      counterSlowDuration: 2.5,
      tags: ['stealth_trap']
    }
  },
  roller_charger: {
    id: 'roller_charger',
    name: '轮滑冲锋手',
    cost: 3,
    kind: 'unit',
    rarity: 'epic',
    summary: '3费校园突击手：连续滑行2秒后进入冲锋状态，撞击造成双倍伤害！',
    counterTip: '高速破塔利器，但冲锋遇到【隐形地刺】会被直接断冲并吃2倍伤害。',
    accentColor: '#ec4899',
    tags: ['ground', 'charger'],
    unit: {
      kind: 'roller_charger',
      name: '轮滑冲锋手',
      layer: 'ground',
      hp: 620,
      damage: 115,
      attackInterval: 1.1,
      range: 1.0,
      moveSpeed: 1.9,
      targets: 'ground',
      radius: 0.5,
      deployTime: 0.9,
      tags: ['ground', 'charger'],
      chargeTime: 2.0,
      chargeSpeedMultiplier: 1.74,
      chargeDamageMultiplier: 2.0
    }
  },
  club_drone: {
    id: 'club_drone',
    name: '社团侦察机',
    cost: 3,
    kind: 'unit',
    rarity: 'rare',
    summary: '3费空中反隐单位：飞越河道无视地刺，雷达自动照出并摧毁敌方隐形地刺！',
    counterTip: '【特殊克制】专治隐形地刺；本身属于机械单位，惧怕电磁脉冲与对空射手。',
    accentColor: '#38bdf8',
    tags: ['air', 'detector', 'mech'],
    unit: {
      kind: 'club_drone',
      name: '社团侦察机',
      layer: 'air',
      hp: 430,
      damage: 62,
      attackInterval: 1.0,
      range: 3.6,
      moveSpeed: 2.0,
      targets: 'both',
      radius: 0.48,
      deployTime: 0.9,
      tags: ['air', 'detector', 'mech'],
      projectileSpeed: 12.0,
      projectileStyle: 'arrow',
      detectRadius: 4.5
    }
  },
  pe_juggernaut: {
    id: 'pe_juggernaut',
    name: '体院重装生',
    cost: 5,
    kind: 'unit',
    rarity: 'epic',
    summary: '5费高血肉盾：只盯着防御塔与建筑推进，为后排射手和舞王僵尸扛伤害。',
    counterTip: '经典推进前排；怕野狗/舞王犬海围咬与电击岗亭拉扯。',
    accentColor: '#f97316',
    tags: ['ground'],
    unit: {
      kind: 'pe_juggernaut',
      name: '体院重装生',
      layer: 'ground',
      hp: 1950,
      damage: 145,
      attackInterval: 1.4,
      range: 1.1,
      moveSpeed: 1.15,
      targets: 'buildings',
      radius: 0.68,
      deployTime: 1.0,
      tags: ['ground']
    }
  },
  archery_senior: {
    id: 'archery_senior',
    name: '弓道社学姐',
    cost: 3,
    kind: 'unit',
    rarity: 'common',
    summary: '3费远程主力：超远射程且陆空兼顾，点杀无人机和清野狗的核心输出。',
    counterTip: '躲在肉盾后面输出极高；自身偏脆，怕近身野狗和冲锋贴脸。',
    accentColor: '#a855f7',
    tags: ['ground'],
    unit: {
      kind: 'archery_senior',
      name: '弓道社学姐',
      layer: 'ground',
      hp: 360,
      damage: 88,
      attackInterval: 0.95,
      range: 5.2,
      moveSpeed: 1.65,
      targets: 'both',
      radius: 0.45,
      deployTime: 0.9,
      tags: ['ground'],
      projectileSpeed: 13.5,
      projectileStyle: 'arrow'
    }
  },
  emp_pulse: {
    id: 'emp_pulse',
    name: '电磁脉冲弹',
    cost: 4,
    kind: 'spell',
    rarity: 'epic',
    summary: '4费全图法术：范围轰炸+眩晕，【特殊克制】对机械/建筑1.6倍伤害并长晕！',
    counterTip: '即使看不见敌方隐形地刺，也可预判丢在桥头直接“盲扫排雷”！',
    accentColor: '#6366f1',
    tags: ['spell', 'emp'],
    spell: {
      radius: 3.2,
      damage: 210,
      towerDamage: 85,
      travelTime: 0.55,
      stunDuration: 0.4,
      empMechMultiplier: 1.6,
      empStunDuration: 1.2,
      destroysHiddenTraps: true,
      tags: ['spell', 'emp']
    }
  },
  campus_tesla: {
    id: 'campus_tesla',
    name: '校园电击岗亭',
    cost: 4,
    kind: 'building',
    rarity: 'rare',
    summary: '4费电磁防御建筑：吸引体院重装生走位，对机械单位造成1.35倍电击伤害。',
    counterTip: '中场拉扯核心，32秒寿命会随时间掉血；怕敌方电磁脉冲弹针对。',
    accentColor: '#14b8a6',
    tags: ['building', 'emp', 'mech'],
    unit: {
      kind: 'campus_tesla',
      name: '校园电击岗亭',
      layer: 'building',
      hp: 960,
      damage: 92,
      attackInterval: 0.95,
      range: 5.6,
      moveSpeed: 0,
      targets: 'both',
      radius: 0.85,
      deployTime: 1.0,
      tags: ['building', 'emp', 'mech'],
      projectileSpeed: 18,
      projectileStyle: 'emp_bolt',
      lifetime: 32
    }
  },
  buyi_kennel: {
    id: 'buyi_kennel',
    name: '布依狗窝',
    cost: 3,
    kind: 'building',
    rarity: 'rare',
    summary: '3费民俗召唤建筑：落地即出并周期派出只拆建筑的【布依野狗】，过河进入敌方半场触发冲刺！',
    counterTip: '既能中场拉扯拆塔单位，又能持续磨血；惧怕电磁脉冲弹（1.6倍伤）与桥头隐形地刺（2倍破冲锋）。',
    accentColor: '#2563eb',
    tags: ['building', 'summoner'],
    unit: {
      kind: 'buyi_kennel',
      name: '布依狗窝',
      layer: 'building',
      hp: 640,
      damage: 0,
      attackInterval: 1.0,
      range: 0,
      moveSpeed: 0,
      targets: 'buildings',
      radius: 0.85,
      deployTime: 1.0,
      tags: ['building', 'summoner'],
      lifetime: 28,
      summonInterval: 5.8,
      summonCount: 1,
      summonUnitKind: 'buyi_wild_dog'
    }
  }
};

export const ALL_CARD_IDS: CardId[] = [
  'wild_dog',
  'disco_zombie',
  'hidden_spikes',
  'roller_charger',
  'club_drone',
  'pe_juggernaut',
  'archery_senior',
  'emp_pulse',
  'campus_tesla',
  'buyi_kennel'
];

export function getUnitStatsByKind(kind: UnitKind): UnitStats | undefined {
  if (kind === 'weak_wild_dog') return WEAK_WILD_DOG_STATS;
  if (kind === 'buyi_wild_dog') return BUYI_WILD_DOG_STATS;
  if (Object.hasOwn(CARD_DEFS, kind)) {
    return CARD_DEFS[kind as CardId].unit;
  }
  return undefined;
}

export const DEFAULT_DECK: CardId[] = [
  'wild_dog',
  'hidden_spikes',
  'roller_charger',
  'club_drone',
  'archery_senior',
  'emp_pulse',
  'pe_juggernaut',
  'disco_zombie'
];

export const BOT_DECK_POOL: readonly CardId[][] = [
  [
    'wild_dog',
    'hidden_spikes',
    'roller_charger',
    'club_drone',
    'archery_senior',
    'emp_pulse',
    'campus_tesla',
    'buyi_kennel'
  ],
  [
    'wild_dog',
    'hidden_spikes',
    'club_drone',
    'archery_senior',
    'emp_pulse',
    'pe_juggernaut',
    'disco_zombie',
    'buyi_kennel'
  ],
  [
    'wild_dog',
    'hidden_spikes',
    'roller_charger',
    'club_drone',
    'archery_senior',
    'emp_pulse',
    'pe_juggernaut',
    'campus_tesla'
  ]
];

export function pickBotDeck(index?: number): CardId[] {
  const poolIdx =
    typeof index === 'number' && Number.isInteger(index)
      ? ((index % BOT_DECK_POOL.length) + BOT_DECK_POOL.length) % BOT_DECK_POOL.length
      : Math.floor(Math.random() * BOT_DECK_POOL.length);
  return [...BOT_DECK_POOL[poolIdx]];
}

const VALID_CARD_ID_SET = new Set<string>(ALL_CARD_IDS);

export function validateDeck(deck?: unknown): CardId[] {
  if (!Array.isArray(deck) || deck.length === 0 || deck.length > 32) {
    return [...DEFAULT_DECK];
  }
  const unique: CardId[] = [];
  for (const item of deck) {
    if (
      typeof item === 'string' &&
      Object.hasOwn(CARD_DEFS, item) &&
      VALID_CARD_ID_SET.has(item) &&
      !unique.includes(item as CardId)
    ) {
      unique.push(item as CardId);
    }
  }
  if (unique.length === 8) return unique;
  return [...DEFAULT_DECK];
}
