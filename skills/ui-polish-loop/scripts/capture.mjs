// Drives headless Playwright for capture.sh, which documents the flags and
// passes them in CAP_* variables.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

// Playwright belongs to the app being captured, so look for it from the current
// directory (then NODE_PATH), not from where this skill is installed.
const require = createRequire(path.join(process.cwd(), 'capture.js'));
const { chromium } = require('playwright');
const e = process.env;

const KILL_MOTION = `
  *, *::before, *::after {
    animation-duration: 0s !important; animation-delay: 0s !important;
    transition-duration: 0s !important; transition-delay: 0s !important;
    caret-color: transparent !important; scroll-behavior: auto !important;
  }`;

(async () => {
  // Bundled chromium first; fall back to an installed Chrome/Edge when the
  // revision is missing so a stale `npx playwright install` does not block a run.
  const launch = async () => {
    try { return await chromium.launch({ headless: true }); }
    catch (err) {
      if (!/Executable doesn't exist/.test(String(err))) throw err;
      for (const channel of ['chrome', 'msedge', 'chromium']) {
        try { const b = await chromium.launch({ headless: true, channel }); console.error(`capture: bundled chromium missing, using ${channel}`); return b; }
        catch {}
      }
      throw new Error('no browser available. run: npx playwright install chromium');
    }
  };
  const browser = await launch();
  const ctxOpts = {
    viewport: { width: +e.CAP_W, height: +e.CAP_H },
    deviceScaleFactor: +e.CAP_SCALE,
    colorScheme: e.CAP_SCHEME,
    reducedMotion: 'reduce',
    locale: 'en-US',
    timezoneId: 'UTC',
  };
  if (e.CAP_AUTH) ctxOpts.storageState = e.CAP_AUTH;
  if (e.CAP_VIDEO === '1') ctxOpts.recordVideo = { dir: e.CAP_OUT_DIR, size: { width: +e.CAP_W, height: +e.CAP_H } };
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  // setFixedTime, not install: an installed clock starts at that time and keeps running.
  await page.clock.setFixedTime(new Date(e.CAP_FREEZE));
  // Seeded, not constant: the same numbers every round, but still different from
  // each other, so apps that make random ids don't get duplicates.
  await page.addInitScript(() => {
    let seed = 42;
    Math.random = () => {
      seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  });
  await ctx.addInitScript(css => {
    document.addEventListener('DOMContentLoaded', () => {
      const s = document.createElement('style'); s.textContent = css; document.head.appendChild(s);
    });
  }, KILL_MOTION);

  let axe = null;
  if (e.CAP_AXE === '1') {
    try { axe = require('@axe-core/playwright').default; } catch { console.error('axe: @axe-core/playwright not installed, skipping'); }
  }

  const settle = async () => {
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.evaluate(() => document.fonts && document.fonts.ready).catch(() => {});
  };

  const tokens = e.CAP_TOKENS ? JSON.parse(fs.readFileSync(e.CAP_TOKENS, 'utf8')) : null;
  // WCAG 2.2: 24px minimum (AA) everywhere; 44px on touch-sized viewports.
  const minTarget = +e.CAP_W < 768 ? 44 : 24;

  const INTERACTIVE = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=switch],[role=tab],[role=menuitem],[tabindex]:not([tabindex="-1"])';

  // Measured checks, so raters do not have to estimate pixels from images.
  const audit = async () => {
    // Page-side helpers shared by the evaluate calls below, removed at the end.
    await page.evaluate(() => {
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
    const found = await page.evaluate(({ tokens, minTarget, INTERACTIVE }) => {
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
    const count = await page.evaluate(INTERACTIVE => {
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
      await page.keyboard.press('Tab');
      const r = await page.evaluate(() => {
        const u = window.__uipl, el = document.activeElement;
        if (!el || el === document.body) return null;
        return { selector: u.sel(el), same: u.base.has(el) && u.key(el) === u.base.get(el) };
      });
      if (!r || seen.has(r.selector)) break;
      seen.add(r.selector);
      if (r.same) noFocus.push(r.selector);
    }
    await page.evaluate(() => {
      const u = window.__uipl;
      document.activeElement?.blur?.();
      u.prev?.focus?.({ preventScroll: true });
      scrollTo(u.scroll[0], u.scroll[1]);
      delete window.__uipl;
    });
    return { min_target: minTarget, ...found, no_focus_indicator: noFocus };
  };

  const shot = async (file) => {
    await settle();
    await page.screenshot({ path: file, fullPage: e.CAP_FULL === '1', animations: 'disabled' });
    if (axe) {
      // Only what triage needs: the full axe report is mostly HTML snippets.
      const r = await new axe({ page }).analyze();
      const slim = r.violations.map(v => ({
        id: v.id, impact: v.impact, help: v.help, count: v.nodes.length,
        targets: v.nodes.slice(0, 5).map(n => [].concat(n.target).join(' ')),
      }));
      fs.writeFileSync(file.replace(/\.png$/, '.axe.json'), JSON.stringify(slim, null, 2));
    }
    if (e.CAP_AUDIT === '1') {
      fs.writeFileSync(file.replace(/\.png$/, '.audit.json'), JSON.stringify(await audit(), null, 2));
    }
    console.log(file);
  };

  // One image with default, hover, and focus crops of every matching element,
  // instead of one full screenshot per element per state.
  const states = async (s, file) => {
    await settle();
    const loc = page.locator(s.selector);
    const n = Math.min(await loc.count(), s.max ?? 8);
    const pad = 8;
    const rows = [];
    for (let i = 0; i < n; i++) {
      const el = loc.nth(i);
      if (!(await el.isVisible())) continue;
      await el.scrollIntoViewIfNeeded();
      const crop = async () => {
        const b = await el.boundingBox();
        if (!b) return null;
        const x = Math.max(0, b.x - pad), y = Math.max(0, b.y - pad);
        const clip = { x, y, width: Math.min(b.width + 2 * pad, +e.CAP_W - x), height: Math.min(b.height + 2 * pad, +e.CAP_H - y) };
        const png = await page.screenshot({ clip, animations: 'disabled' });
        return { src: `data:image/png;base64,${png.toString('base64')}`, width: clip.width };
      };
      await page.mouse.move(0, 0);
      const base = await crop();
      await el.hover();
      const hover = await crop();
      await page.mouse.move(0, 0);
      // A key press first, so the browser treats the focus as keyboard focus
      // and :focus-visible styles apply.
      await page.keyboard.press('Shift');
      await el.focus();
      const focus = await crop();
      await el.evaluate(node => node.blur());
      const label = (await el.innerText().catch(() => '')).trim().slice(0, 40) || (await el.getAttribute('aria-label')) || '';
      rows.push({ label: `${i + 1}. ${label}`, cells: [base, hover, focus] });
    }
    const esc = t => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const cell = c => (c ? `<td><img src="${c.src}" style="width:${c.width}px"></td>` : '<td>-</td>');
    const html = `<!doctype html><style>
      body{margin:16px;font:12px system-ui,sans-serif;background:#fff;color:#111}
      table{border-collapse:separate;border-spacing:12px}td,th{vertical-align:top;text-align:left}
      img{display:block;outline:1px dashed #999}</style>
      <p>${esc(s.selector)}</p><table><tr><th></th><th>default</th><th>hover</th><th>focus</th></tr>
      ${rows.map(r => `<tr><th>${esc(r.label)}</th>${r.cells.map(cell).join('')}</tr>`).join('')}</table>`;
    const sheet = await browser.newPage({ deviceScaleFactor: +e.CAP_SCALE, viewport: { width: 1200, height: 800 } });
    await sheet.setContent(html);
    await sheet.screenshot({ path: file, fullPage: true });
    await sheet.close();
    console.log(file);
  };

  if (e.CAP_URL) {
    await page.goto(e.CAP_URL);
    await shot(e.CAP_OUT);
  } else {
    const steps = JSON.parse(fs.readFileSync(e.CAP_STEPS, 'utf8'));
    const tag = `${e.CAP_W}x${e.CAP_H}-${e.CAP_SCHEME}`;
    for (const s of steps) {
      switch (s.action) {
        case 'goto':   await page.goto(s.url); break;
        case 'click':  await page.locator(s.selector).first().click(); break;
        case 'fill':   await page.locator(s.selector).first().fill(s.value); break;
        case 'select': await page.locator(s.selector).first().selectOption(s.value); break;
        case 'hover':  await page.locator(s.selector).first().hover(); break;
        case 'focus':  await page.locator(s.selector).first().focus(); break;
        case 'press':  await page.keyboard.press(s.key); break;
        case 'scroll': await page.mouse.wheel(0, s.dy ?? 600); break;
        case 'wait':   s.selector ? await page.locator(s.selector).first().waitFor() : await page.waitForTimeout(s.ms ?? 500); break;
        case 'shot':   await shot(path.join(e.CAP_OUT_DIR, `${s.name}-${tag}.png`)); break;
        case 'states': await states(s, path.join(e.CAP_OUT_DIR, `${s.name}-${tag}.png`)); break;
        default: throw new Error(`unknown step action: ${s.action}`);
      }
    }
  }

  await ctx.close();
  await browser.close();
})().catch(err => { console.error(err); process.exit(1); });
