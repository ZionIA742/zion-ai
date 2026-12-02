"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabaseBrowser";
import { useStoreContext } from "@/components/StoreProvider";
import {
  TechnicalVisitStageProjectionError,
  projectTechnicalVisitStageByUser,
  shouldAttemptTechnicalVisitStageProjection,
} from "@/lib/commercial-opportunity-visit-stage-projection";
import {
  buildCommercialOpportunitySelectOptions,
  isCommercialOpportunitySelectionCompatible,
  resolveCommercialOpportunityIdForAppointmentCreate,
  type LeadCommercialOpportunityOption,
} from "./appointment-create-contract";
import {
  isSameAppointmentCreateRequest,
  advanceAppointmentCreateSessionFence,
  captureAppointmentCreateSessionFence,
  createAppointmentCreateSessionFence,
  invalidateAppointmentCreateSessionFence,
  isCurrentAppointmentCreateSessionFence,
  isCurrentAppointmentCreateAuthRead,
  isCurrentAppointmentCreateRequestAtSession,
  isCurrentAppointmentCreateRecoveryScope,
  shouldPreserveActiveAppointmentCreateRecovery,
  isUnknownAppointmentCreateFailure,
  APPOINTMENT_CREATE_RECOVERY_TTL_MS,
  type AppointmentCreateDraft,
  type AppointmentCreateRecoveryState,
  type AppointmentCreateStorage,
  type PersistedAppointmentCreateOperation,
  readAppointmentCreateRecoveries,
  inspectAppointmentCreateStorage,
  persistAppointmentCreateRecovery,
  removeAppointmentCreateRecovery,
  retainAppointmentCreateOperation,
  UNKNOWN_APPOINTMENT_CREATE_MESSAGE,
  APPOINTMENT_CREATE_STORAGE_UNAVAILABLE_MESSAGE,
  APPOINTMENT_CREATE_AUTH_UNAVAILABLE_MESSAGE,
  type AppointmentCreateRequest,
  type AppointmentCreateSessionFence,
} from "./appointment-create-operation";
import {
  isValidScheduleTimeZone,
  addStoreCalendarDays,
  getStoreLocalDateKey,
  getStoreLocalDateTimeParts,
  storeDateKeyToUtcIso,
  storeTodayDateKey,
  storeLocalDateTimeToUtcIso,
  utcIsoToStoreLocalDateTime,
} from "./schedule-timezone";

type ScheduleItem = {
  itemKind: "appointment" | "block" | string;
  itemId: string;
  organizationId: string;
  storeId: string;
  leadId: string | null;
  conversationId: string | null;
  commercialOpportunityId?: string | null;
  title: string;
  itemType: string;
  status: string;
  startAt: string;
  endAt: string;
  customerName: string | null;
  customerPhone: string | null;
  addressText: string | null;
  notes: string | null;
  source: string;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
};

type ScheduleApiResponse = {
  ok: boolean;
  error?: string;
  message?: string;
  organizationId?: string;
  storeId?: string;
  start?: string;
  end?: string;
  count?: number;
  items?: ScheduleItem[];
};

type CustomerLocationApiResponse = {
  ok?: boolean;
  error?: string;
  message?: string;
  leadId?: string;
  commercialOpportunityId?: string | null;
  resolution?:
    | "resolved"
    | "requires_opportunity_selection"
    | "no_active_opportunity";
  location?: {
    state: "confirmed" | "inferred" | "conflict" | "absent";
    text: string | null;
  } | null;
};
type AppointmentEditForm = {
  title: string;
  appointmentType: string;
  status: string;
  scheduledStart: string;
  scheduledEnd: string;
  customerName: string;
  customerPhone: string;
  addressText: string;
  notes: string;
};

type AppointmentCreateForm = {
  title: string;
  appointmentType: string;
  status: string;
  scheduledStart: string;
  scheduledEnd: string;
  customerName: string;
  customerPhone: string;
  addressText: string;
  notes: string;
  leadId: string;
  conversationId: string;
  commercialOpportunityId: string;
};

type LeadConversationOption = {
  leadId: string;
  leadName: string;
  leadPhone: string | null;
  leadState: string | null;
  conversationId: string | null;
  conversationStatus: string | null;
  isHumanActive: boolean | null;
  lastMessageAt: string | null;
};

type CreateLeadConversationState = {
  leadId: string | null;
  status: "idle" | "loading" | "resolved" | "not_found";
  conversationId: string | null;
  conversationStatus: string | null;
  isHumanActive: boolean | null;
  lastMessageAt: string | null;
};

type BlockForm = {
  title: string;
  blockType: string;
  startAt: string;
  endAt: string;
  notes: string;
};

type CalendarView = "day" | "week" | "month";

const WEEKDAY_LABELS = ["dom.", "seg.", "ter.", "qua.", "qui.", "sex.", "sáb."];
const TIMELINE_HOUR_HEIGHT = 72;
const TIMELINE_HOURS = Array.from({ length: 24 }, (_, index) => index);

type TimelineMarker = {
  key: string;
  top: number;
  bottom: number;
};

function getOpeningMinutes(operatingHours: unknown, date: Date): number | null {
  if (!operatingHours || typeof operatingHours !== "object" || Array.isArray(operatingHours)) {
    return null;
  }

  const weekdayKeys = [
    "domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado",
  ];
  const weekday = weekdayKeys[date.getUTCDay()];
  const dayHours = (operatingHours as Record<string, unknown>)[weekday];

  if (!dayHours || typeof dayHours !== "object" || Array.isArray(dayHours)) {
    return null;
  }

  const start = (dayHours as Record<string, unknown>).start;
  if (typeof start !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(start)) {
    return null;
  }

  const [hour, minute] = start.split(":").map(Number);
  return hour * 60 + minute;
}

const SCHEDULE_TYPE_LEGEND = [
  { value: "technical_visit", label: "Visita técnica", dotClass: "bg-blue-600" },
  { value: "installation", label: "Instalação", dotClass: "bg-green-600" },
  { value: "follow_up", label: "Retorno", dotClass: "bg-yellow-400" },
  { value: "meeting", label: "Reunião", dotClass: "bg-cyan-500" },
  { value: "measurement", label: "Medição", dotClass: "bg-[#8B5A2B]" },
  { value: "maintenance", label: "Manutenção", dotClass: "bg-orange-500" },
  { value: "post_sale", label: "Pós-venda", dotClass: "bg-red-700" },
  { value: "block", label: "Bloqueio", dotClass: "bg-slate-600" },
] as const;

function formatDateTime(value: string | null, timezoneName: string | null) {
  if (!value) return "-";
  const parts = getStoreLocalDateTimeParts(value, timezoneName);
  if (!parts) return "-";
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: timezoneName || "UTC",
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(value));
}

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function createAppointmentOperationKey() {
  const randomUuid = globalThis.crypto?.randomUUID?.();
  return `panel:schedule:${randomUuid || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
}

function getAppointmentCreateSessionStorage(): AppointmentCreateStorage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function formatMonthYear(date: Date) {
  return date.toLocaleDateString("pt-BR", {
    timeZone: "UTC",
    month: "long",
    year: "numeric",
  });
}

function formatPhone(value: string | null) {
  if (!value) return "-";

  const digits = String(value).replace(/\D/g, "").slice(0, 11);

  if (!digits) return "-";

  if (digits.length <= 2) {
    return `(${digits}`;
  }

  if (digits.length <= 6) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  }

  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }

  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7, 11)}`;
}

function buildGoogleMapsDirectionsUrl(address: string | null | undefined) {
  const normalizedAddress = String(address || "").trim();

  if (!normalizedAddress) return null;

  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
    normalizedAddress
  )}`;
}

function normalizePhoneForSave(value: string | null | undefined) {
  const digits = String(value || "").replace(/\D/g, "").slice(0, 11);
  return digits || null;
}

function applyPhoneMask(value: string) {
  const digits = String(value || "").replace(/\D/g, "").slice(0, 11);

  if (!digits) return "";

  if (digits.length <= 2) {
    return `(${digits}`;
  }

  if (digits.length <= 6) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  }

  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }

  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7, 11)}`;
}

function formatItemKind(value: string) {
  if (value === "appointment") return "Compromisso";
  if (value === "block") return "Bloqueio";
  return value || "-";
}

function formatItemType(value: string) {
  const normalized = String(value || "").toLowerCase();

  if (normalized === "technical_visit") return "Visita técnica";
  if (normalized === "installation") return "Instalação";
  if (normalized === "follow_up") return "Retorno";
  if (normalized === "meeting") return "Reunião";
  if (normalized === "measurement") return "Medição";
  if (normalized === "maintenance") return "Manutenção";
  if (normalized === "post_sale") return "Pós-venda";
  if (normalized === "personal_unavailable") return "Indisponível";
  if (normalized === "team_unavailable") return "Equipe indisponível";
  if (normalized === "holiday") return "Bloqueio por feriado";
  if (normalized === "manual_block") return "Bloqueio manual";
  if (normalized === "other") return "Outro";
  return value || "-";
}

function formatStatus(value: string) {
  const normalized = String(value || "").toLowerCase();

  if (normalized === "scheduled") return "Agendado";
  if (normalized === "rescheduled") return "Remarcado";
  if (normalized === "completed") return "Concluído";
  if (normalized === "cancelled") return "Cancelado";
  if (normalized === "blocked") return "Bloqueado";
  return value || "-";
}

function getStatusBadgeClass(status: string) {
  const normalized = String(status || "").toLowerCase();

  if (normalized === "scheduled") {
    return "bg-sky-50 text-sky-700 ring-sky-200";
  }

  if (normalized === "rescheduled") {
    return "bg-amber-50 text-amber-800 ring-amber-300";
  }

  if (normalized === "completed") {
    return "bg-emerald-50 text-emerald-700 ring-emerald-200";
  }

  if (normalized === "cancelled") {
    return "bg-slate-100 text-slate-600 ring-slate-300";
  }

  if (normalized === "blocked") {
    return "bg-slate-100 text-slate-700 ring-slate-300";
  }

  return "bg-gray-50 text-gray-700 ring-gray-200";
}

function getItemTypeClass(item: ScheduleItem) {
  if (item.itemKind === "block") {
    return "bg-slate-600 text-white border-slate-700";
  }

  const normalizedType = String(item.itemType || "").toLowerCase();

  if (normalizedType === "technical_visit") {
    return "bg-blue-600 text-white border-blue-700";
  }

  if (normalizedType === "installation") {
    return "bg-green-600 text-white border-green-700";
  }

  if (normalizedType === "follow_up") {
    return "bg-yellow-400 text-slate-950 border-yellow-500";
  }

  if (normalizedType === "meeting") {
    return "bg-cyan-500 text-slate-950 border-cyan-600";
  }

  if (normalizedType === "measurement") {
    return "bg-[#8B5A2B] text-white border-[#6F451F]";
  }

  if (normalizedType === "maintenance") {
    return "bg-orange-500 text-white border-orange-600";
  }

  if (normalizedType === "post_sale") {
    return "bg-red-700 text-white border-red-800";
  }

  return "bg-slate-500 text-white border-slate-600";
}


function AgendaEventIcon({ item }: { item: ScheduleItem }) {
  const kind = item.itemKind === "block"
    ? "block"
    : String(item.itemType || "").toLowerCase();

  const icons: Record<string, string> = {
    technical_visit:
      "M14.7 6.3a4 4 0 0 0-5 5L3 18l3 3 6.7-6.7a4 4 0 0 0 5-5L15 12l-3-3z",
    installation:
      "M4 20l10-10M12 4l3-2 7 7-3 3-3-3-3 3-3-3z",
    follow_up:
      "M9 14l-5-5 5-5M4 9h10a6 6 0 0 1 0 12",
    meeting:
      "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8",
    measurement:
      "M3 15L15 3l6 6L9 21zM7 11l3 3M11 7l3 3M15 11l3 3",
    maintenance:
      "M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1M12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12z",
    post_sale:
      "M4 13v-2a8 8 0 0 1 16 0v2M4 13h3v6H4zM17 13h3v6h-3zM20 19a3 3 0 0 1-3 3h-4",
    block:
      "M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3",
  };

  const path = icons[kind] ||
    "M3 5h18v16H3zM7 3v4M17 3v4M3 10h18";

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      data-agenda-event-icon="true"
      className="inline-block h-3.5 w-3.5 shrink-0 align-[-2px]"
    >
      <path d={path} />
    </svg>
  );
}

function getItemChipClass(item: ScheduleItem) {
  const normalizedStatus = String(item.status || "").toLowerCase();

  if (normalizedStatus === "cancelled") {
    return "border-slate-300 bg-slate-100 text-slate-500 opacity-70 line-through";
  }

  const baseClass = getItemTypeClass(item);

  if (normalizedStatus === "rescheduled") {
    return `${baseClass} ring-2 ring-amber-300`;
  }

  if (normalizedStatus === "completed") {
    return `${baseClass} opacity-80`;
  }

  return baseClass;
}

function getItemStatusPrefix(item: ScheduleItem) {
  const normalizedStatus = String(item.status || "").toLowerCase();

  if (normalizedStatus === "completed") return "✓ ";
  if (normalizedStatus === "rescheduled") return "↻ ";
  if (normalizedStatus === "cancelled") return "× ";

  return "";
}

function startOfMonth(date: Date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

function endOfMonth(date: Date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0, 23, 59, 59, 999));
}

function startOfCalendarGrid(date: Date) {
  const firstDay = startOfMonth(date);
  const sundayBasedOffset = firstDay.getUTCDay();
  const result = new Date(firstDay);
  result.setUTCDate(firstDay.getUTCDate() - sundayBasedOffset);
  result.setUTCHours(0, 0, 0, 0);
  return result;
}

function buildCalendarDays(date: Date) {
  const start = startOfCalendarGrid(date);
  const days: Date[] = [];

  for (let i = 0; i < 42; i += 1) {
    const day = new Date(start);
    day.setUTCDate(start.getUTCDate() + i);
    days.push(day);
  }

  return days;
}

function toDateKey(date: Date) {
  const year = date.getUTCFullYear();
  const month = `${date.getUTCMonth() + 1}`.padStart(2, "0");
  const day = `${date.getUTCDate()}`.padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function itemSpansDate(item: ScheduleItem, date: Date, timezoneName: string | null) {
  const dayKey = toDateKey(date);
  const itemStartKey = getStoreLocalDateKey(item.startAt, timezoneName);
  const itemEndKey = getStoreLocalDateKey(item.endAt, timezoneName);
  return Boolean(itemStartKey && itemEndKey && itemStartKey <= dayKey && dayKey <= itemEndKey);
}

function toDateTimeLocalValue(value: string | null, timezoneName: string | null) {
  return utcIsoToStoreLocalDateTime(value, timezoneName);
}

function createAppointmentFormFromItem(item: ScheduleItem, timezoneName: string | null): AppointmentEditForm {
  return {
    title: item.title || "",
    appointmentType: item.itemType || "technical_visit",
    status:
      item.status && item.status !== "blocked" ? item.status : "scheduled",
    scheduledStart: toDateTimeLocalValue(item.startAt, timezoneName),
    scheduledEnd: toDateTimeLocalValue(item.endAt, timezoneName),
    customerName: item.customerName || "",
    customerPhone: formatPhone(item.customerPhone === null ? "" : item.customerPhone),
    addressText: item.addressText || "",
    notes: item.notes || "",
  };
}

function createBlockFormFromItem(item: ScheduleItem, timezoneName: string | null): BlockForm {
  return {
    title: item.title || "",
    blockType: item.itemType || "manual_block",
    startAt: toDateTimeLocalValue(item.startAt, timezoneName),
    endAt: toDateTimeLocalValue(item.endAt, timezoneName),
    notes: item.notes || "",
  };
}

function createDefaultAppointmentCreateForm(
  selectedDateKey: string,
  timezoneName: string | null,
): AppointmentCreateForm {
  return {
    title: "",
    appointmentType: "technical_visit",
    status: "scheduled",
    scheduledStart: isValidScheduleTimeZone(timezoneName) && selectedDateKey ? `${selectedDateKey}T09:00` : "",
    scheduledEnd: isValidScheduleTimeZone(timezoneName) && selectedDateKey ? `${selectedDateKey}T10:00` : "",
    customerName: "",
    customerPhone: "",
    addressText: "",
    notes: "",
    leadId: "",
    conversationId: "",
    commercialOpportunityId: "",
  };
}

function createDefaultBlockForm(selectedDateKey: string, timezoneName: string | null): BlockForm {
  return {
    title: "",
    blockType: "manual_block",
    startAt: isValidScheduleTimeZone(timezoneName) && selectedDateKey ? `${selectedDateKey}T09:00` : "",
    endAt: isValidScheduleTimeZone(timezoneName) && selectedDateKey ? `${selectedDateKey}T10:00` : "",
    notes: "",
  };
}

function startOfLocalDay(date: Date) {
  const result = new Date(date);
  result.setUTCHours(0, 0, 0, 0);
  return result;
}

function endOfLocalDay(date: Date) {
  const result = new Date(date);
  result.setUTCHours(23, 59, 59, 999);
  return result;
}

function addCalendarDays(date: Date, amount: number) {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + amount);
  return result;
}

function startOfWeek(date: Date) {
  const result = startOfLocalDay(date);
  result.setUTCDate(result.getUTCDate() - result.getUTCDay());
  return result;
}

function endOfWeek(date: Date) {
  return endOfLocalDay(addCalendarDays(startOfWeek(date), 6));
}

function buildWeekDays(date: Date) {
  const start = startOfWeek(date);
  return Array.from({ length: 7 }, (_, index) => addCalendarDays(start, index));
}

function formatPeriodLabel(date: Date, view: CalendarView) {
  if (view === "day") {
    return date.toLocaleDateString("pt-BR", {
      timeZone: "UTC",
      day: "2-digit",
      month: "long",
      year: "numeric",
    });
  }

  if (view === "week") {
    const start = startOfWeek(date);
    const end = addCalendarDays(start, 6);
    const sameMonth =
      start.getUTCFullYear() === end.getUTCFullYear() &&
      start.getUTCMonth() === end.getUTCMonth();

    if (sameMonth) {
      return `${start.getUTCDate().toString().padStart(2, "0")}–${end
        .getUTCDate()
        .toString()
        .padStart(2, "0")} de ${start.toLocaleDateString("pt-BR", {
        timeZone: "UTC",
        month: "long",
        year: "numeric",
      })}`;
    }

    return `${start.toLocaleDateString("pt-BR", {
      timeZone: "UTC",
      day: "2-digit",
      month: "short",
    })} – ${end.toLocaleDateString("pt-BR", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    })}`;
  }

  return formatMonthYear(date);
}

function formatWeekHeader(date: Date) {
  return {
    weekday: date.toLocaleDateString("pt-BR", { timeZone: "UTC", weekday: "short" }).replace(".", ""),
    day: date.toLocaleDateString("pt-BR", { timeZone: "UTC", day: "2-digit" }),
  };
}

function formatClock(value: string, timezoneName: string | null) {
  if (!getStoreLocalDateTimeParts(value, timezoneName)) return "--:--";
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: timezoneName || "UTC",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function getTimelinePosition(item: ScheduleItem, day: Date, timezoneName: string | null) {
  const itemStart = getStoreLocalDateTimeParts(item.startAt, timezoneName);
  const itemEnd = getStoreLocalDateTimeParts(item.endAt, timezoneName);
  if (!itemStart || !itemEnd) return null;
  const dayKey = toDateKey(day);
  const itemStartKey = `${itemStart.year}-${itemStart.month}-${itemStart.day}`;
  const itemEndKey = `${itemEnd.year}-${itemEnd.month}-${itemEnd.day}`;
  if (itemEndKey < dayKey || itemStartKey > dayKey) return null;

  const startMinutes = itemStartKey < dayKey ? 0 : Number(itemStart.hour) * 60 + Number(itemStart.minute);
  const endMinutes = itemEndKey > dayKey ? 24 * 60 : Number(itemEnd.hour) * 60 + Number(itemEnd.minute);

  const top = (startMinutes / 60) * TIMELINE_HOUR_HEIGHT;
  const rawHeight = ((Math.max(endMinutes, startMinutes + 15) - startMinutes) / 60) *
    TIMELINE_HOUR_HEIGHT;

  return {
    top,
    height: Math.max(24, rawHeight),
  };
}

const TIME_OPTIONS = Array.from({ length: 48 }, (_, index) => {
  const hours = `${Math.floor(index / 2)}`.padStart(2, "0");
  const minutes = index % 2 === 0 ? "00" : "30";
  return `${hours}:${minutes}`;
});

function formatDateOnlyPtBr(value: string) {
  if (!value) return "-";

  const [year, month, day] = value.split("-");
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), 12, 0, 0));

  if (Number.isNaN(date.getTime())) return value;

  return date.toLocaleDateString("pt-BR", {
    timeZone: "UTC",
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function extractDatePart(value: string | null | undefined) {
  const normalized = String(value || "").trim();
  if (!normalized) return "";
  const [datePart] = normalized.split("T");
  return datePart || "";
}

function extractTimePart(value: string | null | undefined) {
  const normalized = String(value || "").trim();
  if (!normalized) return "09:00";

  const [, timePart] = normalized.split("T");
  if (!timePart) return "09:00";

  const [hours = "09", minutes = "00"] = timePart.split(":");
  const candidate = `${hours.padStart(2, "0")}:${minutes.padStart(2, "0")}`;

  return TIME_OPTIONS.includes(candidate) ? candidate : "09:00";
}

function combineDateAndTime(datePart: string, timePart: string) {
  if (!datePart) return "";
  const safeTime = TIME_OPTIONS.includes(timePart) ? timePart : "09:00";
  return `${datePart}T${safeTime}`;
}

type DateTimePickerFieldProps = {
  label: string;
  timezoneName: string | null;
  dateValue: string;
  timeValue: string;
  onDateChange: (nextDate: string) => void;
  onTimeChange: (nextTime: string) => void;
};

function DateTimePickerField(props: DateTimePickerFieldProps) {
  const { label, timezoneName, dateValue, timeValue, onDateChange, onTimeChange } = props;
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState<Date>(() => {
    const initial = dateValue ? new Date(`${dateValue}T12:00:00Z`) : new Date(Date.UTC(2000, 0, 1));
    return startOfMonth(Number.isNaN(initial.getTime()) ? new Date(Date.UTC(2000, 0, 1)) : initial);
  });
  const containerRef = useRef<HTMLDivElement | null>(null);
  const calendarTriggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!calendarOpen) return;

    function handleOutsideClick(event: MouseEvent) {
      if (!containerRef.current) return;
      if (containerRef.current.contains(event.target as Node)) return;
      setCalendarOpen(false);
    }

    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [calendarOpen]);

  function toggleCalendar() {
    if (!calendarOpen && dateValue) {
      const nextDate = new Date(`${dateValue}T12:00:00Z`);
      if (!Number.isNaN(nextDate.getTime())) {
        setCalendarMonth(startOfMonth(nextDate));
      }
    }

    setCalendarOpen((prev) => !prev);
  }

  const calendarMonthDays = useMemo(() => buildCalendarDays(calendarMonth), [calendarMonth]);

  const selectedDateLabel = dateValue ? formatDateOnlyPtBr(dateValue) : "Selecionar dia";

  return (
    <div className="space-y-1">
      <label className="block text-xs font-semibold text-zion-brand">{label}</label>

      <div className="grid gap-2 sm:grid-cols-[1.3fr_0.7fr]">
        <div
          ref={containerRef}
          className="relative"
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !calendarOpen) return;
            event.preventDefault();
            event.stopPropagation();
            setCalendarOpen(false);
            calendarTriggerRef.current?.focus();
          }}
        >
          <button
            type="button"
            onClick={toggleCalendar}
            ref={calendarTriggerRef}
            aria-expanded={calendarOpen}
            className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg border border-zion-border bg-zion-surface px-2.5 py-1.5 text-left text-base text-zion-brand outline-none transition hover:bg-zion-selected/50 focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 sm:min-h-0 sm:text-xs"
          >
            <span className={dateValue ? "text-zion-brand" : "text-gray-400"}>{selectedDateLabel}</span>
            <span className="inline-flex shrink-0 items-center text-zion-muted"><svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/></svg><span className="sr-only">Calendário</span></span>
          </button>

          {calendarOpen ? (
            <div className="relative z-20 mt-2 w-full min-w-0 rounded-xl border border-zion-border bg-zion-surface p-2.5 shadow-xl sm:absolute sm:left-0 sm:top-[calc(100%+6px)] sm:mt-0 sm:min-w-[260px]">
              <div className="mb-2 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setCalendarMonth(
                      (prev) => new Date(Date.UTC(prev.getUTCFullYear(), prev.getUTCMonth() - 1, 1))
                    )
                  }
                  className="min-h-11 rounded-lg bg-zion-canvas px-2 py-1 text-[10px] font-semibold text-zion-brand hover:bg-zion-selected sm:min-h-0"
                >
                  Mês anterior
                </button>

                <div className="text-[11px] font-bold capitalize text-zion-brand">
                  {formatMonthYear(calendarMonth)}
                </div>

                <button
                  type="button"
                  onClick={() =>
                    setCalendarMonth(
                      (prev) => new Date(Date.UTC(prev.getUTCFullYear(), prev.getUTCMonth() + 1, 1))
                    )
                  }
                  className="min-h-11 rounded-lg bg-zion-canvas px-2 py-1 text-[10px] font-semibold text-zion-brand hover:bg-zion-selected sm:min-h-0"
                >
                  Próximo mês
                </button>
              </div>

              <div className="mb-1 grid grid-cols-7 gap-1">
                {WEEKDAY_LABELS.map((weekday) => (
                  <div
                    key={`${label}-${weekday}`}
                    className="rounded-md bg-zion-canvas px-1 py-0.5 text-center text-[9px] font-semibold uppercase tracking-wide text-zion-muted"
                  >
                    {weekday}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-1">
                {calendarMonthDays.map((day) => {
                  const dayKey = toDateKey(day);
                  const sameMonth = day.getUTCMonth() === calendarMonth.getUTCMonth();
                  const isSelected = dayKey === dateValue;
                  const isToday = dayKey === storeTodayDateKey(timezoneName);

                  return (
                    <button
                      key={`${label}-${dayKey}`}
                      type="button"
                      onClick={() => {
                        onDateChange(dayKey);
                        setCalendarOpen(false);
                        calendarTriggerRef.current?.focus();
                      }}
                      className={[
                        "min-h-11 rounded-lg text-center text-sm font-semibold transition sm:h-7 sm:min-h-0 sm:text-[11px]",
                        sameMonth ? "text-zion-brand" : "text-gray-300",
                        isSelected
                          ? "bg-black text-white"
                          : isToday
                          ? "bg-zion-canvas text-zion-brand ring-1 ring-zion-border"
                          : "hover:bg-gray-100",
                      ].join(" ")}
                    >
                      {day.getUTCDate()}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>

        <div>
          <select
            value={timeValue}
            onChange={(event) => onTimeChange(event.target.value)}
            className="min-h-11 w-full min-w-0 rounded-lg border border-zion-border bg-zion-surface px-3 py-1.5 font-mono text-base tabular-nums text-zion-brand outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 sm:min-h-0 sm:min-w-[88px] sm:text-xs"
          >
            {TIME_OPTIONS.map((option) => (
              <option key={`${label}-${option}`} value={option}>
                {option}
              </option>
            ))}
          </select>
        </div>
      </div>
    </div>
  );
}

export default function SchedulePage() {
  const {
    loading: storeLoading,
    organizationId,
    activeStoreId,
  } = useStoreContext();

  const [calendarView, setCalendarView] = useState<CalendarView>("week");
  const [viewDate, setViewDate] = useState<Date>(() => new Date(Date.UTC(2000, 0, 1)));
  const [items, setItems] = useState<ScheduleItem[]>([]);
  const [selectedDateKey, setSelectedDateKey] = useState<string>(() =>
    ""
  );
  const [selectedItem, setSelectedItem] = useState<ScheduleItem | null>(null);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [scheduleTimezoneName, setScheduleTimezoneName] = useState<string | null>(null);
  const [storeOperatingHours, setStoreOperatingHours] = useState<unknown>(null);
  const timelineScrollRef = useRef<HTMLDivElement | null>(null);
  const lastTimelinePositionKeyRef = useRef<string | null>(null);
  const timelineHeaderRef = useRef<HTMLDivElement | null>(null);
  const timelineGridRef = useRef<HTMLDivElement | null>(null);
  const [timelineCounts, setTimelineCounts] = useState({
    above: 0,
    below: 0,
  });

  const [editMode, setEditMode] = useState(false);
  const [editForm, setEditForm] = useState<AppointmentEditForm | null>(null);
  const [blockEditForm, setBlockEditForm] = useState<BlockForm | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [saveErrorText, setSaveErrorText] = useState<string | null>(null);
  const [completionDecisionOpen, setCompletionDecisionOpen] = useState(false);

  const [createBlockOpen, setCreateBlockOpen] = useState(false);
  const [blockForm, setBlockForm] = useState<BlockForm>(() =>
    createDefaultBlockForm("", null)
  );
  const [savingBlock, setSavingBlock] = useState(false);
  const [blockErrorText, setBlockErrorText] = useState<string | null>(null);

  const [createAppointmentOpen, setCreateAppointmentOpen] = useState(false);
  const [appointmentCreateForm, setAppointmentCreateForm] =
    useState<AppointmentCreateForm>(() =>
      createDefaultAppointmentCreateForm("", null)
    );
  const [savingAppointmentCreate, setSavingAppointmentCreate] = useState(false);
  const [appointmentCreateErrorText, setAppointmentCreateErrorText] =
    useState<string | null>(null);
  const [appointmentCreateRecoveryState, setAppointmentCreateRecoveryState] =
    useState<AppointmentCreateRecoveryState | null>(null);
  const [appointmentCreateStorageWarning, setAppointmentCreateStorageWarning] =
    useState<string | null>(null);
  const [appointmentCreateAuthEpoch, setAppointmentCreateAuthEpoch] = useState(0);
  const [leadOptions, setLeadOptions] = useState<LeadConversationOption[]>([]);
  const [loadingLeadOptions, setLoadingLeadOptions] = useState(false);
  const leadOptionsRequestIdRef = useRef(0);
  const [leadCommercialOpportunityOptions, setLeadCommercialOpportunityOptions] =
    useState<LeadCommercialOpportunityOption[]>([]);
  const [loadingLeadCommercialOpportunityOptions, setLoadingLeadCommercialOpportunityOptions] =
    useState(false);
  const [createLeadConversationState, setCreateLeadConversationState] =
    useState<CreateLeadConversationState>({
      leadId: null,
      status: "idle",
      conversationId: null,
      conversationStatus: null,
      isHumanActive: null,
      lastMessageAt: null,
    });

  const [appointmentCustomerLocationHint, setAppointmentCustomerLocationHint] =
    useState<string | null>(null);
  const customerLocationRequestIdRef = useRef(0);
  const appointmentCreateOperationRef = useRef<{
    fingerprint: string;
    key: string;
  } | null>(null);
  const appointmentCreateDialogGenerationRef = useRef(0);
  const appointmentCreateAttemptIdRef = useRef(0);
  const appointmentCreateActiveRequestRef = useRef<AppointmentCreateRequest | null>(null);
  const appointmentCreateSessionFenceRef = useRef(createAppointmentCreateSessionFence());
  const appointmentCreateInFlightRef = useRef(false);
  const appointmentCreateUserIdRef = useRef<string | null>(null);
  const appointmentCreateRecoveryScopeRef = useRef<string | null>(null);
  const appointmentCreateRecoveryDraftRef = useRef<AppointmentCreateDraft | null>(null);
  const appointmentCreateRecoveryRecordRef = useRef<PersistedAppointmentCreateOperation | null>(null);
  const appointmentCreateRecoveryOptionsLoadedRef = useRef<string | null>(null);
  const appointmentAddressSourceRef = useRef<
    "empty" | "manual" | "canonical"
  >("empty");

  const invalidateAppointmentCreateAttemptState = useCallback(() => {
    appointmentCreateAttemptIdRef.current += 1;
    appointmentCreateDialogGenerationRef.current += 1;
    appointmentCreateActiveRequestRef.current = null;
    appointmentCreateInFlightRef.current = false;
  }, []);

  const invalidateAppointmentCreateUserState = useCallback((nextUserId: string | null): boolean => {
    const previousUserId = appointmentCreateUserIdRef.current;
    if (previousUserId === nextUserId) return false;
    appointmentCreateUserIdRef.current = nextUserId;
    invalidateAppointmentCreateAttemptState();
    if (!previousUserId) return true;

    appointmentCreateOperationRef.current = null;
    appointmentCreateRecoveryDraftRef.current = null;
    appointmentCreateRecoveryRecordRef.current = null;
    appointmentCreateRecoveryOptionsLoadedRef.current = null;
    setAppointmentCreateRecoveryState(null);
    setAppointmentCreateStorageWarning(null);
    setAppointmentCreateErrorText(
      nextUserId
        ? "A sessao mudou. Os dados da sessao anterior foram descartados deste formulario; revise e tente novamente."
        : APPOINTMENT_CREATE_AUTH_UNAVAILABLE_MESSAGE,
    );
    setSavingAppointmentCreate(false);
    setCreateAppointmentOpen(false);
    setCreateLeadConversationState({
      leadId: null,
      status: "idle",
      conversationId: null,
      conversationStatus: null,
      isHumanActive: null,
      lastMessageAt: null,
    });
    setAppointmentCreateForm(createDefaultAppointmentCreateForm(selectedDateKey, scheduleTimezoneName));
    return true;
  }, [invalidateAppointmentCreateAttemptState, scheduleTimezoneName, selectedDateKey]);
  const lastKnownTodayKeyRef = useRef<string>("");
  const selectedItemRef = useRef<ScheduleItem | null>(null);
  const editModeRef = useRef(false);
  const loadRequestIdRef = useRef(0);
  const scheduleFullscreenRef = useRef<HTMLDivElement | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);

  const detailsDialogRef = useRef<HTMLDivElement | null>(null);
  const createBlockDialogRef = useRef<HTMLDivElement | null>(null);
  const createAppointmentDialogRef = useRef<HTMLDivElement | null>(null);
  const scheduleDialogOpenerRef = useRef<HTMLElement | null>(null);
  const scheduleDialogFallbackRef = useRef<HTMLButtonElement | null>(null);

  const activeScheduleDialog =
    (selectedItem ? "details" : null) ||
    (createBlockOpen ? "block" : null) ||
    (createAppointmentOpen ? "appointment" : null);

  useEffect(() => {
    if (!activeScheduleDialog) return;
    const opener = scheduleDialogOpenerRef.current;
    const fallback = scheduleDialogFallbackRef.current;
    if (activeScheduleDialog === "details") detailsDialogRef.current?.focus();
    if (activeScheduleDialog === "block") createBlockDialogRef.current?.focus();
    if (activeScheduleDialog === "appointment") createAppointmentDialogRef.current?.focus();
    return () => {
      if (opener?.isConnected && !opener.hasAttribute("disabled")) {
        opener.focus();
      } else {
        fallback?.focus();
      }
    };
  }, [activeScheduleDialog]);

  useEffect(() => {
    if (storeLoading || !organizationId || !activeStoreId) return;

    const scopeKey = `${organizationId}:${activeStoreId}`;
    if (appointmentCreateRecoveryScopeRef.current !== scopeKey) {
      appointmentCreateRecoveryScopeRef.current = scopeKey;
      appointmentCreateSessionFenceRef.current.mounted = true;
      invalidateAppointmentCreateAttemptState();
      advanceAppointmentCreateSessionFence(
        appointmentCreateSessionFenceRef.current,
        { userId: null, organizationId, storeId: activeStoreId },
      );
      appointmentCreateUserIdRef.current = null;
      appointmentCreateOperationRef.current = null;
      appointmentCreateRecoveryDraftRef.current = null;
      appointmentCreateRecoveryRecordRef.current = null;
      appointmentCreateRecoveryOptionsLoadedRef.current = null;
      setAppointmentCreateRecoveryState(null);
      setAppointmentCreateStorageWarning(null);
    }

    let cancelled = false;
    const authReadFence = captureAppointmentCreateSessionFence(
      appointmentCreateSessionFenceRef.current,
    );
    void Promise.all([supabase.auth.getUser(), supabase.auth.getSession()]).then(([userResult, sessionResult]) => {
      if (cancelled) return;
      const userId = userResult.data.user?.id || null;
      const sessionUserId = sessionResult.data.session?.user?.id || null;
      if (!isCurrentAppointmentCreateSessionFence(
        appointmentCreateSessionFenceRef.current,
        authReadFence,
      )) return;
      if (
        userResult.error ||
        sessionResult.error ||
        !userId ||
        !sessionUserId ||
        userId !== sessionUserId
      ) {
        advanceAppointmentCreateSessionFence(
          appointmentCreateSessionFenceRef.current,
          { userId: null, organizationId, storeId: activeStoreId },
        );
        invalidateAppointmentCreateUserState(null);
        return;
      }
      if (!isCurrentAppointmentCreateAuthRead(
        appointmentCreateSessionFenceRef.current,
        authReadFence,
        userId,
        sessionUserId,
        { organizationId, storeId: activeStoreId },
      )) return;
      advanceAppointmentCreateSessionFence(
        appointmentCreateSessionFenceRef.current,
        { userId, organizationId, storeId: activeStoreId },
      );
      invalidateAppointmentCreateUserState(userId);
      appointmentCreateUserIdRef.current = userId;
      if (!userId) {
        appointmentCreateOperationRef.current = null;
        appointmentCreateRecoveryDraftRef.current = null;
        appointmentCreateRecoveryRecordRef.current = null;
        setAppointmentCreateRecoveryState(null);
        setCreateAppointmentOpen(false);
        return;
      }

      if (
        appointmentCreateRecoveryRecordRef.current &&
        appointmentCreateRecoveryRecordRef.current.userId !== userId
      ) {
        appointmentCreateOperationRef.current = null;
        appointmentCreateRecoveryDraftRef.current = null;
        appointmentCreateRecoveryRecordRef.current = null;
        appointmentCreateRecoveryOptionsLoadedRef.current = null;
        setAppointmentCreateRecoveryState(null);
        setCreateAppointmentOpen(false);
      }

      const recoveries = readAppointmentCreateRecoveries(
        getAppointmentCreateSessionStorage(),
        { userId, organizationId, storeId: activeStoreId },
      );
      const recovery = recoveries[0];
      if (!recovery || appointmentCreateRecoveryRecordRef.current) return;

      appointmentCreateOperationRef.current = {
        fingerprint: recovery.fingerprint,
        key: recovery.operationKey,
      };
      appointmentCreateRecoveryDraftRef.current = recovery.draft;
      appointmentCreateRecoveryRecordRef.current = recovery;
      appointmentCreateRecoveryOptionsLoadedRef.current = null;
      appointmentCreateDialogGenerationRef.current += 1;
      setAppointmentCreateForm(recovery.draft);
      setCreateLeadConversationState({
        leadId: recovery.draft.leadId || null,
        status: recovery.draft.conversationId ? "resolved" : "not_found",
        conversationId: recovery.draft.conversationId || null,
        conversationStatus: null,
        isHumanActive: null,
        lastMessageAt: null,
      });
      setCreateAppointmentOpen(true);
      setAppointmentCreateRecoveryState(recovery.state);
      setAppointmentCreateErrorText(
        "Existe uma tentativa de agendamento pendente. Revise os dados e clique em Salvar para consultar o mesmo resultado com segurança.",
      );
    }).catch(() => {
      if (cancelled) return;
      if (!isCurrentAppointmentCreateSessionFence(
        appointmentCreateSessionFenceRef.current,
        authReadFence,
      )) return;
      advanceAppointmentCreateSessionFence(
        appointmentCreateSessionFenceRef.current,
        { userId: null, organizationId, storeId: activeStoreId },
      );
      invalidateAppointmentCreateUserState(null);
      // A falha de leitura da sessão não cria nem altera uma operação.
    });

    return () => {
      cancelled = true;
    };
  }, [activeStoreId, appointmentCreateAuthEpoch, invalidateAppointmentCreateAttemptState, invalidateAppointmentCreateUserState, organizationId, storeLoading]);

  useEffect(() => {
    if (storeLoading || !organizationId || !activeStoreId) return;

    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      const nextUserId = session?.user?.id || null;
      appointmentCreateSessionFenceRef.current.mounted = true;
      advanceAppointmentCreateSessionFence(
        appointmentCreateSessionFenceRef.current,
        { userId: nextUserId, organizationId, storeId: activeStoreId },
      );
      if (nextUserId === appointmentCreateUserIdRef.current) return;
      invalidateAppointmentCreateUserState(nextUserId);
      setAppointmentCreateAuthEpoch((current) => current + 1);
    });

    return () => data.subscription.unsubscribe();
  }, [activeStoreId, invalidateAppointmentCreateUserState, organizationId, storeLoading]);

  useEffect(() => () => {
    invalidateAppointmentCreateSessionFence(appointmentCreateSessionFenceRef.current);
  }, []);

  const readCurrentAppointmentCreateSession = useCallback(async () => {
    const readFence = captureAppointmentCreateSessionFence(
      appointmentCreateSessionFenceRef.current,
    );
    try {
      const [userResult, sessionResult] = await Promise.all([
        supabase.auth.getUser(),
        supabase.auth.getSession(),
      ]);
      const userId = userResult.data.user?.id || null;
      const sessionUserId = sessionResult.data.session?.user?.id || null;
      const currentFence = appointmentCreateSessionFenceRef.current;
      const readIsStillCurrent = isCurrentAppointmentCreateSessionFence(
        currentFence,
        readFence,
      );
      if (!readIsStillCurrent) {
        return null;
      }
      if (
        userResult.error ||
        sessionResult.error ||
        !userId ||
        !sessionUserId ||
        userId !== sessionUserId
      ) {
        // A current null/divergent/invalid read fails closed. A stale read
        // returned above without touching the identity that entered later.
        advanceAppointmentCreateSessionFence(currentFence, {
          userId: null,
          organizationId,
          storeId: activeStoreId,
        });
        invalidateAppointmentCreateUserState(null);
        return null;
      }
      if (
        !isCurrentAppointmentCreateAuthRead(
          currentFence,
          readFence,
          userId,
          sessionUserId,
          { organizationId, storeId: activeStoreId },
        )
      ) {
        return null;
      }

      advanceAppointmentCreateSessionFence(currentFence, {
        userId,
        organizationId,
        storeId: activeStoreId,
      });
      invalidateAppointmentCreateUserState(userId);
      appointmentCreateUserIdRef.current = userId;
      return {
        userId,
        fence: captureAppointmentCreateSessionFence(currentFence),
      };
    } catch {
      if (isCurrentAppointmentCreateSessionFence(
        appointmentCreateSessionFenceRef.current,
        readFence,
      )) {
        advanceAppointmentCreateSessionFence(
          appointmentCreateSessionFenceRef.current,
          { userId: null, organizationId, storeId: activeStoreId },
        );
        invalidateAppointmentCreateUserState(null);
      }
      return null;
    }
  }, [activeStoreId, invalidateAppointmentCreateUserState, organizationId]);

  function handleScheduleDialogTab(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Tab") return;
    const dialog = event.currentTarget;
    const focusable = Array.from(
      dialog.querySelectorAll<HTMLElement>(
        "a[href], area[href], button, input, select, textarea, summary, [tabindex], [contenteditable=\"true\"]"
      )
    ).filter(
      (element) =>
        element.tabIndex >= 0 &&
        !element.matches(":disabled") &&
        !element.closest("[hidden], [inert], [aria-hidden=\"true\"]") &&
        element.getClientRects().length > 0 &&
        window.getComputedStyle(element).visibility !== "hidden"
    );
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) {
      event.preventDefault();
      dialog.focus();
      return;
    }
    const active = document.activeElement;
    if (event.shiftKey) {
      if (active === first || active === dialog || !dialog.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last || active === dialog || !dialog.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  }



  useEffect(() => {
    function handleFullscreenChange() {
      setIsExpanded(document.fullscreenElement === scheduleFullscreenRef.current);
    }

    document.addEventListener("fullscreenchange", handleFullscreenChange);

    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
    };
  }, []);

  useEffect(() => {
    selectedItemRef.current = selectedItem;
  }, [selectedItem]);

  useEffect(() => {
    editModeRef.current = editMode;

    if (!editMode) {
      setCompletionDecisionOpen(false);
    }
  }, [editMode]);

  useEffect(() => {
    let cancelled = false;
    if (!organizationId || !activeStoreId || storeLoading) {
      setScheduleTimezoneName(null);
      setStoreOperatingHours(null);
      return () => { cancelled = true; };
    }

    void supabase
      .from("store_schedule_settings")
      .select("timezone_name, operating_hours")
      .eq("organization_id", organizationId)
      .eq("store_id", activeStoreId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled) return;
        const timezoneName = !error && isValidScheduleTimeZone(data?.timezone_name)
          ? data.timezone_name
          : null;
        setScheduleTimezoneName(timezoneName);
        setStoreOperatingHours(error ? null : data?.operating_hours ?? null);
        if (timezoneName) {
          const todayKey = storeTodayDateKey(timezoneName);
          if (todayKey) {
            setViewDate(new Date(`${todayKey}T12:00:00Z`));
            setSelectedDateKey(todayKey);
            lastKnownTodayKeyRef.current = todayKey;
          }
        }
        if (!timezoneName) setErrorText("Fuso horário canônico da loja indisponível.");
      });

    return () => { cancelled = true; };
  }, [organizationId, activeStoreId, storeLoading]);

  const canLoadSchedule = useMemo(() => {
    return !storeLoading && !!organizationId && !!activeStoreId && !!scheduleTimezoneName;
  }, [storeLoading, organizationId, activeStoreId, scheduleTimezoneName]);

  const calendarDays = useMemo(() => buildCalendarDays(viewDate), [viewDate]);
  const weekDays = useMemo(() => buildWeekDays(viewDate), [viewDate]);

  const visibleDays = useMemo(() => {
    if (calendarView === "day") {
      return [startOfLocalDay(viewDate)];
    }

    if (calendarView === "week") {
      return weekDays;
    }

    return calendarDays;
  }, [calendarView, viewDate, weekDays, calendarDays]);

  const rangeStart = useMemo(() => {
    if (calendarView === "day") {
      return startOfLocalDay(viewDate);
    }

    if (calendarView === "week") {
      return startOfWeek(viewDate);
    }

    return startOfLocalDay(calendarDays[0] || startOfMonth(viewDate));
  }, [calendarView, viewDate, calendarDays]);

  const rangeEnd = useMemo(() => {
    if (calendarView === "day") {
      return endOfLocalDay(viewDate);
    }

    if (calendarView === "week") {
      return endOfWeek(viewDate);
    }

    return endOfLocalDay(
      calendarDays[calendarDays.length - 1] || endOfMonth(viewDate)
    );
  }, [calendarView, viewDate, calendarDays]);

  const loadSchedule = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = options?.silent ?? false;

      if (!canLoadSchedule || !organizationId || !activeStoreId) {
        return;
      }

      const currentRequestId = ++loadRequestIdRef.current;
      const scheduleLoadFence = captureAppointmentCreateSessionFence(
        appointmentCreateSessionFenceRef.current,
      );
      const isCurrentScheduleLoad = () =>
        currentRequestId === loadRequestIdRef.current &&
        isCurrentAppointmentCreateSessionFence(
          appointmentCreateSessionFenceRef.current,
          scheduleLoadFence,
        );

      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }

      setErrorText(null);

      try {
        const startIso = storeDateKeyToUtcIso(toDateKey(rangeStart), scheduleTimezoneName);
        const endIso = storeDateKeyToUtcIso(addStoreCalendarDays(toDateKey(rangeEnd), 1), scheduleTimezoneName);
        if (!startIso || !endIso) {
          throw new Error("Fuso horário canônico da loja indisponível para consultar a agenda.");
        }
        const params = new URLSearchParams({
          organizationId,
          storeId: activeStoreId,
          start: startIso,
          end: endIso,
        });

        const response = await fetch(`/api/schedule?${params.toString()}`, {
          method: "GET",
          cache: "no-store",
        });

        const json = (await response.json()) as ScheduleApiResponse;

        if (!isCurrentScheduleLoad()) {
          return;
        }

        if (!response.ok || !json.ok) {
          setItems([]);
          setErrorText(json.message || "Erro ao carregar agenda.");

          if (silent) {
            setRefreshing(false);
          } else {
            setLoading(false);
          }
          return;
        }

        const nextItems = json.items || [];
        setItems(nextItems);

        const currentSelectedItem = selectedItemRef.current;

        if (currentSelectedItem) {
          const refreshedSelectedItem =
            nextItems.find((item) => item.itemId === currentSelectedItem.itemId) || null;

          setSelectedItem(refreshedSelectedItem);

          if (refreshedSelectedItem && editModeRef.current) {
            if (refreshedSelectedItem.itemKind === "appointment") {
              setEditForm(createAppointmentFormFromItem(refreshedSelectedItem, scheduleTimezoneName));
              setBlockEditForm(null);
            } else if (refreshedSelectedItem.itemKind === "block") {
              setBlockEditForm(createBlockFormFromItem(refreshedSelectedItem, scheduleTimezoneName));
              setEditForm(null);
            }
          }

          if (!refreshedSelectedItem) {
            setEditMode(false);
            setEditForm(null);
            setBlockEditForm(null);
            setSaveErrorText(null);
          }
        }

        if (silent) {
          setRefreshing(false);
        } else {
          setLoading(false);
        }
      } catch (error: unknown) {
        if (!isCurrentScheduleLoad()) {
          return;
        }

        setItems([]);
        setErrorText(getErrorMessage(error, "Erro inesperado ao carregar agenda."));

        if (silent) {
          setRefreshing(false);
        } else {
          setLoading(false);
        }
      }
    },
    [canLoadSchedule, organizationId, activeStoreId, rangeStart, rangeEnd, scheduleTimezoneName]
  );

  useEffect(() => {
    if (!canLoadSchedule) return;
    void loadSchedule();
  }, [canLoadSchedule, loadSchedule]);

  const loadLeadOptions = useCallback(async () => {
    if (!canLoadSchedule || !organizationId || !activeStoreId) {
      setLeadOptions([]);
      return;
    }

    const requestId = ++leadOptionsRequestIdRef.current;
    const sessionFence = captureAppointmentCreateSessionFence(
      appointmentCreateSessionFenceRef.current,
    );
    const isCurrentLeadOptionsRequest = () =>
      requestId === leadOptionsRequestIdRef.current &&
      isCurrentAppointmentCreateSessionFence(
        appointmentCreateSessionFenceRef.current,
        sessionFence,
      );

    setLeadOptions([]);
    setLoadingLeadOptions(true);

    try {
      const { data: leadsData, error: leadsError } = await supabase
        .from("leads")
        .select("id, name, phone, state, created_at")
        .eq("organization_id", organizationId)
        .eq("store_id", activeStoreId)
        .order("created_at", { ascending: false })
        .limit(50);

      if (!isCurrentLeadOptionsRequest()) return;
      if (leadsError) throw leadsError;

      const leads = (leadsData || []) as Array<{
        id: string;
        name: string | null;
        phone: string | null;
        state: string | null;
      }>;

      if (leads.length === 0) {
        setLeadOptions([]);
        return;
      }

      const leadIds = leads.map((lead) => lead.id).filter(Boolean);
      const { data: conversationsData, error: conversationsError } = await supabase
        .from("conversations")
        .select("id, lead_id, status, is_human_active, last_message_at")
        .eq("organization_id", organizationId)
        .in("lead_id", leadIds)
        .order("last_message_at", { ascending: false });

      if (!isCurrentLeadOptionsRequest()) return;
      if (conversationsError) throw conversationsError;

      const bestConversationByLead = new Map<string, {
        id: string;
        status: string | null;
        is_human_active: boolean | null;
        last_message_at: string | null;
      }>();

      for (const conversation of ((conversationsData || []) as Array<{
        id: string;
        lead_id: string;
        status: string | null;
        is_human_active: boolean | null;
        last_message_at: string | null;
      }>)) {
        if (!conversation.lead_id || bestConversationByLead.has(conversation.lead_id)) {
          continue;
        }

        bestConversationByLead.set(conversation.lead_id, {
          id: conversation.id,
          status: conversation.status,
          is_human_active: conversation.is_human_active,
          last_message_at: conversation.last_message_at,
        });
      }

      setLeadOptions(
        leads.map((lead) => {
          const bestConversation = bestConversationByLead.get(lead.id);

          return {
            leadId: lead.id,
            leadName: String(lead.name || "").trim() || "Lead sem nome",
            leadPhone: lead.phone,
            leadState: lead.state,
            conversationId: bestConversation?.id || null,
            conversationStatus: bestConversation?.status || null,
            isHumanActive: bestConversation?.is_human_active ?? null,
            lastMessageAt: bestConversation?.last_message_at || null,
          } satisfies LeadConversationOption;
        })
      );
    } catch (error) {
      if (!isCurrentLeadOptionsRequest()) return;
      console.error("[SchedulePage] loadLeadOptions error:", error);
      setLeadOptions([]);
    } finally {
      if (isCurrentLeadOptionsRequest()) {
        setLoadingLeadOptions(false);
      }
    }
  }, [canLoadSchedule, organizationId, activeStoreId]);

  const fetchLatestConversationForLead = useCallback(
    async (leadId: string) => {
      if (!organizationId || !leadId) {
        return null;
      }

      const { data: fallbackConversation, error: fallbackConversationError } = await supabase
        .from("conversations")
        .select("id, status, is_human_active, last_message_at")
        .eq("organization_id", organizationId)
        .eq("lead_id", leadId)
        .order("last_message_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (fallbackConversationError) {
        throw fallbackConversationError;
      }

      return fallbackConversation || null;
    },
    [organizationId]
  );

  const loadLeadCommercialOpportunityOptions = useCallback(
    async (leadId: string) => {
      if (!canLoadSchedule || !organizationId || !activeStoreId || !leadId) {
        setLeadCommercialOpportunityOptions([]);
        return;
      }

      setLoadingLeadCommercialOpportunityOptions(true);

      try {
        const { data, error } = await supabase
          .from("commercial_opportunities")
          .select("id, stage, primary_conversation_id")
          .eq("organization_id", organizationId)
          .eq("store_id", activeStoreId)
          .eq("origin_lead_id", leadId)
          .order("created_at", { ascending: false })
          .limit(20);

        if (error) throw error;

        setLeadCommercialOpportunityOptions(
          ((data || []) as Array<{
            id: string;
            stage: string | null;
            primary_conversation_id: string | null;
          }>).map((row) => ({
            id: row.id,
            stage: row.stage,
            primaryConversationId: row.primary_conversation_id,
          })),
        );
      } catch (error) {
        console.error("[SchedulePage] loadLeadCommercialOpportunityOptions error:", error);
        setLeadCommercialOpportunityOptions([]);
      } finally {
        setLoadingLeadCommercialOpportunityOptions(false);
      }
    },
    [canLoadSchedule, organizationId, activeStoreId],
  );

  useEffect(() => {
    if (!canLoadSchedule) return;
    if (!createAppointmentOpen && !selectedItem?.leadId) return;
    void loadLeadOptions();
    return () => {
      leadOptionsRequestIdRef.current += 1;
    };
  }, [
    canLoadSchedule,
    createAppointmentOpen,
    selectedItem?.leadId,
    loadLeadOptions,
    appointmentCreateAuthEpoch,
  ]);




  useEffect(() => {
    const interval = window.setInterval(() => {
      const nextTodayKey = storeTodayDateKey(scheduleTimezoneName);
      if (!nextTodayKey) return;
      const previousTodayKey = lastKnownTodayKeyRef.current;

      if (nextTodayKey !== previousTodayKey) {
        if (selectedDateKey === previousTodayKey) {
          const now = new Date(`${nextTodayKey}T12:00:00Z`);
          setSelectedDateKey(nextTodayKey);
          setViewDate(now);
        }

        lastKnownTodayKeyRef.current = nextTodayKey;
      }
    }, 60000);

    return () => {
      window.clearInterval(interval);
    };
  }, [selectedDateKey, scheduleTimezoneName]);

  const itemsByDate = useMemo(() => {
    const map: Record<string, ScheduleItem[]> = {};

    visibleDays.forEach((day) => {
      map[toDateKey(day)] = [];
    });

    items.forEach((item) => {
      visibleDays.forEach((day) => {
        if (itemSpansDate(item, day, scheduleTimezoneName)) {
          const key = toDateKey(day);
          map[key] = map[key] || [];
          map[key].push(item);
        }
      });
    });

    Object.keys(map).forEach((key) => {
      map[key].sort((a, b) => {
        const aTime = new Date(a.startAt).getTime();
        const bTime = new Date(b.startAt).getTime();
        return aTime - bTime;
      });
    });

    return map;
  }, [visibleDays, items, scheduleTimezoneName]);

  const selectedLeadOption = useMemo(() => {
    return leadOptions.find((lead) => lead.leadId === appointmentCreateForm.leadId) || null;
  }, [leadOptions, appointmentCreateForm.leadId]);

  const effectiveCreateConversationId = useMemo(() => {
    if (createLeadConversationState.leadId === appointmentCreateForm.leadId) {
      return createLeadConversationState.conversationId || "";
    }

    return "";
  }, [
    createLeadConversationState.conversationId,
    createLeadConversationState.leadId,
    appointmentCreateForm.leadId,
  ]);

  const selectedItemLeadOption = useMemo(() => {
    if (!selectedItem?.leadId) return null;
    return leadOptions.find((lead) => lead.leadId === selectedItem.leadId) || null;
  }, [leadOptions, selectedItem?.leadId]);

  const commercialOpportunitySelectOptions = useMemo(
    () =>
      buildCommercialOpportunitySelectOptions({
        opportunities: leadCommercialOpportunityOptions,
        selectedConversationId: effectiveCreateConversationId || null,
      }),
    [effectiveCreateConversationId, leadCommercialOpportunityOptions],
  );

  const compatibleCommercialOpportunities = useMemo(
    () =>
      leadCommercialOpportunityOptions.filter(
        (opportunity) =>
          !effectiveCreateConversationId ||
          opportunity.primaryConversationId === effectiveCreateConversationId,
      ),
    [effectiveCreateConversationId, leadCommercialOpportunityOptions],
  );

  useEffect(() => {
    if (
      isCommercialOpportunitySelectionCompatible({
        selectedCommercialOpportunityId:
          appointmentCreateForm.commercialOpportunityId,
        availableCommercialOpportunities: compatibleCommercialOpportunities,
      })
    ) {
      return;
    }

    setAppointmentCreateForm((prev) => ({
      ...prev,
      commercialOpportunityId: "",
    }));
  }, [
    appointmentCreateForm.commercialOpportunityId,
    compatibleCommercialOpportunities,
  ]);

  useEffect(() => {
    if (
      calendarView === "month" ||
      loading ||
      storeLoading ||
      !scheduleTimezoneName
    ) {
      lastTimelinePositionKeyRef.current = null;
      return;
    }

    const scroller = timelineScrollRef.current;
    if (!scroller) return;

    const days = calendarView === "day" ? [viewDate] : visibleDays;
    const openings = days
      .map((day) => getOpeningMinutes(storeOperatingHours, day))
      .filter((value): value is number => value !== null);

    // Sem horario valido, preservar o inicio das 24 horas.
    const openingMinutes = openings.length > 0 ? Math.min(...openings) : 0;
    const scrollKey = [
      activeStoreId,
      calendarView,
      toDateKey(viewDate),
      JSON.stringify(storeOperatingHours),
    ].join("|");

    if (lastTimelinePositionKeyRef.current === scrollKey) return;

    const desiredTop = openingMinutes / 60 * TIMELINE_HOUR_HEIGHT;
    const maximumTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);

    scroller.scrollTop = Math.max(0, Math.min(maximumTop, desiredTop - 12));
    lastTimelinePositionKeyRef.current = scrollKey;
  }, [
    activeStoreId,
    calendarView,
    loading,
    scheduleTimezoneName,
    storeLoading,
    storeOperatingHours,
    viewDate,
    visibleDays,
  ]);

  const timelineMarkers = useMemo(() => {
    if (calendarView === "month") return [];

    const markers: TimelineMarker[] = [];

    for (const day of visibleDays) {
      const dayKey = toDateKey(day);

      for (const item of itemsByDate[dayKey] || []) {
        const position = getTimelinePosition(item, day, scheduleTimezoneName);
        if (!position) continue;

        markers.push({
          key: `${dayKey}-${item.itemId}`,
          top: position.top,
          bottom: position.top + position.height,
        });
      }
    }

    return markers.sort(
      (a, b) => a.top - b.top || a.key.localeCompare(b.key)
    );
  }, [calendarView, visibleDays, itemsByDate, scheduleTimezoneName]);

  const getTimelineGeometry = useCallback(() => {
    const scroller = timelineScrollRef.current;
    const grid = timelineGridRef.current;

    if (!scroller || !grid || calendarView === "month") return null;

    const gridTop =
      grid.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top +
      scroller.scrollTop;

    const headerHeight =
      timelineHeaderRef.current?.getBoundingClientRect().height ?? 0;

    return {
      scroller,
      gridTop,
      headerHeight,
      visibleStart: scroller.scrollTop + headerHeight,
      visibleEnd: scroller.scrollTop + scroller.clientHeight,
    };
  }, [calendarView]);

  const updateTimelineCounts = useCallback(() => {
    const geometry = getTimelineGeometry();

    if (!geometry) {
      setTimelineCounts((previous) =>
        previous.above === 0 && previous.below === 0
          ? previous
          : { above: 0, below: 0 }
      );
      return;
    }

    let above = 0;
    let below = 0;

    for (const marker of timelineMarkers) {
      const itemTop = geometry.gridTop + marker.top;
      const itemBottom = geometry.gridTop + marker.bottom;

      if (itemBottom <= geometry.visibleStart + 1) {
        above += 1;
      } else if (itemTop >= geometry.visibleEnd - 1) {
        below += 1;
      }
    }

    setTimelineCounts((previous) =>
      previous.above === above && previous.below === below
        ? previous
        : { above, below }
    );
  }, [getTimelineGeometry, timelineMarkers]);

  useEffect(() => {
    let frame: number | null = null;

    const scheduleUpdate = () => {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(updateTimelineCounts);
    };

    scheduleUpdate();
    window.addEventListener("resize", scheduleUpdate);

    return () => {
      window.removeEventListener("resize", scheduleUpdate);
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [
    updateTimelineCounts,
    loading,
    storeLoading,
    storeOperatingHours,
    viewDate,
  ]);

  function jumpToTimelineItem(direction: "up" | "down") {
    const geometry = getTimelineGeometry();
    if (!geometry) return;

    const candidates = timelineMarkers.filter((marker) => {
      const itemTop = geometry.gridTop + marker.top;
      const itemBottom = geometry.gridTop + marker.bottom;

      return direction === "up"
        ? itemBottom <= geometry.visibleStart + 1
        : itemTop >= geometry.visibleEnd - 1;
    });

    if (candidates.length === 0) return;

    const target =
      direction === "up"
        ? candidates[candidates.length - 1]
        : candidates[0];

    const desiredTop =
      geometry.gridTop +
      target.top -
      geometry.headerHeight -
      12;

    const maximumTop = Math.max(
      0,
      geometry.scroller.scrollHeight - geometry.scroller.clientHeight
    );

    geometry.scroller.scrollTo({
      top: Math.max(0, Math.min(maximumTop, desiredTop)),
      behavior: "smooth",
    });
  }

  function changeCalendarView(nextView: CalendarView) {
    const todayKey = storeTodayDateKey(scheduleTimezoneName);
    if (!todayKey) return;
    const now = new Date(`${todayKey}T12:00:00Z`);
    setCalendarView(nextView);
    setViewDate(now);
    setSelectedDateKey(toDateKey(now));
  }

  function goToPreviousPeriod() {
    setViewDate((prev) => {
      let nextDate = new Date(prev);

      if (calendarView === "day") {
        nextDate = addCalendarDays(prev, -1);
      } else if (calendarView === "week") {
        nextDate = addCalendarDays(prev, -7);
      } else {
        nextDate = new Date(Date.UTC(prev.getUTCFullYear(), prev.getUTCMonth() - 1, 1));
      }

      setSelectedDateKey(toDateKey(nextDate));
      return nextDate;
    });
  }

  function goToNextPeriod() {
    setViewDate((prev) => {
      let nextDate = new Date(prev);

      if (calendarView === "day") {
        nextDate = addCalendarDays(prev, 1);
      } else if (calendarView === "week") {
        nextDate = addCalendarDays(prev, 7);
      } else {
        nextDate = new Date(Date.UTC(prev.getUTCFullYear(), prev.getUTCMonth() + 1, 1));
      }

      setSelectedDateKey(toDateKey(nextDate));
      return nextDate;
    });
  }

  function goToToday() {
    const todayKey = storeTodayDateKey(scheduleTimezoneName);
    if (!todayKey) return;
    const now = new Date(`${todayKey}T12:00:00Z`);
    setViewDate(now);
    setSelectedDateKey(toDateKey(now));
  }

  function openItemDetails(item: ScheduleItem) {
    selectedItemRef.current = item;
    editModeRef.current = false;

    setSelectedItem(item);
    setEditMode(false);
    setSaveErrorText(null);

    if (item.itemKind === "appointment") {
      setEditForm(createAppointmentFormFromItem(item, scheduleTimezoneName));
      setBlockEditForm(null);
      return;
    }

    if (item.itemKind === "block") {
      setBlockEditForm(createBlockFormFromItem(item, scheduleTimezoneName));
      setEditForm(null);
      return;
    }

    setEditForm(null);
    setBlockEditForm(null);
  }

  function closeItemDetails() {
    selectedItemRef.current = null;
    editModeRef.current = false;

    setSelectedItem(null);
    setEditMode(false);
    setEditForm(null);
    setBlockEditForm(null);
    setSaveErrorText(null);
  }

  function startEditingSelectedItem() {
    if (!selectedItem) return;

    if (selectedItem.itemKind === "appointment") {
      setEditForm(createAppointmentFormFromItem(selectedItem, scheduleTimezoneName));
      setBlockEditForm(null);
      setEditMode(true);
      editModeRef.current = true;
      setSaveErrorText(null);
      return;
    }

    if (selectedItem.itemKind === "block") {
      setBlockEditForm(createBlockFormFromItem(selectedItem, scheduleTimezoneName));
      setEditForm(null);
      setEditMode(true);
      editModeRef.current = true;
      setSaveErrorText(null);
    }
  }

  function cancelEditingSelectedItem() {
    if (!selectedItem) {
      setEditMode(false);
      editModeRef.current = false;
      setEditForm(null);
      setBlockEditForm(null);
      setSaveErrorText(null);
      return;
    }

    if (selectedItem.itemKind === "appointment") {
      setEditForm(createAppointmentFormFromItem(selectedItem, scheduleTimezoneName));
      setBlockEditForm(null);
      setEditMode(false);
      editModeRef.current = false;
      setSaveErrorText(null);
      return;
    }

    if (selectedItem.itemKind === "block") {
      setBlockEditForm(createBlockFormFromItem(selectedItem, scheduleTimezoneName));
      setEditForm(null);
      setEditMode(false);
      editModeRef.current = false;
      setSaveErrorText(null);
      return;
    }

    setEditMode(false);
    editModeRef.current = false;
    setEditForm(null);
    setBlockEditForm(null);
    setSaveErrorText(null);
  }

  const loadAppointmentCustomerLocation = useCallback(
    async (args: {
      leadId: string;
      commercialOpportunityId?: string | null;
    }) => {
      const leadId = String(args.leadId || "").trim();
      const commercialOpportunityId =
        String(args.commercialOpportunityId || "").trim() || null;

      const requestId = ++customerLocationRequestIdRef.current;

      setAppointmentCustomerLocationHint(null);

      if (!leadId) {
        return;
      }

      try {
        const params = new URLSearchParams({
          leadId,
        });

        if (commercialOpportunityId) {
          params.set("commercialOpportunityId", commercialOpportunityId);
        }

        const response = await fetch(
          `/api/schedule/customer-location?${params.toString()}`,
          {
            method: "GET",
            cache: "no-store",
          },
        );

        const body = (await response
          .json()
          .catch(() => null)) as CustomerLocationApiResponse | null;

        if (requestId !== customerLocationRequestIdRef.current) {
          return;
        }

        if (!response.ok || body?.ok !== true) {
          setAppointmentCustomerLocationHint(
            body?.message ||
              "Não foi possível carregar a localização registrada para este cliente.",
          );
          return;
        }

        if (body.leadId !== leadId) {
          return;
        }

        if (body.resolution === "requires_opportunity_selection") {
          setAppointmentCustomerLocationHint(
            "Há mais de uma oportunidade comercial ativa. Confirme o endereço manualmente.",
          );
          return;
        }

        if (body.resolution === "no_active_opportunity") {
          setAppointmentCustomerLocationHint(
            "Não há uma oportunidade comercial ativa com localização para preencher.",
          );
          return;
        }

        if (body.location?.state === "conflict") {
          setAppointmentCustomerLocationHint(
            "A localização registrada no CRM possui informações conflitantes. Confirme o endereço antes de salvar.",
          );
          return;
        }

        if (
          body.location?.state !== "confirmed" &&
          body.location?.state !== "inferred"
        ) {
          setAppointmentCustomerLocationHint(
            "Localização ainda não informada no CRM para este cliente.",
          );
          return;
        }

        const locationText = String(body.location.text || "").trim();

        if (!locationText) {
          setAppointmentCustomerLocationHint(
            "Localização ainda não informada no CRM para este cliente.",
          );
          return;
        }

        setAppointmentCreateForm((prev) => {
          if (prev.leadId !== leadId) {
            return prev;
          }

          if (
            commercialOpportunityId &&
            prev.commercialOpportunityId !== commercialOpportunityId
          ) {
            return prev;
          }

          if (appointmentAddressSourceRef.current === "manual") {
            return prev;
          }

          appointmentAddressSourceRef.current = "canonical";

          return {
            ...prev,
            addressText: locationText,
          };
        });

        setAppointmentCustomerLocationHint(
          body.location.state === "inferred"
            ? "Localização preenchida pelo CRM com base nas informações inferidas da conversa. Confirme antes de salvar."
            : "Localização preenchida automaticamente a partir do CRM.",
        );
      } catch (error: unknown) {
        if (requestId !== customerLocationRequestIdRef.current) {
          return;
        }

        setAppointmentCustomerLocationHint(
          getErrorMessage(
            error,
            "Não foi possível carregar a localização registrada para este cliente.",
          ),
        );
      }
    },
    [],
  );
  const syncCreateConversationPreview = useCallback(
    async (leadId: string, preferredLead?: LeadConversationOption | null) => {
      if (!leadId) {
        setCreateLeadConversationState({
          leadId: null,
          status: "idle",
          conversationId: null,
          conversationStatus: null,
          isHumanActive: null,
          lastMessageAt: null,
        });
        setAppointmentCreateForm((prev) => ({
          ...prev,
          conversationId: "",
        }));
        return;
      }

      const matchedLead =
        preferredLead || leadOptions.find((lead) => lead.leadId === leadId) || null;

      if (matchedLead?.conversationId) {
        setCreateLeadConversationState({
          leadId,
          status: "resolved",
          conversationId: matchedLead.conversationId,
          conversationStatus: matchedLead.conversationStatus || null,
          isHumanActive: matchedLead.isHumanActive ?? null,
          lastMessageAt: matchedLead.lastMessageAt || null,
        });
        setAppointmentCreateForm((prev) => {
          if (prev.leadId !== leadId && prev.leadId) return prev;
          return {
            ...prev,
            conversationId: matchedLead.conversationId || "",
          };
        });
        return;
      }

      setCreateLeadConversationState({
        leadId,
        status: "loading",
        conversationId: null,
        conversationStatus: null,
        isHumanActive: null,
        lastMessageAt: null,
      });

      try {
        const fallbackConversation = await fetchLatestConversationForLead(leadId);

        if (fallbackConversation?.id) {
          setCreateLeadConversationState({
            leadId,
            status: "resolved",
            conversationId: fallbackConversation.id,
            conversationStatus: fallbackConversation.status || null,
            isHumanActive: fallbackConversation.is_human_active ?? null,
            lastMessageAt: fallbackConversation.last_message_at || null,
          });

          setAppointmentCreateForm((prev) => {
            if (prev.leadId !== leadId) return prev;
            return {
              ...prev,
              conversationId: fallbackConversation.id,
            };
          });

          setLeadOptions((prev) =>
            prev.map((lead) =>
              lead.leadId === leadId
                ? {
                    ...lead,
                    conversationId: fallbackConversation.id,
                    conversationStatus: fallbackConversation.status || lead.conversationStatus,
                    isHumanActive:
                      fallbackConversation.is_human_active ?? lead.isHumanActive ?? null,
                    lastMessageAt:
                      fallbackConversation.last_message_at || lead.lastMessageAt || null,
                  }
                : lead
            )
          );
          return;
        }

        setCreateLeadConversationState({
          leadId,
          status: "not_found",
          conversationId: null,
          conversationStatus: null,
          isHumanActive: null,
          lastMessageAt: null,
        });
        setAppointmentCreateForm((prev) => {
          if (prev.leadId !== leadId) return prev;
          return {
            ...prev,
            conversationId: "",
          };
        });
      } catch (error: unknown) {
        console.error("[SchedulePage] create appointment conversation sync error:", error);
        setAppointmentCreateErrorText(
          getErrorMessage(error, "Não consegui puxar a conversa mais recente desse lead.")
        );
        setCreateLeadConversationState({
          leadId,
          status: "not_found",
          conversationId: null,
          conversationStatus: null,
          isHumanActive: null,
          lastMessageAt: null,
        });
      }
    },
    [fetchLatestConversationForLead, leadOptions]
  );

  useEffect(() => {
    if (!createAppointmentOpen) return;

    const leadId = appointmentCreateForm.leadId;

    if (!leadId) {
      setLeadCommercialOpportunityOptions([]);
      setCreateLeadConversationState({
        leadId: null,
        status: "idle",
        conversationId: null,
        conversationStatus: null,
        isHumanActive: null,
        lastMessageAt: null,
      });
      return;
    }

    if (createLeadConversationState.leadId === leadId) {
      return;
    }

    void syncCreateConversationPreview(leadId, selectedLeadOption);
    void loadLeadCommercialOpportunityOptions(leadId);
  }, [
    createAppointmentOpen,
    appointmentCreateForm.leadId,
    createLeadConversationState.leadId,
    loadLeadCommercialOpportunityOptions,
    selectedLeadOption,
    syncCreateConversationPreview,
  ]);

  useEffect(() => {
    const recovery = appointmentCreateRecoveryRecordRef.current;
    const leadId = recovery?.draft.leadId || "";
    if (!createAppointmentOpen || !recovery || !leadId) return;
    if (appointmentCreateRecoveryOptionsLoadedRef.current === recovery.operationKey) return;

    appointmentCreateRecoveryOptionsLoadedRef.current = recovery.operationKey;
    void loadLeadCommercialOpportunityOptions(leadId);
  }, [
    createAppointmentOpen,
    loadLeadCommercialOpportunityOptions,
  ]);

  function openCreateBlockPanel() {
    setCreateBlockOpen(true);
    setBlockErrorText(null);
    setBlockForm(createDefaultBlockForm(selectedDateKey, scheduleTimezoneName));
  }

  function closeCreateBlockPanel() {
    setCreateBlockOpen(false);
    setBlockErrorText(null);
    setSavingBlock(false);
    setBlockForm(createDefaultBlockForm(selectedDateKey, scheduleTimezoneName));
  }

  async function openCreateAppointmentPanel() {
    setAppointmentCreateStorageWarning(null);
    const session = await readCurrentAppointmentCreateSession();
    if (!session) {
      setAppointmentCreateErrorText(APPOINTMENT_CREATE_AUTH_UNAVAILABLE_MESSAGE);
      return;
    }
    if (
      !appointmentCreateRecoveryRecordRef.current &&
      session.userId &&
      organizationId &&
      activeStoreId
    ) {
      const recovery = readAppointmentCreateRecoveries(
        getAppointmentCreateSessionStorage(),
        {
          userId: session.userId,
          organizationId,
          storeId: activeStoreId,
        },
      )[0];
      if (recovery && isCurrentAppointmentCreateRecoveryScope(
        recovery,
        { userId: session.userId, organizationId, storeId: activeStoreId },
        appointmentCreateSessionFenceRef.current,
        session.fence,
      )) {
        appointmentCreateOperationRef.current = {
          fingerprint: recovery.fingerprint,
          key: recovery.operationKey,
        };
        appointmentCreateRecoveryDraftRef.current = recovery.draft;
        appointmentCreateRecoveryRecordRef.current = recovery;
        appointmentCreateRecoveryOptionsLoadedRef.current = null;
        setCreateLeadConversationState({
          leadId: recovery.draft.leadId || null,
          status: recovery.draft.conversationId ? "resolved" : "not_found",
          conversationId: recovery.draft.conversationId || null,
          conversationStatus: null,
          isHumanActive: null,
          lastMessageAt: null,
        });
      }
    }
    customerLocationRequestIdRef.current += 1;
    appointmentAddressSourceRef.current = "empty";
    setAppointmentCustomerLocationHint(null);
    setCreateAppointmentOpen(true);
    appointmentCreateDialogGenerationRef.current += 1;
    const recoveredDraft = appointmentCreateRecoveryDraftRef.current;
    setAppointmentCreateErrorText(
      recoveredDraft
        ? "Existe uma tentativa de agendamento pendente. Revise os dados e clique em Salvar para consultar o mesmo resultado com segurança."
        : null,
    );
    setAppointmentCreateRecoveryState(
      appointmentCreateRecoveryRecordRef.current?.state || null,
    );
    if (!recoveredDraft) {
      setCreateLeadConversationState({
        leadId: null,
        status: "idle",
        conversationId: null,
        conversationStatus: null,
        isHumanActive: null,
        lastMessageAt: null,
      });
    }
    setAppointmentCreateForm(
      recoveredDraft || createDefaultAppointmentCreateForm(selectedDateKey, scheduleTimezoneName),
    );
  }

  function closeCreateAppointmentPanel() {
    customerLocationRequestIdRef.current += 1;
    appointmentAddressSourceRef.current = "empty";
    setAppointmentCustomerLocationHint(null);
    setCreateAppointmentOpen(false);
    appointmentCreateDialogGenerationRef.current += 1;
    setAppointmentCreateErrorText(null);
    setSavingAppointmentCreate(false);
    appointmentCreateInFlightRef.current = false;
    setCreateLeadConversationState({
      leadId: null,
      status: "idle",
      conversationId: null,
      conversationStatus: null,
      isHumanActive: null,
      lastMessageAt: null,
    });
    setAppointmentCreateForm(
      appointmentCreateRecoveryDraftRef.current ||
        createDefaultAppointmentCreateForm(selectedDateKey, scheduleTimezoneName),
    );
  }

  async function discardAppointmentCreateRecovery() {
    if (!organizationId || !activeStoreId) {
      setAppointmentCreateErrorText("Contexto da loja não encontrado.");
      return;
    }
    const session = await readCurrentAppointmentCreateSession();
    if (!session) {
      setAppointmentCreateErrorText(APPOINTMENT_CREATE_AUTH_UNAVAILABLE_MESSAGE);
      return;
    }
    const record = appointmentCreateRecoveryRecordRef.current;
    const userId = session.userId;
    if (
      record &&
      isCurrentAppointmentCreateRecoveryScope(
        record,
        { userId, organizationId, storeId: activeStoreId },
        appointmentCreateSessionFenceRef.current,
        session.fence,
      )
    ) {
      removeAppointmentCreateRecovery(
        getAppointmentCreateSessionStorage(),
        { userId, organizationId, storeId: activeStoreId },
        record.operationKey,
      );
    }
    appointmentCreateOperationRef.current = null;
    appointmentCreateRecoveryDraftRef.current = null;
    appointmentCreateRecoveryRecordRef.current = null;
    appointmentCreateRecoveryOptionsLoadedRef.current = null;
    setAppointmentCreateRecoveryState(null);
    setAppointmentCreateErrorText(null);
    setAppointmentCreateForm(createDefaultAppointmentCreateForm(selectedDateKey, scheduleTimezoneName));
  }

  async function handleAppointmentLeadChange(nextLeadId: string) {
    const matchedLead = leadOptions.find((lead) => lead.leadId === nextLeadId) || null;

    setAppointmentCreateErrorText(null);
    const customerLocationContextId =
      ++customerLocationRequestIdRef.current;
    setAppointmentCustomerLocationHint(null);
    appointmentAddressSourceRef.current = "empty";

    setAppointmentCreateForm((prev) => ({
      ...prev,
      leadId: nextLeadId,
      conversationId: matchedLead?.conversationId || "",
      commercialOpportunityId: "",
      addressText: "",
      customerName: matchedLead?.leadName || prev.customerName,
      customerPhone: matchedLead?.leadPhone
        ? applyPhoneMask(matchedLead.leadPhone)
        : prev.customerPhone,
    }));

    await syncCreateConversationPreview(nextLeadId, matchedLead);
    await loadLeadCommercialOpportunityOptions(nextLeadId);

    if (
      customerLocationContextId !== customerLocationRequestIdRef.current
    ) {
      return;
    }

    if (
      nextLeadId &&
      appointmentCreateForm.appointmentType !== "technical_visit"
    ) {
      await loadAppointmentCustomerLocation({
        leadId: nextLeadId,
      });
    }
  }

  async function maybeProjectAppointmentToTechnicalVisitStage(args: {
    appointmentId: string;
    appointmentType: string;
    appointmentStatus: string;
    commercialOpportunityId: string | null;
  }) {
    if (
      !organizationId ||
      !activeStoreId ||
      !shouldAttemptTechnicalVisitStageProjection({
        appointmentType: args.appointmentType,
        appointmentStatus: args.appointmentStatus,
        commercialOpportunityId: args.commercialOpportunityId,
      })
    ) {
      return null;
    }

    try {
      await projectTechnicalVisitStageByUser({
        supabase,
        organizationId,
        storeId: activeStoreId,
        commercialOpportunityId: args.commercialOpportunityId!,
        appointmentId: args.appointmentId,
        source: "schedule_page",
      });
      return null;
    } catch (error) {
      if (error instanceof TechnicalVisitStageProjectionError) {
        return error.message;
      }

      return "O compromisso foi salvo, mas nao foi possivel sincronizar a opportunity comercial.";
    }
  }

  async function saveAppointmentEdit(
    completionOutcome?: "fully_completed" | "needs_followup"
  ) {
    if (!selectedItem || selectedItem.itemKind !== "appointment" || !editForm) {
      return;
    }

    if (!organizationId || !activeStoreId) {
      setSaveErrorText("Contexto da loja não encontrado.");
      return;
    }

    const startIso = storeLocalDateTimeToUtcIso(editForm.scheduledStart, scheduleTimezoneName);
    const endIso = storeLocalDateTimeToUtcIso(editForm.scheduledEnd, scheduleTimezoneName);

    if (!startIso || !endIso) {
      setSaveErrorText("Preencha um período válido.");
      return;
    }

    const originalStartIso = selectedItem.startAt
      ? new Date(selectedItem.startAt).toISOString()
      : null;
    const originalEndIso = selectedItem.endAt
      ? new Date(selectedItem.endAt).toISOString()
      : null;

    const timeChanged =
      originalStartIso !== startIso ||
      originalEndIso !== endIso;

    const nextStatus =
      timeChanged && editForm.status === "scheduled"
        ? "rescheduled"
        : editForm.status;

    const isCompletingNow =
      nextStatus === "completed" && selectedItem.status !== "completed";

    if (isCompletingNow && !completionOutcome) {
      setSaveErrorText(null);
      setCompletionDecisionOpen(true);
      return;
    }

    setSavingEdit(true);
    setSaveErrorText(null);

    try {
      const payload = {
        p_appointment_id: selectedItem.itemId,
        p_organization_id: organizationId,
        p_store_id: activeStoreId,
        p_title: editForm.title,
        p_appointment_type: editForm.appointmentType,
        p_status: nextStatus,
        p_scheduled_start: startIso,
        p_scheduled_end: endIso,
        p_customer_name: editForm.customerName || null,
        p_customer_phone: normalizePhoneForSave(editForm.customerPhone),
        p_address_text: editForm.addressText || null,
        p_notes: editForm.notes || null,
      };

      const rpcName = isCompletingNow
        ? "complete_store_appointment_with_outcome"
        : "update_store_appointment";

      const rpcPayload = isCompletingNow
        ? {
            p_appointment_id: selectedItem.itemId,
            p_organization_id: organizationId,
            p_store_id: activeStoreId,
            p_completion_outcome: completionOutcome,
            p_completion_note: editForm.notes || null,
          }
        : payload;

      const { data, error } = await supabase.rpc(rpcName, rpcPayload);

      if (error) {
        if (
          isCompletingNow &&
          (error.message.includes("complete_store_appointment_with_outcome") ||
            error.message.includes("Could not find the function") ||
            error.message.includes("does not exist"))
        ) {
          setSaveErrorText(
            "Antes de concluir com essa nova regra, rode primeiro o SQL da função de conclusão com decisão final."
          );
        } else {
          setSaveErrorText(error.message);
        }
        setSavingEdit(false);
        return;
      }

      const updatedItem = data
        ? ({
            itemKind: "appointment",
            itemId: data.id,
            organizationId: data.organization_id,
            storeId: data.store_id,
            leadId: data.lead_id,
            conversationId: data.conversation_id,
            commercialOpportunityId: String(data.commercial_opportunity_id || "").trim() || null,
            title: data.title,
            itemType: data.appointment_type,
            status: data.status,
            startAt: data.scheduled_start,
            endAt: data.scheduled_end,
            customerName: data.customer_name,
            customerPhone: data.customer_phone,
            addressText: data.address_text,
            notes: data.notes,
            source: data.source,
            createdByUserId: data.created_by_user_id,
            createdAt: data.created_at,
            updatedAt: data.updated_at,
          } as ScheduleItem)
        : null;

      if (updatedItem) {
        selectedItemRef.current = updatedItem;
        setSelectedItem(updatedItem);
        setEditForm(createAppointmentFormFromItem(updatedItem, scheduleTimezoneName));
      }

      setCompletionDecisionOpen(false);
      setEditMode(false);
      editModeRef.current = false;

      await loadSchedule({ silent: true });
      setSavingEdit(false);
    } catch (error: unknown) {
      setSaveErrorText(getErrorMessage(error, "Erro inesperado ao salvar compromisso."));
      setSavingEdit(false);
    }
  }

  async function saveBlockEdit() {
    if (!selectedItem || selectedItem.itemKind !== "block" || !blockEditForm) {
      return;
    }

    if (!organizationId || !activeStoreId) {
      setSaveErrorText("Contexto da loja não encontrado.");
      return;
    }

    setSavingEdit(true);
    setSaveErrorText(null);

    try {
      const startIso = storeLocalDateTimeToUtcIso(blockEditForm.startAt, scheduleTimezoneName);
      const endIso = storeLocalDateTimeToUtcIso(blockEditForm.endAt, scheduleTimezoneName);

      if (!blockEditForm.title.trim()) {
        setSaveErrorText("Preencha o título do bloqueio.");
        setSavingEdit(false);
        return;
      }

      if (!startIso || !endIso) {
        setSaveErrorText("Preencha um período válido.");
        setSavingEdit(false);
        return;
      }

      const { data, error } = await supabase.rpc("update_store_schedule_block", {
        p_block_id: selectedItem.itemId,
        p_organization_id: organizationId,
        p_store_id: activeStoreId,
        p_title: blockEditForm.title.trim(),
        p_block_type: blockEditForm.blockType,
        p_start_at: startIso,
        p_end_at: endIso,
        p_notes: blockEditForm.notes.trim() || null,
      });

      if (error) {
        setSaveErrorText(error.message);
        setSavingEdit(false);
        return;
      }

      const updatedItem = data
        ? ({
            itemKind: "block",
            itemId: data.id,
            organizationId: data.organization_id,
            storeId: data.store_id,
            leadId: null,
            conversationId: null,
            title: data.title,
            itemType: data.block_type,
            status: "blocked",
            startAt: data.start_at,
            endAt: data.end_at,
            customerName: null,
            customerPhone: null,
            addressText: null,
            notes: data.notes,
            source: data.source,
            createdByUserId: data.created_by_user_id,
            createdAt: data.created_at,
            updatedAt: data.updated_at,
          } as ScheduleItem)
        : null;

      if (updatedItem) {
        selectedItemRef.current = updatedItem;
        setSelectedItem(updatedItem);
        setBlockEditForm(createBlockFormFromItem(updatedItem, scheduleTimezoneName));
      }

      setEditMode(false);
      editModeRef.current = false;

      await loadSchedule({ silent: true });
      setSavingEdit(false);
    } catch (error: unknown) {
      setSaveErrorText(getErrorMessage(error, "Erro inesperado ao salvar bloqueio."));
      setSavingEdit(false);
    }
  }

  async function cancelAppointment() {
    if (!selectedItem || selectedItem.itemKind !== "appointment") return;

    if (!organizationId || !activeStoreId) {
      setSaveErrorText("Contexto da loja não encontrado.");
      return;
    }

    const confirmed = window.confirm(
      "Tem certeza que deseja cancelar este compromisso?"
    );

    if (!confirmed) return;

    setSavingEdit(true);
    setSaveErrorText(null);

    try {
      const { data, error } = await supabase.rpc("cancel_store_appointment", {
        p_appointment_id: selectedItem.itemId,
        p_organization_id: organizationId,
        p_store_id: activeStoreId,
        p_cancel_reason: "Cancelado manualmente pelo assinante na tela da agenda.",
      });

      if (error) {
        setSaveErrorText(error.message);
        setSavingEdit(false);
        return;
      }

      const updatedItem = data
        ? ({
            itemKind: "appointment",
            itemId: data.id,
            organizationId: data.organization_id,
            storeId: data.store_id,
            leadId: data.lead_id,
            conversationId: data.conversation_id,
            title: data.title,
            itemType: data.appointment_type,
            status: data.status,
            startAt: data.scheduled_start,
            endAt: data.scheduled_end,
            customerName: data.customer_name,
            customerPhone: data.customer_phone,
            addressText: data.address_text,
            notes: data.notes,
            source: data.source,
            createdByUserId: data.created_by_user_id,
            createdAt: data.created_at,
            updatedAt: data.updated_at,
          } as ScheduleItem)
        : null;

      if (updatedItem) {
        selectedItemRef.current = updatedItem;
        setSelectedItem(updatedItem);
        setEditForm(createAppointmentFormFromItem(updatedItem, scheduleTimezoneName));
      }

      setEditMode(false);
      editModeRef.current = false;

      await loadSchedule({ silent: true });
      setSavingEdit(false);
    } catch (error: unknown) {
      setSaveErrorText(
        getErrorMessage(error, "Erro inesperado ao cancelar compromisso.")
      );
      setSavingEdit(false);
    }
  }

  async function deleteBlock() {
    if (!selectedItem || selectedItem.itemKind !== "block") return;

    if (!organizationId || !activeStoreId) {
      setSaveErrorText("Contexto da loja não encontrado.");
      return;
    }

    const confirmed = window.confirm(
      "Tem certeza que deseja excluir este bloqueio?"
    );

    if (!confirmed) return;

    setSavingEdit(true);
    setSaveErrorText(null);

    try {
      const { error } = await supabase.rpc("delete_store_schedule_block", {
        p_block_id: selectedItem.itemId,
        p_organization_id: organizationId,
        p_store_id: activeStoreId,
      });

      if (error) {
        setSaveErrorText(error.message);
        setSavingEdit(false);
        return;
      }

      selectedItemRef.current = null;
      setSelectedItem(null);
      setEditMode(false);
      editModeRef.current = false;
      setEditForm(null);
      setBlockEditForm(null);
      setSaveErrorText(null);

      await loadSchedule({ silent: true });
      setSavingEdit(false);
    } catch (error: unknown) {
      setSaveErrorText(getErrorMessage(error, "Erro inesperado ao excluir bloqueio."));
      setSavingEdit(false);
    }
  }

  async function saveNewBlock() {
    if (!organizationId || !activeStoreId) {
      setBlockErrorText("Contexto da loja não encontrado.");
      return;
    }

    setSavingBlock(true);
    setBlockErrorText(null);

    try {
      const startIso = storeLocalDateTimeToUtcIso(blockForm.startAt, scheduleTimezoneName);
      const endIso = storeLocalDateTimeToUtcIso(blockForm.endAt, scheduleTimezoneName);

      if (!blockForm.title.trim()) {
        setBlockErrorText("Preencha o título do bloqueio.");
        setSavingBlock(false);
        return;
      }

      if (!startIso || !endIso) {
        setBlockErrorText("Preencha um período válido.");
        setSavingBlock(false);
        return;
      }

      const { error } = await supabase.rpc("create_store_schedule_block_allow_existing_appointments", {
        p_organization_id: organizationId,
        p_store_id: activeStoreId,
        p_title: blockForm.title.trim(),
        p_block_type: blockForm.blockType,
        p_start_at: startIso,
        p_end_at: endIso,
        p_notes: blockForm.notes.trim() || null,
        p_source: "panel",
        p_created_by_user_id: null,
      });

      if (error) {
        setBlockErrorText(error.message);
        setSavingBlock(false);
        return;
      }

      closeCreateBlockPanel();
      await loadSchedule({ silent: true });
      setSavingBlock(false);
    } catch (error: unknown) {
      setBlockErrorText(getErrorMessage(error, "Erro inesperado ao criar bloqueio."));
      setSavingBlock(false);
    }
  }

  async function saveNewAppointment() {
    if (appointmentCreateInFlightRef.current) return;

    if (!organizationId || !activeStoreId) {
      setAppointmentCreateErrorText("Contexto da loja não encontrado.");
      return;
    }

    appointmentCreateInFlightRef.current = true;
    setSavingAppointmentCreate(true);
    setAppointmentCreateErrorText(null);
    setAppointmentCreateStorageWarning(null);

    let activeRequest: AppointmentCreateRequest | null = null;
    let activeSessionFence: AppointmentCreateSessionFence | null =
      captureAppointmentCreateSessionFence(appointmentCreateSessionFenceRef.current);
    let activeRecoveryRecord: PersistedAppointmentCreateOperation | null = null;
    const isActiveRequestCurrent = () => Boolean(
      activeRequest &&
      activeSessionFence &&
      isCurrentAppointmentCreateRequestAtSession(
        activeRequest,
        appointmentCreateAttemptIdRef.current,
        appointmentCreateDialogGenerationRef.current,
        appointmentCreateSessionFenceRef.current,
        activeSessionFence,
      )
    );
    const isActiveFlowCurrent = () =>
      activeRequest
        ? isActiveRequestCurrent()
        : !activeSessionFence || isCurrentAppointmentCreateSessionFence(
            appointmentCreateSessionFenceRef.current,
            activeSessionFence,
          );

    try {
      const initialSession = await readCurrentAppointmentCreateSession();
      if (!initialSession) {
        setAppointmentCreateErrorText(APPOINTMENT_CREATE_AUTH_UNAVAILABLE_MESSAGE);
        setSavingAppointmentCreate(false);
        return;
      }
      activeSessionFence = initialSession.fence;
      const userId = initialSession.userId;

      const startIso = storeLocalDateTimeToUtcIso(appointmentCreateForm.scheduledStart, scheduleTimezoneName);
      const endIso = storeLocalDateTimeToUtcIso(appointmentCreateForm.scheduledEnd, scheduleTimezoneName);

      if (!appointmentCreateForm.title.trim()) {
        setAppointmentCreateErrorText("Preencha o título do compromisso.");
        setSavingAppointmentCreate(false);
        return;
      }

      if (!startIso || !endIso) {
        setAppointmentCreateErrorText("Preencha um período válido.");
        setSavingAppointmentCreate(false);
        return;
      }

      if (
        appointmentCreateForm.appointmentType === "technical_visit" &&
        appointmentCreateForm.leadId &&
        loadingLeadCommercialOpportunityOptions
      ) {
        setAppointmentCreateErrorText(
          "Aguarde o carregamento das opportunities comerciais deste lead antes de salvar."
        );
        setSavingAppointmentCreate(false);
        return;
      }

      let resolvedConversationId =
        effectiveCreateConversationId || null;

      if (appointmentCreateForm.leadId && !resolvedConversationId) {
        const { data: fallbackConversation, error: fallbackConversationError } = await supabase
          .from("conversations")
          .select("id, status, is_human_active, last_message_at")
          .eq("organization_id", organizationId)
          .eq("lead_id", appointmentCreateForm.leadId)
          .order("last_message_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (fallbackConversationError) {
          setAppointmentCreateErrorText(fallbackConversationError.message);
          setSavingAppointmentCreate(false);
          return;
        }

        resolvedConversationId = fallbackConversation?.id || null;
      }

      const afterConversationSession = await readCurrentAppointmentCreateSession();
      if (!afterConversationSession || afterConversationSession.userId !== userId) {
        setAppointmentCreateErrorText(APPOINTMENT_CREATE_AUTH_UNAVAILABLE_MESSAGE);
        setSavingAppointmentCreate(false);
        return;
      }
      activeSessionFence = afterConversationSession.fence;

      const commercialOpportunityResolution =
        resolveCommercialOpportunityIdForAppointmentCreate({
          appointmentType: appointmentCreateForm.appointmentType,
          selectedCommercialOpportunityId:
            appointmentCreateForm.commercialOpportunityId,
          availableCommercialOpportunities: compatibleCommercialOpportunities,
        });

      if (!commercialOpportunityResolution.ok) {
        setAppointmentCreateErrorText(
          commercialOpportunityResolution.errorMessage
        );
        setSavingAppointmentCreate(false);
        return;
      }

      const commercialOpportunityId =
        commercialOpportunityResolution.commercialOpportunityId;

      const operationFingerprint = JSON.stringify({
        organizationId,
        storeId: activeStoreId,
        leadId: appointmentCreateForm.leadId || null,
        conversationId: resolvedConversationId,
        title: appointmentCreateForm.title.trim(),
        appointmentType: appointmentCreateForm.appointmentType,
        status: appointmentCreateForm.status,
        scheduledStart: startIso,
        scheduledEnd: endIso,
        customerName: appointmentCreateForm.customerName.trim() || null,
        customerPhone: normalizePhoneForSave(appointmentCreateForm.customerPhone) || null,
        addressText: appointmentCreateForm.addressText.trim() || null,
        notes: appointmentCreateForm.notes.trim() || null,
        commercialOpportunityId,
      });
      appointmentCreateOperationRef.current = retainAppointmentCreateOperation(
        appointmentCreateOperationRef.current,
        operationFingerprint,
        createAppointmentOperationKey,
      );
      const operationKey = appointmentCreateOperationRef.current?.key;
      if (!operationKey) {
        throw new Error("APPOINTMENT_OPERATION_KEY_UNAVAILABLE");
      }

      if (
        appointmentCreateUserIdRef.current &&
        appointmentCreateUserIdRef.current !== userId
      ) {
        invalidateAppointmentCreateUserState(userId);
        return;
      }
      appointmentCreateUserIdRef.current = userId;

      const appointmentCreateStorage = getAppointmentCreateSessionStorage();
      const storageStatus = inspectAppointmentCreateStorage(
        appointmentCreateStorage,
        { userId, organizationId, storeId: activeStoreId },
      );
      if (storageStatus !== "available") {
        setAppointmentCreateStorageWarning(APPOINTMENT_CREATE_STORAGE_UNAVAILABLE_MESSAGE);
        setAppointmentCreateErrorText(APPOINTMENT_CREATE_STORAGE_UNAVAILABLE_MESSAGE);
        setSavingAppointmentCreate(false);
        return;
      }

      const recoveryDraft: AppointmentCreateDraft = {
        title: appointmentCreateForm.title.trim(),
        appointmentType: appointmentCreateForm.appointmentType,
        status: appointmentCreateForm.status,
        scheduledStart: appointmentCreateForm.scheduledStart,
        scheduledEnd: appointmentCreateForm.scheduledEnd,
        customerName: appointmentCreateForm.customerName.trim(),
        customerPhone: normalizePhoneForSave(appointmentCreateForm.customerPhone) || "",
        addressText: appointmentCreateForm.addressText.trim(),
        notes: appointmentCreateForm.notes.trim(),
        leadId: appointmentCreateForm.leadId,
        conversationId: resolvedConversationId || "",
        commercialOpportunityId: commercialOpportunityId || "",
      };
      const existingRecovery = appointmentCreateRecoveryRecordRef.current;
      const recoveryRecord: PersistedAppointmentCreateOperation = {
        version: 1,
        operationKey,
        fingerprint: operationFingerprint,
        organizationId,
        storeId: activeStoreId,
        userId,
        createdAt:
          existingRecovery?.operationKey === operationKey
            ? existingRecovery.createdAt
            : Date.now(),
        expiresAt: Date.now() + APPOINTMENT_CREATE_RECOVERY_TTL_MS,
        state: "pending",
        draft: recoveryDraft,
      };
      activeRecoveryRecord = recoveryRecord;
      if (!persistAppointmentCreateRecovery(appointmentCreateStorage, recoveryRecord)) {
        setAppointmentCreateStorageWarning(APPOINTMENT_CREATE_STORAGE_UNAVAILABLE_MESSAGE);
        setAppointmentCreateErrorText(APPOINTMENT_CREATE_STORAGE_UNAVAILABLE_MESSAGE);
        setSavingAppointmentCreate(false);
        return;
      }
      appointmentCreateRecoveryDraftRef.current = recoveryDraft;
      appointmentCreateRecoveryRecordRef.current = recoveryRecord;
      setAppointmentCreateRecoveryState("pending");

      const sendSession = await readCurrentAppointmentCreateSession();
      if (!sendSession || sendSession.userId !== userId) {
        setAppointmentCreateErrorText(APPOINTMENT_CREATE_AUTH_UNAVAILABLE_MESSAGE);
        setSavingAppointmentCreate(false);
        return;
      }
      const sendSessionFence = sendSession.fence;
      activeSessionFence = sendSessionFence;

      const request: AppointmentCreateRequest = {
        attemptId: ++appointmentCreateAttemptIdRef.current,
        dialogGeneration: appointmentCreateDialogGenerationRef.current,
        fingerprint: operationFingerprint,
        operationKey,
        userId,
        sessionGeneration: appointmentCreateSessionFenceRef.current.generation,
      };
      activeRequest = request;
      appointmentCreateActiveRequestRef.current = request;

      const isCurrentRequest = () =>
        isCurrentAppointmentCreateRequestAtSession(
          request,
          appointmentCreateAttemptIdRef.current,
          appointmentCreateDialogGenerationRef.current,
          appointmentCreateSessionFenceRef.current,
          sendSessionFence,
        );
      const markRecovery = (state: AppointmentCreateRecoveryState) => {
        const nextRecord: PersistedAppointmentCreateOperation = {
          ...recoveryRecord,
          state,
          expiresAt: Date.now() + APPOINTMENT_CREATE_RECOVERY_TTL_MS,
        };
        const persisted = persistAppointmentCreateRecovery(getAppointmentCreateSessionStorage(), nextRecord);
        if (!isCurrentRequest()) return persisted;
        appointmentCreateRecoveryRecordRef.current = nextRecord;
        appointmentCreateOperationRef.current = {
          fingerprint: request.fingerprint,
          key: request.operationKey,
        };
        appointmentCreateRecoveryDraftRef.current = recoveryDraft;
        setAppointmentCreateRecoveryState(state);
        if (!persisted) setAppointmentCreateStorageWarning(APPOINTMENT_CREATE_STORAGE_UNAVAILABLE_MESSAGE);
        return persisted;
      };
      const clearRecovery = () => {
        if (request.userId !== appointmentCreateUserIdRef.current) return;
        if (
          request.sessionGeneration !== appointmentCreateSessionFenceRef.current.generation ||
          appointmentCreateSessionFenceRef.current.organizationId !== organizationId ||
          appointmentCreateSessionFenceRef.current.storeId !== activeStoreId
        ) return;
        if (shouldPreserveActiveAppointmentCreateRecovery(request, appointmentCreateActiveRequestRef.current)) {
          return;
        }
        removeAppointmentCreateRecovery(
          getAppointmentCreateSessionStorage(),
          { userId, organizationId, storeId: activeStoreId },
          operationKey,
        );
        if (
          appointmentCreateRecoveryRecordRef.current?.operationKey === operationKey &&
          appointmentCreateRecoveryRecordRef.current.fingerprint === request.fingerprint
        ) {
          appointmentCreateOperationRef.current = null;
          appointmentCreateRecoveryDraftRef.current = null;
          appointmentCreateRecoveryRecordRef.current = null;
          appointmentCreateRecoveryOptionsLoadedRef.current = null;
          setAppointmentCreateRecoveryState(null);
        }
      };

      if (!isCurrentRequest()) {
        setAppointmentCreateErrorText(APPOINTMENT_CREATE_AUTH_UNAVAILABLE_MESSAGE);
        setSavingAppointmentCreate(false);
        return;
      }

      let data: { id?: string } | null = null;
      let error: { message: string; code?: string; status?: number } | null = null;

      if (appointmentCreateForm.appointmentType === "technical_visit") {
        const response = await fetch("/api/schedule/technical-visit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            leadId: appointmentCreateForm.leadId || null,
            conversationId: resolvedConversationId,
            title: appointmentCreateForm.title.trim(),
            status: appointmentCreateForm.status,
            scheduledStart: startIso,
            scheduledEnd: endIso,
            customerName: appointmentCreateForm.customerName.trim() || null,
            customerPhone: normalizePhoneForSave(appointmentCreateForm.customerPhone),
            addressText: appointmentCreateForm.addressText.trim() || null,
            notes: appointmentCreateForm.notes.trim() || null,
            commercialOpportunityId,
            operationKey,
          }),
        });
        const body = (await response.json().catch(() => null)) as {
          ok?: boolean;
          data?: unknown;
          message?: string;
          error?: string;
        } | null;
        if (!response.ok || body?.ok !== true) {
          error = {
            message:
              body?.message ||
              body?.error ||
              "Não foi possível criar a visita técnica.",
          };
          error.status = response.status;
        } else {
          data = (body.data as { id?: string } | undefined) || null;
        }
      } else {
        const result = await supabase.rpc("create_common_appointment_by_user", {
          p_organization_id: organizationId,
          p_store_id: activeStoreId,
          p_lead_id: appointmentCreateForm.leadId || null,
          p_conversation_id: resolvedConversationId,
          p_title: appointmentCreateForm.title.trim(),
          p_appointment_type: appointmentCreateForm.appointmentType,
          p_status: appointmentCreateForm.status,
          p_scheduled_start: startIso,
          p_scheduled_end: endIso,
          p_customer_name: appointmentCreateForm.customerName.trim() || null,
          p_customer_phone: normalizePhoneForSave(appointmentCreateForm.customerPhone),
          p_address_text: appointmentCreateForm.addressText.trim() || null,
          p_notes: appointmentCreateForm.notes.trim() || null,
          p_commercial_opportunity_id: commercialOpportunityId,
          p_operation_key: operationKey,
        });
        data = result.data;
        error = result.error;
      }

      if (error) {
        const unknown = isUnknownAppointmentCreateFailure(error);
        if (!isCurrentRequest()) return;
        if (unknown) {
          markRecovery("uncertain");
          setAppointmentCreateErrorText(UNKNOWN_APPOINTMENT_CREATE_MESSAGE);
        } else {
          clearRecovery();
          setAppointmentCreateErrorText(error.message);
        }
        setSavingAppointmentCreate(false);
        return;
      }

      if (!isCurrentRequest()) {
        return;
      }

      const createdAppointmentId = String(data?.id || "").trim() || null;
      const projectionWarning =
        createdAppointmentId && commercialOpportunityId
          ? await maybeProjectAppointmentToTechnicalVisitStage({
              appointmentId: createdAppointmentId,
              appointmentType: appointmentCreateForm.appointmentType,
              appointmentStatus: appointmentCreateForm.status,
              commercialOpportunityId,
            })
          : null;

      if (!isCurrentRequest()) {
        return;
      }

      await loadSchedule({ silent: true });
      if (
        !isCurrentAppointmentCreateSessionFence(
          appointmentCreateSessionFenceRef.current,
          sendSessionFence,
        ) ||
        !isSameAppointmentCreateRequest(activeRequest, appointmentCreateActiveRequestRef.current)
      ) return;
      clearRecovery();
      closeCreateAppointmentPanel();
      setErrorText(projectionWarning);
      setSavingAppointmentCreate(false);
    } catch (error: unknown) {
      if (!isActiveFlowCurrent()) {
        // A stale flow keeps the already-persisted evidence untouched. It
        // cannot classify, rewrite or resurrect recovery for a newer session.
        return;
      }
      if (activeRecoveryRecord && isUnknownAppointmentCreateFailure(error)) {
        const nextRecord = {
          ...activeRecoveryRecord,
          state: "uncertain",
          expiresAt: Date.now() + APPOINTMENT_CREATE_RECOVERY_TTL_MS,
        } satisfies PersistedAppointmentCreateOperation;
        persistAppointmentCreateRecovery(getAppointmentCreateSessionStorage(), nextRecord);
        if (isActiveRequestCurrent()) {
          appointmentCreateOperationRef.current = {
            fingerprint: activeRequest!.fingerprint,
            key: activeRequest!.operationKey,
          };
          appointmentCreateRecoveryDraftRef.current = activeRecoveryRecord.draft;
          appointmentCreateRecoveryRecordRef.current = nextRecord;
        }
        setAppointmentCreateRecoveryState("uncertain");
      } else if (activeRecoveryRecord) {
        removeAppointmentCreateRecovery(
          getAppointmentCreateSessionStorage(),
          {
            userId: activeRecoveryRecord.userId,
            organizationId: activeRecoveryRecord.organizationId,
            storeId: activeRecoveryRecord.storeId,
          },
          activeRecoveryRecord.operationKey,
        );
        appointmentCreateOperationRef.current = null;
        appointmentCreateRecoveryDraftRef.current = null;
        appointmentCreateRecoveryRecordRef.current = null;
        appointmentCreateRecoveryOptionsLoadedRef.current = null;
        setAppointmentCreateRecoveryState(null);
      }
      setAppointmentCreateErrorText(
        isUnknownAppointmentCreateFailure(error)
          ? UNKNOWN_APPOINTMENT_CREATE_MESSAGE
          : getErrorMessage(error, "Erro inesperado ao criar compromisso.")
      );
      setSavingAppointmentCreate(false);
    }
    finally {
      if (
        !activeRequest ||
        isActiveFlowCurrent()
      ) {
        appointmentCreateInFlightRef.current = false;
      }
      if (
        isActiveFlowCurrent() &&
        isSameAppointmentCreateRequest(activeRequest, appointmentCreateActiveRequestRef.current)
      ) {
        appointmentCreateActiveRequestRef.current = null;
      }
    }
  }

  async function toggleScheduleFullscreen() {
    const element = scheduleFullscreenRef.current;

    if (!element || typeof document === "undefined") return;

    try {
      setErrorText(null);

      if (document.fullscreenElement === element) {
        await document.exitFullscreen();
        return;
      }

      await element.requestFullscreen();
    } catch (error: unknown) {
      setErrorText(
        getErrorMessage(error, "Não foi possível alterar o modo expandido.")
      );
    }
  }

  return (
    <div data-zion-agenda-premium="true"
      ref={scheduleFullscreenRef}
      className={
        isExpanded
          ? "h-screen w-screen overflow-hidden bg-zion-canvas text-sm"
          : "h-full w-full overflow-hidden bg-zion-canvas text-sm"
      }
    >
      <style>{"\n/* ZION Agenda Executive - route-scoped visual system */\n\n[data-zion-agenda-premium] {\n  --agenda-navy: #061632;\n  --agenda-blue: #174c85;\n  --agenda-ink: #101d38;\n  --agenda-line: #dce5f1;\n  --agenda-shadow: 0 5px 18px rgba(22,42,75,.065);\n  --agenda-gradient:\n    linear-gradient(90deg,#061632 0%,#0b315d 50%,#174c85 100%);\n  background:\n    linear-gradient(145deg,#f7f9fd 0%,#edf2fa 100%);\n  color: var(--agenda-ink);\n}\n\n/* Toolbar and legend */\n[data-zion-agenda-premium] [data-agenda-part=\"controls\"] {\n  background: transparent;\n  border-bottom: 0;\n  padding: 12px 14px 8px;\n}\n\n[data-zion-agenda-premium] [data-agenda-part=\"toolbar\"] {\n  background: transparent;\n  border: 0;\n  padding: 0 0 10px;\n}\n\n[data-zion-agenda-premium] [data-agenda-part=\"toolbar\"] button {\n  border-radius: 10px;\n  box-shadow: 0 2px 5px rgba(15,35,65,.07);\n  transition:\n    box-shadow .15s ease,\n    filter .15s ease,\n    background-color .15s ease;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-part=\"toolbar\"] button:not(:disabled):hover {\n  box-shadow: 0 4px 9px rgba(15,35,65,.13);\n}\n\n[data-zion-agenda-premium]\n[data-agenda-part=\"toolbar\"] button[class*=\"linear-gradient\"] {\n  box-shadow:\n    0 3px 8px rgba(8,30,65,.18),\n    inset 0 1px 0 rgba(255,255,255,.14);\n}\n\n[data-zion-agenda-premium] [data-agenda-part=\"legend\"] {\n  border: 1px solid var(--agenda-line);\n  border-radius: 11px;\n  background: rgba(255,255,255,.85);\n  padding: 9px 12px;\n  box-shadow: var(--agenda-shadow);\n}\n\n/* Calendar surface */\n[data-zion-agenda-premium] [data-agenda-part=\"calendar\"] {\n  margin: 4px 14px 14px;\n  border: 1px solid #d4dfed;\n  border-radius: 15px;\n  background: #fff;\n  box-shadow:\n    0 6px 24px rgba(15,35,65,.075),\n    0 1px 2px rgba(15,35,65,.04);\n  min-width: 0;\n  overflow: hidden;\n}\n\n[data-zion-agenda-premium] [data-agenda-part=\"timeline-header\"],\n[data-zion-agenda-premium] [data-agenda-part=\"month-header\"] {\n  background:\n    linear-gradient(180deg,#f3f6fc,#eaf0f9);\n  border-bottom-color: #d4dfed;\n}\n\n[data-zion-agenda-premium] [data-agenda-part=\"day-header\"] {\n  text-align: center;\n  min-width: 0;\n  border-right-color: #dce5f1;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-part=\"day-header\"] > div:first-child {\n  font-size: 12px;\n  font-weight: 700;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-part=\"day-header\"] > div:nth-child(2) {\n  justify-content: center;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-part=\"day-header\"][data-agenda-today=\"true\"] {\n  background: var(--agenda-gradient);\n  color: #fff;\n  border-radius: 11px;\n  box-shadow: inset 0 1px 0 rgba(255,255,255,.16);\n}\n\n[data-zion-agenda-premium]\n[data-agenda-part=\"day-header\"][data-agenda-today=\"true\"] span,\n[data-zion-agenda-premium]\n[data-agenda-part=\"day-header\"][data-agenda-today=\"true\"] > div {\n  color: #fff;\n  background-color: transparent;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-part=\"day-header\"]:not([data-agenda-today=\"true\"]):hover {\n  background: #e3edfb;\n}\n\n/* Timeline lines: preserve exact time positions. */\n[data-zion-agenda-premium]\n[data-agenda-part=\"calendar\"] [class*=\"border-dashed\"][class*=\"pointer-events-none\"] {\n  border-color: #edf1f7;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-part=\"calendar\"] [class*=\"border-t\"][class*=\"pointer-events-none\"]:not([class*=\"border-dashed\"]):not([class*=\"border-sky\"]) {\n  border-color: #dde6f2;\n}\n\n/* Retain semantic backgrounds and status indicators. */\n[data-zion-agenda-premium] [data-agenda-part=\"event\"] {\n  border-radius: 10px;\n  box-shadow: 0 2px 5px rgba(15,35,65,.09);\n  border-inline-start-width: 4px;\n  transition: box-shadow .15s ease, filter .15s ease;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-part=\"event\"]:hover {\n  box-shadow: 0 4px 12px rgba(15,35,65,.16);\n}\n\n/* Existing up/down controls and their counters remain intact. */\n[data-zion-agenda-premium] [data-agenda-part=\"timeline-arrows\"] button {\n  border-radius: 11px;\n  background: #fbfdff;\n  box-shadow: 0 3px 10px rgba(15,35,65,.12);\n}\n\n/* Dialogs: details, creation and editing. */\n[data-zion-agenda-premium] [data-agenda-dialog] {\n  background:\n    linear-gradient(160deg,#ffffff 35%,#f8faff 100%);\n  border: 1px solid #dce5f1;\n  box-shadow: -12px 0 45px rgba(10,28,58,.15);\n}\n\n[data-zion-agenda-premium]\n[data-agenda-dialog] > div:first-child {\n  background:\n    linear-gradient(110deg,#ffffff,#f4f7fd);\n  border-bottom-color: #dce5f1;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-dialog] input:not([type=\"checkbox\"]):not([type=\"radio\"]),\n[data-zion-agenda-premium]\n[data-agenda-dialog] select,\n[data-zion-agenda-premium]\n[data-agenda-dialog] textarea {\n  border-radius: 9px;\n  border-color: #d8e2f0;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-dialog] input:focus,\n[data-zion-agenda-premium]\n[data-agenda-dialog] select:focus,\n[data-zion-agenda-premium]\n[data-agenda-dialog] textarea:focus {\n  border-color: #528cda;\n  box-shadow: 0 0 0 3px rgba(45,110,205,.10);\n}\n\n[data-zion-agenda-premium]\n[data-agenda-dialog] button[class*=\"linear-gradient\"] {\n  border-radius: 10px;\n  box-shadow: 0 3px 8px rgba(10,32,65,.14);\n}\n\n[data-zion-agenda-premium]\n[data-agenda-part=\"detail-card\"] {\n  background: #fff;\n  border: 0;\n  border-bottom: 1px solid #e2e8f2;\n  border-radius: 8px;\n  box-shadow: none;\n  padding: 11px 4px;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-part=\"detail-card\"] > span:first-child {\n  border: 0;\n  box-shadow: none;\n  background: #edf3fb;\n  color: #174c85;\n}\n\n@media (min-width: 640px) {\n  [data-zion-agenda-premium] [data-agenda-dialog] {\n    margin: 8px;\n    height: calc(100% - 16px);\n    border-radius: 17px;\n  }\n}\n\n@media (max-width: 1450px) {\n  [data-zion-agenda-premium]\n  [data-agenda-part=\"toolbar\"] > div {\n    flex-wrap: wrap;\n  }\n}\n\n@media (max-width: 639px) {\n  [data-zion-agenda-premium] [data-agenda-part=\"controls\"] {\n    padding: 8px;\n  }\n\n  [data-zion-agenda-premium] [data-agenda-part=\"calendar\"] {\n    margin: 3px 8px 8px;\n    border-radius: 11px;\n  }\n}\n\n@media (prefers-reduced-motion: reduce) {\n  [data-zion-agenda-premium] button {\n    transition: none;\n  }\n}\n\n\n/* ZION Agenda R3.3 - clean semantic event presentation */\n\n[data-zion-agenda-premium] [data-agenda-part=\"day-header\"] {\n  font-weight: 600;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-part=\"day-header\"][data-agenda-today=\"true\"] {\n  background-image:\n    linear-gradient(90deg,#061632,#0b315d,#174c85);\n  color: white;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-part=\"day-header\"][data-agenda-today=\"true\"] > div,\n[data-zion-agenda-premium]\n[data-agenda-part=\"day-header\"][data-agenda-today=\"true\"] span {\n  color: white;\n}\n\n/* Semantic palettes are limited to event cards. */\n\n[data-zion-agenda-premium] [data-agenda-part=\"event\"] {\n  --event-surface: #eef1f6;\n  --event-accent: #64748b;\n  --event-ink: #334155;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-event-type=\"technical_visit\"] {\n  --event-surface: #e1ecff;\n  --event-accent: #0563e8;\n  --event-ink: #163b73;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-event-type=\"installation\"] {\n  --event-surface: #e0f4e5;\n  --event-accent: #16a34a;\n  --event-ink: #14532d;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-event-type=\"follow_up\"] {\n  --event-surface: #fff5d6;\n  --event-accent: #eab308;\n  --event-ink: #713f12;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-event-type=\"meeting\"] {\n  --event-surface: #def4fc;\n  --event-accent: #0891b2;\n  --event-ink: #164e63;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-event-type=\"measurement\"] {\n  --event-surface: #f5e9db;\n  --event-accent: #8b5a2b;\n  --event-ink: #633c20;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-event-type=\"maintenance\"] {\n  --event-surface: #ffebdb;\n  --event-accent: #ea580c;\n  --event-ink: #7c2d12;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-event-type=\"post_sale\"] {\n  --event-surface: #fde5e5;\n  --event-accent: #dc2626;\n  --event-ink: #7f1d1d;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-event-type=\"block\"] {\n  --event-surface: #e5e9f0;\n  --event-accent: #475569;\n  --event-ink: #253247;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-part=\"event\"]:not([data-agenda-status=\"cancelled\"]) {\n  background-color: var(--event-surface);\n  color: var(--event-ink);\n  border: 1px solid\n    color-mix(in srgb,var(--event-accent) 22%,white);\n  border-inline-start: 4px solid var(--event-accent);\n  border-radius: 9px;\n  box-shadow: 0 2px 5px rgba(15,35,65,.07);\n}\n\n[data-zion-agenda-premium]\n[data-agenda-part=\"event\"][data-agenda-event-type=\"block\"]:not([data-agenda-status=\"cancelled\"]) {\n  background-image:\n    repeating-linear-gradient(\n      135deg,\n      transparent 0px,\n      transparent 7px,\n      rgba(71,85,105,.045) 7px,\n      rgba(71,85,105,.045) 9px\n    );\n}\n\n[data-zion-agenda-premium]\n[data-agenda-part=\"event\"][data-agenda-status=\"rescheduled\"] {\n  outline: 1px solid #f59e0b;\n  outline-offset: -1px;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-event-icon=\"true\"] {\n  margin-inline-end: 5px;\n  color: var(--event-accent,currentColor);\n}\n\n[data-zion-agenda-premium]\n[data-agenda-status=\"cancelled\"]\n[data-agenda-event-icon=\"true\"] {\n  color: inherit;\n}\n\n/* Compact, readable details drawer. */\n\n[data-zion-agenda-premium]\n[data-agenda-dialog=\"agenda-details-title\"] {\n  background: #fff;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-dialog=\"agenda-details-title\"] h3 {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-dialog=\"agenda-details-title\"]\n[data-agenda-event-icon=\"true\"] {\n  color: #174c85;\n  width: 20px;\n  height: 20px;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-part=\"detail-card\"] {\n  padding: 9px 4px;\n  align-items: center;\n  gap: 10px;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-part=\"detail-card\"] > span:first-child {\n  width: 32px;\n  height: 32px;\n  background: #eef3fa;\n  color: #174c85;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-part=\"detail-card\"] > div > div:first-child {\n  text-transform: none;\n  letter-spacing: normal;\n  font-size: 12px;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-part=\"detail-card\"] > div > div:nth-child(2) {\n  font-size: 13px;\n  line-height: 1.45;\n}\n\n@media (min-width: 640px) {\n  [data-zion-agenda-premium]\n  [data-agenda-part=\"detail-card\"] > div {\n    display: grid;\n    grid-template-columns: minmax(105px,.7fr) minmax(0,1.3fr);\n    align-items: start;\n    gap: 8px;\n  }\n\n  [data-zion-agenda-premium]\n  [data-agenda-part=\"detail-card\"] > div > div {\n    min-width: 0;\n    margin-top: 0;\n    overflow-wrap: anywhere;\n  }\n}\n\n\n/* ZION Agenda R3.4 - balanced calendar view control */\n\n[data-zion-agenda-premium]\n[data-agenda-part=\"toolbar\"]\n[data-agenda-view-switch=\"true\"] {\n  display: grid;\n  grid-template-columns: repeat(3,minmax(0,1fr));\n  align-items: stretch;\n  gap: 3px;\n  width: 214px;\n  max-width: 100%;\n  height: 44px;\n  box-sizing: border-box;\n  padding: 3px;\n  border: 1px solid #d5dfed;\n  border-radius: 11px;\n  background: #eaf0f7;\n  box-shadow: none;\n  flex-shrink: 0;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-part=\"toolbar\"]\n[data-agenda-view-switch=\"true\"] > button {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  width: 100%;\n  height: 100%;\n  min-width: 0;\n  min-height: 0;\n  box-sizing: border-box;\n  padding: 0 4px;\n  border: 0;\n  border-radius: 7px;\n  background: transparent;\n  box-shadow: none;\n  color: #334155;\n  font-size: 12px;\n  font-weight: 600;\n  line-height: 1;\n  white-space: nowrap;\n  transition:\n    background-color .15s ease,\n    color .15s ease;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-part=\"toolbar\"]\n[data-agenda-view-switch=\"true\"]\n> button[data-agenda-view-active=\"false\"]:not(:disabled):hover {\n  background: #dce7f5;\n  color: #073b66;\n  box-shadow: none;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-part=\"toolbar\"]\n[data-agenda-view-switch=\"true\"]\n> button[data-agenda-view-active=\"true\"] {\n  background:\n    linear-gradient(90deg,#061632 0%,#0b315d 50%,#174c85 100%);\n  color: #fff;\n  box-shadow: 0 1px 3px rgba(8,30,65,.17);\n  filter: none;\n}\n\n[data-zion-agenda-premium]\n[data-agenda-part=\"toolbar\"]\n[data-agenda-view-switch=\"true\"] > button:focus-visible {\n  outline: 2px solid #0563e8;\n  outline-offset: -2px;\n}\n\n@media (prefers-reduced-motion: reduce) {\n  [data-zion-agenda-premium]\n  [data-agenda-view-switch=\"true\"] > button {\n    transition: none;\n  }\n}\n"}</style>

      <div className="flex h-full min-h-0 w-full flex-col overflow-hidden">
        <div data-agenda-part="controls" className="shrink-0 border-b border-zion-border bg-zion-surface">
          <div data-agenda-part="toolbar" className="min-w-0 overflow-hidden border-b border-zion-border px-3 py-2.5 sm:px-4">
            <div className="flex w-full min-w-0 flex-wrap items-center gap-2 lg:flex-nowrap lg:gap-1.5 lg:whitespace-nowrap">
              <button
                onClick={(event) => {
                  scheduleDialogOpenerRef.current = event.currentTarget;
                  void openCreateAppointmentPanel();
                }}
                ref={scheduleDialogFallbackRef}
                disabled={storeLoading || !organizationId || !activeStoreId}
                className="min-h-11 shrink-0 rounded-lg bg-[linear-gradient(90deg,#061632_0%,#0B315D_50%,#174C85_100%)] px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
              >
                + Novo compromisso
              </button>

              <button
                onClick={(event) => {
                  scheduleDialogOpenerRef.current = event.currentTarget;
                  openCreateBlockPanel();
                }}
                disabled={storeLoading || !organizationId || !activeStoreId}
                className="min-h-11 shrink-0 rounded-lg bg-[linear-gradient(90deg,#061632_0%,#0B315D_50%,#174C85_100%)] px-3.5 py-2 text-xs font-semibold text-white hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50 shadow-sm"
              >
                Novo bloqueio
              </button>

              <div className="mx-1 hidden h-5 w-px bg-zion-border sm:block" />

              <button
                type="button"
                onClick={goToToday}
                className="min-h-11 shrink-0 rounded-lg bg-zion-surface px-3.5 py-2 text-xs font-semibold text-zion-primary ring-1 ring-zion-border hover:bg-zion-selected"
              >
                Hoje
              </button>

              <button
                type="button"
                onClick={goToPreviousPeriod}
                aria-label="Período anterior"
                title="Período anterior"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-zion-surface text-lg font-semibold text-zion-accent ring-1 ring-zion-border hover:bg-zion-selected lg:h-8 lg:w-8"
              >
                ‹
              </button>

              <button
                type="button"
                onClick={goToNextPeriod}
                aria-label="Próximo período"
                title="Próximo período"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-zion-surface text-lg font-semibold text-zion-accent ring-1 ring-zion-border hover:bg-zion-selected lg:h-8 lg:w-8"
              >
                ›
              </button>

              <div className="order-first w-full min-w-0 break-words text-sm font-bold text-zion-brand sm:text-base lg:order-none lg:ml-1 lg:mr-2 lg:w-auto lg:min-w-[180px]">
                {formatPeriodLabel(viewDate, calendarView)}
              </div>

              <div className="flex w-full min-w-0 flex-wrap items-center gap-2 lg:ml-auto lg:w-auto lg:shrink-0 lg:flex-nowrap lg:gap-1.5">
                <div data-agenda-view-switch="true" className="flex shrink-0 rounded-lg bg-zion-canvas p-0.5 ring-1 ring-zion-border">
                  {(["day", "week", "month"] as CalendarView[]).map((view) => {
                    const label =
                      view === "day" ? "Dia" : view === "week" ? "Semana" : "Mês";

                    return (
                      <button data-agenda-view-active={calendarView === view ? "true" : "false"} aria-pressed={calendarView === view}
                        key={view}
                        type="button"
                        onClick={() => changeCalendarView(view)}
                        className={[
                          "inline-flex min-h-11 items-center justify-center rounded-md px-3.5 py-2 text-xs font-semibold transition",
                          calendarView === view
                            ? "bg-[linear-gradient(90deg,#061632_0%,#0B315D_50%,#174C85_100%)] text-white shadow-sm ring-1 ring-zion-primary"
                            : "text-zion-muted hover:text-zion-primary",
                        ].join(" ")}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>

                {refreshing ? (
                  <div role="status" aria-live="polite" className="sr-only">
                    Atualizando...
                  </div>
                ) : null}

                <button aria-label="Recarregar agenda" title="Recarregar agenda" aria-busy={loading || refreshing}
                  onClick={() => void loadSchedule()}
                  disabled={loading || storeLoading || !organizationId || !activeStoreId}
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-zion-surface shadow-sm ring-1 ring-zion-border transition hover:bg-zion-selected focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zion-accent disabled:cursor-not-allowed disabled:opacity-50 text-zion-accent"
                >
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={"h-5 w-5 " + ((loading || refreshing) ? "motion-safe:animate-spin" : "")} aria-hidden="true" focusable="false"><path d="M20 4v6h-6 M20 10a8 8 0 1 0 0 5" /></svg>
</button>

                <button aria-label={isExpanded ? "Sair do modo expandido" : "Expandir agenda"}
                  type="button"
                  onClick={() => void toggleScheduleFullscreen()}
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-zion-surface shadow-sm ring-1 ring-zion-border transition hover:bg-zion-selected focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zion-accent disabled:cursor-not-allowed disabled:opacity-50 text-zion-brand"
                  aria-pressed={isExpanded}
                  title={isExpanded ? "Sair do modo expandido" : "Expandir agenda"}
                >
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true" focusable="false">{isExpanded ? (<path d="M3 9h6V3M21 9h-6V3M9 21v-6H3M15 21v-6h6M3 3l6 6M21 3l-6 6M3 21l6-6M21 21l-6-6" />) : (<path d="M9 3H3v6M15 3h6v6M3 15v6h6M21 15v6h-6M3 3l6 6M21 3l-6 6M3 21l6-6M21 21l-6-6" />)}</svg>
</button>
              </div>
            </div>
          </div>

          <div data-agenda-part="legend" className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              {SCHEDULE_TYPE_LEGEND.map((entry) => (
                <div key={entry.value} className="flex items-center gap-1.5 text-[11px] font-medium text-zion-brand">
                  <span className={`h-3 w-3 rounded-sm ${entry.dotClass}`} />
                  {entry.label}
                </div>
              ))}
            </div>

            <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1.5 border-l border-zion-border pl-4 text-[11px] text-zion-muted">
              <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-zion-muted">
                Status
              </span>
              <span>
                <span className="font-bold text-emerald-600">✓</span> Concluído
              </span>
              <span>
                <span className="font-bold text-amber-600">↻</span> Remarcado
              </span>
              <span className="font-medium text-slate-600">
                <span className="font-bold">⊘</span> Cancelado
              </span>
              <span className="font-semibold text-red-600">● Crítico/erro</span>
            </div>
          </div>
        </div>

        {errorText ? (
          <div className="mb-2 shrink-0 rounded-xl bg-red-50 p-3 text-red-800 ring-1 ring-red-200">
            {errorText}
          </div>
        ) : null}

        <div data-agenda-part="calendar" className="min-h-0 flex-1 overflow-hidden">
          <div className="flex h-full min-h-0 flex-col overflow-hidden bg-zion-surface">
            {loading || storeLoading ? (
              <div className="flex min-h-0 flex-1 items-center justify-center text-sm text-zion-muted">
                Carregando agenda...
              </div>
            ) : calendarView === "month" ? (
              <div className="flex min-h-0 flex-1 flex-col overflow-auto">
                <div data-agenda-part="month-header" className="sticky top-0 z-20 grid min-w-[770px] grid-cols-7 border-b border-zion-border bg-zion-canvas">
                  {[
                    "Domingo",
                    "Segunda-feira",
                    "Terça-feira",
                    "Quarta-feira",
                    "Quinta-feira",
                    "Sexta-feira",
                    "Sábado",
                  ].map((label) => (
                    <div
                      key={label}
                      className="border-r border-zion-border px-3 py-2.5 text-[11px] font-semibold text-zion-muted last:border-r-0"
                    >
                      {label}
                    </div>
                  ))}
                </div>

                <div className="grid min-h-[780px] min-w-[770px] flex-1 grid-cols-7 grid-rows-6 border-l border-zion-border">
                  {calendarDays.map((date) => {
                    const dayKey = toDateKey(date);
                    const dayItems = itemsByDate[dayKey] || [];
                    const isCurrentMonth =
                      date.getUTCMonth() === viewDate.getUTCMonth() &&
                      date.getUTCFullYear() === viewDate.getUTCFullYear();
                    const isToday = dayKey === storeTodayDateKey(scheduleTimezoneName);
                    const isSelected = dayKey === selectedDateKey;

                    return (
                      <div
                        key={dayKey}
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          setSelectedDateKey(dayKey);
                          setViewDate(date);
                          setCalendarView("day");
                        }}
                        onKeyDown={(event) => {
                          if (event.target !== event.currentTarget) return;
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            setSelectedDateKey(dayKey);
                            setViewDate(date);
                            setCalendarView("day");
                          }
                        }}
                        className={[
                          "min-h-[126px] cursor-pointer border-b border-r border-zion-border bg-zion-surface p-2 text-left transition hover:bg-zion-selected/40",
                          !isCurrentMonth ? "bg-zion-canvas/60 text-gray-400" : "",
                          isSelected ? "ring-2 ring-inset ring-zion-accent/40" : "",
                        ].join(" ")}
                      >
                        <div className="mb-1 flex items-center justify-between">
                          <span
                            className={[
                              "inline-flex h-7 min-w-7 items-center justify-center rounded-full px-1.5 text-xs font-semibold",
                              isToday
                                ? "bg-zion-accent text-white"
                                : isCurrentMonth
                                ? "text-zion-brand"
                                : "text-gray-400",
                            ].join(" ")}
                          >
                            {date.getUTCDate()}
                          </span>
                          {dayItems.length > 0 ? (
                            <span className="text-[9px] text-zion-muted">
                              {dayItems.length}
                            </span>
                          ) : null}
                        </div>

                        <div className="space-y-1">
                          {dayItems.slice(0, 4).map((item) => (
                            <button data-agenda-event-type={item.itemKind === "block" ? "block" : String(item.itemType || "").toLowerCase()} data-agenda-status={String(item.status || "").toLowerCase()} data-agenda-part="event"
                              key={`${dayKey}-${item.itemId}`}
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                setSelectedDateKey(dayKey);
                                scheduleDialogOpenerRef.current = event.currentTarget;
                                openItemDetails(item);
                              }}
                              className={`block w-full truncate rounded-md px-2 py-1.5 text-left text-[10px] font-semibold leading-tight shadow-sm ${getItemChipClass(
                                item
                              )}`}
                              title={`${formatItemType(item.itemType)} · ${item.title} · ${formatClock(item.startAt, scheduleTimezoneName)}`}
                            >
                              <AgendaEventIcon item={item} />{getItemStatusPrefix(item)}
                              {formatClock(item.startAt, scheduleTimezoneName)} {item.title || "-"}
                            </button>
                          ))}

                          {dayItems.length > 4 ? (
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                setSelectedDateKey(dayKey);
                                setViewDate(date);
                                setCalendarView("day");
                              }}
                              className="px-1 text-[9px] font-semibold text-zion-accent hover:underline"
                            >
                              +{dayItems.length - 4} mais
                            </button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
                <div
                  ref={timelineScrollRef}
                  onScroll={updateTimelineCounts}
                  className="min-h-0 flex-1 overflow-auto overscroll-contain"
                >
                  <div className={calendarView === "week" ? "w-full min-w-[840px]" : "w-full min-w-0"}>
                    <div data-agenda-part="timeline-header"
                      ref={timelineHeaderRef}
                      className="sticky top-0 z-30 grid border-b border-zion-border bg-zion-canvas shadow-[0_1px_0_rgba(0,0,0,0.03)]"
                      style={{
                        gridTemplateColumns: `72px repeat(${visibleDays.length}, minmax(0, 1fr))`,
                      }}
                    >
                      <div className="border-r border-zion-border bg-zion-canvas" />
                      {visibleDays.map((date) => {
                        const dayKey = toDateKey(date);
                        const header = formatWeekHeader(date);
                        const isToday = dayKey === storeTodayDateKey(scheduleTimezoneName);
                        const isSelected = dayKey === selectedDateKey;

                        return (
                          <button data-agenda-part="day-header" data-agenda-today={isToday ? "true" : "false"}
                            key={`header-${dayKey}`}
                            type="button"
                            onClick={() => {
                              if (calendarView === "week") {
                                setSelectedDateKey(dayKey);
                                setViewDate(date);
                                setCalendarView("day");
                              } else {
                                setSelectedDateKey(dayKey);
                              }
                            }}
                            className={[
                              "border-r border-zion-border px-3 py-3 text-left transition last:border-r-0 hover:bg-zion-selected/40",
                              isSelected ? "bg-zion-selected/70" : "bg-zion-canvas",
                            ].join(" ")}
                          >
                            <div
                              className={[
                                "text-[11px] font-semibold capitalize",
                                isToday ? "text-zion-accent" : "text-zion-muted",
                              ].join(" ")}
                            >
                              {header.weekday}
                            </div>
                            <div className="mt-0.5 flex items-center gap-2">
                              <span
                                className={[
                                  "inline-flex h-9 min-w-9 items-center justify-center rounded-full px-1.5 text-xl font-medium",
                                  isToday
                                    ? "bg-zion-accent text-white"
                                    : "text-zion-brand",
                                ].join(" ")}
                              >
                                {header.day}
                              </span>
                              {calendarView === "day" ? (
                                <span className="text-xs capitalize text-zion-muted">
                                  {date.toLocaleDateString("pt-BR", {
                                    timeZone: "UTC",
                                    month: "long",
                                    year: "numeric",
                                  })}
                                </span>
                              ) : null}
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    <div
                      ref={timelineGridRef}
                      className="grid"
                      style={{
                        gridTemplateColumns: `72px repeat(${visibleDays.length}, minmax(0, 1fr))`,
                      }}
                    >
                      <div
                        className="relative border-r border-zion-border bg-zion-surface"
                        style={{ height: `${24 * TIMELINE_HOUR_HEIGHT}px` }}
                      >
                        {TIMELINE_HOURS.map((hour) => (
                          <div
                            key={`hour-label-${hour}`}
                            className={[
                              "absolute left-0 right-0 pr-3 text-right text-[11px] font-medium text-zion-muted",
                              hour === 0 ? "translate-y-0" : "-translate-y-1/2",
                            ].join(" ")}
                            style={{
                              top: `${hour === 0 ? 8 : hour * TIMELINE_HOUR_HEIGHT}px`,
                            }}
                          >
                            {`${hour.toString().padStart(2, "0")}:00`}
                          </div>
                        ))}
                      </div>

                      {visibleDays.map((date) => {
                        const dayKey = toDateKey(date);
                        const dayItems = itemsByDate[dayKey] || [];
                        const isToday = dayKey === storeTodayDateKey(scheduleTimezoneName);
                        const isSelected = dayKey === selectedDateKey;
                        const nowParts = getStoreLocalDateTimeParts(new Date(), scheduleTimezoneName);
                        const nowTop =
                          (((nowParts ? Number(nowParts.hour) * 60 + Number(nowParts.minute) : 0) / 60)) *
                          TIMELINE_HOUR_HEIGHT;

                        return (
                          <div
                            key={`timeline-${dayKey}`}
                            role="button"
                            tabIndex={0}
                            onClick={() => {
                              if (calendarView === "week") {
                                setSelectedDateKey(dayKey);
                                setViewDate(date);
                                setCalendarView("day");
                              } else {
                                setSelectedDateKey(dayKey);
                              }
                            }}
                            onKeyDown={(event) => {
                              if (event.target !== event.currentTarget) return;
                              if (event.key === "Enter" || event.key === " ") {
                                event.preventDefault();
                                if (calendarView === "week") {
                                  setSelectedDateKey(dayKey);
                                  setViewDate(date);
                                  setCalendarView("day");
                                } else {
                                  setSelectedDateKey(dayKey);
                                }
                              }
                            }}
                            className={[
                              "relative border-r border-zion-border last:border-r-0",
                              isSelected ? "bg-zion-selected/20" : "bg-zion-surface",
                            ].join(" ")}
                            style={{ height: `${24 * TIMELINE_HOUR_HEIGHT}px` }}
                          >
                            {TIMELINE_HOURS.map((hour) => (
                              <div
                                key={`${dayKey}-line-${hour}`}
                                className="pointer-events-none absolute left-0 right-0 border-t border-zion-border"
                                style={{ top: `${hour * TIMELINE_HOUR_HEIGHT}px` }}
                              />
                            ))}

                            {Array.from({ length: 24 }, (_, hour) => (
                              <div
                                key={`${dayKey}-half-${hour}`}
                                className="pointer-events-none absolute left-0 right-0 border-t border-dashed border-zion-border/40"
                                style={{
                                  top: `${
                                    hour * TIMELINE_HOUR_HEIGHT +
                                    TIMELINE_HOUR_HEIGHT / 2
                                  }px`,
                                }}
                              />
                            ))}

                            {isToday ? (
                              <div
                                className="pointer-events-none absolute left-0 right-0 z-20 border-t-2 border-sky-500"
                                style={{ top: `${nowTop}px` }}
                              >
                                <span className="absolute -left-1.5 -top-1.5 h-3 w-3 rounded-full bg-sky-500" />
                              </div>
                            ) : null}

                            {dayItems.map((item, index) => {
                              const position = getTimelinePosition(item, date, scheduleTimezoneName);
                              if (!position) return null;

                              return (
                                <button data-agenda-event-type={item.itemKind === "block" ? "block" : String(item.itemType || "").toLowerCase()} data-agenda-status={String(item.status || "").toLowerCase()} data-agenda-part="event"
                                  key={`${dayKey}-${item.itemId}`}
                                  type="button"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    setSelectedDateKey(dayKey);
                                    scheduleDialogOpenerRef.current = event.currentTarget;
                                    openItemDetails(item);
                                  }}
                                  className={`absolute overflow-hidden rounded-md border px-2 py-1.5 text-left text-[11px] font-semibold leading-tight shadow-sm transition hover:brightness-95 ${getItemChipClass(
                                    item
                                  )}`}
                                  style={{
                                    top: `${position.top}px`,
                                    height: `${position.height}px`,
                                    left: `${4 + Math.min(index, 3) * 3}px`,
                                    right: "4px",
                                    zIndex: 10 + Math.min(index, 20),
                                  }}
                                  title={`${formatItemType(item.itemType)} · ${item.title} · ${formatClock(item.startAt, scheduleTimezoneName)}–${formatClock(item.endAt, scheduleTimezoneName)}`}
                                >
                                  <div className="truncate">
                                    <AgendaEventIcon item={item} />{getItemStatusPrefix(item)}
                                    {item.title || formatItemType(item.itemType)}
                                  </div>
                                  {position.height >= 36 ? (
                                    <div className="truncate text-[9px] font-medium opacity-90">
                                      {formatClock(item.startAt, scheduleTimezoneName)}–{formatClock(item.endAt, scheduleTimezoneName)}
                                      {calendarView === "day" && item.customerName
                                        ? ` · ${item.customerName}`
                                        : ""}
                                    </div>
                                  ) : null}
                                </button>
                              );
                            })}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div data-agenda-part="timeline-arrows" className="pointer-events-none absolute right-2 top-1/2 z-40 flex -translate-y-1/2 flex-col items-center gap-2">
                  <button
                    type="button"
                    onClick={() => jumpToTimelineItem("up")}
                    disabled={timelineCounts.above === 0}
                    aria-label={`Ir ao compromisso anterior. ${timelineCounts.above} acima`}
                    title={`${timelineCounts.above} compromissos acima`}
                    className="pointer-events-auto flex h-11 sm:h-8 w-11 sm:w-7 flex-col items-center justify-center rounded-md bg-zion-surface text-zion-accent shadow-md ring-1 ring-zion-border transition hover:bg-zion-selected hover:ring-zion-accent/40 disabled:cursor-default disabled:opacity-70"
                  >
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 24 24"
                      className="h-3.5 w-3.5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="m6 15 6-6 6 6" />
                    </svg>
                    <span className="text-[9px] font-bold leading-none text-zion-brand">
                      {timelineCounts.above}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => jumpToTimelineItem("down")}
                    disabled={timelineCounts.below === 0}
                    aria-label={`Ir ao proximo compromisso. ${timelineCounts.below} abaixo`}
                    title={`${timelineCounts.below} compromissos abaixo`}
                    className="pointer-events-auto flex h-11 sm:h-8 w-11 sm:w-7 flex-col items-center justify-center rounded-md bg-zion-surface text-zion-accent shadow-md ring-1 ring-zion-border transition hover:bg-zion-selected hover:ring-zion-accent/40 disabled:cursor-default disabled:opacity-70"
                  >
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 24 24"
                      className="h-3.5 w-3.5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                    <span className="text-[9px] font-bold leading-none text-zion-brand">
                      {timelineCounts.below}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>

        </div>

        {selectedItem ? (
          <div
            className="fixed inset-0 z-50 flex justify-end bg-slate-950/35"
            onClick={closeItemDetails}
          >
            <div data-agenda-dialog="agenda-details-title"
              className="flex h-dvh w-full min-w-0 max-w-full flex-col overflow-hidden bg-zion-surface shadow-[-12px_0_40px_rgba(15,23,42,0.14)] sm:h-full sm:max-w-xl" role="dialog" aria-modal="true" aria-labelledby="agenda-details-title"
              ref={detailsDialogRef}
              tabIndex={-1}
              onClick={(event) => event.stopPropagation()}
              onKeyDown={(event) => {
                if (event.key === "Tab") {
                  handleScheduleDialogTab(event);
                  return;
                }
                if (event.key !== "Escape") return;
                event.preventDefault();
                event.stopPropagation();
                closeItemDetails();
              }}
            >
              <div className="flex items-start justify-between border-b border-zion-border px-5 py-3.5 bg-zion-surface">
                <div>
                  <div className="text-xs font-semibold text-zion-muted">
                    {formatItemKind(selectedItem.itemKind)}
                  </div>
                  <h3 id="agenda-details-title" className="mt-0.5 text-xl font-bold text-zion-brand"><AgendaEventIcon item={selectedItem} />
                    {selectedItem.title}
                  </h3>
                </div>

                <button
                  type="button"
                  onClick={closeItemDetails}
                  className="rounded-lg bg-zion-surface min-h-11 px-3 py-2 text-sm sm:min-h-0 sm:py-1.5 sm:text-xs font-semibold text-zion-brand ring-1 ring-zion-border hover:bg-zion-selected/50"
                >
                  Fechar
                </button>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 sm:px-5">
                {saveErrorText ? (
                  <div className="mb-4 rounded-xl bg-red-50 p-4 text-sm text-red-800 ring-1 ring-red-200">
                    {saveErrorText}
                  </div>
                ) : null}

                <div className="mb-4 flex flex-wrap items-center gap-1.5">
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ${getStatusBadgeClass(
                      selectedItem.status
                    )}`}
                  >
                    {formatStatus(selectedItem.status)}
                  </span>

                  <span className="rounded-full bg-zion-canvas px-2.5 py-0.5 text-[11px] font-semibold text-zion-brand ring-1 ring-zion-border">
                    {formatItemType(selectedItem.itemType)}
                  </span>
                </div>

                {selectedItem.itemKind === "appointment" &&
                selectedItem.status === "rescheduled" ? (
                  <div className="mb-4 rounded-xl bg-amber-50 px-3 py-2.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-200">
                    Este compromisso foi remarcado. Confira abaixo o horário atualizado.
                  </div>
                ) : null}

                {selectedItem.itemKind === "appointment" &&
                selectedItem.status === "completed" ? (
                  <div className="mb-4 rounded-xl bg-emerald-50 px-3 py-2.5 text-xs font-semibold text-emerald-800 ring-1 ring-emerald-200">
                    Este compromisso foi concluído.
                  </div>
                ) : null}

                {selectedItem.itemKind === "appointment" && !editMode ? (
                  <div className="mb-4 flex flex-wrap gap-2">
                    <button
                      onClick={startEditingSelectedItem}
                      className="rounded-lg bg-[linear-gradient(90deg,#061632_0%,#0B315D_50%,#174C85_100%)] min-h-11 px-3 py-2 text-sm sm:min-h-0 sm:py-1.5 sm:text-xs font-semibold text-white hover:brightness-110 shadow-sm"
                    >
                      Editar
                    </button>

                    <button
                      onClick={() => void cancelAppointment()}
                      disabled={savingEdit || selectedItem.status === "cancelled"}
                      className="rounded-lg bg-white min-h-11 px-3 py-2 text-sm sm:min-h-0 sm:py-1.5 sm:text-xs font-semibold text-red-700 ring-1 ring-red-200 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Cancelar compromisso
                    </button>

                    {buildGoogleMapsDirectionsUrl(selectedItem.addressText) ? (
                      <a
                        href={buildGoogleMapsDirectionsUrl(selectedItem.addressText) || "#"}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded-lg bg-zion-surface px-3 py-1.5 text-xs font-semibold text-zion-brand ring-1 ring-zion-border hover:bg-zion-selected/50"
                      >
                        Abrir rota no Maps
                      </a>
                    ) : (
                      <button
                        type="button"
                        disabled
                        title="Adicione um endereço ao compromisso para abrir a rota no Maps."
                        className="cursor-not-allowed rounded-lg bg-zion-canvas min-h-11 px-3 py-2 text-sm sm:min-h-0 sm:py-1.5 sm:text-xs font-semibold text-gray-400 ring-1 ring-zion-border"
                      >
                        Abrir rota no Maps
                      </button>
                    )}
                  </div>
                ) : null}

                {selectedItem.itemKind === "block" && !editMode ? (
                  <div className="mb-4 flex flex-wrap gap-2">
                    <button
                      onClick={startEditingSelectedItem}
                      className="rounded-lg bg-[linear-gradient(90deg,#061632_0%,#0B315D_50%,#174C85_100%)] min-h-11 px-3 py-2 text-sm sm:min-h-0 sm:py-1.5 sm:text-xs font-semibold text-white hover:brightness-110 shadow-sm"
                    >
                      Editar bloqueio
                    </button>

                    <button
                      onClick={() => void deleteBlock()}
                      disabled={savingEdit}
                      className="rounded-lg bg-white min-h-11 px-3 py-2 text-sm sm:min-h-0 sm:py-1.5 sm:text-xs font-semibold text-red-700 ring-1 ring-red-200 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Excluir bloqueio
                    </button>
                  </div>
                ) : null}

                {selectedItem.itemKind === "appointment" && editMode && editForm ? (
                  <div className="space-y-2.5">
                    <div className="grid gap-3 md:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-zion-brand">
                          Título
                        </label>
                        <input
                          value={editForm.title}
                          onChange={(e) =>
                            setEditForm((prev) =>
                              prev ? { ...prev, title: e.target.value } : prev
                            )
                          }
                          className="min-h-11 w-full rounded-lg border border-zion-border px-2.5 py-1.5 text-base outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 sm:min-h-0 sm:text-xs"
                        />
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-semibold text-zion-brand">
                          Tipo
                        </label>
                        <select
                          value={editForm.appointmentType}
                          disabled={selectedItem.itemType === "technical_visit"}
                          onChange={(e) =>
                            e.target.value === "technical_visit" &&
                            selectedItem.itemType !== "technical_visit"
                              ? undefined
                              : setEditForm((prev) =>
                                  prev
                                    ? { ...prev, appointmentType: e.target.value }
                                    : prev
                                )
                          }
                          className="min-h-11 w-full rounded-lg border border-zion-border px-2.5 py-1.5 text-base outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 sm:min-h-0 sm:text-xs"
                        >
                          <option value="technical_visit">Visita técnica</option>
                          <option value="installation">Instalação</option>
                          <option value="follow_up">Retorno</option>
                          <option value="meeting">Reunião</option>
                          <option value="measurement">Medição</option>
                          <option value="maintenance">Manutenção</option>
                          <option value="post_sale">Pós-venda</option>
                          <option value="other">Outro</option>
                        </select>
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-semibold text-zion-brand">
                          Status
                        </label>
                        <select
                          value={editForm.status}
                          onChange={(e) =>
                            setEditForm((prev) =>
                              prev ? { ...prev, status: e.target.value } : prev
                            )
                          }
                          className="min-h-11 w-full rounded-lg border border-zion-border px-2.5 py-1.5 text-base outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 sm:min-h-0 sm:text-xs"
                        >
                          <option value="scheduled">Agendado</option>
                          <option value="rescheduled">Remarcado</option>
                          <option value="completed">Concluído</option>
                          <option value="cancelled">Cancelado</option>
                        </select>
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-semibold text-zion-brand">
                          Cliente
                        </label>
                        <input
                          value={editForm.customerName}
                          onChange={(e) =>
                            setEditForm((prev) =>
                              prev
                                ? { ...prev, customerName: e.target.value }
                                : prev
                            )
                          }
                          className="min-h-11 w-full rounded-lg border border-zion-border px-2.5 py-1.5 text-base outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 sm:min-h-0 sm:text-xs"
                        />
                      </div>

                      <DateTimePickerField
                        label="Início"
                        timezoneName={scheduleTimezoneName}
                        dateValue={extractDatePart(editForm.scheduledStart)}
                        timeValue={extractTimePart(editForm.scheduledStart)}
                        onDateChange={(nextDate) =>
                          setEditForm((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  scheduledStart: combineDateAndTime(
                                    nextDate,
                                    extractTimePart(prev.scheduledStart)
                                  ),
                                }
                              : prev
                          )
                        }
                        onTimeChange={(nextTime) =>
                          setEditForm((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  scheduledStart: combineDateAndTime(
                                    extractDatePart(prev.scheduledStart),
                                    nextTime
                                  ),
                                }
                              : prev
                          )
                        }
                      />

                      <DateTimePickerField
                        label="Fim"
                        timezoneName={scheduleTimezoneName}
                        dateValue={extractDatePart(editForm.scheduledEnd)}
                        timeValue={extractTimePart(editForm.scheduledEnd)}
                        onDateChange={(nextDate) =>
                          setEditForm((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  scheduledEnd: combineDateAndTime(
                                    nextDate,
                                    extractTimePart(prev.scheduledEnd)
                                  ),
                                }
                              : prev
                          )
                        }
                        onTimeChange={(nextTime) =>
                          setEditForm((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  scheduledEnd: combineDateAndTime(
                                    extractDatePart(prev.scheduledEnd),
                                    nextTime
                                  ),
                                }
                              : prev
                          )
                        }
                      />

                      <div>
                        <label className="mb-1 block text-xs font-semibold text-zion-brand">
                          Telefone
                        </label>
                        <input
                          value={editForm.customerPhone}
                          onChange={(e) =>
                            setEditForm((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    customerPhone: applyPhoneMask(e.target.value),
                                  }
                                : prev
                            )
                          }
                          placeholder="(11) 99999-9999"
                          inputMode="numeric"
                          className="min-h-11 w-full rounded-lg border border-zion-border px-2.5 py-1.5 text-base outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 sm:min-h-0 sm:text-xs"
                        />
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-semibold text-zion-brand">
                          Endereço
                        </label>
                        <input
                          value={editForm.addressText}
                          onChange={(e) =>
                            setEditForm((prev) =>
                              prev
                                ? { ...prev, addressText: e.target.value }
                                : prev
                            )
                          }
                          className="min-h-11 w-full rounded-lg border border-zion-border px-2.5 py-1.5 text-base outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 sm:min-h-0 sm:text-xs"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-zion-brand">
                        Observações
                      </label>
                      <textarea
                        value={editForm.notes}
                        onChange={(e) =>
                          setEditForm((prev) =>
                            prev ? { ...prev, notes: e.target.value } : prev
                          )
                        }
                        rows={5}
                        className="min-h-11 w-full rounded-xl border border-zion-border px-2.5 py-2 text-base outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 sm:min-h-0 sm:text-xs"
                      />
                    </div>

                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        onClick={() => void saveAppointmentEdit()}
                        disabled={savingEdit}
                        className="rounded-lg bg-[linear-gradient(90deg,#061632_0%,#0B315D_50%,#174C85_100%)] min-h-11 px-3 py-2 text-sm sm:min-h-0 sm:py-1.5 sm:text-xs font-semibold text-white hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50 shadow-sm"
                      >
                        {savingEdit ? "Salvando..." : "Salvar alterações"}
                      </button>

                      <button
                        onClick={cancelEditingSelectedItem}
                        disabled={savingEdit}
                        className="rounded-lg bg-zion-surface min-h-11 px-3 py-2 text-sm sm:min-h-0 sm:py-1.5 sm:text-xs font-semibold text-zion-brand ring-1 ring-zion-border hover:bg-zion-selected/50 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Cancelar edição
                      </button>
                    </div>

                    {completionDecisionOpen &&
                    selectedItem.itemKind === "appointment" &&
                    editForm.status === "completed" ? (
                      <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                        <div className="text-sm font-semibold text-amber-900">
                          Esse atendimento terminou por completo?
                        </div>
                        <p className="mt-1 text-sm text-amber-800">
                          Se já terminou tudo, o sistema encerra também o retorno ligado a esse atendimento. Se ainda falta falar com o cliente ou acompanhar algo, o retorno continua em aberto.
                        </p>

                        <div className="mt-3 flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => void saveAppointmentEdit("fully_completed")}
                            disabled={savingEdit}
                            className="rounded-lg bg-emerald-600 min-h-11 px-3 py-2 text-sm sm:min-h-0 sm:py-1.5 sm:text-xs font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            Sim, terminou tudo
                          </button>

                          <button
                            type="button"
                            onClick={() => void saveAppointmentEdit("needs_followup")}
                            disabled={savingEdit}
                            className="rounded-lg bg-amber-600 min-h-11 px-3 py-2 text-sm sm:min-h-0 sm:py-1.5 sm:text-xs font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            Não, ainda falta retorno
                          </button>

                          <button
                            type="button"
                            onClick={() => setCompletionDecisionOpen(false)}
                            disabled={savingEdit}
                            className="rounded-lg bg-zion-surface min-h-11 px-3 py-2 text-sm sm:min-h-0 sm:py-1.5 sm:text-xs font-semibold text-zion-brand ring-1 ring-zion-border hover:bg-zion-selected/50 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            Voltar
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {selectedItem.itemKind === "block" && editMode && blockEditForm ? (
                  <div className="space-y-2.5">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-zion-brand">
                        Título
                      </label>
                      <input
                        value={blockEditForm.title}
                        onChange={(e) =>
                          setBlockEditForm((prev) =>
                            prev ? { ...prev, title: e.target.value } : prev
                          )
                        }
                        className="min-h-11 w-full rounded-lg border border-zion-border px-2.5 py-1.5 text-base outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 sm:min-h-0 sm:text-xs"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-zion-brand">
                        Tipo do bloqueio
                      </label>
                      <select
                        value={blockEditForm.blockType}
                        onChange={(e) =>
                          setBlockEditForm((prev) =>
                            prev ? { ...prev, blockType: e.target.value } : prev
                          )
                        }
                        className="min-h-11 w-full rounded-lg border border-zion-border px-2.5 py-1.5 text-base outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 sm:min-h-0 sm:text-xs"
                      >
                        <option value="manual_block">Bloqueio manual</option>
                        <option value="personal_unavailable">Indisponível</option>
                        <option value="team_unavailable">Equipe indisponível</option>
                        <option value="holiday">Feriado</option>
                        <option value="other">Outro</option>
                      </select>
                    </div>

                    <div className="grid gap-3 md:grid-cols-2">
                      <DateTimePickerField
                        label="Início"
                        timezoneName={scheduleTimezoneName}
                        dateValue={extractDatePart(blockEditForm.startAt)}
                        timeValue={extractTimePart(blockEditForm.startAt)}
                        onDateChange={(nextDate) =>
                          setBlockEditForm((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  startAt: combineDateAndTime(
                                    nextDate,
                                    extractTimePart(prev.startAt)
                                  ),
                                }
                              : prev
                          )
                        }
                        onTimeChange={(nextTime) =>
                          setBlockEditForm((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  startAt: combineDateAndTime(
                                    extractDatePart(prev.startAt),
                                    nextTime
                                  ),
                                }
                              : prev
                          )
                        }
                      />

                      <DateTimePickerField
                        label="Fim"
                        timezoneName={scheduleTimezoneName}
                        dateValue={extractDatePart(blockEditForm.endAt)}
                        timeValue={extractTimePart(blockEditForm.endAt)}
                        onDateChange={(nextDate) =>
                          setBlockEditForm((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  endAt: combineDateAndTime(
                                    nextDate,
                                    extractTimePart(prev.endAt)
                                  ),
                                }
                              : prev
                          )
                        }
                        onTimeChange={(nextTime) =>
                          setBlockEditForm((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  endAt: combineDateAndTime(
                                    extractDatePart(prev.endAt),
                                    nextTime
                                  ),
                                }
                              : prev
                          )
                        }
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-zion-brand">
                        Observações
                      </label>
                      <textarea
                        value={blockEditForm.notes}
                        onChange={(e) =>
                          setBlockEditForm((prev) =>
                            prev ? { ...prev, notes: e.target.value } : prev
                          )
                        }
                        rows={5}
                        className="min-h-11 w-full rounded-xl border border-zion-border px-2.5 py-2 text-base outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 sm:min-h-0 sm:text-xs"
                      />
                    </div>

                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        onClick={() => void saveBlockEdit()}
                        disabled={savingEdit}
                        className="rounded-lg bg-[linear-gradient(90deg,#061632_0%,#0B315D_50%,#174C85_100%)] min-h-11 px-3 py-2 text-sm sm:min-h-0 sm:py-1.5 sm:text-xs font-semibold text-white hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50 shadow-sm"
                      >
                        {savingEdit ? "Salvando..." : "Salvar bloqueio"}
                      </button>

                      <button
                        onClick={cancelEditingSelectedItem}
                        disabled={savingEdit}
                        className="rounded-lg bg-zion-surface min-h-11 px-3 py-2 text-sm sm:min-h-0 sm:py-1.5 sm:text-xs font-semibold text-zion-brand ring-1 ring-zion-border hover:bg-zion-selected/50 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Cancelar edição
                      </button>
                    </div>
                  </div>
                ) : null}

                {!editMode ? (
                  <div className="space-y-2.5">
                    <div data-agenda-part="detail-card" className="flex items-start gap-3 rounded-xl border border-zion-border bg-zion-canvas px-3 py-2.5 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
<span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-zion-border bg-zion-surface text-zion-brand shadow-sm"><svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-[18px] w-[18px]"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/></svg></span>
<div className="min-w-0 flex-1 break-words">
                      <div className="text-xs font-semibold uppercase tracking-wide text-zion-muted">
                        Início
                      </div>
                      <div className="mt-0.5 text-xs font-medium text-zion-brand">
                        {formatDateTime(selectedItem.startAt, scheduleTimezoneName)}
                      </div>
                    </div>
</div>

                    <div data-agenda-part="detail-card" className="flex items-start gap-3 rounded-xl border border-zion-border bg-zion-canvas px-3 py-2.5 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
<span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-zion-border bg-zion-surface text-zion-brand shadow-sm"><svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-[18px] w-[18px]"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/></svg></span>
<div className="min-w-0 flex-1 break-words">
                      <div className="text-xs font-semibold uppercase tracking-wide text-zion-muted">
                        Fim
                      </div>
                      <div className="mt-0.5 text-xs font-medium text-zion-brand">
                        {formatDateTime(selectedItem.endAt, scheduleTimezoneName)}
                      </div>
                    </div>
</div>

                    <div data-agenda-part="detail-card" className="flex items-start gap-3 rounded-xl border border-zion-border bg-zion-canvas px-3 py-2.5 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
<span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-zion-border bg-zion-surface text-zion-brand shadow-sm"><svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-[18px] w-[18px]"><circle cx="12" cy="8" r="3.5"/><path d="M4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2"/></svg></span>
<div className="min-w-0 flex-1 break-words">
                      <div className="text-xs font-semibold uppercase tracking-wide text-zion-muted">
                        Cliente
                      </div>
                      <div className="mt-0.5 text-xs font-medium text-zion-brand">
                        {selectedItem.customerName || "-"}
                      </div>
                      <div className="mt-0.5 text-[11px] text-zion-muted">
                        {formatPhone(selectedItem.customerPhone)}
                      </div>
                    </div>
</div>

                    {selectedItem.itemKind === "appointment" ? (
                      <div className="grid gap-3 md:grid-cols-2">
                        <div data-agenda-part="detail-card" className="flex items-start gap-3 rounded-xl border border-zion-border bg-zion-canvas px-3 py-2.5 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
<span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-zion-border bg-zion-surface text-zion-brand shadow-sm"><svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-[18px] w-[18px]"><path d="M10 13a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-2 2"/><path d="M14 11a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l2-2"/></svg></span>
<div className="min-w-0 flex-1 break-words">
                          <div className="text-xs font-semibold uppercase tracking-wide text-zion-muted">
                            Lead vinculado
                          </div>
                          <div className="mt-0.5 text-xs font-medium text-zion-brand">
                            {selectedItemLeadOption?.leadName || selectedItem.customerName || (selectedItem.leadId ? "Lead vinculado" : "-")}
                          </div>
                          <div className="mt-1 break-all text-xs text-zion-muted">
                            {selectedItem.leadId || "Sem lead vinculado"}
                          </div>
                          {selectedItemLeadOption?.leadState ? (
                            <div className="mt-0.5 text-[11px] text-zion-muted">
                              Etapa atual: {selectedItemLeadOption.leadState}
                            </div>
                          ) : null}
                        </div>
</div>

                        <div data-agenda-part="detail-card" className="flex items-start gap-3 rounded-xl border border-zion-border bg-zion-canvas px-3 py-2.5 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
<span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-zion-border bg-zion-surface text-zion-brand shadow-sm"><svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-[18px] w-[18px]"><path d="M10 13a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-2 2"/><path d="M14 11a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l2-2"/></svg></span>
<div className="min-w-0 flex-1 break-words">
                          <div className="text-xs font-semibold uppercase tracking-wide text-zion-muted">
                            Conversa vinculada
                          </div>
                          <div className="mt-0.5 text-xs font-medium text-zion-brand">
                            {selectedItem.conversationId ? "Conversa conectada" : "Sem conversa vinculada"}
                          </div>
                          <div className="mt-1 break-all text-xs text-zion-muted">
                            {selectedItem.conversationId || "-"}
                          </div>
                          {selectedItem.conversationId && selectedItemLeadOption?.conversationId === selectedItem.conversationId ? (
                            <div className="mt-0.5 text-[11px] text-zion-muted">
                              Status: {selectedItemLeadOption.conversationStatus || "-"}
                              {selectedItemLeadOption.isHumanActive ? " • Humano ativo" : " • IA ativa"}
                            </div>
                          ) : null}
                        </div>
</div>
                      </div>
                    ) : null}

                    <div data-agenda-part="detail-card" className="flex items-start gap-3 rounded-xl border border-zion-border bg-zion-canvas px-3 py-2.5 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
<span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-zion-border bg-zion-surface text-zion-brand shadow-sm"><svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-[18px] w-[18px]"><path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/></svg></span>
<div className="min-w-0 flex-1 break-words">
                      <div className="text-xs font-semibold uppercase tracking-wide text-zion-muted">
                        Endereço
                      </div>
                      <div className="mt-0.5 whitespace-pre-wrap text-xs font-medium text-zion-brand">
                        {selectedItem.addressText || "-"}
                      </div>
                    </div>
</div>

                    <div data-agenda-part="detail-card" className="flex items-start gap-3 rounded-xl border border-zion-border bg-zion-canvas px-3 py-2.5 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
<span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-zion-border bg-zion-surface text-zion-brand shadow-sm"><svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-[18px] w-[18px]"><path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6M9 16h6"/></svg></span>
<div className="min-w-0 flex-1 break-words">
                      <div className="text-xs font-semibold uppercase tracking-wide text-zion-muted">
                        Observações
                      </div>
                      <div className="mt-0.5 whitespace-pre-wrap text-xs font-medium text-zion-brand">
                        {selectedItem.notes || "-"}
                      </div>
                    </div>
</div>

                    <div data-agenda-part="detail-card" className="flex items-start gap-3 rounded-xl border border-zion-border bg-zion-canvas px-3 py-2.5 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
<span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-zion-border bg-zion-surface text-zion-brand shadow-sm"><svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-[18px] w-[18px]"><path d="m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5"/></svg></span>
<div className="min-w-0 flex-1 break-words">
                      <div className="text-xs font-semibold uppercase tracking-wide text-zion-muted">
                        Origem
                      </div>
                      <div className="mt-0.5 text-xs font-medium text-zion-brand">
                        {selectedItem.source || "-"}
                      </div>
                    </div>
</div>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}

        {createBlockOpen ? (
          <div
            className="fixed inset-0 z-50 flex justify-end bg-slate-950/35"
            onClick={closeCreateBlockPanel}
          >
            <div data-agenda-dialog="agenda-block-title"
              className="flex h-dvh w-full min-w-0 max-w-full flex-col overflow-hidden bg-zion-surface shadow-[-12px_0_40px_rgba(15,23,42,0.14)] sm:h-full sm:max-w-[min(92vw,640px)]" role="dialog" aria-modal="true" aria-labelledby="agenda-block-title"
              ref={createBlockDialogRef}
              tabIndex={-1}
              onClick={(event) => event.stopPropagation()}
              onKeyDown={(event) => {
                if (event.key === "Tab") {
                  handleScheduleDialogTab(event);
                  return;
                }
                if (event.key !== "Escape") return;
                event.preventDefault();
                event.stopPropagation();
                closeCreateBlockPanel();
              }}
            >
              <div className="flex items-start justify-between border-b border-zion-border px-5 py-3.5 bg-zion-surface">
                <div>
                  <div className="text-xs font-semibold text-zion-muted">
                    Novo bloqueio
                  </div>
                  <h3 id="agenda-block-title" className="mt-0.5 text-xl font-bold text-zion-brand">
                    Criar bloqueio manual
                  </h3>
                </div>

                <button
                  type="button"
                  onClick={closeCreateBlockPanel}
                  className="rounded-lg bg-zion-surface min-h-11 px-3 py-2 text-sm sm:min-h-0 sm:py-1.5 sm:text-xs font-semibold text-zion-brand ring-1 ring-zion-border hover:bg-zion-selected/50"
                >
                  Fechar
                </button>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 sm:px-5">
                {blockErrorText ? (
                  <div className="mb-4 rounded-xl bg-red-50 p-4 text-sm text-red-800 ring-1 ring-red-200">
                    {blockErrorText}
                  </div>
                ) : null}

                <div className="space-y-2.5">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-zion-brand">
                      Título
                    </label>
                    <input
                      value={blockForm.title}
                      onChange={(e) =>
                        setBlockForm((prev) => ({
                          ...prev,
                          title: e.target.value,
                        }))
                      }
                      placeholder="Ex.: Consulta médica, viagem, equipe ocupada..."
                      className="min-h-11 w-full rounded-lg border border-zion-border px-2.5 py-1.5 text-base outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 sm:min-h-0 sm:text-xs"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-zion-brand">
                      Tipo do bloqueio
                    </label>
                    <select
                      value={blockForm.blockType}
                      onChange={(e) =>
                        setBlockForm((prev) => ({
                          ...prev,
                          blockType: e.target.value,
                        }))
                      }
                      className="min-h-11 w-full rounded-lg border border-zion-border px-2.5 py-1.5 text-base outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 sm:min-h-0 sm:text-xs"
                    >
                      <option value="manual_block">Bloqueio manual</option>
                      <option value="personal_unavailable">Indisponível</option>
                      <option value="team_unavailable">Equipe indisponível</option>
                      <option value="holiday">Feriado</option>
                      <option value="other">Outro</option>
                    </select>
                  </div>

                  <div className="hidden">
                    <label className="mb-1 block text-xs font-semibold text-zion-brand">
                      Opportunity comercial
                    </label>
                    <select
                      value={appointmentCreateForm.commercialOpportunityId}
                      onChange={(e) =>
                        setAppointmentCreateForm((prev) => ({
                          ...prev,
                          commercialOpportunityId: e.target.value,
                        }))
                      }
                      disabled={
                        appointmentCreateForm.appointmentType !== "technical_visit" ||
                        !appointmentCreateForm.leadId
                      }
                      className="min-h-11 w-full rounded-lg border border-zion-border px-2.5 py-1.5 text-base outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 sm:min-h-0 sm:text-xs disabled:cursor-not-allowed disabled:bg-zion-canvas"
                    >
                      <option value="">Sem vínculo comercial</option>
                      {commercialOpportunitySelectOptions.map((opportunity) => (
                        <option key={opportunity.value} value={opportunity.value}>
                          {opportunity.label}
                          {opportunity.stage ? ` • ${opportunity.stage}` : ""}
                        </option>
                      ))}
                    </select>
                    <div className="mt-0.5 text-[11px] text-zion-muted">
                      {appointmentCreateForm.appointmentType !== "technical_visit"
                        ? "A projeção automática só se aplica a visita técnica."
                        : loadingLeadCommercialOpportunityOptions
                          ? "Carregando opportunities do lead..."
                          : appointmentCreateForm.leadId
                            ? "Seleção explícita. Nenhuma opportunity é inferida automaticamente."
                            : "Escolha primeiro o lead para selecionar uma opportunity válida."}
                    </div>
                  </div>

                  <div className="grid gap-3 md:grid-cols-2">
                    <DateTimePickerField
                      label="Início"
                      timezoneName={scheduleTimezoneName}
                      dateValue={extractDatePart(blockForm.startAt)}
                      timeValue={extractTimePart(blockForm.startAt)}
                      onDateChange={(nextDate) =>
                        setBlockForm((prev) => ({
                          ...prev,
                          startAt: combineDateAndTime(
                            nextDate,
                            extractTimePart(prev.startAt)
                          ),
                        }))
                      }
                      onTimeChange={(nextTime) =>
                        setBlockForm((prev) => ({
                          ...prev,
                          startAt: combineDateAndTime(
                            extractDatePart(prev.startAt),
                            nextTime
                          ),
                        }))
                      }
                    />

                    <DateTimePickerField
                      label="Fim"
                      timezoneName={scheduleTimezoneName}
                      dateValue={extractDatePart(blockForm.endAt)}
                      timeValue={extractTimePart(blockForm.endAt)}
                      onDateChange={(nextDate) =>
                        setBlockForm((prev) => ({
                          ...prev,
                          endAt: combineDateAndTime(
                            nextDate,
                            extractTimePart(prev.endAt)
                          ),
                        }))
                      }
                      onTimeChange={(nextTime) =>
                        setBlockForm((prev) => ({
                          ...prev,
                          endAt: combineDateAndTime(
                            extractDatePart(prev.endAt),
                            nextTime
                          ),
                        }))
                      }
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-zion-brand">
                      Observações
                    </label>
                    <textarea
                      value={blockForm.notes}
                      onChange={(e) =>
                        setBlockForm((prev) => ({
                          ...prev,
                          notes: e.target.value,
                        }))
                      }
                      rows={5}
                      className="min-h-11 w-full rounded-xl border border-zion-border px-2.5 py-2 text-base outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 sm:min-h-0 sm:text-xs"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2">
                    <button
                      onClick={() => void saveNewBlock()}
                      disabled={savingBlock}
                      className="rounded-lg bg-[linear-gradient(90deg,#061632_0%,#0B315D_50%,#174C85_100%)] min-h-11 px-3 py-2 text-sm sm:min-h-0 sm:py-2 sm:text-xs font-semibold text-white hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50 shadow-sm sm:px-5"
                    >
                      {savingBlock ? "Salvando..." : "Salvar bloqueio"}
                    </button>

                    <button
                      onClick={closeCreateBlockPanel}
                      disabled={savingBlock}
                      className="rounded-lg bg-zion-surface min-h-11 px-3 py-2 text-sm sm:min-h-0 sm:py-2 sm:text-xs font-semibold text-zion-brand ring-1 ring-zion-border hover:bg-zion-selected/50 disabled:cursor-not-allowed disabled:opacity-50 shadow-sm sm:px-4"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {createAppointmentOpen ? (
          <div
            className="fixed inset-0 z-50 flex justify-end bg-slate-950/35"
            onClick={closeCreateAppointmentPanel}
          >
            <div data-agenda-dialog="agenda-appointment-title"
              className="flex h-dvh w-full min-w-0 max-w-full flex-col overflow-hidden bg-zion-surface shadow-[-12px_0_40px_rgba(15,23,42,0.14)] sm:h-full sm:max-w-[min(92vw,640px)]" role="dialog" aria-modal="true" aria-labelledby="agenda-appointment-title"
              ref={createAppointmentDialogRef}
              tabIndex={-1}
              onClick={(event) => event.stopPropagation()}
              onKeyDown={(event) => {
                if (event.key === "Tab") {
                  handleScheduleDialogTab(event);
                  return;
                }
                if (event.key !== "Escape") return;
                event.preventDefault();
                event.stopPropagation();
                closeCreateAppointmentPanel();
              }}
            >
              <div className="flex items-start justify-between border-b border-zion-border px-5 py-3.5 bg-zion-surface">
                <div>
                  <div className="text-xs font-semibold text-zion-muted">
                    Novo compromisso
                  </div>
                  <h3 id="agenda-appointment-title" className="mt-0.5 text-xl font-bold text-zion-brand">
                    Criar compromisso manual
                  </h3>
                </div>

                <button
                  type="button"
                  onClick={closeCreateAppointmentPanel}
                  className="rounded-lg bg-zion-surface min-h-11 px-3 py-2 text-sm sm:min-h-0 sm:py-1.5 sm:text-xs font-semibold text-zion-brand ring-1 ring-zion-border hover:bg-zion-selected/50"
                >
                  Fechar
                </button>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 sm:px-5">
                {appointmentCreateErrorText ? (
                  <div className="mb-4 rounded-xl bg-red-50 p-4 text-sm text-red-800 ring-1 ring-red-200">
                    <div>{appointmentCreateErrorText}</div>
                    {appointmentCreateStorageWarning ? (
                      <div className="mt-2 font-semibold">{appointmentCreateStorageWarning}</div>
                    ) : null}
                    {appointmentCreateRecoveryState ? (
                      <button
                        type="button"
                        onClick={discardAppointmentCreateRecovery}
                        className="mt-2 font-semibold underline underline-offset-2"
                      >
                        Descartar tentativa e iniciar novo agendamento
                      </button>
                    ) : null}
                  </div>
                ) : null}

                <div className="space-y-2.5">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-zion-brand">
                      Título
                    </label>
                    <input
                      value={appointmentCreateForm.title}
                      onChange={(e) =>
                        setAppointmentCreateForm((prev) => ({
                          ...prev,
                          title: e.target.value,
                        }))
                      }
                      placeholder="Ex.: Visita técnica na casa do cliente"
                      className="min-h-11 w-full rounded-lg border border-zion-border px-2.5 py-1.5 text-base outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 sm:min-h-0 sm:text-xs"
                    />
                  </div>

                  <div className="grid gap-3 md:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-zion-brand">
                        Tipo
                      </label>
                      <select
                        value={appointmentCreateForm.appointmentType}
                        onChange={(e) => {
                            const nextAppointmentType = e.target.value;
                            const addressWasManual =
                              appointmentAddressSourceRef.current === "manual";

                            customerLocationRequestIdRef.current += 1;
                            setAppointmentCustomerLocationHint(null);

                            appointmentAddressSourceRef.current =
                              addressWasManual ? "manual" : "empty";

                            setAppointmentCreateForm((prev) => ({
                              ...prev,
                              appointmentType: nextAppointmentType,
                              commercialOpportunityId: "",
                              addressText: addressWasManual
                                ? prev.addressText
                                : "",
                            }));

                            if (
                              nextAppointmentType !== "technical_visit" &&
                              appointmentCreateForm.leadId &&
                              !addressWasManual
                            ) {
                              void loadAppointmentCustomerLocation({
                                leadId: appointmentCreateForm.leadId,
                              });
                            }
                          }}
                        className="min-h-11 w-full rounded-lg border border-zion-border px-2.5 py-1.5 text-base outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 sm:min-h-0 sm:text-xs"
                      >
                        <option value="technical_visit">Visita técnica</option>
                        <option value="installation">Instalação</option>
                        <option value="follow_up">Retorno</option>
                        <option value="meeting">Reunião</option>
                        <option value="measurement">Medição</option>
                        <option value="maintenance">Manutenção</option>
                        <option value="post_sale">Pós-venda</option>
                        <option value="other">Outro</option>
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-zion-brand">
                        Status inicial
                      </label>
                      <select
                        value={appointmentCreateForm.status}
                        onChange={(e) =>
                          setAppointmentCreateForm((prev) => ({
                            ...prev,
                            status: e.target.value,
                          }))
                        }
                        className="min-h-11 w-full rounded-lg border border-zion-border px-2.5 py-1.5 text-base outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 sm:min-h-0 sm:text-xs"
                      >
                        <option value="scheduled">Agendado</option>
                        <option value="rescheduled">Remarcado</option>
                        <option value="completed">Concluído</option>
                        <option value="cancelled">Cancelado</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid gap-3 md:grid-cols-2">
                    <DateTimePickerField
                      label="Início"
                      timezoneName={scheduleTimezoneName}
                      dateValue={extractDatePart(appointmentCreateForm.scheduledStart)}
                      timeValue={extractTimePart(appointmentCreateForm.scheduledStart)}
                      onDateChange={(nextDate) =>
                        setAppointmentCreateForm((prev) => ({
                          ...prev,
                          scheduledStart: combineDateAndTime(
                            nextDate,
                            extractTimePart(prev.scheduledStart)
                          ),
                        }))
                      }
                      onTimeChange={(nextTime) =>
                        setAppointmentCreateForm((prev) => ({
                          ...prev,
                          scheduledStart: combineDateAndTime(
                            extractDatePart(prev.scheduledStart),
                            nextTime
                          ),
                        }))
                      }
                    />

                    <DateTimePickerField
                      label="Fim"
                      timezoneName={scheduleTimezoneName}
                      dateValue={extractDatePart(appointmentCreateForm.scheduledEnd)}
                      timeValue={extractTimePart(appointmentCreateForm.scheduledEnd)}
                      onDateChange={(nextDate) =>
                        setAppointmentCreateForm((prev) => ({
                          ...prev,
                          scheduledEnd: combineDateAndTime(
                            nextDate,
                            extractTimePart(prev.scheduledEnd)
                          ),
                        }))
                      }
                      onTimeChange={(nextTime) =>
                        setAppointmentCreateForm((prev) => ({
                          ...prev,
                          scheduledEnd: combineDateAndTime(
                            extractDatePart(prev.scheduledEnd),
                            nextTime
                          ),
                        }))
                      }
                    />
                  </div>

                  <div className="grid gap-3 md:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-zion-brand">
                        Lead vinculado
                      </label>
                      <select
                        value={appointmentCreateForm.leadId}
                        onChange={(e) => handleAppointmentLeadChange(e.target.value)}
                        className="min-h-11 w-full rounded-lg border border-zion-border px-2.5 py-1.5 text-base outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 sm:min-h-0 sm:text-xs"
                      >
                        <option value="">Sem vínculo manual</option>
                        {leadOptions.map((lead) => (
                          <option key={lead.leadId} value={lead.leadId}>
                            {lead.leadName}{lead.leadState ? ` • ${lead.leadState}` : ""}
                          </option>
                        ))}
                      </select>
                      <div className="mt-0.5 text-[11px] text-zion-muted">
                        {loadingLeadOptions
                          ? "Carregando leads da loja..."
                          : createLeadConversationState.status === "loading"
                          ? "Buscando a conversa mais recente desse lead..."
                          : selectedLeadOption
                          ? `Telefone: ${formatPhone(selectedLeadOption.leadPhone)}${createLeadConversationState.status === "resolved" ? " • Conversa conectada" : ""}`
                          : "Opcional. Ao escolher um lead, nome e telefone podem ser preenchidos automaticamente."}
                      </div>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-zion-brand">
                        Conversa vinculada
                      </label>
                      <input
                        value={effectiveCreateConversationId}
                        readOnly
                        placeholder="Será preenchida automaticamente pelo lead"
                        className="min-h-11 w-full rounded-lg border border-zion-border bg-zion-canvas px-2.5 py-1.5 text-base text-zion-muted outline-none sm:min-h-0 sm:text-xs"
                      />
                      <div className="mt-0.5 text-[11px] text-zion-muted">
                        {createLeadConversationState.status === "loading"
                          ? "Buscando a conversa mais recente desse lead..."
                          : createLeadConversationState.status === "resolved"
                          ? createLeadConversationState.isHumanActive
                            ? "Conversa conectada com humano ativo neste momento."
                            : createLeadConversationState.lastMessageAt
                            ? `Conversa conectada • Última mensagem em ${formatDateTime(createLeadConversationState.lastMessageAt, scheduleTimezoneName)}`
                            : "Conversa conectada."
                          : ""}
                      </div>
                    </div>
                  </div>

                  {appointmentCreateForm.appointmentType === "technical_visit" ? (
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-zion-brand">
                        Oportunidade vinculada
                      </label>
                      <select
                        value={appointmentCreateForm.commercialOpportunityId}
                        onChange={(e) => {
                            const commercialOpportunityId = e.target.value;

                            customerLocationRequestIdRef.current += 1;
                            setAppointmentCustomerLocationHint(null);
                            appointmentAddressSourceRef.current = "empty";

                            setAppointmentCreateForm((prev) => ({
                              ...prev,
                              commercialOpportunityId,
                              addressText: "",
                            }));

                            if (
                              commercialOpportunityId &&
                              appointmentCreateForm.leadId
                            ) {
                              void loadAppointmentCustomerLocation({
                                leadId: appointmentCreateForm.leadId,
                                commercialOpportunityId,
                              });
                            }
                          }}
                        disabled={!appointmentCreateForm.leadId}
                        className="min-h-11 w-full rounded-lg border border-zion-border px-2.5 py-1.5 text-base outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 sm:min-h-0 sm:text-xs disabled:cursor-not-allowed disabled:bg-zion-canvas"
                      >
                        <option value="">
                          Selecione a oportunidade comercial
                        </option>
                        {commercialOpportunitySelectOptions.map((opportunity) => (
                          <option
                            key={opportunity.value}
                            value={opportunity.value}
                          >
                            {opportunity.stage
                              ? `${opportunity.stage} • ${opportunity.label}`
                              : opportunity.label}
                          </option>
                        ))}
                      </select>
                      <div className="mt-0.5 text-[11px] text-zion-muted">
                        {!appointmentCreateForm.leadId
                          ? "Escolha primeiro o lead para listar as opportunities compatíveis."
                          : loadingLeadCommercialOpportunityOptions
                            ? "Carregando opportunities compatíveis com o lead e a conversa selecionados..."
                            : commercialOpportunitySelectOptions.length > 0
                              ? "Seleção explícita. Nenhuma opportunity é inferida automaticamente."
                              : "Nenhuma opportunity compatível encontrada para o contexto atual."}
                      </div>
                    </div>
                  ) : null}

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-zion-brand">
                      Cliente
                    </label>
                    <input
                      value={appointmentCreateForm.customerName}
                      onChange={(e) =>
                        setAppointmentCreateForm((prev) => ({
                          ...prev,
                          customerName: e.target.value,
                        }))
                      }
                      placeholder="Nome do cliente"
                      className="min-h-11 w-full rounded-lg border border-zion-border px-2.5 py-1.5 text-base outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 sm:min-h-0 sm:text-xs"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-zion-brand">
                      Telefone
                    </label>
                    <input
                      value={appointmentCreateForm.customerPhone}
                      onChange={(e) =>
                        setAppointmentCreateForm((prev) => ({
                          ...prev,
                          customerPhone: applyPhoneMask(e.target.value),
                        }))
                      }
                      placeholder="(11) 99999-9999"
                      inputMode="numeric"
                      className="min-h-11 w-full rounded-lg border border-zion-border px-2.5 py-1.5 text-base outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 sm:min-h-0 sm:text-xs"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-zion-brand">
                      Endereço
                    </label>
                    <input
                      value={appointmentCreateForm.addressText}
                      onChange={(e) => {
                          customerLocationRequestIdRef.current += 1;
                          appointmentAddressSourceRef.current = "manual";
                          setAppointmentCustomerLocationHint(null);

                          setAppointmentCreateForm((prev) => ({
                            ...prev,
                            addressText: e.target.value,
                          }));
                        }}
                      placeholder="Endereço do atendimento"
                      className="min-h-11 w-full rounded-lg border border-zion-border px-2.5 py-1.5 text-base outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 sm:min-h-0 sm:text-xs"
                    />
                      {appointmentCustomerLocationHint ? (
                        <div className="mt-1 text-[11px] text-zion-muted">
                          {appointmentCustomerLocationHint}
                        </div>
                      ) : null}
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-zion-brand">
                      Observações
                    </label>
                    <textarea
                      value={appointmentCreateForm.notes}
                      onChange={(e) =>
                        setAppointmentCreateForm((prev) => ({
                          ...prev,
                          notes: e.target.value,
                        }))
                      }
                      rows={5}
                      className="min-h-11 w-full rounded-xl border border-zion-border px-2.5 py-2 text-base outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 sm:min-h-0 sm:text-xs"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zion-border pt-3">
                    <button
                      onClick={closeCreateAppointmentPanel}
                      disabled={savingAppointmentCreate}
                      className="rounded-lg bg-zion-surface min-h-11 px-3 py-2 text-sm sm:min-h-0 sm:py-2 sm:text-xs font-semibold text-zion-brand ring-1 ring-zion-border hover:bg-zion-selected/50 disabled:cursor-not-allowed disabled:opacity-50 shadow-sm sm:px-4"
                    >
                      Cancelar
                    </button>

                    <button
                      onClick={() => void saveNewAppointment()}
                      disabled={savingAppointmentCreate}
                      className="rounded-lg bg-[linear-gradient(90deg,#061632_0%,#0B315D_50%,#174C85_100%)] min-h-11 px-3 py-2 text-sm sm:min-h-0 sm:py-2 sm:text-xs font-semibold text-white hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50 shadow-sm inline-flex items-center justify-center gap-2 sm:px-5"
                    ><svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18M12 13v5M9.5 15.5h5"/></svg>
                      {savingAppointmentCreate ? "Salvando..." : "Salvar compromisso"}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
