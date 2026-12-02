"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

const previous = require.extensions[".ts"];

let presentation;
let rules;
let engine;
let classify;
let map;
let comparative;

function loader(mod,filename) {
  const result = ts.transpileModule(
    fs.readFileSync(filename,"utf8"),
    {
      fileName:filename,
      reportDiagnostics:true,

      compilerOptions:{
        target:ts.ScriptTarget.ES2022,
        module:ts.ModuleKind.CommonJS,
        esModuleInterop:true,
      },
    },
  );

  assert.equal(
    (result.diagnostics||[]).filter(
      item=>item.category===
        ts.DiagnosticCategory.Error,
    ).length,
    0,
  );

  mod._compile(
    result.outputText,filename,
  );
}

try {
  require.extensions[".ts"] = loader;

  presentation = require(
    "./zion-admin-intelligence-insight-presentation.ts"
  );

  rules = require(
    "./zion-admin-intelligence-insight-rules.ts"
  ).INSIGHT_RULES;

  engine = require(
    "./zion-admin-intelligence-insight-engine.ts"
  );

  classify = require(
    "./zion-admin-intelligence-insight-classifier.ts"
  ).classifyInsight;

  map = require(
    "./zion-admin-intelligence-insight-mapping.ts"
  ).mapSingleWindowInsightEvidence;

  comparative = require(
    "./zion-admin-intelligence-insight-comparative-mapping.ts"
  ).mapComparativeInsightEvidence;

} finally {
  if(previous) {
    require.extensions[".ts"] = previous;
  } else {
    delete require.extensions[".ts"];
  }
}

const present =
  presentation.presentInsightEvaluation;

const presentBatch =
  presentation.presentInsightBatch;

const catalog =
  presentation.INSIGHT_PRESENTATION_CATALOG;

function fixtureModule(file,marker,exportsCode) {
  const filename = path.resolve(
    __dirname,file,
  );

  const source = fs.readFileSync(
    filename,"utf8",
  );

  const cut = source.indexOf(marker);

  assert.ok(cut>0,filename);

  assert.equal(
    source.indexOf(
      marker,cut+marker.length,
    ),
    -1,
  );

  const local = new Module(
    filename,module,
  );

  local.filename = filename;

  local.paths = Module._nodeModulePaths(
    path.dirname(filename),
  );

  const originalRequire =
    local.require.bind(local);

  local.require = function(id) {
    if(id==="node:test") {
      return ()=>{
        throw new Error(
          "UNEXPECTED_TEST_REGISTRATION",
        );
      };
    }

    return originalRequire(id);
  };

  const saved =
    require.extensions[".ts"];

  try {
    require.extensions[".ts"] = loader;

    local._compile(
      source.slice(0,cut)+
      "\nmodule.exports = "+
      exportsCode+";\n",
      filename,
    );

  } finally {
    if(saved) {
      require.extensions[".ts"] = saved;
    } else {
      delete require.extensions[".ts"];
    }
  }

  return local.exports;
}

const direct = fixtureModule(
  "zion-admin-intelligence-insight-mapping.test.cjs",

  'test("01 exact 18 mapped rules and three comparative exclusions"',

  "{product,ai,quality,commercial,security,improvement,whatsapp,available,partial}",
);

const comparisons = fixtureModule(
  "zion-admin-intelligence-insight-comparative-mapping.test.cjs",

  'test("01 exact two completed thirty-day windows"',

  "{product,commercial,improvement,W}",
);

function select(analysis,id,scope="store") {
  const inputs = map(analysis).filter(
    input=>
      input.ruleId===id &&
      input.scope.kind===scope,
  );

  assert.equal(inputs.length,1,id);

  return inputs[0];
}

function compareInputs(
  type,current,baseline,
) {
  return comparative(
    comparisons[type](
      comparisons.W.current,current,
    ),

    comparisons[type](
      comparisons.W.baseline,baseline,
    ),
  );
}

function allInputs() {
  const absence = direct.product();

  const usageRow =
    absence.features[0].stores[0];

  usageRow.recurringActivityObserved =
    false;

  usageRow.signals = [{
    signalId:
      "catalog_quote_items_recorded",

    metric:direct.available(0),

    activeDays:{
      value:null,
      availability:"unavailable",
      reason:"NO_OBSERVATION_WINDOW",
    },
  }];

  const invalidGoal = direct.commercial();

  invalidGoal.perStore[0].current.counts
    .goalEnabledInvalidAmountRecords =
      direct.partial(
        1,"CURRENT_GOAL_CONFIGURATION_ONLY",
      );

  return [
    select(absence,"U01"),
    select(direct.product(),"U02"),

    ...compareInputs(
      "product",14,20,
    ),

    select(direct.ai(2,18),"IA01"),
    select(direct.ai(6,14),"IA02"),
    select(direct.ai(1,49),"IA03"),

    ...map(direct.quality()),

    select(direct.commercial(),"C01"),
    select(invalidGoal,"C02"),

    ...compareInputs(
      "commercial",24,20,
    ),

    ...map(direct.security()),
    ...map(direct.improvement()),

    ...compareInputs(
      "improvement",100,20,
    ),

    ...map(direct.whatsapp()),
  ];
}

test("01 exact Portuguese presentation inventory for 21 approved rules",()=>{
  assert.deepEqual(
    Object.keys(catalog).sort(),
    rules.map(rule=>rule.id).sort(),
  );

  assert.equal(
    Object.keys(catalog).length,21,
  );

  assert.equal(
    Object.isFrozen(catalog),true,
  );

  for(const value of Object.values(catalog)) {
    assert.ok(value.title.length>0);
    assert.ok(value.explanation.length>0);
    assert.ok(value.recommendation.length>0);
    assert.ok(value.limitations.length>0);

    assert.equal(Object.isFrozen(value),true);

    assert.equal(
      Object.isFrozen(value.limitations),
      true,
    );
  }

  console.log(
    "EVIDENCE|RULE_PRESENTATIONS|21",
  );
});

test("02 all approved rule decisions preserve classification and numerical evidence",()=>{
  const inputs = allInputs();

  const decisions = inputs.map(classify);

  assert.equal(
    new Set(
      decisions.map(item=>item.ruleId),
    ).size,
    21,
  );

  const triggered = new Set();

  for(const decision of decisions) {
    const before = JSON.stringify(decision);

    const p = present(decision);

    assert.equal(
      p.classification,decision,
    );

    assert.equal(
      JSON.stringify(decision),before,
    );

    assert.deepEqual(
      Object.fromEntries(
        p.evidence.map(
          row=>[row.key,row.value],
        ),
      ),
      decision.evidenceValues ?? {},
    );

    assert.deepEqual(
      p.provenance.sourceReasons,
      decision.sourceReasons,
    );

    if(decision.state==="triggered") {
      triggered.add(decision.ruleId);

      assert.ok(p.recommendation);
      assert.ok(p.severityLabel);
    } else {
      assert.equal(p.recommendation,null);
      assert.equal(p.severityLabel,null);
    }
  }

  assert.deepEqual(
    [...triggered].sort(),
    rules.filter(
      rule=>rule.id!=="M03",
    ).map(
      rule=>rule.id,
    ).sort(),
  );

  console.log(
    "EVIDENCE|TRIGGERED_PRESENTATIONS_TESTED|20",
  );
});

test("03 C03 and U03 retain exact comparative values without changing conclusions",()=>{
  const positive = present(
    classify(
      compareInputs(
        "commercial",24,20,
      )[0],
    ),
  );

  assert.equal(
    positive.classification.ruleId,
    "C03",
  );

  const evidence = Object.fromEntries(
    positive.evidence.map(
      item=>[item.key,item.value],
    ),
  );

  assert.deepEqual(evidence,{
    currentCount:24,
    baselineCount:20,
    relativeChangePercent:20,
  });

  assert.equal(
    positive.evidence.find(
      item=>item.key===
        "relativeChangePercent",
    ).unit,
    "percent",
  );

  assert.ok(
    positive.limitations.some(
      item=>item.includes("receita"),
    ),
  );

  const decrease = present(
    classify(
      compareInputs(
        "product",14,20,
      )[0],
    ),
  );

  assert.equal(
    decrease.classification.evidenceValues
      .relativeChangePercent,
    -30,
  );

  assert.equal(
    decrease.classification.severity,
    "attention",
  );

  console.log(
    "EVIDENCE|EXACT_COMPARATIVE_VALUES|PASS",
  );
});

test("04 insufficient evidence and non-triggered states cannot become findings",()=>{
  const blocked = present(
    classify(
      compareInputs(
        "improvement",100,20,
      )[0],
    ),
  );

  assert.equal(
    blocked.classification.state,
    "insufficient_evidence",
  );

  assert.equal(blocked.recommendation,null);
  assert.equal(blocked.severityLabel,null);
  assert.deepEqual(blocked.evidence,[]);

  assert.ok(
    blocked.explanation.includes(
      "equivalência histórica",
    ),
  );

  assert.ok(
    blocked.provenance.sourceReasons.includes(
      "CAPTURE_POLICY_EQUIVALENCE_UNVERIFIED",
    ),
  );

  const smallSample = present(
    classify(
      select(direct.ai(1,1),"IA01"),
    ),
  );

  assert.equal(
    smallSample.classification.state,
    "insufficient_evidence",
  );

  assert.equal(
    smallSample.recommendation,null,
  );

  assert.ok(
    smallSample.explanation.includes(
      "amostra",
    ),
  );

  const notTriggered = present(
    classify(
      select(
        direct.commercial(),"C02",
      ),
    ),
  );

  assert.equal(
    notTriggered.classification.state,
    "not_triggered",
  );

  assert.equal(
    notTriggered.recommendation,null,
  );

  assert.ok(
    notTriggered.explanation.includes(
      "não comprova normalidade",
    ),
  );
});

test("05 exact evidence units and AI attribution boundaries",()=>{
  const p95 = present(
    classify(
      select(direct.quality(),"Q03"),
    ),
  );

  assert.equal(
    p95.evidence.find(
      item=>item.key==="percentileMs",
    ).value,
    61000,
  );

  assert.equal(
    p95.evidence.find(
      item=>item.key==="percentileMs",
    ).unit,
    "milliseconds",
  );

  assert.equal(
    p95.evidence.find(
      item=>item.key===
        "sampleCoveragePercent",
    ).value,
    100,
  );

  const recurring = present(
    classify(
      select(direct.product(),"U02"),
    ),
  );

  assert.equal(
    recurring.evidence.find(
      item=>item.key==="observedCount",
    ).unit,
    "days",
  );

  const ai = direct.ai(6,14);

  ai.perStore[0].groups[0]
    .evidenceClass = "sales_capture_only";

  ai.perStore[0].groups[0]
    .attribution = "candidate_sales_ai";

  const candidate = present(
    classify(select(ai,"IA02")),
  );

  assert.equal(
    candidate.entityLabel,
    "Classe com marcador de captura da Vendedora",
  );

  assert.notEqual(
    candidate.entityLabel,
    "IA Vendedora com atribuição explícita",
  );
});

test("06 engine integration preserves effective identities and severity family selection",()=>{
  const inputs = [
    ...map(direct.ai(6,14)),
    ...map(direct.quality()),
    ...map(direct.security()),
    ...map(direct.whatsapp()),
    ...compareInputs(
      "commercial",24,20,
    ),
    ...compareInputs(
      "improvement",100,20,
    ),
  ];

  const batch =
    engine.evaluateInsightEvidenceBatch(
      inputs,
    );

  const output =
    presentBatch(batch);

  assert.equal(
    output.insights.length,
    batch.insights.length,
  );

  assert.equal(
    output.evaluations.length,
    batch.ruleEvaluations.length,
  );

  assert.deepEqual(
    output.insights.map(
      item=>item.classification,
    ),
    batch.insights,
  );

  assert.deepEqual(
    output.counts,batch.counts,
  );

  assert.equal(
    new Set(
      output.insights.map(
        item=>item.classification.identity,
      ),
    ).size,
    output.insights.length,
  );

  assert.ok(
    output.insights.some(
      item=>item.classification.ruleId==="IA02",
    ),
  );

  assert.equal(
    output.insights.some(
      item=>item.classification.ruleId==="IA01",
    ),
    false,
  );

  assert.equal(
    output.insights.some(
      item=>item.classification.ruleId==="M03",
    ),
    false,
  );

  assert.equal(
    output.evaluations.some(
      item=>
        item.classification.ruleId==="M03" &&
        item.recommendation===null,
    ),
    true,
  );

  console.log(
    "EVIDENCE|ENGINE_EFFECTIVE_INSIGHT_PARITY|PASS",
  );
});

test("07 immutable deterministic presentation and administrative-only recommendations",()=>{
  for(const input of allInputs()) {
    const decision = classify(input);

    const a = present(decision);
    const b = present(decision);

    assert.deepEqual(a,b);

    assert.equal(Object.isFrozen(a),true);

    assert.equal(
      Object.isFrozen(a.evidence),
      true,
    );

    assert.equal(
      Object.isFrozen(a.provenance),
      true,
    );

    assert.equal(
      Object.isFrozen(
        a.provenance.declaredSourcePaths,
      ),
      true,
    );

    assert.equal(
      a.provenance.sourcePathsAreNotRecordReferences,
      true,
    );

    for(const row of a.evidence) {
      assert.equal(Object.isFrozen(row),true);
    }

    if(a.recommendation) {
      assert.equal(
        a.recommendation.kind,
        "administrative_review",
      );

      assert.equal(
        a.recommendation.humanDecisionRequired,
        true,
      );

      assert.equal(
        a.recommendation.automaticExecution,
        false,
      );

      assert.equal(
        Object.isFrozen(a.recommendation),
        true,
      );
    }
  }

  assert.equal(
    presentation.INSIGHT_PRESENTATION_POLICY
      .automaticOperationalActions,
    false,
  );

  assert.equal(
    presentation.INSIGHT_PRESENTATION_POLICY
      .paidAiRequired,
    false,
  );

  assert.equal(
    presentation.INSIGHT_PRESENTATION_POLICY
      .recomputeEvidence,
    false,
  );
});

test("08 invalid presentation metadata and forged conclusions fail closed",()=>{
  const decision = classify(
    compareInputs(
      "commercial",24,20,
    )[0],
  );

  assert.throws(
    ()=>present({
      ...decision,
      ruleVersion:999,
    }),
    /RULE_METADATA_MISMATCH/,
  );

  assert.throws(
    ()=>present({
      ...decision,
      severity:"critical",
    }),
    /SEVERITY_MISMATCH/,
  );

  assert.throws(
    ()=>present({
      ...decision,
      evidenceValues:null,
    }),
    /MISSING_TRIGGERED_EVIDENCE/,
  );

  assert.throws(
    ()=>present({
      ...decision,
      evidenceValues:{
        ...decision.evidenceValues,
        currentCount:Infinity,
      },
    }),
    /NONFINITE_EVIDENCE/,
  );

  assert.throws(
    ()=>present({
      ...decision,
      evidenceValues:{
        ...decision.evidenceValues,
        unsupportedValue:10,
      },
    }),
    /UNRECONCILED_EVIDENCE_KEY/,
  );

  const blocked = classify(
    compareInputs(
      "improvement",100,20,
    )[0],
  );

  assert.throws(
    ()=>present({
      ...blocked,
      state:"triggered",
      severity:"attention",
      reason:"RULE_CONDITION_MET",
      evidenceValues:{
        currentCount:100,
        baselineCount:20,
        relativeChangePercent:400,
      },
    }),
    /M03_CAPTURE_EQUIVALENCE_UNVERIFIED/,
  );

  const batch =
    engine.evaluateInsightEvidenceBatch(
      compareInputs(
        "commercial",24,20,
      ),
    );

  assert.throws(
    ()=>presentBatch({
      ...batch,
      insights:[
        ...batch.insights,
        batch.insights[0],
      ],
    }),
    /INVALID_EFFECTIVE_INSIGHT/,
  );
});
