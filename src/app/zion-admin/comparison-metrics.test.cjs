const test=require('node:test');
const assert=require('node:assert/strict');

const {
 COMPARISON_METRIC_IDS,
}=require('../../lib/zion-admin-comparison-request.ts');

const {
 COMPARISON_CATEGORIES:C,
 COMPARISON_METRICS:M,
 DEFAULT_COMPARISON_METRICS:D,
 normalizeMetricSelection:N,
 setComparisonMetric:S,
 setComparisonCategory:G,
 getComparisonCategoryState:T,
 getComparisonMetricDefinition:F,
}=require('./comparison-metrics.ts');

test('seven approved categories',()=>{
 assert.equal(C.length,7);
 assert.equal(new Set(C.map(c=>c.id)).size,7);
});

test('all 64 SQL metric ids',()=>{
 assert.equal(M.length,64);
 assert.deepEqual(
  M.map(m=>m.id).sort(),
  [...COMPARISON_METRIC_IDS].sort()
 );
});

test('every metric belongs to one category',()=>{
 for(const m of M){
  assert.equal(
   C.filter(c=>c.id===m.category).length,1
  );
 }
});

test('every category contains metrics',()=>{
 for(const c of C){
  assert.ok(M.some(m=>m.category===c.id));
 }
});

test('nine unsupported authorities remain explicit',()=>{
 assert.deepEqual(
  M.filter(m=>!m.supported).map(m=>m.id).sort(),
  [
   'sales_completed',
   'sales_revenue_cents',
   'average_ticket_cents',
   'commercial_conversion_rate',
   'sales_ai_response_time_ms',
   'sales_ai_execution_latency_ms',
   'whatsapp_send_failures',
   'historical_pending_tasks',
   'ai_cost_per_service_usd',
  ].sort()
 );
});

test('defaults cover all seven categories',()=>{
 assert.equal(D.length,7);
 assert.ok(D.map(F).every(m=>m.supported));
 assert.equal(new Set(
  D.map(id=>F(id).category)
 ).size,7);
});

test('individual selection is idempotent',()=>{
 const result=S(
  S([],'leads_created',true),
  'leads_created',true
 );
 assert.deepEqual(result,['leads_created']);
 assert.deepEqual(S(result,'leads_created',false),[]);
});

test('category selection includes all category metrics',()=>{
 assert.deepEqual(
  G([],'commercial',true),
  M.filter(m=>m.category==='commercial').map(m=>m.id)
 );
});

test('category removal preserves other categories',()=>{
 assert.deepEqual(
  G(G(['ai_cost_usd'],'commercial',true),'commercial',false),
  ['ai_cost_usd']
 );
});

test('category state supports partial and full selections',()=>{
 assert.equal(T([],'commercial').selected,0);
 assert.equal(T(['leads_created'],'commercial').partial,true);
 assert.equal(T(G([],'commercial',true),'commercial').all,true);
});

test('all metrics can be selected and cleared',()=>{
 let result=[];
 for(const c of C) result=G(result,c.id,true);
 assert.equal(result.length,64);
 for(const c of C) result=G(result,c.id,false);
 assert.deepEqual(result,[]);
});

test('normalization removes duplicates and unknown ids',()=>{
 assert.deepEqual(
  N(['leads_created','leads_created','invalid']),
  ['leads_created']
 );
});

test('latency rates and unsupported metrics disallow daily averages',()=>{
 for(const m of M){
  if(!m.supported || m.unit==='ms' || m.unit==='percent'){
   assert.equal(m.dailyAverage,false);
  }
 }
});

test('distinct counts disallow additive daily averages',()=>{
 for(const id of [
  'quotes_sent_recorded',
  'sales_ai_conversations',
  'human_takeover_conversations',
  'diagnostic_incidents',
  'negotiation_opportunities',
 ]){
  assert.equal(F(id).dailyAverage,false);
 }
});

test('Portuguese labels preserve exact Unicode',()=>{
 assert.equal(
  F('quotes_created').label,
  'Or\u00e7amentos criados'
 );
 assert.equal(
  C.find(c=>c.id==='diagnostics').label,
  'Diagn\u00f3sticos'
 );

 for(const m of M){
  assert.ok(!m.label.includes('\uFFFD'));
  assert.ok(!m.label.includes('?'));
 }
});
