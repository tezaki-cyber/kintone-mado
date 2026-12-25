// 試験: node --test(番号は例。4500000・4580000 は架空)
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path'), vm = require('vm');
const K = require('./features/jancheck855.js');

const full = b => { let s = 0; [...b].forEach((c, i) => { s += Number(c) * (i % 2 ? 3 : 1); }); return b + (10 - s % 10) % 10; };
const OEM = full('458000000010'), OEM2 = full('458000000011'), BCR = full('450000000010'), OWN = ['450000000'];
const rec = o => ({ パックJAN: OEM, 商品名: '(例)アクスタ', 税込価格: '1650', プライズコード: '', ハウスJAN: '', ...o });
const keys = (now, old, own = OWN) => Object.keys(K.check(now, old, own).errors);

test('正しい先方の JAN は通る', () => assert.deepEqual(K.check(rec(), null, OWN), { errors: {}, ask: false }));
test('桁・最後の数字・BCR の番号・空欄を止める', () => {
  assert.deepEqual(keys(rec({ パックJAN: OEM.slice(0, 12) }), null), ['パックJAN']);
  assert.deepEqual(keys(rec({ パックJAN: OEM + '0' }), null), ['パックJAN']);
  assert.deepEqual(keys(rec({ パックJAN: OEM.slice(0, 12) + (Number(OEM[12]) + 1) % 10 }), null), ['パックJAN']);
  assert.match(K.check(rec({ パックJAN: BCR }), null, OWN).errors['パックJAN'], /BCR の番号/);
  assert.deepEqual(keys(rec({ パックJAN: '', 商品名: '', 税込価格: '' }), null), ['パックJAN', '商品名']);
  assert.deepEqual(keys(rec({ 商品名: '', 税込価格: '0' }), null), ['商品名', '税込価格']);
});
test('プライズコード・ハウスJAN だけの登録は、JAN と税込が空でも通る', () => {
  assert.deepEqual(keys(rec({ パックJAN: '', 税込価格: '', プライズコード: 'BCR000001PZ' }), null), []);
  assert.deepEqual(keys(rec({ パックJAN: '', 税込価格: '', ハウスJAN: 'KUJIROAD00001' }), null), []);
});
test('編集は、変えた欄だけ確かめる', () => {
  const old = rec({ パックJAN: BCR, 税込価格: '' });
  assert.deepEqual(keys({ ...old, 商品名: '(例)直した名前' }, old), []);
  assert.deepEqual(keys({ ...old, 商品名: '' }, old), ['商品名']);
  assert.deepEqual(keys(rec({ パックJAN: '' }), rec()), ['パックJAN']);
  assert.deepEqual(keys(rec({ 税込価格: '' }), rec()), ['税込価格']);
  assert.deepEqual(keys(rec({ パックJAN: BCR }), rec()), ['パックJAN']);
});
test('企業コードが取れないときは本人に聞く。形のまちがいは聞かずに止める', () => {
  assert.deepEqual(K.check(rec(), null, null), { errors: {}, ask: true });
  assert.equal(K.check(rec({ パックJAN: '123' }), null, null).ask, false);
});

// 窓口(mado.js)から読み込んで、保存を押すところまで
async function screen(show, { api = true, ok = true, app = 855 } = {}) {
  const hs = [], calls = [], loaded = [], asked = [];
  const w = { console, setTimeout, clearTimeout, AbortController, Promise, BCR_MADO_CONFIG: { key: 'x', base: './' },
    confirm: m => { asked.push(m); return ok; },
    fetch: async (u, o) => { calls.push(JSON.parse(o.body).action); if (!api) throw new Error('x'); return { ok: true, json: async () => ({ bands: [{ prefix: OWN[0], status: '使用中' }] }) }; },
    kintone: { app: { getId: () => app, record: { setFieldShown() {} } }, events: { on: (t, f) => [].concat(t).forEach(x => hs.push([x, f])) } } };
  w.window = w;
  w.document = { currentScript: null, createElement: () => ({}), head: { appendChild: s => { const f = s.src.replace('./', '').split('?')[0]; loaded.push(f); setImmediate(() => { vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), w); s.onload(); }); } } };
  vm.createContext(w);
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'mado.js'), 'utf8'), w);
  const fire = async ev => { for (const [t, f] of [...hs]) if (t === ev.type) ev = await f(ev) || ev; return ev; };
  const wrap = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { value: v }]));
  await fire({ type: show.type, recordId: show.id, record: wrap(show.rec || rec()) });
  await new Promise(r => setTimeout(r, 30));
  return { save: (type, o, id) => fire({ type, recordId: id, record: wrap(o) }), calls, loaded, asked, hs };
}
test('登録の画面: 良い番号は通り、BCR の番号は欄に赤い文を出して止まる', async () => {
  const s = await screen({ type: 'app.record.create.show' });
  assert.equal((await s.save('app.record.create.submit', rec())).error, undefined);
  const bad = await s.save('app.record.create.submit', rec({ パックJAN: BCR }));
  assert.match(bad.error, /BCR の番号/); assert.match(bad.record['パックJAN'].error, /BCR の番号/);
  assert.deepEqual(s.calls, ['jan_bands_level']);   // サーバーに聞くのは1回だけ
});
test('サーバーが答えないとき: OK なら保存・キャンセルなら止まる', async () => {
  const a = await screen({ type: 'app.record.create.show' }, { api: false });
  assert.equal((await a.save('app.record.create.submit', rec())).error, undefined); assert.equal(a.asked.length, 1);
  const b = await screen({ type: 'app.record.create.show' }, { api: false, ok: false });
  assert.match((await b.save('app.record.create.submit', rec())).error, /やめました/);
});
test('編集の画面と一覧の行の編集', async () => {
  for (const [show, sub] of [['app.record.edit.show', 'app.record.edit.submit'], ['app.record.index.edit.show', 'app.record.index.edit.submit']]) {
    const s = await screen({ type: show, id: 5 });
    assert.equal((await s.save(sub, rec({ 商品名: '(例)別の名前' }), 5)).error, undefined);
    assert.match((await s.save(sub, rec({ パックJAN: OEM2.slice(0, 12) }), 5)).error, /13桁/);
  }
});
test('ほかのアプリでは読み込まない', async () => {
  const s = await screen({ type: 'app.record.create.show' }, { app: 867 });
  assert.deepEqual(s.loaded, []);
});
