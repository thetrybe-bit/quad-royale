export type IconName =
  | 'swords'
  | 'crown'
  | 'bolt'
  | 'cube'
  | 'radar'
  | 'door'
  | 'cards'
  | 'book'
  | 'heart'
  | 'clock'
  | 'target'
  | 'speed'
  | 'hourglass'
  | 'trap'
  | 'snowflake'
  | 'mech'
  | 'paw'
  | 'volumeOn'
  | 'volumeOff'
  | 'close'
  | 'reset'
  | 'fire'
  | 'back'
  | 'infinity'
  | 'arrowRight'
  | 'link'
  | 'settings'
  | 'copy';

const ICON_PATHS: Record<IconName, string> = {
  swords:
    '<path d="M14.5 17.5 3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4M19 21l2-2M9.5 14.5 4 20l-1-1 5.5-5.5M14.5 9.5 21 3h-3l-6.5 6.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  crown:
    '<path d="M3 18h18l-1.5-10-4.5 4-3-6-3 6-4.5-4L3 18Z" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" fill="currentColor" fill-opacity="0.22"/><path d="M4 20.5h16" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  bolt:
    '<path d="M13 2 4.5 13h6.5l-1.5 9L19.5 11H13l0-9Z" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" fill="currentColor" fill-opacity="0.22"/>',
  cube:
    '<path d="M12 2.5 20.5 7v10L12 21.5 3.5 17V7L12 2.5Z" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" fill="none"/><path d="M12 21.5V12m0 0 8.5-5M12 12 3.5 7" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/>',
  radar:
    '<circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.9" fill="none"/><circle cx="12" cy="12" r="4.5" stroke="currentColor" stroke-width="1.7" fill="none"/><path d="M12 12 18.5 5.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/>',
  door:
    '<path d="M4 21h16M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" fill="none"/><circle cx="14.5" cy="12" r="1.2" fill="currentColor"/>',
  cards:
    '<rect x="6" y="4" width="12" height="16" rx="2.2" stroke="currentColor" stroke-width="1.9" fill="currentColor" fill-opacity="0.14"/><path d="M3.5 7.5v10A2.5 2.5 0 0 0 6 20" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/><path d="M10 10h4m-4 4h4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  book:
    '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5v-16Z" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" fill="none"/><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" stroke="currentColor" stroke-width="1.9"/><path d="M9 7.5h6M9 11h4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  heart:
    '<path d="M12 20.5s-7.5-4.7-9.2-9.2C1.7 8.4 3.6 5 6.9 5c2 0 3.7 1.1 5.1 2.9C13.4 6.1 15.1 5 17.1 5c3.3 0 5.2 3.4 4.1 6.3-1.7 4.5-9.2 9.2-9.2 9.2Z" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" fill="currentColor" fill-opacity="0.22"/>',
  clock:
    '<circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.9" fill="none"/><path d="M12 7v5.2l3.5 2" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  target:
    '<circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="1.8" fill="none"/><circle cx="12" cy="12" r="4.5" stroke="currentColor" stroke-width="1.8" fill="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/>',
  speed:
    '<path d="M3 13h7m-5 4h8M5 9h6m4-4 5 7-5 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  hourglass:
    '<path d="M6 3h12M6 21h12M7.5 3v4.2a4.5 4.5 0 0 0 2 3.7L12 12.5l2.5-1.6a4.5 4.5 0 0 0 2-3.7V3M7.5 21v-4.2a4.5 4.5 0 0 1 2-3.7L12 11.5l2.5 1.6a4.5 4.5 0 0 1 2 3.7V21" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  trap:
    '<path d="M3 19h18M5.5 19l2.5-9 2.5 9M10 19l2-12 2 12M14 19l2.5-9 2.5 9" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  snowflake:
    '<path d="M12 2.5v19M4.2 7l15.6 10M19.8 7 4.2 17" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/><path d="m9.5 4.5 2.5 2.5 2.5-2.5M9.5 19.5 12 17l2.5 2.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  mech:
    '<circle cx="12" cy="12" r="3.2" stroke="currentColor" stroke-width="1.9" fill="none"/><path d="M12 2.5v2.4m0 14.2v2.4M4.9 4.9l1.7 1.7m10.8 10.8 1.7 1.7M2.5 12h2.4m14.2 0h2.4M4.9 19.1l1.7-1.7m10.8-10.8 1.7-1.7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  paw:
    '<circle cx="6.5" cy="9" r="1.8" fill="currentColor"/><circle cx="10.2" cy="6" r="1.8" fill="currentColor"/><circle cx="14.2" cy="6" r="1.8" fill="currentColor"/><circle cx="17.5" cy="9" r="1.8" fill="currentColor"/><path d="M12 11c-3.2 0-5.2 2.4-5.2 5 0 1.8 1.3 3 3 3 1 0 1.6-.4 2.2-.4s1.2.4 2.2.4c1.7 0 3-1.2 3-3 0-2.6-2-5-5.2-5Z" fill="currentColor"/>',
  volumeOn:
    '<path d="M11 5 6 9H3v6h3l5 4V5Z" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" fill="currentColor" fill-opacity="0.22"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" fill="none"/>',
  volumeOff:
    '<path d="M11 5 6 9H3v6h3l5 4V5Z" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" fill="currentColor" fill-opacity="0.22"/><path d="m16 9 5 6m0-6-5 6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  close:
    '<path d="M6 6 18 18M18 6 6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  reset:
    '<path d="M3 12a9 9 0 1 0 2.6-6.4L3 8.2M3 3.5v4.7h4.7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  fire:
    '<path d="M12 2.5c1.5 3.2 4.5 5 4.5 9.2a4.5 4.5 0 1 1-9 0c0-1.8.8-3.4 2-4.7 0 1.8 1 2.8 1.8 2.8.5-2.3.2-4.6.7-7.3Z" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" fill="currentColor" fill-opacity="0.22"/>',
  back:
    '<path d="M19 12H5m0 0 6 6m-6-6 6-6" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  infinity:
    '<path d="M18.2 8.2a3.8 3.8 0 0 0-5.4 0L11.2 9.8l-1.6 1.6-1.6 1.6a3.8 3.8 0 1 1-5.4-5.4 3.8 3.8 0 0 1 5.4 0l1.2 1.2m4.4 4.4 1.2 1.2a3.8 3.8 0 1 0 5.4-5.4Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none" transform="translate(0.5 1.2)"/>',
  arrowRight:
    '<path d="M9 6l6 6-6 6" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  link:
    '<path d="M10 13a5 5 0 0 0 7.1.4l2.1-2.1a5 5 0 0 0-7.1-7.1l-1.2 1.2M14 11a5 5 0 0 0-7.1-.4L4.8 12.7a5 5 0 0 0 7.1 7.1l1.2-1.2" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" fill="none"/>',
  settings:
    '<circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="1.9" fill="none"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.08a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  copy:
    '<rect x="9" y="9" width="11" height="11" rx="2" stroke="currentColor" stroke-width="1.9" fill="none"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" fill="none"/>'
};

export function svgIcon(name: IconName, className = 'ui-ico'): string {
  const body = ICON_PATHS[name] ?? '';
  const safeClass = className.replace(/[^a-zA-Z0-9_\-\s]/g, '');
  return `<svg class="${safeClass}" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
}
