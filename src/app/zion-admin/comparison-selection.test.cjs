const test = require('node:test');
const assert = require('node:assert/strict');

const {
 COMPARISON_PERIOD_LABELS,
 filterComparisonStores,
 addComparisonDraft,
 removeComparisonDraft,
 updateComparisonDraft,
 validateComparisonDrafts,
} = require('./comparison-selection.ts');

const {
 COMPARISON_PRESETS,
 resolveComparisonPeriod,
 getComparisonLocalDate,
} = require('../../lib/zion-admin-comparison-engine.ts');

const now = new Date('2026-11-26T12:00:00Z');

const stores = [
 {
  id:'00000000-0000-4000-8000-000000000001',
  name:'Piscinas São Paulo',
  organizationName:'Grupo Azul',
  organizationId:'org-a',
  createdAt:'2026-01-01T03:00:00Z',
 },
 {
  id:'00000000-0000-4000-8000-000000000002',
  name:'Piscinas São Paulo',
  organizationName:'Grupo Verde',
  organizationId:'org-b',
  createdAt:'2026-02-01T03:00:00Z',
 },
];

const [a,b] = stores;

function add(drafts,store=a){
 return addComparisonDraft(drafts,store.id);
}

function validate(drafts,list=stores){
 return validateComparisonDrafts(
  drafts,list,now,
  resolveComparisonPeriod,
  getComparisonLocalDate
 );
}

test('all approved presets have Portuguese labels',()=>{
 assert.deepEqual(
  Object.keys(COMPARISON_PERIOD_LABELS).sort(),
  [...COMPARISON_PRESETS].sort()
 );
});

test('search ignores accents and case',()=>{
 assert.equal(
  filterComparisonStores(stores,'SAO PAULO').length,2
 );
});

test('combined store and organization search works',()=>{
 assert.deepEqual(
  filterComparisonStores(
   stores,'Piscinas São Paulo Grupo Verde'
  ).map(s=>s.id),
  [b.id]
 );
});

test('same names remain independent store identities',()=>{
 const drafts=add(add([],a),b);
 assert.equal(new Set(
  drafts.map(d=>d.storeId)
 ).size,2);
 assert.equal(validate(drafts).cells.length,2);
});

test('same store accepts additional periods',()=>{
 const drafts=add(add([]));
 assert.equal(drafts.length,2);
 assert.notEqual(
  drafts[0].period.preset,
  drafts[1].period.preset
 );
 assert.equal(validate(drafts).cells.length,2);
});

test('no arbitrary fifty-cell UI limit',()=>{
 let drafts=[];
 for(let i=0;i<75;i++){
  drafts=add(drafts);
 }
 assert.equal(drafts.length,75);
 assert.equal(new Set(
  drafts.map(d=>d.key)
 ).size,75);
});

test('removal preserves other selections',()=>{
 const drafts=add(add(add([]),b));
 const result=removeComparisonDraft(
  drafts,drafts[1].key
 );
 assert.deepEqual(
  result.map(d=>d.key),
  [drafts[0].key,drafts[2].key]
 );
 assert.equal(drafts.length,3);
});

test('period updates affect only one selection',()=>{
 const drafts=add(add([]));
 const result=updateComparisonDraft(
  drafts,drafts[0].key,
  {preset:'today'}
 );
 assert.equal(result[0].period.preset,'today');
 assert.equal(result[1],drafts[1]);
 assert.equal(drafts[0].period.preset,'last_30_days');
});

test('minimum of two combinations is enforced',()=>{
 assert.equal(validate([]).cells,null);
 assert.equal(validate(add([])).cells,null);
});

test('duplicate resolved periods are rejected',()=>{
 let drafts=add(add([]));
 drafts=updateComparisonDraft(
  drafts,drafts[0].key,{preset:'today'}
 );
 drafts=updateComparisonDraft(
  drafts,drafts[1].key,{
   preset:'custom',
   startDate:'2026-11-26',
   endDate:'2026-11-26',
  }
 );
 const result=validate(drafts);
 assert.equal(result.cells,null);
 assert.equal(Object.keys(result.issues).length,2);
});

test('identical periods across different stores are valid',()=>{
 let drafts=add(add([],a),b);
 drafts=updateComparisonDraft(
  drafts,drafts[0].key,{preset:'today'}
 );
 drafts=updateComparisonDraft(
  drafts,drafts[1].key,{preset:'today'}
 );
 assert.equal(validate(drafts).cells.length,2);
});

test('custom future and incomplete periods are rejected',()=>{
 const drafts=add(add([]));
 for(const period of [
  {preset:'custom'},
  {
   preset:'custom',
   startDate:'2026-11-26',
   endDate:'2026-11-27',
  },
 ]){
  assert.equal(validate(
   updateComparisonDraft(
    drafts,drafts[0].key,period
   )
  ).cells,null);
 }
});

test('unknown stores cannot be submitted',()=>{
 const drafts=add(add([],a),b);
 assert.equal(validate(drafts,[a]).cells,null);
});

test('all time requires a known store start date',()=>{
 let drafts=add(add([],a),b);
 drafts=updateComparisonDraft(
  drafts,drafts[0].key,{preset:'all_time'}
 );
 assert.equal(validate(drafts).cells.length,2);
 assert.equal(validate(drafts,[
  {...a,createdAt:null},b
 ]).cells,null);
});

test('submission contains only public request fields',()=>{
 const drafts=add(add([],a),b);
 const result=validate(drafts);
 for(const cell of result.cells){
  assert.deepEqual(
   Object.keys(cell).sort(),
   ['period','storeId']
  );
 }
});
