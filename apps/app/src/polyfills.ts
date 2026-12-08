// Polyfills for older phone browsers (old Chrome / Android WebView, vivo / Samsung / Mi browsers).
// Each one only fills in what the browser is missing; up-to-date browsers skip them.
// Loaded first, before the app (see index.js).
import 'core-js/modules/es.symbol.description.js';
import 'core-js/modules/es.object.entries.js';
import 'core-js/modules/es.object.values.js';
import 'core-js/modules/es.object.from-entries.js';
import 'core-js/modules/es.object.has-own.js';
import 'core-js/modules/es.object.group-by.js';
import 'core-js/modules/es.map.group-by.js';
import 'core-js/modules/es.array.includes.js';
import 'core-js/modules/es.array.flat.js';
import 'core-js/modules/es.array.flat-map.js';
import 'core-js/modules/es.array.unscopables.flat.js';
import 'core-js/modules/es.array.at.js';
import 'core-js/modules/es.array.find-last.js';
import 'core-js/modules/es.array.find-last-index.js';
import 'core-js/modules/es.array.to-reversed.js';
import 'core-js/modules/es.array.to-sorted.js';
import 'core-js/modules/es.array.to-spliced.js';
import 'core-js/modules/es.array.with.js';
import 'core-js/modules/es.typed-array.at.js';
import 'core-js/modules/es.string.at-alternative.js';
import 'core-js/modules/es.string.pad-start.js';
import 'core-js/modules/es.string.pad-end.js';
import 'core-js/modules/es.string.trim-start.js';
import 'core-js/modules/es.string.trim-end.js';
import 'core-js/modules/es.string.match-all.js';
import 'core-js/modules/es.string.replace-all.js';
import 'core-js/modules/es.promise.finally.js';
import 'core-js/modules/es.promise.all-settled.js';
import 'core-js/modules/es.promise.any.js';
import 'core-js/modules/es.promise.with-resolvers.js';
import 'core-js/modules/es.aggregate-error.js';
import 'core-js/modules/es.error.cause.js';
import 'core-js/modules/es.global-this.js';
import 'core-js/modules/web.queue-microtask.js';
import 'core-js/modules/web.structured-clone.js';

type AnyRec = Record<string, unknown>;
const g = globalThis as unknown as AnyRec;

// crypto.randomUUID (Chrome 92+)
const c = g.crypto as (Crypto & { randomUUID?: () => string }) | undefined;
if (c && typeof c.getRandomValues === 'function' && typeof c.randomUUID !== 'function') {
  try {
    Object.defineProperty(c, 'randomUUID', {
      configurable: true,
      value() {
        const b = c.getRandomValues(new Uint8Array(16));
        b[6] = (b[6] & 0x0f) | 0x40;
        b[8] = (b[8] & 0x3f) | 0x80;
        const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
        return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
      },
    });
  } catch { /* read-only crypto object: leave it */ }
}

// AbortSignal.timeout / AbortSignal.any (Chrome 103 / 116)
const AS = g.AbortSignal as (AnyRec & { prototype: AbortSignal }) | undefined;
if (AS && typeof AbortController === 'function') {
  if (typeof AS.timeout !== 'function') {
    AS.timeout = (ms: number) => {
      const ac = new AbortController();
      setTimeout(() => ac.abort(), ms);
      return ac.signal;
    };
  }
  if (typeof AS.any !== 'function') {
    AS.any = (signals: AbortSignal[]) => {
      const ac = new AbortController();
      for (const s of signals) {
        if (s.aborted) { ac.abort(); break; }
        s.addEventListener('abort', () => ac.abort(), { once: true });
      }
      return ac.signal;
    };
  }
}
