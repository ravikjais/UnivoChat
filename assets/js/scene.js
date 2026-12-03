/**
 * UnivoChat — illustrated landscapes.
 *
 * Scene.html(kind, night) returns the art for one card: sky, sun or moon,
 * mountains, and whatever the weather adds. Colours and movement are in
 * scene.css; the mountains take theirs from the reader's palette.
 *
 * Each thing that moves is a layer of its own, moved as a whole, so the browser
 * never redraws the picture: it only slides pieces of it about.
 */
const Scene = (() => {
  "use strict";

  let made = 0;

  const KINDS = ["calm", "clear", "partly", "cloudy", "fog", "rain", "storm", "snow", "cold", "wind", "hot"];
  // x, y and size. The left of a card is where its words are, so the left is sky.
  const CLOUDS = {
    partly: [[172, 24, 0.7], [262, 70, 0.78]],
    cloudy: [[176, 16, 0.95], [236, 54, 1.05], [318, 12, 1.05]],
    rain: [[168, 2, 1.1], [246, 16, 1.25], [326, -6, 1.2]],
    storm: [[160, 0, 1.2], [240, 14, 1.35], [322, -8, 1.3]],
    snow: [[184, 12, 0.95], [290, 4, 1.15]],
    wind: [[170, 18, 0.7], [276, 34, 0.75]],
  };

  /** The same scatter every time, so a redraw does not shuffle the snow. */
  function scatter(seed) {
    let n = seed;
    return () => {
      n = (n * 16807) % 2147483647;
      return (n - 1) / 2147483646;
    };
  }

  const layer = (cls, body, box = "0 0 400 260") =>
    `<svg class="${cls}" viewBox="${box}" preserveAspectRatio="xMidYMax slice" focusable="false">${body}</svg>`;

  const fade = (id, top, bottom, end = 1) =>
    `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:${top}"/><stop offset="1" style="stop-color:${bottom};stop-opacity:${end}"/></linearGradient>`;

  // ── The sky and what is in it ─────────────────────────────────
  function sky(p) {
    return layer("sc-sky", `<defs><linearGradient id="${p}s" x1="0" y1="0" x2=".18" y2="1">
        <stop offset="0" style="stop-color:var(--k1)"/><stop offset=".52" style="stop-color:var(--k2)"/><stop offset=".86" style="stop-color:var(--k3)"/>
      </linearGradient></defs><rect width="400" height="260" fill="url(#${p}s)"/>`);
  }

  function sun(p, cls = "") {
    return layer(`sc-sun ${cls}`, `<defs>
        <radialGradient id="${p}g"><stop offset="0" style="stop-color:var(--glow)" stop-opacity=".85"/><stop offset=".45" style="stop-color:var(--glow)" stop-opacity=".28"/><stop offset="1" style="stop-color:var(--glow)" stop-opacity="0"/></radialGradient>
        ${fade(p + "o", "var(--orb-1)", "var(--orb-2)", 0.5)}
      </defs>
      <circle cx="268" cy="118" r="128" fill="url(#${p}g)"/>
      <circle cx="268" cy="118" r="58" fill="url(#${p}o)"/>
      <path d="M222 83a58 58 0 0190-1" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="1.4" stroke-linecap="round"/>`);
  }

  function rays() {
    const spokes = Array.from({ length: 12 }, (_, i) => `<path d="M0-78V-96" transform="rotate(${i * 30})"/>`).join("");
    return layer("sc-rays", `<g transform="translate(268 118)" stroke="var(--orb-1)" stroke-opacity=".75" stroke-width="4" stroke-linecap="round">${spokes}</g>`);
  }

  function moon(p) {
    return layer("sc-sun", `<defs>
        <radialGradient id="${p}g"><stop offset="0" stop-color="#C9D8FF" stop-opacity=".5"/><stop offset="1" stop-color="#C9D8FF" stop-opacity="0"/></radialGradient>
        ${fade(p + "o", "#F4F2E6", "#B9C4DE", 0.9)}
      </defs>
      <circle cx="276" cy="88" r="104" fill="url(#${p}g)"/>
      <circle cx="276" cy="88" r="38" fill="url(#${p}o)"/>
      <g fill="#A9B5D2" fill-opacity=".42"><circle cx="264" cy="78" r="7"/><circle cx="288" cy="98" r="9"/><circle cx="285" cy="70" r="4"/></g>`);
  }

  function stars() {
    const r = scatter(7);
    const some = (n) => Array.from({ length: n }, () => `<circle cx="${(r() * 400).toFixed(1)}" cy="${(r() * 150).toFixed(1)}" r="${(0.6 + r() * 1.1).toFixed(2)}"/>`).join("");
    return layer("sc-stars", `<g fill="#fff">${some(26)}</g>`) + layer("sc-stars sc-stars-2", `<g fill="#fff">${some(20)}</g>`);
  }

  const CLOUD = '<path d="M18 46h84a20 20 0 001.6-39.9A30 30 0 0046 4a23 23 0 00-30.6 11A16 16 0 0018 46z"/>';
  function clouds(p, kind) {
    return (CLOUDS[kind] || []).map(([x, y, size], i) =>
      layer(`sc-cloud sc-cloud-${i % 3}`, `<defs>${fade(p + "c" + i, "var(--cloud-1)", "var(--cloud-2)", 0.72)}</defs>
        <g transform="translate(${x} ${y}) scale(${size})" fill="url(#${p}c${i})">${CLOUD}</g>`)).join("");
  }

  // ── The land ──────────────────────────────────────────────────
  function land(p, kind) {
    const wintry = kind === "snow" || kind === "cold";
    const back = `<defs>
        ${fade(p + "a", "var(--r1)", "var(--k3)", 0.25)}${fade(p + "b", "var(--r2)", "var(--r1)", 0.55)}${fade(p + "d", "var(--r3)", "var(--r2)", 0.95)}
        ${fade(p + "l", "var(--glow)", "var(--glow)", 0)}
        <radialGradient id="${p}h"><stop offset="0" style="stop-color:var(--mist-1)" stop-opacity=".62"/><stop offset="1" style="stop-color:var(--mist-1)" stop-opacity="0"/></radialGradient>
      </defs>
      <path d="M0 198 C22 190 44 178 66 180 L104 162 C116 156 128 160 138 168 L168 146 C182 134 198 138 208 150 L238 176 C256 172 276 158 296 160 L338 138 C352 130 366 134 378 142 L400 152 V260 H0Z" fill="url(#${p}a)"/>
      <path class="sc-lit" d="M150 186 L178 148 C186 138 200 138 208 150 L236 178 C214 188 182 192 150 186Z" fill="url(#${p}l)"/>
      <ellipse cx="190" cy="196" rx="230" ry="26" fill="url(#${p}h)"/>
      <path d="M0 226 C34 216 58 214 92 204 L132 190 C146 186 160 190 172 198 L214 210 C238 204 262 186 284 184 L326 160 C340 154 352 158 364 168 L400 186 V260 H0Z" fill="url(#${p}b)"/>
      <ellipse cx="250" cy="226" rx="220" ry="20" fill="url(#${p}h)" opacity=".8"/>
      <path d="M0 246 C40 238 84 226 120 228 S186 244 222 236 L276 212 C292 204 306 206 320 214 L360 226 C376 222 388 216 400 214 V260 H0Z" fill="url(#${p}d)"/>`;
    return layer("sc-land", back + (wintry ? caps() + pines() + snowman() : ""));
  }

  /** Snow lying on the peaks. */
  const caps = () => `<g fill="#fff" fill-opacity=".82">
      <path d="M312 168 L326 160 C340 154 352 158 364 168 L372 173 C362 172 356 178 346 173 S326 178 312 168Z"/>
      <path d="M180 142 C190 135 202 140 208 150 L220 161 C210 160 204 166 196 160 S178 162 168 152Z"/>
      <path d="M0 246 C40 238 84 226 120 228 S186 244 222 236 L276 212 C292 204 306 206 320 214 L360 226 C376 222 388 216 400 214 V224 C380 226 366 238 340 232 S292 218 262 228 S176 252 120 240 S40 250 0 256Z"/>
    </g>`;

  const pine = (x, y, s) => `<g transform="translate(${x} ${y}) scale(${s})">
      <path d="M-2 0h4v8h-4z" fill="#5B4A44"/>
      <path d="M0-44 L14-20 H7 L18 0 H-18 L-7-20 H-14Z" fill="var(--pine)"/>
      <path d="M0-44 L7-32 C3-30 1-34-2-31 S-6-33-7-32Z M-11-18 C-5-21 0-15 5-19 S12-17 13-20 L7-20 H-7Z M-18 0 C-10-5-3 1 4-3 S13-1 18 0Z" fill="#fff" fill-opacity=".9"/>
    </g>`;
  const pines = () => pine(36, 236, 0.95) + pine(64, 233, 0.66) + pine(350, 221, 0.6) + pine(184, 238, 0.5);

  const snowman = () => `<g class="sc-snowman" transform="translate(248 218)">
      <ellipse cx="0" cy="25" rx="30" ry="5" fill="var(--r2)" fill-opacity=".45"/>
      <g stroke="#6B5045" stroke-width="2.4" stroke-linecap="round" fill="none"><path d="M-13-9 L-30-20 M-25-17 L-27-25 M-24-16 L-32-14"/><path d="M13-9 L30-24 M25-20 L25-28 M26-20 L34-20"/></g>
      <g stroke="#C3D2E6" stroke-width=".8"><circle cx="0" cy="8" r="19" fill="#fff"/><circle cx="0" cy="-16" r="14" fill="#fff"/><circle cx="0" cy="-37" r="11" fill="#fff"/></g>
      <path d="M8 8a19 19 0 01-10 18A19 19 0 0019 8z M6-16a14 14 0 01-7 13A14 14 0 0014-16z" fill="#DCE7F4"/>
      <path d="M-11-28 C-4-24 5-24 11-28 L12-23 C5-19-5-19-12-23Z M5-23 L11-8 L4-7 L1-21Z" fill="#D0567A"/>
      <path d="M1-8h6" stroke="#fff" stroke-opacity=".5" stroke-width="1.2" transform="translate(2 -3)"/>
      <path d="M-14-45h28v3h-28z M-9-61h18v16h-18z" fill="#2B3350"/><path d="M-9-50h18v4h-18z" fill="#D0567A"/>
      <g fill="#2B3350"><circle cx="-4" cy="-39" r="1.5"/><circle cx="4" cy="-39" r="1.5"/><circle cx="0" cy="-17" r="1.7"/><circle cx="0" cy="-10" r="1.7"/><circle cx="0" cy="6" r="1.8"/></g>
      <path d="M0-36 L12-33.5 L0-32.5Z" fill="#F08A3C"/>
      <path d="M-4-31 C-2-29 2-29 4-31" fill="none" stroke="#2B3350" stroke-width="1" stroke-linecap="round"/>
    </g>`;

  // ── What falls, blows or drifts ───────────────────────────────
  /** Two copies, one above the other: when one has fallen past, the other is in its place. */
  function falling(cls, draw, count, seed) {
    const r = scatter(seed);
    const one = Array.from({ length: count }, () => draw(r)).join("");
    return `<div class="sc-fall ${cls}">${layer("sc-fall-in", `<g>${one}</g><g transform="translate(0 260)">${one}</g>`, "0 0 400 520")}</div>`;
  }
  const drop = (len) => (r) => {
    const x = (r() * 400).toFixed(1);
    const y = r() * 250;
    return `<path d="M${x} ${y.toFixed(1)}v${len}"/>`;
  };
  const flake = (size) => (r) => `<circle cx="${(r() * 400).toFixed(1)}" cy="${(r() * 258).toFixed(1)}" r="${(size * (0.6 + r() * 0.6)).toFixed(2)}"/>`;

  const rain = () => falling("sc-rain sc-rain-far", drop(11), 34, 11) + falling("sc-rain", drop(17), 26, 23);
  const snow = () => falling("sc-snow sc-snow-far", flake(1.3), 40, 31) + falling("sc-snow sc-snow-mid", flake(2.1), 26, 41) + falling("sc-snow", flake(3.1), 13, 53);

  const bolt = () => `<div class="sc-flash"></div>${layer("sc-bolt", '<path d="M300 52 L276 104 L294 104 L272 156 L322 92 L302 92 L318 52Z" fill="#FFE9A8"/>')}`;

  const fog = () => '<div class="sc-fog sc-fog-1"></div><div class="sc-fog sc-fog-2"></div><div class="sc-fog sc-fog-3"></div>';

  function wind() {
    const tree = (x, y, s) => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M0 0 C1-14 0-24 2-38" stroke="#6A5449" stroke-width="3.4" fill="none" stroke-linecap="round"/>
      <path d="M2-70 C18-70 26-56 22-44 C20-34 8-30 0-32 C-14-32-20-42-16-54 C-14-64-8-70 2-70Z" fill="var(--pine)"/><path d="M6-64 C16-62 20-52 17-44" stroke="#fff" stroke-opacity=".25" stroke-width="2" fill="none"/></g>`;
    const gust = (d, i) => `<path class="sc-gust sc-gust-${i}" d="${d}" pathLength="100"/>`;
    const leaf = (i) => `<div class="sc-leaf sc-leaf-${i}"><svg viewBox="0 0 20 12" focusable="false"><path d="M0 6 C5-1 14-1 20 6 C14 13 5 13 0 6Z"/><path d="M2 6h15" stroke="#fff" stroke-opacity=".4" fill="none"/></svg></div>`;
    return layer("sc-trees", tree(318, 224, 0.95)) + layer("sc-trees sc-trees-2", tree(352, 230, 0.7) + tree(52, 238, 0.62)) +
      layer("sc-gusts", gust("M168 80 C196 78 216 86 246 80 C284 74 290 44 264 42 C248 42 246 60 260 62", 1) +
        gust("M184 130 C224 122 258 138 306 126 C350 118 354 92 330 92 C316 92 316 108 328 110", 2) +
        gust("M172 172 C206 166 232 180 270 172 C298 166 300 148 284 146", 3)) +
      [1, 2, 3, 4].map(leaf).join("");
  }

  const heat = () => layer("sc-heat", '<g fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="2.4" stroke-linecap="round"><path d="M60 190 q8-8 0-16 t0-16"/><path d="M110 204 q8-8 0-16 t0-16"/><path d="M196 200 q8-8 0-16 t0-16"/><path d="M344 194 q8-8 0-16 t0-16"/></g>');

  // ── Put together ──────────────────────────────────────────────
  function html(kind, night = false) {
    const k = KINDS.includes(kind) ? kind : "calm";
    const p = "sc" + ++made + "-";
    const open = ["calm", "clear", "partly", "wind", "hot", "cold"].includes(k);

    return `<div class="scene scene-${k}${night ? " is-night" : ""}" aria-hidden="true">` +
      sky(p) +
      (night ? (open ? stars() + moon(p) : "") : open ? (k === "hot" ? rays() : "") + sun(p, k === "hot" ? "is-big" : "") : "") +
      clouds(p, k) +
      (k === "storm" ? bolt() : "") +
      land(p, k) +
      (k === "rain" || k === "storm" ? rain() : "") +
      (k === "snow" || k === "cold" ? snow() : "") +
      (k === "fog" ? fog() : "") +
      (k === "wind" ? wind() : "") +
      (k === "hot" ? heat() : "") +
      '<i class="sc-grain"></i></div>';
  }

  return { html, kinds: KINDS };
})();
