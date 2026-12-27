'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const code = fs.readFileSync(path.join(__dirname, '../../amida/common.js'), 'utf8');

const jwt = (sec, id = '') =>
  'x.' + Buffer.from(JSON.stringify({ email: 'a@example.com', exp: Math.floor(Date.now() / 1000) + sec, id })).toString('base64') + '.y';

/** 1つのブラウザ（localStorage を共有）の中の画面を作る。server(url, opts) が { status, body } を返す */
function openTab(store, server) {
  const calls = [];
  const el = () => ({ style: {}, classList: { toggle() {} }, append() {} });
  const ctx = {
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = String(v)), removeItem: (k) => delete store[k] },
    location: { hash: '', origin: 'https://example.com', pathname: '/t.html', search: '' },
    history: { replaceState() {} },
    document: { title: 't', body: el(), createElement: el, getElementById: () => null, querySelector: el },
    navigator: {}, Event, AbortController, URLSearchParams, atob, clearTimeout,
    setTimeout: (f, ms) => setTimeout(f, ms > 1000 ? ms : 0),
    setInterval() {},
    addEventListener() {}, dispatchEvent: (e) => calls.push(e.type),
    fetch: async (url, opts) => {
      calls.push(`${opts.method || 'GET'} ${url.replace('https://db', '').split('?')[0]}`);
      const { status = 200, body = [] } = await server(url, opts);
      return { status, ok: status < 300, text: async () => JSON.stringify(body) };
    },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(code + '\nlet SB_URL = "https://db", SB_KEY = "anon";Object.assign(window, { _AUTH, sbRequest, latestLogs });', ctx);
  return { auth: ctx._AUTH, request: ctx.sbRequest, latestLogs: ctx.latestLogs, calls, ctx };
}
/** 本物と同じく、有効なログインだけを受け付け、延長の鍵を1回で使い切るサーバー */
function newServer() {
  const s = { valid: null, rt: 'r1', n: 1, revoked: false };
  s.handle = async (url, opts) => {
    if (url.includes('/auth/v1/token')) {
      if (s.revoked || JSON.parse(opts.body).refresh_token !== s.rt) return { status: 400, body: { msg: 'invalid' } };
      s.rt = 'r' + ++s.n;
      s.valid = jwt(3600, s.rt);
      return { body: { access_token: s.valid, refresh_token: s.rt } };
    }
    if (opts.headers.Authorization !== 'Bearer ' + s.valid) return { status: 401, body: 'JWT expired' };
    return { body: url.includes('user_approvals') ? [{ status: 'approved' }] : [{ ok: 1 }] };
  };
  return s;
}

test('期限切れのまま開いても、延長してそのまま使える', async () => {
  const s = newServer(), store = { amida_at: jwt(-10), amida_rt: 'r1' };
  const t = openTab(store, s.handle);
  await t.auth.init();
  assert.equal(t.auth.approved, true);
  assert.equal(store.amida_rt, 'r2');
  assert.equal((await t.request('amida_sessions')).res.status, 200);
});

test('使っている間に拒否されたら、延長して1回でやり直す', async () => {
  const s = newServer(), at = (s.valid = jwt(3600)), t = openTab({ amida_at: at, amida_rt: 'r1' }, s.handle);
  await t.auth.init();
  s.valid = 'expired';
  t.calls.length = 0;
  const all = await Promise.all([t.request('amida_sessions'), t.request('amida_period_logs')]);
  assert.deepEqual(all.map((r) => r.res.status), [200, 200]);
  assert.equal(t.calls.filter((c) => c.includes('/token')).length, 1); // 同時に失敗しても延長は1回
});

test('別の画面が先に延長していたら、鍵を使わずそのログインを使う', async () => {
  const s = newServer(), old = (s.valid = jwt(3600)), store = { amida_at: old, amida_rt: 'r1' };
  const a = openTab(store, s.handle), b = openTab(store, s.handle);
  await a.auth.init();
  await b.auth.init();
  s.valid = 'expired';
  await a.request('amida_sessions');
  b.calls.length = 0;
  assert.equal((await b.request('amida_sessions')).res.status, 200);
  assert.equal(b.calls.some((c) => c.includes('/token')), false);
});

test('延長できないときはログインを求め、ログインし直すと再開できる', async () => {
  const s = newServer(), store = { amida_at: (s.valid = jwt(3600)), amida_rt: 'r1' }, t = openTab(store, s.handle);
  await t.auth.init();
  [s.valid, s.revoked] = ['expired', true];
  await assert.rejects(t.request('amida_sessions'), (e) => e.login === true);
  assert.equal(t.auth.needsLogin, true);
  assert.equal(t.auth.approved, true); // 画面は閉じない
  store.amida_at = s.valid = jwt(3600, 'new');
  assert.equal((await t.request('amida_sessions')).res.status, 200);
  assert.equal(t.auth.needsLogin, false);
  assert.ok(t.calls.includes('amida:login'));
});

test('通信できないだけなら、ログインを捨てない', async () => {
  const s = newServer(), store = { amida_at: jwt(-10), amida_rt: 'r1', amida_ok: '{"email":"a@example.com","admin":false}' };
  let down = true;
  const t = openTab(store, async (...a) => { if (down) throw new TypeError('Failed to fetch'); return s.handle(...a); });
  await t.auth.init();
  assert.equal(t.auth.approved, true);
  await assert.rejects(t.request('amida_sessions'), (e) => e.network === true && !e.login);
  assert.equal(store.amida_rt, 'r1');
  down = false;
  assert.equal((await t.request('amida_sessions')).res.status, 200);
});

test('読み込みは一瞬の途切れなら自動でやり直し、書き込みは二重に送らない', async () => {
  const s = newServer(), t0 = { amida_at: (s.valid = jwt(3600)), amida_rt: 'r1' };
  let drop = 0;
  const t = openTab(t0, async (...a) => { if (drop-- > 0) throw new TypeError('Failed to fetch'); return s.handle(...a); });
  await t.auth.init();
  drop = 1;
  assert.equal((await t.request('amida_sessions')).res.status, 200);
  drop = 1;
  await assert.rejects(t.request('amida_sessions', { method: 'POST', body: '{}' }), (e) => e.network === true);
});

test('端末の時計が進んでいても、通信のたびに延長しない', async () => {
  const s = newServer(), t = openTab({ amida_at: jwt(-10), amida_rt: 'r1' }, (url, opts) => s.handle(url, opts));
  const real = Date.now;
  t.ctx.Date = class extends Date { static now() { return real() + 9e6; } };
  await t.auth.init();
  t.calls.length = 0;
  for (let i = 0; i < 3; i++) await t.request('amida_sessions');
  assert.equal(t.calls.some((c) => c.includes('/token')), false);
});

test('重複した集計ログは最後に保存したものだけを使う', () => {
  const { latestLogs } = openTab({}, null);
  const got = latestLogs([{ period: 1, v: 1 }, { period: 1, v: 2 }, { period: 2, v: 3 }]);
  assert.equal(JSON.stringify(got), '[{"period":1,"v":2},{"period":2,"v":3}]');
  assert.equal(latestLogs(null).length, 0);
});

test('別の画面の新しい鍵が遅れて届いても、ログイン切れにしない', async () => {
  const s = newServer(), store = { amida_at: (s.valid = jwt(3600)), amida_rt: 'old' };
  s.rt = 'r1';
  const t = openTab(store, async (url, opts) => {
    const reply = await s.handle(url, opts);
    if (url.includes('/token')) store.amida_rt = s.rt; // 拒否されたあとに、別の画面の鍵が届く
    return reply;
  });
  await t.auth.init();
  s.valid = 'expired';
  assert.equal((await t.request('amida_sessions')).res.status, 200);
  assert.equal(t.auth.needsLogin, false);
});
