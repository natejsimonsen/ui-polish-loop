// Drives headless agent-browser for capture.sh, which documents the flags and
// passes them in CAP_* variables.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const e = process.env;
const touch = e.CAP_TOUCH === '1';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-polish-'));

// Our own sessions, so a browser someone else has open is never touched.
const SESSION = `ui-polish-${process.pid}`;
const SHEET = `${SESSION}-sheet`;
const opened = new Set();

function ab(args, { session = SESSION, input, launch = [] } = {}) {
  const r = spawnSync('agent-browser', ['--session', session, '--json', ...launch, ...args], {
    input, encoding: 'utf8', maxBuffer: 1 << 28, env: { ...e, TZ: 'UTC', AGENT_BROWSER_NO_VERSION_CHECK: '1' },
  });
  if (r.error) throw r.error;
  let reply;
  try { reply = JSON.parse(r.stdout); } catch { throw new Error(`agent-browser ${args[0]}: ${r.stderr || r.stdout}`); }
  if (!reply.success) throw new Error(`agent-browser ${args.join(' ')}: ${reply.error}`);
  return reply.data;
}

// Run a function in the page and return its result.
const inPage = (fn, arg) => ab(['eval', '--stdin'], { input: `(${fn})(${JSON.stringify(arg ?? null)})` }).result;

const HEADLESS = ['--headed', 'false', '--idle-timeout', '10m'];

function launch() {
  const init = path.join(tmp, 'init.js');
  fs.writeFileSync(init, `(${PREPARE})(${JSON.stringify({ now: Date.parse(e.CAP_FREEZE), css: KILL_MOTION })});`);
  // The scale is a launch flag as well as a viewport setting: with only the setting, agent-browser 0.45.1 hangs on
  // clicks when a page loads while it records video.
  const args = ['--lang=en-US', `--force-device-scale-factor=${e.CAP_SCALE}`];
  // Phones and tablets have no mouse: turn hover media off, so (hover: hover) styles stay off.
  if (touch) args.push('--touch-events=enabled', '--blink-settings=primaryHoverType=1,availableHoverTypes=1,primaryPointerType=2,availablePointerTypes=2');
  const flags = [...HEADLESS, '--init-script', init, '--args', args.join('\n')];
  if (e.CAP_AUTH) flags.push('--state', path.resolve(e.CAP_AUTH));
  opened.add(SESSION);
  ab(['open', 'about:blank'], { launch: flags });
  ab(['set', 'viewport', e.CAP_W, e.CAP_H, e.CAP_SCALE]);
  ab(['set', 'media', e.CAP_SCHEME, 'reduced-motion']);
}

const KILL_MOTION = `
  *, *::before, *::after {
    animation-duration: 0s !important; animation-delay: 0s !important;
    transition-duration: 0s !important; transition-delay: 0s !important;
    caret-color: transparent !important; scroll-behavior: auto !important;
  }`;

// Runs in every page before its own scripts.
const PREPARE = ({ now, css }) => {
  // Only the date is fixed. Timers keep running.
  const Real = Date;
  window.Date = new Proxy(Real, {
    construct: (target, args, self) => Reflect.construct(target, args.length ? args : [now], self),
    apply: () => new Real(now).toString(),
    get: (target, key) => (key === 'now' ? () => now : Reflect.get(target, key)),
  });
  Real.prototype.constructor = window.Date;
  // Seeded, not constant: the same numbers every round, but still different from
  // each other, so apps that make random ids don't get duplicates.
  let seed = 42;
  Math.random = () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  document.addEventListener('DOMContentLoaded', () => {
    const s = document.createElement('style'); s.textContent = css; document.head.appendChild(s);
  });
};

function settle() {
  // A page that polls never goes quiet: take the picture anyway.
  try { ab(['wait', '--load', 'networkidle', '--timeout', '10000']); } catch {}
  inPage(async () => {
    await document.fonts?.ready;
    // Animations started from JavaScript ignore the CSS above.
    for (const a of document.getAnimations()) { try { a.finish(); } catch { a.cancel(); } }
  });
}

const tokens = e.CAP_TOKENS ? JSON.parse(fs.readFileSync(e.CAP_TOKENS, 'utf8')) : null;
// WCAG 2.2: 24px minimum (AA) everywhere; 44px on touch-sized viewports.
const minTarget = +e.CAP_W < 768 ? 44 : 24;

const INTERACTIVE = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=switch],[role=tab],[role=menuitem],[tabindex]:not([tabindex="-1"])';

// Measured checks, so raters do not have to estimate pixels from images.
const audit = () => {
  // Page-side helpers shared by the evaluate calls below, removed at the end.
  inPage(() => {
    window.__uipl = {
      // Short CSS-ish path for an element, used in audit output.
      sel: el => {
        const parts = [];
        for (let n = el; n && n.nodeType === 1 && n !== document.body && parts.length < 4; n = n.parentElement) {
          if (n.id) { parts.unshift('#' + CSS.escape(n.id)); break; }
          let p = n.tagName.toLowerCase() + [...n.classList].slice(0, 2).map(c => '.' + CSS.escape(c)).join('');
          const same = n.parentElement ? [...n.parentElement.children].filter(c => c.tagName === n.tagName) : [];
          if (same.length > 1) p += ':nth-of-type(' + (same.indexOf(n) + 1) + ')';
          parts.unshift(p);
        }
        return parts.join(' > ');
      },
      // Everything a focus indicator could change.
      key: el => {
        const s = getComputedStyle(el);
        return [s.outlineStyle, s.outlineWidth, s.outlineColor, s.boxShadow, s.borderColor, s.backgroundColor, s.color, s.textDecorationLine, s.transform, s.top, s.left, s.clipPath].join('|');
      },
    };
  });
  const found = inPage(({ tokens, minTarget, INTERACTIVE }) => {
    const sel = window.__uipl.sel;
    const visible = el => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      const s = getComputedStyle(el);
      return s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity !== 0;
    };
    const hasOwnText = el => [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
    const PROPS = {
      spacing: ['marginTop', 'marginRight', 'marginBottom', 'marginLeft', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'rowGap', 'columnGap'],
      type: ['fontSize'],
      radius: ['borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius'],
    };
    const values = { spacing: {}, type: {}, radius: {} };
    const off = new Map();
    for (const el of document.querySelectorAll('body *')) {
      if (!visible(el)) continue;
      const s = getComputedStyle(el);
      for (const [group, props] of Object.entries(PROPS)) {
        if (group === 'type' && !hasOwnText(el)) continue;
        for (const p of props) {
          const raw = s[p];
          if (!/^-?[\d.]+px$/.test(raw)) continue;
          const px = Math.abs(parseFloat(raw));
          if (px === 0) continue;
          const v = `${+px.toFixed(2)}px`;
          values[group][v] = (values[group][v] ?? 0) + 1;
          const scale = tokens?.[group];
          if (!scale || (group === 'radius' && px >= 999) || scale.some(t => Math.abs(t - px) < 0.5)) continue;
          const key = `${group}|${v}`;
          const o = off.get(key) ?? { property: group, value: v, count: 0, samples: [] };
          o.count++;
          if (o.samples.length < 3) o.samples.push(`${sel(el)} (${p})`);
          off.set(key, o);
        }
      }
    }
    const top = obj => Object.fromEntries(Object.entries(obj).sort((a, b) => b[1] - a[1]).slice(0, 12));

    const small = [];
    for (const el of document.querySelectorAll(INTERACTIVE)) {
      if (!visible(el) || el.disabled) continue;
      const s = getComputedStyle(el);
      // Links inside running text are exempt from target size.
      if (el.tagName === 'A' && s.display === 'inline' && (el.parentElement?.textContent.trim().length ?? 0) > el.textContent.trim().length + 1) continue;
      const r = el.getBoundingClientRect();
      if (r.width < minTarget || r.height < minTarget) {
        small.push({ selector: sel(el), width: Math.round(r.width), height: Math.round(r.height) });
      }
    }
    return { off_scale: [...off.values()].sort((a, b) => b.count - a.count), values: { spacing: top(values.spacing), type: top(values.type), radius: top(values.radius) }, small_targets: small.slice(0, 30) };
  }, { tokens, minTarget, INTERACTIVE });

  // Keyboard focus: Tab through the page and flag elements whose focused
  // style matches their unfocused style. Focus and scroll are restored after.
  const count = inPage(INTERACTIVE => {
    const u = window.__uipl;
    Object.assign(u, { prev: document.activeElement, scroll: [scrollX, scrollY], base: new Map() });
    document.activeElement?.blur?.();
    const els = [...document.querySelectorAll(INTERACTIVE)];
    for (const el of els) u.base.set(el, u.key(el));
    return els.length;
  }, INTERACTIVE);
  const noFocus = [];
  const seen = new Set();
  for (let i = 0; i < Math.min(count, 40); i++) {
    ab(['press', 'Tab']);
    const r = inPage(() => {
      const u = window.__uipl, el = document.activeElement;
      if (!el || el === document.body) return null;
      return { selector: u.sel(el), same: u.base.has(el) && u.key(el) === u.base.get(el) };
    });
    if (!r || seen.has(r.selector)) break;
    seen.add(r.selector);
    if (r.same) noFocus.push(r.selector);
  }
  inPage(() => {
    const u = window.__uipl;
    document.activeElement?.blur?.();
    u.prev?.focus?.({ preventScroll: true });
    scrollTo(u.scroll[0], u.scroll[1]);
    delete window.__uipl;
  });
  return { min_target: minTarget, ...found, no_focus_indicator: noFocus };
};

function shot(file) {
  settle();
  ab(['screenshot', ...(e.CAP_FULL === '1' ? ['--full'] : []), path.resolve(file)]);
  if (e.CAP_AXE === '1') {
    // Only what triage needs: the full axe report is mostly HTML snippets.
    const slim = ab(['a11y']).violations.map(v => ({
      id: v.id, impact: v.impact, help: v.help, count: v.nodes.length,
      targets: v.nodes.slice(0, 5).map(n => [n.target].flat(Infinity).join(' ')),
    }));
    fs.writeFileSync(file.replace(/\.png$/, '.axe.json'), JSON.stringify(slim, null, 2));
  }
  if (e.CAP_AUDIT === '1') fs.writeFileSync(file.replace(/\.png$/, '.audit.json'), JSON.stringify(audit(), null, 2));
  console.log(file);
}

// One image with default, hover, and focus crops of every matching element,
// instead of one full screenshot per element per state.
function states(s, file) {
  settle();
  const pad = 8;
  const count = inPage(({ selector, max }) => {
    // An earlier step may have left something focused: its ring would show in the default crop.
    document.activeElement?.blur?.();
    window.__uiplEls = [...document.querySelectorAll(selector)].slice(0, max)
      .filter(el => el.checkVisibility({ visibilityProperty: true }) && el.getBoundingClientRect().width);
    return window.__uiplEls.length;
  }, { selector: s.selector, max: s.max ?? 8 });
  const box = i => inPage(i => {
    const b = window.__uiplEls[i].getBoundingClientRect();
    return { x: b.x, y: b.y, width: b.width, height: b.height };
  }, i);
  const rows = [];
  for (let i = 0; i < count; i++) {
    const label = inPage(i => {
      const el = window.__uiplEls[i];
      el.scrollIntoView({ block: 'center', inline: 'center' });
      return (el.innerText ?? '').trim().slice(0, 40) || el.getAttribute('aria-label') || '';
    }, i);
    // A picture of the viewport per state; the sheet shows only the part around the element.
    const crop = state => {
      const b = box(i), png = path.join(tmp, `${i}-${state}.png`);
      ab(['screenshot', png]);
      const x = Math.max(0, b.x - pad), y = Math.max(0, b.y - pad);
      return { src: pathToFileURL(png).href, x, y, width: Math.min(b.width + 2 * pad, +e.CAP_W - x), height: Math.min(b.height + 2 * pad, +e.CAP_H - y) };
    };
    ab(['mouse', 'move', '0', '0']);
    const base = crop('default');
    const b = box(i);
    ab(['mouse', 'move', String(b.x + b.width / 2), String(b.y + b.height / 2)]);
    const hover = crop('hover');
    ab(['mouse', 'move', '0', '0']);
    // A key press first, so the browser treats the focus as keyboard focus
    // and :focus-visible styles apply.
    ab(['press', 'Shift']);
    inPage(i => window.__uiplEls[i].focus(), i);
    const focus = crop('focus');
    inPage(i => window.__uiplEls[i].blur(), i);
    rows.push({ label: `${i + 1}. ${label}`, cells: [base, hover, focus] });
  }
  inPage(() => { delete window.__uiplEls; });
  const esc = t => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const cell = c => `<td><div style="width:${c.width}px;height:${c.height}px"><img src="${c.src}" style="width:${e.CAP_W}px;left:${-c.x}px;top:${-c.y}px"></div></td>`;
  const html = path.join(tmp, 'sheet.html');
  fs.writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>
    body{margin:16px;font:12px system-ui,sans-serif;background:#fff;color:#111}
    table{border-collapse:separate;border-spacing:12px}td,th{vertical-align:top;text-align:left}
    td div{position:relative;overflow:hidden;outline:1px dashed #999}img{position:absolute;max-width:none}</style>
    <p>${esc(s.selector)}</p><table><tr><th></th><th>default</th><th>hover</th><th>focus</th></tr>
    ${rows.map(r => `<tr><th>${esc(r.label)}</th>${r.cells.map(cell).join('')}</tr>`).join('')}</table>`);
  // In its own browser, so the page being captured keeps its viewport and state.
  opened.add(SHEET);
  ab(['open', pathToFileURL(html).href], { session: SHEET, launch: HEADLESS });
  ab(['set', 'viewport', '1200', '800', e.CAP_SCALE], { session: SHEET });
  ab(['screenshot', '--full', path.resolve(file)], { session: SHEET });
  console.log(file);
}

function runSteps() {
  const steps = JSON.parse(fs.readFileSync(e.CAP_STEPS, 'utf8'));
  const tag = `${e.CAP_W}x${e.CAP_H}-${e.CAP_SCHEME}`;
  const out = name => path.join(e.CAP_OUT_DIR, `${name}-${tag}`);
  if (e.CAP_VIDEO === '1') ab(['record', 'start', path.resolve(`${out(path.basename(e.CAP_STEPS, '.json'))}.webm`)]);
  const on = (s, ...args) => { ab(['wait', s.selector]); ab(args); };
  for (const s of steps) {
    switch (s.action) {
      case 'goto':   ab(['open', s.url]); break;
      case 'click':  on(s, 'click', s.selector); break;
      case 'fill':   on(s, 'fill', s.selector, s.value); break;
      case 'select': on(s, 'select', s.selector, s.value); break;
      case 'hover':  on(s, 'hover', s.selector); break;
      case 'focus':  on(s, 'focus', s.selector); break;
      case 'press':  ab(['press', s.key]); break;
      case 'scroll': ab(['mouse', 'wheel', String(s.dy ?? 600)]); break;
      case 'wait':   ab(['wait', s.selector ?? String(s.ms ?? 500)]); break;
      case 'shot':   shot(`${out(s.name)}.png`); break;
      case 'states': states(s, `${out(s.name)}.png`); break;
      default: throw new Error(`unknown step action: ${s.action}`);
    }
  }
  if (e.CAP_VIDEO === '1') ab(['record', 'stop']);
}

function cleanUp() {
  for (const session of opened) { try { ab(['close'], { session }); } catch (err) { console.error(`could not close ${session}: ${err.message}`); } }
  opened.clear();
  fs.rmSync(tmp, { recursive: true, force: true });
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { cleanUp(); process.exit(1); });

try {
  launch();
  if (e.CAP_URL) { ab(['open', e.CAP_URL]); shot(e.CAP_OUT); } else runSteps();
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  cleanUp();
}
