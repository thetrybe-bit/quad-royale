import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { compileQuadUiAssets, REPO_ROOT } from '../scripts/compile-ui.js';
import {
  evalQuadCondition,
  evaluateQuadUi,
  hitTestQuadUi,
  resolveQuadString
} from '../shared/ui/layoutSolver.js';
import { QUAD_ACTION_IDS, type QuadUiBundle, type QuadUiState } from '../shared/ui/schema.js';
import { createQuadUiBundle, QUAD_UI_SCREENS } from '../shared/ui/screens.js';

function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectTsFiles(full));
    else if (entry.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

test('shared/ui contains zero Node-only imports (strictly isomorphic)', () => {
  const files = collectTsFiles(resolve(REPO_ROOT, 'shared/ui'));
  assert.ok(files.length >= 4);
  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    assert.equal(/\bfrom\s+['"]node:/.test(src), false, `Found node: import in ${file}`);
    assert.equal(/\brequire\s*\(\s*['"]node:/.test(src), false, `Found node: require in ${file}`);
  }
});

test('QuadUI compiler output is deterministic and synced on disk across all 3 platforms', () => {
  const res = compileQuadUiAssets({ checkOnly: true });
  assert.deepEqual(res.errors, []);
  assert.deepEqual(res.mismatches, [], `Out-of-date generated files: ${res.mismatches.join(', ')}`);

  const bundleJson = JSON.parse(
    readFileSync(resolve(REPO_ROOT, 'public/ui/quad_ui_bundle.json'), 'utf8')
  ) as QuadUiBundle;
  assert.equal(bundleJson.version, 2);
  assert.equal(bundleJson.designWidth, 500);
  assert.equal(bundleJson.designHeight, 880);
  assert.ok(bundleJson.tokens.trays.wood);
  assert.ok(bundleJson.tokens.trays.royal);
  assert.ok(bundleJson.tokens.trays.obsidian);

  const winHpp = readFileSync(resolve(REPO_ROOT, 'native/windows/src/quad_ui_gen.hpp'), 'utf8');
  // Every C++ float literal must contain a decimal point before `f` (never `0f`).
  assert.equal(/(?<![\d.])[0-9]+f\b/.test(winHpp), false, 'Invalid integer+f literal found in quad_ui_gen.hpp');
  const macSwift = readFileSync(
    resolve(REPO_ROOT, 'native/macos/Sources/QuadRoyaleMac/QuadUIGen.swift'),
    'utf8'
  );
  for (const actionId of QUAD_ACTION_IDS) {
    assert.ok(winHpp.includes(`"${actionId}"`), `C++ header missing action ${actionId}`);
    assert.ok(macSwift.includes(`"${actionId}"`), `Swift file missing action ${actionId}`);
  }
  for (const screenKey of Object.keys(QUAD_UI_SCREENS)) {
    assert.ok(winHpp.includes(`"${screenKey}"`), `C++ header missing screen ${screenKey}`);
    assert.ok(macSwift.includes(`"${screenKey}"`), `Swift file missing screen ${screenKey}`);
    assert.ok(bundleJson.screens[screenKey as keyof typeof bundleJson.screens]);
  }
  assert.equal(existsSync(resolve(REPO_ROOT, 'public/art/arena-campus.png')), true);
});

test('QuadUI condition & string resolver handles flags, negation, items, and scalars', () => {
  const state: QuadUiState = {
    flags: { a: true, b: false },
    strings: { greeting: '校园对战' },
    numbers: { level: 7 },
    lists: {}
  };
  assert.equal(evalQuadCondition(undefined, state), true);
  assert.equal(evalQuadCondition('a', state), true);
  assert.equal(evalQuadCondition('!a', state), false);
  assert.equal(evalQuadCondition('!b', state), true);

  assert.equal(
    resolveQuadString('$greeting · Lv.$level · $itemLabel', state, { id: 'c1', label: '野狗' }, 2),
    '校园对战 · Lv.7 · 野狗'
  );
  assert.equal(
    resolveQuadString('$itemAction', state, { id: 'c1', action: 'toggle_deck_card' }, 0),
    'toggle_deck_card'
  );
});

test('QuadUI nav_bar enforces 1.45x active tab width & 10px upward pop', () => {
  const bundle = createQuadUiBundle();
  const state: QuadUiState = {
    flags: { inLobby: true },
    strings: {
      level: '3',
      xpText: '50/100',
      trophiesText: '400',
      crownsTotalText: '12',
      playerName: 'Tester',
      onlineText: '在线',
      muteIcon: 'play',
      recordSummary: '胜 1 · 负 0',
      deckAvgElixirText: '3.5',
      battleModeSub: '标准人机'
    },
    numbers: { xpRatio: 0.5 },
    lists: {}
  };
  const layout = evaluateQuadUi(bundle.screens.lobby_battle, 500, 880, state, bundle.tokens);
  const navOp = layout.ops.find((o) => o.kind === 'nav_bar');
  assert.ok(navOp);
  const tabHits = layout.hits.filter((h) => h.id.startsWith('nav_tab_'));
  assert.equal(tabHits.length, 4);
  const activeHit = tabHits.find((h) => h.param === 'battle');
  const inactiveHit = tabHits.find((h) => h.param === 'deck');
  assert.ok(activeHit && inactiveHit);
  assert.ok(Math.abs(activeHit.rect.w / inactiveHit.rect.w - 1.45) < 0.005);
  assert.equal(activeHit.rect.y, navOp.rect.y - 10);
});

test('QuadUI battle HUD leaves 3D center open for pointer pass-through and hits hand tiles first', () => {
  const bundle = createQuadUiBundle();
  const state: QuadUiState = {
    flags: { isBotMatch: true, doubleElixir: false },
    strings: {
      enemyName: 'Bot',
      timerLabel: '剩余时间',
      timerLabelColor: '#E2E8F0',
      timerText: '02:30',
      enemyCrowns: '0',
      myCrowns: '0',
      trayTheme: 'wood',
      nextCardId: 'wild_dog',
      nextCardRarity: 'common',
      nextCardName: '校门口野狗',
      elixirText: '5',
      elixirFullText: ''
    },
    numbers: { nextCardCost: 3, elixirRatio: 0.5 },
    lists: {
      hand: [0, 1, 2, 3].map((i) => ({
        id: `c${i}`,
        label: `Card${i}`,
        artKey: 'wild_dog',
        cost: 3,
        rarity: 'common',
        hotkey: String(i + 1)
      }))
    }
  };
  const layout = evaluateQuadUi(bundle.screens.battle_hud, 500, 880, state, bundle.tokens);
  // Center arena must be open (no hit rect)
  assert.equal(hitTestQuadUi(layout, 250, 440), undefined);
  // Tray background blocks pointer without triggering a card action
  const trayHit = hitTestQuadUi(layout, 12, 872);
  assert.ok(trayHit);
  assert.equal(trayHit.action, 'none');
  // Clicking a hand tile returns hand_slot_down with exact slot index
  const handHits = layout.hits.filter((h) => h.action === 'hand_slot_down');
  assert.equal(handHits.length, 4);
  for (let i = 0; i < 4; i++) {
    const h = hitTestQuadUi(
      layout,
      handHits[i].rect.x + handHits[i].rect.w * 0.5,
      handHits[i].rect.y + handHits[i].rect.h * 0.5
    );
    assert.ok(h);
    assert.equal(h.action, 'hand_slot_down');
    assert.equal(h.index, i);
  }
});

test('QuadUI deck pool scroller computes overflow height and shifts clipped card rects', () => {
  const bundle = createQuadUiBundle();
  const baseState: QuadUiState = {
    flags: {},
    strings: {
      level: '1',
      xpText: '0/100',
      trophiesText: '0',
      crownsTotalText: '0',
      deckAvgElixir: '3.5',
      deckAvgElixirLabel: '均费 3.5',
      allCardsCountText: '10 张'
    },
    numbers: { xpRatio: 0 },
    lists: {
      deck: Array.from({ length: 8 }, (_, i) => ({
        id: `d${i}`,
        label: `D${i}`,
        artKey: 'wild_dog',
        cost: 3,
        rarity: 'common',
        action: 'toggle_deck_card',
        param: `d${i}`
      })),
      allCards: Array.from({ length: 10 }, (_, i) => ({
        id: `a${i}`,
        label: `A${i}`,
        artKey: 'wild_dog',
        cost: 3,
        rarity: 'common',
        action: 'toggle_deck_card',
        param: `a${i}`
      }))
    },
    scrollOffsets: { deck_pool: 0 }
  };
  const topLayout = evaluateQuadUi(bundle.screens.lobby_deck, 420, 700, baseState, bundle.tokens);
  const contentH = topLayout.scrollContentHeights.deck_pool;
  const viewH = topLayout.scrollViewportHeights.deck_pool;
  assert.ok(contentH > viewH, `Expected deck_pool content (${contentH}) > viewport (${viewH}) at 420x700`);

  const scrolledState: QuadUiState = {
    ...baseState,
    scrollOffsets: { deck_pool: 80 }
  };
  const scrolledLayout = evaluateQuadUi(bundle.screens.lobby_deck, 420, 700, scrolledState, bundle.tokens);
  const topCardTop = topLayout.ops.find((o) => o.resolved.cardId === 'a8');
  const scrolledCardTop = scrolledLayout.ops.find((o) => o.resolved.cardId === 'a8');
  assert.ok(scrolledCardTop);
  if (topCardTop) {
    assert.ok(scrolledCardTop.rect.y < topCardTop.rect.y);
  }
});

test('QuadUI expandChildren inherits repeat item to grandchildren (encySpecs & replays) and hides empty watch_replay', () => {
  const bundle = createQuadUiBundle();
  const baseLists: QuadUiState['lists'] = {
    allCards: Array.from({ length: 10 }, (_, i) => ({
      id: `c${i}`,
      label: `卡牌${i}`,
      artKey: 'wild_dog',
      cost: 2,
      rarity: 'common',
      action: 'select_ency_card',
      param: `c${i}`
    })),
    encySpecs: [
      { id: 'spec_0', label: '生命 / 伤害', sub: '350 / 70' },
      { id: 'spec_1', label: '移速 / 射程', sub: '4.5 / 近战' }
    ],
    replays: [
      { id: 'rep_1', label: '蓝方胜 (3:1) · 人机', sub: '国王塔倒塌 · 01:42', action: 'watch_replay', param: 'rep_1' }
    ]
  };
  const sharedStrings = {
    level: '1',
    xpText: '0/100',
    trophiesText: '0',
    crownsTotalText: '0',
    allCardsCountText: '10 张',
    encyCardId: 'wild_dog',
    encyCardArt: 'wild_dog',
    encyCardRarity: 'common',
    encyCardName: '野狗 · 2圣水',
    encyRarityLabel: '普通',
    encyTypeLabel: '地面部队',
    encySummary: '低费高攻速单位',
    encyCounterTip: '惧怕范围伤害'
  };

  const encyLayout = evaluateQuadUi(
    bundle.screens.lobby_ency,
    500,
    880,
    { flags: {}, strings: sharedStrings, numbers: { xpRatio: 0, encyCardCost: 2 }, lists: baseLists },
    bundle.tokens
  );
  const encyTexts = encyLayout.ops.filter((o) => o.kind === 'text').map((o) => String(o.resolved.text ?? ''));
  assert.ok(encyTexts.includes('生命 / 伤害'), 'encySpecs grandchild label missing');
  assert.ok(encyTexts.includes('350 / 70'), 'encySpecs grandchild value missing');
  assert.ok(encyTexts.includes('移速 / 射程'));
  assert.ok(encyTexts.includes('4.5 / 近战'));

  const replaysPopulated = evaluateQuadUi(
    bundle.screens.lobby_replays,
    500,
    880,
    { flags: { hasReplays: true }, strings: sharedStrings, numbers: { xpRatio: 0 }, lists: baseLists },
    bundle.tokens
  );
  const repTexts = replaysPopulated.ops.filter((o) => o.kind === 'text').map((o) => String(o.resolved.text ?? ''));
  assert.ok(repTexts.includes('蓝方胜 (3:1) · 人机'), 'replays grandchild title missing');
  assert.ok(repTexts.includes('国王塔倒塌 · 01:42'), 'replays grandchild sub missing');
  const watchHit = replaysPopulated.hits.find((h) => h.action === 'watch_replay');
  assert.ok(watchHit && watchHit.param === 'rep_1', 'watch_replay grandchild param missing');

  const replaysEmpty = evaluateQuadUi(
    bundle.screens.lobby_replays,
    500,
    880,
    { flags: { hasReplays: false }, strings: sharedStrings, numbers: { xpRatio: 0 }, lists: { replays: [] } },
    bundle.tokens
  );
  assert.equal(replaysEmpty.hits.filter((h) => h.action === 'watch_replay').length, 0);
  assert.ok(replaysEmpty.hits.some((h) => h.action === 'refresh_replays'));
});
