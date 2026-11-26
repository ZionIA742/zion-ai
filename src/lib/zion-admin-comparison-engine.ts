export const COMPARISON_TIMEZONE = "America/Sao_Paulo";

export const COMPARISON_PRESETS = [
  "today",
  "yesterday",
  "last_7_days",
  "last_15_days",
  "last_30_days",
  "last_60_days",
  "last_90_days",
  "current_week",
  "previous_week",
  "current_month",
  "previous_month",
  "current_year",
  "previous_year",
  "custom",
  "all_time",
] as const;

export type ComparisonPreset =
  typeof COMPARISON_PRESETS[number];

export type ComparisonPeriodRequest = {
  preset: ComparisonPreset;
  startDate?: string;
  endDate?: string;
};

export type ComparisonPeriod = {
  preset: ComparisonPreset;
  startDate: string;
  endDate: string;
  endDateExclusive: string;
  days: number;
  timezone: typeof COMPARISON_TIMEZONE;
  asOf: string;
  includesCurrentDay: boolean;
};

export type MetricAvailability =
  "available" | "partial" | "unavailable";

export type MetricValue = {
  value: number | null;
  availability: MetricAvailability;
};

const DAY_MS = 86400000;

function parseDate(value: string): Date {
  if (
    typeof value !== "string" ||
    !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) ||
    value.startsWith("0000")
  ) {
    throw new Error("INVALID_COMPARISON_DATE");
  }

  const date = new Date(value + "T00:00:00Z");

  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0,10) !== value
  ) {
    throw new Error("INVALID_COMPARISON_DATE");
  }

  return date;
}

function formatDate(date: Date): string {
  return date.toISOString().slice(0,10);
}

function shiftDays(value: string, days: number): string {
  const date = parseDate(value);
  date.setUTCDate(date.getUTCDate() + days);
  return formatDate(date);
}

function shiftMonths(value: string, months: number): string {
  const date = parseDate(value);
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  return formatDate(date);
}

export function getComparisonLocalDate(now: Date): string {
  if (!Number.isFinite(now.getTime())) {
    throw new Error("INVALID_COMPARISON_CLOCK");
  }

  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: COMPARISON_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);

  const get = (kind: string) =>
    parts.find(part => part.type === kind)?.value;

  return [
    get("year"),
    get("month"),
    get("day"),
  ].join("-");
}

export function resolveComparisonPeriod(
  request: ComparisonPeriodRequest,
  now: Date,
  storeStartDate?: string,
): ComparisonPeriod {
  const today = getComparisonLocalDate(now);

  let start = today;
  let end = today;

  switch (request.preset) {
    case "today":
      break;

    case "yesterday":
      start = shiftDays(today,-1);
      end = start;
      break;

    case "last_7_days":
      start = shiftDays(today,-6);
      break;

    case "last_15_days":
      start = shiftDays(today,-14);
      break;

    case "last_30_days":
      start = shiftDays(today,-29);
      break;

    case "last_60_days":
      start = shiftDays(today,-59);
      break;

    case "last_90_days":
      start = shiftDays(today,-89);
      break;

    case "current_week": {
      const day = parseDate(today).getUTCDay();
      start = shiftDays(today,-((day+6)%7));
      break;
    }

    case "previous_week": {
      const day = parseDate(today).getUTCDay();
      const monday = shiftDays(today,-((day+6)%7));
      start = shiftDays(monday,-7);
      end = shiftDays(monday,-1);
      break;
    }

    case "current_month":
      start = today.slice(0,7) + "-01";
      break;

    case "previous_month": {
      const current = today.slice(0,7) + "-01";
      start = shiftMonths(current,-1);
      end = shiftDays(current,-1);
      break;
    }

    case "current_year":
      start = today.slice(0,4) + "-01-01";
      break;

    case "previous_year": {
      const current = today.slice(0,4) + "-01-01";
      start = shiftMonths(current,-12);
      end = shiftDays(current,-1);
      break;
    }

    case "custom":
      if (!request.startDate || !request.endDate) {
        throw new Error("CUSTOM_DATES_REQUIRED");
      }
      start = request.startDate;
      end = request.endDate;
      break;

    case "all_time":
      if (!storeStartDate) {
        throw new Error("STORE_START_DATE_REQUIRED");
      }
      start = storeStartDate;
      break;

    default:
      throw new Error("UNKNOWN_COMPARISON_PRESET");
  }

  const startMs = parseDate(start).getTime();
  const endMs = parseDate(end).getTime();

  if (startMs > endMs) {
    throw new Error("INVALID_COMPARISON_RANGE");
  }

  if (end > today) {
    throw new Error("FUTURE_COMPARISON_RANGE");
  }

  return {
    preset: request.preset,
    startDate: start,
    endDate: end,
    endDateExclusive: shiftDays(end,1),
    days: Math.round((endMs-startMs)/DAY_MS)+1,
    timezone: COMPARISON_TIMEZONE,
    asOf: now.toISOString(),
    includesCurrentDay: end === today,
  };
}

function confirmedValue(
  metric: MetricValue,
): number | null {
  if (
    metric.availability !== "available" ||
    typeof metric.value !== "number" ||
    !Number.isFinite(metric.value)
  ) {
    return null;
  }

  return metric.value;
}

export function calculateDailyAverage(
  metric: MetricValue,
  days: number,
): number | null {
  const value = confirmedValue(metric);

  if (
    value === null ||
    !Number.isSafeInteger(days) ||
    days <= 0
  ) {
    return null;
  }

  const result = value/days;
  return Number.isFinite(result) ? result : null;
}

export function calculateRelativeChange(
  current: MetricValue,
  reference: MetricValue,
): number | null {
  const value = confirmedValue(current);
  const base = confirmedValue(reference);

  if (value === null || base === null || base <= 0) {
    return null;
  }

  const result = ((value-base)/base)*100;
  return Number.isFinite(result) ? result : null;
}

export function calculatePercentagePointChange(
  current: MetricValue,
  reference: MetricValue,
): number | null {
  const value = confirmedValue(current);
  const base = confirmedValue(reference);

  if (
    value === null ||
    base === null ||
    value < 0 ||
    value > 100 ||
    base < 0 ||
    base > 100
  ) {
    return null;
  }

  return value-base;
}

export function calculateRate(
  numerator: MetricValue,
  denominator: MetricValue,
): number | null {
  const count = confirmedValue(numerator);
  const total = confirmedValue(denominator);

  if (
    count === null ||
    total === null ||
    count < 0 ||
    total <= 0 ||
    count > total
  ) {
    return null;
  }

  return (count/total)*100;
}
