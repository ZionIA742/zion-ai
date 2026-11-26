import type {
 ComparisonMetricId,
} from "../../lib/zion-admin-comparison-request";

export type ComparisonCategory =
 | "commercial"
 | "sales_ai"
 | "assistant_ai"
 | "whatsapp"
 | "operational"
 | "diagnostics"
 | "costs";

export type ComparisonMetricUnit =
 | "count"
 | "tokens"
 | "brl_cents"
 | "usd"
 | "ms"
 | "percent";

export type ComparisonMetricDefinition = {
 id: ComparisonMetricId;
 category: ComparisonCategory;
 label: string;
 unit: ComparisonMetricUnit;
 dailyAverage: boolean;
 note: string;
 supported: boolean;
};

export const COMPARISON_CATEGORIES: readonly {
 id: ComparisonCategory;
 label: string;
}[] = [
  {
    "id": "commercial",
    "label": "Comercial"
  },
  {
    "id": "sales_ai",
    "label": "IA Vendedora"
  },
  {
    "id": "assistant_ai",
    "label": "IA Assistente"
  },
  {
    "id": "whatsapp",
    "label": "WhatsApp"
  },
  {
    "id": "operational",
    "label": "Operacional"
  },
  {
    "id": "diagnostics",
    "label": "Diagnósticos"
  },
  {
    "id": "costs",
    "label": "Custos"
  }
];

export const COMPARISON_METRICS:
 readonly ComparisonMetricDefinition[] =
 [
  {
    "id": "leads_created",
    "category": "commercial",
    "label": "Leads criados",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "opportunities_created",
    "category": "commercial",
    "label": "Oportunidades criadas",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "quotes_created",
    "category": "commercial",
    "label": "Orçamentos criados",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "quotes_sent_recorded",
    "category": "commercial",
    "label": "Orçamentos com envio registrado",
    "unit": "count",
    "dailyAverage": false,
    "note": "Orçamentos distintos no período, sem duplicidade.",
    "supported": true
  },
  {
    "id": "human_quote_customer_sends",
    "category": "commercial",
    "label": "Envios humanos de orçamentos",
    "unit": "count",
    "dailyAverage": true,
    "note": "Envios aceitos pela Meta para leads ou telefones, excluindo responsáveis.",
    "supported": true
  },
  {
    "id": "negotiation_opportunities",
    "category": "commercial",
    "label": "Oportunidades em negociação registrada",
    "unit": "count",
    "dailyAverage": false,
    "note": "Oportunidades distintas com transição registrada para negociação.",
    "supported": true
  },
  {
    "id": "contracts_completed",
    "category": "commercial",
    "label": "Contratos com conclusão registrada",
    "unit": "count",
    "dailyAverage": true,
    "note": "Conclusão contratual não comprova venda ou pagamento.",
    "supported": true
  },
  {
    "id": "payment_confirmed_cents",
    "category": "commercial",
    "label": "Pagamentos confirmados",
    "unit": "brl_cents",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "payment_reversed_cents",
    "category": "commercial",
    "label": "Pagamentos estornados",
    "unit": "brl_cents",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "payment_net_cents",
    "category": "commercial",
    "label": "Recebimentos líquidos registrados",
    "unit": "brl_cents",
    "dailyAverage": true,
    "note": "Confirmações menos reversões. Não representa faturamento.",
    "supported": true
  },
  {
    "id": "settlement_satisfied_opportunities",
    "category": "commercial",
    "label": "Oportunidades com quitação registrada",
    "unit": "count",
    "dailyAverage": false,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "settlement_reopened_opportunities",
    "category": "commercial",
    "label": "Oportunidades com quitação reaberta",
    "unit": "count",
    "dailyAverage": false,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "sales_completed",
    "category": "commercial",
    "label": "Vendas concluídas",
    "unit": "count",
    "dailyAverage": false,
    "note": "Sem autoridade consolidada de vendas.",
    "supported": false
  },
  {
    "id": "sales_revenue_cents",
    "category": "commercial",
    "label": "Faturamento",
    "unit": "brl_cents",
    "dailyAverage": false,
    "note": "Não pode ser inferido apenas de contratos ou pagamentos.",
    "supported": false
  },
  {
    "id": "average_ticket_cents",
    "category": "commercial",
    "label": "Ticket médio",
    "unit": "brl_cents",
    "dailyAverage": false,
    "note": "Depende da autoridade consolidada de vendas.",
    "supported": false
  },
  {
    "id": "commercial_conversion_rate",
    "category": "commercial",
    "label": "Taxa de conversão comercial",
    "unit": "percent",
    "dailyAverage": false,
    "note": "Depende de vendas comprovadas e população elegível.",
    "supported": false
  },
  {
    "id": "sales_ai_messages",
    "category": "sales_ai",
    "label": "Mensagens registradas da IA Vendedora",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "sales_ai_conversations",
    "category": "sales_ai",
    "label": "Conversas com mensagens da IA Vendedora",
    "unit": "count",
    "dailyAverage": false,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "customer_audio_messages",
    "category": "sales_ai",
    "label": "Áudios recebidos de clientes",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "ai_quotes_prepared",
    "category": "sales_ai",
    "label": "Orçamentos preparados pela IA",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "human_takeover_events",
    "category": "sales_ai",
    "label": "Intervenções humanas registradas",
    "unit": "count",
    "dailyAverage": true,
    "note": "Transições históricas para atendimento humano.",
    "supported": true
  },
  {
    "id": "human_takeover_conversations",
    "category": "sales_ai",
    "label": "Conversas assumidas por humanos",
    "unit": "count",
    "dailyAverage": false,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "sales_ai_response_time_ms",
    "category": "sales_ai",
    "label": "Tempo de resposta ao cliente",
    "unit": "ms",
    "dailyAverage": false,
    "note": "Sem correlação confiável entre mensagem e resposta.",
    "supported": false
  },
  {
    "id": "sales_ai_execution_latency_ms",
    "category": "sales_ai",
    "label": "Tempo de execução da IA Vendedora",
    "unit": "ms",
    "dailyAverage": false,
    "note": "Classificação específica ainda não comprovada.",
    "supported": false
  },
  {
    "id": "assistant_messages",
    "category": "assistant_ai",
    "label": "Mensagens da IA Assistente",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "assistant_incoming_messages",
    "category": "assistant_ai",
    "label": "Mensagens recebidas pela Assistente",
    "unit": "count",
    "dailyAverage": true,
    "note": "Nem toda mensagem recebida representa um comando.",
    "supported": true
  },
  {
    "id": "assistant_reports_generated",
    "category": "assistant_ai",
    "label": "Relatórios gerados",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "assistant_external_notifications_sent",
    "category": "assistant_ai",
    "label": "Notificações externas enviadas",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "assistant_external_notification_failures",
    "category": "assistant_ai",
    "label": "Falhas de notificações externas",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "whatsapp_customer_messages_received",
    "category": "whatsapp",
    "label": "Mensagens recebidas de clientes",
    "unit": "count",
    "dailyAverage": true,
    "note": "Mensagens identificadas pela origem canônica do webhook WhatsApp.",
    "supported": true
  },
  {
    "id": "whatsapp_provider_accepted",
    "category": "whatsapp",
    "label": "Mensagens com aceite da Meta",
    "unit": "count",
    "dailyAverage": true,
    "note": "Aceite não comprova entrega ou leitura.",
    "supported": true
  },
  {
    "id": "whatsapp_delivered",
    "category": "whatsapp",
    "label": "Entregas registradas",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "whatsapp_read",
    "category": "whatsapp",
    "label": "Leituras registradas",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "whatsapp_events_received",
    "category": "whatsapp",
    "label": "Eventos recebidos da Meta",
    "unit": "count",
    "dailyAverage": true,
    "note": "Eventos do webhook. Não equivalem a mensagens.",
    "supported": true
  },
  {
    "id": "whatsapp_send_failures",
    "category": "whatsapp",
    "label": "Falhas históricas de envio",
    "unit": "count",
    "dailyAverage": false,
    "note": "Sem autoridade histórica completa.",
    "supported": false
  },
  {
    "id": "operational_tasks_created",
    "category": "operational",
    "label": "Tarefas criadas",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "operational_tasks_resolved",
    "category": "operational",
    "label": "Tarefas com resolução registrada",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros mutáveis. Resultado histórico parcial.",
    "supported": true
  },
  {
    "id": "historical_pending_tasks",
    "category": "operational",
    "label": "Pendências históricas",
    "unit": "count",
    "dailyAverage": false,
    "note": "O estado atual não reconstrói todo o histórico.",
    "supported": false
  },
  {
    "id": "appointments_created",
    "category": "operational",
    "label": "Compromissos criados",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "technical_visit_records_created",
    "category": "operational",
    "label": "Visitas técnicas cadastradas",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "installation_records_created",
    "category": "operational",
    "label": "Instalações cadastradas",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "appointments_completion_recorded",
    "category": "operational",
    "label": "Compromissos com conclusão integral registrada",
    "unit": "count",
    "dailyAverage": false,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "appointments_held",
    "category": "operational",
    "label": "Compromissos realizados",
    "unit": "count",
    "dailyAverage": true,
    "note": "Primeiro evento canônico de realização, inclusive com acompanhamento pendente.",
    "supported": true
  },
  {
    "id": "technical_visits_held",
    "category": "operational",
    "label": "Visitas técnicas realizadas",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "installations_held",
    "category": "operational",
    "label": "Instalações realizadas",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "appointments_held_with_followup",
    "category": "operational",
    "label": "Compromissos realizados com pendências posteriores",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "technical_visits_fully_completed",
    "category": "operational",
    "label": "Visitas técnicas integralmente concluídas",
    "unit": "count",
    "dailyAverage": false,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "installations_fully_completed",
    "category": "operational",
    "label": "Instalações integralmente concluídas",
    "unit": "count",
    "dailyAverage": false,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "diagnostic_occurrences",
    "category": "diagnostics",
    "label": "Ocorrências de diagnóstico capturadas",
    "unit": "count",
    "dailyAverage": true,
    "note": "Somente ocorrências capturadas e atribuídas à loja.",
    "supported": true
  },
  {
    "id": "diagnostic_incidents",
    "category": "diagnostics",
    "label": "Incidentes de diagnóstico capturados",
    "unit": "count",
    "dailyAverage": false,
    "note": "Incidentes distintos. Não representa todos os erros históricos.",
    "supported": true
  },
  {
    "id": "backend_occurrences",
    "category": "diagnostics",
    "label": "Ocorrências de backend capturadas",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "browser_occurrences",
    "category": "diagnostics",
    "label": "Ocorrências de navegador capturadas",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "ai_diagnostic_occurrences",
    "category": "diagnostics",
    "label": "Ocorrências de IA capturadas",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "whatsapp_diagnostic_occurrences",
    "category": "diagnostics",
    "label": "Ocorrências de WhatsApp capturadas",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "operational_diagnostic_occurrences",
    "category": "diagnostics",
    "label": "Ocorrências operacionais capturadas",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "ai_runs_recorded",
    "category": "diagnostics",
    "label": "Execuções de IA registradas",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "ai_runs_succeeded",
    "category": "diagnostics",
    "label": "Execuções de IA concluídas com sucesso",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "ai_runs_failed",
    "category": "diagnostics",
    "label": "Execuções de IA com falha",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "ai_execution_latency_ms",
    "category": "diagnostics",
    "label": "Tempo médio de execução das IAs",
    "unit": "ms",
    "dailyAverage": false,
    "note": "Latência das execuções bem-sucedidas. Não equivale ao tempo de resposta ao cliente.",
    "supported": true
  },
  {
    "id": "ai_execution_latency_samples",
    "category": "diagnostics",
    "label": "Execuções com latência válida",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "ai_runs_with_cost",
    "category": "costs",
    "label": "Execuções com custo registrado",
    "unit": "count",
    "dailyAverage": true,
    "note": "Registros disponíveis no período.",
    "supported": true
  },
  {
    "id": "ai_cost_usd",
    "category": "costs",
    "label": "Custo de IA registrado",
    "unit": "usd",
    "dailyAverage": true,
    "note": "Consumo registrado, sujeito a lacunas. Não representa necessariamente a cobrança integral do provedor.",
    "supported": true
  },
  {
    "id": "ai_tokens_total",
    "category": "costs",
    "label": "Tokens registrados",
    "unit": "tokens",
    "dailyAverage": true,
    "note": "Tokens de entrada e saída com registros válidos.",
    "supported": true
  },
  {
    "id": "ai_cost_per_service_usd",
    "category": "costs",
    "label": "Custo médio por atendimento",
    "unit": "usd",
    "dailyAverage": false,
    "note": "Sem atribuição completa de custos por atendimento.",
    "supported": false
  }
];

export const DEFAULT_COMPARISON_METRICS:
 readonly ComparisonMetricId[] =
 [
  "leads_created",
  "sales_ai_messages",
  "assistant_messages",
  "whatsapp_provider_accepted",
  "appointments_created",
  "diagnostic_occurrences",
  "ai_cost_usd"
];

export function normalizeMetricSelection(
 selected: readonly ComparisonMetricId[]
): ComparisonMetricId[] {

 const ids=new Set(selected);

 return COMPARISON_METRICS
  .filter(m=>ids.has(m.id))
  .map(m=>m.id);
}

export function setComparisonMetric(
 selected: readonly ComparisonMetricId[],
 id: ComparisonMetricId,
 checked: boolean
): ComparisonMetricId[] {

 const ids=new Set(selected);

 if(checked) ids.add(id);
 else ids.delete(id);

 return normalizeMetricSelection([...ids]);
}

export function setComparisonCategory(
 selected: readonly ComparisonMetricId[],
 category: ComparisonCategory,
 checked: boolean
): ComparisonMetricId[] {

 const ids=new Set(selected);

 for(const metric of COMPARISON_METRICS){

  if(metric.category!==category) continue;

  if(checked) ids.add(metric.id);
  else ids.delete(metric.id);
 }

 return normalizeMetricSelection([...ids]);
}

export function getComparisonCategoryState(
 selected: readonly ComparisonMetricId[],
 category: ComparisonCategory
){

 const ids=new Set(selected);

 const metrics=COMPARISON_METRICS.filter(
  m=>m.category===category
 );

 const count=metrics.filter(
  m=>ids.has(m.id)
 ).length;

 return {
  selected:count,
  total:metrics.length,
  all:metrics.length>0 && count===metrics.length,
  partial:count>0 && count<metrics.length,
 };
}

export function getComparisonMetricDefinition(
 id: ComparisonMetricId
){

 const metric=COMPARISON_METRICS.find(
  m=>m.id===id
 );

 if(!metric){
  throw new Error("UNKNOWN_COMPARISON_METRIC");
 }

 return metric;
}
