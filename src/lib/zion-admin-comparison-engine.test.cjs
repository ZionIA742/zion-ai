const test = require('node:test');
const assert = require('node:assert/strict');

const {
 COMPARISON_PRESETS,
 getComparisonLocalDate,
 resolveComparisonPeriod,
 calculateDailyAverage,
 calculateRelativeChange,
 calculatePercentagePointChange,
 calculateRate,
} = require('./zion-admin-comparison-engine.ts');

const now = new Date('2026-11-25T22:50:00Z');

const available = value => ({
 value,
 availability:'available',
});

const partial = value => ({
 value,
 availability:'partial',
});

const unavailable = {
 value:null,
 availability:'unavailable',
};

function period(preset,extra={},clock=now,start) {
 return resolveComparisonPeriod(
  {preset,...extra},clock,start
 );
}

test('all fifteen approved presets exist',()=>{
 assert.equal(COMPARISON_PRESETS.length,15);
 assert.equal(new Set(COMPARISON_PRESETS).size,15);
});

test('Sao Paulo calendar does not use UTC day',()=>{
 assert.equal(
  getComparisonLocalDate(
   new Date('2026-11-26T01:00:00Z')
  ),
  '2026-11-25'
 );
});

test('today uses an exclusive next-day boundary',()=>{
 const p = period('today');
 assert.equal(p.startDate,'2026-11-25');
 assert.equal(p.endDateExclusive,'2026-11-26');
 assert.equal(p.days,1);
 assert.equal(p.includesCurrentDay,true);
 assert.equal(p.asOf,now.toISOString());
});

test('yesterday is a completed day',()=>{
 const p = period('yesterday');
 assert.equal(p.startDate,'2026-11-24');
 assert.equal(p.endDate,'2026-11-24');
 assert.equal(p.days,1);
 assert.equal(p.includesCurrentDay,false);
});

test('all rolling windows have correct day counts',()=>{
 for(const days of [7,15,30,60,90]){
  const p = period('last_'+days+'_days');
  assert.equal(p.days,days);
  assert.equal(p.endDate,'2026-11-25');
 }
});

test('weeks begin on Monday',()=>{
 assert.equal(
  period('current_week').startDate,
  '2026-11-23'
 );

 const p = period('previous_week');
 assert.equal(p.startDate,'2026-11-16');
 assert.equal(p.endDate,'2026-11-22');
 assert.equal(p.days,7);
});

test('current and previous months are correct',()=>{
 assert.equal(
  period('current_month').startDate,
  '2026-11-01'
 );

 const p = period('previous_month');
 assert.equal(p.startDate,'2026-10-01');
 assert.equal(p.endDate,'2026-10-31');
 assert.equal(p.days,31);
});

test('year boundaries are correct',()=>{
 const p = period('previous_year');
 assert.equal(p.startDate,'2025-01-01');
 assert.equal(p.endDate,'2025-12-31');
 assert.equal(p.days,365);

 assert.equal(
  period('current_year').startDate,
  '2026-01-01'
 );
});

test('leap years preserve real calendar dates',()=>{
 const p = period(
  'previous_month',
  {},
  new Date('2024-03-15T15:00:00Z')
 );

 assert.equal(p.endDate,'2024-02-29');
 assert.equal(p.days,29);
});

test('custom dates include both selected days',()=>{
 const p = period('custom',{
  startDate:'2026-10-31',
  endDate:'2026-11-02',
 });

 assert.equal(p.days,3);
 assert.equal(p.endDateExclusive,'2026-11-03');
});

test('invalid dates and reversed ranges fail closed',()=>{
 for(const startDate of [
  '2026-02-30',
  '2026-13-01',
  '2026-11-20T00:00:00Z',
  '2026-11-2',
 ]){
  assert.throws(()=>period('custom',{
   startDate,
   endDate:'2026-11-25',
  }));
 }

 assert.throws(()=>period('custom',{
  startDate:'2026-11-20',
  endDate:'2026-11-19',
 }));
});

test('future ranges and unknown presets are rejected',()=>{
 assert.throws(()=>period('custom',{
  startDate:'2026-11-25',
  endDate:'2026-11-26',
 }));

 assert.throws(()=>period('unsupported'));
});

test('all time requires the actual store start date',()=>{
 assert.throws(()=>period('all_time'));

 const p = period(
  'all_time',{},now,'2026-11-01'
 );

 assert.equal(p.days,25);
 assert.equal(p.startDate,'2026-11-01');
});

test('daily averages support unequal periods',()=>{
 assert.equal(
  calculateDailyAverage(available(100),10),10
 );

 assert.equal(
  calculateDailyAverage(available(150),30),5
 );

 assert.equal(
  calculateDailyAverage(available(0),30),0
 );
});

test('relative changes are reference based',()=>{
 assert.equal(
  calculateRelativeChange(
   available(150),available(100)
  ),50
 );

 assert.equal(
  calculateRelativeChange(
   available(50),available(100)
  ),-50
 );

 assert.equal(
  calculateRelativeChange(
   available(0),available(100)
  ),-100
 );
});

test('percentage points differ from relative changes',()=>{
 assert.equal(
  calculatePercentagePointChange(
   available(15),available(10)
  ),5
 );

 assert.equal(
  calculateRelativeChange(
   available(15),available(10)
  ),50
 );
});

test('zero and negative references are not fabricated',()=>{
 assert.equal(
  calculateRelativeChange(
   available(10),available(0)
  ),null
 );

 assert.equal(
  calculateRelativeChange(
   available(10),available(-5)
  ),null
 );
});

test('partial or unavailable values are not confirmed',()=>{
 for(const metric of [partial(10),unavailable]){
  assert.equal(
   calculateDailyAverage(metric,10),null
  );

  assert.equal(
   calculateRelativeChange(
    metric,available(10)
   ),null
  );

  assert.equal(
   calculateRate(metric,available(100)),null
  );

  assert.equal(
   calculatePercentagePointChange(
    metric,available(10)
   ),null
  );
 }
});

test('rates reject invalid populations',()=>{
 assert.equal(
  calculateRate(available(10),available(100)),
  10
 );

 assert.equal(
  calculateRate(available(0),available(100)),
  0
 );

 assert.equal(
  calculateRate(available(0),available(0)),
  null
 );

 assert.equal(
  calculateRate(available(101),available(100)),
  null
 );
});

test('nonfinite data and invalid divisors are rejected',()=>{
 assert.equal(
  calculateDailyAverage(available(Infinity),10),
  null
 );

 assert.equal(
  calculateDailyAverage(available(10),0),
  null
 );

 assert.equal(
  calculateDailyAverage(available(10),1.5),
  null
 );

 assert.equal(
  calculateRelativeChange(
   available(NaN),available(10)
  ),null
 );
});
