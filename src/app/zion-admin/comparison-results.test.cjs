const test=require('node:test');
const assert=require('node:assert/strict');

const R=require('./comparison-results.ts');

const {
 getComparisonMetricDefinition:F,
}=require('./comparison-metrics.ts');

const datum=(value,availability='available',reason=null)=>({
 value,availability,reason,
});

function cell(start='2026-11-01',end='2026-11-30'){
 const days=(
  Date.parse(end+'T00:00:00Z')-
  Date.parse(start+'T00:00:00Z')
 )/86400000+1;

 const exclusive=new Date(
  Date.parse(end+'T00:00:00Z')+86400000
 ).toISOString().slice(0,10);

 return {
  storeId:'00000000-0000-4000-8000-000000000001',
  organizationId:'org-a',
  period:{
   startDate:start,endDate:end,
   endDateExclusive:exclusive,
   days,
   includesCurrentDay:false,
  },
  observedFrom:start+'T03:00:00Z',
  observedUntil:exclusive+'T03:00:00Z',
  metrics:{
   leads_created:datum(120),
  },
 };
}

test('relative difference uses chosen reference',()=>{
 assert.equal(
  R.relativeDifference(datum(150),datum(100)),
  50
 );
 assert.equal(
  R.relativeDifference(datum(50),datum(100)),
  -50
 );
});

test('zero and negative references are not fabricated',()=>{
 for(const value of [0,-1]){
  assert.equal(
   R.relativeDifference(datum(50),datum(value)),
   null
  );
 }
});

test('partial or unavailable values cannot produce differences',()=>{
 for(const availability of ['partial','unavailable']){
  assert.equal(
   R.relativeDifference(
    datum(10,availability),datum(100)
   ),null
  );
 }
});

test('captured-only coverage cannot produce confirmed differences',()=>{
 assert.equal(
  R.relativeDifference(
   datum(10,'available','CAPTURED_INCIDENTS_ONLY'),
   datum(5)
  ),null
 );
});

test('percentage points remain distinct from relative changes',()=>{
 assert.equal(
  R.percentagePointDifference(datum(60),datum(40)),
  20
 );
 assert.equal(
  R.percentagePointDifference(datum(120),datum(40)),
  null
 );
});

test('daily average uses complete calendar days',()=>{
 assert.equal(
  R.dailyMean(cell(),F('leads_created')),4
 );
});

test('current incomplete day prevents daily mean',()=>{
 const c=cell();
 c.period.includesCurrentDay=true;
 assert.equal(R.dailyMean(c,F('leads_created')),null);
});

test('clipped store coverage prevents daily mean',()=>{
 const c=cell();
 c.observedFrom='2026-11-01T14:00:00Z';
 assert.equal(R.dailyMean(c,F('leads_created')),null);
});

test('partial metric prevents daily mean',()=>{
 const c=cell();
 c.metrics.leads_created=datum(120,'partial');
 assert.equal(R.dailyMean(c,F('leads_created')),null);
});

test('distinct metric does not use daily average',()=>{
 const c=cell();
 c.metrics.sales_ai_conversations=datum(30);
 assert.equal(
  R.dailyMean(c,F('sales_ai_conversations')),
  null
 );
});

test('zero stays zero and unavailable stays null',()=>{
 assert.equal(R.confirmedNumber(datum(0)),0);
 assert.equal(
  R.readMetric(cell(),'sales_completed').value,
  null
 );
});

test('currency and latency units are formatted correctly',()=>{
 assert.ok(
  R.formatMetricValue(
   F('payment_net_cents'),123456
  ).includes('1.234,56')
 );
 assert.ok(
  R.formatMetricValue(
   F('ai_cost_usd'),0.009175
  ).includes('0,009175')
 );
 assert.equal(
  R.formatMetricValue(
   F('ai_execution_latency_ms'),1500
  ),'1,5 s'
 );
});

test('missing value never displays zero',()=>{
 assert.equal(
  R.formatMetricValue(F('leads_created'),null),
  '\u2014'
 );
});

test('bar domain includes negative values and zero',()=>{
 assert.deepEqual(
  R.barDomain([-20,null,100]),
  {min:-20,max:100}
 );
 assert.deepEqual(
  R.barDomain([0,0,null]),
  {min:0,max:1}
 );
});

test('timeline covers full period without overlap',()=>{
 const buckets=R.buildTimelineBuckets([cell()],24);
 assert.equal(buckets.length,15);
 assert.equal(buckets[0].startDate,'2026-11-01');
 assert.equal(buckets.at(-1).endDate,'2026-11-30');

 for(let i=1;i<buckets.length;i++){
  assert.equal(
   Date.parse(buckets[i].startDate)-
   Date.parse(buckets[i-1].endDate),
   86400000
  );
 }
});

test('single-day timeline has exactly one bucket',()=>{
 const buckets=R.buildTimelineBuckets([
  cell('2026-11-25','2026-11-25'),
 ]);

 assert.equal(buckets.length,1);
 assert.equal(buckets[0].startDate,buckets[0].endDate);
});

test('timeline handles leap day',()=>{
 const buckets=R.buildTimelineBuckets([
  cell('2024-02-28','2024-03-01'),
 ]);

 assert.deepEqual(
  buckets.map(b=>b.startDate),
  ['2024-02-28','2024-02-29','2024-03-01']
 );
});

test('long periods have bounded bucket count',()=>{
 const buckets=R.buildTimelineBuckets([
  cell('2020-01-01','2026-11-25'),
 ]);

 assert.ok(buckets.length<=24);
 assert.equal(buckets.at(-1).endDate,'2026-11-25');
});

test('independent selection indexes are preserved',()=>{
 const buckets=R.buildTimelineBuckets([
  cell('2026-11-01','2026-11-02'),
  cell('2026-11-02','2026-11-03'),
 ]);

 assert.deepEqual(
  buckets.map(b=>b.cellIndex),
  [0,0,1,1]
 );
});

test('missing timeline data breaks the line',()=>{
 assert.deepEqual(
  R.timelineSegments([1,null,3,4,null,0]),
  [
   [{index:0,value:1}],
   [{index:2,value:3},{index:3,value:4}],
   [{index:5,value:0}],
  ]
 );
});
