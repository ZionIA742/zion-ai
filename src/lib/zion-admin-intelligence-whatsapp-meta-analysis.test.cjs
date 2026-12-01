const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const crypto = require("node:crypto");
const ts = require("typescript");

const fixturePath = path.join(
  __dirname,
  "zion-admin-intelligence-whatsapp-meta-snapshot.test.cjs",
);

const fixtureBytes = fs.readFileSync(fixturePath);

assert.equal(
  crypto.createHash("sha256").update(fixtureBytes)
    .digest("hex").toUpperCase(),
  "DF44943BDAFB820F2AD991F59D292067F95E0EFEFAFE152162A91209221FC972",
);

// Reuse only the approved synthetic fixture factory.
// Do not register or rerun tests from another test file.
const fixtureSource = fixtureBytes.toString("utf8");
const boundary = fixtureSource.indexOf(
  'test("01 exact contract inventory"',
);

assert.ok(boundary > 0);

const fixtureModule = new Module(fixturePath, module);
fixtureModule.filename = fixturePath;
fixtureModule.paths = module.paths;

fixtureModule._compile(
  fixtureSource.slice(0,boundary) +
  "\nmodule.exports = {fixture, CF, HF, DEFERRED, IDS};",
  fixturePath,
);

const {fixture,CF,HF,DEFERRED,IDS} = fixtureModule.exports;

const old = require.extensions[".ts"];
let analyze;
let policy;

try {
  require.extensions[".ts"] = (module, filename) => {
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
      (result.diagnostics || []).filter(
        d => d.category === ts.DiagnosticCategory.Error,
      ).length,
      0,
    );

    module._compile(result.outputText,filename);
  };

  const engine = require(
    "./zion-admin-intelligence-whatsapp-meta-analysis.ts",
  );

  analyze = engine.analyzeWhatsAppMetaSnapshot;
  policy = engine.WHATSAPP_META_ANALYSIS_POLICY;
}
finally {
  if (old) require.extensions[".ts"] = old;
  else delete require.extensions[".ts"];
}

const result = options => analyze(fixture(options).run());
const close = (actual,expected) =>
  assert.ok(Math.abs(actual-expected) < 1e-9);

test("WM analysis 01: all 132 count fields preserved", () => {
  const s = fixture().run();
  const a = analyze(s);

  assert.equal(Object.keys(a.global.current.counts).length,87);
  assert.equal(Object.keys(a.global.historical.counts).length,45);

  for (const key of CF) {
    assert.equal(a.global.current.counts[key].value,s.global.current[key]);
  }

  for (const key of HF) {
    assert.equal(a.global.historical.counts[key].value,s.global.historical[key]);
  }
});

test("WM analysis 02: identity and clocks", () => {
  const s = fixture().run();
  const a = analyze(s);

  assert.equal(a.nucleusId,"whatsapp_meta");
  assert.deepEqual(a.scope,s.base.scope);
  assert.deepEqual(a.period,s.base.period);
  assert.equal(a.asOf,s.base.asOf);
  assert.equal(a.currentObservedAt,s.currentObservedAt);
});

test("WM analysis 03: integration coverage uses stores", () => {
  const m = result().global.current.integrationCoveragePercent;
  assert.equal(m.numerator,2);
  assert.equal(m.denominator,2);
  assert.equal(m.metric.value,100);
});

test("WM analysis 04: enabled integration uses records", () => {
  const f = fixture();

  const c = f.raw.perStore[0].current;
  c.integrationRecords++;
  c.standardIntegrations++;
  c.disabledIntegrations++;

  for (const key of [
    "integrationRecords","standardIntegrations","disabledIntegrations",
  ]) {
    f.raw.global.current[key]++;
  }

  const m = analyze(f.run()).global.current
    .enabledActiveIntegrationRecordSharePercent;

  assert.equal(m.numerator,2);
  assert.equal(m.denominator,3);
  close(m.metric.value,200/3);
});

test("WM analysis 05: current inbox clean share", () => {
  const m = result().global.current.inboxProcessedCleanRecordSharePercent;
  assert.equal(m.numerator,2);
  assert.equal(m.denominator,6);
  close(m.metric.value,100/3);
});

test("WM analysis 06: inbox terminal error share", () => {
  const m = result().global.current.inboxTerminalErrorRecordSharePercent;
  close(m.metric.value,100/3);
});

test("WM analysis 07: claimable records", () => {
  const c = result().global.current;
  assert.equal(c.inboxClaimableRecords.value,2);
  close(c.inboxClaimableRecordSharePercent.metric.value,100/3);
});

test("WM analysis 08: claimable age is seconds", () => {
  const m = result().global.current.inboxClaimableMeanAgeSeconds;
  assert.equal(m.unit,"seconds");
  assert.equal(m.numerator,180000);
  assert.equal(m.denominator,2);
  assert.equal(m.metric.value,90000);
});

test("WM analysis 09: older than 24h denominator", () => {
  const m = result().global.current
    .inboxClaimableOver24HoursSharePercent;

  assert.equal(m.denominator,2);
  assert.equal(m.metric.value,100);
});

test("WM analysis 10: zero claimable is not a zero mean", () => {
  const f = fixture();

  for (const c of [
    f.raw.global.current,
    ...f.raw.perStore.map(row=>row.current),
  ]) {
    c.inboxProcessedCleanRecords += c.inboxClaimableCleanRecords;
    c.inboxClaimableCleanRecords = 0;
    c.inboxClaimableOver24HoursRecords = 0;
    c.inboxClaimableAgeSumSeconds = 0;
  }

  const c = analyze(f.run()).global.current;

  assert.equal(c.inboxClaimableRecords.value,0);
  assert.equal(c.inboxClaimableMeanAgeSeconds.metric.value,null);
  assert.equal(
    c.inboxClaimableOver24HoursSharePercent.metric.reason,
    "ZERO_DENOMINATOR",
  );
});

test("WM analysis 11: completion uses canonical inbox", () => {
  const h = result().global.historical;
  assert.equal(h.inboxCompletionEvidenceSharePercent.denominator,4);
  assert.equal(h.inboxCompletionEvidenceSharePercent.metric.value,50);
});

test("WM analysis 12: weighted completion mean", () => {
  const f = fixture();
  const h = f.raw.perStore[0].historical;

  h.inboxCompletionEvidenceRecords = 2;
  h.inboxWithoutCompletionEvidenceRecords = 0;
  h.inboxCompletionDurationSamples = 2;
  h.inboxCompletionDurationSumMs = 3000;

  const g = f.raw.global.historical;
  g.inboxCompletionEvidenceRecords++;
  g.inboxWithoutCompletionEvidenceRecords--;
  g.inboxCompletionDurationSamples++;
  g.inboxCompletionDurationSumMs += 1800;

  const m = analyze(f.run()).global.historical
    .inboxCompletionMeanDurationMs;

  assert.equal(m.numerator,4200);
  assert.equal(m.denominator,3);
  assert.equal(m.metric.value,1400);
  assert.equal(m.unit,"milliseconds");
});

test("WM analysis 13: commercial delivery cohort", () => {
  const m = result().global.historical.messageDeliveryEvidenceSharePercent;
  assert.equal(m.numerator,2);
  assert.equal(m.denominator,4);
  assert.equal(m.metric.value,50);
});

test("WM analysis 14: commercial read cohort", () => {
  const m = result().global.historical.messageReadEvidenceSharePercent;
  assert.equal(m.denominator,4);
  assert.equal(m.metric.value,50);
});

test("WM analysis 15: missing delivery is not failure", () => {
  const a = result();

  assert.equal(
    a.global.historical.messageWithoutDeliveryEvidenceSharePercent
      .metric.value,
    50,
  );

  assert.equal(a.deferredMetrics.completeHistoricalSendFailures.value,null);
  assert.equal(a.policy.missingDelivery,"NOT_PROOF_OF_FAILURE");
});

test("WM analysis 16: preparation mean", () => {
  assert.equal(
    result().global.historical.messagePreparationMeanDurationMs.metric.value,
    100,
  );
});

test("WM analysis 17: provider acceptance mean", () => {
  assert.equal(
    result().global.historical.messageAcceptanceMeanDurationMs.metric.value,
    600,
  );
});

test("WM analysis 18: delivery mean", () => {
  assert.equal(
    result().global.historical.messageDeliveryMeanDurationMs.metric.value,
    1500,
  );
});

test("WM analysis 19: delivery to read mean", () => {
  assert.equal(
    result().global.historical.messageDeliveryToReadMeanDurationMs.metric.value,
    500,
  );
});

test("WM analysis 20: responsible response reference", () => {
  const m = result().global.current.responsibleSentWithResponseIdSharePercent;
  assert.equal(m.denominator,2);
  assert.equal(m.metric.value,100);
});

test("WM analysis 21: responsible send duration", () => {
  assert.equal(
    result().global.historical.responsibleSendMeanDurationMs.metric.value,
    1800,
  );
});

test("WM analysis 22: separate mirror records", () => {
  const h = result().global.historical.counts;
  assert.equal(h.responsibleEventsRegistered.value,4);
  assert.equal(h.assistantWhatsappInboundMirrorRecords.value,4);
  assert.equal(
    policy.responsibleMirror,
    "SEPARATE_MIRROR_NOT_ADDITIONAL_PHYSICAL_MESSAGE",
  );
});

test("WM analysis 23: notification delivery and read cohort", () => {
  const h = result().global.historical;

  assert.equal(h.notificationDeliveryEvidenceSharePercent.denominator,2);
  assert.equal(h.notificationReadEvidenceSharePercent.denominator,2);
  assert.equal(h.notificationDeliveryEvidenceSharePercent.metric.value,100);
  assert.equal(h.notificationReadEvidenceSharePercent.metric.value,100);
});

test("WM analysis 24: notification durations", () => {
  const h = result().global.historical;
  assert.equal(h.notificationDeliveryMeanDurationMs.metric.value,800);
  assert.equal(h.notificationReadMeanDurationMs.metric.value,1000);
});

test("WM analysis 25: notification transport distinct from state", () => {
  const c = result().global.current;
  assert.equal(c.notificationTransportUncertainRecordSharePercent.metric.value,50);
  assert.equal(c.counts.notificationFailedStateRecords.value,2);
});

test("WM analysis 26: expired open number link share", () => {
  const m = result().global.current.numberLinkOpenPastExpirySharePercent;
  assert.equal(m.denominator,2);
  assert.equal(m.metric.value,100);
});

test("WM analysis 27: recovery coverage pooled", () => {
  const r = result().global.operationalRecovery;
  assert.equal(r.coveragePercent.numerator,4);
  assert.equal(r.coveragePercent.denominator,6);
  close(r.coveragePercent.metric.value,200/3);
});

test("WM analysis 28: direct and indirect recovery separate", () => {
  const r = result().global.operationalRecovery;

  close(r.directCoveragePercent.metric.value,100/3);
  close(r.indirectCoveragePercent.metric.value,100/3);
  close(r.withoutRecoveryEvidencePercent.metric.value,100/3);
});

test("WM analysis 29: recovery by failure code", () => {
  const g = result().global.operationalRecovery.byFailureCode;

  assert.equal(g.length,1);
  assert.equal(g[0].failureCode,"whatsapp_sales_ai_failed_final");
  assert.equal(g[0].counts.failureRecords.value,6);
});

test("WM analysis 30: no activation unavailable", () => {
  const r = result({noActivation:true}).global.operationalRecovery;
  assert.equal(r.counts.failureRecords.value,null);
  assert.equal(r.coveragePercent.metric.value,null);
  assert.equal(r.coveragePercent.metric.reason,"NO_RECOVERY_OBSERVATION_WINDOW");
});

test("WM analysis 31: observed zero recovery", () => {
  const r = result({zero:true}).global.operationalRecovery;
  assert.equal(r.counts.failureRecords.value,0);
  assert.equal(r.coveragePercent.metric.value,null);
  assert.equal(r.coveragePercent.metric.reason,"ZERO_DENOMINATOR");
});

test("WM analysis 32: historical zero count and no samples", () => {
  const h = result({zero:true}).global.historical;
  assert.equal(h.counts.inboxReceivedRecords.value,0);
  assert.equal(h.inboxCompletionEvidenceSharePercent.metric.value,null);
  assert.equal(h.inboxCompletionMeanDurationMs.metric.reason,"NO_DURATION_SAMPLES");
});

test("WM analysis 33: actual zero duration", () => {
  const f = fixture();

  for (const h of [
    f.raw.global.historical,
    ...f.raw.perStore.map(row=>row.historical),
  ]) {
    h.inboxCompletionDurationSumMs = 0;
  }

  const m = analyze(f.run()).global.historical.inboxCompletionMeanDurationMs;

  assert.equal(m.metric.value,0);
  assert.equal(m.metric.availability,"available");
  assert.equal(m.denominator,2);
});

test("WM analysis 34: historical precreation versus current", () => {
  const a = result({precreation:true});

  assert.equal(a.global.historical.counts.inboxReceivedRecords.value,null);
  assert.equal(a.global.current.counts.stores.value,2);
  assert.equal(a.global.operationalRecovery.counts.failureRecords.value,null);
});

test("WM analysis 35: empty population unavailable", () => {
  const a = result({empty:true});

  assert.equal(a.global.current.counts.stores.value,null);
  assert.equal(a.global.current.integrationCoveragePercent.metric.value,null);
  assert.equal(a.currentStoreBreadth.withRecordedIntegration.stores.value,null);
  assert.equal(a.population.eligibleStores,0);
});

test("WM analysis 36: temporal coverage stays partial", () => {
  const a = result({creationDay:true});

  assert.equal(a.global.historical.counts.rawWebhookRecords.availability,"partial");
  assert.equal(a.global.historical.messageDeliveryEvidenceSharePercent.metric.availability,"partial");
  assert.equal(a.global.current.counts.stores.availability,"available");
  assert.equal(a.global.operationalRecovery.coveragePercent.metric.availability,"partial");
});

test("WM analysis 37: partial zero never confirmed", () => {
  const a = result({creationDay:true,zero:true});

  assert.equal(a.global.historical.counts.rawWebhookRecords.value,0);
  assert.equal(a.global.historical.counts.rawWebhookRecords.availability,"partial");
});

test("WM analysis 38: exact individual isolation", () => {
  const a = result({individual:true});

  assert.equal(a.perStore.length,1);
  assert.equal(a.global.current.counts.stores.value,1);
  assert.equal(a.globalOnlyWebhooks,null);
  assert.equal(a.population.eligibleStores,1);
});

test("WM analysis 39: global nonstore webhooks", () => {
  const a = result({empty:true});

  assert.equal(a.globalOnlyWebhooks.counts.unattributedWebhookRecords.value,4);
  assert.equal(a.global.historical.counts.rawWebhookRecords.value,null);
});

test("WM analysis 40: empty all-time webhook window", () => {
  const a = result({empty:true,period:{preset:"all_time"}});

  assert.equal(a.globalOnlyWebhooks.hasRequestedPeriodWindow,false);
  assert.equal(a.globalOnlyWebhooks.counts.unattributedWebhookRecords.value,null);
});

test("WM analysis 41: comparison metrics unchanged", () => {
  const s = fixture().run();
  const a = analyze(s);

  assert.deepEqual(a.global.comparisonMetrics,s.global.comparisonMetrics);
  assert.deepEqual(a.comparisonMetricIds,IDS);
  assert.deepEqual(a.comparisonSourceLimitations,s.comparisonSourceLimitations);
  assert.equal(a.global.comparisonMetrics.whatsapp_delivered.metric.value,4);
  assert.equal(a.global.historical.counts.messageAcceptanceCohortDeliveryEvidenceRecords.value,2);
});

test("WM analysis 42: canonical authority preserved", () => {
  const s = fixture().run();
  const a = analyze(s);

  assert.deepEqual(a.canonicalMetrics,s.base.metrics);
  assert.deepEqual(a.canonicalSourceLimitations,s.base.sourceLimitations);
});

test("WM analysis 43: ten deferred measures unchanged", () => {
  const a = result();

  for (const [key,reason] of Object.entries(DEFERRED)) {
    assert.deepEqual(a.deferredMetrics[key],{
      value:null,
      availability:"unavailable",
      reason,
    });
  }
});

test("WM analysis 44: store breadth counts stores not events", () => {
  const a = result();

  assert.equal(a.currentStoreBreadth.withClaimableInboxRecords.stores.value,2);
  assert.equal(a.currentStoreBreadth.withTerminalInboxErrors.sharePercent.metric.value,100);
  assert.equal(a.currentStoreBreadth.withUncertainCommercialIntents.stores.value,0);
});

test("WM analysis 45: future stores excluded", () => {
  const a = result({futureStore:true});

  assert.equal(a.population.eligibleStores,2);
  assert.equal(a.population.excludedFutureStoreIds.length,1);
});

test("WM analysis 46: immutable output and input unchanged", () => {
  const s = fixture().run();
  const original = structuredClone(s);
  const a = analyze(s);

  assert.deepEqual(s,original);

  function frozen(value) {
    if (value && typeof value === "object") {
      assert.equal(Object.isFrozen(value),true);
      for (const child of Object.values(value)) frozen(child);
    }
  }

  frozen(a);
});

test("WM analysis 47: reject population mismatch", () => {
  const s = fixture().run();
  assert.throws(()=>analyze({...s,perStore:[]}));
});

test("WM analysis 48: reject cross-organization replacement", () => {
  const s = fixture().run();

  assert.throws(()=>analyze({
    ...s,
    perStore:s.perStore.map((row,index)=>index===0
      ? {...row,organizationId:"unexpected"}
      : row),
  }));
});

test("WM analysis 49: reject global totals mismatch", () => {
  const s = fixture().run();

  assert.throws(()=>analyze({
    ...s,
    global:{
      ...s.global,
      current:{...s.global.current,inboxRecords:999},
    },
  }));
});

test("WM analysis 50: reject individual global-only leakage", () => {
  const s = fixture({individual:true}).run();

  assert.throws(()=>analyze({
    ...s,
    globalOnlyWebhooks:fixture().run().globalOnlyWebhooks,
  }));
});

test("WM analysis 51: reject invented deferred authority", () => {
  const s = fixture().run();

  assert.throws(()=>analyze({
    ...s,
    deferredMetrics:{
      ...s.deferredMetrics,
      liveMetaConnectivity:{
        value:100,availability:"available",reason:null,
      },
    },
  }));
});

test("WM analysis 52: no paid calls or unsupported conclusions", () => {
  assert.equal(policy.deterministic,true);
  assert.equal(policy.paidAiRequired,false);
  assert.equal(policy.externalProviderCallsRequired,false);
  assert.equal(
    policy.integrationState,
    "RECORDED_CONFIGURATION_NOT_LIVE_CONNECTIVITY",
  );
  assert.equal(
    policy.customerImpact,
    "NOT_ESTABLISHED_BY_OPERATIONAL_COUNTS",
  );
});
