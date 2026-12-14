/**
 * QuadUI platform-agnostic UI IR schema & runtime state/context types.
 * Strictly isomorphic (zero Node-only APIs) so Web, Vite, tests, and AOT compiler share one source.
 */

export const QUAD_ACTION_IDS = [
  'none',
  'switch_tab',
  'start_bot',
  'quick_match',
  'cycle_bot_difficulty',
  'set_bot_difficulty',
  'open_mode_modal',
  'close_mode_modal',
  'create_room',
  'join_room',
  'focus_room_code',
  'focus_server',
  'apply_server',
  'toggle_infinite_lobby',
  'toggle_deck_card',
  'reset_deck',
  'select_ency_card',
  'refresh_replays',
  'watch_replay',
  'replay_splash',
  'open_settings',
  'close_settings',
  'set_gfx_preset',
  'set_gfx_shadow',
  'set_gfx_scale',
  'toggle_gfx_msaa',
  'toggle_gfx_particles',
  'toggle_gfx_blur',
  'set_tray_theme',
  'preview_3d',
  'copy_lan_url',
  'preview_fire',
  'preview_reset',
  'preview_back',
  'cancel_waiting',
  'toggle_mute',
  'toggle_infinite_battle',
  'leave_match',
  'hand_slot_down',
  'replay_toggle_pause',
  'replay_set_speed',
  'replay_flip_side',
  'stop_replay',
  'play_again',
  'back_to_lobby',
  'modal_backdrop'
] as const;

export type QuadActionId = (typeof QUAD_ACTION_IDS)[number];

export type QuadScreenKey =
  | 'lobby_battle'
  | 'lobby_deck'
  | 'lobby_ency'
  | 'lobby_replays'
  | 'waiting'
  | 'modal_modes'
  | 'modal_settings'
  | 'battle_hud'
  | 'sandbox_hud'
  | 'replay_hud'
  | 'result_overlay'
  | 'toast';

export type QuadNodeKind =
  | 'vbox'
  | 'hbox'
  | 'zbox'
  | 'grid'
  | 'diamond_bg'
  | 'panel'
  | 'bevel_btn'
  | 'text'
  | 'image'
  | 'level_star'
  | 'elixir_drop'
  | 'crown'
  | 'swallow_ribbon'
  | 'velvet_cushion'
  | 'progress_bar'
  | 'arena_pedestal'
  | 'nav_bar'
  | 'card_tile'
  | 'icon'
  | 'text_input';

export type QuadSizeUnit = 'auto' | 'px' | 'pct' | 'flex' | 'fill';
export type QuadAlign = 'start' | 'center' | 'end' | 'stretch';
export type QuadJustify = 'start' | 'center' | 'end' | 'between';
export type QuadRepeatKey = 'deck' | 'allCards' | 'hand' | 'replays' | 'encySpecs' | 'roomSlots';

export interface QuadNavTabDef {
  id: string;
  label: string;
  icon: string;
  param: string;
}

export interface QuadNodeProps {
  // Common colors & strokes
  topHex?: string;
  midHex?: string;
  botHex?: string;
  strokeHex?: string;
  strokeW?: number;
  lipHex?: string;
  lipH?: number;
  radius?: number;
  alpha?: number;
  alphaBind?: string;
  gloss?: number;
  innerShadow?: boolean;
  themeBind?: string;
  accentBarHex?: string;
  variant?: string;

  // Buttons & Labels
  label?: string;
  subLabel?: string;
  text?: string;
  fontSize?: number;
  colorHex?: string;
  shadowDy?: number;
  textAlign?: 'left' | 'center' | 'right';
  bold?: boolean;
  shrinkToFit?: boolean;
  activeBind?: string;
  pressedKey?: string;

  // Images & Card Tiles
  artKey?: string;
  fit?: 'cover' | 'contain';
  grayscaleBind?: string;
  curtainBind?: string;
  cardIdBind?: string;
  costBind?: string;
  rarityBind?: string;
  costPlacement?: 'topLeft' | 'bottomCenter';
  selectedBind?: string;
  disabledBind?: string;
  badgeBind?: string;
  hotkeyBind?: string;
  cycleSlideBind?: string;
  dealDelayBind?: string;
  readyFlashBind?: string;
  liftPx?: number;

  // Icons & Badges
  icon?: string;
  iconSize?: number;
  iconColor?: string;
  value?: string;
  pulseBind?: string;
  goldGlowBind?: string;
  showMax?: string;
  earnedBind?: string;
  team?: 'blue' | 'red';
  teamBand?: 'none' | 'blue' | 'red';
  starburstBind?: string;
  leftBadge?: string;
  medalText?: string;

  // Progress & Elixir Bars
  ratioBind?: string;
  fillTopHex?: string;
  fillBotHex?: string;
  trackHex?: string;
  ticks?: number;
  shimmerBind?: string;
  goldBorderBind?: string;
  centerTextBind?: string;

  // Arena Pedestal & V2 Clash Royale Styling
  ribbonText?: string;
  titleText?: string;
  subText?: string;
  haloHex?: string;
  ribbonStyle?: 'top_floating' | 'bottom_classic';
  slotStyle?: 'chest_bay' | 'quest_card' | 'plain';
  elixirStyle?: 'hero_overlap' | 'compact';
  crownPattern?: boolean;
  dockStyle?: 'clash_battle_dock' | 'none';
  rechargeFromBottom?: boolean;
  crestIcon?: string;

  // Bottom Navigation Bar
  activeTabBind?: string;
  tabs?: QuadNavTabDef[];

  // Text Inputs
  fieldKey?: 'room_code' | 'server_addr';
  placeholder?: string;
  valueBind?: string;
  focusedBind?: string;
  maxLen?: number;
}

export interface QuadNode {
  id?: string;
  kind: QuadNodeKind;
  wType?: QuadSizeUnit;
  wVal?: number;
  hType?: QuadSizeUnit;
  hVal?: number;
  minW?: number;
  maxW?: number;
  minH?: number;
  maxH?: number;
  pad?: [number, number, number, number];
  gap?: number;
  rowGap?: number;
  cols?: number;
  align?: QuadAlign;
  justify?: QuadJustify;

  // Optional overlay positioning inside zbox
  pos?: 'flow' | 'abs';
  left?: number;
  top?: number;
  right?: number;
  bottom?: number;
  dyBind?: string;
  dxBind?: string;

  scrollKey?: string;
  clip?: boolean;
  visibleWhen?: string;
  repeat?: QuadRepeatKey;

  action?: QuadActionId | '$itemAction';
  param?: string;
  index?: number;
  blocksPointer?: boolean;

  props?: QuadNodeProps;
  children?: QuadNode[];
}

export interface QuadTokens {
  diamondBg: {
    tileLight: string;
    tileDark: string;
    topGlow: string;
    vignette: string;
    tileSize: number;
  };
  buttons: Record<
    'gold' | 'blue' | 'green' | 'red' | 'steel' | 'dark_pill' | 'recessed',
    {
      top: string;
      bot: string;
      lip: string;
      stroke: string;
      gloss: number;
      text: string;
    }
  >;
  trays: Record<
    'wood' | 'royal' | 'obsidian',
    {
      top: string;
      bot: string;
      bevel: string;
      slotWell: string;
      nextBg: string;
      stroke: string;
      grainAlpha: number;
    }
  >;
  navBar: {
    top: string;
    bot: string;
    rim: string;
    seam: string;
    activeTop: string;
    activeBot: string;
    arrow: string;
    height: number;
    activePop: number;
    activeRatio: number;
  };
  rarity: Record<'common' | 'rare' | 'epic' | 'legendary', string>;
  elixir: {
    fillTop: string;
    fillMid: string;
    fillBot: string;
    track: string;
    goldRim: string;
  };
}

export interface QuadUiBundle {
  version: number;
  designWidth: number;
  designHeight: number;
  tokens: QuadTokens;
  screens: Record<QuadScreenKey, QuadNode>;
}

/** Flat typed runtime state consumed identically by Web, Windows, and macOS pipelines. */
export interface QuadUiRepeatItem {
  id: string;
  label?: string;
  sub?: string;
  meta?: string;
  artKey?: string;
  cost?: number;
  rarity?: 'common' | 'rare' | 'epic' | 'legendary';
  tag?: string;
  accentHex?: string;
  selected?: boolean;
  active?: boolean;
  disabled?: boolean;
  curtainRatio?: number;
  cycleSlide?: number;
  dealDelay?: number;
  readyFlash?: number;
  badge?: string;
  hotkey?: string;
  action?: QuadActionId;
  param?: string;
  ratio?: number;
}

export interface QuadUiState {
  flags: Record<string, boolean>;
  strings: Record<string, string>;
  numbers: Record<string, number>;
  lists: Partial<Record<QuadRepeatKey, QuadUiRepeatItem[]>>;
  scrollOffsets?: Record<string, number>;
  pressedId?: string;
  pressAnim?: number;
}

export interface QuadRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface QuadDrawOp {
  id: string;
  kind: QuadNodeKind;
  rect: QuadRect;
  resolved: Record<string, string | number | boolean>;
  clipRect?: QuadRect;
  tabs?: QuadNavTabDef[];
}

export interface QuadHitRect {
  id: string;
  rect: QuadRect;
  action: QuadActionId;
  param: string;
  index: number;
  scrollKey?: string;
}

export interface QuadLayoutResult {
  ops: QuadDrawOp[];
  hits: QuadHitRect[];
  scrollContentHeights: Record<string, number>;
  scrollViewportHeights: Record<string, number>;
}
