const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const Module = require('node:module');

const root = process.cwd();

const realProof =
 process.env.ZION_COMPARISON_REAL_PROOF === '1';

if(realProof){
 require('@next/env').loadEnvConfig(root);
}else{
 process.env.NEXT_PUBLIC_SUPABASE_URL =
  'https://comparison-test.invalid';

 process.env.SUPABASE_SERVICE_ROLE_KEY =
  'synthetic-test-key';
}

const storeA = '00000000-0000-4000-8000-000000000001';
const storeB = '00000000-0000-4000-8000-000000000002';
const orgA = '00000000-0000-4000-8000-000000000011';
const orgB = '00000000-0000-4000-8000-000000000012';

const stores = [
 {
  id:storeA,
  organization_id:orgA,
  created_at:'2026-01-01T03:00:00.000Z',
 },
 {
  id:storeB,
  organization_id:orgB,
  created_at:'2026-01-01T03:00:00.000Z',
 },
];

function loadHandler(overrides){

 const cache = new Map();

 function load(file){

  if(cache.has(file)){
   return cache.get(file).exports;
  }

  const source = fs.readFileSync(file,'utf8');

  const compiled = ts.transpileModule(source,{
   compilerOptions:{
    target:ts.ScriptTarget.ES2022,
    module:ts.ModuleKind.CommonJS,
    esModuleInterop:true,
   },
  }).outputText;

  const mod = new Module(file,module);
  mod.filename = file;

  mod.paths = Module._nodeModulePaths(
   path.dirname(file)
  );

  const originalRequire = mod.require.bind(mod);

  mod.require = function(name){

   if(Object.hasOwn(overrides,name)){
    return overrides[name];
   }

   if(name.startsWith('@/')){
    return load(
     path.join(root,'src',name.slice(2)+'.ts')
    );
   }

   return originalRequire(name);
  };

  cache.set(file,mod);
  mod._compile(compiled,file);

  return mod.exports;
 }

 return load(path.join(
  root,
  'src/app/api/zion-admin/comparisons/route-handler.ts'
 ));
}

function mockEnvironment(options={}){

 const calls = {
  auth:0,
  client:0,
  stores:0,
  rpc:0,
 };

 let captured = null;

 const client = {

  from(table){

   assert.equal(table,'stores');

   calls.stores++;

   return {
    select(){
     return this;
    },
    in(column,ids){

     assert.equal(column,'id');

     return {
      async abortSignal(){

       if(options.storeError){
        return {error:{code:'MOCK_STORE_FAILURE'}};
       }

       return {
        error:null,
        data:stores.filter(s=>ids.includes(s.id)),
       };
      },
     };
    },
   };
  },

  rpc(name,args){

   calls.rpc++;
   captured = args;

   assert.equal(
    name,
    'read_zion_admin_comparison_metrics_by_system'
   );

   return {
    async abortSignal(){

     if(options.rpcError){
      return {
       error:{message:'PRIVATE_DATABASE_ERROR'},
      };
     }

     const data = {
      schemaVersion:1,
      timezone:'America/Sao_Paulo',
      asOf:args.p_as_of,

      cells:args.p_cells.map(cell=>{

       const store = stores.find(
        s=>s.id===cell.storeId
       );

       return {
        storeId:cell.storeId,
        organizationId:store.organization_id,
        startDate:cell.startDate,
        endDateExclusive:cell.endDateExclusive,
        observedFrom:
         cell.startDate+'T03:00:00.000Z',

        observedUntil:new Date(Math.min(
         Date.parse(args.p_as_of),
         Date.parse(
          cell.endDateExclusive+'T03:00:00.000Z'
         )
        )).toISOString(),

        metrics:Object.fromEntries(
         args.p_metric_ids.map(id=>[
          id,{
           value:0,
           availability:'available',
           reason:null,
          },
         ])
        ),
       };
      }),
     };

     if(options.wrongScope){
      data.cells[0].organizationId = orgB;
     }

     if(options.missingMetric){
      delete data.cells[0].metrics[
       args.p_metric_ids[0]
      ];
     }

     return {data,error:null};
    },
   };
  },
 };

 const {POST} = loadHandler({

  '@supabase/supabase-js':{
   createClient(){
    calls.client++;
    return client;
   },
  },

  '@/lib/server/zion-admin-api-access':{
   async resolveZionAdminApiAccess(input){

    calls.auth++;

    assert.equal(
     input.requiredCapability,
     'manage_accounts'
    );

    return options.denied
     ? {ok:false,httpStatus:options.denied}
     : {ok:true};
   },
  },

  '@/lib/server/zion-admin-api-response':{
   createZionAdminApiDeniedResponse(access){
    return Response.json(
     {ok:false},
     {status:access.httpStatus}
    );
   },
  },
 });

 return {
  POST,
  calls,
  captured:()=>captured,
 };
}

function request(cells,metricIds=['leads_created']){

 return new Request(
  'http://localhost/api/zion-admin/comparisons',
  {
   method:'POST',
   headers:{'content-type':'application/json'},
   body:JSON.stringify({cells,metricIds}),
  }
 );
}

function cell(storeId=storeA,preset='today'){
 return {storeId,period:{preset}};
}

test('authorization denial prevents every data call',async()=>{

 for(const status of [401,403,409,503]){

  const mock=mockEnvironment({denied:status});

  const response=await mock.POST(
   request([cell()])
  );

  assert.equal(response.status,status);
  assert.equal(mock.calls.auth,1);
  assert.equal(mock.calls.client,0);
  assert.equal(mock.calls.stores,0);
  assert.equal(mock.calls.rpc,0);
 }
});

test('two stores preserve their independent scopes',async()=>{

 const mock=mockEnvironment();

 const response=await mock.POST(
  request([cell(storeA),cell(storeB)])
 );

 assert.equal(response.status,200);

 const body=await response.json();

 assert.equal(body.cells.length,2);
 assert.equal(body.cells[0].organizationId,orgA);
 assert.equal(body.cells[1].organizationId,orgB);
 assert.equal(mock.calls.rpc,1);
 assert.match(
  response.headers.get('cache-control'),
  /no-store/
 );
});

test('same store supports independent historical periods',async()=>{

 const mock=mockEnvironment();

 const response=await mock.POST(
  request([
   cell(storeA,'today'),
   cell(storeA,'yesterday'),
   cell(storeA,'last_30_days'),
  ])
 );

 assert.equal(response.status,200);

 const body=await response.json();

 assert.equal(body.cells.length,3);

 assert.equal(new Set(
  body.cells.map(c=>c.period.startDate)
 ).size,3);

 assert.equal(mock.captured().p_cells.length,3);
});

test('unknown store is rejected before SQL call',async()=>{

 const mock=mockEnvironment();

 const response=await mock.POST(request([
  cell('00000000-0000-4000-8000-000000000099')
 ]));

 assert.equal(response.status,400);
 assert.equal(mock.calls.rpc,0);
});

test('unknown metric is rejected before service client creation',async()=>{

 const mock=mockEnvironment();

 const response=await mock.POST(
  request([cell()],['unknown'])
 );

 assert.equal(response.status,400);
 assert.equal(mock.calls.client,0);
});

test('future custom periods never reach SQL',async()=>{

 const mock=mockEnvironment();

 const response=await mock.POST(request([{
  storeId:storeA,
  period:{
   preset:'custom',
   startDate:'9998-01-01',
   endDate:'9998-01-02',
  },
 }]));

 assert.equal(response.status,400);
 assert.equal(mock.calls.rpc,0);
});

test('resolved duplicate periods are rejected',async()=>{

 const mock=mockEnvironment();

 const {getComparisonLocalDate} = require(
  '../../../../lib/zion-admin-comparison-engine.ts'
 );

 const today = getComparisonLocalDate(new Date());

 const response=await mock.POST(request([
  cell(),
  {
   storeId:storeA,
   period:{
    preset:'custom',
    startDate:today,
    endDate:today,
   },
  },
 ]));

 assert.equal(response.status,400);
 assert.equal(mock.calls.rpc,0);
});

test('store query errors fail safely',async()=>{

 const mock=mockEnvironment({storeError:true});
 const response=await mock.POST(request([cell()]));

 assert.equal(response.status,503);
 assert.equal(mock.calls.rpc,0);
});

test('RPC errors do not expose private details',async()=>{

 const mock=mockEnvironment({rpcError:true});
 const response=await mock.POST(request([cell()]));

 assert.equal(response.status,503);

 assert.equal(
  (await response.json()).error,
  'COMPARISON_DATA_UNAVAILABLE'
 );
});

test('wrong database scope fails closed',async()=>{

 const mock=mockEnvironment({wrongScope:true});
 const response=await mock.POST(request([cell()]));

 assert.equal(response.status,503);
});

test('incomplete database projection fails closed',async()=>{

 const mock=mockEnvironment({missingMetric:true});
 const response=await mock.POST(request([cell()]));

 assert.equal(response.status,503);
});

test('REAL Supabase integration with simulated administrative access',{
 skip:!realProof,
 timeout:120000,
},async()=>{

 const {createClient} =
  require('@supabase/supabase-js');

 const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
 const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

 const anonKey =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

 assert.ok(url && key && anonKey,
  'SUPABASE_CONFIGURATION_REQUIRED');

 const parsedUrl = new URL(url);

 assert.equal(parsedUrl.protocol,'https:');
 assert.equal(
  parsedUrl.hostname,
  'bcrvbdyfxdarmftwsgxk.supabase.co'
 );

 const auth = {
  persistSession:false,
  autoRefreshToken:false,
  detectSessionInUrl:false,
 };

 const service = createClient(url,key,{auth});
 const anon = createClient(url,anonKey,{auth});

 const asOf = new Date(
  Date.now()-60000
 ).toISOString();

 const result = await service
  .from('stores')
  .select('id,organization_id,created_at')
  .lt('created_at',asOf)
  .order('created_at',{ascending:true})
  .limit(2)
  .abortSignal(AbortSignal.timeout(15000));

 assert.equal(
  Boolean(result.error),false,
  'REAL_STORE_LOOKUP_FAILED'
 );

 assert.equal(result.data?.length,2);

 const [a,b] = result.data;

 const {COMPARISON_METRIC_IDS} = require(
  '../../../../lib/zion-admin-comparison-request.ts'
 );

 const {POST} = loadHandler({

  '@/lib/server/zion-admin-api-access':{
   async resolveZionAdminApiAccess(input){

    assert.equal(
     input.requiredCapability,
     'manage_accounts'
    );

    return {ok:true};
   },
  },

 });

 const input = {
  asOf,
  cells:[
   cell(a.id,'all_time'),
   cell(b.id,'all_time'),
   cell(a.id,'yesterday'),
  ],
  metricIds:[...COMPARISON_METRIC_IDS],
 };

 const started = performance.now();

 const response = await POST(new Request(
  'http://localhost/api/zion-admin/comparisons',
  {
   method:'POST',
   headers:{'content-type':'application/json'},
   body:JSON.stringify(input),
  }
 ));

 const elapsed = Math.round(
  performance.now()-started
 );

 console.log('REAL_API_HTTP_STATUS|'+response.status);
 console.log('REAL_API_DURATION_MS|'+elapsed);

 assert.equal(response.status,200);

 const body=await response.json();

 assert.equal(body.cells.length,3);
 assert.equal(body.asOf,asOf);

 let checks=0;
 let metricValues=0;

 for(const row of body.cells){

  const store=[a,b].find(s=>s.id===row.storeId);

  assert.ok(store);

  assert.equal(
   row.organizationId,store.organization_id
  );

  assert.equal(Object.keys(row.metrics).length,64);

  metricValues+=64;

  const actual = row.metrics.leads_created;

  if(
   Date.parse(row.observedUntil) >
   Date.parse(row.observedFrom)
  ){

   const direct = await service
    .from('leads')
    .select('id',{count:'exact',head:true})
    .eq('organization_id',row.organizationId)
    .eq('store_id',row.storeId)
    .gte('created_at',row.observedFrom)
    .lt('created_at',row.observedUntil)
    .abortSignal(AbortSignal.timeout(15000));

   assert.equal(
    Boolean(direct.error),false,
    'INDEPENDENT_COUNT_FAILED'
   );

   assert.equal(actual.value,direct.count);
   checks++;

  }else{

   assert.equal(actual.availability,'unavailable');
   assert.equal(actual.value,null);
  }

  for(const id of [
   'sales_completed',
   'sales_revenue_cents',
   'average_ticket_cents',
   'commercial_conversion_rate',
   'sales_ai_response_time_ms',
   'sales_ai_execution_latency_ms',
   'whatsapp_send_failures',
   'historical_pending_tasks',
   'ai_cost_per_service_usd',
  ]){

   assert.equal(
    row.metrics[id].availability,'unavailable'
   );

   assert.equal(row.metrics[id].value,null);
  }
 }

 const denied = await anon.rpc(
  'read_zion_admin_comparison_metrics_by_system',
  {
   p_cells:[{
    storeId:a.id,
    startDate:body.cells[0].period.startDate,
    endDateExclusive:
     body.cells[0].period.endDateExclusive,
   }],
   p_metric_ids:['leads_created'],
   p_as_of:asOf,
  }
 ).abortSignal(AbortSignal.timeout(15000));

 assert.ok(denied.error,'ANONYMOUS_RPC_NOT_DENIED');

 assert.ok(
  [401,403,404].includes(denied.status),
  'ANONYMOUS_RPC_DENIAL_NOT_CONFIRMED'
 );

 assert.equal(denied.data,null);

 console.log('REAL_STORES_COMPARED|2');
 console.log('REAL_COMPARISON_CELLS|3');
 console.log('REAL_METRIC_VALUES_EXERCISED|'+metricValues);
 console.log('REAL_INDEPENDENT_LEAD_COUNTS|'+checks);
 console.log('REAL_ANON_RPC_STATUS|'+denied.status);
 console.log('REAL_ANON_RPC_DENIED|PASS');
 console.log('REAL_AUTH_CONTEXT|SIMULATED_ADMIN');
 console.log('REAL_INTEGRATION|PASS');
});