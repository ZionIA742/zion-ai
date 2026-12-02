"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

let engine;
let classify;
let comparative;
let windows;

const previous = require.extensions[".ts"];

try {
  require.extensions[".ts"] = (mod,filename) => {
    const result = ts.transpileModule(
      fs.readFileSync(filename,"utf8"),
      {
        fileName:filename,
        reportDiagnostics:true,
        compilerOptions:{
          target:ts.ScriptTarget.ES2020,
          module:ts.ModuleKind.CommonJS,
          esModuleInterop:true,
        },
      },
    );

    assert.equal(
      (result.diagnostics||[]).filter(
        d=>d.category===ts.DiagnosticCategory.Error,
      ).length,0,
    );

    mod._compile(result.outputText,filename);
  };

  engine = require(
    "./zion-admin-intelligence-insight-engine.ts"
  );

  classify = require(
    "./zion-admin-intelligence-insight-classifier.ts"
  ).classifyInsight;

  const mapper = require(
    "./zion-admin-intelligence-insight-comparative-mapping.ts"
  );

  comparative = mapper.mapComparativeInsightEvidence;
  windows = mapper.comparativeInsightWindows;

} finally {
  if(previous) require.extensions[".ts"] = previous;
  else delete require.extensions[".ts"];
}

const batch = engine.evaluateInsightEvidenceBatch;
const run = engine.evaluateInsightRun;

const CLOCK = "2026-12-01T21:00:00.000Z";
const STORE = "00000000-0000-4000-8000-000000000001";
const ORG = "00000000-0000-4000-8000-000000000003";

const W = windows(CLOCK);

function commercial(dates,value,individual=false) {
  const evidence = {
    hasObservationWindow:true,

    historical:{
      counts:{
        humanLeadQuoteAcceptedOperations:{
          value,
          availability:"partial",
          reason:
            "RECORDED_LEAD_SEND_PROVIDER_ACCEPTANCE_ONLY",
        },
      },
    },
  };

  return {
    schemaVersion:1,
    nucleusId:"commercial_performance",
    asOf:CLOCK,

    scope:individual
      ? {kind:"store",storeId:STORE}
      : {kind:"global"},

    period:{...dates},
    selectedStoreCount:1,
    eligibleStoreCount:1,
    excludedFutureStoreIds:[],

    global:structuredClone(evidence),

    perStore:[{
      storeId:STORE,
      organizationId:ORG,
      observedFrom:
        dates.startDate+"T03:00:00.000Z",
      observedUntil:
        dates.endDateExclusive+"T03:00:00.000Z",
      ...structuredClone(evidence),
    }],
  };
}

function evidenceFor(value,base=20,individual=false) {
  return comparative(
    commercial(W.current,value,individual),
    commercial(W.baseline,base,individual),
  );
}

function compareKeys(items) {
  return items.map(item=>item.identity).sort();
}

/**
 * Reuses the existing approved test scenarios without
 * altering their source or registering their other tests.
 *
 * Only the selected callback is executed. The mapper
 * and classifier still run their real implementations.
 */
async function captureApprovedScenario({
  file,
  title,
  modulePattern,
  exportName,
}) {
  const filename = path.resolve(__dirname,file);

  const local = new Module(filename,module);
  local.filename = filename;
  local.paths = Module._nodeModulePaths(
    path.dirname(filename),
  );

  const captured = [];
  const callbacks = [];

  const register = (name,options,fn) => {
    if(name === title) {
      callbacks.push(
        typeof options==="function" ? options : fn,
      );
    }
  };

  register.test = register;

  const originalRequire = local.require.bind(local);

  local.require = function(id) {
    if(id==="node:test") {
      return register;
    }

    const loaded = originalRequire(id);

    if(modulePattern.test(id)) {
      assert.equal(
        typeof loaded[exportName],"function",
      );

      return {
        ...loaded,
        [exportName]:(...args)=>{
          const output = loaded[exportName](...args);

          captured.push({
            args,
            output,
          });

          return output;
        },
      };
    }

    return loaded;
  };

  local._compile(
    fs.readFileSync(filename,"utf8"),
    filename,
  );

  assert.equal(callbacks.length,1,title);
  assert.equal(typeof callbacks[0],"function");

  await callbacks[0]();

  assert.ok(captured.length>0,title);

  return captured;
}

async function singleEvidence() {
  const capture = await captureApprovedScenario({
    file:"zion-admin-intelligence-insight-mapping.test.cjs",
    title:
      "01 exact 18 mapped rules and three comparative exclusions",
    modulePattern:
      /zion-admin-intelligence-insight-mapping(?:\.ts)?$/,
    exportName:"mapSingleWindowInsightEvidence",
  });

  return capture.flatMap(item=>item.output);
}

async function comparativeEvidence() {
  const capture = await captureApprovedScenario({
    file:"zion-admin-intelligence-insight-comparative-mapping.test.cjs",
    title:
      "08 exact comparative inventory scope isolation and immutability",
    modulePattern:
      /zion-admin-intelligence-insight-comparative-mapping(?:\.ts)?$/,
    exportName:"mapComparativeInsightEvidence",
  });

  // The first three successful calls are the
  // approved product, commercial and improvement pairs.
  const first = capture.slice(0,3);

  assert.deepEqual(
    first.map(item=>item.args[0].nucleusId),
    [
      "product_usage",
      "commercial_performance",
      "continuous_improvement",
    ],
  );

  return first.flatMap(item=>item.output);
}

test("01 exact duplicate inputs collapse deterministically",()=>{
  const inputs = evidenceFor(24);

  const original = batch(inputs);

  const replay = batch([
    ...inputs,...inputs,...inputs,
  ]);

  assert.deepEqual(
    replay.ruleEvaluations,
    original.ruleEvaluations,
  );

  assert.deepEqual(
    replay.insights,
    original.insights,
  );

  assert.equal(original.insights.length,2);

  assert.equal(
    replay.counts.exactDuplicatesRemoved,
    inputs.length*2,
  );

  assert.equal(
    replay.counts.distinctRuleEvaluations,
    inputs.length,
  );
});

test("02 conflicting duplicate evidence fails closed",()=>{
  const good = evidenceFor(24);
  const different = evidenceFor(25);

  assert.throws(
    ()=>batch([...good,...different]),
    /CONFLICTING_DUPLICATE_RULE_EVIDENCE/,
  );

  assert.throws(
    ()=>batch([...different,...good]),
    /CONFLICTING_DUPLICATE_RULE_EVIDENCE/,
  );
});

test("03 stable identity preserves global and individual separation",()=>{
  const global = batch(evidenceFor(24));

  const individual = batch(
    evidenceFor(24,20,true),
  );

  assert.equal(global.insights.length,2);
  assert.equal(individual.insights.length,1);

  const globalDecision = global.insights.find(
    item=>item.scope.kind==="global",
  );

  const storeDecision = global.insights.find(
    item=>item.scope.kind==="store",
  );

  assert.ok(globalDecision);
  assert.ok(storeDecision);

  assert.notEqual(
    globalDecision.identity,
    storeDecision.identity,
  );

  assert.equal(
    storeDecision.identity,
    individual.insights[0].identity,
  );

  assert.deepEqual(
    compareKeys(global.insights),
    compareKeys(batch(evidenceFor(30)).insights),
  );
});

test("04 insufficient evidence is not normality or an insight",()=>{
  const insufficient = batch(evidenceFor(24,19));
  const conclusive = batch(evidenceFor(23,20));

  assert.equal(insufficient.insights.length,0);
  assert.equal(insufficient.counts.insufficientFamilies,2);
  assert.equal(insufficient.counts.notTriggeredFamilies,0);

  assert.equal(conclusive.insights.length,0);
  assert.equal(conclusive.counts.insufficientFamilies,0);
  assert.equal(conclusive.counts.notTriggeredFamilies,2);

  const empty = batch([]);

  assert.equal(empty.counts.representedRules,0);
  assert.equal(empty.counts.unrepresentedRules,21);
  assert.equal(empty.counts.notTriggeredFamilies,0);

  assert.equal(
    empty.policy.missingEntityResolvesInsight,
    false,
  );
});

test("05 all 21 mapped rules retain their original classifier decisions",async()=>{
  const direct = await singleEvidence();
  const comparisons = await comparativeEvidence();

  assert.equal(
    new Set(direct.map(item=>item.ruleId)).size,
    18,
  );

  assert.equal(
    new Set(comparisons.map(item=>item.ruleId)).size,
    3,
  );

  const inputs = [
    ...direct,...comparisons,
  ];

  const integrated = batch(inputs);

  assert.equal(integrated.counts.representedRules,21);

  assert.deepEqual(
    integrated.unrepresentedRuleIds,
    [],
  );

  for(const input of inputs) {
    const expected = classify(input);

    const found = integrated.ruleEvaluations.find(
      item=>
        item.identity===expected.identity &&
        item.ruleId===expected.ruleId,
    );

    assert.deepEqual(found,expected);
  }

  const m03 = integrated.ruleEvaluations.filter(
    item=>item.ruleId==="M03",
  );

  assert.ok(m03.length>0);

  for(const item of m03) {
    assert.equal(
      item.state,
      "insufficient_evidence",
    );

    assert.ok(
      item.sourceReasons.includes(
        "CAPTURE_POLICY_EQUIVALENCE_UNVERIFIED",
      ),
    );
  }

  assert.equal(
    integrated.insights.some(
      item=>item.ruleId==="M03",
    ),
    false,
  );

  console.log(
    "EVIDENCE|INTEGRATED_RULE_CATALOG|21",
  );
});

test("06 AI attention and critical share a single effective family",async()=>{
  const inputs = await singleEvidence();

  const result = batch(inputs);

  const groups = result.families.filter(
    item=>
      item.evaluations.some(
        rule=>rule.ruleId==="IA01",
      ) &&
      item.evaluations.some(
        rule=>rule.ruleId==="IA02",
      ),
  );

  assert.ok(
    groups.length>0,
    "Missing approved AI severity family",
  );

  for(const group of groups) {
    assert.equal(
      new Set(
        group.evaluations.map(
          item=>item.identity,
        ),
      ).size,1,
    );

    const triggered = group.evaluations.filter(
      item=>item.state==="triggered",
    );

    assert.ok(triggered.length<=1);

    if(triggered.length===1) {
      assert.deepEqual(
        group.selected,
        triggered[0],
      );
    }

    assert.ok(
      result.insights.filter(
        item=>item.identity===group.identity,
      ).length<=1,
    );
  }

  console.log(
    `EVIDENCE|AI_SEVERITY_FAMILIES|${groups.length}`,
  );
});

test("07 result is deterministic immutable and preserves input",async()=>{
  const inputs = [
    ...await singleEvidence(),
    ...await comparativeEvidence(),
  ];

  const original = JSON.stringify(inputs);

  const a = batch(inputs);
  const b = batch([...inputs].reverse());

  assert.deepEqual(a,b);

  assert.equal(
    JSON.stringify(inputs),
    original,
  );

  assert.equal(Object.isFrozen(a),true);
  assert.equal(Object.isFrozen(a.counts),true);
  assert.equal(Object.isFrozen(a.families),true);
  assert.equal(Object.isFrozen(a.insights),true);

  for(const group of a.families) {
    assert.equal(Object.isFrozen(group),true);

    assert.equal(
      Object.isFrozen(group.evaluations),
      true,
    );

    assert.equal(
      Object.isFrozen(
        group.suppressedTriggeredRuleIds,
      ),
      true,
    );
  }

  assert.equal(
    a.counts.triggeredFamilies+
    a.counts.insufficientFamilies+
    a.counts.notTriggeredFamilies,

    a.counts.distinctFamilies,
  );

  assert.equal(
    a.counts.critical+
    a.counts.attention+
    a.counts.opportunity+
    a.counts.positive,

    a.counts.triggeredFamilies,
  );
});

test("08 run rejects incomplete duplicated and cross-scope nuclei",()=>{
  const root = {
    schemaVersion:1,
    scope:{kind:"global"},
    asOf:CLOCK,
    nucleusId:"product_usage",
  };

  const input = {
    scope:{kind:"global"},
    asOf:CLOCK,
    singleWindows:[],
    comparativeBaselines:[],
  };

  assert.throws(
    ()=>run(input),
    /INCOMPLETE_SINGLE_NUCLEI/,
  );

  assert.throws(
    ()=>run({
      ...input,
      singleWindows:[root,root],
    }),
    /DUPLICATE_SINGLE_NUCLEUS/,
  );

  assert.throws(
    ()=>run({
      ...input,
      singleWindows:[{
        ...root,
        asOf:"2026-12-01T21:00:00.000001Z",
      }],
    }),
    /ANALYTICAL_CLOCK_MISMATCH/,
  );

  assert.throws(
    ()=>run({
      ...input,
      singleWindows:[{
        ...root,
        scope:{
          kind:"store",
          storeId:STORE,
        },
      }],
    }),
    /ANALYTICAL_SCOPE_MISMATCH/,
  );

  const seven = engine.INSIGHT_ENGINE_POLICY
    .requiredNuclei.map(nucleusId=>({
      ...root,nucleusId,
    }));

  assert.throws(
    ()=>run({
      ...input,
      singleWindows:seven,
    }),
    /INCOMPLETE_COMPARATIVE_NUCLEI/,
  );

  assert.throws(
    ()=>run({
      ...input,
      singleWindows:seven,
      comparativeBaselines:[root,root],
    }),
    /DUPLICATE_COMPARATIVE_NUCLEUS/,
  );

  assert.equal(
    engine.INSIGHT_ENGINE_POLICY
      .currentComparativeProjectionReused,
    true,
  );

  assert.equal(
    engine.INSIGHT_ENGINE_POLICY
      .productionExecutionEnabled,
    false,
  );

  assert.equal(
    engine.INSIGHT_ENGINE_POLICY
      .automaticOperationalActions,
    false,
  );
});
