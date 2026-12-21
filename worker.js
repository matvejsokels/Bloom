// BLOOM HEALTH PLANNER
// Cloudflare Workers - Single file deployment
// D1 binding: DB
// Secret: ACCESS_CODE (minimum 16 characters)
// Cron: * * * * *

const utf = s => new TextEncoder().encode(s);

const b64 = data =>
  btoa(String.fromCharCode(...new Uint8Array(data)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');

function unb64(s) {
  const x = s.replaceAll('-', '+').replaceAll('_', '/');
  return Uint8Array.from(
    atob(x.padEnd(Math.ceil(x.length / 4) * 4, '=')),
    c => c.charCodeAt(0)
  );
}

function concat(...arrays) {
  const result = new Uint8Array(
    arrays.reduce((n, a) => n + a.length, 0)
  );

  let offset = 0;

  for (const array of arrays) {
    result.set(array, offset);
    offset += array.length;
  }

  return result;
}

const alg = {
  name: 'ECDSA',
  namedCurve: 'P-256'
};

const ecdh = {
  name: 'ECDH',
  namedCurve: 'P-256'
};

const json = (data, status = 200) =>
  Response.json(data, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function dateOK(s) {
  return (
    typeof s === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    Number.isFinite(Date.parse(s + 'T12:00Z')) &&
    new Date(s + 'T12:00Z').toISOString().slice(0, 10) === s
  );
}

function timeOK(s) {
  return (
    typeof s === 'string' &&
    /^([01]\d|2[0-3]):[0-5]\d$/.test(s)
  );
}

function due(plan, now) {
  const pieces = new Intl.DateTimeFormat('sv-SE', {
    timeZone: plan.zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(now);

  const { year, month, day, hour, minute } =
    Object.fromEntries(
      pieces.map(p => [p.type, p.value])
    );

  const date = year + '-' + month + '-' + day;
  const time = hour + ':' + minute;

  const weekday = d =>
    new Date(d + 'T12:00Z').getUTCDay();

  const found = plan.events.some(e =>
    e.time === time &&
    !e.done.includes(date) &&
    (
      e.date === date ||
      (
        e.date < date &&
        (
          e.repeat === 'Daily' ||
          (
            e.repeat === 'Weekly' &&
            weekday(date) === weekday(e.date)
          )
        )
      )
    )
  );

  return found ? date + 'T' + time : null;
}

async function setup(db) {
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS bloom (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      last TEXT DEFAULT '',
      tested INTEGER DEFAULT 0
    )
  `).run();

  let row = await db.prepare(
    "SELECT data FROM bloom WHERE id='keys'"
  ).first();

  if (!row) {
    const keys = await crypto.subtle.generateKey(
      alg,
      true,
      ['sign', 'verify']
    );

    const data = {
      publicKey: b64(
        await crypto.subtle.exportKey(
          'raw',
          keys.publicKey
        )
      ),
      privateKey: await crypto.subtle.exportKey(
        'jwk',
        keys.privateKey
      )
    };

    await db.prepare(
      "INSERT OR IGNORE INTO bloom(id,data) VALUES('keys',?)"
    ).bind(JSON.stringify(data)).run();

    row = await db.prepare(
      "SELECT data FROM bloom WHERE id='keys'"
    ).first();
  }

  return JSON.parse(row.data);
}

function endpointOK(endpoint) {
  try {
    const u = new URL(endpoint);

    return (
      u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      !u.port &&
      !u.hash &&
      (
        u.hostname === 'push.apple.com' ||
        u.hostname.endsWith('.push.apple.com') ||
        u.hostname === 'fcm.googleapis.com' ||
        u.hostname === 'updates.push.services.mozilla.com'
      )
    );
  } catch {
    return false;
  }
}

function keysOK(keys) {
  try {
    return (
      typeof keys?.p256dh === 'string' &&
      typeof keys.auth === 'string' &&
      /^[A-Za-z0-9_-]+={0,2}$/.test(keys.p256dh) &&
      /^[A-Za-z0-9_-]+={0,2}$/.test(keys.auth) &&
      unb64(keys.p256dh).length === 65 &&
      unb64(keys.p256dh)[0] === 4 &&
      unb64(keys.auth).length === 16
    );
  } catch {
    return false;
  }
}

async function hkdf(ikm, salt, info, length) {
  const key = await crypto.subtle.importKey(
    'raw',
    ikm,
    'HKDF',
    false,
    ['deriveBits']
  );

  return new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt,
        info
      },
      key,
      length * 8
    )
  );
}

async function encryptPayload(keys, payload) {
  const ua = unb64(keys.p256dh);
  const auth = unb64(keys.auth);

  const peer = await crypto.subtle.importKey(
    'raw',
    ua,
    ecdh,
    false,
    []
  );

  const pair = await crypto.subtle.generateKey(
    ecdh,
    true,
    ['deriveBits']
  );

  const pub = new Uint8Array(
    await crypto.subtle.exportKey(
      'raw',
      pair.publicKey
    )
  );

  const shared = new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: 'ECDH',
        public: peer
      },
      pair.privateKey,
      256
    )
  );

  const ikm = await hkdf(
    shared,
    auth,
    concat(utf('WebPush: info\0'), ua, pub),
    32
  );

  const salt = crypto.getRandomValues(
    new Uint8Array(16)
  );

  const cek = await hkdf(
    ikm,
    salt,
    utf('Content-Encoding: aes128gcm\0'),
    16
  );

  const nonce = await hkdf(
    ikm,
    salt,
    utf('Content-Encoding: nonce\0'),
    12
  );

  const key = await crypto.subtle.importKey(
    'raw',
    cek,
    'AES-GCM',
    false,
    ['encrypt']
  );

  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: nonce
      },
      key,
      concat(utf(payload), new Uint8Array([2]))
    )
  );

  const size = new Uint8Array(4);

  new DataView(size.buffer).setUint32(0, 4096);

  return concat(
    salt,
    size,
    new Uint8Array([pub.length]),
    pub,
    encrypted
  );
}

async function push(keys, plan, test = false) {
  if (!endpointOK(plan.endpoint)) {
    throw Error('Invalid stored endpoint');
  }

  const key = await crypto.subtle.importKey(
    'jwk',
    keys.privateKey,
    alg,
    false,
    ['sign']
  );

  const enc = obj => b64(utf(JSON.stringify(obj)));

  const token =
    enc({
      typ: 'JWT',
      alg: 'ES256'
    }) +
    '.' +
    enc({
      aud: new URL(plan.endpoint).origin,
      exp: Math.floor(Date.now() / 1000) + 3600,
      sub: plan.origin
    });

  const sig = b64(
    await crypto.subtle.sign(
      {
        name: 'ECDSA',
        hash: 'SHA-256'
      },
      key,
      utf(token)
    )
  );

  const headers = {
    TTL: '300',
    Urgency: 'normal',
    Authorization:
      'vapid t=' +
      token +
      '.' +
      sig +
      ', k=' +
      keys.publicKey
  };

  let body;

  if (keysOK(plan.keys)) {
    headers['Content-Encoding'] = 'aes128gcm';
    headers['Content-Type'] = 'application/octet-stream';

    body = await encryptPayload(
      plan.keys,
      JSON.stringify({ test })
    );
  } else {
    body = new Uint8Array(0);
  }

  return fetch(plan.endpoint, {
    method: 'POST',
    redirect: 'manual',
    headers,
    body,
    signal: AbortSignal.timeout(12000)
  });
}

async function api(req, env, url) {
  const db = env.DB;

  if (!db) {
    return json({
      error: 'Add a D1 binding named DB.'
    }, 503);
  }

  if (!env.ACCESS_CODE || env.ACCESS_CODE.length < 16) {
    return json({
      error: 'Set ACCESS_CODE to at least 16 characters.'
    }, 503);
  }

  if (
    req.headers.get('Authorization') !==
    'Bearer ' + env.ACCESS_CODE
  ) {
    return json({
      error: 'Invalid access code.'
    }, 401);
  }

  const path = url.pathname.slice(5);

  if (path === 'key') {
    if (req.method !== 'GET') {
      return json({ error: 'Method not allowed.' }, 405);
    }

    const keys = await setup(db);

    return json({
      publicKey: keys.publicKey
    });
  }

  if (
    req.method !== 'POST' ||
    req.headers.get('Origin') !== url.origin
  ) {
    return json({ error: 'Forbidden.' }, 403);
  }

  if (Number(req.headers.get('Content-Length')) > 250000) {
    return json({ error: 'Schedule too large.' }, 413);
  }

  const raw = await req.text();

  if (raw.length > 250000) {
    return json({ error: 'Schedule too large.' }, 413);
  }

  let input;

  try {
    input = JSON.parse(raw);
  } catch {
    return json({ error: 'Invalid JSON.' }, 400);
  }

  if (
    !input ||
    typeof input !== 'object' ||
    typeof input.id !== 'string' ||
    !uuid.test(input.id)
  ) {
    return json({ error: 'Invalid device ID.' }, 400);
  }

  const {
    id,
    endpoint,
    events,
    zone,
    keys: subKeys
  } = input;

  if (path === 'schedule') {
    if (
      typeof endpoint !== 'string' ||
      endpoint.length > 4096 ||
      !endpointOK(endpoint) ||
      !keysOK(subKeys) ||
      !Array.isArray(events) ||
      events.length > 500 ||
      typeof zone !== 'string' ||
      zone.length > 100
    ) {
      return json({
        error: 'Unsupported push service or schedule.'
      }, 400);
    }

    try {
      new Intl.DateTimeFormat('en', {
        timeZone: zone
      });
    } catch {
      return json({
        error: 'Invalid time zone.'
      }, 400);
    }

    for (const e of events) {
      if (
        !e ||
        !dateOK(e.date) ||
        !timeOK(e.time) ||
        !['Once', 'Daily', 'Weekly'].includes(e.repeat) ||
        !Array.isArray(e.done) ||
        e.done.length > 730 ||
        !e.done.every(dateOK)
      ) {
        return json({
          error: 'Invalid reminder data.'
        }, 400);
      }
    }

    await setup(db);

    const plan = {
      endpoint,
      keys: {
        p256dh: subKeys.p256dh,
        auth: subKeys.auth
      },
      events: events.map(
        ({ date, time, repeat, done }) => ({
          date,
          time,
          repeat,
          done
        })
      ),
      zone,
      origin: url.origin
    };

    await db.prepare(`
      INSERT INTO bloom(id,data)
      VALUES(?,?)
      ON CONFLICT(id)
      DO UPDATE SET data=excluded.data
    `).bind(id, JSON.stringify(plan)).run();

    const beat = await db.prepare(
      "SELECT data FROM bloom WHERE id='tick'"
    ).first();

    return json({
      running:
        !!beat &&
        Date.now() - Number(beat.data) < 180000
    });
  }

  if (path === 'off') {
    await setup(db);

    await db.prepare(
      'DELETE FROM bloom WHERE id=?'
    ).bind(id).run();

    return json({ ok: true });
  }

  if (path === 'test') {
    const keys = await setup(db);

    const row = await db.prepare(
      'SELECT * FROM bloom WHERE id=?'
    ).bind(id).first();

    if (!row) {
      return json({
        error: 'Refresh alerts first.'
      }, 404);
    }

    const now = Date.now();

    const lock = await db.prepare(`
      UPDATE bloom
      SET tested=?
      WHERE id=? AND tested<=?
    `).bind(now, id, now - 10000).run();

    if (!lock.meta.changes) {
      return json({
        error: 'Wait 10 seconds between tests.'
      }, 429);
    }

    const res = await push(
      keys,
      JSON.parse(row.data),
      true
    );

    if (!res.ok) {
      console.warn('Push rejected', res.status);

      return json({
        error:
          'Push service returned ' +
          res.status +
          '. Refresh alerts.'
      }, 502);
    }

    return json({ ok: true });
  }

  return json({ error: 'Not found.' }, 404);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);

    if (url.pathname.startsWith('/api/')) {
      try {
        return await api(req, env, url);
      } catch (error) {
        console.error(
          'Bloom API error:',
          error?.name || 'Error'
        );

        return json({
          error: 'Server error. Check Worker logs and DB binding.'
        }, 500);
      }
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return new Response(null, { status: 405 });
    }

    const path =
      url.pathname === '/index.html'
        ? '/'
        : url.pathname;

    const asset = Object.hasOwn(assets, path)
      ? assets[path]
      : null;

    if (!asset) {
      return new Response('Not found', {
        status: 404
      });
    }

    const body =
      asset[0] === 'image/png'
        ? unb64(asset[1])
        : asset[1];

    return new Response(
      req.method === 'HEAD' ? null : body,
      {
        headers: {
          'Content-Type': asset[0],
          'Cache-Control': 'no-cache',
          'X-Frame-Options': 'DENY',
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer'
        }
      }
    );
  },

  async scheduled(event, env) {
    const db = env.DB;

    if (!db) {
      throw Error('Missing DB binding');
    }

    const keys = await setup(db);

    const rows = await db.prepare(`
      SELECT * FROM bloom
      WHERE id NOT IN ('keys','tick')
    `).all();

    for (const row of rows.results) {
      try {
        const plan = JSON.parse(row.data);

        const stamp = due(
          plan,
          new Date(event.scheduledTime)
        );

        if (!stamp || stamp === row.last) {
          continue;
        }

        const claim = await db.prepare(`
          UPDATE bloom
          SET last=?
          WHERE id=?
          AND data=?
          AND COALESCE(last,'')=?
        `).bind(
          stamp,
          row.id,
          row.data,
          row.last || ''
        ).run();

        if (!claim.meta.changes) {
          continue;
        }

        const response = await push(keys, plan);

        if ([404, 410].includes(response.status)) {
          await db.prepare(`
            DELETE FROM bloom
            WHERE id=? AND data=?
          `).bind(row.id, row.data).run();
        } else if (!response.ok) {
          console.error(
            'Scheduled push rejected',
            response.status
          );
        }
      } catch (error) {
        console.error(
          'Schedule processing error:',
          error?.name || 'Error'
        );
      }
    }

    await db.prepare(`
      INSERT INTO bloom(id,data)
      VALUES('tick',?)
      ON CONFLICT(id)
      DO UPDATE SET data=excluded.data
    `).bind(String(Date.now())).run();
  }
};

const assets = {

  '/icon.png': [
    'image/png',
    'iVBORw0KGgoAAAANSUhEUgAAAMAAAADABAMAAACg8nE0AAAAMFBMVEUZT0OUz6b_vJH_33e85qAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABVpd1OAAAC9ElEQVR42u1ZTXobIQwF2Ytk1fEN-HyCHKFH70mS-XoB6M5ddOgiP65dBHqC-exkpEUyA4weTxJCSpwzMTExMTH5CuKx5Ufn3DKvBkDh9ffzSgDHjyeABDnNUt1XQvtckRkHECpvIwBozHdSAnIKpF1HgwGCYKQ3THWyl2WHn6WtifKGR6K_KM9dAJIDVSdB_R7qUEGySDmqAYI6hmUAQ9IBDSBQXUmjrwpgKgDnNdwuVdAYaI2aAG003KGJ1gag2-j5TCYKoKKwPRMZgAH0A8ygolldm17IwTmX02qpwh_OP6WpYgdUa356e3g8FSa_JYQB1fS_WqpDE0N4Yp7rRiI5gVbVTwBAiwBAgVQEAArikzw13qFzEAStlhfaiEbmpx5lk2DkfrKpxAViJ3zJC4dEPi6O0UZMZAAG0A-wFJYl2diyFR8U6tgsGip9eTcmSiK_CwEW7W4XKQOJE4QukPsg6SxUBihRzW0Ci7wB-VW4Dn8_tAi8yKOoSUFMgGuhWhTEBDgnFymctUZ5cHNNYCy1Ye8civpnDKBoJHd6ZPvklzGNeByXiwKoKNilbwAGgAPMoKJ5eyYCa5dlbQZ-dRNNMAAWRsnDAJATMkthXBR58E52h8tKq11YPpwgBr5YXPEW4ihQJSoSRAB0smfqQ54A42aqhXXCCHgAwF8Xi-piiSTcXcciJno_KlM_AfsvMaYGbI6sreJ5viJ7tYWzrFAlKDUqssVNGnFRqEhP4W36ZK_rkzvvg6QiAABcnAV5KwXcaFlhIKwJjO95A2kFoTs5N7JDHtLG7v58gtq06sOnBF3Nm2yhMjRBaJ2z42fTHZmoEkZP7GxGfJAqFuJm07goygBrAiPlid1swsKUWZ5_OPdd_O-EGkCu48qLDIJK_swWiRE-ybmOKq4BCCkZ_x2KiXsRh2mqk2r8pVkAcG3n_97f9h2j9tLPaXLV4j9HbS4qKIjJqWTfuuQPcKECVhV61Ru-kw3AxMTExMTExMTEpCh_ATdxx7E1GIPQAAAAAElFTkSuQmCC'
  ],

  '/manifest.webmanifest': [
    'application/manifest+json',
    JSON.stringify({
      id: '/',
      name: 'Bloom Health Planner',
      short_name: 'Bloom',
      display: 'standalone',
      scope: '/',
      start_url: '/',
      theme_color: '#194f43',
      background_color: '#faf9f5',
      icons: [
        {
          src: '/icon.png',
          sizes: '192x192',
          type: 'image/png',
          purpose: 'any'
        }
      ]
    })
  ],

  '/sw.js': [
    'text/javascript; charset=utf-8',
    String.raw`
const CACHE = 'bloom-web-5';

const FILES = [
  '/',
  '/app.js',
  '/manifest.webmanifest',
  '/icon.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(
        FILES.map(url =>
          new Request(url, { cache: 'reload' })
        )
      ))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys
          .filter(k => k.startsWith('bloom-') && k !== CACHE)
          .map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);

  if (
    request.method !== 'GET' ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/api/')
  ) {
    return;
  }

  if (
    request.mode !== 'navigate' &&
    !FILES.includes(url.pathname)
  ) {
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);

    const cacheKey =
      request.mode === 'navigate'
        ? '/'
        : url.pathname;

    try {
      const response = await fetch(request);

      if (response.ok) {
        try {
          await cache.put(cacheKey, response.clone());
        } catch {}
      }

      return response;
    } catch {
      return (
        await cache.match(cacheKey) ||
        Response.error()
      );
    }
  })());
});

self.addEventListener('push', event => {
  let test = false;

  try {
    test = event.data?.json()?.test === true;
  } catch {}

  event.waitUntil(
    self.registration.showNotification('Bloom', {
      body: test
        ? 'Your test notification is working.'
        : 'Time to check your plan.',
      icon: '/icon.png',
      badge: '/icon.png'
    })
  );
});

self.addEventListener('notificationclick', event => {
  event.notification.close();

  event.waitUntil((async () => {
    const list = await clients.matchAll({
      type: 'window',
      includeUncontrolled: true
    });

    for (const client of list) {
      if (
        new URL(client.url).origin === self.location.origin
      ) {
        return client.focus();
      }
    }

    return clients.openWindow('/');
  })());
});
`
  ],

  '/app.js': [
    'text/javascript; charset=utf-8',
    String.raw`
'use strict';

const $ = s => document.querySelector(s);

const key = d => [
  d.getFullYear(),
  String(d.getMonth() + 1).padStart(2, '0'),
  String(d.getDate()).padStart(2, '0')
].join('-');

const shift = (d, n) =>
  new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate() + n,
    12
  );

const fmt = (d, options) =>
  d.toLocaleDateString('en-US', options);

const dateOK = s =>
  typeof s === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s + 'T12:00Z')) &&
  new Date(s + 'T12:00Z').toISOString().slice(0, 10) === s;

const timeOK = s =>
  typeof s === 'string' &&
  /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

let zone = localStorage.zone || 'Europe/Copenhagen';

try {
  new Intl.DateTimeFormat('en', {
    timeZone: zone
  });
} catch {
  zone = 'Europe/Copenhagen';
}

function todayCPH(now = new Date()) {
  return new Date(
    now.toLocaleDateString('sv-SE', {
      timeZone: zone
    }) + 'T12:00'
  );
}

let items = [];

try {
  const saved = JSON.parse(localStorage.plan || '[]');

  if (Array.isArray(saved)) {
    items = saved
      .filter(r =>
        r &&
        typeof r.name === 'string' &&
        dateOK(r.date) &&
        timeOK(r.time) &&
        ['Once', 'Daily', 'Weekly'].includes(r.repeat)
      )
      .map(r => ({
        ...r,
        id: r.id || crypto.randomUUID(),
        cat: [0, 1, 2, 3].includes(r.cat) ? r.cat : 3,
        done: Array.isArray(r.done)
          ? r.done.filter(dateOK)
          : []
      }));
  }
} catch {
  console.warn('Could not read local reminders.');
}

let selected = todayCPH();
let whole = true;
let editing = null;

function occurs(r, d) {
  const k = key(d);

  return (
    k === r.date ||
    (
      k > r.date &&
      (
        r.repeat === 'Daily' ||
        (
          r.repeat === 'Weekly' &&
          d.getDay() ===
            new Date(r.date + 'T12:00').getDay()
        )
      )
    )
  );
}

function button(parent, html, action, style = '') {
  const b = document.createElement('button');

  b.type = 'button';
  b.innerHTML = html;
  b.onclick = action;
  b.className = style;

  parent.append(b);

  return b;
}

const icons = [
  '<circle cx="12" cy="12" r="5"/><path d="M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2"/>',

  '<path d="M4 12l8-8a5.66 5.66 0 0 1 8 8l-8 8a5.66 5.66 0 0 1-8-8M8 8l8 8"/>',

  '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-9 3v5m-2.5-2.5h5"/>',

  '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l4 2"/>'
];

function render() {
  $('#city').textContent =
    zone.split('/').pop()
      .replaceAll('_', ' ')
      .toUpperCase() + ' TIME';

  $('#editZone').textContent = zone;

  const monday = shift(
    selected,
    -((selected.getDay() + 6) % 7)
  );

  const sun = shift(monday, 6);

  let count = 0;
  let done = 0;

  const month = d => fmt(d, {
    month: 'short'
  });

  $('#month').textContent =
    month(monday) +
    ' ' +
    monday.getDate() +
    ' – ' +
    (month(monday) === month(sun)
      ? ''
      : month(sun) + ' ') +
    sun.getDate() +
    ', ' +
    sun.getFullYear();

  $('#week').replaceChildren();

  const main = $('main');
  main.replaceChildren();

  $('#heading').textContent = whole
    ? 'Agenda'
    : key(selected) === key(todayCPH())
      ? 'Today'
      : fmt(selected, {
          month: 'short',
          day: 'numeric'
        });

  $('#all').className = whole ? 'on' : '';
  $('#day').className = whole ? '' : 'on';

  for (let i = 0; i < 7; i++) {
    const d = shift(monday, i);
    const k = key(d);
    const active = k === key(selected);

    const list = items
      .filter(r => occurs(r, d))
      .sort((a, b) => a.time.localeCompare(b.time));

    count += list.length;

    done += list.filter(
      r => r.done.includes(k)
    ).length;

    const dayButton = button(
      $('#week'),
      '<small>' +
        fmt(d, { weekday: 'short' }) +
        '</small>' +
        d.getDate() +
        '<i style="background:' +
        (list.length ? '#f48b52' : 'transparent') +
        '"></i>',
      () => {
        selected = d;
        whole = false;
        render();
      },
      (active ? 'active ' : '') +
        (k === key(todayCPH()) ? 'today' : '')
    );

    dayButton.setAttribute(
      'aria-label',
      fmt(d, {
        weekday: 'long',
        month: 'long',
        day: 'numeric'
      })
    );

    dayButton.setAttribute(
      'aria-pressed',
      String(active)
    );

    if (!whole && !active) {
      continue;
    }

    if (whole && list.length) {
      button(
        main,
        fmt(d, {
          weekday: 'long',
          month: 'short',
          day: 'numeric'
        }) + '<small>＋ Add</small>',
        () => edit(null, d),
        'day'
      );
    }

    for (const r of list) {
      const checked = r.done.includes(k);

      const row = document.createElement('div');

      row.className =
        'row' + (checked ? ' done' : '');

      const colors = [
        '#ffedbc',
        '#e6ddfa',
        '#ffdcca',
        '#d6eee4'
      ];

      row.innerHTML =
        '<div class="badge" style="background:' +
        colors[r.cat] +
        '"><svg viewBox="0 0 24 24">' +
        icons[r.cat] +
        '</svg></div>';

      const b = button(
        row,
        '<b></b><small></small>',
        () => edit(r, d),
        'edit'
      );

      b.firstChild.textContent = r.name;

      b.lastChild.textContent =
        r.time +
        ' · ' +
        $('#category').options[r.cat].text +
        ' · ' +
        r.repeat;

      const c = button(
        row,
        '<span>' +
          (checked ? '✓' : '') +
          '</span>',
        () => save(
          items.map(x =>
            x === r
              ? {
                  ...r,
                  done: checked
                    ? r.done.filter(v => v !== k)
                    : r.done.concat(k)
                }
              : x
          )
        ),
        'check'
      );

      c.setAttribute(
        'aria-label',
        (checked
          ? 'Undo completion of '
          : 'Complete ') + r.name
      );

      c.setAttribute(
        'aria-pressed',
        String(checked)
      );

      main.append(row);
    }
  }

  $('#progress').textContent = count
    ? done + ' of ' + count + ' reminders completed'
    : 'No reminders this week';

  if (!main.children.length) {
    main.innerHTML =
      '<section class="empty">' +
      '<img alt="" src="/icon.png">' +
      '<h2>' +
      (
        !items.length
          ? 'Start your plan'
          : whole
            ? 'A clear week'
            : 'A clear day'
      ) +
      '</h2>' +
      '<p>Add an appointment or another reminder.</p>' +
      '</section>';

    button(
      $('.empty'),
      '＋ Add reminder',
      () => edit(null, selected),
      'primary'
    );
  }
}

function edit(r, d) {
  editing = r;

  $('#title').textContent =
    r ? 'Edit reminder' : 'New reminder';

  $('#nameField').value = r?.name || '';

  $('#category').selectedIndex =
    r?.cat ?? 3;

  $('#dateField').value =
    r?.date || key(d);

  $('#timeField').value =
    r?.time || '09:00';

  $('#repeat').value =
    r?.repeat || 'Once';

  $('#remove').hidden = !r;

  $('#editor').showModal();
}

function save(next) {
  try {
    localStorage.plan = JSON.stringify(next);
  } catch {
    alert('Storage full. Changes were not saved.');
    return;
  }

  items = next;

  if ($('#editor').open) {
    $('#editor').close();
  }

  render();
  sync();
}

$('#editorForm').onsubmit = e => {
  e.preventDefault();

  const name = $('#nameField').value.trim();
  const date = $('#dateField').value;
  const time = $('#timeField').value;

  if (!name || !dateOK(date) || !timeOK(time)) {
    alert('Enter a valid name, date and time.');
    return;
  }

  if (!editing && items.length >= 500) {
    alert('Maximum 500 reminders.');
    return;
  }

  const unchanged =
    editing?.date === date &&
    editing?.time === time &&
    editing?.repeat === $('#repeat').value;

  const r = {
    id: editing?.id || crypto.randomUUID(),
    name,
    date,
    time,
    cat: $('#category').selectedIndex,
    repeat: $('#repeat').value,
    done: unchanged ? editing.done : []
  };

  selected = new Date(date + 'T12:00');

  save(
    items.filter(x => x !== editing).concat(r)
  );
};

$('#remove').onclick = () => {
  if (
    confirm('Delete this reminder and all its occurrences?')
  ) {
    save(items.filter(x => x !== editing));
  }
};

$('#add').onclick = () => edit(null, selected);

$('#today').onclick = () => {
  selected = todayCPH();
  whole = false;
  render();
};

$('#prev').onclick = () => {
  selected = shift(selected, -7);
  render();
};

$('#next').onclick = () => {
  selected = shift(selected, 7);
  render();
};

$('#day').onclick = () => {
  whole = false;
  render();
};

$('#all').onclick = () => {
  whole = true;
  render();
};

for (const el of document.querySelectorAll('[data-close]')) {
  el.onclick = () => el.closest('dialog').close();
}

function calendarFile() {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Bloom//Planner//EN',
    'CALSCALE:GREGORIAN'
  ];

  for (const r of items) {
    const stamp =
      new Date()
        .toISOString()
        .replace(/[-:]/g, '')
        .split('.')[0] + 'Z';

    lines.push(
      'BEGIN:VEVENT',
      'UID:' + r.id + '@bloom.local',
      'DTSTAMP:' + stamp,
      'DTSTART;TZID=' +
        zone +
        ':' +
        r.date.replaceAll('-', '') +
        'T' +
        r.time.replace(':', '') +
        '00',
      'DURATION:PT5M',
      'SUMMARY:' +
        r.name
          .replace(/[\\,;]/g, c => '\\' + c)
          .replace(/[\r\n]/g, ' ')
    );

    if (r.repeat !== 'Once') {
      lines.push(
        'RRULE:FREQ=' + r.repeat.toUpperCase()
      );
    }

    lines.push(
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'DESCRIPTION:Bloom reminder',
      'TRIGGER:PT0S',
      'END:VALARM',
      'END:VEVENT'
    );
  }

  const encoder = new TextEncoder();

  return lines
    .concat('END:VCALENDAR', '')
    .map(line => {
      let out = '';
      let length = 0;

      for (const c of line) {
        const n = encoder.encode(c).length;

        if (length + n > 75) {
          out += '\r\n ';
          length = 1;
        }

        out += c;
        length += n;
      }

      return out;
    })
    .join('\r\n');
}

const supportedZones =
  typeof Intl.supportedValuesOf === 'function'
    ? Intl.supportedValuesOf('timeZone')
    : [];

for (const z of new Set([
  'Europe/Copenhagen',
  'Europe/Riga',
  'UTC',
  Intl.DateTimeFormat().resolvedOptions().timeZone,
  zone,
  ...supportedZones
])) {
  const option = document.createElement('option');

  option.value = z;
  option.textContent = z.replaceAll('_', ' ');

  $('#zones').append(option);
}

$('#zones').value = zone;

$('#zones').onchange = () => {
  zone = $('#zones').value;
  localStorage.zone = zone;

  selected = todayCPH();

  render();
  sync();
};

$('#export').onclick = () => {
  if (!items.length) {
    alert('Add a reminder first.');
    return;
  }

  const a = document.createElement('a');

  a.href = URL.createObjectURL(
    new Blob(
      [calendarFile()],
      { type: 'text/calendar' }
    )
  );

  a.download = 'Bloom.ics';

  document.body.append(a);
  a.click();
  a.remove();

  setTimeout(
    () => URL.revokeObjectURL(a.href),
    60000
  );
};

const installed =
  window.navigator.standalone ||
  window.matchMedia(
    '(display-mode: standalone)'
  ).matches;

const compatible =
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window;

let reg = null;
let prepared = null;
let queue = Promise.resolve();
let regError = '';

const registration =
  'serviceWorker' in navigator &&
  location.protocol === 'https:'
    ? navigator.serviceWorker.register('/sw.js', {
        updateViaCache: 'none'
      })
      .then(() => navigator.serviceWorker.ready)
      .then(r => {
        reg = r;
        return r;
      })
      .catch(() => {
        regError = 'Service worker could not start.';
        return null;
      })
    : Promise.resolve(null);

function state(message) {
  const active = !!localStorage.alertID;

  $('#off').hidden = !active;
  $('#test').hidden = !active;

  $('#enable').textContent = prepared
    ? 'Confirm alerts'
    : active
      ? 'Refresh alerts'
      : 'Enable alerts';

  $('#codeLabel').hidden = !!localStorage.access;

  $('#info').textContent =
    message ||
    (
      active
        ? 'Alerts configured. Send a test to check delivery.'
        : 'Alerts are off.'
    );
}

async function api(path, body, access = localStorage.access) {
  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    15000
  );

  let res;

  try {
    res = await fetch('/api/' + path, {
      method: body ? 'POST' : 'GET',
      cache: 'no-store',
      headers: {
        Authorization: 'Bearer ' + (access || ''),
        'Content-Type': 'application/json'
      },
      body: body
        ? JSON.stringify(body)
        : undefined,
      signal: controller.signal
    });
  } catch {
    throw Error(
      'Cannot reach Bloom. Check your connection.'
    );
  } finally {
    clearTimeout(timeout);
  }

  if (res.status === 401) {
    delete localStorage.access;
    prepared = null;

    throw Error('Check the server access code.');
  }

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    throw Error(
      data.error ||
      'Server request failed (' + res.status + ').'
    );
  }

  return data;
}

function sync() {
  if (!localStorage.alertID || !localStorage.access) {
    return Promise.resolve(false);
  }

  queue = queue.then(async () => {
    const id = localStorage.alertID;

    if (!id) {
      return false;
    }

    const r = reg || await registration;

    const sub =
      r && await r.pushManager.getSubscription();

    if (!sub) {
      throw Error('Refresh alerts to reconnect.');
    }

    const { endpoint, keys } = sub.toJSON();

    const result = await api('schedule', {
      id,
      endpoint,
      keys,
      zone,
      events: items.map(
        ({ date, time, repeat, done }) => ({
          date,
          time,
          repeat,
          done: done.filter(
            d => d >= key(shift(todayCPH(), -1))
          )
        })
      )
    });

    $('#status').textContent = '';

    state(
      'Saved · ' +
      zone +
      ' · ' +
      (
        result.running
          ? 'Scheduler active'
          : 'Waiting for scheduler. Check your Cron Trigger.'
      )
    );

    return true;
  }).catch(e => {
    $('#status').textContent =
      'Saved locally. Alerts may use an older schedule. ' +
      e.message;

    state($('#status').textContent);

    return false;
  });

  return queue;
}

function handle(selector, action) {
  const el = $(selector);

  el.onclick = async () => {
    el.disabled = true;

    try {
      await action();
    } catch (e) {
      state(e.message || 'Something went wrong.');
    } finally {
      el.disabled = false;
    }
  };
}

function decode(s) {
  const x = s
    .replaceAll('-', '+')
    .replaceAll('_', '/');

  return Uint8Array.from(
    atob(
      x.padEnd(
        Math.ceil(x.length / 4) * 4,
        '='
      )
    ),
    c => c.charCodeAt(0)
  );
}

$('#bell').onclick = () => {
  $('#settings').showModal();
};

$('#code').oninput = () => {
  prepared = null;
  state();
};

handle('#enable', async () => {
  if (
    !compatible ||
    location.protocol !== 'https:' ||
    (
      /iPhone|iPad|iPod/.test(navigator.userAgent) &&
      !installed
    )
  ) {
    throw Error(
      'Use iOS 16.4 or newer and open Bloom from your Home Screen over HTTPS.'
    );
  }

  if (prepared && reg) {
    const { bytes, access } = prepared;

    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: bytes
    });

    if (!sub) {
      throw Error(
        'Could not subscribe to notifications.'
      );
    }

    localStorage.access = access;

    $('#code').value = '';

    localStorage.alertID ||= crypto.randomUUID();

    prepared = null;

    await sync();

    return;
  }

  const access =
    $('#code').value.trim() ||
    localStorage.access;

  if (!access) {
    throw Error(
      'Enter the access code set on the Bloom server.'
    );
  }

  if (Notification.permission === 'denied') {
    throw Error(
      'Notifications are blocked. Allow Bloom notifications in your device settings.'
    );
  }

  state('Connecting…');

  const r = reg || await registration;

  if (!r) {
    throw Error(
      regError || 'Service worker unavailable.'
    );
  }

  const { publicKey } = await api(
    'key',
    undefined,
    access
  );

  if (typeof publicKey !== 'string') {
    throw Error('The server did not return a push key.');
  }

  const bytes = decode(publicKey);

  const old = await r.pushManager.getSubscription();

  if (
    old &&
    String(
      new Uint8Array(
        old.options.applicationServerKey ||
        new ArrayBuffer(0)
      )
    ) === String(bytes)
  ) {
    localStorage.access = access;

    $('#code').value = '';

    localStorage.alertID ||= crypto.randomUUID();

    prepared = null;

    await sync();

    return;
  }

  if (old) {
    await old.unsubscribe();
  }

  prepared = { bytes, access };

  state(
    'Tap Confirm alerts, then allow notifications when prompted.'
  );
});

handle('#test', async () => {
  if (!await sync()) {
    throw Error('Refresh alerts before testing.');
  }

  await api('test', {
    id: localStorage.alertID
  });

  state(
    'Test accepted by the push service. Check Notification Centre.'
  );
});

handle('#off', async () => {
  await queue;

  if (localStorage.alertID && localStorage.access) {
    await api('off', {
      id: localStorage.alertID
    });
  }

  const r = reg || await registration;

  const sub =
    r && await r.pushManager.getSubscription();

  if (sub) {
    await sub.unsubscribe();
  }

  delete localStorage.alertID;
  delete localStorage.access;

  prepared = null;

  $('#status').textContent = '';

  state();
});

window.addEventListener('online', sync);

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    render();
    sync();
  }
});

render();
state();
sync();
`
  ],

  '/': [
    'text/html; charset=utf-8',
    String.raw`
<!DOCTYPE html>
<html lang="en">

<head>
  <meta charset="utf-8">

  <meta
    name="viewport"
    content="width=device-width, initial-scale=1, viewport-fit=cover"
  >

  <title>Bloom • Health Planner</title>

  <link
    rel="manifest"
    href="/manifest.webmanifest"
  >

  <link
    rel="apple-touch-icon"
    href="/icon.png"
  >

  <meta name="theme-color" content="#faf9f5">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="Bloom">

  <style>
    * {
      box-sizing: border-box;
    }

    body {
      margin: auto;
      max-width: 980px;
      padding:
        calc(22px + env(safe-area-inset-top))
        5%
        calc(80px + env(safe-area-inset-bottom));
      background: #faf9f5;
      color: #183e36;
      font: 16px -apple-system, BlinkMacSystemFont,
            "DejaVu Sans", sans-serif;
    }

    button, input, select {
      font: inherit;
      color: inherit;
      border: none;
      border-radius: 14px;
      background: white;
      padding: 12px;
      min-height: 44px;
      min-width: 0;
    }

    button {
      cursor: pointer;
      font-weight: 600;
      touch-action: manipulation;
      transition: transform .15s, opacity .15s;
    }

    button:active {
      transform: scale(.97);
    }

    button:disabled {
      opacity: .55;
      cursor: wait;
    }

    header, nav, .line, .row, .hero {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    header {
      font: bold 29px Georgia, serif;
    }

    header img {
      width: 39px;
      border-radius: 13px;
    }

    header button, nav button {
      border: 1px solid #dedfd7;
    }

    svg {
      width: 22px;
      vertical-align: middle;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.8;
      stroke-linecap: round;
      stroke-linejoin: round;
    }

    .hero {
      margin: 24px 0;
      background: #174e42;
      color: white;
      border-radius: 26px;
      position: relative;
      overflow: hidden;
      padding: 28px;
      min-height: 174px;
    }

    .hero > div {
      z-index: 1;
    }

    .hero svg {
      position: absolute;
      right: -16px;
      bottom: -16px;
      width: 210px;
      stroke: none;
    }

    h1 {
      font: normal clamp(32px, 5vw, 46px) Georgia;
      margin: 9px 0 16px;
      letter-spacing: -1px;
    }

    small {
      font-size: 13px;
      color: #516b62;
    }

    .hero small {
      color: #d5eedf;
      letter-spacing: 1.6px;
      font-weight: bold;
    }

    .hero span {
      font-size: 14px;
    }

    nav {
      margin: 0 0 14px;
    }

    nav button {
      padding: 10px;
    }

    #month {
      font-weight: 650;
    }

    #week {
      display: grid;
      grid-template-columns: repeat(7, 1fr);
      gap: 6px;
    }

    #week button {
      padding: 12px 0 8px;
      font-size: 18px;
      border: 1px solid #e8e8df;
    }

    #week small {
      display: block;
      margin-bottom: 8px;
      font-weight: 400;
    }

    #week i {
      display: block;
      height: 5px;
      width: 5px;
      border-radius: 100%;
      margin: 7px auto 0;
    }

    #week .active, .primary {
      background: #194f43;
      color: white;
    }

    #week .active small {
      color: white;
    }

    #week .today {
      border-color: #194f43;
    }

    h2 {
      font: normal 26px Georgia;
      margin: 0;
    }

    .toolbar {
      margin: 28px 0 16px;
    }

    .tabs {
      display: flex;
      background: #e9ede6;
      padding: 3px;
      border-radius: 14px;
    }

    .tabs button {
      background: transparent;
      font-size: 14px;
      padding: 8px 13px;
      min-height: 36px;
    }

    .tabs .on {
      background: white;
      box-shadow: 0 1px 5px #1232;
    }

    .row, .empty {
      background: white;
      padding: 16px;
      border: 1px solid #e8e8df;
      border-radius: 19px;
      margin: 9px 0;
    }

    .empty {
      text-align: center;
      padding: 30px 12px;
    }

    .empty p {
      color: #516b62;
      line-height: 1.5;
      margin: 8px auto 16px;
    }

    .empty img {
      width: 48px;
      border-radius: 50%;
      margin-bottom: 10px;
    }

    .edit {
      flex: 1;
      text-align: left;
      overflow-wrap: anywhere;
      padding: 4px;
    }

    .edit small {
      display: block;
      margin-top: 6px;
      font-weight: 400;
    }

    .badge {
      border-radius: 16px;
      padding: 12px;
    }

    .check {
      padding: 8px;
      background: transparent;
    }

    .check span {
      display: block;
      border: 2px solid #aec5b9;
      width: 27px;
      height: 27px;
      border-radius: 50%;
      line-height: 23px;
    }

    .done span {
      background: #194f43;
      color: white;
    }

    .done b {
      text-decoration: line-through;
      color: #61776d;
    }

    #add {
      background: #ffbf96;
      padding: 12px 16px;
    }

    .day {
      display: block;
      background: transparent;
      padding: 10px 0;
      width: 100%;
      text-align: left;
      margin-top: 12px;
    }

    .day small {
      float: right;
    }

    dialog {
      border: none;
      border-radius: 24px;
      color: inherit;
      width: min(420px, 94%);
      padding: 24px;
      background: #faf9f5;
      max-height: 88vh;
      max-height: 88dvh;
      overflow: auto;
    }

    dialog::backdrop {
      background: #092a2477;
    }

    label {
      display: block;
      margin: 16px 0;
      font-size: 14px;
    }

    input, select {
      display: block;
      width: 100%;
      margin-top: 5px;
      font-size: 16px;
      border: 1px solid #dae2dc;
    }

    dialog .primary, #test {
      width: 100%;
      margin-top: 10px;
    }

    #remove {
      color: #a03929;
      width: 100%;
      margin-top: 12px;
    }

    p {
      line-height: 1.5;
    }

    #status {
      color: #944025;
      line-height: 1.5;
    }

    #settings button:not(.line button) {
      width: 100%;
      margin-top: 10px;
    }

    #settings h3 {
      margin: 22px 0 6px;
    }

    #settings small {
      display: block;
      line-height: 1.55;
    }

    #settings p {
      font-size: 15px;
    }

    #off {
      color: #963921;
    }

    #city {
      max-width: 175px;
      overflow-wrap: anywhere;
      letter-spacing: 1px;
      font-size: 13px;
    }

    #bell {
      display: flex;
      align-items: center;
      gap: 7px;
      font: 600 14px system-ui;
    }

    #editZone {
      overflow-wrap: anywhere;
    }

    input[type=time],
    input[type=date] {
      min-height: 48px;
      display: block;
      -webkit-appearance: none;
    }

    [hidden] {
      display: none !important;
    }

    @media (min-width: 800px) {
      body {
        padding-inline: 32px;
      }

      .hero svg {
        width: 268px;
        right: 32px;
      }
    }

    @media (max-width: 500px) {
      .hero {
        padding: 19px;
      }

      .hero svg {
        width: 145px;
        right: -24px;
      }

      .hero span {
        display: block;
        max-width: 180px;
      }

      #week {
        gap: 3px;
      }

      nav {
        font-size: 14px;
      }

      .row {
        padding: 10px;
      }

      .tabs button {
        padding: 8px;
      }

      .toolbar h2 {
        font-size: 23px;
      }
    }
  </style>
</head>

<body>

  <header>
    <div class="line">
      <img src="/icon.png" alt="">
      Bloom
    </div>

    <button id="bell" aria-label="Settings and alerts">
      <svg viewBox="0 0 24 24">
        <path d="M5 10a7 7 0 0 1 14 0q0 5 2 7H3q2-2 2-7M10 21h4"/>
      </svg>
      Settings
    </button>
  </header>

  <section class="hero">
    <div>
      <small>
        <span id="city"></span>
      </small>

      <h1>Your week</h1>

      <span id="progress"></span>
    </div>

    <svg viewBox="0 0 210 200" aria-hidden="true">
      <path
        fill="#94cfa6"
        d="M126 210Q41 201 25 113Q98 116 126 210M133 210Q133 116 215 103Q214 186 133 210"
      />

      <path
        stroke="#bce6a0"
        stroke-width="5"
        d="M132 202Q102 137 124 77"
      />

      <g fill="#ffbc91" transform="translate(126 76)">
        <ellipse rx="23" ry="62"/>
        <ellipse rx="23" ry="62" transform="rotate(45)"/>
        <ellipse rx="23" ry="62" transform="rotate(90)"/>
        <ellipse rx="23" ry="62" transform="rotate(135)"/>
        <circle r="23" fill="#ffdf77"/>
      </g>

      <path
        fill="#fff5cb"
        d="M30 30q0 20 16 20-16 0-16 20 0-20-16-20 16 0 16-20"
      />
    </svg>
  </section>

  <nav>
    <strong id="month"></strong>

    <div class="line">
      <button id="today">Today</button>

      <button id="prev" aria-label="Previous week">
        ‹
      </button>

      <button id="next" aria-label="Next week">
        ›
      </button>
    </div>
  </nav>

  <div id="week"></div>

  <div class="line toolbar">
    <h2 id="heading"></h2>

    <div class="tabs">
      <button id="day">Day</button>
      <button id="all">Week</button>
    </div>

    <button id="add">＋ Add</button>
  </div>

  <div id="status" role="status"></div>

  <main></main>

  <dialog id="editor">
    <form id="editorForm">

      <div class="line">
        <h2 id="title"></h2>

        <button
          type="button"
          data-close
          aria-label="Close"
        >
          ×
        </button>
      </div>

      <label>
        Name
        <input
          required
          maxlength="70"
          id="nameField"
          placeholder="e.g. Dental checkup"
        >
      </label>

      <label>
        Category

        <select id="category">
          <option>Vitamin</option>
          <option>Medicine</option>
          <option>Appointment</option>
          <option>Other</option>
        </select>
      </label>

      <label>
        Date

        <input
          type="date"
          required
          id="dateField"
          min="2000-01-01"
          max="2099-12-31"
        >
      </label>

      <label>
        Time · <span id="editZone"></span>

        <input
          type="time"
          required
          id="timeField"
        >
      </label>

      <label>
        Repeat

        <select id="repeat">
          <option>Once</option>
          <option>Daily</option>
          <option>Weekly</option>
        </select>
      </label>

      <small>
        Edits and deletion apply to the entire series.
        Changing the schedule resets completion history.
      </small>

      <button class="primary" type="submit">
        Save reminder
      </button>

      <button type="button" id="remove">
        Delete reminder
      </button>

    </form>
  </dialog>

  <dialog id="settings">

    <div class="line">
      <h2>Settings</h2>

      <button
        type="button"
        data-close
        aria-label="Close"
      >
        ×
      </button>
    </div>

    <label>
      Time zone
      <select id="zones"></select>
    </label>

    <small>
      Changing zones keeps the same clock times
      for all reminders.
    </small>

    <h3>iPhone notifications</h3>

    <small>
      In Safari, tap Share → Add to Home Screen.
      Open Bloom from its icon.
      Alerts require internet.
      Reminder names stay on this device.
      The server receives times, repeat rules,
      completion dates and push subscription details.
    </small>

    <p role="status" id="info"></p>

    <label id="codeLabel">
      Server access code

      <input
        type="password"
        id="code"
        autocomplete="off"
        autocapitalize="none"
        spellcheck="false"
      >
    </label>

    <button class="primary" id="enable">
      Enable alerts
    </button>

    <button id="test" hidden>
      Send test alert
    </button>

    <button id="off" hidden>
      Turn off alerts
    </button>

    <h3>Calendar backup</h3>

    <small>
      Export a copy with alerts in the selected zone.
      The file includes reminder names.
      Changes here will not update imported events.
    </small>

    <button id="export">
      Download Calendar file
    </button>

  </dialog>

  <script src="/app.js" defer></script>

</body>
</html>
`
  ]
};
