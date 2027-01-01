/** Everything drawn on the site, as SVG strings. Colours come from the stylesheet. */

const PATHS = {
  overview: "M3 12a9 9 0 1 0 18 0 9 9 0 0 0-18 0M14.5 9.5 13 13l-3.5 1.5L11 11z",
  roster: "M4 20v-2a4 4 0 0 1 8 0v2M8 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6M16 20v-2a4 4 0 0 0-3-3.9M15 4.2a3 3 0 0 1 0 5.6",
  activity: "M3 12h4l2.5-6 4 13 2.5-7H21",
  trucking: "M2 6h12v10H2zM14 9h4l3 4v3h-7zM6.5 14.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4M17 14.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4",
  towing: "M3 16V9h6l3 4h8v3zM12 13l7-8M19 5v3.5a1.5 1.5 0 1 1-1.5 1.5M7 14.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4M16.5 14.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4",
  air: "M12 3c1 0 1.6 1.4 1.6 3v3.6L21 14v2l-7.4-2.2V18l2.4 1.8V21L12 20l-4 1v-1.2L10.4 18v-4.2L3 16v-2l7.4-4.4V6C10.4 4.4 11 3 12 3z",
  jobs: "M9 3h6v3H9zM5 5h14v16H5zM9 11h6M9 15h4",
  inbox: "M4 5h16v14H4zM4 13h5l1.5 2.5h3L15 13h5",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4M9 15a2 2 0 1 0 0 4 2 2 0 0 0 0-4",
  logs: "M5 5h14M5 10h14M5 15h9M5 20h6",
} as const;
export type IconName = keyof typeof PATHS;

export const icon = (name: IconName): string =>
  `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${PATHS[name]}"/></svg>`;

/** Mesas on the horizon, stepped the way they sit out past Sandy Shores. */
const FAR = "M0 300 L0 262 L38 258 L52 214 L128 210 L142 252 L196 258 L236 262 L252 196 L276 190 L284 168 L372 166 L382 194 L402 200 L416 256 L470 262 L600 268 L600 340 L0 340Z";
const NEAR = "M0 340 L0 300 L70 296 L92 288 L180 300 L300 306 L402 296 L420 268 L506 264 L520 294 L600 300 L600 360 L0 360Z";

const cactus = (x: number, y: number, scale: number): string =>
  `<g class="a-cactus" transform="translate(${x} ${y}) scale(${scale})"><path d="M0 0V-62M0 -22H-16V-42M0 -32H15V-50"/></g>`;

/** A flatbed tow truck with its beacon on, side on, facing right. */
const TRUCK = `<g transform="translate(118 470)">
  <ellipse class="a-shade" cx="180" cy="94" rx="206" ry="10"/>
  <path class="a-frame" d="M-14 58H336V74H-14z"/>
  <path class="a-boom" d="M40 56 L4 -22 L18 -28 L84 56z"/>
  <path class="a-cable" d="M8 -24 V20"/><path class="a-hook" d="M8 20 v8 a7 7 0 1 1 -7 7"/>
  <path class="a-bed" d="M14 26H212V60H14z"/><path class="a-stripe" d="M14 46H212V58H14z"/>
  <path class="a-cab" d="M212 62V-34 Q212 -44 222 -44 H278 Q288 -44 292 -34 L308 6 L338 14 Q346 16 346 26 V62z"/>
  <path class="a-glass" d="M246 -30 H274 Q279 -30 281 -25 L293 5 H246z"/>
  <path class="a-line" d="M238 -44V62M246 18h12"/>
  <path class="a-door" d="M212 30H346V38H212z"/>
  <path class="a-beacon" d="M232 -56h22v12h-22z"/>
  <path class="a-light" d="M338 24h10v12h-10z"/><path class="a-frame" d="M334 58h20v14h-20z"/>
  <g class="a-wheel"><circle cx="66" cy="74" r="24"/><circle cx="122" cy="74" r="24"/><circle cx="294" cy="74" r="24"/></g>
  <g class="a-hub"><circle cx="66" cy="74" r="10"/><circle cx="122" cy="74" r="10"/><circle cx="294" cy="74" r="10"/></g>
</g>`;

/** The view out of the yard: sun, mesas, power lines and a truck on Route 68. */
export const SCENE = `<svg class="scene" viewBox="0 0 600 640" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
  <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop class="a-sky1" offset="0"/><stop class="a-sky2" offset="1"/></linearGradient></defs>
  <rect width="600" height="640" fill="url(#sky)"/>
  <circle class="a-halo" cx="404" cy="172" r="104"/><circle class="a-sun" cx="404" cy="172" r="66"/>
  <g class="a-plane" transform="translate(262 84) rotate(-8)"><path d="M-46 0 Q-40 -8 -20 -8 H28 Q44 -7 50 0 Q44 6 28 7 H-26 Q-40 6 -46 0zM-44 -2 L-56 -22 H-44 L-30 -6zM-6 0 L-26 22 H-14 L18 1z"/></g>
  <path class="a-far" d="${FAR}"/><path class="a-near" d="${NEAR}"/>
  <path class="a-ground" d="M0 330 Q150 316 300 326 T600 322 V640 H0z"/>
  <g class="a-poles"><path d="M46 372V232M30 246H62M196 346V270M187 278H205M280 334V288M274 293H286"/><path class="wire" d="M32 246Q110 292 188 278M60 246Q130 284 204 278M188 278Q232 300 275 293"/></g>
  ${cactus(520, 420, 1.1)}${cactus(450, 372, 0.6)}${cactus(96, 430, 0.8)}
  <path class="a-road" d="M0 500 H600 V640 H0z"/><path class="a-edge" d="M0 508H600"/><path class="a-dash" d="M-10 606H620"/>
  ${TRUCK}
</svg>`;

export const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <clipPath id="c"><circle cx="32" cy="32" r="30"/></clipPath>
  <circle cx="32" cy="32" r="32" fill="#f2b01e"/>
  <g clip-path="url(#c)"><rect width="64" height="64" fill="#3c4a30"/><circle cx="42" cy="24" r="10" fill="#f2b01e"/>
  <path d="M0 40V34H8L11 24H24L27 33H38L41 29H54L57 36H64V64H0z" fill="#a8431f"/>
  <path d="M27 40H37L58 64H6z" fill="#23282a"/><path d="M32 42v4M32 49v5M32 57v7" stroke="#fbf3e2" stroke-width="2.6"/></g></svg>`;

export const STAMP = `<svg class="stamp" viewBox="0 0 140 140" aria-hidden="true">
  <defs><path id="ring" d="M70 70 m-51 0 a51 51 0 1 1 102 0 a51 51 0 1 1 -102 0"/></defs>
  <circle class="s-disc" cx="70" cy="70" r="68"/><circle class="s-ring" cx="70" cy="70" r="40"/>
  <text><textPath href="#ring" textLength="312">TRUCKING · TOWING · AIR · </textPath></text>
  <g transform="translate(43 42) scale(2.25)"><path class="s-truck" d="${PATHS.trucking}"/></g></svg>`;

export const MESAS = `<svg class="foot-mesas" viewBox="0 0 1200 80" preserveAspectRatio="none" aria-hidden="true">
  <path class="m-back" d="M0 80V56H90L108 22H250L268 50H420L520 58H640L658 12H700L708 4H850L860 14H880L900 54H1200V80z"/>
  <path class="m-front" d="M0 80V66H180L300 60H420L436 36H560L574 62H820L960 68L980 40H1090L1106 62H1200V80z"/></svg>`;
