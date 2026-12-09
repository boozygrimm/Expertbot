// Separate, programmatic fixtures: the approved cabinet and gift artwork is
// never moved or repainted. Coordinates are in the original hangar scene.
const FIXTURES = [
  { zone: 'display', kind: 'spot', x: 286, y: 970, angle: -22, size: .72, length: 260, color: 'gold' },
  { zone: 'display', kind: 'spot', x: 914, y: 970, angle: 22, size: .72, length: 260, color: 'gold' },
  { zone: 'left-gallery', kind: 'spot', x: 190, y: 650, angle: -30, size: .95, length: 430, color: 'gold' },
  { zone: 'right-gallery', kind: 'flood', x: 962, y: 680, angle: 30, size: .95, length: 410, color: 'rose' },
  { zone: 'arch', kind: 'spot', x: 430, y: 210, angle: -12, size: 1, length: 520, color: 'gold' },
  { zone: 'arch', kind: 'spot', x: 722, y: 210, angle: 12, size: 1, length: 520, color: 'rose' },
  { zone: 'pillars', kind: 'flood', x: 158, y: 1120, angle: -32, size: .9, length: 360, color: 'rose' },
  { zone: 'pillars', kind: 'flood', x: 994, y: 1120, angle: 32, size: .9, length: 360, color: 'gold' },
  { zone: 'upper-gallery', kind: 'spot', x: 340, y: 595, angle: -22, size: .9, length: 410, color: 'rose' },
  { zone: 'upper-gallery', kind: 'spot', x: 812, y: 595, angle: 22, size: .9, length: 410, color: 'gold' },
  { zone: 'floor', kind: 'flood', x: 220, y: 1810, angle: -40, size: .9, length: 260, color: 'gold' },
  { zone: 'floor', kind: 'flood', x: 932, y: 1810, angle: 40, size: .9, length: 260, color: 'rose' },
  { zone: 'finale', kind: 'flood', x: 575, y: 1825, angle: 0, size: .85, length: 210, color: 'rose' },
];

function transform(fixture) {
  return `translate(${fixture.x} ${fixture.y}) rotate(${fixture.angle}) scale(${fixture.size})`;
}

function beam(fixture, prefix) {
  const length = fixture.length, spread = Math.round(length * .34);
  return `<g data-light-beam="${fixture.zone}" transform="${transform(fixture)}">
    <ellipse cy="0" rx="84" ry="61" fill="url(#${prefix}-halo-${fixture.color})"/>
    <path d="M-23 3 L-${spread} ${length} Q0 ${length + 36} ${spread} ${length} L23 3 Z" fill="url(#${prefix}-beam-${fixture.color})"/>
    <ellipse cy="${length}" rx="${spread}" ry="48" fill="url(#${prefix}-halo-${fixture.color})" opacity=".62"/>
  </g>`;
}

function fixtureBody(fixture, lit, prefix) {
  const lens = lit ? `url(#${prefix}-lens-${fixture.color})` : '#263432';
  const sheen = lit ? '#fff8dc' : '#87938b';
  // A long cylindrical, barn-doored stage spotlight versus a broad, square
  // floodlight with a round glass lens. Both have visible mounts and bezels.
  const spot = `<path d="M-12-65v-30h24v30" fill="none" stroke="#ad9163" stroke-width="8"/>
    <path d="M-30-64 Q0-76 30-64 L37-10 Q0 4-37-10 Z" fill="url(#${prefix}-metal)" stroke="#d3ad70" stroke-width="3"/>
    <path d="M-23-55 L-20-17 M22-55 L25-17" fill="none" stroke="#fff1c0" stroke-opacity=".35" stroke-width="3"/>
    <path d="M-34-19 L-52-30 L-52-3 L-37 5 Z M34-19 L52-30 L52-3 L37 5 Z" fill="#34403c" stroke="#c9a771" stroke-width="3"/>
    <ellipse cy="-7" rx="36" ry="15" fill="#1a2928" stroke="#e0bd81" stroke-width="4"/>
    <ellipse cy="-5" rx="27" ry="10" fill="${lens}"/>
    <path d="M-15-8 Q0-13 15-8" fill="none" stroke="${sheen}" stroke-opacity=".75" stroke-width="2"/>`;
  const flood = `<path d="M-34-62v-24h68v24" fill="none" stroke="#b79864" stroke-width="7"/>
    <circle cx="-34" cy="-62" r="5" fill="#e0bf84"/><circle cx="34" cy="-62" r="5" fill="#e0bf84"/>
    <path d="M-47-57 L-65-70 L-65 2 L-47-7 Z M47-57 L65-70 L65 2 L47-7 Z" fill="#34403b" stroke="#d2af75" stroke-width="3"/>
    <rect x="-48" y="-65" width="96" height="72" rx="12" fill="url(#${prefix}-metal)" stroke="#d2af75" stroke-width="3"/>
    <rect x="-40" y="-57" width="80" height="56" rx="7" fill="#111f20" stroke="#5f7770" stroke-width="2"/>
    <circle cy="-29" r="25" fill="#8c704a" stroke="#e6ca8e" stroke-width="3"/>
    <circle cy="-29" r="20" fill="${lens}"/>
    <path d="M-12-37 Q0-45 13-36" fill="none" stroke="${sheen}" stroke-opacity=".8" stroke-width="3"/>
    <circle cx="-34" cy="-51" r="2" fill="#e6c78c"/><circle cx="34" cy="-51" r="2" fill="#e6c78c"/>`;
  return `<g data-valentine-fixture="${fixture.kind}" data-light-zone="${fixture.zone}" data-lit="${lit}" transform="${transform(fixture)}">${fixture.kind === 'spot' ? spot : flood}</g>`;
}

// view is controlled by the caller, not by pack content. Distinct IDs keep
// gradients isolated when the Garage, gift view and overview are open at once.
export function createValentineLightRig(status, view = 'hangar') {
  if (!status?.zones || !['hangar', 'display', 'overview'].includes(view)) throw new Error('Invalid lighting view');
  const prefix = `valentine-rig-${view}`;
  const full = view !== 'display';
  const fixtures = full ? FIXTURES : FIXTURES.filter(fixture => fixture.zone === 'display');
  const lit = new Map(status.zones.map(zone => [zone.id, zone.lit]));
  const beams = fixtures.filter(fixture => lit.get(fixture.zone)).map(fixture => beam(fixture, prefix)).join('');
  const bodies = fixtures.map(fixture => fixtureBody(fixture, !!lit.get(fixture.zone), prefix)).join('');
  const heart = full && lit.get('finale') ? `<g data-light-projection="finale" transform="translate(575 1924) scale(1.45 .38)" opacity=".85">
    <path d="M0 18 C-30-13-61 5-61 32 C-61 57-35 79 0 104 C35 79 61 57 61 32 C61 5 30-13 0 18 Z" fill="#ffc4b4" fill-opacity=".28" stroke="#ffdfca" stroke-opacity=".85" stroke-width="4"/>
  </g>` : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" class="valentine-light-rig" viewBox="${full ? '0 0 1152 2064' : '260 930 680 850'}" preserveAspectRatio="xMidYMid ${full ? 'slice' : 'meet'}" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="${prefix}-metal" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#c1a373"/><stop offset=".26" stop-color="#495955"/><stop offset=".7" stop-color="#243534"/><stop offset="1" stop-color="#a78152"/></linearGradient>
      <radialGradient id="${prefix}-lens-gold"><stop stop-color="#fffef0"/><stop offset=".45" stop-color="#ffe6a0"/><stop offset="1" stop-color="#d69a4e"/></radialGradient>
      <radialGradient id="${prefix}-lens-rose"><stop stop-color="#fff8e7"/><stop offset=".48" stop-color="#ffbeb0"/><stop offset="1" stop-color="#d8766f"/></radialGradient>
      <linearGradient id="${prefix}-beam-gold" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#fff0b1" stop-opacity=".54"/><stop offset=".42" stop-color="#ffd58a" stop-opacity=".22"/><stop offset="1" stop-color="#ffba72" stop-opacity="0"/></linearGradient>
      <linearGradient id="${prefix}-beam-rose" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#ffd9c5" stop-opacity=".53"/><stop offset=".42" stop-color="#ffab9e" stop-opacity=".22"/><stop offset="1" stop-color="#f9948c" stop-opacity="0"/></linearGradient>
      <radialGradient id="${prefix}-halo-gold"><stop stop-color="#fff3c3" stop-opacity=".55"/><stop offset=".32" stop-color="#ffd596" stop-opacity=".24"/><stop offset="1" stop-color="#ffbf75" stop-opacity="0"/></radialGradient>
      <radialGradient id="${prefix}-halo-rose"><stop stop-color="#ffe6d5" stop-opacity=".53"/><stop offset=".32" stop-color="#ffb8ac" stop-opacity=".24"/><stop offset="1" stop-color="#f9928c" stop-opacity="0"/></radialGradient>
    </defs>${beams}${heart}${bodies}</svg>`;
  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
  if (parsed.querySelector('parsererror')) throw new Error('Invalid lighting artwork');
  return document.importNode(parsed.documentElement, true);
}
