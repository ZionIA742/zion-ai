const test=require('node:test');
const assert=require('node:assert/strict');

const C=require('./comparison-client.ts');

const stamp='2026-11-26T12:00:00.000Z';

const metricIds=['leads_created'];

const cells=Array.from({length:45},(_,i)=>({
 storeId:'00000000-0000-4000-8000-'+
  String(i+1).padStart(12,'0'),
 period:{
  preset:'custom',
  startDate:'2026-11-01',
  endDate:'2026-11-02',
 },
}));

const signal=()=>new AbortController().signal;

function response(request){

 return {
  ok:true,
  schemaVersion:1,
  timezone:'America/Sao_Paulo',
  asOf:request.asOf??stamp,

  cells:request.cells.map(cell=>({

   storeId:cell.storeId,
   organizationId:'org-test',

   period:{
    preset:cell.period.preset,
    startDate:cell.period.startDate,
    endDate:cell.period.endDate,
    endDateExclusive:'2026-11-03',
    days:2,
    includesCurrentDay:false,
    timezone:'America/Sao_Paulo',
    asOf:request.asOf??stamp,
   },

   observedFrom:'2026-11-01T03:00:00Z',
   observedUntil:'2026-11-03T03:00:00Z',

   metrics:Object.fromEntries(
    request.metricIds.map(id=>[
     id,{
      value:0,
      availability:'available',
      reason:null,
     },
    ])
   ),
  })),
 };
}

test('45 selections are processed in sequential technical batches',async()=>{

 const calls=[];
 const progress=[];

 const result=await C.runComparisonBatches(
  cells,metricIds,signal(),
  async request=>{
   calls.push(request);
   return response(request);
  },
  (done,total)=>progress.push([done,total])
 );

 assert.deepEqual(
  calls.map(c=>c.cells.length),
  [20,20,5]
 );

 assert.equal(calls[0].asOf,undefined);
 assert.equal(calls[1].asOf,stamp);
 assert.equal(calls[2].asOf,stamp);

 assert.equal(result.cells.length,45);

 assert.deepEqual(
  result.cells.map(c=>c.storeId),
  cells.map(c=>c.storeId)
 );

 assert.deepEqual(
  progress,
  [[20,45],[40,45],[45,45]]
 );
});

test('different server clock on later batch is rejected',async()=>{

 let calls=0;

 await assert.rejects(
  C.runComparisonBatches(
   cells,metricIds,signal(),
   async request=>{

    const data=response(request);

    if(++calls===2){
     data.asOf='2026-11-26T12:00:01.000Z';
    }

    return data;
   }
  )
 );
});

test('failed batch never returns a successful partial comparison',async()=>{

 let calls=0;

 await assert.rejects(
  C.runComparisonBatches(
   cells,metricIds,signal(),
   async request=>{

    if(++calls===2){
     throw Error('transport failure');
    }

    return response(request);
   }
  )
 );

 assert.equal(calls,2);
});

test('cancelled comparison stops before the next batch',async()=>{

 const controller=new AbortController();

 let calls=0;

 await assert.rejects(
  C.runComparisonBatches(
   cells,metricIds,controller.signal,
   async request=>{

    calls++;

    controller.abort();

    return response(request);
   }
  )
 );

 assert.equal(calls,1);
});

test('duplicate resolved selections across batches are rejected',async()=>{

 const duplicated=[
  ...cells.slice(0,20),
  cells[0],
 ];

 await assert.rejects(
  C.runComparisonBatches(
   duplicated,metricIds,signal(),
   async request=>response(request)
  )
 );
});

test('missing response metrics are rejected',()=>{

 const input={
  cells:[cells[0]],
  metricIds,
 };

 const data=response(input);

 delete data.cells[0].metrics.leads_created;

 assert.throws(()=>C.validateBatch(data,input));
});

test('wrong store and period are rejected',()=>{

 const input={
  cells:[cells[0]],
  metricIds,
 };

 const wrongStore=response(input);
 wrongStore.cells[0].storeId='wrong';

 assert.throws(
  ()=>C.validateBatch(wrongStore,input)
 );

 const wrongPeriod=response(input);
 wrongPeriod.cells[0].period.startDate='2026-10-01';

 assert.throws(
  ()=>C.validateBatch(wrongPeriod,input)
 );
});

test('timeline deduplicates shared intervals and preserves selection indexes',async()=>{

 const bucket={
  cellIndex:0,
  startDate:'2026-11-01',
  endDate:'2026-11-02',
  selection:cells[0],
 };

 let queried=0;

 const timeline=await C.runComparisonTimeline(
  [
   bucket,
   {...bucket,cellIndex:1},
  ],
  metricIds,
  stamp,
  signal(),
  async request=>{

   assert.equal(request.asOf,stamp);

   queried+=request.cells.length;

   return response(request);
  }
 );

 assert.equal(queried,1);

 assert.equal(timeline[0].length,1);
 assert.equal(timeline[1].length,1);

 assert.deepEqual(
  timeline[0][0].metrics,
  timeline[1][0].metrics
 );
});

test('CSV escapes spreadsheet formulas and quotes',()=>{

 assert.equal(
  C.csvField('=1+1'),
  '"\'=1+1"'
 );

 assert.equal(
  C.csvField('  @SUM(1)'),
  '"\'  @SUM(1)"'
 );

 assert.equal(
  C.csvField('Loja "A"'),
  '"Loja ""A"""'
 );

 assert.equal(C.csvField(-50),'"-50"');
 assert.equal(C.csvField(null),'""');
});

test('CSV includes UTF8 BOM and safe field boundaries',()=>{

 const csv=C.encodeComparisonCsv([
  ['Loja','Valor'],
  ['Teste;A',0],
 ]);

 assert.equal(csv.codePointAt(0),65279);

 assert.ok(csv.includes('"Teste;A";"0"'));
 assert.ok(csv.includes('\r\n'));
});

test('exports retain zero, missing data and explicit availability',()=>{

 const ids=['leads_created','sales_completed'];

 const result=response({
  cells:[cells[0]],
  metricIds:ids,
 });

 result.cells[0].metrics.sales_completed={
  value:null,
  availability:'unavailable',
  reason:'NO_CANONICAL_SALES_AUTHORITY',
 };

 const rows=C.makeComparisonExportRows(
  result,
  ids,
  id=>({label:id,unit:'count'}),
  ()=> 'Loja A'
 );

 assert.equal(rows.length,3);

 assert.equal(rows[1][11],0);
 assert.equal(rows[2][11],null);

 assert.equal(rows[2][12],'unavailable');

 assert.equal(
  rows[2][13],
  'NO_CANONICAL_SALES_AUTHORITY'
 );
});

test('copied text retains rows and removes injected line separators',()=>{

 assert.equal(
  C.encodeComparisonText([
   ['Loja\nA','Valor'],
   ['B\tC',0],
  ]),
  'Loja A\tValor\nB C\t0'
 );
});
