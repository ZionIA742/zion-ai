/**
 * Deterministic comparison of trusted analytical projections.
 * No database, network, operational or persistence authority.
 *
 * A common snapshot clock is required.
 * A common metric name alone does not establish comparability.
 */

import {
  getComparisonLocalDate,
} from "./zion-admin-comparison-engine";

import {
  completedInsightWindow,
} from "./zion-admin-intelligence-insight-mapping";

import type {
  InsightClassificationInput,
  InsightClassificationScope,
} from "./zion-admin-intelligence-insight-classifier";

import type {
  InsightEvidenceMetric,
  InsightEvidenceNumber,
  InsightComparisonIdentity,
  InsightComparisonObservation,
} from "./zion-admin-intelligence-insight-evidence";

import type {
  analyzeProductUsage,
} from "./zion-admin-intelligence-product-usage-analysis";

import type {
  analyzeCommercialPerformance,
} from "./zion-admin-intelligence-commercial-performance-analysis";

import type {
  analyzeContinuousImprovement,
} from "./zion-admin-intelligence-continuous-improvement-analysis";

type Product = ReturnType<typeof analyzeProductUsage>;
type Commercial = ReturnType<typeof analyzeCommercialPerformance>;
type Improvement = ReturnType<typeof analyzeContinuousImprovement>;

export type ComparativeInsightAnalysis =
  | Product
  | Commercial
  | Improvement;

type Scope = InsightClassificationScope;
type Metric = InsightEvidenceMetric;

type Dates = Readonly<{
  startDate: string;
  endDateExclusive: string;
}>;

type Row = Readonly<{
  storeId: string;
  organizationId: string;
  observedFrom: string;
  observedUntil: string;
}>;

type Root = Readonly<{
  schemaVersion: 1;
  scope: Scope;
  asOf: string;
  period: Readonly<{
    startDate: string | null;
    endDateExclusive: string;
  }> | null;
  selectedStoreCount: number;
  eligibleStoreCount: number;
  excludedFutureStoreIds: readonly string[];
}>;

type Rule = "U03" | "C03" | "M03";

const GLOBAL: Scope = Object.freeze({
  kind: "global",
});

export const COMPARATIVE_MAPPING_POLICY = Object.freeze({
  ruleIds: Object.freeze(["U03","C03","M03"] as const),
  commonClockRequired: true,
  equivalentPopulationRequired: true,
  completeThirtyDayWindowsRequired: true,
  crossSignalAggregationAllowed: false,
  partialUsageCountsConclusive: false,
  diagnosticCaptureEquivalenceEstablished: false,
  diagnosticCaptureBlocker:
    "CAPTURE_POLICY_EQUIVALENCE_UNVERIFIED",
  productionExecutionEnabled: false,
} as const);

function invalid(reason: string): never {
  throw new Error(
    `INVALID_COMPARATIVE_INSIGHT_MAPPING:${reason}`,
  );
}

function shift(date: string, days: number): string {
  const time = Date.parse(date + "T00:00:00Z");

  if (!Number.isFinite(time)) {
    return invalid("INVALID_DATE");
  }

  return new Date(time + days * 86400000)
    .toISOString().slice(0,10);
}

export function comparativeInsightWindows(asOf: string) {
  const current = completedInsightWindow(asOf,30);

  const baseline = Object.freeze({
    startDate: shift(current.startDate,-30),
    endDateExclusive: current.startDate,
  });

  return Object.freeze({
    current,
    baseline,
    completedThroughExclusive:
      current.endDateExclusive,
  });
}

function micros(value: string): bigint {
  const match =
    /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.(\d{1,6}))?(?:Z|[+-]\d{2}:\d{2})$/
      .exec(value);

  const time = Date.parse(value);

  if (
    !match ||
    !Number.isFinite(time) ||
    shift(match[1],0) !== match[1]
  ) {
    return invalid("INVALID_TIMESTAMP");
  }

  return BigInt(time) * BigInt(1000) +
    BigInt((match[2] ?? "").padEnd(6,"0").slice(3));
}

function boundary(date: string): bigint {
  const center = Date.parse(date + "T00:00:00Z");

  let low = center - 172800000;
  let high = center + 172800000;

  while (low < high) {
    const mid = Math.floor((low + high) / 2);

    if (getComparisonLocalDate(new Date(mid)) < date) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }

  if (
    getComparisonLocalDate(new Date(low)) !== date ||
    getComparisonLocalDate(new Date(low - 1)) >= date
  ) {
    return invalid("INVALID_DAY_BOUNDARY");
  }

  return BigInt(low) * BigInt(1000);
}

function scopeKey(scope: Scope): string {
  if (scope.kind === "global") return "global";

  if (
    scope.kind !== "store" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
      .test(scope.storeId)
  ) {
    return invalid("INVALID_STORE_SCOPE");
  }

  return `store:${scope.storeId}`;
}

function individual(storeId: string): Scope {
  const scope = Object.freeze({
    kind: "store" as const,
    storeId,
  });

  scopeKey(scope);
  return scope;
}

function periodMatches(
  root: Root,
  expected: Dates,
): boolean {
  return root.period !== null &&
    root.period.startDate === expected.startDate &&
    root.period.endDateExclusive ===
      expected.endDateExclusive;
}

function completeWindow(
  row: Row | undefined,
  dates: Dates,
): boolean {
  return row !== undefined &&
    micros(row.observedFrom) ===
      boundary(dates.startDate) &&
    micros(row.observedUntil) ===
      boundary(dates.endDateExclusive);
}

function indexRows<T extends Row>(
  root: Root,
  rows: readonly T[],
): Map<string,T> {
  if (
    rows.length !== root.eligibleStoreCount ||
    !Number.isSafeInteger(root.selectedStoreCount) ||
    root.selectedStoreCount < rows.length ||
    root.selectedStoreCount !== rows.length +
      root.excludedFutureStoreIds.length
  ) {
    return invalid("POPULATION_CARDINALITY");
  }

  const map = new Map<string,T>();

  for (const row of rows) {
    individual(row.storeId);

    if (
      map.has(row.storeId) ||
      !row.organizationId ||
      (
        root.scope.kind === "store" &&
        root.scope.storeId !== row.storeId
      )
    ) {
      return invalid("STORE_IDENTITY");
    }

    micros(row.observedFrom);
    micros(row.observedUntil);

    map.set(row.storeId,row);
  }

  const excluded = new Set(
    root.excludedFutureStoreIds,
  );

  if (
    excluded.size !== root.excludedFutureStoreIds.length ||
    [...excluded].some(id =>
      map.has(id) ||
      (
        root.scope.kind === "store" &&
        root.scope.storeId !== id
      )
    )
  ) {
    return invalid("EXCLUDED_POPULATION");
  }

  return map;
}

function union(a: Iterable<string>, b: Iterable<string>) {
  return [...new Set([...a,...b])].sort();
}

function rowIdentity(row: Row): string {
  return JSON.stringify([
    row.storeId,row.organizationId,
  ]);
}

function population(rows: readonly Row[]): string {
  return JSON.stringify(
    rows.map(rowIdentity).sort(),
  );
}

function equivalentRows<T extends Row>(
  a: Map<string,T>,
  b: Map<string,T>,
): boolean {
  return a.size > 0 &&
    population([...a.values()]) ===
      population([...b.values()]);
}

function missing(reason: string): InsightEvidenceNumber {
  return Object.freeze({
    metric: Object.freeze({
      value: null,
      availability: "unavailable",
      reason,
    }),
    proof: "unverified",
  });
}

function certify(
  metric: Metric | undefined,
  complete: boolean,
  allowedReason?: string,
): InsightEvidenceNumber {
  if (!metric) {
    return missing("COMPARATIVE_SIGNAL_NOT_OBSERVED");
  }

  if (!complete) {
    return missing(
      "COMPARATIVE_POPULATION_OR_WINDOW_INCOMPLETE",
    );
  }

  const numeric =
    typeof metric.value === "number" &&
    Number.isSafeInteger(metric.value) &&
    metric.value >= 0;

  const sourceOnly =
    metric.availability === "partial" &&
    allowedReason !== undefined &&
    metric.reason === allowedReason;

  const verified =
    metric.availability === "available" &&
    metric.reason === null;

  return Object.freeze({
    metric: Object.freeze({ ...metric }),

    proof:
      numeric && (verified || sourceOnly)
        ? "complete_defined_population"
        : "unverified",

    partialSourceOnly:
      numeric && sourceOnly,
  });
}

type Feature = Product["features"][number];
type ProductRow = Feature["stores"][number];
type Signal = ProductRow["signals"][number];

function featureIndex(
  analysis: Product,
): Map<string,Feature> {
  const result = new Map<string,Feature>();

  for (const feature of analysis.features) {
    if (result.has(feature.featureId)) {
      return invalid("DUPLICATE_FEATURE");
    }

    result.set(feature.featureId,feature);
  }

  return result;
}

function signals(row: ProductRow | undefined) {
  const output = new Map<string,Signal>();

  for (const signal of row?.signals ?? []) {
    if (output.has(signal.signalId)) {
      return invalid("DUPLICATE_SIGNAL");
    }

    output.set(signal.signalId,signal);
  }

  return output;
}

function equivalentSignal(
  a: Signal | undefined,
  b: Signal | undefined,
): boolean {
  return a !== undefined &&
    b !== undefined &&
    a.signalId === b.signalId &&
    a.actor === b.actor &&
    a.sourceLimitation === b.sourceLimitation &&
    a.metric.reason === b.metric.reason &&
    a.metric.availability === b.metric.availability &&
    (a.timestampConflicts ?? 0) === 0 &&
    (b.timestampConflicts ?? 0) === 0;
}

function confirmedUsageSum(
  rows: readonly Signal[],
  canonical: Metric | undefined,
): Metric | undefined {
  if (
    rows.length === 0 ||
    canonical === undefined ||
    canonical.availability !== "available"
  ) {
    return undefined;
  }

  let total = BigInt(0);

  for (const row of rows) {
    const n = row.metric.value;

    if (
      row.metric.availability !== "available" ||
      row.metric.reason !== null ||
      typeof n !== "number" ||
      !Number.isSafeInteger(n) ||
      n < 0
    ) {
      return undefined;
    }

    total += BigInt(n);
  }

  if (
    total > BigInt(Number.MAX_SAFE_INTEGER) ||
    Number(total) !== canonical.value
  ) {
    return invalid("GLOBAL_USAGE_AGGREGATION");
  }

  return canonical;
}

/**
 * Accept only server-adapted analytical outputs.
 * This is not an authorization boundary.
 */
export function mapComparativeInsightEvidence(
  current: ComparativeInsightAnalysis,
  baseline: ComparativeInsightAnalysis,
): readonly InsightClassificationInput[] {
  if (
    !current ||
    !baseline ||
    current.schemaVersion !== 1 ||
    baseline.schemaVersion !== 1 ||
    current.nucleusId !== baseline.nucleusId ||
    scopeKey(current.scope) !== scopeKey(baseline.scope)
  ) {
    return invalid("NUCLEUS_OR_SCOPE");
  }

  const windows = comparativeInsightWindows(current.asOf);

  const commonClock =
    micros(current.asOf) === micros(baseline.asOf);

  const correctPeriods =
    commonClock &&
    periodMatches(current,windows.current) &&
    periodMatches(baseline,windows.baseline);

  const output: InsightClassificationInput[] = [];
  const seen = new Set<string>();

  function emit(
    ruleId: Rule,
    scope: Scope,
    entityKey: string,
    sourceKey: string,
    currentPopulation: string,
    baselinePopulation: string,
    c: InsightEvidenceNumber,
    b: InsightEvidenceNumber,
  ) {
    const key = JSON.stringify([
      ruleId,scopeKey(scope),entityKey,
    ]);

    if (seen.has(key)) {
      invalid("DUPLICATE_RULE_ENTITY");
    }

    seen.add(key);

    function observation(
      dates: Dates,
      populationKey: string,
      count: InsightEvidenceNumber,
    ): InsightComparisonObservation {
      const identity: InsightComparisonIdentity =
        Object.freeze({
          scopeKey: scopeKey(scope),
          entityKey,
          sourceKey,
          populationKey,
          semanticsKey:
            "CANONICAL_RECORDED_COMPARISON_V1",
        });

      return Object.freeze({
        identity,
        ...dates,
        count,
      });
    }

    const input: InsightClassificationInput =
      Object.freeze({
        ruleId,
        scope,
        entityKey,
        evidence: Object.freeze({
          scopeKind: scope.kind,
          kind: "verified_comparable_cohorts" as const,

          completedThroughExclusive:
            windows.completedThroughExclusive,

          current: observation(
            windows.current,currentPopulation,c,
          ),

          baseline: observation(
            windows.baseline,baselinePopulation,b,
          ),
        }),
      });

    output.push(input);
  }

  function eligiblePair(
    a: Row | undefined,
    b: Row | undefined,
  ): boolean {
    return correctPeriods &&
      a !== undefined &&
      b !== undefined &&
      rowIdentity(a) === rowIdentity(b) &&
      completeWindow(a,windows.current) &&
      completeWindow(b,windows.baseline);
  }

  function globalEligible<T extends Row>(
    a: Map<string,T>,
    b: Map<string,T>,
  ): boolean {
    return correctPeriods &&
      current.excludedFutureStoreIds.length === 0 &&
      baseline.excludedFutureStoreIds.length === 0 &&
      equivalentRows(a,b) &&
      [...a].every(([id,row]) =>
        eligiblePair(row,b.get(id))
      );
  }

  if (
    current.nucleusId === "product_usage" &&
    baseline.nucleusId === "product_usage"
  ) {
    const cf = featureIndex(current);
    const bf = featureIndex(baseline);

    for (const id of union(cf.keys(),bf.keys())) {
      const a = cf.get(id);
      const b = bf.get(id);

      const cr = a
        ? indexRows(current,a.stores)
        : new Map<string,ProductRow>();

      const br = b
        ? indexRows(baseline,b.stores)
        : new Map<string,ProductRow>();

      const mapped =
        a?.sourceStatus === "mapped_signals_only" &&
        b?.sourceStatus === "mapped_signals_only";

      const inventory = union(cr.keys(),br.keys());

      const allSignalIds = union(
        [
          ...cr.values(),
        ].flatMap(row => [...signals(row).keys()]),

        [
          ...br.values(),
        ].flatMap(row => [...signals(row).keys()]),
      );

      for (const signalId of allSignalIds) {
        const entityKey = JSON.stringify([
          id,signalId,
        ]);

        const sourceKey =
          `product_usage:${id}:${signalId}`;

        if (current.scope.kind === "global") {
          const verified =
            mapped &&
            globalEligible(cr,br) &&
            [...cr].every(([storeId,row]) =>
              equivalentSignal(
                signals(row).get(signalId),
                signals(br.get(storeId)).get(signalId),
              )
            );

          const ac = [...cr.values()]
            .map(row => signals(row).get(signalId))
            .filter((s): s is Signal => s !== undefined);

          const bc = [...br.values()]
            .map(row => signals(row).get(signalId))
            .filter((s): s is Signal => s !== undefined);

          const c = verified
            ? confirmedUsageSum(
                ac,
                a?.signalSummaries.find(
                  s => s.signalId === signalId,
                )?.recordedEvents,
              )
            : undefined;

          const d = verified
            ? confirmedUsageSum(
                bc,
                b?.signalSummaries.find(
                  s => s.signalId === signalId,
                )?.recordedEvents,
              )
            : undefined;

          emit(
            "U03",GLOBAL,entityKey,sourceKey,
            population([...cr.values()]),
            population([...br.values()]),
            certify(c,verified),
            certify(d,verified),
          );
        }

        for (const storeId of inventory) {
          const x = cr.get(storeId);
          const y = br.get(storeId);

          const cs = signals(x).get(signalId);
          const bs = signals(y).get(signalId);

          if (!cs && !bs) continue;

          const verified =
            mapped &&
            eligiblePair(x,y) &&
            equivalentSignal(cs,bs);

          emit(
            "U03",individual(storeId),
            entityKey,sourceKey,
            population(x ? [x] : []),
            population(y ? [y] : []),
            certify(cs?.metric,verified),
            certify(bs?.metric,verified),
          );
        }
      }
    }
  } else if (
    current.nucleusId === "commercial_performance" &&
    baseline.nucleusId === "commercial_performance"
  ) {
    const cr = indexRows(current,current.perStore);
    const br = indexRows(baseline,baseline.perStore);

    const reason =
      "RECORDED_LEAD_SEND_PROVIDER_ACCEPTANCE_ONLY";

    const entity = "human_lead_quote_acceptance";

    const source =
      "commercial_performance:humanLeadQuoteAcceptedOperations";

    function metric(
      row: Commercial["global"] | undefined,
    ): Metric | undefined {
      return row?.historical.counts
        .humanLeadQuoteAcceptedOperations;
    }

    if (current.scope.kind === "global") {
      const verified =
        globalEligible(cr,br) &&
        current.global.hasObservationWindow &&
        baseline.global.hasObservationWindow &&
        [...cr.values(),...br.values()].every(
          row => row.hasObservationWindow,
        );

      emit(
        "C03",GLOBAL,entity,source,
        population([...cr.values()]),
        population([...br.values()]),
        certify(metric(current.global),verified,reason),
        certify(metric(baseline.global),verified,reason),
      );
    }

    for (const id of union(cr.keys(),br.keys())) {
      const a = cr.get(id);
      const b = br.get(id);

      const verified =
        eligiblePair(a,b) &&
        a?.hasObservationWindow === true &&
        b?.hasObservationWindow === true;

      emit(
        "C03",individual(id),entity,source,
        population(a ? [a] : []),
        population(b ? [b] : []),
        certify(metric(a),verified,reason),
        certify(metric(b),verified,reason),
      );
    }
  } else if (
    current.nucleusId === "continuous_improvement" &&
    baseline.nucleusId === "continuous_improvement"
  ) {
    const cr = indexRows(current,current.perStore);
    const br = indexRows(baseline,baseline.perStore);

    const entity = "diagnostic_occurrence_population";

    const blocked = () => missing(
      COMPARATIVE_MAPPING_POLICY.diagnosticCaptureBlocker,
    );

    if (current.scope.kind === "global") {
      if (
        current.globalOnlyDiagnostics === null ||
        baseline.globalOnlyDiagnostics === null
      ) {
        return invalid("MISSING_GLOBAL_DIAGNOSTICS");
      }

      // The authoritative aggregate is intentionally
      // not added to the per-store populations.
      // No historical capture-policy equivalence exists
      // in this approved analytical contract.
      emit(
        "M03",GLOBAL,entity,
        "continuous_improvement:allIncludedDiagnostics.occurrenceRecords",
        population([...cr.values()]),
        population([...br.values()]),
        blocked(),blocked(),
      );
    } else if (
      current.globalOnlyDiagnostics !== null ||
      baseline.globalOnlyDiagnostics !== null
    ) {
      return invalid("GLOBAL_DIAGNOSTIC_LEAK");
    }

    for (const id of union(cr.keys(),br.keys())) {
      const a = cr.get(id);
      const b = br.get(id);

      emit(
        "M03",individual(id),entity,
        "continuous_improvement:store.occurrenceRecords",
        population(a ? [a] : []),
        population(b ? [b] : []),
        blocked(),blocked(),
      );
    }
  } else {
    return invalid("UNSUPPORTED_NUCLEUS");
  }

  return Object.freeze(output);
}
