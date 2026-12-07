const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');
const source = fs.readFileSync(path.join(__dirname, 'page.tsx'), 'utf8').replace(/\r\n/g, '\n');
function between(a, b) {
  const start = source.indexOf(a), end = source.indexOf(b, start + a.length);
  assert.ok(start >= 0 && end > start, `${a} / ${b}`);
  return source.slice(start, end);
}
function compile(s) {
  return ts.transpileModule(s, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
}
// Extract complete implementation of the real normalizer, selector, early restoration and late draft effect.
const normalizeStart = source.indexOf('function normalizeSettingsTabId(');
const normalizeEnd = source.indexOf('\n}', normalizeStart) + 2;
const navigation = between('  const settingsNavigationKey =', '  const tabs =');
const restoration = between('  useEffect(() => {\n    if (!configDraftStorageKey || typeof window === "undefined") return;\n    if (hasRestoredLocalDraftRef.current) return;', '  const persistConfiguracoesDraft =');
function navigationHarness(storage, scope) {
  const frames = [], effects = [];
  let current = 'geral', scrolls = 0;
  const ctx = {
    configDraftStorageKey: scope,
    useCallback: f => f,
    useLayoutEffect: f => f(),
    useEffect: f => effects.push(f),
    userSelectedSettingsTabRef: { current: false },
    hasRestoredLocalDraftRef: { current: false },
    hasInitializedLocalDraftRef: { current: false },
    mountedSettingsRef: { current: true },
    loading: true,
    hasLoadedPageData: false,
    setActiveTab: tab => { current = tab; },
    readFromLocalStorageSafe: key => storage.get(key) ?? null,
    persistToLocalStorageSafe: (key, value) => storage.set(key, value),
    removeFromLocalStorageSafe: key => storage.delete(key),
    window: { requestAnimationFrame: f => frames.push(f), scrollTo: () => { scrolls++; } },
    console: { error: err => { throw new Error(String(err)); } },
  };
  vm.createContext(ctx);
  vm.runInContext(compile(source.slice(normalizeStart, normalizeEnd) + '\n' + navigation + restoration + '\nglobalThis.select = selectSettingsTab;'), ctx);
  return { select: tab => ctx.select(tab), get tab() { return current; }, get scrolls() { return scrolls; }, get restored() { return ctx.hasRestoredLocalDraftRef.current; }, finish: (success = true) => { ctx.loading = false; ctx.hasLoadedPageData = success; effects.forEach(f => f()); }, flushFrames: () => { while (frames.length) frames.shift()(); } };
}
test('manual tab chosen during initial read survives late draft restoration', () => {
  const storage = new Map([['org:A', JSON.stringify({ activeTab: 'geral', scrollY: 110 })]]);
  const h = navigationHarness(storage, 'org:A');
  h.select('catalogo'); h.finish(); h.flushFrames();
  assert.equal(h.tab, 'catalogo'); assert.equal(h.scrolls, 0);
});
test('guard remount reads latest explicit navigation before late draft and does not jump back', () => {
  const storage = new Map([['org:A', JSON.stringify({ activeTab: 'geral', scrollY: 100 })]]);
  navigationHarness(storage, 'org:A').select('catalogo');
  const remount = navigationHarness(storage, 'org:A');
  assert.equal(remount.tab, 'catalogo'); remount.finish(); remount.flushFrames();
  assert.equal(remount.tab, 'catalogo'); assert.equal(remount.scrolls, 0);
});
test('navigation is scoped to organization and store', () => {
  const storage = new Map(); navigationHarness(storage, 'org:A').select('catalogo');
  assert.equal(navigationHarness(storage, 'org:B').tab, 'geral');
  assert.equal(navigationHarness(storage, 'other:A').tab, 'geral');
});
test('legacy draft remains restorable without explicit selection', () => {
  const storage = new Map([['org:A', JSON.stringify({ activeTab: 'estrategia', scrollY: 10 })]]);
  const h = navigationHarness(storage, 'org:A'); h.finish(); h.flushFrames();
  assert.equal(h.tab, 'comercial'); assert.equal(h.scrolls, 1);
});
test('queued legacy scroll cannot override a newer selection', () => {
  const storage = new Map([['org:A', JSON.stringify({ activeTab: 'geral', scrollY: 10 })]]);
  const h = navigationHarness(storage, 'org:A'); h.finish(); h.select('catalogo'); h.flushFrames();
  assert.equal(h.tab, 'catalogo'); assert.equal(h.scrolls, 0);
});
test('failed load does not restore financial/operational drafts as if the data were read', () => {
  const h = navigationHarness(new Map([['org:A', JSON.stringify({ activeTab: 'geral' })]]), 'org:A');
  h.select('catalogo'); h.finish(false);
  assert.equal(h.tab, 'catalogo'); assert.equal(h.restored, false);
});
function sectionHarness(core, props) {
  const block = between('function SectionBlock({', 'function PreparedEditButton(');
  const jsx = (type, props) => ({type, props});
  const ctx = { exports: {}, require: id => { assert.equal(id, 'react/jsx-runtime'); return {jsx, jsxs: jsx}; }, useContext: () => core, SettingsReadContext: {}, SettingsVisualIcon: () => null, settingsVisualStatusClass: () => 'confirmed-tone', settingsVisualStatusLabel: (_, status) => status, props };
  vm.createContext(ctx); vm.runInContext(compile(block + '\nglobalThis.result = SectionBlock(props);'), ctx);
  return JSON.stringify(ctx.result);
}
test('unread cards never render incomplete/complete or editing controls', () => {
  const props = {title:'Card', status:'Incompleto', actions:'Editar agora', children:'valor real'};
  const rendered = sectionHarness('loading', props);
  assert.match(rendered, /Carregando/); assert.doesNotMatch(rendered, /Incompleto|Editar agora|valor real/);
  const failed = sectionHarness('unavailable', {...props, status:'Completo'});
  assert.match(failed, /Não foi possível verificar/); assert.doesNotMatch(failed, /Completo|Editar agora/);
  assert.match(sectionHarness('ready', props), /Incompleto/);
});
test('catalog browse links remain usable while independent status is not read', () => {
  const rendered = sectionHarness('loading', {title:'Catálogo', status:'0 itens', browseWhileReading:true, children:'Catálogo links'});
  assert.match(rendered, /Catálogo links/); assert.doesNotMatch(rendered, /0 itens/);
  assert.match(source, /count=\{coreReadState === "ready" \? counts\.pools : undefined\}/);
});
test('secondary read state does not falsify a completed main read', () => {
  const props = {title:'WhatsApp', status:'Ainda não conectado', children:'desconectado', readState:'loading'};
  assert.doesNotMatch(sectionHarness('ready', props), /Ainda não conectado|desconectado/);
  assert.match(sectionHarness('ready', {...props, readState:'ready'}), /Ainda não conectado/);
});
test('loader eliminates unused photo reads but preserves catalog operations, scope and actual core authority reads', () => {
  const load = between('  const fetchPageData = useCallback(async () => {', '  const upsertConfigAnswers =');
  assert.doesNotMatch(load, /\.from\("pool_photos"\)|\.from\("store_catalog_item_photos"\)/);
  assert.doesNotMatch(source, /catalogQuality|CatalogQualityState/);
  assert.match(source, /\.from\("pool_photos"\)/); assert.match(source, /\.from\("store_catalog_item_photos"\)/);
  const first = load.indexOf('] = await Promise.all(['), end = load.indexOf('if (poolsResult.error)');
  assert.ok(load.indexOf('.from("store_import_file_items")', first) < end);
  assert.match(load, /\.from\("store_import_files"\)[\s\S]*?\.eq\("organization_id", organizationId\)[\s\S]*?\.eq\("store_id", activeStoreId\)/);
  assert.match(load, /setHasLoadedPageData\(true\);\s*setLoading\(false\);\s*await Promise\.all\(\[/);
  assert.match(load, /if \(!isCurrent\(\)\) return;\s*const nextAnswers/);
  assert.match(load, /if \(isCurrent\(\)\) setLoading\(false\)/);
  assert.match(source, /<ConfiguracoesScopedPage key=\{`\$\{organizationId\}:\$\{activeStoreId\}`\}/);
});
test('discarded mount does not launch a duplicate initial batch', async () => {
  const block = between('  useEffect(() => {\n    let cancelled = false;\n    // A discarded mount', '  useEffect(() => {\n    if (lastConfigDraftStorageKeyRef.current');
  const effects = []; let core = 0, contracts = 0;
  const ctx = {useEffect: f => effects.push(f), fetchPageData: () => {core++;}, fetchStoreContractTemplates: () => {contracts++;}};
  vm.createContext(ctx); vm.runInContext(compile(block), ctx);
  effects.map(f => f()).forEach(cleanup => cleanup());
  effects.forEach(f => f()); await Promise.resolve(); await Promise.resolve();
  assert.equal(core, 1); assert.equal(contracts, 1);
});
