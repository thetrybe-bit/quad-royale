import type { QuadNavTabDef, QuadNode, QuadScreenKey, QuadUiBundle } from './schema.js';
import { QUAD_UI_TOKENS } from './tokens.js';

const LOBBY_TABS: QuadNavTabDef[] = [
  { id: 'battle', label: '对战', icon: 'swords', param: 'battle' },
  { id: 'deck', label: '卡组', icon: 'cards', param: 'deck' },
  { id: 'ency', label: '图鉴', icon: 'book', param: 'ency' },
  { id: 'replays', label: '战报', icon: 'replay', param: 'replays' }
];

function makeTopResourceHeader(): QuadNode {
  return {
    id: 'top_chrome',
    kind: 'panel',
    wType: 'fill',
    hType: 'px',
    hVal: 46,
    pad: [6, 12, 6, 12],
    props: {
      topHex: '#1D2D44',
      botHex: '#111C2C',
      strokeHex: '#3D7BE0',
      strokeW: 1.5,
      radius: 0,
      gloss: 0.16
    },
    children: [
      {
        kind: 'hbox',
        wType: 'fill',
        hType: 'fill',
        gap: 8,
        align: 'center',
        children: [
          {
            id: 'level_star_badge',
            kind: 'level_star',
            wType: 'px',
            wVal: 34,
            hType: 'px',
            hVal: 34,
            props: { value: '$level' }
          },
          {
            id: 'xp_bar',
            kind: 'progress_bar',
            wType: 'px',
            wVal: 92,
            hType: 'px',
            hVal: 18,
            props: {
              ratioBind: 'xpRatio',
              fillTopHex: '#52D1FF',
              fillBotHex: '#177EE6',
              trackHex: '#0A1422',
              strokeHex: '#070E18',
              text: '$xpText'
            }
          },
          { kind: 'vbox', wType: 'flex', wVal: 1, hType: 'px', hVal: 1 },
          {
            id: 'trophy_pill',
            kind: 'panel',
            wType: 'px',
            wVal: 92,
            hType: 'px',
            hVal: 28,
            pad: [3, 8, 3, 8],
            props: {
              topHex: '#0F1A2B',
              botHex: '#09111D',
              strokeHex: '#2F486D',
              strokeW: 1.4,
              radius: 10
            },
            children: [
              {
                kind: 'hbox',
                wType: 'fill',
                hType: 'fill',
                gap: 5,
                align: 'center',
                justify: 'between',
                children: [
                  { kind: 'icon', wType: 'px', wVal: 15, hType: 'px', hVal: 15, props: { icon: 'trophy', iconSize: 15, iconColor: '#FACC15' } },
                  {
                    kind: 'text',
                    wType: 'flex',
                    wVal: 1,
                    hType: 'fill',
                    props: {
                      text: '$trophiesText',
                      fontSize: 13.5,
                      colorHex: '#FFE24D',
                      strokeHex: '#0B0F17',
                      strokeW: 2.3,
                      textAlign: 'right',
                      bold: true,
                      shrinkToFit: true
                    }
                  }
                ]
              }
            ]
          },
          {
            id: 'crown_pill',
            kind: 'panel',
            wType: 'px',
            wVal: 68,
            hType: 'px',
            hVal: 28,
            pad: [3, 8, 3, 8],
            props: {
              topHex: '#0F1A2B',
              botHex: '#09111D',
              strokeHex: '#2F486D',
              strokeW: 1.4,
              radius: 10
            },
            children: [
              {
                kind: 'hbox',
                wType: 'fill',
                hType: 'fill',
                gap: 4,
                align: 'center',
                justify: 'between',
                children: [
                  { kind: 'icon', wType: 'px', wVal: 15, hType: 'px', hVal: 15, props: { icon: 'crown_mini', iconSize: 15, iconColor: '#FBBF24' } },
                  {
                    kind: 'text',
                    wType: 'flex',
                    wVal: 1,
                    hType: 'fill',
                    props: {
                      text: '$crownsTotalText',
                      fontSize: 13.5,
                      colorHex: '#FFFFFF',
                      strokeHex: '#0B0F17',
                      strokeW: 2.3,
                      textAlign: 'right',
                      bold: true,
                      shrinkToFit: true
                    }
                  }
                ]
              }
            ]
          },
          {
            id: 'btn_lobby_settings',
            kind: 'bevel_btn',
            wType: 'px',
            wVal: 34,
            hType: 'px',
            hVal: 32,
            action: 'open_settings',
            props: {
              variant: 'steel',
              icon: 'gear',
              iconSize: 17,
              radius: 9,
              lipH: 4
            }
          }
        ]
      }
    ]
  };
}

function makeNavBar(activeTab: string): QuadNode {
  return {
    id: `nav_bar_${activeTab}`,
    kind: 'nav_bar',
    wType: 'fill',
    hType: 'px',
    hVal: QUAD_UI_TOKENS.navBar.height,
    props: {
      activeTabBind: activeTab,
      tabs: LOBBY_TABS
    }
  };
}

function makeReplaySplashTopRow(): QuadNode {
  return {
    kind: 'hbox',
    wType: 'fill',
    hType: 'px',
    hVal: 40,
    pad: [3, 12, 2, 12],
    gap: 8,
    align: 'center',
    children: [
      {
        id: 'player_nameplate',
        kind: 'panel',
        wType: 'flex',
        wVal: 1,
        hType: 'px',
        hVal: 34,
        pad: [3, 10, 3, 8],
        action: 'open_settings',
        props: {
          topHex: '#14294A',
          botHex: '#0D1C34',
          strokeHex: '#3A6BB5',
          strokeW: 1.4,
          alpha: 0.86,
          radius: 10
        },
        children: [
          {
            kind: 'hbox',
            wType: 'fill',
            hType: 'fill',
            gap: 7,
            align: 'center',
            justify: 'between',
            children: [
              { kind: 'icon', wType: 'px', wVal: 18, hType: 'px', hVal: 18, props: { icon: 'shield', iconSize: 18, iconColor: '#60A5FA' } },
              {
                kind: 'text',
                wType: 'flex',
                wVal: 1,
                hType: 'fill',
                props: {
                  text: '$playerName',
                  fontSize: 14.5,
                  colorHex: '#FFFFFF',
                  strokeHex: '#070E1A',
                  strokeW: 2.6,
                  textAlign: 'left',
                  bold: true,
                  shrinkToFit: true
                }
              },
              {
                kind: 'panel',
                wType: 'px',
                wVal: 72,
                hType: 'px',
                hVal: 20,
                pad: [1, 6, 1, 6],
                props: {
                  topHex: '#0C2820',
                  botHex: '#081D17',
                  strokeHex: '#34D399',
                  strokeW: 1.2,
                  radius: 10
                },
                children: [
                  {
                    kind: 'text',
                    wType: 'fill',
                    hType: 'fill',
                    props: {
                      text: '$onlineText',
                      fontSize: 10,
                      colorHex: '#6EE7B7',
                      textAlign: 'center',
                      bold: true,
                      shrinkToFit: true
                    }
                  }
                ]
              }
            ]
          }
        ]
      },
      {
        id: 'btn_lobby_bgm',
        kind: 'bevel_btn',
        wType: 'px',
        wVal: 38,
        hType: 'px',
        hVal: 34,
        action: 'toggle_mute',
        props: {
          variant: 'steel',
          icon: '$muteIcon',
          iconSize: 17,
          radius: 9,
          lipH: 4
        }
      },
      {
        id: 'btn_replay_splash',
        kind: 'bevel_btn',
        wType: 'px',
        wVal: 80,
        hType: 'px',
        hVal: 34,
        action: 'replay_splash',
        props: {
          variant: 'steel',
          icon: 'play',
          iconSize: 12,
          label: '重播开机',
          fontSize: 11.5,
          radius: 9,
          lipH: 4
        }
      }
    ]
  };
}

function makeTwinProgressStrip(): QuadNode {
  return {
    kind: 'hbox',
    wType: 'fill',
    hType: 'px',
    hVal: 50,
    pad: [3, 12, 2, 12],
    gap: 10,
    align: 'center',
    children: [
      {
        id: 'quest_card_record',
        kind: 'panel',
        wType: 'flex',
        wVal: 1,
        hType: 'fill',
        pad: [4, 10, 5, 10],
        action: 'switch_tab',
        param: 'replays',
        props: {
          slotStyle: 'quest_card',
          topHex: '#183766',
          botHex: '#0F2445',
          strokeHex: '#3B78C9',
          strokeW: 1.6,
          lipHex: '#091529',
          lipH: 3,
          radius: 11,
          accentBarHex: '#38BDF8'
        },
        children: [
          {
            kind: 'vbox',
            wType: 'fill',
            hType: 'fill',
            gap: 3,
            justify: 'center',
            children: [
              {
                kind: 'hbox',
                wType: 'fill',
                hType: 'px',
                hVal: 15,
                gap: 5,
                align: 'center',
                children: [
                  { kind: 'icon', wType: 'px', wVal: 14, hType: 'px', hVal: 14, props: { icon: 'trophy', iconSize: 14, iconColor: '#38BDF8' } },
                  { kind: 'text', wType: 'flex', wVal: 1, hType: 'fill', props: { text: '今日战绩', fontSize: 11, colorHex: '#DBEAFE', strokeHex: '#08101C', strokeW: 1.8, textAlign: 'left', bold: true, shrinkToFit: true } }
                ]
              },
              {
                kind: 'progress_bar',
                wType: 'fill',
                hType: 'px',
                hVal: 16,
                props: {
                  ratioBind: 'winRateRatio',
                  fillTopHex: '#52C4FF',
                  fillBotHex: '#1A75E8',
                  trackHex: '#0A1526',
                  strokeHex: '#070E18',
                  text: '$recordSummary'
                }
              }
            ]
          }
        ]
      },
      {
        id: 'quest_card_crown_chest',
        kind: 'panel',
        wType: 'flex',
        wVal: 1,
        hType: 'fill',
        pad: [4, 10, 5, 10],
        action: 'start_bot',
        props: {
          slotStyle: 'quest_card',
          topHex: '#183766',
          botHex: '#0F2445',
          strokeHex: '#3B78C9',
          strokeW: 1.6,
          lipHex: '#091529',
          lipH: 3,
          radius: 11,
          accentBarHex: '#FACC15'
        },
        children: [
          {
            kind: 'vbox',
            wType: 'fill',
            hType: 'fill',
            gap: 3,
            justify: 'center',
            children: [
              {
                kind: 'hbox',
                wType: 'fill',
                hType: 'px',
                hVal: 15,
                gap: 5,
                align: 'center',
                children: [
                  { kind: 'icon', wType: 'px', wVal: 14, hType: 'px', hVal: 14, props: { icon: 'crown_mini', iconSize: 14, iconColor: '#FACC15' } },
                  { kind: 'text', wType: 'flex', wVal: 1, hType: 'fill', props: { text: '皇冠宝箱', fontSize: 11, colorHex: '#FEF08A', strokeHex: '#08101C', strokeW: 1.8, textAlign: 'left', bold: true, shrinkToFit: true } }
                ]
              },
              {
                kind: 'progress_bar',
                wType: 'fill',
                hType: 'px',
                hVal: 16,
                props: {
                  ratioBind: 'crownChestRatio',
                  fillTopHex: '#FFD42E',
                  fillBotHex: '#F59E0B',
                  trackHex: '#0A1526',
                  strokeHex: '#070E18',
                  text: '$crownChestText'
                }
              }
            ]
          }
        ]
      }
    ]
  };
}

/**
 * True Clash Royale Battle / Home Screen (calibrated from cr_live_match1.mp4 00:04 & cr_lobby_tabs.mp4):
 * Compact Top Strip + Player Crest + Twin Progress Cards -> Spacious Diamond Stage + Floating Arena Plinth ->
 * Recessed Clash Battle Dock ([Deck | 对战 | 模式]) -> 3-Slot Chest Quick Bay -> Brushed Steel Nav Bar.
 */
const lobbyBattleScreen: QuadNode = {
  id: 'screen_lobby_battle',
  kind: 'zbox',
  wType: 'fill',
  hType: 'fill',
  children: [
    { id: 'bg_lobby_battle', kind: 'diamond_bg', visibleWhen: '!lobby3dActive', wType: 'fill', hType: 'fill' },
    {
      kind: 'vbox',
      wType: 'fill',
      hType: 'fill',
      gap: 0,
      children: [
        makeTopResourceHeader(),
        makeReplaySplashTopRow(),
        makeTwinProgressStrip(),
        // Spacious middle showcase surrounded by royal blue diamonds
        {
          kind: 'vbox',
          wType: 'fill',
          hType: 'flex',
          hVal: 1,
          pad: [4, 16, 4, 16],
          align: 'center',
          justify: 'center',
          children: [
            {
              id: 'home_arena_pedestal',
              kind: 'arena_pedestal',
              wType: 'pct',
              wVal: 90,
              maxW: 416,
              hType: 'pct',
              hVal: 92,
              maxH: 296,
              minH: 196,
              props: {
                ribbonStyle: 'bottom_classic',
                artKey: 'arena_campus',
                ribbonText: '一阶竞技场',
                titleText: '摩登都市校园',
                subText: '1v1 校园实时竞技 · 20Hz 同步',
                haloHex: '#52B4FF'
              }
            }
          ]
        },
        // Iconic Recessed 3-Piece Clash Royale Battle Dock
        {
          id: 'home_battle_dock',
          kind: 'panel',
          wType: 'fill',
          hType: 'px',
          hVal: 92,
          pad: [5, 12, 7, 12],
          props: {
            dockStyle: 'clash_battle_dock',
            topHex: '#13284A',
            botHex: '#0B1A33',
            strokeHex: '#2F5793',
            strokeW: 1.6,
            innerShadow: true,
            radius: 0
          },
          children: [
            {
              kind: 'hbox',
              wType: 'fill',
              hType: 'fill',
              gap: 10,
              align: 'center',
              children: [
                {
                  id: 'btn_home_mini_deck',
                  kind: 'bevel_btn',
                  wType: 'px',
                  wVal: 82,
                  hType: 'px',
                  hVal: 76,
                  action: 'switch_tab',
                  param: 'deck',
                  props: {
                    variant: 'blue',
                    icon: 'cards',
                    iconSize: 22,
                    label: '卡组',
                    subLabel: '$deckAvgElixirText',
                    fontSize: 13.5,
                    radius: 13,
                    lipH: 5
                  }
                },
                {
                  id: 'btn_battle_start',
                  kind: 'bevel_btn',
                  wType: 'flex',
                  wVal: 1,
                  hType: 'px',
                  hVal: 80,
                  action: 'start_bot',
                  props: {
                    variant: 'gold',
                    label: '对战',
                    subLabel: '$battleModeSub',
                    fontSize: 27,
                    radius: 14,
                    lipH: 6
                  }
                },
                {
                  id: 'btn_home_modes',
                  kind: 'bevel_btn',
                  wType: 'px',
                  wVal: 82,
                  hType: 'px',
                  hVal: 76,
                  action: 'open_mode_modal',
                  props: {
                    variant: 'blue',
                    icon: 'shield',
                    iconSize: 22,
                    label: '模式',
                    subLabel: '联机 / 房号',
                    fontSize: 13.5,
                    radius: 13,
                    lipH: 5
                  }
                }
              ]
            }
          ]
        },
        // 3-Slot Recessed Clash Quick Bay (mirrors Chest Slots at bottom of Clash Royale Home)
        {
          kind: 'hbox',
          wType: 'fill',
          hType: 'px',
          hVal: 90,
          pad: [6, 12, 12, 12],
          gap: 10,
          children: [
            {
              id: 'slot_ai_diff',
              kind: 'panel',
              wType: 'flex',
              wVal: 1,
              hType: 'fill',
              pad: [8, 6, 6, 6],
              action: 'cycle_bot_difficulty',
              props: {
                slotStyle: 'chest_bay',
                variant: 'recessed',
                topHex: '#183054',
                botHex: '#0F1F38',
                strokeHex: '#356099',
                lipHex: '#0A1322',
                lipH: 4,
                strokeW: 1.8,
                radius: 12,
                innerShadow: true,
                accentBarHex: '#F59E0B'
              },
              children: [
                {
                  kind: 'vbox',
                  wType: 'fill',
                  hType: 'fill',
                  gap: 2,
                  align: 'center',
                  justify: 'center',
                  children: [
                    { kind: 'text', wType: 'fill', hType: 'px', hVal: 14, props: { text: 'AI 难度', fontSize: 10.5, colorHex: '#93C5FD', textAlign: 'center', bold: true } },
                    { kind: 'text', wType: 'fill', hType: 'px', hVal: 22, props: { text: '$botDiffLabel', fontSize: 16, colorHex: '#FFE24D', strokeHex: '#0D131E', strokeW: 2.5, textAlign: 'center', bold: true, shrinkToFit: true } },
                    { kind: 'text', wType: 'fill', hType: 'px', hVal: 13, props: { text: '点击切换', fontSize: 9.5, colorHex: '#CBD5E1', textAlign: 'center' } }
                  ]
                }
              ]
            },
            {
              id: 'slot_quick_pvp',
              kind: 'panel',
              wType: 'flex',
              wVal: 1,
              hType: 'fill',
              pad: [8, 6, 6, 6],
              action: 'quick_match',
              props: {
                slotStyle: 'chest_bay',
                variant: 'recessed',
                topHex: '#183054',
                botHex: '#0F1F38',
                strokeHex: '#356099',
                lipHex: '#0A1322',
                lipH: 4,
                strokeW: 1.8,
                radius: 12,
                innerShadow: true,
                accentBarHex: '#38BDF8'
              },
              children: [
                {
                  kind: 'vbox',
                  wType: 'fill',
                  hType: 'fill',
                  gap: 2,
                  align: 'center',
                  justify: 'center',
                  children: [
                    { kind: 'text', wType: 'fill', hType: 'px', hVal: 14, props: { text: '1v1 联机', fontSize: 10.5, colorHex: '#93C5FD', textAlign: 'center', bold: true } },
                    { kind: 'text', wType: 'fill', hType: 'px', hVal: 22, props: { text: '快速匹配', fontSize: 15, colorHex: '#FFFFFF', strokeHex: '#0D131E', strokeW: 2.5, textAlign: 'center', bold: true, shrinkToFit: true } },
                    { kind: 'text', wType: 'fill', hType: 'px', hVal: 13, props: { text: '真人对战', fontSize: 9.5, colorHex: '#7CE8FF', textAlign: 'center' } }
                  ]
                }
              ]
            },
            {
              id: 'slot_friend_room',
              kind: 'panel',
              wType: 'flex',
              wVal: 1,
              hType: 'fill',
              pad: [8, 6, 6, 6],
              action: 'open_mode_modal',
              props: {
                slotStyle: 'chest_bay',
                variant: 'recessed',
                topHex: '#183054',
                botHex: '#0F1F38',
                strokeHex: '#356099',
                lipHex: '#0A1322',
                lipH: 4,
                strokeW: 1.8,
                radius: 12,
                innerShadow: true,
                accentBarHex: '#34D399'
              },
              children: [
                {
                  kind: 'vbox',
                  wType: 'fill',
                  hType: 'fill',
                  gap: 2,
                  align: 'center',
                  justify: 'center',
                  children: [
                    { kind: 'text', wType: 'fill', hType: 'px', hVal: 14, props: { text: '好友开黑', fontSize: 10.5, colorHex: '#93C5FD', textAlign: 'center', bold: true } },
                    { kind: 'text', wType: 'fill', hType: 'px', hVal: 22, props: { text: '好友房间', fontSize: 15, colorHex: '#FFFFFF', strokeHex: '#0D131E', strokeW: 2.5, textAlign: 'center', bold: true, shrinkToFit: true } },
                    { kind: 'text', wType: 'fill', hType: 'px', hVal: 13, props: { text: '创建 / 加入', fontSize: 9.5, colorHex: '#6EE7B7', textAlign: 'center' } }
                  ]
                }
              ]
            }
          ]
        },
        makeNavBar('battle')
      ]
    }
  ]
};

/**
 * Battle Deck Tab (calibrated from cr_official_classic.mp4 01:00):
 * Active 4x2 deck in recessed slate/wood frame + average elixir strip + scrollable Card Collection.
 */
const lobbyDeckScreen: QuadNode = {
  id: 'screen_lobby_deck',
  kind: 'zbox',
  wType: 'fill',
  hType: 'fill',
  children: [
    { kind: 'diamond_bg', wType: 'fill', hType: 'fill' },
    {
      kind: 'vbox',
      wType: 'fill',
      hType: 'fill',
      gap: 6,
      children: [
        makeTopResourceHeader(),
        {
          kind: 'vbox',
          wType: 'fill',
          hType: 'px',
          hVal: 306,
          pad: [6, 12, 6, 12],
          children: [
            {
              id: 'active_deck_frame',
              kind: 'panel',
              wType: 'fill',
              hType: 'fill',
              pad: [8, 10, 8, 10],
              props: {
                topHex: '#183259',
                botHex: '#0F213D',
                strokeHex: '#3B7DE0',
                strokeW: 2,
                radius: 14,
                innerShadow: true,
                crownPattern: true
              },
              children: [
                {
                  kind: 'vbox',
                  wType: 'fill',
                  hType: 'fill',
                  gap: 6,
                  children: [
                    {
                      kind: 'hbox',
                      wType: 'fill',
                      hType: 'px',
                      hVal: 30,
                      align: 'center',
                      justify: 'between',
                      gap: 8,
                      children: [
                        {
                          kind: 'text',
                          wType: 'flex',
                          wVal: 1,
                          hType: 'fill',
                          props: { text: '出战卡组 (8/8)', fontSize: 15, colorHex: '#FFFFFF', strokeHex: '#09101B', strokeW: 2.5, textAlign: 'left', bold: true }
                        },
                        {
                          kind: 'elixir_drop',
                          wType: 'px',
                          wVal: 26,
                          hType: 'px',
                          hVal: 28,
                          props: { value: '$deckAvgElixir' }
                        },
                        {
                          kind: 'text',
                          wType: 'px',
                          wVal: 72,
                          hType: 'fill',
                          props: { text: '$deckAvgElixirLabel', fontSize: 12.5, colorHex: '#F5D0FE', strokeHex: '#14081E', strokeW: 2, textAlign: 'left', bold: true }
                        },
                        {
                          id: 'btn_reset_deck',
                          kind: 'bevel_btn',
                          wType: 'px',
                          wVal: 66,
                          hType: 'px',
                          hVal: 28,
                          action: 'reset_deck',
                          props: { variant: 'steel', label: '重置', fontSize: 12, radius: 8, lipH: 3 }
                        }
                      ]
                    },
                    {
                      id: 'deck_active_grid',
                      kind: 'grid',
                      wType: 'fill',
                      hType: 'flex',
                      hVal: 1,
                      cols: 4,
                      gap: 8,
                      rowGap: 8,
                      repeat: 'deck',
                      children: [
                        {
                          kind: 'card_tile',
                          wType: 'fill',
                          hType: 'px',
                          hVal: 118,
                          action: '$itemAction',
                          param: '$itemParam',
                          index: -1,
                          props: {
                            cardIdBind: 'itemId',
                            label: '$itemLabel',
                            artKey: '$itemArt',
                            costBind: 'itemCost',
                            rarityBind: 'itemRarity',
                            costPlacement: 'topLeft'
                          }
                        }
                      ]
                    }
                  ]
                }
              ]
            }
          ]
        },
        {
          kind: 'hbox',
          wType: 'fill',
          hType: 'px',
          hVal: 26,
          pad: [0, 16, 0, 16],
          justify: 'between',
          align: 'center',
          children: [
            { kind: 'text', wType: 'flex', wVal: 1, hType: 'fill', props: { text: '全部卡牌库 ($allCardsCountText)', fontSize: 14, colorHex: '#FFE24D', strokeHex: '#09101B', strokeW: 2.5, textAlign: 'left', bold: true } },
            { kind: 'text', wType: 'px', wVal: 120, hType: 'fill', props: { text: '点击替换出战卡组', fontSize: 11, colorHex: '#DBEAFE', textAlign: 'right' } }
          ]
        },
        {
          id: 'deck_pool_scroll',
          kind: 'grid',
          wType: 'fill',
          hType: 'flex',
          hVal: 1,
          pad: [2, 14, 6, 14],
          cols: 4,
          gap: 8,
          rowGap: 8,
          scrollKey: 'deck_pool',
          clip: true,
          repeat: 'allCards',
          children: [
            {
              kind: 'card_tile',
              wType: 'fill',
              hType: 'px',
              hVal: 118,
              action: '$itemAction',
              param: '$itemParam',
              props: {
                cardIdBind: 'itemId',
                label: '$itemLabel',
                artKey: '$itemArt',
                costBind: 'itemCost',
                rarityBind: 'itemRarity',
                badgeBind: 'itemBadge',
                selectedBind: 'itemSelected',
                costPlacement: 'topLeft'
              }
            }
          ]
        },
        { kind: 'vbox', wType: 'fill', hType: 'px', hVal: 12 },
        makeNavBar('deck')
      ]
    }
  ]
};

/**
 * Encyclopedia / Card Info Tab (calibrated from cr_deck_ui.mp4 00:31):
 * Crisp light-steel Clash Royale Card Info sheet + bottom 5x2 card selector grid.
 */
const lobbyEncyScreen: QuadNode = {
  id: 'screen_lobby_ency',
  kind: 'zbox',
  wType: 'fill',
  hType: 'fill',
  children: [
    { kind: 'diamond_bg', wType: 'fill', hType: 'fill' },
    {
      kind: 'vbox',
      wType: 'fill',
      hType: 'fill',
      gap: 6,
      children: [
        makeTopResourceHeader(),
        {
          kind: 'vbox',
          wType: 'fill',
          hType: 'flex',
          hVal: 1,
          pad: [4, 12, 4, 12],
          children: [
            {
              id: 'ency_detail_panel',
              kind: 'panel',
              wType: 'fill',
              hType: 'fill',
              pad: [12, 12, 10, 12],
              props: {
                topHex: '#EFF6FF',
                botHex: '#D6E5FA',
                strokeHex: '#1D4ED8',
                strokeW: 2.5,
                radius: 16,
                lipHex: '#153A91',
                lipH: 5
              },
              children: [
                {
                  kind: 'vbox',
                  wType: 'fill',
                  hType: 'fill',
                  gap: 8,
                  children: [
                    {
                      kind: 'hbox',
                      wType: 'fill',
                      hType: 'px',
                      hVal: 126,
                      gap: 12,
                      children: [
                        {
                          kind: 'card_tile',
                          wType: 'px',
                          wVal: 100,
                          hType: 'px',
                          hVal: 124,
                          props: {
                            cardIdBind: 'encyCardId',
                            artKey: '$encyCardArt',
                            costBind: 'encyCardCost',
                            rarityBind: 'encyCardRarity',
                            costPlacement: 'topLeft'
                          }
                        },
                        {
                          kind: 'vbox',
                          wType: 'flex',
                          wVal: 1,
                          hType: 'fill',
                          gap: 4,
                          children: [
                            {
                              kind: 'text',
                              wType: 'fill',
                              hType: 'px',
                              hVal: 26,
                              props: {
                                text: '$encyCardName',
                                fontSize: 19,
                                colorHex: '#1E293B',
                                textAlign: 'left',
                                bold: true,
                                shrinkToFit: true
                              }
                            },
                            {
                              kind: 'hbox',
                              wType: 'fill',
                              hType: 'px',
                              hVal: 22,
                              gap: 6,
                              children: [
                                {
                                  kind: 'panel',
                                  wType: 'px',
                                  wVal: 74,
                                  hType: 'fill',
                                  pad: [2, 6, 2, 6],
                                  props: { topHex: '#3B82F6', botHex: '#1D4ED8', strokeHex: '#0F2557', strokeW: 1.2, radius: 7 },
                                  children: [{ kind: 'text', wType: 'fill', hType: 'fill', props: { text: '$encyRarityLabel', fontSize: 11, colorHex: '#FFFFFF', textAlign: 'center', bold: true } }]
                                },
                                {
                                  kind: 'panel',
                                  wType: 'px',
                                  wVal: 74,
                                  hType: 'fill',
                                  pad: [2, 6, 2, 6],
                                  props: { topHex: '#10B981', botHex: '#047857', strokeHex: '#052E16', strokeW: 1.2, radius: 7 },
                                  children: [{ kind: 'text', wType: 'fill', hType: 'fill', props: { text: '$encyTypeLabel', fontSize: 11, colorHex: '#FFFFFF', textAlign: 'center', bold: true } }]
                                }
                              ]
                            },
                            {
                              kind: 'text',
                              wType: 'fill',
                              hType: 'flex',
                              hVal: 1,
                              props: {
                                text: '$encySummary',
                                fontSize: 11.5,
                                colorHex: '#334155',
                                textAlign: 'left'
                              }
                            }
                          ]
                        }
                      ]
                    },
                    {
                      kind: 'grid',
                      wType: 'fill',
                      hType: 'flex',
                      hVal: 1,
                      cols: 2,
                      gap: 8,
                      rowGap: 6,
                      repeat: 'encySpecs',
                      children: [
                        {
                          kind: 'panel',
                          wType: 'fill',
                          hType: 'px',
                          hVal: 42,
                          pad: [4, 10, 4, 10],
                          props: { topHex: '#FFFFFF', botHex: '#E8F0FC', strokeHex: '#93C5FD', strokeW: 1.2, radius: 9 },
                          children: [
                            {
                              kind: 'vbox',
                              wType: 'fill',
                              hType: 'fill',
                              gap: 1,
                              justify: 'center',
                              children: [
                                { kind: 'text', wType: 'fill', hType: 'px', hVal: 13, props: { text: '$itemLabel', fontSize: 10, colorHex: '#64748B', textAlign: 'left' } },
                                { kind: 'text', wType: 'fill', hType: 'px', hVal: 17, props: { text: '$itemSub', fontSize: 13, colorHex: '#0F172A', textAlign: 'left', bold: true, shrinkToFit: true } }
                              ]
                            }
                          ]
                        }
                      ]
                    },
                    {
                      kind: 'panel',
                      wType: 'fill',
                      hType: 'px',
                      hVal: 44,
                      pad: [4, 10, 4, 10],
                      props: { topHex: '#1E3A5F', botHex: '#152A45', strokeHex: '#3B82F6', strokeW: 1.4, radius: 10 },
                      children: [
                        { kind: 'text', wType: 'fill', hType: 'fill', props: { text: '$encyCounterTip', fontSize: 11, colorHex: '#FEF08A', textAlign: 'left' } }
                      ]
                    }
                  ]
                }
              ]
            }
          ]
        },
        {
          kind: 'vbox',
          wType: 'fill',
          hType: 'px',
          hVal: 196,
          pad: [2, 12, 14, 12],
          children: [
            {
              kind: 'grid',
              wType: 'fill',
              hType: 'fill',
              cols: 5,
              gap: 6,
              rowGap: 6,
              repeat: 'allCards',
              children: [
                {
                  kind: 'card_tile',
                  wType: 'fill',
                  hType: 'px',
                  hVal: 86,
                  action: 'select_ency_card',
                  param: '$itemParam',
                  props: {
                    cardIdBind: 'itemId',
                    label: '$itemLabel',
                    artKey: '$itemArt',
                    costBind: 'itemCost',
                    rarityBind: 'itemRarity',
                    selectedBind: 'itemSelected',
                    costPlacement: 'topLeft'
                  }
                }
              ]
            }
          ]
        },
        makeNavBar('ency')
      ]
    }
  ]
};

/**
 * Replays / Battle Log Tab.
 */
const lobbyReplaysScreen: QuadNode = {
  id: 'screen_lobby_replays',
  kind: 'zbox',
  wType: 'fill',
  hType: 'fill',
  children: [
    { kind: 'diamond_bg', wType: 'fill', hType: 'fill' },
    {
      kind: 'vbox',
      wType: 'fill',
      hType: 'fill',
      gap: 6,
      children: [
        makeTopResourceHeader(),
        {
          kind: 'hbox',
          wType: 'fill',
          hType: 'px',
          hVal: 44,
          pad: [4, 14, 4, 14],
          justify: 'between',
          align: 'center',
          children: [
            { kind: 'text', wType: 'flex', wVal: 1, hType: 'fill', props: { text: '对战记录与 3D 战报', fontSize: 16.5, colorHex: '#FFFFFF', strokeHex: '#0A101B', strokeW: 2.6, textAlign: 'left', bold: true } },
            {
              id: 'btn_refresh_replays',
              kind: 'bevel_btn',
              wType: 'px',
              wVal: 78,
              hType: 'px',
              hVal: 32,
              action: 'refresh_replays',
              props: { variant: 'blue', icon: 'refresh', iconSize: 13, label: '刷新', fontSize: 12.5, radius: 9, lipH: 3 }
            }
          ]
        },
        {
          id: 'replay_scroll',
          visibleWhen: 'hasReplays',
          kind: 'vbox',
          wType: 'fill',
          hType: 'flex',
          hVal: 1,
          pad: [2, 12, 10, 12],
          gap: 8,
          scrollKey: 'replays',
          clip: true,
          repeat: 'replays',
          children: [
            {
              kind: 'panel',
              wType: 'fill',
              hType: 'px',
              hVal: 72,
              pad: [8, 12, 8, 12],
              props: {
                topHex: '#182D4C',
                botHex: '#0E1C33',
                strokeHex: '#3560A3',
                strokeW: 1.6,
                radius: 12,
                accentBarHex: '#38BDF8'
              },
              children: [
                {
                  kind: 'hbox',
                  wType: 'fill',
                  hType: 'fill',
                  gap: 10,
                  align: 'center',
                  children: [
                    {
                      kind: 'vbox',
                      wType: 'flex',
                      wVal: 1,
                      hType: 'fill',
                      gap: 3,
                      justify: 'center',
                      children: [
                        { kind: 'text', wType: 'fill', hType: 'px', hVal: 22, props: { text: '$itemLabel', fontSize: 14.5, colorHex: '#FFFFFF', strokeHex: '#0A101C', strokeW: 2, textAlign: 'left', bold: true, shrinkToFit: true } },
                        { kind: 'text', wType: 'fill', hType: 'px', hVal: 16, props: { text: '$itemSub', fontSize: 11, colorHex: '#93C5FD', textAlign: 'left', shrinkToFit: true } }
                      ]
                    },
                    {
                      kind: 'bevel_btn',
                      wType: 'px',
                      wVal: 84,
                      hType: 'px',
                      hVal: 38,
                      action: 'watch_replay',
                      param: '$itemParam',
                      props: { variant: 'blue', icon: 'play', iconSize: 13, label: '观看', fontSize: 13, radius: 10, lipH: 4 }
                    }
                  ]
                }
              ]
            }
          ]
        },
        {
          id: 'replay_empty_state',
          visibleWhen: '!hasReplays',
          kind: 'vbox',
          wType: 'fill',
          hType: 'flex',
          hVal: 1,
          pad: [16, 20, 16, 20],
          align: 'center',
          justify: 'center',
          children: [
            {
              kind: 'panel',
              wType: 'fill',
              maxW: 392,
              hType: 'px',
              hVal: 194,
              pad: [18, 18, 18, 18],
              props: {
                topHex: '#183258',
                botHex: '#0D1C34',
                strokeHex: '#3B6CB8',
                strokeW: 1.8,
                radius: 16,
                lipHex: '#071122',
                lipH: 4
              },
              children: [
                {
                  kind: 'vbox',
                  wType: 'fill',
                  hType: 'fill',
                  gap: 10,
                  align: 'center',
                  justify: 'center',
                  children: [
                    { kind: 'icon', wType: 'px', wVal: 34, hType: 'px', hVal: 34, props: { icon: 'play', iconSize: 28, iconColor: '#7AE2FF' } },
                    { kind: 'text', wType: 'fill', hType: 'px', hVal: 24, props: { text: '暂无已完赛战报', fontSize: 17, colorHex: '#FFFFFF', strokeHex: '#09101C', strokeW: 2.5, textAlign: 'center', bold: true } },
                    { kind: 'text', wType: 'fill', hType: 'px', hVal: 22, props: { text: '完成一局人机或联机对战后可 1:1 3D 复盘', fontSize: 12.5, colorHex: '#93C5FD', textAlign: 'center', shrinkToFit: true } },
                    {
                      id: 'btn_empty_refresh_replays',
                      kind: 'bevel_btn',
                      wType: 'px',
                      wVal: 132,
                      hType: 'px',
                      hVal: 40,
                      action: 'refresh_replays',
                      props: { variant: 'blue', icon: 'refresh', iconSize: 14, label: '刷新战报', fontSize: 13.5, radius: 10, lipH: 4 }
                    }
                  ]
                }
              ]
            }
          ]
        },
        { kind: 'vbox', wType: 'fill', hType: 'px', hVal: 12 },
        makeNavBar('replays')
      ]
    }
  ]
};

/**
 * Waiting / Matchmaking Screen (calibrated from cr_live_match1.mp4 00:07).
 */
const waitingScreen: QuadNode = {
  id: 'screen_waiting',
  kind: 'zbox',
  wType: 'fill',
  hType: 'fill',
  children: [
    { id: 'bg_waiting', kind: 'diamond_bg', visibleWhen: '!lobby3dActive', wType: 'fill', hType: 'fill' },
    {
      kind: 'vbox',
      wType: 'fill',
      hType: 'fill',
      pad: [32, 22, 28, 22],
      gap: 12,
      align: 'center',
      justify: 'center',
      children: [
        { kind: 'icon', wType: 'px', wVal: 46, hType: 'px', hVal: 46, props: { icon: 'search', iconSize: 42, iconColor: '#FFE24D' } },
        {
          kind: 'text',
          wType: 'fill',
          hType: 'px',
          hVal: 34,
          props: { text: '$waitingTitle', fontSize: 24, colorHex: '#FFE24D', strokeHex: '#0A101C', strokeW: 3.5, textAlign: 'center', bold: true }
        },
        {
          visibleWhen: 'hasWaitingCode',
          kind: 'panel',
          wType: 'px',
          wVal: 260,
          hType: 'px',
          hVal: 74,
          pad: [8, 14, 8, 14],
          props: { topHex: '#152A4A', botHex: '#0C1A30', strokeHex: '#FACC15', strokeW: 2.2, radius: 14 },
          children: [
            {
              kind: 'vbox',
              wType: 'fill',
              hType: 'fill',
              gap: 2,
              align: 'center',
              justify: 'center',
              children: [
                { kind: 'text', wType: 'fill', hType: 'px', hVal: 16, props: { text: '好友房间号（发给好友加入）', fontSize: 11, colorHex: '#93C5FD', textAlign: 'center' } },
                { kind: 'text', wType: 'fill', hType: 'px', hVal: 34, props: { text: '$waitingCode', fontSize: 28, colorHex: '#FFE24D', strokeHex: '#090F1A', strokeW: 3, textAlign: 'center', bold: true } }
              ]
            }
          ]
        },
        {
          kind: 'arena_pedestal',
          wType: 'px',
          wVal: 310,
          hType: 'px',
          hVal: 184,
          props: {
            ribbonStyle: 'bottom_classic',
            artKey: 'arena_campus',
            ribbonText: '一阶竞技场',
            titleText: '摩登都市校园',
            subText: '$waitingSub',
            haloHex: '#52B4FF'
          }
        },
        {
          id: 'btn_cancel_wait',
          kind: 'bevel_btn',
          wType: 'px',
          wVal: 210,
          hType: 'px',
          hVal: 58,
          action: 'cancel_waiting',
          props: { variant: 'red', label: '取消', fontSize: 20, radius: 13, lipH: 6 }
        },
        {
          kind: 'panel',
          wType: 'fill',
          maxW: 400,
          hType: 'px',
          hVal: 74,
          pad: [8, 14, 8, 14],
          props: { topHex: '#102038', botHex: '#0A1424', strokeHex: '#2B4C7E', strokeW: 1.4, radius: 12 },
          children: [
            {
              kind: 'vbox',
              wType: 'fill',
              hType: 'fill',
              gap: 2,
              justify: 'center',
              children: [
                { kind: 'text', wType: 'fill', hType: 'px', hVal: 16, props: { text: '小贴士', fontSize: 12, colorHex: '#FACC15', textAlign: 'center', bold: true } },
                { kind: 'text', wType: 'fill', hType: 'flex', hVal: 1, props: { text: '$waitingTip', fontSize: 11.5, colorHex: '#DBEAFE', textAlign: 'center' } }
              ]
            }
          ]
        }
      ]
    }
  ]
};

/**
 * Clean Clash Royale Mode & Friend Room Modal.
 */
const modalModesScreen: QuadNode = {
  id: 'modal_modes',
  kind: 'zbox',
  wType: 'fill',
  hType: 'fill',
  visibleWhen: 'modeModalOpen',
  children: [
    {
      id: 'modes_backdrop',
      kind: 'panel',
      wType: 'fill',
      hType: 'fill',
      action: 'close_mode_modal',
      blocksPointer: true,
      props: { topHex: '#040914', botHex: '#040914', alpha: 0.66, radius: 0 }
    },
    {
      kind: 'vbox',
      wType: 'fill',
      hType: 'fill',
      pad: [16, 16, 16, 16],
      align: 'center',
      justify: 'center',
      children: [
        {
          id: 'modes_card',
          kind: 'panel',
          wType: 'fill',
          maxW: 436,
          hType: 'px',
          hVal: 468,
          pad: [14, 14, 14, 14],
          blocksPointer: true,
          props: {
            topHex: '#1E4682',
            botHex: '#10264A',
            strokeHex: '#5CA9FF',
            strokeW: 2.2,
            radius: 18,
            lipHex: '#091730',
            lipH: 6
          },
          children: [
            {
              kind: 'vbox',
              wType: 'fill',
              hType: 'fill',
              gap: 12,
              children: [
                {
                  kind: 'hbox',
                  wType: 'fill',
                  hType: 'px',
                  hVal: 38,
                  justify: 'between',
                  align: 'center',
                  children: [
                    { kind: 'text', wType: 'flex', wVal: 1, hType: 'fill', props: { text: '对战模式 & 好友开黑', fontSize: 18, colorHex: '#FFE24D', strokeHex: '#09101C', strokeW: 3, textAlign: 'left', bold: true } },
                    {
                      id: 'btn_close_modes',
                      kind: 'bevel_btn',
                      wType: 'px',
                      wVal: 38,
                      hType: 'px',
                      hVal: 38,
                      action: 'close_mode_modal',
                      props: { variant: 'red', icon: 'close', iconSize: 16, radius: 9, lipH: 3 }
                    }
                  ]
                },
                {
                  kind: 'panel',
                  wType: 'fill',
                  hType: 'px',
                  hVal: 124,
                  pad: [10, 12, 10, 12],
                  props: { topHex: '#132B4F', botHex: '#0D1E38', strokeHex: '#2F5B9E', strokeW: 1.4, radius: 12 },
                  children: [
                    {
                      kind: 'vbox',
                      wType: 'fill',
                      hType: 'fill',
                      gap: 8,
                      children: [
                        { kind: 'text', wType: 'fill', hType: 'px', hVal: 18, props: { text: '单人 AI 训练', fontSize: 13.5, colorHex: '#FFFFFF', textAlign: 'left', bold: true } },
                        {
                          kind: 'hbox',
                          wType: 'fill',
                          hType: 'px',
                          hVal: 36,
                          gap: 8,
                          children: [
                            { id: 'btn_diff_easy', kind: 'bevel_btn', wType: 'flex', wVal: 1, hType: 'fill', action: 'set_bot_difficulty', param: 'easy', props: { variant: '$diffEasyVariant', label: '简单', fontSize: 13, radius: 9, lipH: 3 } },
                            { id: 'btn_diff_normal', kind: 'bevel_btn', wType: 'flex', wVal: 1, hType: 'fill', action: 'set_bot_difficulty', param: 'normal', props: { variant: '$diffNormalVariant', label: '普通', fontSize: 13, radius: 9, lipH: 3 } },
                            { id: 'btn_diff_hard', kind: 'bevel_btn', wType: 'flex', wVal: 1, hType: 'fill', action: 'set_bot_difficulty', param: 'hard', props: { variant: '$diffHardVariant', label: '困难', fontSize: 13, radius: 9, lipH: 3 } }
                          ]
                        },
                        {
                          id: 'btn_modal_start_bot',
                          kind: 'bevel_btn',
                          wType: 'fill',
                          hType: 'px',
                          hVal: 42,
                          action: 'start_bot',
                          props: { variant: 'gold', icon: 'swords', iconSize: 16, label: '开始人机对战', fontSize: 15, radius: 10, lipH: 4 }
                        }
                      ]
                    }
                  ]
                },
                {
                  kind: 'panel',
                  wType: 'fill',
                  hType: 'px',
                  hVal: 86,
                  pad: [10, 12, 10, 12],
                  props: { topHex: '#132B4F', botHex: '#0D1E38', strokeHex: '#2F5B9E', strokeW: 1.4, radius: 12 },
                  children: [
                    {
                      kind: 'vbox',
                      wType: 'fill',
                      hType: 'fill',
                      gap: 8,
                      children: [
                        { kind: 'text', wType: 'fill', hType: 'px', hVal: 18, props: { text: '1v1 局域网 / 在线匹配', fontSize: 13.5, colorHex: '#FFFFFF', textAlign: 'left', bold: true } },
                        {
                          id: 'btn_modal_quick',
                          kind: 'bevel_btn',
                          wType: 'fill',
                          hType: 'px',
                          hVal: 42,
                          action: 'quick_match',
                          props: { variant: 'blue', icon: 'bolt', iconSize: 16, label: '快速匹配对手', fontSize: 15, radius: 10, lipH: 4 }
                        }
                      ]
                    }
                  ]
                },
                {
                  kind: 'panel',
                  wType: 'fill',
                  hType: 'flex',
                  hVal: 1,
                  pad: [10, 12, 10, 12],
                  props: { topHex: '#132B4F', botHex: '#0D1E38', strokeHex: '#2F5B9E', strokeW: 1.4, radius: 12 },
                  children: [
                    {
                      kind: 'vbox',
                      wType: 'fill',
                      hType: 'fill',
                      gap: 8,
                      justify: 'center',
                      children: [
                        { kind: 'text', wType: 'fill', hType: 'px', hVal: 18, props: { text: '4 位房号好友对战', fontSize: 13.5, colorHex: '#FFFFFF', textAlign: 'left', bold: true } },
                        {
                          id: 'btn_create_room',
                          kind: 'bevel_btn',
                          wType: 'fill',
                          hType: 'px',
                          hVal: 42,
                          action: 'create_room',
                          props: { variant: 'green', icon: 'door', iconSize: 16, label: '创建好友房间', fontSize: 15, radius: 10, lipH: 4 }
                        },
                        {
                          kind: 'hbox',
                          wType: 'fill',
                          hType: 'px',
                          hVal: 42,
                          gap: 8,
                          children: [
                            {
                              id: 'input_room_code',
                              kind: 'text_input',
                              wType: 'flex',
                              wVal: 1,
                              hType: 'fill',
                              action: 'focus_room_code',
                              props: { fieldKey: 'room_code', placeholder: '输入4位房号', valueBind: 'roomCodeInput', focusedBind: 'focusRoomCode', maxLen: 4 }
                            },
                            {
                              id: 'btn_join_room',
                              kind: 'bevel_btn',
                              wType: 'px',
                              wVal: 96,
                              hType: 'fill',
                              action: 'join_room',
                              props: { variant: 'blue', label: '加入', fontSize: 15, radius: 10, lipH: 4 }
                            }
                          ]
                        }
                      ]
                    }
                  ]
                }
              ]
            }
          ]
        }
      ]
    }
  ]
};

/**
 * Unified Settings, Graphics & 3-Tray-Skin Modal (works identically in Lobby & Battle).
 */
const modalSettingsScreen: QuadNode = {
  id: 'modal_settings',
  kind: 'zbox',
  wType: 'fill',
  hType: 'fill',
  visibleWhen: 'settingsModalOpen',
  children: [
    {
      id: 'settings_backdrop',
      kind: 'panel',
      wType: 'fill',
      hType: 'fill',
      action: 'close_settings',
      blocksPointer: true,
      props: { topHex: '#040914', botHex: '#040914', alpha: 0.66, radius: 0 }
    },
    {
      kind: 'vbox',
      wType: 'fill',
      hType: 'fill',
      pad: [14, 14, 14, 14],
      align: 'center',
      justify: 'center',
      children: [
        {
          id: 'settings_card',
          kind: 'panel',
          wType: 'fill',
          maxW: 448,
          hType: 'px',
          hVal: 464,
          maxH: 640,
          pad: [14, 14, 14, 14],
          blocksPointer: true,
          props: {
            topHex: '#1E4682',
            botHex: '#10264A',
            strokeHex: '#5CA9FF',
            strokeW: 2.2,
            radius: 18,
            lipHex: '#091730',
            lipH: 6
          },
          children: [
            {
              kind: 'vbox',
              wType: 'fill',
              hType: 'fill',
              gap: 9,
              children: [
                {
                  kind: 'hbox',
                  wType: 'fill',
                  hType: 'px',
                  hVal: 38,
                  justify: 'between',
                  align: 'center',
                  children: [
                    { kind: 'text', wType: 'flex', wVal: 1, hType: 'fill', props: { text: '游戏设置与画质', fontSize: 18, colorHex: '#FFE24D', strokeHex: '#09101C', strokeW: 3, textAlign: 'left', bold: true } },
                    {
                      id: 'btn_close_settings',
                      kind: 'bevel_btn',
                      wType: 'px',
                      wVal: 38,
                      hType: 'px',
                      hVal: 38,
                      action: 'close_settings',
                      props: { variant: 'red', icon: 'close', iconSize: 16, radius: 9, lipH: 3 }
                    }
                  ]
                },
                // Tray Skins (3 authentic Clash Royale battle tray styles!)
                {
                  kind: 'panel',
                  wType: 'fill',
                  hType: 'px',
                  hVal: 74,
                  pad: [8, 10, 8, 10],
                  props: { topHex: '#132B4F', botHex: '#0D1E38', strokeHex: '#2F5B9E', strokeW: 1.4, radius: 12 },
                  children: [
                    {
                      kind: 'vbox',
                      wType: 'fill',
                      hType: 'fill',
                      gap: 6,
                      children: [
                        { kind: 'text', wType: 'fill', hType: 'px', hVal: 16, props: { text: '底栏托盘样式（即时热切）', fontSize: 12, colorHex: '#DBEAFE', textAlign: 'left', bold: true } },
                        {
                          kind: 'hbox',
                          wType: 'fill',
                          hType: 'flex',
                          hVal: 1,
                          gap: 6,
                          children: [
                            { id: 'btn_tray_wood', kind: 'bevel_btn', wType: 'flex', wVal: 1, hType: 'fill', action: 'set_tray_theme', param: 'wood', props: { variant: '$trayWoodVariant', label: '经典橡木', fontSize: 12, radius: 8, lipH: 3 } },
                            { id: 'btn_tray_royal', kind: 'bevel_btn', wType: 'flex', wVal: 1, hType: 'fill', action: 'set_tray_theme', param: 'royal', props: { variant: '$trayRoyalVariant', label: '皇家钴蓝', fontSize: 12, radius: 8, lipH: 3 } },
                            { id: 'btn_tray_obsidian', kind: 'bevel_btn', wType: 'flex', wVal: 1, hType: 'fill', action: 'set_tray_theme', param: 'obsidian', props: { variant: '$trayObsidianVariant', label: '曜石金边', fontSize: 12, radius: 8, lipH: 3 } }
                          ]
                        }
                      ]
                    }
                  ]
                },
                // Graphics Presets
                {
                  kind: 'panel',
                  wType: 'fill',
                  hType: 'px',
                  hVal: 192,
                  pad: [8, 10, 8, 10],
                  props: { topHex: '#132B4F', botHex: '#0D1E38', strokeHex: '#2F5B9E', strokeW: 1.4, radius: 12 },
                  children: [
                    {
                      kind: 'vbox',
                      wType: 'fill',
                      hType: 'fill',
                      gap: 6,
                      children: [
                        { kind: 'text', wType: 'fill', hType: 'px', hVal: 16, props: { text: '画面质量（默认高画质 100% 原画无损）', fontSize: 11.5, colorHex: '#DBEAFE', textAlign: 'left', bold: true } },
                        {
                          kind: 'hbox',
                          wType: 'fill',
                          hType: 'px',
                          hVal: 32,
                          gap: 6,
                          children: [
                            { kind: 'bevel_btn', wType: 'flex', wVal: 1, hType: 'fill', action: 'set_gfx_preset', param: 'ultra', props: { variant: '$gfxUltraVariant', label: '极致', fontSize: 12, radius: 8, lipH: 3 } },
                            { kind: 'bevel_btn', wType: 'flex', wVal: 1, hType: 'fill', action: 'set_gfx_preset', param: 'high', props: { variant: '$gfxHighVariant', label: '高', fontSize: 12, radius: 8, lipH: 3 } },
                            { kind: 'bevel_btn', wType: 'flex', wVal: 1, hType: 'fill', action: 'set_gfx_preset', param: 'medium', props: { variant: '$gfxMediumVariant', label: '中', fontSize: 12, radius: 8, lipH: 3 } },
                            { kind: 'bevel_btn', wType: 'flex', wVal: 1, hType: 'fill', action: 'set_gfx_preset', param: 'low', props: { variant: '$gfxLowVariant', label: '低', fontSize: 12, radius: 8, lipH: 3 } }
                          ]
                        },
                        {
                          kind: 'hbox',
                          wType: 'fill',
                          hType: 'px',
                          hVal: 30,
                          gap: 6,
                          align: 'center',
                          children: [
                            { kind: 'text', wType: 'px', wVal: 70, hType: 'fill', props: { text: '实时阴影', fontSize: 11.5, colorHex: '#CBD5E1', textAlign: 'left' } },
                            { kind: 'bevel_btn', wType: 'flex', wVal: 1, hType: 'fill', action: 'set_gfx_shadow', param: 'high', props: { variant: '$shHighVariant', label: '2048', fontSize: 11, radius: 7, lipH: 2 } },
                            { kind: 'bevel_btn', wType: 'flex', wVal: 1, hType: 'fill', action: 'set_gfx_shadow', param: 'medium', props: { variant: '$shMedVariant', label: '1024', fontSize: 11, radius: 7, lipH: 2 } },
                            { kind: 'bevel_btn', wType: 'flex', wVal: 1, hType: 'fill', action: 'set_gfx_shadow', param: 'off', props: { variant: '$shOffVariant', label: '关', fontSize: 11, radius: 7, lipH: 2 } }
                          ]
                        },
                        {
                          kind: 'hbox',
                          wType: 'fill',
                          hType: 'px',
                          hVal: 30,
                          gap: 6,
                          align: 'center',
                          children: [
                            { kind: 'text', wType: 'px', wVal: 70, hType: 'fill', props: { text: '清晰倍率', fontSize: 11.5, colorHex: '#CBD5E1', textAlign: 'left' } },
                            { kind: 'bevel_btn', wType: 'flex', wVal: 1, hType: 'fill', action: 'set_gfx_scale', param: 'high', props: { variant: '$scHighVariant', label: '原画', fontSize: 11, radius: 7, lipH: 2 } },
                            { kind: 'bevel_btn', wType: 'flex', wVal: 1, hType: 'fill', action: 'set_gfx_scale', param: 'med', props: { variant: '$scMedVariant', label: '均衡', fontSize: 11, radius: 7, lipH: 2 } },
                            { kind: 'bevel_btn', wType: 'flex', wVal: 1, hType: 'fill', action: 'set_gfx_scale', param: 'low', props: { variant: '$scLowVariant', label: '流畅', fontSize: 11, radius: 7, lipH: 2 } }
                          ]
                        },
                        {
                          kind: 'hbox',
                          wType: 'fill',
                          hType: 'px',
                          hVal: 32,
                          gap: 6,
                          children: [
                            { kind: 'bevel_btn', wType: 'flex', wVal: 1, hType: 'fill', action: 'toggle_gfx_msaa', props: { variant: '$msaaVariant', label: '$msaaLabel', fontSize: 11.5, radius: 8, lipH: 2 } },
                            { kind: 'bevel_btn', wType: 'flex', wVal: 1, hType: 'fill', action: 'toggle_gfx_particles', props: { variant: '$particlesVariant', label: '$particlesLabel', fontSize: 11.5, radius: 8, lipH: 2 } }
                          ]
                        }
                      ]
                    }
                  ]
                },
                // Infinite Elixir & Developer Helpers
                {
                  kind: 'panel',
                  wType: 'fill',
                  hType: 'flex',
                  hVal: 1,
                  pad: [8, 10, 8, 10],
                  props: { topHex: '#132B4F', botHex: '#0D1E38', strokeHex: '#2F5B9E', strokeW: 1.4, radius: 12 },
                  children: [
                    {
                      kind: 'vbox',
                      wType: 'fill',
                      hType: 'fill',
                      gap: 7,
                      justify: 'center',
                      children: [
                        {
                          kind: 'hbox',
                          wType: 'fill',
                          hType: 'px',
                          hVal: 34,
                          gap: 8,
                          children: [
                            { id: 'btn_settings_inf', kind: 'bevel_btn', wType: 'flex', wVal: 1, hType: 'fill', action: 'toggle_infinite_lobby', props: { variant: '$infVariant', icon: 'infinity', iconSize: 14, label: '$infLabel', fontSize: 12, radius: 9, lipH: 3 } },
                            { visibleWhen: 'inLobby', id: 'btn_settings_preview3d', kind: 'bevel_btn', wType: 'px', wVal: 124, hType: 'fill', action: 'preview_3d', props: { variant: 'blue', label: '3D 沙盘预览', fontSize: 12, radius: 9, lipH: 3 } }
                          ]
                        },
                        {
                          visibleWhen: 'showServerConfig',
                          kind: 'hbox',
                          wType: 'fill',
                          hType: 'px',
                          hVal: 36,
                          gap: 8,
                          children: [
                            { id: 'input_server_addr', kind: 'text_input', wType: 'flex', wVal: 1, hType: 'fill', action: 'focus_server', props: { fieldKey: 'server_addr', placeholder: '127.0.0.1:3000', valueBind: 'serverInput', focusedBind: 'focusServer', maxLen: 64 } },
                            { id: 'btn_apply_server', kind: 'bevel_btn', wType: 'px', wVal: 78, hType: 'fill', action: 'apply_server', props: { variant: 'blue', label: '重连', fontSize: 12.5, radius: 9, lipH: 3 } }
                          ]
                        },
                        {
                          visibleWhen: '!showServerConfig',
                          kind: 'hbox',
                          wType: 'fill',
                          hType: 'px',
                          hVal: 34,
                          gap: 8,
                          align: 'center',
                          children: [
                            { kind: 'text', wType: 'flex', wVal: 1, hType: 'fill', props: { text: '$lanInfoText', fontSize: 11, colorHex: '#93C5FD', textAlign: 'left', shrinkToFit: true } },
                            { kind: 'bevel_btn', wType: 'px', wVal: 66, hType: 'px', hVal: 28, action: 'copy_lan_url', props: { variant: 'steel', label: '复制', fontSize: 11.5, radius: 7, lipH: 2 } }
                          ]
                        }
                      ]
                    }
                  ]
                }
              ]
            }
          ]
        }
      ]
    }
  ]
};

/**
 * Edge-to-Edge Battle HUD (open 3D arena untouched in middle; Pass 2.5 3-Theme Tray at bottom).
 */
const battleHudScreen: QuadNode = {
  id: 'screen_battle_hud',
  kind: 'zbox',
  wType: 'fill',
  hType: 'fill',
  children: [
    // Top-left floating opponent crest + action buttons
    {
      kind: 'vbox',
      pos: 'abs',
      left: 10,
      top: 8,
      wType: 'px',
      wVal: 224,
      hType: 'px',
      hVal: 84,
      gap: 6,
      children: [
        {
          kind: 'panel',
          wType: 'fill',
          hType: 'px',
          hVal: 36,
          pad: [3, 10, 3, 8],
          blocksPointer: true,
          props: { topHex: '#0B1320', botHex: '#070C14', strokeHex: '#355078', strokeW: 1.0, alpha: 0.56, radius: 10 },
          children: [
            {
              kind: 'hbox',
              wType: 'fill',
              hType: 'fill',
              gap: 7,
              align: 'center',
              children: [
                { kind: 'icon', wType: 'px', wVal: 20, hType: 'px', hVal: 20, props: { icon: 'shield', iconSize: 20, iconColor: '#EF4444' } },
                {
                  kind: 'vbox',
                  wType: 'flex',
                  wVal: 1,
                  hType: 'fill',
                  justify: 'center',
                  children: [
                    { kind: 'text', wType: 'fill', hType: 'px', hVal: 15, props: { text: '$enemyName', fontSize: 12.5, colorHex: '#FFFFFF', strokeHex: '#05080F', strokeW: 2, textAlign: 'left', bold: true, shrinkToFit: true } },
                    { kind: 'text', wType: 'fill', hType: 'px', hVal: 12, props: { text: '摩登都市校园', fontSize: 9.5, colorHex: '#93C5FD', textAlign: 'left' } }
                  ]
                }
              ]
            }
          ]
        },
        {
          kind: 'hbox',
          wType: 'fill',
          hType: 'px',
          hVal: 36,
          gap: 6,
          children: [
            { id: 'btn_battle_mute', kind: 'bevel_btn', wType: 'px', wVal: 34, hType: 'px', hVal: 34, action: 'toggle_mute', blocksPointer: true, props: { variant: 'dark_pill', icon: '$muteIcon', iconSize: 15, radius: 17, lipH: 2 } },
            { visibleWhen: 'isBotMatch', id: 'btn_battle_inf', kind: 'bevel_btn', wType: 'px', wVal: 34, hType: 'px', hVal: 34, action: 'toggle_infinite_battle', blocksPointer: true, props: { variant: '$battleInfVariant', icon: 'infinity', iconSize: 16, radius: 17, lipH: 2 } },
            { id: 'btn_battle_settings', kind: 'bevel_btn', wType: 'px', wVal: 34, hType: 'px', hVal: 34, action: 'open_settings', blocksPointer: true, props: { variant: 'dark_pill', icon: 'gear', iconSize: 15, radius: 17, lipH: 2 } },
            { id: 'btn_battle_leave', kind: 'bevel_btn', wType: 'px', wVal: 34, hType: 'px', hVal: 34, action: 'leave_match', blocksPointer: true, props: { variant: 'dark_pill', icon: 'close', iconSize: 14, radius: 17, lipH: 2 } }
          ]
        }
      ]
    },
    // Top-right Timer Pill + 2x Elixir Badge directly below
    {
      kind: 'vbox',
      pos: 'abs',
      right: 10,
      top: 8,
      wType: 'px',
      wVal: 104,
      hType: 'px',
      hVal: 102,
      gap: 4,
      align: 'end',
      children: [
        {
          kind: 'panel',
          wType: 'fill',
          hType: 'px',
          hVal: 50,
          pad: [4, 8, 4, 8],
          blocksPointer: true,
          props: { topHex: '#0D1624', botHex: '#080E18', strokeHex: '#475569', strokeW: 1.2, alpha: 0.78, radius: 10 },
          children: [
            {
              kind: 'vbox',
              wType: 'fill',
              hType: 'fill',
              gap: 0,
              justify: 'center',
              children: [
                { kind: 'text', wType: 'fill', hType: 'px', hVal: 14, props: { text: '$timerLabel', fontSize: 10, colorHex: '$timerLabelColor', textAlign: 'center', bold: true } },
                { kind: 'text', wType: 'fill', hType: 'px', hVal: 26, props: { text: '$timerText', fontSize: 21, colorHex: '#FFFFFF', strokeHex: '#05080F', strokeW: 2.8, textAlign: 'center', bold: true } }
              ]
            }
          ]
        },
        {
          visibleWhen: 'doubleElixir',
          id: 'badge_double_elixir',
          kind: 'elixir_drop',
          wType: 'px',
          wVal: 42,
          hType: 'px',
          hVal: 44,
          props: { value: '×2', pulseBind: 'true', goldGlowBind: 'true' }
        }
      ]
    },
    // Right-Edge River Crown Dock
    {
      kind: 'vbox',
      pos: 'abs',
      right: 8,
      top: 328,
      wType: 'px',
      wVal: 46,
      hType: 'px',
      hVal: 102,
      gap: 6,
      children: [
        {
          kind: 'panel',
          wType: 'fill',
          hType: 'px',
          hVal: 48,
          pad: [3, 4, 3, 4],
          blocksPointer: true,
          props: { topHex: '#45121B', botHex: '#280A10', strokeHex: '#FB7185', strokeW: 1.4, alpha: 0.88, radius: 10 },
          children: [
            {
              kind: 'vbox',
              wType: 'fill',
              hType: 'fill',
              align: 'center',
              justify: 'center',
              children: [
                { kind: 'icon', wType: 'px', wVal: 18, hType: 'px', hVal: 14, props: { icon: 'crown_mini', iconSize: 16, iconColor: '#FF4B5C' } },
                { kind: 'text', wType: 'fill', hType: 'px', hVal: 22, props: { text: '$enemyCrowns', fontSize: 17, colorHex: '#FFFFFF', strokeHex: '#24050B', strokeW: 2.5, textAlign: 'center', bold: true } }
              ]
            }
          ]
        },
        {
          kind: 'panel',
          wType: 'fill',
          hType: 'px',
          hVal: 48,
          pad: [3, 4, 3, 4],
          blocksPointer: true,
          props: { topHex: '#102C52', botHex: '#091A33', strokeHex: '#38BDF8', strokeW: 1.4, alpha: 0.88, radius: 10 },
          children: [
            {
              kind: 'vbox',
              wType: 'fill',
              hType: 'fill',
              align: 'center',
              justify: 'center',
              children: [
                { kind: 'icon', wType: 'px', wVal: 18, hType: 'px', hVal: 14, props: { icon: 'crown_mini', iconSize: 16, iconColor: '#38BDF8' } },
                { kind: 'text', wType: 'fill', hType: 'px', hVal: 22, props: { text: '$myCrowns', fontSize: 17, colorHex: '#FFFFFF', strokeHex: '#041429', strokeW: 2.5, textAlign: 'center', bold: true } }
              ]
            }
          ]
        }
      ]
    },
    // Opponent disconnect banner
    {
      visibleWhen: 'opponentDisconnected',
      kind: 'panel',
      pos: 'abs',
      left: 70,
      right: 70,
      top: 96,
      hType: 'px',
      hVal: 42,
      pad: [6, 12, 6, 12],
      props: { topHex: '#5B1A1A', botHex: '#3B0F0F', strokeHex: '#F87171', strokeW: 1.6, radius: 12 },
      children: [
        { kind: 'text', wType: 'fill', hType: 'fill', props: { text: '$disconnectText', fontSize: 12.5, colorHex: '#FEE2E2', strokeHex: '#200505', strokeW: 2, textAlign: 'center', bold: true } }
      ]
    },
    // Bottom Clash Royale 3-Theme Tray (wood / royal / obsidian; Next Left + 4 Cards Top + Elixir Bottom)
    {
      id: 'battle_bottom_tray',
      kind: 'panel',
      pos: 'abs',
      left: 0,
      right: 0,
      bottom: 0,
      hType: 'px',
      hVal: 158,
      pad: [8, 10, 8, 10],
      blocksPointer: true,
      props: {
        themeBind: 'trayTheme',
        radius: 0
      },
      children: [
        {
          kind: 'hbox',
          wType: 'fill',
          hType: 'fill',
          gap: 8,
          children: [
            // Left Next Card Well (~17%)
            {
              id: 'next_card_well',
              kind: 'panel',
              wType: 'px',
              wVal: 76,
              hType: 'fill',
              pad: [5, 5, 4, 5],
              props: { variant: 'tray_next', themeBind: 'trayTheme', radius: 10 },
              children: [
                {
                  kind: 'vbox',
                  wType: 'fill',
                  hType: 'fill',
                  gap: 2,
                  align: 'center',
                  children: [
                    { kind: 'text', wType: 'fill', hType: 'px', hVal: 14, props: { text: '下一张:', fontSize: 10, colorHex: '#E2E8F0', strokeHex: '#0A0D14', strokeW: 1.8, textAlign: 'center', bold: true } },
                    {
                      kind: 'card_tile',
                      wType: 'px',
                      wVal: 54,
                      hType: 'px',
                      hVal: 66,
                      props: {
                        cardIdBind: 'nextCardId',
                        artKey: '$nextCardArt',
                        costBind: 'nextCardCost',
                        rarityBind: 'nextCardRarity',
                        costPlacement: 'bottomCenter'
                      }
                    },
                    { kind: 'text', wType: 'fill', hType: 'px', hVal: 16, props: { text: '$nextCardName', fontSize: 9.5, colorHex: '#CBD5E1', textAlign: 'center', shrinkToFit: true } }
                  ]
                }
              ]
            },
            // Right Main Tray: 4 Hand Cards on Top + Full-Width Magenta Elixir Track on Bottom
            {
              kind: 'vbox',
              wType: 'flex',
              wVal: 1,
              hType: 'fill',
              gap: 4,
              children: [
                {
                  id: 'battle_hand_row',
                  kind: 'hbox',
                  wType: 'fill',
                  hType: 'px',
                  hVal: 100,
                  gap: 6,
                  repeat: 'hand',
                  children: [
                    {
                      kind: 'card_tile',
                      wType: 'flex',
                      wVal: 1,
                      hType: 'fill',
                      action: 'hand_slot_down',
                      index: -1,
                      blocksPointer: true,
                      props: {
                        cardIdBind: 'itemId',
                        label: '$itemLabel',
                        artKey: '$itemArt',
                        costBind: 'itemCost',
                        rarityBind: 'itemRarity',
                        selectedBind: 'itemSelected',
                        disabledBind: 'itemDisabled',
                        curtainBind: 'itemCurtain',
                        hotkeyBind: 'itemHotkey',
                        cycleSlideBind: 'itemCycle',
                        dealDelayBind: 'itemDeal',
                        readyFlashBind: 'itemFlash',
                        costPlacement: 'bottomCenter',
                        rechargeFromBottom: true,
                        liftPx: 12
                      }
                    }
                  ]
                },
                {
                  kind: 'hbox',
                  wType: 'fill',
                  hType: 'flex',
                  hVal: 1,
                  gap: 4,
                  align: 'center',
                  children: [
                    {
                      id: 'battle_elixir_orb',
                      kind: 'elixir_drop',
                      wType: 'px',
                      wVal: 38,
                      hType: 'px',
                      hVal: 38,
                      props: {
                        elixirStyle: 'hero_overlap',
                        value: '$elixirText',
                        pulseBind: 'elixirFullPulse',
                        goldGlowBind: 'doubleElixir',
                        showMax: '最大:10'
                      }
                    },
                    {
                      id: 'battle_elixir_bar',
                      kind: 'progress_bar',
                      wType: 'flex',
                      wVal: 1,
                      hType: 'px',
                      hVal: 22,
                      props: {
                        elixirStyle: 'hero_overlap',
                        ratioBind: 'elixirRatio',
                        fillTopHex: '#FF8CFF',
                        fillBotHex: '#990FA8',
                        trackHex: '#251034',
                        strokeHex: '#14081D',
                        ticks: 10,
                        shimmerBind: 'doubleElixir',
                        goldBorderBind: 'doubleElixir',
                        centerTextBind: 'elixirFullText'
                      }
                    }
                  ]
                }
              ]
            }
          ]
        }
      ]
    },
    // Borderless Center Announcements (Stage 1 Arena Title / Stage 2 VS / Fight / 60s / 30s / EndingSoon / 10..1 / SuddenDeath / MatchOver)
    {
      visibleWhen: 'showCenterBanner',
      kind: 'vbox',
      pos: 'abs',
      left: 16,
      right: 16,
      top: 260,
      hType: 'px',
      hVal: 140,
      align: 'center',
      justify: 'center',
      gap: 4,
      children: [
        {
          kind: 'text',
          wType: 'fill',
          hType: 'px',
          hVal: 58,
          props: {
            text: '$centerBannerTitle',
            fontSize: 38,
            colorHex: '$centerBannerColor',
            strokeHex: '#0A0D14',
            strokeW: 4.5,
            shadowDy: 4,
            textAlign: 'center',
            bold: true,
            shrinkToFit: true
          }
        },
        {
          kind: 'text',
          wType: 'fill',
          hType: 'px',
          hVal: 28,
          props: {
            text: '$centerBannerSub',
            fontSize: 16,
            colorHex: '#FFFFFF',
            strokeHex: '#0A0D14',
            strokeW: 3,
            textAlign: 'center',
            bold: true,
            shrinkToFit: true
          }
        }
      ]
    },
    // Midfield 3-Crown Progress Banner when a tower falls
    {
      visibleWhen: 'showMidfieldCrownRow',
      kind: 'vbox',
      pos: 'abs',
      left: 70,
      right: 70,
      top: 430,
      hType: 'px',
      hVal: 76,
      align: 'center',
      justify: 'center',
      gap: 4,
      children: [
        { kind: 'text', wType: 'fill', hType: 'px', hVal: 22, props: { text: '$midfieldCrownName', fontSize: 16, colorHex: '#FFFFFF', strokeHex: '#080E18', strokeW: 3, textAlign: 'center', bold: true } },
        {
          kind: 'hbox',
          wType: 'px',
          wVal: 164,
          hType: 'px',
          hVal: 42,
          gap: 10,
          justify: 'center',
          children: [
            { kind: 'crown', wType: 'px', wVal: 44, hType: 'px', hVal: 38, props: { earnedBind: 'midCrown0', teamBand: 'blue' } },
            { kind: 'crown', wType: 'px', wVal: 44, hType: 'px', hVal: 38, props: { earnedBind: 'midCrown1', teamBand: 'blue' } },
            { kind: 'crown', wType: 'px', wVal: 44, hType: 'px', hVal: 38, props: { earnedBind: 'midCrown2', teamBand: 'blue' } }
          ]
        }
      ]
    }
  ]
};

/**
 * 3D Sandbox Preview HUD.
 */
const sandboxHudScreen: QuadNode = {
  id: 'screen_sandbox_hud',
  kind: 'zbox',
  wType: 'fill',
  hType: 'fill',
  children: [
    {
      kind: 'panel',
      pos: 'abs',
      left: 14,
      right: 14,
      top: 10,
      hType: 'px',
      hVal: 42,
      pad: [6, 12, 6, 12],
      blocksPointer: true,
      props: { topHex: '#15243A', botHex: '#0D1726', strokeHex: '#4EA4FF', strokeW: 1.5, radius: 12 },
      children: [{ kind: 'text', wType: 'fill', hType: 'fill', props: { text: '3D 沙盘与全部模型实景测试', fontSize: 13.5, colorHex: '#FFFFFF', textAlign: 'center', bold: true } }]
    },
    {
      kind: 'hbox',
      pos: 'abs',
      left: 14,
      right: 14,
      bottom: 14,
      hType: 'px',
      hVal: 48,
      gap: 10,
      blocksPointer: true,
      children: [
        { kind: 'bevel_btn', wType: 'flex', wVal: 1, hType: 'fill', action: 'preview_fire', blocksPointer: true, props: { variant: 'gold', label: '测试开火', fontSize: 13.5, radius: 10, lipH: 4 } },
        { kind: 'bevel_btn', wType: 'flex', wVal: 1, hType: 'fill', action: 'preview_reset', blocksPointer: true, props: { variant: 'blue', label: '重置场景', fontSize: 13.5, radius: 10, lipH: 4 } },
        { kind: 'bevel_btn', wType: 'px', wVal: 96, hType: 'fill', action: 'preview_back', blocksPointer: true, props: { variant: 'red', label: '返回', fontSize: 13.5, radius: 10, lipH: 4 } }
      ]
    }
  ]
};

/**
 * Compact 2-Row 3D Replay Control HUD.
 */
const replayHudScreen: QuadNode = {
  id: 'screen_replay_hud',
  kind: 'zbox',
  wType: 'fill',
  hType: 'fill',
  children: [
    {
      kind: 'panel',
      pos: 'abs',
      left: 12,
      right: 12,
      bottom: 12,
      hType: 'px',
      hVal: 94,
      pad: [10, 12, 10, 12],
      blocksPointer: true,
      props: { topHex: '#182A44', botHex: '#0E192B', strokeHex: '#4EA4FF', strokeW: 1.6, alpha: 0.94, radius: 14 },
      children: [
        {
          kind: 'vbox',
          wType: 'fill',
          hType: 'fill',
          gap: 8,
          children: [
            {
              kind: 'hbox',
              wType: 'fill',
              hType: 'px',
              hVal: 36,
              gap: 8,
              children: [
                { kind: 'bevel_btn', wType: 'px', wVal: 78, hType: 'fill', action: 'replay_toggle_pause', blocksPointer: true, props: { variant: 'blue', label: '$replayPauseLabel', fontSize: 12.5, radius: 9, lipH: 3 } },
                { kind: 'bevel_btn', wType: 'px', wVal: 58, hType: 'fill', action: 'replay_set_speed', blocksPointer: true, props: { variant: 'steel', label: '$replaySpeedLabel', fontSize: 12.5, radius: 9, lipH: 3 } },
                { kind: 'bevel_btn', wType: 'flex', wVal: 1, hType: 'fill', action: 'replay_flip_side', blocksPointer: true, props: { variant: 'steel', label: '$replaySideLabel', fontSize: 12.5, radius: 9, lipH: 3 } },
                { kind: 'bevel_btn', wType: 'px', wVal: 66, hType: 'fill', action: 'stop_replay', blocksPointer: true, props: { variant: 'red', label: '退出', fontSize: 12.5, radius: 9, lipH: 3 } }
              ]
            },
            {
              kind: 'hbox',
              wType: 'fill',
              hType: 'px',
              hVal: 22,
              gap: 10,
              align: 'center',
              children: [
                { kind: 'progress_bar', wType: 'flex', wVal: 1, hType: 'px', hVal: 14, props: { ratioBind: 'replayRatio', fillTopHex: '#60A5FA', fillBotHex: '#2563EB', trackHex: '#0A1220' } },
                { kind: 'text', wType: 'px', wVal: 86, hType: 'fill', props: { text: '$replayTimeText', fontSize: 11.5, colorHex: '#E2E8F0', textAlign: 'right', bold: true } }
              ]
            }
          ]
        }
      ]
    }
  ]
};

/**
 * Clash Royale Post-Match Double Swallowtail Ribbon + Velvet Cushions + Sequential 3-Crown Slam Overlay.
 */
const resultOverlayScreen: QuadNode = {
  id: 'screen_result_overlay',
  kind: 'zbox',
  wType: 'fill',
  hType: 'fill',
  children: [
    {
      kind: 'panel',
      wType: 'fill',
      hType: 'fill',
      blocksPointer: true,
      props: { topHex: '#050A14', botHex: '#050A14', alpha: 0.62, radius: 0 }
    },
    {
      visibleWhen: 'showResultRibbons',
      kind: 'vbox',
      wType: 'fill',
      hType: 'fill',
      pad: [34, 18, 28, 18],
      gap: 10,
      align: 'center',
      justify: 'center',
      children: [
        { kind: 'text', wType: 'fill', hType: 'px', hVal: 46, props: { text: '$resultTitle', fontSize: 36, colorHex: '$resultTitleColor', strokeHex: '#080D16', strokeW: 4.5, shadowDy: 4, textAlign: 'center', bold: true } },
        { kind: 'text', wType: 'fill', hType: 'px', hVal: 22, props: { text: '$resultSub', fontSize: 13.5, colorHex: '#FFFFFF', strokeHex: '#05080F', strokeW: 3.4, shadowDy: 2, textAlign: 'center', bold: true } },
        // Enemy crimson stack
        {
          kind: 'zbox',
          wType: 'px',
          wVal: 380,
          hType: 'px',
          hVal: 118,
          children: [
            {
              kind: 'hbox',
              pos: 'abs',
              left: 36,
              right: 36,
              top: 6,
              hType: 'px',
              hVal: 44,
              gap: 12,
              justify: 'center',
              children: [
                { kind: 'velvet_cushion', wType: 'flex', wVal: 1, hType: 'fill', props: { team: 'red' } },
                { kind: 'velvet_cushion', wType: 'flex', wVal: 1, hType: 'fill', props: { team: 'red' } },
                { kind: 'velvet_cushion', wType: 'flex', wVal: 1, hType: 'fill', props: { team: 'red' } }
              ]
            },
            {
              kind: 'swallow_ribbon',
              pos: 'abs',
              left: 8,
              right: 8,
              top: 42,
              hType: 'px',
              hVal: 66,
              props: { team: 'red', label: '$resultEnemyName', subLabel: '$resultEnemySub' }
            },
            {
              kind: 'hbox',
              pos: 'abs',
              left: 36,
              right: 36,
              top: 0,
              hType: 'px',
              hVal: 50,
              gap: 12,
              justify: 'center',
              children: [
                { kind: 'crown', wType: 'flex', wVal: 1, hType: 'fill', props: { earnedBind: 'enemyCrown0', teamBand: 'red' } },
                { kind: 'crown', wType: 'flex', wVal: 1, hType: 'fill', props: { earnedBind: 'enemyCrown1', teamBand: 'red' } },
                { kind: 'crown', wType: 'flex', wVal: 1, hType: 'fill', props: { earnedBind: 'enemyCrown2', teamBand: 'red' } }
              ]
            }
          ]
        },
        { kind: 'text', wType: 'px', wVal: 90, hType: 'px', hVal: 30, props: { text: 'VS', fontSize: 22, colorHex: '#FFE24D', strokeHex: '#0A0D14', strokeW: 3.5, textAlign: 'center', bold: true } },
        // Player royal-blue stack
        {
          kind: 'zbox',
          wType: 'px',
          wVal: 380,
          hType: 'px',
          hVal: 124,
          children: [
            {
              kind: 'hbox',
              pos: 'abs',
              left: 36,
              right: 36,
              top: 6,
              hType: 'px',
              hVal: 44,
              gap: 12,
              justify: 'center',
              children: [
                { kind: 'velvet_cushion', wType: 'flex', wVal: 1, hType: 'fill', props: { team: 'blue' } },
                { kind: 'velvet_cushion', wType: 'flex', wVal: 1, hType: 'fill', props: { team: 'blue' } },
                { kind: 'velvet_cushion', wType: 'flex', wVal: 1, hType: 'fill', props: { team: 'blue' } }
              ]
            },
            {
              kind: 'swallow_ribbon',
              pos: 'abs',
              left: 8,
              right: 8,
              top: 42,
              hType: 'px',
              hVal: 70,
              props: { team: 'blue', label: '$playerName', subLabel: '$resultMySub', medalText: '$resultDeltaText' }
            },
            {
              kind: 'hbox',
              pos: 'abs',
              left: 36,
              right: 36,
              top: 0,
              hType: 'px',
              hVal: 54,
              gap: 12,
              justify: 'center',
              children: [
                { kind: 'crown', wType: 'flex', wVal: 1, hType: 'fill', props: { earnedBind: 'myCrown0', starburstBind: 'myCrownBurst0', teamBand: 'blue' } },
                { kind: 'crown', wType: 'flex', wVal: 1, hType: 'fill', props: { earnedBind: 'myCrown1', starburstBind: 'myCrownBurst1', teamBand: 'blue' } },
                { kind: 'crown', wType: 'flex', wVal: 1, hType: 'fill', props: { earnedBind: 'myCrown2', starburstBind: 'myCrownBurst2', teamBand: 'blue' } }
              ]
            }
          ]
        },
        {
          kind: 'hbox',
          wType: 'px',
          wVal: 320,
          hType: 'px',
          hVal: 54,
          gap: 14,
          children: [
            { id: 'btn_result_rematch', kind: 'bevel_btn', wType: 'flex', wVal: 1, hType: 'fill', action: 'play_again', blocksPointer: true, props: { variant: 'gold', label: '再来一局', fontSize: 16.5, radius: 12, lipH: 5 } },
            { id: 'btn_result_ok', kind: 'bevel_btn', wType: 'flex', wVal: 1, hType: 'fill', action: 'back_to_lobby', blocksPointer: true, props: { variant: 'blue', label: '确定', fontSize: 16.5, radius: 12, lipH: 5 } }
          ]
        }
      ]
    }
  ]
};

const toastOverlayScreen: QuadNode = {
  id: 'screen_toast',
  kind: 'zbox',
  wType: 'fill',
  hType: 'fill',
  visibleWhen: 'hasToast',
  children: [
    {
      kind: 'panel',
      pos: 'abs',
      left: 56,
      right: 56,
      top: 106,
      hType: 'px',
      hVal: 36,
      pad: [6, 14, 6, 14],
      props: { topHex: '#0F172A', botHex: '#090F1B', strokeHex: '#60A5FA', strokeW: 1.5, alpha: 0.94, radius: 18 },
      children: [{ kind: 'text', wType: 'fill', hType: 'fill', props: { text: '$toastText', fontSize: 12.5, colorHex: '#FFFFFF', textAlign: 'center', bold: true, shrinkToFit: true } }]
    }
  ]
};

export const QUAD_UI_SCREENS: Record<QuadScreenKey, QuadNode> = {
  lobby_battle: lobbyBattleScreen,
  lobby_deck: lobbyDeckScreen,
  lobby_ency: lobbyEncyScreen,
  lobby_replays: lobbyReplaysScreen,
  waiting: waitingScreen,
  modal_modes: modalModesScreen,
  modal_settings: modalSettingsScreen,
  battle_hud: battleHudScreen,
  sandbox_hud: sandboxHudScreen,
  replay_hud: replayHudScreen,
  result_overlay: resultOverlayScreen,
  toast: toastOverlayScreen
};

export function createQuadUiBundle(): QuadUiBundle {
  return {
    version: 2,
    designWidth: 500,
    designHeight: 880,
    tokens: QUAD_UI_TOKENS,
    screens: QUAD_UI_SCREENS
  };
}
