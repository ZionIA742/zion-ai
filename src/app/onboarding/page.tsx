"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useRouter, useSearchParams } from "next/navigation";
import OrgGuard from "../../components/OrgGuard";
import { StoreProvider, useStoreContext } from "../../components/StoreProvider";
import { supabase } from "@/lib/supabaseBrowser";
import {
  createStoreStrategySettingsInputFromSources,
  normalizeStoreStrategySettingsInput,
  type StoreStrategySettingsInput,
  type StoreStrategySettingsRow,
} from "@/lib/store-strategy-settings";
import {
  ensureFacebookSdkLoaded,
  getMetaEmbeddedSignupConfig,
  type MetaEmbeddedSignupSession,
} from "@/lib/client/meta-embedded-signup";
import { useMetaEmbeddedSignupAttempt } from "@/lib/client/use-meta-embedded-signup-attempt";
import {
  EMBEDDED_SIGNUP_SUBMISSION_TIMEOUT_MS,
  enrichEmbeddedSignupSessionWithBackendIdentity,
  isEmbeddedSignupStatusForSession,
  isEmbeddedSignupResponseUncertain,
  recoverEmbeddedSignupStatus,
} from "@/lib/client/embedded-signup-recovery";
import { formatOfficialWhatsappDisplay } from "./whatsapp-display";
import { useOnboardingScope } from "./onboarding-scope";

type AnswersMap = Record<string, unknown>;

type Option = {
  value: string;
  label: string;
  hint?: string;
};

type Step1FormData = {
  store_display_name: string;
  store_description: string;
  city: string;
  state: string;
};

type Step2FormData = {
  store_services: string[];
  store_services_other: string;
  brands_worked: string[];
  brands_worked_other: string;
};

type Step3FormData = {
  responsible_name: string;
  responsible_whatsapp: string;
};

type CanonicalPrimaryResponsible = {
  name?: string | null;
  whatsappNumber?: string | null;
  role?: string | null;
};

type StorePrimaryResponsibleApiResponse = {
  ok: boolean;
  responsible?: CanonicalPrimaryResponsible | null;
  error?: string;
  message?: string;
};

type StoreWhatsappStatusApiResponse = {
  ok: boolean;
  connected?: boolean;
  provider?: string | null;
  status?: string | null;
  isActive?: boolean;
  displayPhoneNumber?: string | null;
  phoneNumberId?: string | null;
  whatsappBusinessAccountId?: string | null;
  lastInboundAt?: string | null;
  lastOutboundAt?: string | null;
  lastSafeError?: string | null;
  operationalState?: string | null;
  attentionRequired?: boolean;
  error?: string;
  message?: string;
};

function isKnownWhatsappOperationalUnavailability(
  response: Response,
  result: StoreWhatsappStatusApiResponse | null,
): boolean {
  if (response.ok || !result) return false;

  const safeMessage = cleanText(result.message);
  return Boolean(
    result.ok === false &&
      safeMessage &&
      (response.status === 400 || response.status === 401 || response.status === 403),
  );
}

const WHATSAPP_STATUS_UNAVAILABLE_MESSAGE =
  "Nao foi possivel confirmar a conexao oficial do WhatsApp da loja.";
const EMBEDDED_SIGNUP_REJECTED_MESSAGE =
  "A Meta recusou a conexao. Reinicie o Embedded Signup para tentar novamente.";
const EMBEDDED_SIGNUP_STATUS_NOT_CONFIRMED_MESSAGE =
  "A conexao foi recebida, mas o status oficial ainda nao confirmou o WhatsApp ativo.";
const EMBEDDED_SIGNUP_READINESS_NOT_CONFIRMED_MESSAGE =
  "A conexao foi recebida, mas a ativacao da loja ainda nao foi confirmada.";
const EMBEDDED_SIGNUP_GENERIC_ERROR_MESSAGE =
  "Nao foi possivel concluir a conexao com a Meta. Reinicie o Embedded Signup.";
const META_RECOVERY_ORGANIZATION_ID = "fbd4afaa-4958-4663-9234-98589ab322c7";
const META_RECOVERY_STORE_ID = "54fb81f4-92e5-463a-af6c-fc1544ea4b04";
const META_RECOVERY_WABA_ID = "1642288770859048";
const META_RECOVERY_PHONE_NUMBER_ID = "1322472314288518";

function isWhatsappStatusConnected(status: StoreWhatsappStatusApiResponse | null) {
  const normalizedStatus = cleanText(status?.status).toLowerCase();

  return Boolean(
    status?.connected &&
      status?.isActive &&
      normalizedStatus === "active" &&
      cleanText(status?.displayPhoneNumber),
  );
}

function mapEmbeddedSignupError(error: unknown) {
  const code = error instanceof Error ? error.message : "";

  if (code.startsWith("EMBEDDED_SIGNUP_SCENARIO:")) {
    return code.split(":").slice(2).join(":") || EMBEDDED_SIGNUP_GENERIC_ERROR_MESSAGE;
  }

  switch (code) {
    case "EMBEDDED_SIGNUP_BACKEND_REJECTED":
      return EMBEDDED_SIGNUP_REJECTED_MESSAGE;
    case "WHATSAPP_STATUS_NOT_CONFIRMED":
      return EMBEDDED_SIGNUP_STATUS_NOT_CONFIRMED_MESSAGE;
    case "EMBEDDED_SIGNUP_ACTION_REQUIRED":
      return "A Meta exige uma etapa adicional para esta conexao. Nenhuma integracao foi marcada como ativa; siga a orientacao da loja ou procure o suporte.";
    case "EMBEDDED_SIGNUP_PENDING_OPERATION_INVALID":
      return "A Meta retornou uma operacao pendente inconsistente. Nenhuma integracao foi alterada; procure o suporte.";
    case "ONBOARDING_READINESS_NOT_CONFIRMED":
      return EMBEDDED_SIGNUP_READINESS_NOT_CONFIRMED_MESSAGE;
    default:
      return EMBEDDED_SIGNUP_GENERIC_ERROR_MESSAGE;
  }
}

function readEmbeddedSignupScenarioMessage(result: {
  message?: string;
  connectionScenario?: string;
} | null) {
  const scenario = cleanText(result?.connectionScenario);
  const message = cleanText(result?.message);
  return scenario && message ? `EMBEDDED_SIGNUP_SCENARIO:${scenario}:${message}` : null;
}

type PendingEmbeddedSignupOperation = {
  scenario: "zion_number_change_required";
  requestId: string;
  status: string;
  activeIntegrationId: string | null;
  candidate: {
    phoneNumberId: string;
    whatsappBusinessAccountId: string;
    displayPhoneNumber: string;
    isActive: false;
  };
};

type EmbeddedSignupDiagnostic = {
  attemptId: number;
  phase: string;
  reason: string;
  mode: "standard" | "business_app_coexistence" | null;
  oauthCodePresent: boolean;
  metaEvent: string;
  httpStatus: number | null;
  outcome: "pending" | "success" | "failed";
};

function formatEmbeddedSignupDiagnostic(diagnostic: EmbeddedSignupDiagnostic) {
  return [
    `attemptId=${diagnostic.attemptId}`,
    `phase=${diagnostic.phase}`,
    `reason=${diagnostic.reason}`,
    `mode=${diagnostic.mode || "unknown"}`,
    `oauthCodePresent=${diagnostic.oauthCodePresent ? "yes" : "no"}`,
    `metaEvent=${diagnostic.metaEvent}`,
    `httpStatus=${diagnostic.httpStatus === null ? "none" : diagnostic.httpStatus}`,
    `outcome=${diagnostic.outcome}`,
  ].join(" | ");
}

const STORE_SERVICE_OPTIONS: Option[] = [
  { value: "venda_piscinas", label: "Venda de piscinas" },
  { value: "venda_produtos_quimicos", label: "Produtos químicos" },
  { value: "venda_acessorios", label: "Acessórios" },
  { value: "instalacao_piscinas", label: "Instalação de piscinas" },
  { value: "visita_tecnica", label: "Visita técnica" },
  { value: "manutencao", label: "Manutenção / limpeza" },
  { value: "outro", label: "Outro produto ou serviço" },
];

const POOL_MARKET_BRAND_OPTIONS: Option[] = [
  { value: "iGUi", label: "iGUi" },
  { value: "Henrimar", label: "Henrimar" },
  { value: "Fiber", label: "Fiber" },
  { value: "Fibratec", label: "Fibratec" },
  { value: "Sodramar", label: "Sodramar" },
  { value: "Nautilus", label: "Nautilus" },
  { value: "Jacuzzi", label: "Jacuzzi" },
  { value: "Dancor", label: "Dancor" },
  { value: "Syllent", label: "Syllent" },
  { value: "Pooltec", label: "Pooltec" },
  { value: "AstralPool", label: "AstralPool" },
  { value: "Veico", label: "Veico" },
  { value: "Albacete", label: "Albacete" },
  { value: "Panozon", label: "Panozon" },
  { value: "Sibrape / Pentair", label: "Sibrape / Pentair" },
  { value: "HTH", label: "HTH" },
  { value: "Genco", label: "Genco" },
  { value: "Hidroall", label: "Hidroall" },
  { value: "Maresias", label: "Maresias" },
  { value: "CTX Professional", label: "CTX Professional" },
  { value: "outro", label: "Outra marca" },
];

function cleanText(value: unknown) {
  return String(value ?? "").trim();
}

function extractOnboardingStatus(value: unknown) {
  if (Array.isArray(value)) return extractOnboardingStatus(value[0]);
  if (value && typeof value === "object" && "status" in value) {
    return cleanText((value as { status?: unknown }).status).toLowerCase();
  }
  return cleanText(value).toLowerCase();
}

function mapOnboardingCompletionError(error: unknown) {
  const value = error as {
    code?: unknown;
    message?: unknown;
    details?: unknown;
    hint?: unknown;
  } | null;
  const raw = [
    value?.code,
    value?.message,
    value?.details,
    value?.hint,
  ]
    .map(cleanText)
    .join(" ");

  if (raw.includes("P19A_ONBOARDING_NOT_READY:STORE_NAME")) {
    return "Os dados da loja ainda não foram salvos. Revise a Etapa 1 e tente novamente.";
  }
  if (
    raw.includes("P19A_ONBOARDING_NOT_READY:STORE_DESCRIPTION") ||
    raw.includes("P19A_ONBOARDING_NOT_READY:CITY") ||
    raw.includes("P19A_ONBOARDING_NOT_READY:STATE")
  ) {
    return "Revise a Etapa 1 do onboarding e salve os dados essenciais da loja novamente.";
  }
  if (raw.includes("P19A_ONBOARDING_NOT_READY:STORE_SERVICES")) {
    return "Revise a Etapa 2 do onboarding e salve as atividades principais da loja novamente.";
  }
  if (
    raw.includes("P19A_ONBOARDING_NOT_READY:PRIMARY_RESPONSIBLE") ||
    raw.includes("P19A_ONBOARDING_NOT_READY:RESPONSIBLE_NAME") ||
    raw.includes("P19A_ONBOARDING_NOT_READY:RESPONSIBLE_WHATSAPP")
  ) {
    return "Revise a Etapa 3 do onboarding e salve o responsável principal novamente.";
  }
  if (raw.includes("P19A_ONBOARDING_NOT_READY:WHATSAPP_COMMERCIAL")) {
    return "O WhatsApp comercial ainda não está pronto. Confira a conexão oficial e tente novamente.";
  }

  return "Não foi possível confirmar todos os dados essenciais salvos. Revise as etapas do onboarding e tente novamente.";
}

function parseArrayAnswer(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String).filter(Boolean);
  if (typeof value === "string") {
    return value
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

function normalizeOptionToken(value: unknown) {
  return cleanText(value).toLocaleLowerCase("pt-BR");
}

function resolveMultiChoiceFromStored(value: unknown, options: Option[]) {
  const storedValues = parseArrayAnswer(value);
  const selected: string[] = [];
  const otherValues: string[] = [];

  for (const item of storedValues) {
    const normalizedItem = normalizeOptionToken(item);
    const matched = options.find(
      (option) =>
        option.value !== "outro" &&
        (normalizeOptionToken(option.value) === normalizedItem ||
          normalizeOptionToken(option.label) === normalizedItem),
    );

    if (matched) {
      if (!selected.includes(matched.value)) selected.push(matched.value);
    } else if (item) {
      otherValues.push(item);
    }
  }

  if (otherValues.length > 0) selected.push("outro");
  return { selected, other: otherValues.join(", ") };
}

function resolveMultiChoiceText(values: string[], other: string, options: Option[]) {
  return [
    ...values
      .filter((value) => value !== "outro")
      .map((value) => options.find((option) => option.value === value)?.label || value),
    values.includes("outro") ? cleanText(other) : "",
  ]
    .filter(Boolean)
    .join(", ");
}

function normalizeWhatsappDigits(value: string) {
  let digits = value.replace(/[^\d]/g, "");
  if (digits.startsWith("55")) digits = digits.slice(2);
  digits = digits.slice(0, 11);
  return digits ? `55${digits}` : "";
}

function formatWhatsappInput(value: string) {
  const canonical = normalizeWhatsappDigits(value);
  if (!canonical) return "";

  const national = canonical.slice(2);
  const ddd = national.slice(0, 2);
  const local = national.slice(2);

  if (!ddd) return "+55";
  if (!local) return `+55 ${ddd}`;

  if (local.length <= 4) return `+55 ${ddd} ${local}`;

  const splitAt = local.length > 8 ? local.length - 4 : 4;
  return `+55 ${ddd} ${local.slice(0, splitAt)}-${local.slice(splitAt)}`;
}

function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}

function persistToLocalStorageSafe(key: string, value: string) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, value);
  } catch (error) {
    console.error("[OnboardingPage] localStorage setItem error:", error);
  }
}

function removeFromLocalStorageSafe(key: string) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(key);
  } catch (error) {
    console.error("[OnboardingPage] localStorage removeItem error:", error);
  }
}

function OnboardingIcon({ name, className = "h-5 w-5" }: { name: string | number; className?: string }) {
  const shapes: Record<string, string[]> = {
    "1": ["M3 9l2-5h14l2 5","M3 9v3a2.25 2.25 0 0 0 4.5 0 2.25 2.25 0 0 0 4.5 0 2.25 2.25 0 0 0 4.5 0 2.25 2.25 0 0 0 4.5 0V9H3","M5 14v7h14v-7M10 21v-5h4v5"],
    "2": ["m12 3 9 5-9 5-9-5 9-5Z","M3 8v8l9 5 9-5V8M12 13v8M7.5 5.5l9 5"],
    "3": ["M15 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z","M3 21v-2a7 7 0 0 1 11-5.74","m16 18 2 2 4-5"],
    "4": ["M20.7 11.6a8.6 8.6 0 0 1-12.8 7.5L3 21l1.7-4.9a8.6 8.6 0 1 1 16-4.5Z", "M8.5 7.5c-.7.2-1 1.2-.6 2.4.8 2.7 3 4.7 5.7 5.4 1 .2 2-.3 2.2-1.2l.2-.8-2.5-1.2-.8 1c-1.4-.6-2.4-1.6-3-3l.9-.9L9.5 7l-1 .5Z"],
    venda_piscinas: ["M7 13V5a2 2 0 0 1 4 0v1M15 13V5a2 2 0 0 1 4 0v1M7 8h8M7 11h8","M2 16c2-2 4-2 6 0s4 2 6 0 4-2 8 0M2 20c2-2 4-2 6 0s4 2 6 0 4-2 8 0"],
    venda_produtos_quimicos: ["M9 3h6M10 3v7l-6 9a1 1 0 0 0 1 2h14a1 1 0 0 0 1-2l-6-9V3","M7 16h10M10 18h.01M14 13h.01"],
    venda_acessorios: ["M3 7h18v13H3zM8 7V4h8v3M3 12h18M10 11v3h4v-3"],
    instalacao_piscinas: ["M14.7 6.3a5 5 0 0 0-6.4 6.4l-5.6 5.6a2.1 2.1 0 0 0 3 3l5.6-5.6a5 5 0 0 0 6.4-6.4l-3 3-3-3 3-3Z"],
    visita_tecnica: ["M9 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-3","M9 2h6v5H9z","m8 15 3 3 5-6"],
    manutencao: ["M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z","M10 2h4l.7 3 2 .9 2.7-1.6 2 3.5-2.3 2v2.4l2.3 2-2 3.5-2.7-1.6-2 .9-.7 3h-4l-.7-3-2-.9-2.7 1.6-2-3.5 2.3-2V9.8l-2.3-2 2-3.5L7.3 6l2-.9L10 2Z"],
    outro: ["M12 5v14M5 12h14"],
    back: ["M19 12H5m7-7-7 7 7 7"], next: ["M5 12h14m-7-7 7 7-7 7"],
    check: ["m5 12 4 4L19 6"], refresh: ["M20 11a8 8 0 0 0-14-5L3 9m0-6v6h6M4 13a8 8 0 0 0 14 5l3-3m0 6v-6h-6"],
    globe: ["M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM2 12h20M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20Z"],
    document: ["M6 3h8l4 4v14H6zM14 3v5h4M9 12h6M9 16h6"]
  };
  if (String(name) === "4") {
    return (
      <svg aria-hidden="true" className={className} viewBox="0 0 16 16" fill="currentColor">
        <path d="M13.601 2.326A7.854 7.854 0 0 0 8.012 0C3.65 0 .1 3.55.1 7.913c0 1.395.364 2.757 1.057 3.957L.034 16l4.225-1.108a7.9 7.9 0 0 0 3.75.956h.003c4.36 0 7.91-3.55 7.91-7.913a7.86 7.86 0 0 0-2.321-5.609ZM8.012 14.51a6.57 6.57 0 0 1-3.35-.917l-.24-.142-2.507.657.67-2.445-.158-.251a6.57 6.57 0 0 1-1.005-3.5c0-3.626 2.95-6.576 6.592-6.576a6.54 6.54 0 0 1 4.65 1.926 6.54 6.54 0 0 1 1.925 4.65c-.002 3.638-2.952 6.597-6.577 6.597Z" />
        <path d="M11.62 9.548c-.197-.099-1.17-.577-1.35-.643-.182-.066-.313-.099-.446.1-.132.197-.51.642-.625.775-.116.132-.23.148-.428.049-.197-.1-.834-.307-1.59-.98-.588-.524-.985-1.171-1.1-1.37-.116-.197-.013-.304.086-.402.09-.09.198-.23.297-.346.099-.116.132-.198.198-.33.066-.132.033-.247-.017-.346-.049-.099-.445-1.073-.61-1.47-.16-.385-.324-.333-.445-.339l-.38-.007c-.132 0-.346.05-.528.247-.181.198-.693.677-.693 1.65 0 .974.71 1.914.81 2.046.098.132 1.397 2.134 3.385 2.992.473.204.843.326 1.13.418.475.151.908.13 1.25.079.38-.057 1.17-.479 1.334-.94.165-.462.165-.858.116-.94-.05-.083-.182-.132-.38-.232Z" />
      </svg>
    );
  }
  return (
    <svg aria-hidden="true" className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.85} strokeLinecap="round" strokeLinejoin="round">
      {(shapes[String(name)] ?? shapes.outro).map((d) => <path key={d} d={d} />)}
    </svg>
  );
}

function StepBadge({
  step,
  currentStep,
  title,
  onClick,
}: {
  step: number;
  currentStep: number;
  title: string;
  onClick: () => void;
}) {
  const active = step === currentStep;

  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        "flex min-h-[72px] min-w-0 items-center gap-3 rounded-xl border px-3 py-3 text-left shadow-sm transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zion-accent sm:px-4",
        active
          ? "border-zion-primary bg-[linear-gradient(90deg,#061632_0%,#0B315D_50%,#174C85_100%)] text-white shadow-md"
          : "border-zion-border bg-white text-zion-ink hover:bg-zion-selected/40",
      )}
    >
      <span className={cx("flex h-10 w-10 shrink-0 items-center justify-center rounded-lg", active ? "border border-white/15 bg-white/10 text-white" : "bg-zion-selected/60 text-zion-accent")}><OnboardingIcon name={step} /></span>
      <div className="min-w-0">
        <p className={cx("text-xs font-medium", active ? "text-blue-100" : "text-zion-muted")}>Etapa {step}</p>
        <p className="mt-0.5 text-sm font-semibold leading-tight">{title}</p>
      </div>
    </button>
  );
}

function SectionTitle({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="mb-2">
      <h2 className="text-sm font-semibold text-zion-ink">{title}</h2>
      {hint ? <p className="mt-1 text-sm leading-5 text-zion-muted">{hint}</p> : null}
    </div>
  );
}

function InfoBlock({
  title,
  description,
  tone = "subtle",
}: {
  title: string;
  description: string;
  tone?: "subtle" | "warning" | "success";
}) {
  return (
    <div
      className={cx(
        "rounded-xl border px-4 py-3",
        tone === "warning" && "border-amber-300 bg-amber-50 text-amber-900",
        tone === "success" && "border-emerald-200 bg-emerald-50 text-emerald-900",
        tone === "subtle" && "border-gray-200 bg-gray-50 text-gray-700",
      )}
    >
      <p className="text-sm font-semibold">{title}</p>
      <p className="mt-1 text-sm leading-6">{description}</p>
    </div>
  );
}

function SelectorGrid({
  options,
  selectedValues,
  onToggle,
  columns = "md:grid-cols-2",
}: {
  options: Option[];
  selectedValues: string[];
  onToggle: (value: string) => void;
  columns?: string;
}) {
  return (
    <div className={cx("grid grid-cols-1 gap-2", columns)}>
      {options.map((option) => {
        const selected = selectedValues.includes(option.value);
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onToggle(option.value)}
            className={cx(
              "min-h-12 rounded-lg border px-3.5 py-2.5 text-left transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zion-accent",
              selected
                ? "border-blue-300 bg-zion-selected/55 text-zion-ink"
                : "border-zion-border bg-white text-zion-ink hover:bg-zion-canvas",
            )}
          >
            <div className="flex items-center gap-3">
              <OnboardingIcon name={option.value} className="h-5 w-5 shrink-0 text-zion-primary" />
              <span className={cx("order-last ml-auto inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border", selected ? "border-zion-accent bg-zion-accent text-white" : "border-zion-border bg-white text-transparent")}>
                ✓
              </span>
              <div>
                <p className="text-sm font-semibold">{option.label}</p>
                {option.hint ? (
                  <p className={cx("mt-1 text-xs", selected ? "text-zion-muted" : "text-zion-muted")}>
                    {option.hint}
                  </p>
                ) : null}
              </div>
            </div>
          </button>
        );
      })}
    </div>
  );
}

function BrandSelectList({
  values,
  onChange,
  otherValue,
  onOtherChange,
}: {
  values: string[];
  onChange: (values: string[]) => void;
  otherValue: string;
  onOtherChange: (value: string) => void;
}) {
  const rows = values.length > 0 ? values : [""];

  function updateRow(index: number, value: string) {
    const next = [...rows];
    next[index] = value;
    onChange(next);
  }

  function addRow() {
    onChange([...rows, ""]);
  }

  const hasOther = rows.includes("outro");

  return (
    <div className="grid grid-cols-1 items-start gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
      {rows.map((value, index) => (
        <select
          key={`brand-row-${index}`}
          value={value}
          onChange={(event) => updateRow(index, event.target.value)}
          className="w-full rounded-lg border border-zion-border bg-white px-4 py-2.5 text-base text-zion-ink outline-none transition focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 sm:text-sm"
        >
          <option value="">Selecione uma marca</option>
          {POOL_MARKET_BRAND_OPTIONS.map((option) => (
            <option
              key={option.value}
              value={option.value}
              disabled={
                option.value !== value &&
                option.value !== "outro" &&
                rows.includes(option.value)
              }
            >
              {option.label}
            </option>
          ))}
        </select>
      ))}

      <button
        type="button"
        onClick={addRow}
        className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-zion-border bg-white px-4 py-2.5 text-sm font-semibold text-zion-ink transition hover:bg-zion-selected/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zion-accent disabled:opacity-60 col-span-full justify-self-start"
      >
        + Adicionar mais uma marca
      </button>

      {hasOther ? (
        <input
          type="text"
          value={otherValue}
          onChange={(event) => onOtherChange(event.target.value)}
          className="w-full rounded-lg border border-zion-border bg-white px-4 py-2.5 text-base text-zion-ink outline-none transition focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 col-span-full"
          placeholder="Qual é a outra marca? Se forem várias, separe por vírgula."
        />
      ) : null}
    </div>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid min-w-0 content-start gap-0.5 border-b border-zion-border/70 py-2.5">
      <span className="text-xs text-zion-muted">{label}</span>
      <span className="break-words text-sm font-semibold text-zion-ink">{value || "Não definido"}</span>
    </div>
  );
}

function OnboardingContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { activeStore, organizationId, loading: storeLoading, refreshStores } = useStoreContext();
  const {
    key: onboardingScopeKey,
    capture: captureOnboardingScope,
    isCurrent: isCurrentOnboardingScope,
  } = useOnboardingScope(organizationId, activeStore?.id ?? null);

  const [currentStep, setCurrentStep] = useState(1);
  const [saving, setSaving] = useState(false);
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [answers, setAnswers] = useState<AnswersMap>({});
  const [onboardingStatus, setOnboardingStatus] = useState("");
  const [strategySettings, setStrategySettings] = useState<StoreStrategySettingsRow | null>(null);
  const [primaryResponsible, setPrimaryResponsible] = useState<CanonicalPrimaryResponsible | null>(null);
  const [whatsappStatus, setWhatsappStatus] = useState<StoreWhatsappStatusApiResponse | null>(null);
  const [whatsappStatusLoading, setWhatsappStatusLoading] = useState(false);
  const [whatsappStatusError, setWhatsappStatusError] = useState<string | null>(null);
  const [embeddedSignupCode, setEmbeddedSignupCode] = useState("");
  const [embeddedSignupIntent, setEmbeddedSignupIntent] = useState<"connect" | "verify-existing">("connect");
  const [embeddedSignupSession, setEmbeddedSignupSession] =
    useState<MetaEmbeddedSignupSession | null>(null);
  const [embeddedSignupLoading, setEmbeddedSignupLoading] = useState(false);
  const [embeddedSignupSubmitting, setEmbeddedSignupSubmitting] = useState(false);
  const embeddedSignupSubmittingRef = useRef(false);
  const embeddedSignupAttemptRef = useRef<Promise<void> | null>(null);
  const embeddedSignupScopeRef = useRef<string | null>(null);
  const embeddedSignupRequestedModeRef = useRef<"standard" | "business_app_coexistence" | null>(null);
  const [embeddedSignupError, setEmbeddedSignupError] = useState<string | null>(null);
  const [embeddedSignupMessage, setEmbeddedSignupMessage] = useState<string | null>(null);
  const [embeddedSignupDiagnostic, setEmbeddedSignupDiagnostic] =
    useState<EmbeddedSignupDiagnostic | null>(null);
  const [embeddedSignupPendingOperation, setEmbeddedSignupPendingOperation] =
    useState<PendingEmbeddedSignupOperation | null>(null);
  const [siteOrFacebookPageSelection, setSiteOrFacebookPageSelection] = useState<"yes" | "no" | null>(null);
  const [hasSiteOrFacebookPage, setHasSiteOrFacebookPage] = useState<"yes" | "no" | null>(null);
  const {
    mountedRef: embeddedSignupMountedRef,
    attemptIdRef: embeddedSignupAttemptIdRef,
    flowRef: embeddedSignupFlowRef,
    beginAttempt: beginEmbeddedSignupAttempt,
    closeAttempt: closeEmbeddedSignupAttempt,
    clearTimeout: clearEmbeddedSignupTimeout,
    startTimeout: startEmbeddedSignupTimeout,
    isAttemptActive: isEmbeddedSignupAttemptActive,
    isAttemptCurrent: isEmbeddedSignupAttemptCurrent,
  } = useMetaEmbeddedSignupAttempt();

  const recordEmbeddedSignupDiagnostic = useCallback(
    (input: Omit<EmbeddedSignupDiagnostic, "attemptId"> & { attemptId?: number }) => {
      const diagnostic: EmbeddedSignupDiagnostic = {
        ...input,
        attemptId: input.attemptId ?? embeddedSignupAttemptIdRef.current,
      };
      setEmbeddedSignupDiagnostic(diagnostic);
      if (typeof window !== "undefined") {
        console.info("[Meta Embedded Signup]", formatEmbeddedSignupDiagnostic(diagnostic));
      }
    },
    [embeddedSignupAttemptIdRef],
  );

  const copyEmbeddedSignupDiagnostic = useCallback(async () => {
    if (!embeddedSignupDiagnostic || typeof navigator === "undefined" || !navigator.clipboard) return;
    await navigator.clipboard.writeText(formatEmbeddedSignupDiagnostic(embeddedSignupDiagnostic));
  }, [embeddedSignupDiagnostic]);

  useEffect(() => {
    const nextScope = organizationId && activeStore?.id
      ? `${organizationId}:${activeStore.id}`
      : null;
    const previousScope = embeddedSignupScopeRef.current;
    embeddedSignupScopeRef.current = nextScope;

    if (previousScope === null || previousScope === nextScope) return;

    closeEmbeddedSignupAttempt(embeddedSignupAttemptIdRef.current);
    embeddedSignupAttemptIdRef.current += 1;
    embeddedSignupAttemptRef.current = null;
    embeddedSignupRequestedModeRef.current = null;
    embeddedSignupSubmittingRef.current = false;
    setEmbeddedSignupLoading(false);
    setEmbeddedSignupSubmitting(false);
    setEmbeddedSignupSession(null);
    setEmbeddedSignupCode("");
    setEmbeddedSignupPendingOperation(null);
    setEmbeddedSignupMessage(null);
    setEmbeddedSignupError("A loja ativa mudou antes da conclusao da conexao Meta.");
  }, [activeStore?.id, closeEmbeddedSignupAttempt, embeddedSignupAttemptIdRef, organizationId]);

  const [step1Form, setStep1Form] = useState<Step1FormData>({
    store_display_name: "",
    store_description: "",
    city: "",
    state: "",
  });

  const [step2Form, setStep2Form] = useState<Step2FormData>({
    store_services: [],
    store_services_other: "",
    brands_worked: [],
    brands_worked_other: "",
  });

  const [step3Form, setStep3Form] = useState<Step3FormData>({
    responsible_name: "",
    responsible_whatsapp: "",
  });

  useLayoutEffect(() => {
    setSaving(false);
    setFatalError(null);
    setFormError(null);
    setSuccessMessage(null);
    setAnswers({});
    setOnboardingStatus("");
    setStrategySettings(null);
    setPrimaryResponsible(null);
    setWhatsappStatus(null);
    setWhatsappStatusLoading(false);
    setWhatsappStatusError(null);
    setOnboardingActivationState(null);
    setOnboardingActivationLoading(false);
    setSiteOrFacebookPageSelection(null);
    setHasSiteOrFacebookPage(null);
    setStep1Form({
      store_display_name: "",
      store_description: "",
      city: "",
      state: "",
    });
    setStep2Form({
      store_services: [],
      store_services_other: "",
      brands_worked: [],
      brands_worked_other: "",
    });
    setStep3Form({
      responsible_name: "",
      responsible_whatsapp: "",
    });
  }, [onboardingScopeKey]);

  const storagePrefix = useMemo(() => {
    if (!organizationId || !activeStore?.id) return null;
    return `zion_onboarding_v2:${organizationId}:${activeStore.id}`;
  }, [organizationId, activeStore?.id]);

  const currentStepStorageKey = storagePrefix ? `${storagePrefix}:current_step` : null;
  const step1DraftStorageKey = storagePrefix ? `${storagePrefix}:step1` : null;
  const step2DraftStorageKey = storagePrefix ? `${storagePrefix}:step2` : null;
  const step3DraftStorageKey = storagePrefix ? `${storagePrefix}:step3` : null;
  const metaEmbeddedSignupConfig = useMemo(() => getMetaEmbeddedSignupConfig(), []);

  const updateStep1Field = <K extends keyof Step1FormData>(field: K, value: Step1FormData[K]) => {
    setStep1Form((current) => ({ ...current, [field]: value }));
  };

  const updateStep2Field = <K extends keyof Step2FormData>(field: K, value: Step2FormData[K]) => {
    setStep2Form((current) => ({ ...current, [field]: value }));
  };

  const updateStep3Field = <K extends keyof Step3FormData>(field: K, value: Step3FormData[K]) => {
    setStep3Form((current) => ({ ...current, [field]: value }));
  };

  function changeStep(step: number) {
    setFormError(null);
    setSuccessMessage(null);
    setCurrentStep(step);
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  const toggleStoreService = (value: string) => {
    setStep2Form((current) => ({
      ...current,
      store_services: current.store_services.includes(value)
        ? current.store_services.filter((item) => item !== value)
        : [...current.store_services, value],
    }));
  };

  const loadOnboardingStatus = useCallback(async () => {
    const scope = captureOnboardingScope();
    if (!scope) return "";

    try {
      const { data, error } = await supabase.rpc("onboarding_get_store_onboarding_scoped", {
        p_organization_id: scope.organizationId,
        p_store_id: scope.storeId,
      });

      if (error) {
        console.error("[OnboardingPage] loadOnboardingStatus error:", error);
        return "";
      }

      const status = cleanText(Array.isArray(data) ? data[0]?.status : data?.status).toLowerCase();
      if (!isCurrentOnboardingScope(scope)) return "";
      setOnboardingStatus(status);
      return status;
    } catch (error) {
      console.error("[OnboardingPage] loadOnboardingStatus error:", error);
      if (isCurrentOnboardingScope(scope)) setOnboardingStatus("");
      return "";
    }
  }, [captureOnboardingScope, isCurrentOnboardingScope]);

  const fetchWhatsappStatus = useCallback(async (options?: { timeoutMs?: number }): Promise<StoreWhatsappStatusApiResponse | null> => {
    const scope = captureOnboardingScope();
    if (!scope) return null;

    if (!embeddedSignupMountedRef.current) return null;
    setWhatsappStatusLoading(true);
    setWhatsappStatusError(null);
    const statusController = new AbortController();
    const statusTimeoutId = window.setTimeout(
      () => statusController.abort(),
      options?.timeoutMs ?? 10_000,
    );

    try {
      const response = await fetch(
        `/api/store/whatsapp/status?storeId=${encodeURIComponent(scope.storeId)}`,
        {
          method: "GET",
          cache: "no-store",
          credentials: "include",
          signal: statusController.signal,
        },
      );

      const result = (await response.json().catch(() => null)) as StoreWhatsappStatusApiResponse | null;

      if (!embeddedSignupMountedRef.current || !isCurrentOnboardingScope(scope)) return null;

      if (result && isKnownWhatsappOperationalUnavailability(response, result)) {
        setWhatsappStatus({
          ...result,
          connected: false,
          isActive: false,
          displayPhoneNumber: result.displayPhoneNumber ?? null,
        });
        setWhatsappStatusError(WHATSAPP_STATUS_UNAVAILABLE_MESSAGE);
        return result;
      }

      if (!result) {
        throw new Error("Não foi possível carregar o status do WhatsApp da loja.");
      }

      if (!response.ok || !result.ok) {
        throw new Error("WHATSAPP_STATUS_REQUEST_FAILED");
      }

      setWhatsappStatus(result);
      return result;
    } catch (error) {
      console.error("[OnboardingPage] fetchWhatsappStatus error:", error);
      if (!embeddedSignupMountedRef.current || !isCurrentOnboardingScope(scope)) return null;
      setWhatsappStatus(null);
      setWhatsappStatusError(WHATSAPP_STATUS_UNAVAILABLE_MESSAGE);
      return null;
    } finally {
      window.clearTimeout(statusTimeoutId);
      if (embeddedSignupMountedRef.current && isCurrentOnboardingScope(scope)) {
        setWhatsappStatusLoading(false);
      }
    }
  }, [captureOnboardingScope, embeddedSignupMountedRef, isCurrentOnboardingScope]);

  const loadBaseData = useCallback(async () => {
    const scope = captureOnboardingScope();
    if (!scope) return;
    const storeName = cleanText(activeStore?.name);

    try {
      const [answersResult, strategySettingsResult, responsibleResponse] = await Promise.all([
        supabase.rpc("onboarding_get_answers_scoped", {
          p_organization_id: scope.organizationId,
          p_store_id: scope.storeId,
        }),
        supabase
          .from("store_strategy_settings")
          .select(
            "organization_id, store_id, city, state, service_regions, service_region_modes, service_region_primary_mode, service_region_outside_consultation, service_region_notes, store_services, store_services_other, store_description, main_store_brand, brands_worked, strategy_service_exclusions, strategy_primary_focus, strategy_sell_more, strategy_common_customer, strategy_ideal_customer, strategy_ticket_range, strategy_positioning, strategy_priority_brands, strategy_non_worked_brands, strategy_top_lines, strategy_top_products, strategy_differentials, strategy_promise_limits, strategy_ai_presentation, strategy_ai_priorities, strategy_ai_never_forget, created_at, updated_at",
          )
          .eq("organization_id", scope.organizationId)
          .eq("store_id", scope.storeId)
          .maybeSingle(),
        fetch("/api/store/primary-responsible", {
          method: "GET",
          cache: "no-store",
          credentials: "include",
        }),
      ]);

      if (answersResult.error) throw answersResult.error;
      if (strategySettingsResult.error) throw strategySettingsResult.error;
      if (!isCurrentOnboardingScope(scope)) return;

      const responsibleResult = (await responsibleResponse.json().catch(() => null)) as
        | StorePrimaryResponsibleApiResponse
        | null;

      if (!isCurrentOnboardingScope(scope)) return;

      if (!responsibleResponse.ok || !responsibleResult?.ok) {
        throw new Error(
          responsibleResult?.message || "Não foi possível carregar o responsável principal da loja.",
        );
      }

      const nextAnswers = (answersResult.data ?? {}) as AnswersMap;
      const nextStrategySettings = (strategySettingsResult.data ?? null) as StoreStrategySettingsRow | null;
      const strategyInput = createStoreStrategySettingsInputFromSources({
        answers: nextAnswers,
        settings: nextStrategySettings,
      });
      const nextResponsible = responsibleResult.responsible ?? null;

      if (!isCurrentOnboardingScope(scope)) return;
      setAnswers(nextAnswers);
      setStrategySettings(nextStrategySettings);
      setPrimaryResponsible(nextResponsible);

      const storedBrands = resolveMultiChoiceFromStored(
        strategyInput.brandsWorked,
        POOL_MARKET_BRAND_OPTIONS,
      );

      setStep1Form((current) => ({
        store_display_name:
          current.store_display_name || storeName,
        store_description:
          current.store_description || cleanText(strategyInput.storeDescription),
        city: current.city || strategyInput.city,
        state: current.state || strategyInput.state,
      }));

      const baseStoreServices =
        strategyInput.storeServices.length > 0
          ? strategyInput.storeServices
          : parseArrayAnswer(nextAnswers.store_services);
      const storeServicesWithOther =
        strategyInput.storeServicesOther && !baseStoreServices.includes("outro")
          ? [...baseStoreServices, "outro"]
          : baseStoreServices;

      setStep2Form((current) => ({
        store_services:
          current.store_services.length > 0 ? current.store_services : storeServicesWithOther,
        store_services_other: current.store_services_other || strategyInput.storeServicesOther,
        brands_worked:
          current.brands_worked.length > 0 ? current.brands_worked : storedBrands.selected,
        brands_worked_other: current.brands_worked_other || storedBrands.other,
      }));

      setStep3Form((current) => ({
        responsible_name:
          current.responsible_name || cleanText(nextResponsible?.name),
        responsible_whatsapp:
          current.responsible_whatsapp ||
          formatWhatsappInput(
            cleanText(nextResponsible?.whatsappNumber),
          ),
      }));
    } catch (error) {
      console.error("[OnboardingPage] loadBaseData error:", error);
      if (isCurrentOnboardingScope(scope)) {
        setFatalError("Falha ao carregar os dados iniciais do onboarding.");
      }
    }
  }, [activeStore?.name, captureOnboardingScope, isCurrentOnboardingScope]);

  useEffect(() => {
    loadBaseData();
    loadOnboardingStatus();
    fetchWhatsappStatus();
  }, [loadBaseData, loadOnboardingStatus, fetchWhatsappStatus]);

  useEffect(() => {
    if (!currentStepStorageKey || typeof window === "undefined") return;

    const paramStep = Number(searchParams.get("step"));
    if (paramStep >= 1 && paramStep <= 4) {
      setCurrentStep(paramStep);
      return;
    }

    const stored = Number(window.localStorage.getItem(currentStepStorageKey));
    if (stored >= 1 && stored <= 4) setCurrentStep(stored);
  }, [currentStepStorageKey, searchParams]);

  useEffect(() => {
    if (!currentStepStorageKey || typeof window === "undefined") return;
    persistToLocalStorageSafe(currentStepStorageKey, String(currentStep));
  }, [currentStep, currentStepStorageKey]);

  useEffect(() => {
    if (!step1DraftStorageKey || typeof window === "undefined") return;
    const raw = window.localStorage.getItem(step1DraftStorageKey);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as Partial<Step1FormData> & {
        store_description_other?: string;
      };
      setStep1Form((current) => ({
        ...current,
        store_display_name: cleanText(parsed.store_display_name) || current.store_display_name,
        store_description:
          cleanText(parsed.store_description) ||
          cleanText(parsed.store_description_other) ||
          current.store_description,
        city: cleanText(parsed.city) || current.city,
        state: cleanText(parsed.state) || current.state,
      }));
    } catch {}
  }, [step1DraftStorageKey]);

  useEffect(() => {
    if (!step2DraftStorageKey || typeof window === "undefined") return;
    const raw = window.localStorage.getItem(step2DraftStorageKey);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as Partial<Step2FormData> & {
        brands_worked?: string[] | string;
      };
      const normalizedBrands = Array.isArray(parsed.brands_worked)
        ? { selected: parsed.brands_worked.map(String).filter(Boolean), other: cleanText(parsed.brands_worked_other) }
        : resolveMultiChoiceFromStored(parsed.brands_worked, POOL_MARKET_BRAND_OPTIONS);

      setStep2Form((current) => ({
        ...current,
        ...parsed,
        store_services: Array.isArray(parsed.store_services)
          ? parsed.store_services.map(String).filter(Boolean)
          : current.store_services,
        brands_worked:
          normalizedBrands.selected.length > 0 ? normalizedBrands.selected : current.brands_worked,
        brands_worked_other:
          cleanText(parsed.brands_worked_other) || normalizedBrands.other || current.brands_worked_other,
      }));
    } catch {}
  }, [step2DraftStorageKey]);

  useEffect(() => {
    if (!step3DraftStorageKey || typeof window === "undefined") return;
    const raw = window.localStorage.getItem(step3DraftStorageKey);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as Partial<Step3FormData>;
      setStep3Form((current) => ({
        ...current,
        ...parsed,
        responsible_whatsapp: formatWhatsappInput(
          cleanText(parsed.responsible_whatsapp) || current.responsible_whatsapp,
        ),
      }));
    } catch {}
  }, [step3DraftStorageKey]);

  useEffect(() => {
    if (step1DraftStorageKey) {
      persistToLocalStorageSafe(step1DraftStorageKey, JSON.stringify(step1Form));
    }
  }, [step1Form, step1DraftStorageKey]);

  useEffect(() => {
    if (step2DraftStorageKey) {
      persistToLocalStorageSafe(step2DraftStorageKey, JSON.stringify(step2Form));
    }
  }, [step2Form, step2DraftStorageKey]);

  useEffect(() => {
    if (step3DraftStorageKey) {
      persistToLocalStorageSafe(step3DraftStorageKey, JSON.stringify(step3Form));
    }
  }, [step3Form, step3DraftStorageKey]);

  async function saveStrategySettingsPartial(patch: Partial<StoreStrategySettingsInput>) {
    const scope = captureOnboardingScope();
    if (!scope) return null;

    const normalized = normalizeStoreStrategySettingsInput({
      ...createStoreStrategySettingsInputFromSources({
        answers,
        settings: strategySettings,
      }),
      ...patch,
    });

    const { data, error } = await supabase.rpc(
      "upsert_store_strategy_settings_with_legacy_mirror_scoped",
      {
        p_organization_id: scope.organizationId,
        p_store_id: scope.storeId,
        p_city: normalized.value.city,
        p_state: normalized.value.state,
        p_service_regions: normalized.value.serviceRegions,
        p_service_region_modes: normalized.value.serviceRegionModes,
        p_service_region_primary_mode: normalized.value.serviceRegionPrimaryMode,
        p_service_region_outside_consultation:
          normalized.value.serviceRegionOutsideConsultation,
        p_service_region_notes: normalized.value.serviceRegionNotes,
        p_store_services: normalized.value.storeServices,
        p_store_services_other: normalized.value.storeServicesOther,
        p_store_description: normalized.value.storeDescription,
        p_main_store_brand: normalized.value.mainStoreBrand,
        p_brands_worked: normalized.value.brandsWorked,
        p_strategy_service_exclusions: normalized.value.strategyServiceExclusions,
        p_strategy_primary_focus: normalized.value.strategyPrimaryFocus,
        p_strategy_sell_more: normalized.value.strategySellMore,
        p_strategy_common_customer: normalized.value.strategyCommonCustomer,
        p_strategy_ideal_customer: normalized.value.strategyIdealCustomer,
        p_strategy_ticket_range: normalized.value.strategyTicketRange,
        p_strategy_positioning: normalized.value.strategyPositioning,
        p_strategy_priority_brands: normalized.value.strategyPriorityBrands,
        p_strategy_non_worked_brands: normalized.value.strategyNonWorkedBrands,
        p_strategy_top_lines: normalized.value.strategyTopLines,
        p_strategy_top_products: normalized.value.strategyTopProducts,
        p_strategy_differentials: normalized.value.strategyDifferentials,
        p_strategy_promise_limits: normalized.value.strategyPromiseLimits,
        p_strategy_ai_presentation: normalized.value.strategyAiPresentation,
        p_strategy_ai_priorities: normalized.value.strategyAiPriorities,
        p_strategy_ai_never_forget: normalized.value.strategyAiNeverForget,
      },
    );

    if (error) {
      throw new Error("Falha ao sincronizar as informações essenciais da loja.");
    }

    if (!isCurrentOnboardingScope(scope)) return null;
    const saved = (data ?? null) as StoreStrategySettingsRow | null;
    setStrategySettings(saved);
    return saved;
  }

  async function persistAnswers(
    payloads: Array<[string, unknown]>,
    nextStatus?: "in_progress",
  ) {
    const scope = captureOnboardingScope();
    if (!scope) return;

    for (const [questionKey, answer] of payloads) {
      const { error } = await supabase.rpc("onboarding_upsert_answer_scoped", {
        p_organization_id: scope.organizationId,
        p_store_id: scope.storeId,
        p_question_key: questionKey,
        p_answer: answer,
      });

      if (error) throw new Error(`Falha ao salvar campo: ${questionKey}`);
    }

    if (!isCurrentOnboardingScope(scope)) return;

    if (payloads.length > 0) {
      setAnswers((current) => ({
        ...current,
        ...Object.fromEntries(payloads),
      }));
    }

    const resolvedStatus =
      nextStatus || (onboardingStatus === "completed" ? "completed" : "in_progress");

    const { error: statusError } = await supabase.rpc(
      "onboarding_upsert_store_onboarding_scoped",
      {
        p_organization_id: scope.organizationId,
        p_store_id: scope.storeId,
        p_status: resolvedStatus,
      },
    );

    if (statusError) throw new Error("Falha ao atualizar o status do onboarding.");
    if (isCurrentOnboardingScope(scope)) setOnboardingStatus(resolvedStatus);
  }

  async function saveStep1(event: FormEvent) {
    event.preventDefault();

    if (!step1Form.store_display_name.trim()) {
      setFormError("Preencha o nome da loja.");
      return;
    }
    if (!step1Form.city.trim()) {
      setFormError("Preencha a cidade onde fica a base principal da loja.");
      return;
    }
    if (!step1Form.state.trim()) {
      setFormError("Preencha o estado da loja.");
      return;
    }
    const scope = captureOnboardingScope();
    if (!scope) return;

    setSaving(true);
    setFormError(null);
    setSuccessMessage(null);

    try {
      await saveStrategySettingsPartial({
        storeDescription: step1Form.store_description.trim(),
        city: step1Form.city.trim(),
        state: step1Form.state.trim(),
      });
      if (!isCurrentOnboardingScope(scope)) return;

      const response = await fetch("/api/store/update-name", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          storeId: scope.storeId,
          name: step1Form.store_display_name.trim(),
        }),
      });
      const result = (await response.json().catch(() => null)) as
        | { ok?: boolean; message?: string }
        | null;

      if (!response.ok || !result?.ok) {
        throw new Error(result?.message || "Falha ao atualizar o nome oficial da loja.");
      }
      if (!isCurrentOnboardingScope(scope)) return;

      await persistAnswers([["store_display_name", step1Form.store_display_name.trim()]]);
      if (!isCurrentOnboardingScope(scope)) return;
      await refreshStores();
      if (!isCurrentOnboardingScope(scope)) return;

      setSuccessMessage("Informações essenciais da loja salvas.");
      changeStep(2);
    } catch (error) {
      console.error("[OnboardingPage] saveStep1 error:", error);
      if (isCurrentOnboardingScope(scope)) {
        setFormError(error instanceof Error ? error.message : "Erro ao salvar a etapa.");
      }
    } finally {
      if (isCurrentOnboardingScope(scope)) setSaving(false);
    }
  }

  async function saveStep2(event: FormEvent) {
    event.preventDefault();

    if (step2Form.store_services.length === 0) {
      setFormError("Marque pelo menos uma atividade principal da loja.");
      return;
    }
    if (step2Form.store_services.includes("outro") && !step2Form.store_services_other.trim()) {
      setFormError("Informe qual é o outro produto ou serviço da loja.");
      return;
    }
    const selectedBrands = step2Form.brands_worked.filter(Boolean);
    if (selectedBrands.includes("outro") && !step2Form.brands_worked_other.trim()) {
      setFormError("Informe qual é a outra marca trabalhada pela loja.");
      return;
    }

    const scope = captureOnboardingScope();
    if (!scope) return;

    setSaving(true);
    setFormError(null);
    setSuccessMessage(null);

    try {
      const brandsWorked = resolveMultiChoiceText(
        selectedBrands,
        step2Form.brands_worked_other,
        POOL_MARKET_BRAND_OPTIONS,
      );

      await saveStrategySettingsPartial({
        storeServices: step2Form.store_services.filter((value) => value !== "outro"),
        storeServicesOther: step2Form.store_services.includes("outro")
          ? step2Form.store_services_other.trim()
          : "",
        brandsWorked,
      });
      if (!isCurrentOnboardingScope(scope)) return;
      await persistAnswers([]);
      if (!isCurrentOnboardingScope(scope)) return;

      setSuccessMessage("Essência comercial da loja salva.");
      changeStep(3);
    } catch (error) {
      console.error("[OnboardingPage] saveStep2 error:", error);
      if (isCurrentOnboardingScope(scope)) {
        setFormError(error instanceof Error ? error.message : "Erro ao salvar a etapa.");
      }
    } finally {
      if (isCurrentOnboardingScope(scope)) setSaving(false);
    }
  }

  async function saveStep3(event: FormEvent) {
    event.preventDefault();

    if (!step3Form.responsible_name.trim()) {
      setFormError("Preencha o nome do responsável principal.");
      return;
    }
    if (!step3Form.responsible_whatsapp.trim()) {
      setFormError("Preencha o WhatsApp autorizado do responsável.");
      return;
    }
    const scope = captureOnboardingScope();
    if (!scope) return;

    setSaving(true);
    setFormError(null);
    setSuccessMessage(null);

    try {
      const { error: responsibleError } = await supabase.rpc(
        "upsert_store_primary_responsible_with_legacy_mirror_scoped",
        {
          p_organization_id: scope.organizationId,
          p_store_id: scope.storeId,
          p_name: step3Form.responsible_name.trim(),
          p_whatsapp_number: normalizeWhatsappDigits(step3Form.responsible_whatsapp),
        },
      );

      if (responsibleError) {
        throw new Error("Falha ao sincronizar o responsável principal.");
      }

      if (!isCurrentOnboardingScope(scope)) return;
      await persistAnswers([]);
      if (!isCurrentOnboardingScope(scope)) return;
      setPrimaryResponsible({
        name: step3Form.responsible_name.trim(),
        whatsappNumber: normalizeWhatsappDigits(step3Form.responsible_whatsapp),
        role: cleanText(primaryResponsible?.role) || null,
      });

      setSuccessMessage("Responsável principal salvo.");
      changeStep(4);
    } catch (error) {
      console.error("[OnboardingPage] saveStep3 error:", error);
      if (isCurrentOnboardingScope(scope)) {
        setFormError(error instanceof Error ? error.message : "Erro ao salvar a etapa.");
      }
    } finally {
      if (isCurrentOnboardingScope(scope)) setSaving(false);
    }
  }

  const whatsappStatusConnected = useMemo(
    () => isWhatsappStatusConnected(whatsappStatus),
    [whatsappStatus],
  );

  const clearEmbeddedSignupSensitiveState = useCallback(() => {
    setEmbeddedSignupCode("");
  }, []);

  useEffect(() => {
    embeddedSignupMountedRef.current = true;
    return () => {
      embeddedSignupMountedRef.current = false;
    };
  }, [embeddedSignupMountedRef]);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleEmbeddedSignupMessage = (event: MessageEvent) => {
      const flow = embeddedSignupFlowRef.current;
      if (!flow) return;

      // Meta does not include a stable attempt id in WA_EMBEDDED_SIGNUP and
      // FB.login does not expose the authorizing popup reference. Therefore
      // event.source cannot be bound safely to this attempt. Keep the
      // strongest compatible boundary: active flow, trusted origin, payload
      // validation and server-side WABA/phone validation.
      const diagnostic = flow.acceptMessage(event);
      const session = diagnostic === "finish_valid" ? flow.getSnapshot().session : null;
      const safeMetaEvent = session?.connectionMode === "business_app_coexistence"
        ? "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING"
        : diagnostic === "cancelled"
          ? "CANCELLED"
          : diagnostic === "other_event"
            ? "OTHER"
            : diagnostic === "origin_rejected"
              ? "ORIGIN_REJECTED"
              : diagnostic === "ignored_message"
                ? "IGNORED"
                : diagnostic.startsWith("finish_")
                  ? "FINISH"
                  : "UNKNOWN";
      recordEmbeddedSignupDiagnostic({
        phase: session ? "meta_event_received" : "meta_event_rejected",
        reason: diagnostic,
        mode: embeddedSignupRequestedModeRef.current,
        oauthCodePresent: Boolean(flow.getSnapshot().code),
        metaEvent: safeMetaEvent,
        httpStatus: null,
        outcome: session ? "pending" : "failed",
      });
      if (session) {
        if (
          !embeddedSignupRequestedModeRef.current ||
          session.connectionMode !== embeddedSignupRequestedModeRef.current
        ) {
          closeEmbeddedSignupAttempt(embeddedSignupAttemptIdRef.current);
          setEmbeddedSignupLoading(false);
          setEmbeddedSignupSubmitting(false);
          setEmbeddedSignupSession(null);
          clearEmbeddedSignupSensitiveState();
          embeddedSignupRequestedModeRef.current = null;
          setEmbeddedSignupError("A Meta retornou uma modalidade diferente da solicitada.");
           recordEmbeddedSignupDiagnostic({
             phase: "meta_event_rejected",
             reason: "connection_mode_mismatch",
             mode: embeddedSignupRequestedModeRef.current,
             oauthCodePresent: Boolean(flow.getSnapshot().code),
             metaEvent: safeMetaEvent,
             httpStatus: null,
             outcome: "failed",
           });
          return;
        }
        setEmbeddedSignupSession(session);
        setEmbeddedSignupError(null);
        setEmbeddedSignupMessage("Sessao Meta recebida. Finalizando a conexao oficial.");
        if (session.connectionMode === "business_app_coexistence") {
          recordEmbeddedSignupDiagnostic({
            phase: "coexistence_finish_received",
            reason: "finish_valid",
            mode: session.connectionMode,
            oauthCodePresent: Boolean(flow.getSnapshot().code),
            metaEvent: safeMetaEvent,
            httpStatus: null,
            outcome: "pending",
          });
        }
        return;
      }

      if (diagnostic === "cancelled") {
        closeEmbeddedSignupAttempt(embeddedSignupAttemptIdRef.current);
        setEmbeddedSignupLoading(false);
        setEmbeddedSignupSubmitting(false);
        setEmbeddedSignupSession(null);
        clearEmbeddedSignupSensitiveState();
        setEmbeddedSignupMessage(null);
        setEmbeddedSignupError("Embedded Signup cancelado antes da conclusao.");
        recordEmbeddedSignupDiagnostic({
          phase: "meta_event_rejected",
          reason: "cancelled",
          mode: embeddedSignupRequestedModeRef.current,
          oauthCodePresent: Boolean(flow.getSnapshot().code),
          metaEvent: safeMetaEvent,
          httpStatus: null,
          outcome: "failed",
        });
        return;
      }

      if (diagnostic === "target_rejected") {
        setEmbeddedSignupError("A Meta retornou uma conexao diferente da tentativa atual.");
      }
    };

    window.addEventListener("message", handleEmbeddedSignupMessage);
    return () => {
      window.removeEventListener("message", handleEmbeddedSignupMessage);
    };
  }, [
    clearEmbeddedSignupSensitiveState,
    closeEmbeddedSignupAttempt,
    embeddedSignupAttemptIdRef,
    embeddedSignupFlowRef,
    embeddedSignupRequestedModeRef,
    recordEmbeddedSignupDiagnostic,
  ]);

  const [onboardingActivationState, setOnboardingActivationState] = useState<string | null>(
    null,
  );
  const [onboardingActivationLoading, setOnboardingActivationLoading] = useState(false);

  useEffect(() => {
    const scope = captureOnboardingScope();
    if (!scope || currentStep !== 4) return;

    let cancelled = false;

    setOnboardingActivationLoading(true);
    setOnboardingActivationState(null);

    void (async () => {
      try {
        const response = await fetch("/api/store/readiness", {
          method: "GET",
          cache: "no-store",
        });

        const payload = (await response.json().catch(() => null)) as
          | {
              ok?: boolean;
              capabilities_by_key?: {
                onboarding_activation?: {
                  state?: string;
                };
              };
            }
          | null;

        if (cancelled || !isCurrentOnboardingScope(scope)) return;

        if (!response.ok || payload?.ok !== true) {
          throw new Error("P19A_ONBOARDING_ACTIVATION_READINESS_REQUEST_FAILED");
        }

        const activationState = cleanText(
          payload.capabilities_by_key?.onboarding_activation?.state,
        );

        if (!activationState) {
          throw new Error("P19A_ONBOARDING_ACTIVATION_READINESS_MISSING");
        }

        if (!cancelled && isCurrentOnboardingScope(scope)) {
          setOnboardingActivationState(activationState);
        }
      } catch (error) {
        console.error("[OnboardingPage] activation readiness error:", error);

        if (!cancelled && isCurrentOnboardingScope(scope)) {
          setOnboardingActivationState(null);
          setFormError(
            "Não foi possível verificar se o onboarding está pronto para ativação.",
          );
        }
      } finally {
        if (!cancelled && isCurrentOnboardingScope(scope)) {
          setOnboardingActivationLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    captureOnboardingScope,
    currentStep,
    isCurrentOnboardingScope,
    whatsappStatus?.connected,
    whatsappStatus?.isActive,
    whatsappStatus?.status,
    whatsappStatus?.displayPhoneNumber,
  ]);

  const canActivate =
    !onboardingActivationLoading && onboardingActivationState === "ready";

  const refreshActivationReadinessAfterEmbeddedSignup = useCallback(async (attemptId: number) => {
    const scope = captureOnboardingScope();
    if (!scope) return false;
    if (!isEmbeddedSignupAttemptCurrent(attemptId)) return false;

    setOnboardingActivationLoading(true);
    setOnboardingActivationState(null);

    try {
      const response = await fetch("/api/store/readiness", {
        method: "GET",
        cache: "no-store",
      });

      const payload = (await response.json().catch(() => null)) as
        | {
            ok?: boolean;
            capabilities_by_key?: {
              onboarding_activation?: {
                state?: string;
              };
            };
          }
        | null;

      if (!isEmbeddedSignupAttemptCurrent(attemptId) || !isCurrentOnboardingScope(scope)) return false;

      if (!response.ok || payload?.ok !== true) {
        throw new Error("P19A_ONBOARDING_ACTIVATION_READINESS_REQUEST_FAILED");
      }

      const activationState = cleanText(
        payload.capabilities_by_key?.onboarding_activation?.state,
      );
      if (!activationState) throw new Error("P19A_ONBOARDING_ACTIVATION_READINESS_MISSING");

      if (isEmbeddedSignupAttemptCurrent(attemptId) && isCurrentOnboardingScope(scope)) {
        setOnboardingActivationState(activationState);
      }
      return activationState === "ready";
    } catch (error) {
      console.error("[OnboardingPage] activation readiness error:", error);
      if (!isEmbeddedSignupAttemptCurrent(attemptId) || !isCurrentOnboardingScope(scope)) return false;
      setOnboardingActivationState(null);
      setFormError(
        "NÃ£o foi possÃ­vel verificar se o onboarding estÃ¡ pronto para ativaÃ§Ã£o.",
      );
    } finally {
      if (isEmbeddedSignupAttemptCurrent(attemptId) && isCurrentOnboardingScope(scope)) {
        setOnboardingActivationLoading(false);
      }
    }
  }, [captureOnboardingScope, isCurrentOnboardingScope, isEmbeddedSignupAttemptCurrent]);

  const finalizeEmbeddedSignupConnection = useCallback(
    async (
      attemptId: number,
      session: MetaEmbeddedSignupSession,
      confirmedStatus?: StoreWhatsappStatusApiResponse | null,
    ) => {
      if (!isEmbeddedSignupAttemptCurrent(attemptId)) return false;

      clearEmbeddedSignupSensitiveState();
      setEmbeddedSignupSession(null);
      setEmbeddedSignupMessage("Validando conexao oficial...");
      setEmbeddedSignupError(null);

      const status = confirmedStatus ?? (await fetchWhatsappStatus({ timeoutMs: 5_000 }));
      if (!isEmbeddedSignupAttemptCurrent(attemptId)) return false;
      if (
        !isWhatsappStatusConnected(status) ||
        !isEmbeddedSignupStatusForSession(status, session)
      ) {
        throw new Error("WHATSAPP_STATUS_NOT_CONFIRMED");
      }

      const readinessConfirmed = await refreshActivationReadinessAfterEmbeddedSignup(attemptId);
      if (!readinessConfirmed) {
        throw new Error("ONBOARDING_READINESS_NOT_CONFIRMED");
      }
      if (!isEmbeddedSignupAttemptCurrent(attemptId)) return false;

      setEmbeddedSignupMessage(
        session.connectionMode === "business_app_coexistence"
          ? "WhatsApp conectado ao ZION. Voce pode continuar usando o WhatsApp Business no celular normalmente."
          : "WhatsApp conectado pela Meta.",
      );
      return true;
    },
    [
      clearEmbeddedSignupSensitiveState,
      fetchWhatsappStatus,
      isEmbeddedSignupAttemptCurrent,
      refreshActivationReadinessAfterEmbeddedSignup,
    ],
  );

  const recoverUncertainEmbeddedSignup = useCallback(
    (attemptId: number, session: MetaEmbeddedSignupSession) =>
      recoverEmbeddedSignupStatus({
        session,
        fetchStatus: () => fetchWhatsappStatus({ timeoutMs: 5_000 }),
        isMounted: () => isEmbeddedSignupAttemptCurrent(attemptId),
      }),
    [fetchWhatsappStatus, isEmbeddedSignupAttemptCurrent],
  );

  async function startMetaEmbeddedSignup(
    intent: "connect" | "verify-existing" = "connect",
    connectionMode: "standard" | "business_app_coexistence",
  ) {
    if (
      embeddedSignupAttemptRef.current ||
      embeddedSignupFlowRef.current ||
      embeddedSignupSubmittingRef.current ||
      embeddedSignupPendingOperation
    ) return;

    const attemptId = beginEmbeddedSignupAttempt(connectionMode);
    embeddedSignupRequestedModeRef.current = connectionMode;
    setEmbeddedSignupDiagnostic(null);
    recordEmbeddedSignupDiagnostic({
      attemptId,
      phase: "authorization_started",
      reason: "user_started_embedded_signup",
      mode: connectionMode,
      oauthCodePresent: false,
      metaEvent: "not_observed",
      httpStatus: null,
      outcome: "pending",
    });

    setFormError(null);
    setSuccessMessage(null);
    setEmbeddedSignupError(null);
    setEmbeddedSignupMessage(null);
    setEmbeddedSignupPendingOperation(null);
    setEmbeddedSignupSession(null);
    setEmbeddedSignupCode("");
    setEmbeddedSignupIntent(intent);

    if (!metaEmbeddedSignupConfig.appId || !metaEmbeddedSignupConfig.configId) {
      closeEmbeddedSignupAttempt(attemptId);
      setEmbeddedSignupError("Configuracao publica da Meta ausente no frontend.");
      return;
    }

    setEmbeddedSignupLoading(true);

    try {
      await ensureFacebookSdkLoaded(metaEmbeddedSignupConfig.appId);

      if (
        !isEmbeddedSignupAttemptActive(attemptId)
      ) {
        return;
      }

      startEmbeddedSignupTimeout(attemptId, () => {
        recordEmbeddedSignupDiagnostic({
          attemptId,
          phase: "authorization_timeout",
          reason: "meta_authorization_or_event_timeout",
          mode: connectionMode,
          oauthCodePresent: Boolean(embeddedSignupFlowRef.current?.getSnapshot().code),
          metaEvent: embeddedSignupFlowRef.current?.getSnapshot().session
            ? "finish_received"
            : "not_observed",
          httpStatus: null,
          outcome: "failed",
        });
        setEmbeddedSignupLoading(false);
        setEmbeddedSignupSubmitting(false);
        setEmbeddedSignupSession(null);
        clearEmbeddedSignupSensitiveState();
        setEmbeddedSignupMessage(null);
        setEmbeddedSignupError(
          "A Meta não concluiu todos os dados necessários no tempo esperado. Nenhuma integração foi marcada como conectada; tente novamente ou procure o suporte.",
        );
      });

      if (!window.FB?.login) {
        throw new Error("FACEBOOK_SDK_LOGIN_UNAVAILABLE");
      }

      window.FB.login(
        (response) => {
          if (
            !embeddedSignupMountedRef.current ||
            embeddedSignupAttemptIdRef.current !== attemptId ||
            !embeddedSignupFlowRef.current
          ) return;
          const code =
            typeof response.authResponse?.code === "string"
              ? response.authResponse.code.trim()
              : "";

          if (!code) {
            recordEmbeddedSignupDiagnostic({
              attemptId,
              phase: "oauth_code_missing",
              reason: "facebook_login_without_authorization_code",
              mode: connectionMode,
              oauthCodePresent: false,
              metaEvent: "not_observed",
              httpStatus: null,
              outcome: "failed",
            });
            closeEmbeddedSignupAttempt(attemptId);
            setEmbeddedSignupLoading(false);
            setEmbeddedSignupSubmitting(false);
            setEmbeddedSignupSession(null);
            clearEmbeddedSignupSensitiveState();
            setEmbeddedSignupError("Embedded Signup cancelado antes da autorizacao.");
            return;
          }

          if (!embeddedSignupFlowRef.current.acceptOAuthCode(code)) {
            recordEmbeddedSignupDiagnostic({
              attemptId,
              phase: "oauth_code_rejected",
              reason: "attempt_not_authorizing",
              mode: connectionMode,
              oauthCodePresent: true,
              metaEvent: "not_observed",
              httpStatus: null,
              outcome: "failed",
            });
            return;
          }
          recordEmbeddedSignupDiagnostic({
            attemptId,
            phase: "oauth_code_received",
            reason: "authorization_code_accepted",
            mode: connectionMode,
            oauthCodePresent: true,
            metaEvent: "not_observed",
            httpStatus: null,
            outcome: "pending",
          });
          setEmbeddedSignupCode(code);
          setEmbeddedSignupMessage("Autorizacao Meta recebida. Validando a sessao.");
        },
        {
          config_id: metaEmbeddedSignupConfig.configId,
          response_type: "code",
          override_default_response_type: true,
          extras: {
            version: "v4",
            featureType: "whatsapp_business_app_onboarding",
            sessionInfoVersion: "3",
          },
        },
      );
    } catch {
      recordEmbeddedSignupDiagnostic({
        attemptId,
        phase: "authorization_failed",
        reason: "sdk_or_authorization_failed",
        mode: connectionMode,
        oauthCodePresent: false,
        metaEvent: "not_observed",
        httpStatus: null,
        outcome: "failed",
      });
      closeEmbeddedSignupAttempt(attemptId);
      embeddedSignupRequestedModeRef.current = null;
      if (!embeddedSignupMountedRef.current) return;
      setEmbeddedSignupLoading(false);
      setEmbeddedSignupSubmitting(false);
      setEmbeddedSignupSession(null);
      clearEmbeddedSignupSensitiveState();
      setEmbeddedSignupError("Nao foi possivel carregar o SDK da Meta. Tente novamente.");
    }
  }

  useEffect(() => {
    if (!embeddedSignupCode) return;
    if (embeddedSignupSession) return;

    const timeout = window.setTimeout(() => {
      recordEmbeddedSignupDiagnostic({
        phase: "event_timeout",
        reason: "oauth_code_received_without_valid_meta_event",
        mode: embeddedSignupRequestedModeRef.current,
        oauthCodePresent: true,
        metaEvent: "not_observed",
        httpStatus: null,
        outcome: "failed",
      });
      setEmbeddedSignupLoading(false);
      setEmbeddedSignupSubmitting(false);
      setEmbeddedSignupSession(null);
      clearEmbeddedSignupSensitiveState();
      setEmbeddedSignupMessage(null);
      setEmbeddedSignupError("Sessao Meta incompleta. Reinicie o Embedded Signup.");
      embeddedSignupRequestedModeRef.current = null;
    }, 10000);

    return () => {
      window.clearTimeout(timeout);
    };
  }, [
    clearEmbeddedSignupSensitiveState,
    embeddedSignupCode,
    embeddedSignupRequestedModeRef,
    embeddedSignupSession,
    recordEmbeddedSignupDiagnostic,
  ]);

  useEffect(() => {
    if (!embeddedSignupCode || !embeddedSignupSession) return;
    if (embeddedSignupSubmittingRef.current) return;
    const flow = embeddedSignupFlowRef.current;
    if (!flow || !flow.canSubmit() || !flow.markSubmitting()) return;

    clearEmbeddedSignupTimeout();
    embeddedSignupSubmittingRef.current = true;
    setEmbeddedSignupSubmitting(true);
    const attemptId = embeddedSignupAttemptIdRef.current;
    recordEmbeddedSignupDiagnostic({
      attemptId,
      phase: "post_started",
      reason: "oauth_code_and_meta_event_ready",
      mode: embeddedSignupSession.connectionMode,
      oauthCodePresent: true,
      metaEvent: embeddedSignupSession.connectionMode === "business_app_coexistence"
        ? "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING"
        : "FINISH",
      httpStatus: null,
      outcome: "pending",
    });
    setEmbeddedSignupError(null);
    const isRecoveryVerification = embeddedSignupIntent === "verify-existing";
    setEmbeddedSignupMessage(
      isRecoveryVerification
        ? "Verificando a conexão existente com uma nova autorização da Meta."
        : "Conectando WhatsApp oficial da loja.",
    );

    const submissionController = new AbortController();
    const submissionScope = captureOnboardingScope();
    let submissionTimeoutId: number | null = null;
    let submissionTimedOut = false;
    let responseStatus: number | null = null;
    let responseBodyRead = false;

    const attempt = (async () => {
      try {
        if (
          isRecoveryVerification &&
          (!organizationId || organizationId !== META_RECOVERY_ORGANIZATION_ID ||
            activeStore?.id !== META_RECOVERY_STORE_ID ||
            embeddedSignupSession.whatsappBusinessAccountId !== META_RECOVERY_WABA_ID ||
            embeddedSignupSession.phoneNumberId !== META_RECOVERY_PHONE_NUMBER_ID)
        ) {
          throw new Error("WHATSAPP_RECOVERY_TARGET_MISMATCH");
        }

        submissionTimeoutId = window.setTimeout(() => {
          submissionTimedOut = true;
          submissionController.abort();
        }, EMBEDDED_SIGNUP_SUBMISSION_TIMEOUT_MS);

        const response = await fetch("/api/store/whatsapp/embedded-signup", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          credentials: "include",
          signal: submissionController.signal,
          body: JSON.stringify({
            code: embeddedSignupCode,
            whatsappBusinessAccountId: embeddedSignupSession.whatsappBusinessAccountId,
            ...(embeddedSignupSession.phoneNumberId
              ? { phoneNumberId: embeddedSignupSession.phoneNumberId }
              : {}),
            connectionMode: embeddedSignupSession.connectionMode,
            ...(isRecoveryVerification ? { recovery: true } : {}),
          }),
        });
        responseStatus = response.status;
        recordEmbeddedSignupDiagnostic({
          attemptId,
          phase: "post_response_received",
          reason: response.ok ? "http_response_received" : "http_response_failed",
          mode: embeddedSignupSession.connectionMode,
          oauthCodePresent: true,
          metaEvent: embeddedSignupSession.connectionMode === "business_app_coexistence"
            ? "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING"
            : "FINISH",
          httpStatus: response.status,
          outcome: response.ok ? "pending" : "failed",
        });

        let result: {
          ok?: boolean;
          message?: string;
          error?: string;
          phoneRegistrationConfirmed?: boolean;
          connectionScenario?: string;
          requiresUserAction?: boolean;
          canRetry?: boolean;
          connectionMode?: "standard" | "business_app_coexistence";
          changeRequest?: {
            id?: string | null;
            status?: string | null;
            activeIntegrationId?: string | null;
          } | null;
          candidate?: {
            phoneNumberId?: string | null;
            whatsappBusinessAccountId?: string | null;
            displayPhoneNumber?: string | null;
            isActive?: boolean;
          } | null;
          integration?: {
            phoneNumberId?: string | null;
            whatsappBusinessAccountId?: string | null;
          } | null;
        } | null;
        try {
          result = (await response.json()) as typeof result;
          responseBodyRead = true;
        } catch {
          throw new Error("EMBEDDED_SIGNUP_RESPONSE_BODY_UNREADABLE");
        }

        if (
          isRecoveryVerification &&
          response.status === 409 &&
          result?.error === "WHATSAPP_RECOVERY_REQUIRES_NEW_PIN_AUTHORIZATION" &&
          result.phoneRegistrationConfirmed === true
        ) {
          if (
            !submissionScope ||
            !isEmbeddedSignupAttemptCurrent(attemptId) ||
            !isCurrentOnboardingScope(submissionScope)
          ) return;
          clearEmbeddedSignupSensitiveState();
          setEmbeddedSignupSession(null);
          setEmbeddedSignupMessage(
            "A Meta confirmou que o telefone está registrado e verificado. A integração do ZION continua pendente: será necessária uma nova autorização de PIN para regularizá-la.",
          );
          setEmbeddedSignupError(null);
          return;
        }

        if (!response.ok || result?.ok !== true) {
          if (isRecoveryVerification) {
            if (response.status === 401 || response.status === 403) {
              throw new Error("WHATSAPP_RECOVERY_AUTHORIZATION_INSUFFICIENT");
            }
            if (
              result?.error === "META_PHONE_WABA_MISMATCH" ||
              result?.error === "META_WABA_VALIDATION_FAILED" ||
              result?.error === "META_PHONE_REGISTRATION_UNCONFIRMED" ||
              result?.error === "WHATSAPP_RECOVERY_TARGET_MISMATCH"
            ) {
              throw new Error("WHATSAPP_RECOVERY_INCOMPATIBLE_STATE");
            }
            throw new Error("WHATSAPP_RECOVERY_TECHNICAL_ERROR");
          }
          const scenarioMessage = readEmbeddedSignupScenarioMessage(result);
          throw new Error(
            scenarioMessage || "EMBEDDED_SIGNUP_BACKEND_REJECTED",
          );
        }

        if (
          result?.ok === true &&
          result.requiresUserAction === true &&
          result.connectionScenario === "zion_number_change_required"
        ) {
          const requestId = cleanText(result.changeRequest?.id);
          const status = cleanText(result.changeRequest?.status);
          const activeIntegrationId = cleanText(result.changeRequest?.activeIntegrationId) || null;
          const phoneNumberId = cleanText(result.candidate?.phoneNumberId);
          const whatsappBusinessAccountId = cleanText(result.candidate?.whatsappBusinessAccountId);
          const displayPhoneNumber = cleanText(result.candidate?.displayPhoneNumber);
          if (
            !requestId ||
            !status ||
            !phoneNumberId ||
            !whatsappBusinessAccountId ||
            !displayPhoneNumber ||
            result.candidate?.isActive !== false ||
            result.integration
          ) {
            throw new Error("EMBEDDED_SIGNUP_PENDING_OPERATION_INVALID");
          }
          if (
            !submissionScope ||
            !isEmbeddedSignupAttemptCurrent(attemptId) ||
            !isCurrentOnboardingScope(submissionScope)
          ) return;
          clearEmbeddedSignupSensitiveState();
          setEmbeddedSignupCode("");
          setEmbeddedSignupSession(null);
          setEmbeddedSignupPendingOperation({
            scenario: "zion_number_change_required",
            requestId,
            status,
            activeIntegrationId,
            candidate: {
              phoneNumberId,
              whatsappBusinessAccountId,
              displayPhoneNumber,
              isActive: false,
            },
          });
          setEmbeddedSignupMessage(
            "A troca de numero foi registrada, mas ainda nao foi concluida. Continue pelo fluxo seguro de troca de WhatsApp autorizado para esta loja. Nenhuma conexao foi marcada como ativa.",
          );
          setEmbeddedSignupError(null);
          return;
        }

        if (result?.ok === true && result.requiresUserAction === true) {
          const scenarioMessage = readEmbeddedSignupScenarioMessage(result);
          throw new Error(
            scenarioMessage || "EMBEDDED_SIGNUP_ACTION_REQUIRED",
          );
        }

        if (
          !submissionScope ||
          !isEmbeddedSignupAttemptCurrent(attemptId) ||
          !isCurrentOnboardingScope(submissionScope)
        ) return;
        const confirmedSession = enrichEmbeddedSignupSessionWithBackendIdentity(
          embeddedSignupSession,
          result?.integration,
        );
        if (!confirmedSession) {
          throw new Error("WHATSAPP_STATUS_NOT_CONFIRMED");
        }
        await finalizeEmbeddedSignupConnection(attemptId, confirmedSession);
        recordEmbeddedSignupDiagnostic({
          attemptId,
          phase: "post_completed",
          reason: "integration_and_status_confirmed",
          mode: confirmedSession.connectionMode,
          oauthCodePresent: true,
          metaEvent: confirmedSession.connectionMode === "business_app_coexistence"
            ? "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING"
            : "FINISH",
          httpStatus: responseStatus,
          outcome: "success",
        });
      } catch (error) {
        if (!isEmbeddedSignupAttemptCurrent(attemptId)) return;

        const uncertainSubmission = isEmbeddedSignupResponseUncertain({
          responseStatus,
          responseBodyRead,
          timedOut: submissionTimedOut,
          errorName:
            error instanceof Error
              ? error.name === "Error"
                ? error.message
                : error.name
              : null,
        });

        if (uncertainSubmission && !isRecoveryVerification) {
          const recovery = await recoverUncertainEmbeddedSignup(attemptId, embeddedSignupSession);
          if (!isEmbeddedSignupAttemptCurrent(attemptId)) return;
          if (recovery.outcome === "active") {
            try {
              await finalizeEmbeddedSignupConnection(attemptId, embeddedSignupSession, recovery.status);
              return;
            } catch (recoveryError) {
              error = recoveryError;
            }
          } else {
            error = new Error(
              recovery.outcome === "absent"
                ? "WHATSAPP_STATUS_NOT_CONFIRMED"
                : "WHATSAPP_STATUS_RECOVERY_INCONCLUSIVE",
            );
          }
        }

        clearEmbeddedSignupSensitiveState();
        setEmbeddedSignupSession(null);
        if (!isEmbeddedSignupAttemptCurrent(attemptId)) return;
        setEmbeddedSignupMessage(null);
        const errorCode = error instanceof Error ? error.message : "";
        recordEmbeddedSignupDiagnostic({
          attemptId,
          phase: "post_failed",
          reason: responseStatus !== null && responseStatus >= 400
            ? "backend_rejected"
            : errorCode === "WHATSAPP_STATUS_NOT_CONFIRMED"
              ? "status_not_confirmed"
              : errorCode === "ONBOARDING_READINESS_NOT_CONFIRMED"
                ? "readiness_not_confirmed"
                : errorCode === "WHATSAPP_STATUS_RECOVERY_INCONCLUSIVE"
                  ? "status_recovery_inconclusive"
                  : "request_or_finalization_failed",
          mode: embeddedSignupSession.connectionMode,
          oauthCodePresent: true,
          metaEvent: embeddedSignupSession.connectionMode === "business_app_coexistence"
            ? "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING"
            : "FINISH",
          httpStatus: responseStatus,
          outcome: "failed",
        });
        setEmbeddedSignupError(
          isRecoveryVerification
            ? errorCode === "WHATSAPP_RECOVERY_AUTHORIZATION_INSUFFICIENT"
              ? "A autorização nova da Meta não concedeu acesso suficiente, expirou ou foi recusada. Reinicie a verificação e conclua a autorização."
              : errorCode === "WHATSAPP_RECOVERY_INCOMPATIBLE_STATE" ||
                  errorCode === "WHATSAPP_RECOVERY_TARGET_MISMATCH"
                ? "A conta ou o telefone selecionado não corresponde à conexão META esperada, ou o estado remoto não é compatível. Nenhuma alteração foi feita."
                : "Não foi possível verificar o estado remoto da Meta. Nenhuma alteração foi feita; tente novamente ou procure o suporte."
            : errorCode === "WHATSAPP_STATUS_RECOVERY_INCONCLUSIVE"
              ? "Nao foi possivel confirmar se a conexao terminou. Atualize o status manualmente; nenhuma nova autorizacao foi iniciada."
              : mapEmbeddedSignupError(error),
        );
      }
    })();

    embeddedSignupAttemptRef.current = attempt;
    void attempt
      .finally(() => {
        if (submissionTimeoutId !== null) window.clearTimeout(submissionTimeoutId);
        if (embeddedSignupAttemptRef.current !== attempt || !isEmbeddedSignupAttemptCurrent(attemptId)) return;
        embeddedSignupAttemptRef.current = null;
        closeEmbeddedSignupAttempt(embeddedSignupAttemptIdRef.current);
        embeddedSignupRequestedModeRef.current = null;
        embeddedSignupSubmittingRef.current = false;
        if (embeddedSignupMountedRef.current) {
          setEmbeddedSignupLoading(false);
          setEmbeddedSignupSubmitting(false);
        }
      })
      .catch(() => undefined);

    return () => {
      if (submissionTimeoutId !== null) window.clearTimeout(submissionTimeoutId);
      submissionController.abort();
    };
  }, [
    activeStore?.id,
    clearEmbeddedSignupSensitiveState,
    embeddedSignupCode,
    embeddedSignupIntent,
    embeddedSignupSession,
    clearEmbeddedSignupTimeout,
    closeEmbeddedSignupAttempt,
    beginEmbeddedSignupAttempt,
    embeddedSignupAttemptIdRef,
    embeddedSignupFlowRef,
    embeddedSignupMountedRef,
    captureOnboardingScope,
    isEmbeddedSignupAttemptActive,
    isCurrentOnboardingScope,
    startEmbeddedSignupTimeout,
    finalizeEmbeddedSignupConnection,
    isEmbeddedSignupAttemptCurrent,
    recoverUncertainEmbeddedSignup,
    organizationId,
    refreshActivationReadinessAfterEmbeddedSignup,
    recordEmbeddedSignupDiagnostic,
  ]);

  async function activateZion() {
    const scope = captureOnboardingScope();
    if (!scope) return;

    if (!canActivate) {
      setFormError("Revise os dados obrigatórios do onboarding antes de ativar o ZION.");
      return;
    }

    setSaving(true);
    setFormError(null);
    setSuccessMessage(null);

    try {
      const { data, error } = await supabase.rpc(
        "onboarding_complete_store_onboarding_scoped",
        {
          p_organization_id: scope.organizationId,
          p_store_id: scope.storeId,
        },
      );

      if (error) throw error;

      const completedStatus = extractOnboardingStatus(data);
      if (completedStatus !== "completed") {
        throw new Error("P19A_ONBOARDING_COMPLETION_STATUS_UNEXPECTED");
      }

      if (!isCurrentOnboardingScope(scope)) return;

      setOnboardingStatus(completedStatus);

      for (const key of [
        currentStepStorageKey,
        step1DraftStorageKey,
        step2DraftStorageKey,
        step3DraftStorageKey,
      ]) {
        if (key) removeFromLocalStorageSafe(key);
      }

      setSuccessMessage("Onboarding concluído. O ZION está pronto para seguir para a configuração detalhada.");

      window.setTimeout(() => {
        router.replace("/dashboard");
      }, 900);
    } catch (error) {
      console.error("[OnboardingPage] activateZion error:", error);
      if (isCurrentOnboardingScope(scope)) setFormError(mapOnboardingCompletionError(error));
    } finally {
      if (isCurrentOnboardingScope(scope)) setSaving(false);
    }
  }

  if (storeLoading) {
    return (
      <div className="min-h-screen bg-zion-canvas px-4 py-6">
        <div className="mx-auto max-w-[1100px]">
          <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
            <p className="text-sm text-gray-600">Carregando loja...</p>
          </div>
        </div>
      </div>
    );
  }

  if (fatalError) {
    return (
      <div className="min-h-screen bg-zion-canvas px-4 py-6">
        <div className="mx-auto max-w-[1100px]">
          <div className="rounded-2xl border border-red-200 bg-red-50 p-6 shadow-sm">
            <p className="text-sm text-red-800">{fatalError}</p>
          </div>
        </div>
      </div>
    );
  }

  if (!activeStore || !organizationId) return null;

  return (
    <div className="min-h-screen bg-zion-canvas text-zion-ink">
      <header className="border-b border-zion-border bg-white">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-3 px-4 py-3 sm:px-8">
          <div className="flex items-center gap-3">
            <img src="/branding/zion-official-mark.png" alt="" className="h-11 w-11 shrink-0 rounded-xl object-contain" />
            <div><p className="text-xl font-bold leading-tight tracking-tight">ZION</p><p className="text-xs text-zion-muted">Configuração inicial</p></div>
          </div>
          <div className="hidden items-center gap-2 text-sm font-semibold text-zion-muted sm:flex"><OnboardingIcon name={1} className="h-5 w-5 text-zion-accent" />Cadastro da loja</div>
        </div>
      </header>
      <div className="mx-auto max-w-[1240px] px-4 py-5 sm:px-6 sm:py-6">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div><p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-zion-muted">Onboarding</p><h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-[28px]">Vamos configurar sua loja</h1></div>
          <div className="w-full sm:w-52">
            <div className="mb-1 flex justify-between text-xs text-zion-muted"><span>Etapa {currentStep} de 4</span><span>{currentStep}/4</span></div>
            <div role="progressbar" aria-label="Etapa atual do onboarding" aria-valuemin={1} aria-valuemax={4} aria-valuenow={currentStep} className="h-1.5 overflow-hidden rounded-full bg-zion-border">
              <div className={cx("h-full rounded-full transition-[width] motion-reduce:transition-none bg-[linear-gradient(90deg,#061632_0%,#0B315D_50%,#174C85_100%)]", currentStep === 1 ? "w-1/4" : currentStep === 2 ? "w-1/2" : currentStep === 3 ? "w-3/4" : "w-full")} />
            </div>
          </div>
        </div>
        <div className="mb-4 grid grid-cols-2 gap-2.5 md:grid-cols-4">
          <StepBadge step={1} currentStep={currentStep} title="Loja" onClick={() => changeStep(1)} />
          <StepBadge
            step={2}
            currentStep={currentStep}
            title="O que a loja faz"
            onClick={() => changeStep(2)}
          />
          <StepBadge
            step={3}
            currentStep={currentStep}
            title="Responsável"
            onClick={() => changeStep(3)}
          />
          <StepBadge
            step={4}
            currentStep={currentStep}
            title="WhatsApp e ativação"
            onClick={() => changeStep(4)}
          />
        </div>

        <div className="overflow-hidden rounded-2xl border border-zion-border bg-white shadow-[0_4px_18px_rgba(15,23,42,0.04)]">
          <div className="flex items-center gap-3 border-b border-zion-border px-4 py-4 sm:px-6">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-zion-selected/60 text-zion-accent"><OnboardingIcon name={currentStep} className="h-6 w-6" /></span>
            <div><p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-zion-muted">Etapa 0{currentStep}</p>
              <h2 className="mt-0.5 text-xl font-bold tracking-tight text-zion-ink sm:text-2xl">
              {currentStep === 1 && "Etapa 1 — Loja".split(" \u2014 ").pop()}
              {currentStep === 2 && "Etapa 2 — O que a loja faz".split(" \u2014 ").pop()}
              {currentStep === 3 && "Etapa 3 — Responsável".split(" \u2014 ").pop()}
              {currentStep === 4 && "Etapa 4 — WhatsApp e ativação".split(" \u2014 ").pop()}
              </h2>
            </div>
          </div>
          <div className="px-4 py-4 sm:px-6 sm:py-5">

          {formError ? (
            <div className="mb-6">
              <InfoBlock title="Ajuste necessário" description={formError} tone="warning" />
            </div>
          ) : null}

          {successMessage ? (
            <div className="mb-6">
              <InfoBlock title="Tudo certo" description={successMessage} tone="success" />
            </div>
          ) : null}

          {currentStep === 1 ? (
            <form onSubmit={saveStep1} className="space-y-4 sm:space-y-5">
              <div>
                <SectionTitle
                  title="Qual é o nome da loja?"
                  hint="Use o nome que deve aparecer no ZION e no atendimento ao cliente."
                />
                <input
                  type="text"
                  value={step1Form.store_display_name}
                  onChange={(event) => updateStep1Field("store_display_name", event.target.value)}
                  className="w-full rounded-lg border border-zion-border bg-white px-4 py-2.5 text-base text-zion-ink outline-none transition focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15"
                  placeholder="Ex.: Piscinas do Vale"
                  required
                />
              </div>

              <div>
                <SectionTitle
                  title="Como você definiria a loja?"
                  hint="Descreva em poucas palavras o que a empresa é na sua essência."
                />
                <textarea
                  value={step1Form.store_description}
                  onChange={(event) => updateStep1Field("store_description", event.target.value)}
                  className="min-h-20 resize-y w-full rounded-lg border border-zion-border bg-white px-4 py-2.5 text-base text-zion-ink outline-none transition focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15"
                  placeholder="Ex.: Loja especializada em piscinas, equipamentos e serviços."
                />
              </div>

              <div>
                <SectionTitle
                  title="Em qual cidade e estado fica a base principal da loja?"
                  hint="Informe a cidade e o estado onde fica a base principal. Endereço completo, cobertura e regras detalhadas ficam em Configurações."
                />
                <div className="grid grid-cols-1 gap-4 md:grid-cols-[1fr_180px]">
                  <input
                    type="text"
                    value={step1Form.city}
                    onChange={(event) => updateStep1Field("city", event.target.value)}
                    className="w-full rounded-lg border border-zion-border bg-white px-4 py-2.5 text-base text-zion-ink outline-none transition focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15"
                    placeholder="Cidade"
                    required
                  />
                  <input
                    type="text"
                    value={step1Form.state}
                    onChange={(event) => updateStep1Field("state", event.target.value)}
                    className="w-full rounded-lg border border-zion-border bg-white px-4 py-2.5 text-base text-zion-ink outline-none transition focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15"
                    placeholder="Estado (ex.: São Paulo)"
                    required
                  />
                </div>
              </div>

              <div className="-mx-4 -mb-4 flex flex-wrap items-center justify-between gap-3 border-t border-zion-border bg-zion-canvas/45 px-4 py-3 sm:-mx-6 sm:-mb-5 sm:px-6">
                <span className="text-xs text-zion-muted">Etapa 1 de 4</span>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-zion-primary bg-[linear-gradient(90deg,#061632_0%,#0B315D_50%,#174C85_100%)] px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zion-accent disabled:cursor-not-allowed disabled:border-zion-border disabled:bg-none disabled:bg-slate-200 disabled:text-slate-500 disabled:shadow-none"
                >
                  <OnboardingIcon name="next" className="h-4 w-4" />
                  {saving ? "Salvando..." : "Salvar e continuar"}
                </button>
              </div>
            </form>
          ) : null}

          {currentStep === 2 ? (
            <form onSubmit={saveStep2} className="space-y-4 sm:space-y-5">
              <div>
                <SectionTitle
                  title="O que a loja vende e oferece?"
                  hint="Marque somente o que faz parte da essência atual da empresa. Regras, preços e detalhes operacionais serão configurados depois."
                />
                <SelectorGrid
                  options={STORE_SERVICE_OPTIONS}
                  selectedValues={step2Form.store_services}
                  onToggle={toggleStoreService}
                />
                {step2Form.store_services.includes("outro") ? (
                  <input
                    type="text"
                    value={step2Form.store_services_other}
                    onChange={(event) => updateStep2Field("store_services_other", event.target.value)}
                    className="mt-3 w-full rounded-lg border border-zion-border bg-white px-4 py-2.5 text-base text-zion-ink outline-none transition focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15"
                    placeholder="Qual é o outro produto ou serviço?"
                  />
                ) : null}
              </div>

              <div>
                <SectionTitle
                  title="Quais marcas a loja trabalha?"
                  hint="Opcional. Selecione as principais marcas. Isso não significa que um produto esteja disponível: catálogo e estoque continuam sendo a autoridade."
                />
                <BrandSelectList
                  values={step2Form.brands_worked}
                  onChange={(values) =>
                    setStep2Form((current) => ({ ...current, brands_worked: values }))
                  }
                  otherValue={step2Form.brands_worked_other}
                  onOtherChange={(value) => updateStep2Field("brands_worked_other", value)}
                />
              </div>

              <div className="-mx-4 -mb-4 flex flex-wrap items-center justify-between gap-3 border-t border-zion-border bg-zion-canvas/45 px-4 py-3 sm:-mx-6 sm:-mb-5 sm:px-6">
                <button
                  type="button"
                  onClick={() => changeStep(1)}
                  className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-zion-border bg-white px-4 py-2.5 text-sm font-semibold text-zion-ink transition hover:bg-zion-selected/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zion-accent disabled:opacity-60"
                >
                  <OnboardingIcon name="back" className="h-4 w-4" />
                  Voltar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-zion-primary bg-[linear-gradient(90deg,#061632_0%,#0B315D_50%,#174C85_100%)] px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zion-accent disabled:cursor-not-allowed disabled:border-zion-border disabled:bg-none disabled:bg-slate-200 disabled:text-slate-500 disabled:shadow-none"
                >
                  <OnboardingIcon name="next" className="h-4 w-4" />
                  {saving ? "Salvando..." : "Salvar e continuar"}
                </button>
              </div>
            </form>
          ) : null}

          {currentStep === 3 ? (
            <form onSubmit={saveStep3} className="space-y-4 sm:space-y-5">
              <div>
                <SectionTitle title="Nome do responsável principal" />
                <input
                  type="text"
                  value={step3Form.responsible_name}
                  onChange={(event) => updateStep3Field("responsible_name", event.target.value)}
                  className="w-full rounded-lg border border-zion-border bg-white px-4 py-2.5 text-base text-zion-ink outline-none transition focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15"
                  placeholder="Ex.: Junior"
                  required
                />
              </div>


              <div className="grid gap-2 [&>div]:contents [&>div>h2]:order-1 [&>input]:order-2 [&>div>p]:order-3 [&>div>p]:mt-2 [&>div>p]:rounded-lg [&>div>p]:border [&>div>p]:border-blue-200 [&>div>p]:bg-zion-selected/40 [&>div>p]:p-3 [&>div>p]:text-zion-primary">
                <SectionTitle
                  title="Qual é o WhatsApp autorizado dessa pessoa?"
                  hint="Esse não é o número comercial da loja. Depois da ativação, o ZION usará esse número para reconhecer o responsável quando ele falar com a IA Assistente pelo WhatsApp comercial da loja."
                />
                <input
                  type="text"
                  value={step3Form.responsible_whatsapp}
                  onChange={(event) =>
                    updateStep3Field("responsible_whatsapp", formatWhatsappInput(event.target.value))
                  }
                  className="w-full rounded-lg border border-zion-border bg-white px-4 py-2.5 text-base text-zion-ink outline-none transition focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15"
                  placeholder="Ex.: +55 11 99999-9999"
                  required
                />
              </div>

              <div className="-mx-4 -mb-4 flex flex-wrap items-center justify-between gap-3 border-t border-zion-border bg-zion-canvas/45 px-4 py-3 sm:-mx-6 sm:-mb-5 sm:px-6">
                <button
                  type="button"
                  onClick={() => changeStep(2)}
                  className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-zion-border bg-white px-4 py-2.5 text-sm font-semibold text-zion-ink transition hover:bg-zion-selected/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zion-accent disabled:opacity-60"
                >
                  <OnboardingIcon name="back" className="h-4 w-4" />
                  Voltar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-zion-primary bg-[linear-gradient(90deg,#061632_0%,#0B315D_50%,#174C85_100%)] px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zion-accent disabled:cursor-not-allowed disabled:border-zion-border disabled:bg-none disabled:bg-slate-200 disabled:text-slate-500 disabled:shadow-none"
                >
                  <OnboardingIcon name="next" className="h-4 w-4" />
                  {saving ? "Salvando..." : "Salvar e continuar"}
                </button>
              </div>
            </form>
          ) : null}

          {currentStep === 4 ? (
            <div className="space-y-3">
              {hasSiteOrFacebookPage === null ? (
                <div className="rounded-xl border border-zion-border bg-white p-4 sm:p-5">
                  <p className="flex items-center gap-2 text-sm font-semibold text-zion-ink">
                    <OnboardingIcon name="globe" className="h-4 w-4 shrink-0 text-zion-primary" />
                    Você já tem um site ou Página do Facebook da sua loja?
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {([
                      ["yes", "Sim"],
                      ["no", "Não"],
                    ] as const).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={siteOrFacebookPageSelection === value}
                        onClick={() => setSiteOrFacebookPageSelection(value)}
                        className={cx(
                          "rounded-xl border px-5 py-2.5 text-sm font-semibold transition",
                          siteOrFacebookPageSelection === value
                            ? "border-zion-primary bg-[linear-gradient(90deg,#061632_0%,#0B315D_50%,#174C85_100%)] text-white"
                            : "border-zion-border bg-white text-zion-ink hover:bg-zion-canvas",
                        )}
                      >
                        {label}
                      </button>
                    ))}

                  <button
                    type="button"
                    disabled={siteOrFacebookPageSelection === null}
                    onClick={() => {
                      if (siteOrFacebookPageSelection) setHasSiteOrFacebookPage(siteOrFacebookPageSelection);
                    }}
                    className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-zion-primary bg-[linear-gradient(90deg,#061632_0%,#0B315D_50%,#174C85_100%)] px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zion-accent disabled:cursor-not-allowed disabled:border-zion-border disabled:bg-none disabled:bg-slate-200 disabled:text-slate-500 disabled:shadow-none sm:ml-auto"
                  >
                    Confirmar
                  </button>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm text-gray-600">
                  Site ou Página do Facebook: <span className="font-semibold text-gray-900">{hasSiteOrFacebookPage === "yes" ? "Sim" : "Não"}</span>
                  <button
                    type="button"
                    onClick={() => setHasSiteOrFacebookPage(null)}
                    className="ml-3 font-semibold text-gray-900 underline underline-offset-2"
                  >
                    Alterar
                  </button>
                  {hasSiteOrFacebookPage === "no" ? (
                    <div className="mt-3 flex flex-wrap items-center gap-3">
                      <span>Você pode criar gratuitamente uma Página da sua loja no Facebook.</span>
                      <a
                        href="https://www.facebook.com/pages/create"
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-xl border border-gray-300 px-4 py-2 font-semibold text-gray-900 hover:bg-gray-50"
                      >
                        Criar Página no Facebook
                      </a>
                    </div>
                  ) : null}
                </div>
              )}

              <div
                className={cx(
                  "rounded-xl border bg-white p-4 sm:p-5",
                  whatsappStatusConnected
                    ? "border-zion-border"
                    : whatsappStatusError
                      ? "border-red-200"
                      : "border-amber-200",
                )}
              >
                <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                  <div>
                    <p className="flex items-center gap-2 text-sm font-semibold text-zion-ink"><OnboardingIcon name={4} className="h-5 w-5 shrink-0 text-zion-primary" />WhatsApp comercial da loja</p>
                    <p className="mt-1 text-sm leading-6 text-gray-600">
                      O número comercial deve vir da conexão oficial com a Meta. O onboarding não permite digitar ou trocar esse número manualmente.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void fetchWhatsappStatus()}
                    disabled={whatsappStatusLoading}
                    className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-zion-border bg-white px-4 py-2.5 text-sm font-semibold text-zion-ink transition hover:bg-zion-selected/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zion-accent disabled:opacity-60 shrink-0"
                  >
                    <OnboardingIcon name="refresh" className={cx("h-4 w-4", whatsappStatusLoading && "animate-spin motion-reduce:animate-none")} />
                    {whatsappStatusLoading ? "Atualizando..." : "Atualizar status"}
                  </button>
                </div>

                <div className="mt-3 grid gap-2.5 md:grid-cols-3">
                  <div className="rounded-lg border border-zion-border bg-zion-canvas px-3 py-3 min-w-0">
                    <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Status</p>
                    <p className={cx("mt-1 inline-flex max-w-full rounded-full border px-2.5 py-1 text-xs font-semibold", whatsappStatusConnected ? "border-green-200 bg-green-50 text-green-800" : whatsappStatusError ? "border-red-200 bg-red-50 text-red-800" : "border-amber-200 bg-amber-50 text-amber-800")}>
                      {whatsappStatusConnected
                        ? "Conectado"
                        : whatsappStatusError
                          ? "Status indisponível"
                          : "Ainda não conectado"}
                    </p>
                  </div>
                  {whatsappStatus?.operationalState && whatsappStatus.operationalState !== "connected_unverified" ? (
                    <div className="rounded-lg border border-zion-border bg-zion-canvas px-3 py-3 min-w-0">
                      <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Processamento</p>
                      <p className={cx("mt-1 inline-flex max-w-full rounded-full border px-2.5 py-1 text-xs font-semibold", whatsappStatus.operationalState === "pending_attention" ? "border-amber-300 bg-amber-50 text-amber-800" : whatsappStatus.operationalState === "processing_error" || whatsappStatus.operationalState === "integration_error" ? "border-red-200 bg-red-50 text-red-800" : "border-zion-border bg-white text-zion-muted")}>
                        {whatsappStatus.operationalState === "pending_attention"
                          ? "Há mensagens pendentes"
                          : whatsappStatus.operationalState === "processing_error"
                            ? "Há falha no processamento"
                            : whatsappStatus.operationalState === "integration_error"
                              ? "Integração com falha"
                              : "Não conectado"}
                      </p>
                    </div>
                  ) : null}
                  <div className="rounded-lg border border-zion-border bg-zion-canvas px-3 py-3 min-w-0">
                    <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Número comercial</p>
                    <p className="mt-1 text-base font-semibold text-gray-900">
                      {formatOfficialWhatsappDisplay(whatsappStatus?.displayPhoneNumber) || "Não disponível"}
                    </p>
                  </div>
                </div>

                {whatsappStatusError ? (
                  <p className="mt-4 text-sm text-red-800">{whatsappStatusError}</p>
                ) : null}

                {!whatsappStatusConnected ? (
                  <div className="mt-4 space-y-4 rounded-xl border border-amber-200 bg-white p-4">
                    <p className="text-sm leading-6 text-gray-600">
                      Escolha explicitamente como este numero sera conectado.
                    </p>
                    <div className="flex flex-wrap gap-3">
                      <button
                        type="button"
                        onClick={() => startMetaEmbeddedSignup("connect", "business_app_coexistence")}
                        disabled={embeddedSignupLoading || embeddedSignupSubmitting || Boolean(embeddedSignupPendingOperation)}
                        className="rounded-xl border border-amber-400 bg-amber-50 px-5 py-2.5 text-sm font-semibold text-amber-950 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        Manter WhatsApp Business + Cloud API
                      </button>
                      <button
                        type="button"
                        onClick={() => startMetaEmbeddedSignup("connect", "standard")}
                        disabled={embeddedSignupLoading || embeddedSignupSubmitting || Boolean(embeddedSignupPendingOperation)}
                        className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-zion-primary bg-[linear-gradient(90deg,#061632_0%,#0B315D_50%,#174C85_100%)] px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zion-accent disabled:cursor-not-allowed disabled:border-zion-border disabled:bg-none disabled:bg-slate-200 disabled:text-slate-500 disabled:shadow-none"
                      >
                        Conectar Cloud API convencional
                      </button>
                    </div>

                    {embeddedSignupMessage ? (
                      <p className="text-sm leading-6 text-emerald-800">{embeddedSignupMessage}</p>
                    ) : null}
                    {embeddedSignupPendingOperation ? (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-950">
                        <p>
                          Pedido de troca {embeddedSignupPendingOperation.requestId} está pendente, com o número candidato {embeddedSignupPendingOperation.candidate.displayPhoneNumber}. O número atualmente conectado não foi alterado.
                        </p>
                        <p className="mt-1">
                          Para continuar, use um link autorizado do fluxo seguro de troca desta loja. Este onboarding não cria link nem executa o cutover automaticamente.
                        </p>
                      </div>
                    ) : null}
                    {embeddedSignupError ? (
                      <p className="text-sm leading-6 text-red-800">{embeddedSignupError}</p>
                    ) : null}
                    {embeddedSignupDiagnostic ? (
                      <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs text-gray-700">
                        <p className="font-semibold">Diagnóstico técnico seguro</p>
                        <code className="mt-1 block break-words leading-5">
                          {formatEmbeddedSignupDiagnostic(embeddedSignupDiagnostic)}
                        </code>
                        <button
                          type="button"
                          onClick={() => void copyEmbeddedSignupDiagnostic()}
                          className="mt-2 rounded-lg border border-gray-300 bg-white px-3 py-1.5 font-medium text-gray-700 hover:bg-gray-100"
                        >
                          Copiar diagnóstico
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {organizationId === META_RECOVERY_ORGANIZATION_ID &&
                activeStore.id === META_RECOVERY_STORE_ID ? (
                  <div className="mt-4 space-y-3 rounded-xl border border-blue-200 bg-white p-4">
                    <div>
                      <p className="text-sm font-semibold text-gray-900">Verificar conexão existente — loja META</p>
                      <p className="mt-1 text-sm leading-6 text-gray-600">
                        Solicita uma nova autorização Meta e apenas consulta o estado do WABA e do telefone. Não registra o telefone, não salva uma integração e não consulta nem reutiliza PIN.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => startMetaEmbeddedSignup("verify-existing", "standard")}
                      disabled={
                        embeddedSignupLoading ||
                        embeddedSignupSubmitting ||
                        Boolean(embeddedSignupPendingOperation)
                      }
                      className="rounded-xl border border-blue-300 px-5 py-2.5 text-sm font-semibold text-blue-900 transition hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {embeddedSignupLoading || embeddedSignupSubmitting
                        ? "Verificando com a Meta..."
                        : "Verificar conexão existente"}
                    </button>
                    {embeddedSignupMessage ? (
                      <p className="text-sm leading-6 text-emerald-800">{embeddedSignupMessage}</p>
                    ) : null}
                    {embeddedSignupError ? (
                      <p className="text-sm leading-6 text-red-800">{embeddedSignupError}</p>
                    ) : null}
                  </div>
                ) : null}

              </div>

              <div className="rounded-xl border border-zion-border bg-white p-4 sm:p-5">
                <div className="mb-4">
                  <h2 className="flex items-center gap-2 text-sm font-semibold text-zion-ink"><OnboardingIcon name="document" className="h-4 w-4 text-zion-primary" />Resumo do cadastro inicial</h2>
                  <p className="mt-1 text-sm text-gray-500">
                    Apenas os dados essenciais do onboarding. Os detalhes operacionais e comerciais serão configurados depois.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-x-6 md:grid-cols-2">
                <SummaryRow label="Loja" value={step1Form.store_display_name} />
                <SummaryRow
                  label="Base principal"
                  value={[step1Form.city, step1Form.state].filter(Boolean).join(" / ")}
                />
                <SummaryRow
                  label="Atuação"
                  value={[
                    ...step2Form.store_services
                      .filter((value) => value !== "outro")
                      .map(
                        (value) => STORE_SERVICE_OPTIONS.find((option) => option.value === value)?.label || value,
                      ),
                    step2Form.store_services.includes("outro")
                      ? step2Form.store_services_other
                      : "",
                  ]
                    .filter(Boolean)
                    .join(", ")}
                />
                <SummaryRow
                  label="Marcas trabalhadas"
                  value={resolveMultiChoiceText(
                    step2Form.brands_worked.filter(Boolean),
                    step2Form.brands_worked_other,
                    POOL_MARKET_BRAND_OPTIONS,
                  )}
                />
                <SummaryRow
                  label="Responsável"
                  value={step3Form.responsible_name || cleanText(primaryResponsible?.name)}
                />
                <SummaryRow
                  label="WhatsApp autorizado"
                  value={formatWhatsappInput(
                    step3Form.responsible_whatsapp || cleanText(primaryResponsible?.whatsappNumber),
                  )}
                />
                <SummaryRow
                  label="WhatsApp comercial"
                  value={formatOfficialWhatsappDisplay(whatsappStatus?.displayPhoneNumber)}
                />
                </div>
              </div>

              <div className="-mx-4 -mb-4 flex flex-wrap items-center justify-between gap-3 border-t border-zion-border bg-zion-canvas/45 px-4 py-3 sm:-mx-6 sm:-mb-5 sm:px-6">
                <button
                  type="button"
                  onClick={() => changeStep(3)}
                  className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-zion-border bg-white px-4 py-2.5 text-sm font-semibold text-zion-ink transition hover:bg-zion-selected/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zion-accent disabled:opacity-60"
                >
                  <OnboardingIcon name="back" className="h-4 w-4" />
                  Voltar
                </button>

                <div className="flex flex-col items-stretch gap-2 md:items-end">
                  <button
                    type="button"
                    onClick={activateZion}
                    disabled={saving || !canActivate}
                    className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-zion-primary bg-[linear-gradient(90deg,#061632_0%,#0B315D_50%,#174C85_100%)] px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zion-accent disabled:cursor-not-allowed disabled:border-zion-border disabled:bg-none disabled:bg-slate-200 disabled:text-slate-500 disabled:shadow-none"
                  >
                    <OnboardingIcon name="check" className="h-4 w-4" />
                    {saving ? "Ativando..." : "Ativar ZION"}
                  </button>
                  {!canActivate ? (
                    <p className="max-w-md text-xs leading-5 text-gray-500 md:text-right">
                      A ativação será liberada quando todos os requisitos obrigatórios do onboarding estiverem concluídos.
                    </p>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function OnboardingPage() {
  return (
    <OrgGuard>
      <StoreProvider>
        <OnboardingContent />
      </StoreProvider>
    </OrgGuard>
  );
}
