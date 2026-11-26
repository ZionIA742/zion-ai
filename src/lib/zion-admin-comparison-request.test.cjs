const test = require('node:test');
const assert = require('node:assert/strict');

const {
 COMPARISON_METRIC_IDS,
 parseComparisonRequest,
 readComparisonBody,
 validateComparisonResponse,
} = require('./zion-admin-comparison-request.ts');

const {
 COMPARISON_PRESETS,
 resolveComparisonPeriod,
} = require('./zion-admin-comparison-engine.ts');

const now = new Date('2026-11-26T12:00:00.000Z');
const storeId = '00000000-0000-4000-8000-000000000001';
const organizationId = '00000000-0000-4000-8000-000000000002';

const cell = {
 storeId,
 period:{preset:'today'},
};

const valid = () => ({
 cells:[structuredClone(cell)],
 metricIds:['leads_created'],
});

const parse = value => parseComparisonRequest(
 value,COMPARISON_PRESETS,now
);

const expected = [{
 storeId,
 organizationId,
 period:resolveComparisonPeriod(cell.period,now),
}];

const response = () => ({
 schemaVersion:1,
 timezone:'America/Sao_Paulo',
 asOf:now.toISOString(),
 cells:[{
  storeId,
  organizationId,
  startDate:'2026-11-26',
  endDateExclusive:'2026-11-27',
  observedFrom:'2026-11-26T03:00:00.000Z',
  observedUntil:now.toISOString(),
  metrics:{
   leads_created:{
    value:0,
    availability:'available',
    reason:null,
   },
  },
 }],
});

const validate = value => validateComparisonResponse(
 value,expected,['leads_created'],now.toISOString()
);

test('catalog matches 64 distinct SQL metric ids',()=>{
 assert.equal(COMPARISON_METRIC_IDS.length,64);
 assert.equal(new Set(COMPARISON_METRIC_IDS).size,64);
});

test('valid selection uses server clock',()=>{
 assert.equal(parse(valid()).asOf,now.toISOString());
});

test('same store different periods are accepted',()=>{
 const input=valid();
 input.cells.push({
  storeId,
  period:{preset:'yesterday'},
 });
 assert.equal(parse(input).cells.length,2);
});

test('duplicate cells are rejected',()=>{
 const input=valid();
 input.cells.push(structuredClone(cell));
 assert.throws(()=>parse(input));
});

test('unknown and duplicate metrics are rejected',()=>{
 for(const metricIds of [
  ['unknown'],
  ['leads_created','leads_created'],
  [],
 ]){
  assert.throws(()=>parse({...valid(),metricIds}));
 }
});

test('foreign organization and arbitrary fields are rejected',()=>{
 const input=valid();
 input.cells[0].organizationId=organizationId;
 assert.throws(()=>parse(input));
 assert.throws(()=>parse({...valid(),admin:true}));
});

test('invalid store identity is rejected',()=>{
 const input=valid();
 input.cells[0].storeId='invalid';
 assert.throws(()=>parse(input));
});

test('invalid and future clocks are rejected',()=>{
 for(const asOf of [
  'invalid',
  '2026-11-26T12:00:01.000Z',
  '2026-02-30T12:00:00.000Z',
 ]){
  assert.throws(()=>parse({...valid(),asOf}));
 }
});

test('shared earlier clock is accepted',()=>{
 const asOf='2026-11-26T11:00:00.000Z';
 assert.equal(parse({...valid(),asOf}).asOf,asOf);
});

test('invalid calendar dates are rejected',()=>{
 const input=valid();
 input.cells[0].period={
  preset:'custom',
  startDate:'2026-02-30',
  endDate:'2026-11-26',
 };
 assert.throws(()=>parse(input));
});

test('transport batch supports fifty distinct cells',()=>{
 const input=valid();
 input.cells=Array.from({length:50},(_,i)=>({
  storeId:'00000000-0000-4000-8000-'+
   String(i+1).padStart(12,'0'),
  period:{preset:'today'},
 }));
 assert.equal(parse(input).cells.length,50);
 input.cells.push(cell);
 assert.throws(()=>parse(input));
});

test('valid zero stays zero',()=>{
 assert.equal(
  validate(response()).cells[0].metrics.leads_created.value,
  0
 );
});

test('unavailable data stays null',()=>{
 const data=response();
 data.cells[0].metrics.leads_created={
  value:null,
  availability:'unavailable',
  reason:'NO_STORE_COVERAGE',
 };
 assert.equal(
  validate(data).cells[0].metrics.leads_created.value,
  null
 );
});

test('partial data remains partial',()=>{
 const data=response();
 data.cells[0].metrics.leads_created={
  value:3,
  availability:'partial',
  reason:'INCOMPLETE_USAGE',
 };
 assert.equal(
  validate(data).cells[0].metrics.leads_created.availability,
  'partial'
 );
});

test('mismatched store and organization fail closed',()=>{
 for(const key of ['storeId','organizationId']){
  const data=response();
  data.cells[0][key]='wrong';
  assert.throws(()=>validate(data));
 }
});

test('unexpected metrics fail closed',()=>{
 const data=response();
 data.cells[0].metrics.unexpected={
  value:1,
  availability:'available',
  reason:null,
 };
 assert.throws(()=>validate(data));
});

test('invalid metric value or availability fails closed',()=>{
 for(const metric of [
  {value:NaN,availability:'available',reason:null},
  {value:null,availability:'available',reason:null},
  {value:1,availability:'unavailable',reason:null},
  {value:1,availability:'unknown',reason:null},
 ]){
  const data=response();
  data.cells[0].metrics.leads_created=metric;
  assert.throws(()=>validate(data));
 }
});

test('unrequested response fields are not exposed',()=>{
 const data=response();
 data.secret='private';
 data.cells[0].secret='private';
 const result=validate(data);
 assert.equal(result.secret,undefined);
 assert.equal(result.cells[0].secret,undefined);
});

test('JSON request body is accepted',async()=>{
 const req=new Request('http://localhost',{
  method:'POST',
  headers:{'content-type':'application/json'},
  body:JSON.stringify(valid()),
 });
 assert.deepEqual(await readComparisonBody(req),valid());
});

test('invalid media type is rejected',async()=>{
 const req=new Request('http://localhost',{
  method:'POST',
  body:'{}',
 });
 await assert.rejects(readComparisonBody(req));
});

test('oversized body is rejected',async()=>{
 const req=new Request('http://localhost',{
  method:'POST',
  headers:{'content-type':'application/json'},
  body:JSON.stringify('a'.repeat(70000)),
 });
 await assert.rejects(readComparisonBody(req));
});
