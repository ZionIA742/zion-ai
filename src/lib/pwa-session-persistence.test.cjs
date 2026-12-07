const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const ts = require('typescript');
const root = process.cwd();
function source(file) { return readFileSync(path.join(root,file),'utf8'); }
function load(file, mocks, append = '') {
  const result = ts.transpileModule(source(file) + '\n' + append, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    reportDiagnostics: true, fileName: file,
  });
  assert.deepEqual((result.diagnostics || []).filter(d => d.category === ts.DiagnosticCategory.Error), []);
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', result.outputText)(name => {
    assert.ok(Object.hasOwn(mocks, name), `unexpected import ${name}`);
    return mocks[name];
  }, mod, mod.exports);
  return mod.exports;
}
const origin = 'https://zion.example';
const prefix = 'sb-test-auth-token';
const options = { path: '/', sameSite: 'lax', secure: true, maxAge: 34560000 };
function request(pathname, cookies = [], search = '') {
  const headers = new Headers();
  const map = new Map(cookies.map(c => [c.name, c.value]));
  function sync() { headers.set('cookie', Array.from(map, ([k,v]) => `${k}=${v}`).join('; ')); }
  sync();
  return { url: origin + pathname + search, nextUrl: { pathname, search }, headers,
    cookies: { getAll: () => Array.from(map, ([name,value]) => ({name,value})), set(name,value) { map.set(name,value); sync(); } } };
}
function response(kind, location, config) {
  const map = new Map();
  return { kind, location, headers: new Headers(), requestHeaders: config?.request ? new Headers(config.request.headers) : undefined,
    cookies: { getAll: () => Array.from(map.values()), set(name,value,opts) {
      const cookie = typeof name === 'object' ? name : {name,value,...opts}; map.set(cookie.name,cookie);
    } } };
}
const NextResponse = { next: cfg => response('next',null,cfg), redirect: url => response('redirect',String(url)) };
// Only the policy dependency is simulated. The actual middleware and cookie adapter run.
// Production policy is tested separately by account-access-pwa-assets.test.ts.
function policy(p,s) {
  if (['/login','/zion-admin/login','/zion.webmanifest','/zion-admin.webmanifest'].includes(p)) return {action:'next',destination:null};
  if(s==='authenticated') return {action:'next',destination:null};
  return {action:'redirect', destination:s==='unavailable'?'/account/access-unavailable':p.startsWith('/zion-admin')?'/zion-admin/login':'/login',preserveRedirectTo:true};
}
function middlewareHarness(userFn) {
  let calls = 0;
  const exports = load('middleware.ts', {
    'next/server': { NextResponse },
    '@supabase/ssr': { createServerClient(_url,_key,{cookies}) { calls++; return {auth:{getUser:()=>userFn(cookies)}}; } },
    './src/lib/account-access-middleware-policy': { resolveAccountAccessMiddlewarePolicy: policy },
  });
  return { ...exports, calls:()=>calls };
}
const good = {data:{user:{id:'synthetic-user'}},error:null};
const oldChunks = Array.from({length:7}, (_,i)=>({name:`${prefix}.${i}`,value:`old${i}`}));
for (const launch of ['/dashboard','/zion-admin']) {
  test(`${launch}: all cookie chunks visible and refreshed cookies reach browser AND server`, async()=>{
    const h = middlewareHarness(async cookies=>{
      assert.deepEqual(cookies.getAll(),oldChunks);
      cookies.setAll([{name:prefix+'.0',value:'fresh0',options},{name:prefix+'.6',value:'',options:{...options,maxAge:0}}]);
      cookies.setAll([{name:prefix+'.1',value:'fresh1',options}]);
      return good;
    });
    const result=await h.middleware(request(launch,oldChunks));
    assert.equal(result.kind,'next'); assert.equal(h.calls(),1);
    assert.match(result.requestHeaders.get('cookie'),/auth-token\.0=fresh0/);
    assert.match(result.requestHeaders.get('cookie'),/auth-token\.1=fresh1/);
    assert.doesNotMatch(result.requestHeaders.get('cookie'),/auth-token\.6=old6/);
    const saved=result.cookies.getAll(); assert.equal(saved.length,3);
    assert.equal(saved.find(c=>c.name===prefix+'.6').maxAge,0);
    assert.equal(saved.find(c=>c.name===prefix+'.0').maxAge,options.maxAge);
    assert.equal(saved.find(c=>c.name===prefix+'.0').secure,true);
    assert.equal(result.headers.get('cache-control'),'private, no-store');
  });
  test(`${launch}: no session stays protected`,async()=>{
    const h=middlewareHarness(async()=>({data:{user:null},error:null}));
    const result=await h.middleware(request(launch));
    assert.equal(result.kind,'redirect'); assert.equal(new URL(result.location).pathname,launch==='/dashboard'?'/login':'/zion-admin/login');
  });
}
test('refresh denial preserves clearing cookies on redirect without treating cookie as authentication',async()=>{
  const h=middlewareHarness(async cookies=>{ cookies.setAll([{name:prefix+'.0',value:'',options:{...options,maxAge:0}}]);return {data:{user:null},error:new Error('synthetic failure')}; });
  const result=await h.middleware(request('/dashboard',oldChunks));
  assert.equal(result.kind,'redirect'); assert.equal(new URL(result.location).pathname,'/account/access-unavailable');
  assert.equal(result.cookies.getAll()[0].maxAge,0); assert.equal(result.headers.get('cache-control'),'private, no-store');
});
test('root with saved cookie enters protected launch, without cookie retains login',async()=>{
  const h=middlewareHarness(async()=>{throw new Error('root should not perform auth lookup');});
  assert.equal(new URL((await h.middleware(request('/',oldChunks))).location).pathname,'/dashboard');
  assert.equal(new URL((await h.middleware(request('/'))).location).pathname,'/login');
  assert.equal(h.calls(),0);
});
test('public login and PWA manifests do not auto-login or make auth requests',async()=>{
  const h=middlewareHarness(async()=>{throw new Error('public route called auth');});
  for(const p of ['/login','/zion-admin/login','/zion.webmanifest','/zion-admin.webmanifest']) {
    assert.equal((await h.middleware(request(p,oldChunks))).kind,'next');
  }
  assert.equal(h.calls(),0);
});
test('secure WhatsApp redirect keeps required token and excludes unrelated parameters',()=>{
  const h=middlewareHarness(async()=>good);
  const url=new URL(h.buildRedirectUrl(origin+'/whatsapp-number-change','/whatsapp-number-change',{action:'redirect',destination:'/login',preserveRedirectTo:true},'?token=synthetic&other=ignored'));
  assert.equal(url.searchParams.get('redirectTo'),'/whatsapp-number-change?token=synthetic');
  assert.equal(url.searchParams.has('other'),false);
});
test('shared server adapter reads all chunks and persists writes/deletions with unchanged cookie options',async()=>{
  const writes=[]; const store={getAll:()=>oldChunks,set:(...args)=>writes.push(args)};
  const {createSupabaseServerClient}=load('src/lib/supabaseServer.ts',{'next/headers':{cookies:async()=>store},'@supabase/ssr':{createServerClient:(_a,_b,c)=>c.cookies}});
  const adapter=await createSupabaseServerClient(); assert.deepEqual(adapter.getAll(),oldChunks);
  adapter.setAll([{name:prefix,value:'fresh',options},{name:prefix+'.0',value:'',options:{...options,maxAge:0}}]);
  assert.deepEqual(writes,[[prefix,'fresh',options],[prefix+'.0','',{...options,maxAge:0}]]);
  store.set=()=>{throw new Error('cookie-write-failed');};
  assert.throws(()=>adapter.setAll([{name:prefix,value:'fresh',options}]),/cookie-write-failed/);
});
test('admin Server Component reads complete session and leaves writes to middleware, retains admin gate',async()=>{
  let writes=0; const store={getAll:()=>oldChunks,set:()=>writes++};
  const mod=load('src/app/zion-admin/page.tsx',{
    'next/navigation':{redirect:()=>{throw new Error('unexpected navigation');}},'next/headers':{cookies:async()=>store},
    '@supabase/ssr':{createServerClient:(_a,_b,c)=>c.cookies},'./ZionAdminDashboardClient':{},
    '@/lib/server/zion-admin-api-access':{},'react/jsx-runtime':{},
  },'export { getSupabaseServerClient as testGetSupabaseServerClient };');
  const adapter=await mod.testGetSupabaseServerClient(); assert.deepEqual(adapter.getAll(),oldChunks);
  adapter.setAll([{name:prefix,value:'fresh',options}]); assert.equal(writes,0);
  const text=source('src/app/zion-admin/page.tsx');
  for(const key of ['supabase.auth.getUser()', '.from("zion_internal_admins")','.eq("user_id", user.id)','.eq("is_active", true)','if (adminError || !admin)']) assert.ok(text.includes(key),key);
});
test('installed identities retain protected start URLs and separate IDs',()=>{
  for(const [file,launch] of [['public/zion.webmanifest','/dashboard'],['public/zion-admin.webmanifest','/zion-admin']]) {
    const m=JSON.parse(source(file)); assert.equal(m.start_url,launch); assert.equal(m.id,launch); assert.equal(m.display,'standalone');
  }
});
