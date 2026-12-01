const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const ts = require("typescript");

const previous = require.extensions[".ts"];
let adapter;
let planner;

try {
  require.extensions[".ts"] = (module, filename) => {
    const result = ts.transpileModule(
      fs.readFileSync(filename, "utf8"),
      {
        fileName: filename,
        reportDiagnostics: true,
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.CommonJS,
          esModuleInterop: true,
        },
      },
    );

    assert.equal(
      (result.diagnostics || []).filter(
        item => item.category === ts.DiagnosticCategory.Error,
      ).length,
      0,
    );

    module._compile(result.outputText, filename);
  };

  adapter = require(
    "./zion-admin-intelligence-whatsapp-meta-snapshot.ts",
  );

  planner = require("./zion-admin-intelligence-period.ts");
} finally {
  if (previous) require.extensions[".ts"] = previous;
  else delete require.extensions[".ts"];
}

const {
  prepareWhatsAppMetaSnapshot: prepare,
  adaptWhatsAppMetaSnapshot: adapt,
  WHATSAPP_META_CURRENT_FIELDS: CF,
  WHATSAPP_META_HISTORICAL_FIELDS: HF,
  WHATSAPP_META_COMPARISON_METRIC_IDS: IDS,
  WHATSAPP_META_COMPARISON_LIMITATIONS: LIMITS,
  WHATSAPP_META_DEFERRED_REASONS: DEFERRED,
} = adapter;

const CLOCK = new Date("2026-12-01T19:00:00.000Z");
const ASOF = CLOCK.toISOString();
const CURRENT = "2026-12-01T19:00:00.123456Z";
const ACTIVATION = "2026-11-01T03:00:00.000Z";
const GLOBAL = { kind: "global" };
const TODAY = { preset: "today" };
const ORG = "11111111-1111-4111-8111-111111111111";

const storeId = n =>
  `00000000-0000-4000-8000-${String(n).padStart(12,"0")}`;

const zeros = fields =>
  Object.fromEntries(fields.map(key => [key,0]));

const available = (value, reason = null) =>
  ({value,availability:"available",reason});

const partial = (value, reason) =>
  ({value,availability:"partial",reason});

const unavailable = reason =>
  ({value:null,availability:"unavailable",reason});

function cur() {
  return {
    ...zeros(CF),
    stores: 1,
    storesWithIntegration: 1,
    integrationRecords: 1,
    enabledActiveIntegrations: 1,
    coexistenceIntegrations: 1,
    enabledCoexistenceIntegrations: 1,
    storesWithActiveSubscription: 1,
    inboxRecords: 3,
    inboxProcessedCleanRecords: 1,
    inboxClaimableCleanRecords: 1,
    inboxTerminalErrorRecords: 1,
    inboxClaimableOver24HoursRecords: 1,
    inboxClaimableAgeSumSeconds: 90000,
    inboxRecordedAttemptCounterSum: 4,
    inboxMultipleAttemptRecords: 1,
    commercialOutboundIntentRecords: 2,
    commercialSentStateRecords: 1,
    commercialTemplateRequiredRecords: 1,
    responsibleEventRecords: 2,
    responsibleReceivedRecords: 1,
    responsibleReceivedBelowAttemptLimitRecords: 1,
    responsibleSentRecords: 1,
    responsibleSentWithResponseIdRecords: 1,
    responsibleInboundLinkRecords: 2,
    responsibleAssistantLinkRecords: 1,
    notificationRecords: 2,
    notificationSentStateRecords: 1,
    notificationFailedStateRecords: 1,
    notificationTransportSentRecords: 1,
    notificationTransportUncertainRecords: 1,
    notificationPanelSyncRecords: 1,
    bindingRequestRecords: 1,
    bindingOpenStateRecords: 1,
    numberLinkRecords: 1,
    numberLinkIssuedStateRecords: 1,
    numberLinkOpenPastExpiryRecords: 1,
  };
}

function hist() {
  return {
    ...zeros(HF),
    rawWebhookRecords: 4,
    inboxReceivedRecords: 3,
    inboxCanonicalReceivedRecords: 2,
    inboxOtherReceivedRecords: 1,
    inboxMessageEventRecords: 1,
    inboxStatusEventRecords: 1,
    inboxCompletionEvidenceRecords: 1,
    inboxWithoutCompletionEvidenceRecords: 1,
    inboxCompletionDurationSamples: 1,
    inboxCompletionDurationSumMs: 1200,
    messageAcceptanceCohortRecords: 2,
    messageAcceptanceCohortDeliveryEvidenceRecords: 1,
    messageAcceptanceCohortReadEvidenceRecords: 1,
    messageAcceptanceCohortWithoutDeliveryEvidenceRecords: 1,
    messagePreparationDurationSamples: 2,
    messagePreparationDurationSumMs: 200,
    messageAcceptanceDurationSamples: 2,
    messageAcceptanceDurationSumMs: 1200,
    messageDeliveryDurationSamples: 1,
    messageDeliveryDurationSumMs: 1500,
    messageDeliveryToReadDurationSamples: 1,
    messageDeliveryToReadDurationSumMs: 500,
    responsibleEventsRegistered: 2,
    responsibleSentFinishEvidenceRecords: 1,
    responsibleSendDurationSamples: 1,
    responsibleSendDurationSumMs: 1800,
    assistantWhatsappInboundMirrorRecords: 2,
    notificationSentCohortRecords: 1,
    notificationDeliveryEvidenceRecords: 1,
    notificationReadEvidenceRecords: 1,
    notificationDeliveryDurationSamples: 1,
    notificationDeliveryDurationSumMs: 800,
    notificationReadDurationSamples: 1,
    notificationReadDurationSumMs: 1000,
    notificationsRegistered: 2,
    bindingRequestsRegistered: 1,
    numberLinksRegistered: 1,
    uncertainReviewEventsRegistered: 1,
  };
}

function recovery(window, count = 1, activation = ACTIVATION) {
  return {
    activatedAt: activation,
    hasObservationWindow: window,
    byFailureCode: window && count > 0
      ? [{
          source: "channel_whatsapp_inbox",
          failureCode: "whatsapp_sales_ai_failed_final",
          failureRecords: 3 * count,
          directRecoveryRecords: count,
          indirectlyCoveredRecords: count,
          coveredRecords: 2 * count,
          withoutRecoveryEvidence: count,
        }]
      : [],
  };
}

function aggregate(rows, fields, property) {
  const included = rows.filter(row => row[property] !== null);

  if (!included.length) return null;

  return Object.fromEntries(
    fields.map(key => [
      key,
      included.reduce((sum,row) => sum + row[property][key],0),
    ]),
  );
}

function fixture(options = {}) {
  const scope = options.individual
    ? {kind:"store",storeId:storeId(1)}
    : GLOBAL;

  const period = options.precreation
    ? {preset:"custom",startDate:"2026-10-01",endDate:"2026-10-02"}
    : options.period || TODAY;

  const inventory = {
    complete:true,
    stores: Array.from(
      {length: options.empty ? 0 : options.count ?? 2},
      (_,index) => ({
        storeId: storeId(index+1),
        organizationId: ORG,
        createdAt: options.creationDay
          ? "2026-12-01T12:00:00.123456Z"
          : "2026-11-15T12:00:00Z",
      }),
    ),
  };

  if (options.individual) {
    inventory.stores = inventory.stores.slice(0,1);
  }

  if (options.futureStore) {
    inventory.stores.push({
      storeId:storeId(999),
      organizationId:ORG,
      createdAt:"2026-12-02T12:00:00Z",
    });
  }

  const plan = planner.planIntelligencePeriod(
    scope,period,inventory,CLOCK,
  );

  const req = prepare(scope,period,CLOCK);
  const perStore = [];
  const comparisonBatches = [];

  const batches = plan.batches.map(batch => {
    const comparisons = [];

    const cells = batch.map(cell => {
      const start = cell.period.startDate+"T03:00:00Z";
      const end = cell.period.endDateExclusive+"T03:00:00Z";

      const from = Date.parse(cell.storeCreatedAt) > Date.parse(start)
        ? cell.storeCreatedAt : start;

      const until = Date.parse(end) < CLOCK.getTime()
        ? end : ASOF;

      const window = Date.parse(from) < Date.parse(until);

      const temporalPartial =
        cell.period.startDate < cell.storeCreatedAt.slice(0,10);

      const h = window
        ? options.zero ? zeros(HF) : hist()
        : null;

      const c = cur();

      const recoveryWindow = window && !options.noActivation;

      const row = {
        storeId:cell.storeId,
        organizationId:cell.organizationId,
        observedFrom:from,
        observedUntil:until,
        hasObservationWindow:window,
        hasCurrentScope:true,
        historical:h,
        current:c,
        operationalRecovery:recovery(
          recoveryWindow,
          options.zero ? 0 : 1,
          options.noActivation ? null : ACTIVATION,
        ),
      };

      perStore.push(row);

      const identity = {
        storeId:cell.storeId,
        organizationId:cell.organizationId,
        startDate:cell.period.startDate,
        endDateExclusive:cell.period.endDateExclusive,
        observedFrom:from,
        observedUntil:until,
      };

      comparisons.push({
        ...identity,
        metrics:Object.fromEntries(IDS.map(id => {
          if (!window) {
            return [id,unavailable("NO_STORE_COVERAGE")];
          }

          if (id === "whatsapp_send_failures") {
            return [id,unavailable(LIMITS[id])];
          }

          const n = options.zero ? 0 :
            id === "whatsapp_events_received" ? h.inboxReceivedRecords :
            id === "whatsapp_diagnostic_occurrences" ? 1 : 2;

          return [
            id,
            temporalPartial
              ? partial(n,"PERIOD_BEFORE_STORE_CREATION")
              : available(n,LIMITS[id] ?? null),
          ];
        })),
      });

      return {
        ...identity,
        metrics:{
          diagnostic_occurrences: !window
            ? unavailable("NO_STORE_COVERAGE")
            : temporalPartial
              ? partial(options.zero ? 0 : 2,
                "PERIOD_BEFORE_STORE_CREATION")
              : available(options.zero ? 0 : 2,
                "CAPTURED_INCIDENTS_ONLY"),
        },
      };
    });

    comparisonBatches.push({
      schemaVersion:1,
      timezone:"America/Sao_Paulo",
      asOf:ASOF,
      cells:comparisons,
    });

    return {
      schemaVersion:1,
      timezone:"America/Sao_Paulo",
      asOf:ASOF,
      cells,
    };
  });

  const observed = perStore.filter(row => row.hasObservationWindow);
  const recoveryWindow = observed.length > 0 && !options.noActivation;

  const raw = {
    schemaVersion:1,
    nucleusId:"whatsapp_meta",
    base:{
      schemaVersion:1,
      timezone:"America/Sao_Paulo",
      asOf:ASOF,
      scope,
      period:{
        startDate:plan.period?.startDate ?? null,
        endDateExclusive:req.rpcArgs.p_end_date_exclusive,
      },
      inventory,
      selectedStoreCount:plan.selectedStoreCount,
      eligibleStoreCount:plan.cells.length,
      batches,
    },
    whatsappComparisonBatches:comparisonBatches,
    currentObservedAt:CURRENT,
    global:{
      hasObservationWindow:observed.length > 0,
      hasCurrentScope:perStore.length > 0,
      historical:aggregate(perStore,HF,"historical"),
      current:aggregate(perStore,CF,"current"),
      operationalRecovery:recovery(
        recoveryWindow,
        options.zero ? 0 : observed.length,
        options.noActivation ? null : ACTIVATION,
      ),
    },
    perStore,
    globalOnlyWebhooks:options.individual ? null : {
      hasRequestedPeriodWindow:plan.period !== null,
      unattributedWebhookRecords:plan.period === null ? null : 4,
      organizationOnlyWebhookRecords:plan.period === null ? null : 2,
      invalidStoreScopeWebhookRecords:plan.period === null ? null : 1,
    },
    deferredMetrics:Object.fromEntries(
      Object.entries(DEFERRED).map(([key,reason]) =>
        [key,unavailable(reason)]
      ),
    ),
  };

  return {
    raw,
    run: () => adapt(scope,period,CLOCK,raw),
  };
}

test("01 exact contract inventory", () => {
  assert.equal(CF.length,87);
  assert.equal(HF.length,45);
  assert.equal(IDS.length,7);
  assert.equal(Object.keys(DEFERRED).length,10);
  assert.equal(new Set(CF).size,87);
  assert.equal(new Set(HF).size,45);
});

test("02 exactly four trusted RPC arguments", () => {
  assert.deepEqual(prepare(GLOBAL,TODAY,CLOCK).rpcArgs,{
    p_store_id:null,
    p_start_date:"2026-12-01",
    p_end_date_exclusive:"2026-12-02",
    p_as_of:ASOF,
  });
});

test("03 all time requests null start", () => {
  assert.equal(
    prepare(GLOBAL,{preset:"all_time"},CLOCK)
      .rpcArgs.p_start_date,
    null,
  );
});

test("04 valid positive global snapshot", () => {
  const s = fixture().run();
  assert.equal(s.global.current.stores,2);
  assert.equal(s.global.historical.rawWebhookRecords,8);
  assert.equal(s.global.operationalRecovery.failureRecords,6);
  assert.equal(s.global.operationalRecovery.coveredRecords,4);
});

test("05 individual scope", () => {
  const s = fixture({individual:true}).run();
  assert.equal(s.perStore.length,1);
  assert.equal(s.perStore[0].storeId,storeId(1));
  assert.equal(s.globalOnlyWebhooks,null);
});

test("06 precreation retains current and null history", () => {
  const s = fixture({precreation:true}).run();
  assert.equal(s.global.historical,null);
  assert.equal(s.global.current.stores,2);
  assert.equal(s.global.operationalRecovery.hasObservationWindow,false);
  assert.equal(
    s.global.comparisonMetrics.whatsapp_events_received.metric.value,
    null,
  );
});

test("07 observed zero remains zero", () => {
  const s = fixture({zero:true}).run();
  assert.equal(s.global.historical.inboxReceivedRecords,0);
  assert.equal(s.global.operationalRecovery.failureRecords,0);
  assert.equal(s.global.operationalRecovery.hasObservationWindow,true);
});

test("08 empty all time has no invented observation", () => {
  const s = fixture({empty:true,period:{preset:"all_time"}}).run();
  assert.equal(s.global.current,null);
  assert.equal(s.global.historical,null);
  assert.equal(s.globalOnlyWebhooks.hasRequestedPeriodWindow,false);
  assert.equal(s.globalOnlyWebhooks.unattributedWebhookRecords,null);
});

test("09 no activation remains unavailable recovery window", () => {
  const s = fixture({noActivation:true}).run();
  assert.equal(s.global.operationalRecovery.activatedAt,null);
  assert.equal(s.global.operationalRecovery.hasObservationWindow,false);
});

test("10 comparison limitations survive normalization", () => {
  const s = fixture().run();
  assert.equal(
    s.perStore[0].comparisonMetrics.whatsapp_delivered.availability,
    "partial",
  );
  assert.equal(
    s.comparisonSourceLimitations.whatsapp_delivered,
    "RECORDED_DATA_ONLY",
  );
  assert.equal(
    s.global.comparisonMetrics.whatsapp_send_failures.metric.value,
    null,
  );
});

test("11 comparison totals remain independent of cohorts", () => {
  const s = fixture().run();
  assert.equal(
    s.global.comparisonMetrics.whatsapp_delivered.metric.value,4,
  );
  assert.equal(
    s.global.historical.messageAcceptanceCohortDeliveryEvidenceRecords,2,
  );
});

test("12 all time and temporal partial coverage", () => {
  const s = fixture({period:{preset:"all_time"}}).run();
  assert.equal(
    s.perStore[0].comparisonMetrics.whatsapp_events_received.reason,
    "PERIOD_BEFORE_STORE_CREATION",
  );
});

test("13 creation day submillisecond partial coverage", () => {
  const s = fixture({creationDay:true}).run();
  assert.equal(
    s.perStore[0].comparisonMetrics.whatsapp_provider_accepted.reason,
    "PERIOD_BEFORE_STORE_CREATION",
  );
});

test("14 125 stores across three batches", () => {
  const f = fixture({count:125});
  assert.equal(f.raw.whatsappComparisonBatches.length,3);
  assert.equal(f.run().perStore.length,125);
});

test("15 future store exclusion", () => {
  const s = fixture({futureStore:true}).run();
  assert.equal(s.perStore.length,2);
  assert.deepEqual(s.base.excludedFutureStoreIds,[storeId(999)]);
});

test("16 equivalent microsecond timestamp offsets", () => {
  const f = fixture();
  f.raw.perStore[0].observedUntil =
    "2026-12-01T16:00:00.000000-03:00";
  assert.equal(f.run().perStore.length,2);
});

test("17 immutable independent result", () => {
  const f = fixture();
  const before = structuredClone(f.raw);
  const s = f.run();
  assert.deepEqual(f.raw,before);
  f.raw.perStore[0].current.integrationRecords = 99;
  assert.equal(s.perStore[0].current.integrationRecords,1);

  function frozen(value) {
    if (value && typeof value === "object") {
      assert.equal(Object.isFrozen(value),true);
      for (const child of Object.values(value)) frozen(child);
    }
  }

  frozen(s.global);
  frozen(s.perStore);
  frozen(s.deferredMetrics);
});

const rejects = [
  ["wrong nucleus",r=>r.nucleusId="security"],
  ["wrong schema",r=>r.schemaVersion=2],
  ["unexpected root",r=>r.secret="forbidden"],
  ["current clock before asOf",r=>r.currentObservedAt="2026-12-01T18:59:59.999999Z"],
  ["invalid calendar",r=>r.currentObservedAt="2026-02-30T19:00:00Z"],
  ["missing store",r=>r.perStore.pop()],
  ["duplicate store",r=>r.perStore[1]=structuredClone(r.perStore[0])],
  ["foreign organization",r=>r.perStore[0].organizationId=storeId(888)],
  ["microsecond boundary mismatch",r=>r.perStore[0].observedUntil="2026-12-01T19:00:00.000001Z"],
  ["false window",r=>r.perStore[0].hasObservationWindow=false],
  ["false current scope",r=>r.perStore[0].hasCurrentScope=false],
  ["missing current field",r=>delete r.perStore[0].current.stores],
  ["extra historical field",r=>r.perStore[0].historical.extra=0],
  ["negative count",r=>r.perStore[0].current.inboxRecords=-1],
  ["fractional count",r=>r.perStore[0].historical.rawWebhookRecords=1.5],
  ["unsafe count",r=>r.perStore[0].historical.rawWebhookRecords=Number.MAX_SAFE_INTEGER+1],
  ["numeric string",r=>r.perStore[0].historical.rawWebhookRecords="4"],
  ["integration mode partition",r=>r.perStore[0].current.standardIntegrations=1],
  ["inbox partition",r=>r.perStore[0].current.inboxTerminalErrorRecords=2],
  ["age threshold",r=>r.perStore[0].current.inboxClaimableAgeSumSeconds=10],
  ["commercial partition",r=>r.perStore[0].current.commercialPendingRecords=1],
  ["responsible subset",r=>r.perStore[0].current.responsibleSentWithResponseIdRecords=2],
  ["notification subset",r=>r.perStore[0].current.notificationTransportSentRecords=99],
  ["number link subset",r=>r.perStore[0].current.numberLinkOpenPastExpiryRecords=2],
  ["inbox history partition",r=>r.perStore[0].historical.inboxOtherReceivedRecords=2],
  ["duration without samples",r=>{
    r.perStore[0].historical.messageDeliveryToReadDurationSamples=0;
  }],
  ["message cohort partition",r=>r.perStore[0].historical.messageAcceptanceCohortRecords=4],
  ["notification chronology",r=>r.perStore[0].historical.notificationReadTimeInversionRecords=1],
  ["global historical mismatch",r=>r.global.historical.rawWebhookRecords++],
  ["global current mismatch",r=>r.global.current.inboxExcludedReceivedTimestampRecords++],
  ["recovery wrong source",r=>r.perStore[0].operationalRecovery.byFailureCode[0].source="ai_run_queue"],
  ["recovery wrong code",r=>r.perStore[0].operationalRecovery.byFailureCode[0].failureCode="unknown"],
  ["recovery partition",r=>r.perStore[0].operationalRecovery.byFailureCode[0].coveredRecords=3],
  ["recovery activation future",r=>r.perStore[0].operationalRecovery.activatedAt="2026-12-02T03:00:00Z"],
  ["recovery global mismatch",r=>r.global.operationalRecovery.byFailureCode=[]],
  ["missing comparison batch",r=>r.whatsappComparisonBatches.pop()],
  ["extra comparison metric",r=>r.whatsappComparisonBatches[0].cells[0].metrics.extra=available(1)],
  ["comparison timestamp mismatch",r=>r.whatsappComparisonBatches[0].asOf="2026-12-01T19:00:00.000001Z"],
  ["comparison foreign store",r=>r.whatsappComparisonBatches[0].cells[0].storeId=storeId(500)],
  ["comparison boundary mismatch",r=>r.whatsappComparisonBatches[0].cells[0].observedFrom="2026-12-01T03:00:00.000001Z"],
  ["comparison source limitation stripped",r=>r.whatsappComparisonBatches[0].cells[0].metrics.whatsapp_delivered.reason=null],
  ["fabricated historical failures",r=>r.whatsappComparisonBatches[0].cells[0].metrics.whatsapp_send_failures=available(0)],
  ["canonical inbox parity",r=>r.whatsappComparisonBatches[0].cells[0].metrics.whatsapp_events_received.value++],
  ["diagnostic subset",r=>r.whatsappComparisonBatches[0].cells[0].metrics.whatsapp_diagnostic_occurrences.value=99],
  ["global webhook false window",r=>r.globalOnlyWebhooks.hasRequestedPeriodWindow=false],
  ["global webhook invalid count",r=>r.globalOnlyWebhooks.unattributedWebhookRecords=-1],
  ["missing deferred",r=>delete r.deferredMetrics.liveMetaConnectivity],
  ["invented deferred zero",r=>r.deferredMetrics.liveMetaConnectivity=available(0)],
  ["incorrect deferred reason",r=>r.deferredMetrics.liveMetaConnectivity.reason="UNKNOWN"],
];

for (const [label,mutate] of rejects) {
  test("reject "+label, () => {
    const f = fixture();
    mutate(f.raw);
    assert.throws(f.run);
  });
}

test("reject individual global-only leakage", () => {
  const f = fixture({individual:true});
  f.raw.globalOnlyWebhooks = fixture().raw.globalOnlyWebhooks;
  assert.throws(f.run);
});

test("reject historical zero object outside observation", () => {
  const f = fixture({precreation:true});
  f.raw.perStore[0].historical = zeros(HF);
  assert.throws(f.run);
});

test("reject current zero object without eligible stores", () => {
  const f = fixture({empty:true});
  f.raw.global.current = zeros(CF);
  assert.throws(f.run);
});

test("reject recovery group duplicated", () => {
  const f = fixture();
  const g = f.raw.perStore[0].operationalRecovery.byFailureCode;
  g.push(structuredClone(g[0]));
  assert.throws(f.run);
});

test("reject global aggregation overflow", () => {
  const f = fixture();
  for (const row of f.raw.perStore) {
    row.historical.rawWebhookRecords = Number.MAX_SAFE_INTEGER;
  }
  assert.throws(f.run);
});

test("reject nonzero unavailable comparison outside coverage", () => {
  const f = fixture({precreation:true});
  f.raw.whatsappComparisonBatches[0].cells[0]
    .metrics.whatsapp_events_received = available(0);
  assert.throws(f.run);
});

test("all 132 numeric fields reject negative values", () => {
  for (const [name,fields] of [
    ["current",CF],
    ["historical",HF],
  ]) {
    for (const key of fields) {
      const f = fixture();
      f.raw.perStore[0][name][key] = -1;
      assert.throws(f.run,key);
    }
  }
});

test("all 132 numeric fields require exact presence", () => {
  for (const [name,fields] of [
    ["current",CF],
    ["historical",HF],
  ]) {
    for (const key of fields) {
      const f = fixture();
      delete f.raw.perStore[0][name][key];
      assert.throws(f.run,key);
    }
  }
});

test("all ten deferred metrics reject fabricated authority", () => {
  for (const key of Object.keys(DEFERRED)) {
    const f = fixture();
    f.raw.deferredMetrics[key] = available(1);
    assert.throws(f.run,key);
  }
});

test("current and historical populations remain independent", () => {
  const f = fixture();
  f.raw.perStore[0].current.inboxExcludedReceivedTimestampRecords=5;
  f.raw.global.current.inboxExcludedReceivedTimestampRecords=5;
  assert.equal(
    f.run().global.current.inboxExcludedReceivedTimestampRecords,5,
  );
});

test("all comparison batches are required in original order", () => {
  const f = fixture({count:51});
  f.raw.whatsappComparisonBatches.reverse();
  assert.throws(f.run);
});

test("empty inventory with requested day retains global-only records", () => {
  const f = fixture({empty:true});
  f.raw.globalOnlyWebhooks = {
    hasRequestedPeriodWindow:true,
    unattributedWebhookRecords:4,
    organizationOnlyWebhookRecords:2,
    invalidStoreScopeWebhookRecords:1,
  };
  assert.equal(f.run().globalOnlyWebhooks.unattributedWebhookRecords,4);
});
