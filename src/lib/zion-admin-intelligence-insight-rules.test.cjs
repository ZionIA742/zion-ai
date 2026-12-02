"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

const root = path.resolve(__dirname,"../..");

const catalogFile = path.join(
  __dirname,
  "zion-admin-intelligence-insight-rules.ts",
);

const source = fs.readFileSync(catalogFile,"utf8");

const compiled = ts.transpileModule(source,{
  fileName:catalogFile,
  reportDiagnostics:true,
  compilerOptions:{
    target:ts.ScriptTarget.ES2020,
    module:ts.ModuleKind.CommonJS,
  },
});

assert.equal(
  (compiled.diagnostics || []).filter(
    x=>x.category===ts.DiagnosticCategory.Error,
  ).length,
  0,
);

const catalogModule = new Module(catalogFile,module);

catalogModule.filename = catalogFile;
catalogModule.paths = module.paths;

catalogModule._compile(
  compiled.outputText,
  catalogFile,
);

const {
  INSIGHT_RULE_CATALOG_VERSION,
  INSIGHT_RULES,
  INSIGHT_RULE_POLICY,
  getInsightRule,
} = catalogModule.exports;

const IDs = [
  "U01","U02","U03",
  "IA01","IA02","IA03",
  "Q01","Q02","Q03",
  "C01","C02","C03",
  "S01","S02","S03",
  "M01","M02","M03",
  "W01","W02","W03",
];

test("01 exact approved rule inventory and severity distribution",()=>{
  assert.equal(INSIGHT_RULE_CATALOG_VERSION,1);

  assert.deepEqual(
    INSIGHT_RULES.map(rule=>rule.id),
    IDs,
  );

  assert.equal(
    new Set(INSIGHT_RULES.map(rule=>rule.id)).size,
    21,
  );

  const severity = {};

  const nuclei = {};

  for(const rule of INSIGHT_RULES) {
    assert.equal(rule.version,1);

    severity[rule.severity] =
      (severity[rule.severity] || 0) + 1;

    nuclei[rule.nucleusId] =
      (nuclei[rule.nucleusId] || 0) + 1;

    assert.equal(getInsightRule(rule.id),rule);
  }

  assert.deepEqual(severity,{
    opportunity:2,
    positive:3,
    attention:14,
    critical:2,
  });

  assert.equal(Object.keys(nuclei).length,7);

  assert.ok(
    Object.values(nuclei).every(count=>count===3),
  );

  assert.throws(
    ()=>getInsightRule("UNKNOWN"),
    /UNKNOWN_INSIGHT_RULE/,
  );
});

test("02 exact approved thresholds and conservative sample guard",()=>{
  const expected = {
    U01:{minimumDays:30},
    U02:{minimumDays:2},
    U03:{decreasePercent:30,minimumBaseline:20},
    IA01:{
      minimumPercent:10,
      maximumExclusivePercent:30,
      minimumSamples:20,
    },
    IA02:{minimumPercent:30,minimumSamples:20},
    IA03:{minimumPercent:98,minimumSamples:50},
    Q01:{minimumCount:1},
    Q02:{minimumCount:1},
    Q03:{
      greaterThanMilliseconds:60000,
      minimumSamples:30,
      minimumCoveragePercent:100,
    },
    C01:{minimumCount:1},
    C02:{minimumCount:1},
    C03:{increasePercent:20,minimumBaseline:20},
    S01:{minimumCount:1},
    S02:{minimumCount:1},
    S03:{minimumPercent:30,minimumSamples:20},
    M01:{minimumCount:1},
    M02:{minimumCount:1,ageDays:30},
    M03:{increasePercent:30,minimumBaseline:20},
    W01:{minimumCount:1,ageHours:24},
    W02:{minimumCount:1},
    W03:{minimumCount:1},
  };

  for(const rule of INSIGHT_RULES) {
    assert.deepEqual(
      rule.thresholds,
      expected[rule.id],
      rule.id,
    );
  }
});

test("03 scope temporal gates and evidence limitations",()=>{
  for(const rule of INSIGHT_RULES) {
    assert.ok(rule.entity.length>0,rule.id);
    assert.ok(rule.family.length>0,rule.id);
    assert.ok(rule.condition.length>0,rule.id);
    assert.ok(rule.sourcePaths.length>0,rule.id);
    assert.ok(rule.limitations.length>0,rule.id);

    assert.equal(
      new Set(rule.sourcePaths).size,
      rule.sourcePaths.length,
      rule.id,
    );
  }

  assert.equal(getInsightRule("S02").scope,"global");
  assert.equal(getInsightRule("U01").scope,"store");
  assert.equal(getInsightRule("C01").scope,"store");

  assert.equal(
    getInsightRule("U01").evidenceGate,
    "verified_observed_absence",
  );

  for(const id of ["U03","C03","M03"]) {
    const rule = getInsightRule(id);

    assert.equal(
      rule.evidenceGate,
      "verified_comparable_cohorts",
    );

    assert.equal(
      rule.temporal,
      "comparable_30_completed_days",
    );
  }

  for(const id of [
    "Q01","Q02","C02","M01","M02","W01","W02","W03",
  ]) {
    assert.equal(
      getInsightRule(id).temporal,
      "current",
      id,
    );
  }
});

test("04 stable severity family and canonical scope separation",()=>{
  const a = getInsightRule("IA01");
  const c = getInsightRule("IA02");

  assert.equal(a.family,c.family);
  assert.equal(a.entity,c.entity);
  assert.equal(a.temporal,c.temporal);

  assert.equal(
    a.thresholds.maximumExclusivePercent,
    c.thresholds.minimumPercent,
  );

  assert.deepEqual(a.sourcePaths,c.sourcePaths);

  const families = new Map();

  for(const rule of INSIGHT_RULES) {
    const group = families.get(rule.family) || [];

    group.push(rule.id);
    families.set(rule.family,group);
  }

  assert.equal(families.size,20);

  for(const group of families.values()) {
    if(group.length>1) {
      assert.deepEqual(group,["IA01","IA02"]);
    }
  }

  const s02 = getInsightRule("S02");

  assert.ok(
    s02.sourcePaths.every(
      field=>field.startsWith("globalOnlyAudit."),
    ),
  );

  for(const id of ["M01","M02","M03"]) {
    const paths = getInsightRule(id).sourcePaths;

    assert.equal(paths.length,2);

    assert.ok(
      paths.some(field=>field.startsWith(
        "globalOnlyDiagnostics.allIncludedDiagnostics.",
      )),
    );

    assert.ok(
      paths.some(field=>field.startsWith("perStore[].")),
    );

    assert.ok(
      !paths.some(field=>field.startsWith("global.")),
    );
  }

  assert.ok(
    getInsightRule("C03").sourcePaths.every(
      field=>field.endsWith(
        "humanLeadQuoteAcceptedOperations",
      ),
    ),
  );
});

test("05 all catalog source paths exist in approved analytical types",()=>{
  const authorities = {
    product_usage:[
      "product-usage","analyzeProductUsage",
    ],
    ai_performance:[
      "ai-performance","analyzeAiPerformance",
    ],
    conversation_quality:[
      "conversation-quality","analyzeConversationQuality",
    ],
    commercial_performance:[
      "commercial-performance","analyzeCommercialPerformance",
    ],
    security:[
      "security","analyzeSecurity",
    ],
    continuous_improvement:[
      "continuous-improvement","analyzeContinuousImprovement",
    ],
    whatsapp_meta:[
      "whatsapp-meta","analyzeWhatsAppMetaSnapshot",
    ],
  };

  const config = ts.readConfigFile(
    path.join(root,"tsconfig.json"),
    ts.sys.readFile,
  );

  assert.equal(config.error,undefined);

  const parsed = ts.parseJsonConfigFileContent(
    config.config,
    ts.sys,
    root,
  );

  assert.equal(
    parsed.errors.filter(
      e=>e.category===ts.DiagnosticCategory.Error,
    ).length,
    0,
  );

  const files = Object.values(authorities).map(([name])=>
    path.join(
      __dirname,
      "zion-admin-intelligence-" + name + "-analysis.ts",
    )
  );

  const program = ts.createProgram({
    rootNames:files,
    options:{
      ...parsed.options,
      noEmit:true,
      incremental:false,
    },
  });

  const checker = program.getTypeChecker();

  const contractTypes = new Map();

  for(const [nucleus,[name,exportName]] of Object.entries(
    authorities,
  )) {
    const file = path.join(
      __dirname,
      "zion-admin-intelligence-" + name + "-analysis.ts",
    );

    const sf = program.getSourceFile(file);

    assert.ok(sf,nucleus);

    const symbol = checker.getSymbolAtLocation(sf);

    assert.ok(symbol,nucleus);

    const exported = checker.getExportsOfModule(symbol)
      .find(item=>item.getName()===exportName);

    assert.ok(exported,exportName);

    const actual = exported.flags & ts.SymbolFlags.Alias
      ? checker.getAliasedSymbol(exported)
      : exported;

    const type = checker.getTypeOfSymbolAtLocation(
      actual,
      actual.valueDeclaration ||
        actual.declarations?.[0] ||
        sf,
    );

    const signatures = checker.getSignaturesOfType(
      type,
      ts.SignatureKind.Call,
    );

    assert.equal(signatures.length,1,exportName);

    contractTypes.set(nucleus,{
      sf,
      type:checker.getReturnTypeOfSignature(
        signatures[0],
      ),
    });
  }

  let checkedPaths = 0;

  for(const rule of INSIGHT_RULES) {
    const contract = contractTypes.get(rule.nucleusId);

    assert.ok(contract,rule.id);

    for(const field of rule.sourcePaths) {
      let type = contract.type;

      for(const part of field.split(".")) {
        type = checker.getNonNullableType(type);

        const array = part.endsWith("[]");

        const key = array
          ? part.slice(0,-2)
          : part;

        const prop = checker.getPropertyOfType(
          type,key,
        );

        assert.ok(
          prop,
          rule.id + "|" + field + "|MISSING|" + key,
        );

        type = checker.getTypeOfSymbolAtLocation(
          prop,
          prop.valueDeclaration ||
            prop.declarations?.[0] ||
            contract.sf,
        );

        if(array) {
          type = checker.getIndexTypeOfType(
            checker.getNonNullableType(type),
            ts.IndexKind.Number,
          );

          assert.ok(
            type,
            rule.id + "|" + field + "|NOT_ARRAY",
          );
        }
      }

      assert.ok(
        !(type.flags & (
          ts.TypeFlags.Any |
          ts.TypeFlags.Unknown |
          ts.TypeFlags.Never
        )),
        rule.id + "|" + field + "|UNVERIFIED_TYPE",
      );

      checkedPaths++;
    }
  }

  assert.ok(checkedPaths>100);

  console.log(
    "EVIDENCE|CANONICAL_SOURCE_PATHS_CHECKED|" +
      checkedPaths,
  );

  console.log("EVIDENCE|NUCLEUS_TYPES_CHECKED|7");
});

test("06 immutable catalog and deterministic non-operational policy",()=>{
  function frozen(value) {
    if(value===null || typeof value!=="object") {
      return;
    }

    assert.equal(Object.isFrozen(value),true);

    for(const entry of Object.values(value)) {
      frozen(entry);
    }
  }

  frozen(INSIGHT_RULES);
  frozen(INSIGHT_RULE_POLICY);

  assert.throws(()=>{
    INSIGHT_RULES[0].thresholds.minimumDays = 1;
  },TypeError);

  assert.throws(()=>{
    INSIGHT_RULES.push({});
  },TypeError);

  const p = INSIGHT_RULE_POLICY;

  assert.equal(p.deterministic,true);
  assert.equal(p.paidAiRequired,false);
  assert.equal(p.remoteAccessRequiredByCatalog,false);
  assert.equal(p.automaticOperationalActions,false);
  assert.equal(p.missingEvidenceIsZero,false);
  assert.equal(p.insufficientEvidenceResolvesInsight,false);
  assert.equal(p.partialEvidenceMustPreserveReason,true);
  assert.equal(p.comparisonRequiresEquivalentPopulation,true);
  assert.equal(p.comparisonRequiresEquivalentObservation,true);
  assert.equal(p.comparisonRequiresEquivalentSourceSemantics,true);
  assert.equal(p.currentProjectionIsHistoricalState,false);
  assert.equal(p.payingCustomerStatusInferred,false);
  assert.equal(p.severityFamilySupersession,true);

  assert.equal(
    p.stableIdentity,
    "FAMILY_SCOPE_ENTITY_WITHOUT_PERIOD_OR_SEVERITY",
  );

  const sf = ts.createSourceFile(
    catalogFile,
    source,
    ts.ScriptTarget.Latest,
    true,
  );

  let forbiddenDependencies = 0;

  function visit(node) {
    if(
      ts.isImportDeclaration(node) ||
      ts.isImportEqualsDeclaration(node)
    ) {
      forbiddenDependencies++;
    }

    if(ts.isCallExpression(node)) {
      if(
        node.expression.kind===ts.SyntaxKind.ImportKeyword ||
        (
          ts.isIdentifier(node.expression) &&
          [
            "require",
            "fetch",
            "setInterval",
            "setTimeout",
            "eval",
          ].includes(node.expression.text)
        )
      ) {
        forbiddenDependencies++;
      }
    }

    ts.forEachChild(node,visit);
  }

  visit(sf);

  assert.equal(forbiddenDependencies,0);
});
