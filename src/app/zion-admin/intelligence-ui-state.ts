import type { ManualResult, StatusResult, RefreshStatus } from "./intelligence-client";

export const INTELLIGENCE_TABS = [
  ["overview", "Visão geral"], ["product-usage", "Utilização do sistema"],
  ["ai-performance", "Desempenho das IAs"], ["conversation-quality", "Qualidade das conversas"],
  ["commercial-performance", "Desempenho comercial"], ["security", "Segurança"],
  ["continuous-improvement", "Melhoria contínua"], ["whatsapp-meta", "WhatsApp e Meta"],
  ["insights", "Insights e histórico"],
] as const;

export function manualBlockReason(status: StatusResult | null, busy: boolean, localUntil: number, now: number): string | null {
  if (busy) return "Consulta ou atualização em andamento.";
  if (status?.status !== "available") return "Consulte o status oficial antes de atualizar.";
  if (status.value.manualEnabled !== true) return "A atualização manual está desabilitada.";
  if (status.value.state === "running") return "Uma atualização já está em andamento. Consulte o status novamente após sua conclusão.";
  if (localUntil > now) return "Intervalo mínimo entre atualizações ainda não concluído.";
  // Client time is only an estimate; the server's atomic claim is authoritative.
  const attempt = status.value.lastAttemptAt === null ? null : Date.parse(status.value.lastAttemptAt);
  if (attempt !== null && attempt + 900000 > now) return "Intervalo mínimo estimado de 15 minutos ainda não concluído.";
  return null;
}
export function nextLocalCooldown(previous: number, result: ManualResult, observed: number): number {
  return result.status === "cooldown" ? Math.max(previous, observed + result.retryAfterSeconds * 1000) : previous;
}
export function manualMessage(result: ManualResult): string {
  switch (result.status) {
    case "completed": return "Atualização confirmada pelo servidor. Consulte o status para acompanhar o histórico oficial.";
    case "cooldown": return `Atualização bloqueada pelo servidor. Intervalo restante informado: ${result.retryAfterSeconds} s.`;
    case "busy": return "Já existe uma atualização em andamento.";
    case "disabled": return "A atualização manual está desabilitada.";
    case "denied": return "Sessão ou permissão administrativa inválida.";
    case "processing_failed": return "O servidor confirmou uma falha de processamento. O último sucesso permanece preservado.";
    case "unconfirmed": return "Resultado não confirmado. A gravação pode ter ocorrido. Consulte o status antes de solicitar outra atualização.";
  }
}

// Distinguish absent evidence from confirmed absence, retaining prior success on failed reads.
export function lastSuccessLabel(confirmed: RefreshStatus | null, current: StatusResult | null, loading: boolean): string {
  if (confirmed?.lastSuccessAsOf) {
    const date = new Intl.DateTimeFormat("pt-BR", {dateStyle:"short",timeStyle:"medium",timeZone:"America/Sao_Paulo"}).format(new Date(confirmed.lastSuccessAsOf));
    const origin = confirmed.lastSuccessOrigin === "manual" ? "manual" : "automática";
    return `${date} (${origin})${loading || current?.status !== "available" ? " — status atual não confirmado" : ""}`;
  }
  if (loading) return "Consultando última atualização";
  if (current?.status !== "available" || !confirmed) return current === null ? "Última atualização ainda não confirmada" : "Última atualização não confirmada";
  return confirmed.state === "never_run" ? "Motor ainda não executado" : "Nenhum sucesso registrado";
}
