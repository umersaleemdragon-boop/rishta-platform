#!/usr/bin/env node
// Builds the public website (plain HTML, readable by Google) into the web
// app's output folder:
//   node apps/site/build.mjs apps/app/dist
// - the app's single-page shell (index.html from `expo export`) moves to app.html
// - public pages are written as /index.html, /about.html, ... (served as /about)
// - _redirects sends app addresses (/sign-in, /matches, /admin/...) to the app shell
// - sitemap.xml, robots.txt and 404.html are generated
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync, copyFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
const out = process.argv[2];
if (!out || !existsSync(out)) { console.error('usage: node build.mjs <expo dist folder>'); process.exit(1); }

const SITE = 'https://zaujyn.com';
const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL || 'https://ujvuldyxyqfcgluiiqxq.supabase.co';
const SUPABASE_KEY = process.env.EXPO_PUBLIC_SUPABASE_KEY || 'sb_publishable_SZES06y3y9F3XHqLn7HPZA_YLvQk94J';
const UPDATED = '3 December 2026';

// ------------------------------------------------------------------ icons --
const I = (d, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${d}</svg>`;
const ICONS = {
  lock: I('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
  shield: I('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>'),
  family: I('<circle cx="8" cy="7" r="3"/><circle cx="17" cy="8" r="2.5"/><path d="M2.5 20c0-3.3 2.5-6 5.5-6s5.5 2.7 5.5 6"/><path d="M14 20c0-2.6 1.4-4.8 3.3-4.8S21 17.4 21 20"/>'),
  heart: I('<path d="M12 20s-7.5-4.6-9-9.2C2 7.5 4.2 4.5 7.4 4.5c2 0 3.5 1.1 4.6 2.7 1.1-1.6 2.6-2.7 4.6-2.7 3.2 0 5.4 3 4.4 6.3C19.5 15.4 12 20 12 20z"/>'),
  chat: I('<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1.1-4.6A8 8 0 1 1 21 12z"/><path d="M8.5 11h7M8.5 14h4"/>'),
  calendar: I('<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/><path d="M8.5 14.5l2 2 4-4"/>'),
  star: I('<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/>'),
  phone: I('<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>'),
  pin: I('<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>'),
  clock: I('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  id: I('<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2.3"/><path d="M5.8 16c.6-1.6 1.8-2.4 3.2-2.4s2.6.8 3.2 2.4M14.5 10h4M14.5 13.5h3"/>'),
  sparkle: I('<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6"/>'),
  eye: I('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  flag: I('<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>'),
  rings: I('<circle cx="9" cy="14" r="5.5"/><circle cx="15" cy="14" r="5.5"/><path d="M9.5 5.5L12 3l2.5 2.5L12 8z"/>'),
  user: I('<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/>'),
};
const WA = '<svg viewBox="0 0 32 32" aria-hidden="true"><path fill="#fff" d="M16 3.2A12.7 12.7 0 0 0 5.1 22.4L3.3 28.8l6.6-1.7A12.7 12.7 0 1 0 16 3.2zm0 23.2c-2 0-3.9-.5-5.6-1.5l-.4-.2-3.9 1 1-3.8-.3-.4A10.5 10.5 0 1 1 16 26.4zm5.8-7.9c-.3-.2-1.9-.9-2.2-1-.3-.1-.5-.2-.7.2-.2.3-.8 1-1 1.2-.2.2-.4.2-.7.1a8.6 8.6 0 0 1-4.3-3.7c-.3-.6.3-.5.9-1.7.1-.2 0-.4 0-.6l-1-2.4c-.3-.6-.5-.5-.7-.5h-.6c-.2 0-.6.1-.9.4-.3.3-1.2 1.1-1.2 2.8s1.2 3.3 1.4 3.5c.2.2 2.4 3.6 5.7 5 2.1.9 2.9 1 4 .8.6-.1 1.9-.8 2.2-1.5.3-.8.3-1.4.2-1.5-.1-.1-.3-.2-.6-.4z"/></svg>';

const LOGO = `<svg viewBox="0 0 48 48" aria-hidden="true"><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F4DC93"/><stop offset="1" stop-color="#C9982B"/></linearGradient></defs>
<circle cx="24" cy="24" r="23" fill="#7B1E3A"/><circle cx="19" cy="27" r="9" fill="none" stroke="url(#lg)" stroke-width="3"/><circle cx="29" cy="27" r="9" fill="none" stroke="url(#lg)" stroke-width="3"/>
<path d="M24 9.5l3.2 3.2L24 16l-3.2-3.3z" fill="#F4DC93"/></svg>`;

function mandala(cls) {
  let petals = '';
  for (let i = 0; i < 16; i++) petals += `<path transform="rotate(${i * 22.5} 200 200)" d="M200 30 C222 90 222 130 200 170 C178 130 178 90 200 30Z"/>`;
  let small = '';
  for (let i = 0; i < 24; i++) small += `<circle transform="rotate(${i * 15} 200 200)" cx="200" cy="12" r="6"/>`;
  let inner = '';
  for (let i = 0; i < 12; i++) inner += `<path transform="rotate(${i * 30} 200 200)" d="M200 120 C214 150 214 170 200 190 C186 170 186 150 200 120Z"/>`;
  return `<svg class="mandala ${cls}" viewBox="0 0 400 400" aria-hidden="true"><g fill="none" stroke="#F4DC93" stroke-width="2">${petals}<circle cx="200" cy="200" r="178"/><circle cx="200" cy="200" r="190"/>${inner}<circle cx="200" cy="200" r="30"/><circle cx="200" cy="200" r="12"/></g><g fill="#F4DC93">${small}</g></svg>`;
}
const DIVIDER = '<div class="divider"><svg viewBox="0 0 120 18" aria-hidden="true"><path d="M2 9h40M78 9h40" stroke="#C9982B" stroke-width="1.5"/><path d="M60 1l7 8-7 8-7-8z" fill="#EE8A1E"/><circle cx="47" cy="9" r="3" fill="#7B1E3A"/><circle cx="73" cy="9" r="3" fill="#7B1E3A"/></svg></div>';
const WAVE = '<svg class="hero-wave" viewBox="0 0 1440 48" preserveAspectRatio="none" aria-hidden="true"><path d="M0 48V22C240 2 480 2 720 20s480 22 720 0v28z" fill="#FFF9F0"/></svg>';

// ------------------------------------------------------------------ layout --
const ICON_LINKS = `<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/icon-192.png" type="image/png" sizes="192x192">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">`;
const NAV = [['how-it-works', 'How it works'], ['plans', 'Plans'], ['safety', 'Safety'], ['about', 'About us'], ['contact', 'Contact']];

const BAG = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 8h12l-1 12H7L6 8Zm3 0V6a3 3 0 0 1 6 0v2" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';

function layout({ title, description, path, nav, body, schema }) {
  const url = SITE + (path === '/' ? '/' : path);
  const navLinks = NAV.map(([p, l]) => `<a href="/${p}"${nav === p ? ' aria-current="page"' : ''}>${l}</a>`).join('');
  const guest = `<a class="btn btn-line" href="/sign-in" data-guest>Log in</a><a class="btn btn-gold" href="/sign-up" data-guest>Join free</a><a class="btn btn-gold" href="/matches" data-member hidden>Open my account</a>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${url}">
<meta name="theme-color" content="#7B1E3A">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Zaujyn">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${SITE}/og-image.jpg">
<meta name="twitter:card" content="summary_large_image">
${ICON_LINKS}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800&family=Noto+Nastaliq+Urdu:wght@500&family=Playfair+Display:wght@700;800&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/site.css?v=${BUILD}">
${schema ? `<script type="application/ld+json">${JSON.stringify(schema)}</script>` : ''}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<div class="garland" aria-hidden="true"></div>
<header class="top">
  <div class="wrap">
    <a class="brand" href="/" aria-label="Zaujyn home">${LOGO}<span><b>Zaujyn</b><span class="urdu">زوجین</span></span></a>
    <nav class="nav" aria-label="Main">${navLinks}</nav>
    <a class="shop-pill" href="/shop">${BAG}<span>Shop</span></a>
    <div class="actions">${guest}</div>
    <details class="menu">
      <summary aria-label="Open menu"><svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18" stroke="#4A0F23" stroke-width="2.2" stroke-linecap="round"/></svg></summary>
      <div class="sheet">${navLinks}<a href="/sign-in" data-guest>Log in</a><a class="btn btn-gold" href="/sign-up" data-guest>Join free</a><a class="btn btn-gold" href="/matches" data-member hidden>Open my account</a></div>
    </details>
  </div>
</header>
<main id="main">
${body}
</main>
<footer>
  <div class="wrap">
    <div class="cols">
      <div>
        <a class="brand" href="/">${LOGO}<span><b>Zaujyn</b><span class="urdu">زوجین</span></span></a>
        <p style="margin:14px 0 0;max-width:320px">A family-first rishta service from a Pakistani marriage bureau. Private by default, checked by real people.</p>
      </div>
      <div><h4>Zaujyn</h4><ul><li><a href="/how-it-works">How it works</a></li><li><a href="/plans">Plans &amp; prices</a></li><li><a href="/about">About us</a></li><li><a href="/bureau-signup">For marriage bureaus</a></li><li><a href="/contact">Contact</a></li></ul></div>
      <div><h4>Trust</h4><ul><li><a href="/safety">Safety tips</a></li><li><a href="/community-guidelines">Community guidelines</a></li><li><a href="/refund-policy">Refund policy</a></li><li><a href="/delete-account">Delete account</a></li></ul></div>
      <div><h4>Legal</h4><ul><li><a href="/terms">Terms &amp; conditions</a></li><li><a href="/privacy">Privacy policy</a></li><li><a href="/sign-in">Log in</a></li><li><a href="/sign-up">Create free profile</a></li></ul></div>
    </div>
    <div class="fine"><span>© ${new Date().getFullYear()} Zaujyn. All rights reserved.</span><span class="urdu" style="line-height:1.6">نکاح آسان، رشتہ باعزت</span></div>
  </div>
</footer>
<a class="wa-float" href="/contact" aria-label="Chat with Zaujyn on WhatsApp">${WA}</a>
<script src="/site.js?v=${BUILD}" defer></script>
</body>
</html>
`;
}

// ------------------------------------------------------------------ build --
const BUILD = Date.now().toString(36);
const fill = (html) => html
  .replace(/\{\{icon:([a-z]+)\}\}/g, (_, n) => ICONS[n] ?? '')
  .replace(/\{\{mandala\}\}/g, mandala(''))
  .replace(/\{\{mandala-small\}\}/g, mandala('small'))
  .replace(/\{\{divider\}\}/g, DIVIDER)
  .replace(/\{\{wave\}\}/g, WAVE)
  .replace(/\{\{wa\}\}/g, WA)
  .replace(/\{\{updated\}\}/g, UPDATED);

// If the app cannot start (browser too old, script blocked), say so instead of a dead page.
// Plain ES5 so it runs on any browser.
const BOOT_GUARD = `<script>(function(){var errs=[],shown=false;
function show(){if(shown)return;var r=document.getElementById('root');if(r&&r.children.length)return;shown=true;
var d=document.createElement('div');d.id='zj-boot';d.setAttribute('style','position:fixed;left:0;right:0;top:0;bottom:0;z-index:99999;background:#F7F5F0;color:#1C1C1C;font:16px/1.5 Arial,sans-serif;padding:24px;overflow:auto');
d.innerHTML='<div style="max-width:520px;margin:40px auto"><h2 style="color:#1F3A5F;margin:0 0 10px">Zaujyn could not open in this browser</h2><p>Please open <b>zaujyn.com</b> in <b>Google Chrome</b>, and update Chrome from the Play Store.</p><p dir="rtl" style="font-size:18px">زوجین اس براؤزر میں نہیں کھل سکا۔ براہِ کرم zaujyn.com کو گوگل کروم میں کھولیں اور پلے اسٹور سے کروم اپڈیٹ کریں۔</p><p><a href="/check" style="color:#1F3A5F;font-weight:bold">Check this phone</a> &middot; <a href="/" style="color:#1F3A5F">Home</a></p><p style="font-size:12px;color:#5F6368;word-break:break-all"></p></div>';
d.getElementsByTagName('p')[3].appendChild(document.createTextNode(errs.slice(0,3).join(' | ')+' | '+navigator.userAgent));
document.body.appendChild(d);}
window.addEventListener('error',function(e){var m=(e&&e.message)||(e&&e.target&&e.target.src?'could not load '+e.target.src.split('/').pop():'');if(m)errs.push(m);if(/SyntaxError|Unexpected/.test(m))setTimeout(show,1500);else if(m)setTimeout(show,20000);},true);
setInterval(function(){var r=document.getElementById('root'),o=document.getElementById('zj-boot');if(o&&r&&r.children.length)o.parentNode.removeChild(o);},1000);
setTimeout(function(){if(errs.length)show();},90000);})();</script>`;

// 1. the app shell moves aside; "/" becomes the public home page
const shell = join(out, 'index.html');
if (existsSync(shell) && readFileSync(shell, 'utf8').includes('_expo')) renameSync(shell, join(out, 'app.html'));
if (!existsSync(join(out, 'app.html'))) { console.error('app.html missing: run expo export first'); process.exit(1); }
// Polyfills for older phones live in their own file; a tiny ES5 check loads it only when the
// browser is missing something, so up-to-date phones don't download it (~24 KB compressed).
const poly = buildSync({ entryPoints: [join(here, '../app/src/polyfills.ts')], bundle: true, minify: true, write: false,
  target: 'es2015', format: 'iife', logLevel: 'error' }).outputFiles[0].contents;
const polyName = `polyfills-${createHash('sha256').update(poly).digest('hex').slice(0, 16)}.js`;
mkdirSync(join(out, '_expo/static/js/web'), { recursive: true });
writeFileSync(join(out, '_expo/static/js/web', polyName), poly);
const POLY_LOADER = `<script>(function(){var ok=false;try{var A=Array.prototype,S=String.prototype,O=Object,P=Promise;
ok=!!(A.at&&A.flat&&A.flatMap&&A.includes&&A.findLast&&A.findLastIndex&&A.toReversed&&A.toSorted&&A.toSpliced&&A['with']&&Uint8Array.prototype.at
&&O.entries&&O.values&&O.fromEntries&&O.hasOwn&&O.groupBy&&Map.groupBy&&S.at&&S.padStart&&S.padEnd&&S.trimStart&&S.trimEnd&&S.matchAll&&S.replaceAll
&&P.prototype['finally']&&P.allSettled&&P.any&&P.withResolvers&&typeof AggregateError==='function'&&typeof globalThis==='object'
&&typeof queueMicrotask==='function'&&typeof structuredClone==='function'&&typeof Symbol==='function'&&('description' in Symbol.prototype)
&&new Error('x',{cause:1}).cause===1&&window.crypto&&crypto.randomUUID&&window.AbortSignal&&AbortSignal.timeout&&AbortSignal.any);}catch(e){ok=false;}
if(!ok)document.write('<script src="/_expo/static/js/web/${polyName}"><\\/script>');})();</script>`.replace(/\n/g, '');
// keep the app out of search results
const appHtml = readFileSync(join(out, 'app.html'), 'utf8');
if (!appHtml.includes('noindex')) {
  writeFileSync(join(out, 'app.html'), appHtml
    .replace('<head>', '<head><meta name="robots" content="noindex">' + BOOT_GUARD + POLY_LOADER)
    .replace(/<link rel="icon"[^>]*>/, ICON_LINKS.replace(/\n/g, '')));
}

// 2. pages
const pages = [];
for (const f of readdirSync(join(here, 'pages')).filter((x) => x.endsWith('.html')).sort()) {
  const raw = readFileSync(join(here, 'pages', f), 'utf8');
  const m = raw.match(/^<!--\s*(\{[\s\S]*?\})\s*-->\s*/);
  if (!m) throw new Error(`${f}: missing <!-- {meta} --> header`);
  const meta = JSON.parse(m[1]);
  const name = f.replace(/\.html$/, '');
  const path = name === 'index' ? '/' : `/${name}`;
  const html = layout({ ...meta, path, body: fill(raw.slice(m[0].length)) });
  const target = name === '404' ? '404.html' : `${name}.html`;
  writeFileSync(join(out, target), html);
  if (name !== '404') pages.push({ path, priority: meta.priority ?? 0.6 });
}

// 3. static files
for (const f of readdirSync(join(here, 'static'))) {
  const src = join(here, 'static', f);
  if (f === 'site.js' || f === 'check.html') {
    writeFileSync(join(out, f), readFileSync(src, 'utf8').replace('__SUPABASE_URL__', SUPABASE_URL).replace('__SUPABASE_KEY__', SUPABASE_KEY));
  } else copyFileSync(src, join(out, f));
}

// 4. app routes -> app shell (all other paths are files or the 404 page)
const APP = ['/sign-in', '/sign-up', '/verify', '/reset-password', '/matches', '/interests', '/chats', '/family', '/me', '/upgrade',
  '/guardian', '/admin', '/admin/*', '/member/*', '/chat/*', '/profile/*', '/account/*',
  '/bureau-rishtas', '/bureau', '/bureau/*', '/bureau-add', '/bureau-profile/*', '/join/*', '/bureau-signup', '/bureau-register', '/b/*',
  '/shop', '/shop/*', '/shop-admin', '/shop-admin/*'];
writeFileSync(join(out, '_redirects'), APP.map((p) => `${p} /app 200`).join('\n') + '\n');

// 4b. security headers for every page
// Content-Security-Policy: scripts only from zaujyn.com itself (plus the exact inline scripts below,
// allowed by their fingerprint), data only to Zaujyn's Supabase project, no framing, no plugins.
const inlineHashes = new Set();
const checkHashes = new Set();
for (const f of readdirSync(out).filter((x) => x.endsWith('.html'))) {
  const html = readFileSync(join(out, f), 'utf8');
  for (const m of html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/g)) {
    const attrs = m[1] || '';
    if (/\bsrc=/.test(attrs) || /application\/ld\+json/.test(attrs) || !m[2].trim()) continue;
    const h = `'sha256-${createHash('sha256').update(m[2], 'utf8').digest('base64')}'`;
    (f === 'check.html' ? checkHashes : inlineHashes).add(h);
  }
}
const SB = new URL(SUPABASE_URL).host;
const csp = (scriptExtra) => [
  "default-src 'self'",
  `script-src 'self' https://static.cloudflareinsights.com ${scriptExtra}`.trim(),
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  `img-src 'self' data: blob: https://${SB}`,
  `connect-src 'self' data: blob: https://${SB} wss://${SB} https://cloudflareinsights.com`,
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "frame-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
  "form-action 'self'",
  'upgrade-insecure-requests',
].join('; ');
const headers = `/*
  X-Frame-Options: DENY
  Content-Security-Policy: ${csp([...inlineHashes].join(' '))}
  Strict-Transport-Security: max-age=63072000; includeSubDomains; preload
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(self), microphone=(), geolocation=(), payment=(), usb=(), bluetooth=(), serial=(), hid=(), midi=(), magnetometer=(), gyroscope=(), accelerometer=(), display-capture=(), browsing-topics=()
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Resource-Policy: same-site
  X-Permitted-Cross-Domain-Policies: none

/_expo/static/*
  Cache-Control: public, max-age=31536000, immutable

/assets/*
  Cache-Control: public, max-age=31536000, immutable

/check
  ! Content-Security-Policy
  Content-Security-Policy: ${csp([...checkHashes].join(' ') + " 'unsafe-eval'")}

/b/*
  X-Robots-Tag: noindex, nofollow
  ! Referrer-Policy
  Referrer-Policy: no-referrer
`;
for (const line of headers.split('\n')) if (line.length > 1900) throw new Error('_headers line too long for Cloudflare: ' + line.slice(0, 60));
writeFileSync(join(out, '_headers'), headers);

// security.txt: how to report a security problem
mkdirSync(join(out, '.well-known'), { recursive: true });
const expires = new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString().replace(/\.\d+Z$/, 'Z');
writeFileSync(join(out, '.well-known', 'security.txt'),
  `Contact: ${SITE}/contact\nExpires: ${expires}\nPreferred-Languages: en, ur\nCanonical: ${SITE}/.well-known/security.txt\n`);

// 5. search engines
const today = new Date().toISOString().slice(0, 10);
writeFileSync(join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map((p) => `  <url><loc>${SITE}${p.path}</loc><lastmod>${today}</lastmod><priority>${p.priority}</priority></url>`).join('\n')}
</urlset>
`);
writeFileSync(join(out, 'robots.txt'), `User-agent: *
Allow: /
${APP.filter((p) => !p.includes('*') && p !== '/shop').map((p) => `Disallow: ${p}`).join('\n')}
Disallow: /admin/
Disallow: /member/
Disallow: /chat/
Disallow: /profile/
Disallow: /account/
Disallow: /bureau/
Disallow: /bureau-profile/
Disallow: /join/
Disallow: /b/
Disallow: /shop/cart
Disallow: /shop/checkout
Disallow: /shop/track
Disallow: /shop/order/
Disallow: /shop/orders
Disallow: /shop-admin/
Allow: /shop
Allow: /shop/p/

Sitemap: ${SITE}/sitemap.xml
Sitemap: ${SITE}/shop-sitemap.xml
`);
mkdirSync(out, { recursive: true });
console.log(`site: ${pages.length} pages written to ${out}`);
