"use client";
import {useEffect, useId, useRef, useState, type ReactNode} from "react";
import {AlertIcon} from "./ZionAdminAlertsVisual";
import type {NucleusGroup} from "./intelligence-nuclei-presentation";
export const ICON_PATHS = {
 chip:"M6 6h12v12H6zM9 9h6v6H9zM9 2v4m6-4v4M9 18v4m6-4v4M2 9h4m-4 6h4m12-6h4m-4 6h4", overview:"M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z", activity:"M2 12h5l3-8 4 16 3-8h5", chat:"M21 11a9 9 0 0 1-9 9H4l2-4a9 9 0 1 1 15-5ZM8 10h8M8 14h5", trend:"M3 18l7-7 4 4 7-9m-6 0h6v6", history:"M3 12a9 9 0 1 0 3-7M3 3v6h6m3-2v5l4 2", filter:"M3 4h18l-7 8v7l-4 2v-9Z", database:"M21 5c0 2-4 4-9 4S3 7 3 5s4-3 9-3 9 1 9 3ZM3 5v14c0 2 4 3 9 3s9-1 9-3V5M3 12c0 2 4 3 9 3s9-1 9-3", check:"M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Zm-15 0 3 3 7-7", gauge:"M3 19a10 10 0 1 1 18 0H3Zm9-7 5-5M5 13h2m5-8v2m5 6h2", chart:"M4 20V12m6 8V7m6 13V3m5 17H2", spark:"M12 2l2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5Z", down:"m6 9 6 6 6-6", left:"m15 18-6-6 6-6", right:"m9 18 6-6-6-6"
} as const;
type Icon = keyof typeof ICON_PATHS | "brain"|"whatsapp"|"shield"|"warning"|"layers"|"refresh"|"calendar";
export function IntelIcon({kind,spinning=false}:{kind:Icon;spinning?:boolean}){
 if(kind==="brain"||kind==="whatsapp"||kind==="shield"||kind==="warning"||kind==="layers"||kind==="refresh"||kind==="calendar")return <AlertIcon kind={kind} spinning={spinning}/>;
 return <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d={ICON_PATHS[kind]}/></svg>;
}
export function IconTile({kind}:{kind:Icon}){return <span className="zi-icon"><IntelIcon kind={kind}/></span>}
const tabs:Record<string,Icon>={overview:"overview","product-usage":"activity","ai-performance":"brain","conversation-quality":"chat","commercial-performance":"trend",security:"shield","continuous-improvement":"chart","whatsapp-meta":"whatsapp",insights:"history"};
export function TabIcon({id}:{id:string}){return <IntelIcon kind={tabs[id]??"layers"}/>}
export type VisualCard=NucleusGroup["cards"][number];
export type VisualGroup={title:string;cards:readonly VisualCard[];icon?:Icon;description?:string};
// Display-only aliases; canonical IDs, values, availability and evidence stay unchanged.
const METRIC_LABELS:Readonly<Record<string,string>>={
 "all.executions.recorded":"Execuções registradas",
 "all.executions.completed":"Execuções concluídas",
 "all.executions.completedSucceeded":"Execuções concluídas com sucesso",
 "all.executions.completedFailed":"Execuções concluídas com falha",
 "all.tokens.total":"Total de tokens registrados",
};
// R2.4 — presentation-only vocabulary, preserving canonical identities and all evidence.
const ADMIN_LABELS:Readonly<Record<string,string>> = {
 "opportunitiesWithEarlyTransitions": "Oportunidades com transições nas etapas iniciais",
 "transitionsIntoNewLead": "Transições para Novo lead",
 "transitionsIntoQualification": "Transições para Qualificação",
 "transitionsIntoQuote": "Transições para Orçamento",
 "transitionsIntoTechnicalVisit": "Transições para Visita técnica",
 "transitionsIntoNegotiation": "Transições para Negociação",
 "humanLeadQuotesWithAcceptance": "Orçamentos humanos vinculados a leads com aceite do provedor",
 "humanLeadQuoteVersionsWithAcceptance": "Versões de orçamentos humanos vinculadas a leads com aceite do provedor",
 "goalConfigurationRecords": "Registros de configuração de metas",
 "goalEnabledRecords": "Metas habilitadas",
 "goalDisabledRecords": "Metas desabilitadas",
 "goalEnabledValidAmountRecords": "Metas habilitadas com valor válido",
 "goalEnabledInvalidAmountRecords": "Metas habilitadas com valor inválido",
 "verifiedCustomerReceiptRatePercent": "Taxa de recebimento verificado pelo cliente",
 "historicalStageDistribution": "Distribuição histórica por etapa",
 "historicalMonthlyGoal": "Meta mensal histórica",
 "quoteAcceptanceSuccessRatePercent": "Taxa de sucesso de aceite de orçamentos pelo provedor",
 "requestOtpRecords": "Solicitações de código de acesso (OTP)",
 "otpSentRecords": "Registros de envio de código de acesso",
 "otpExpiredRecords": "Registros de códigos de acesso expirados",
 "otpBlockedRecords": "Registros de códigos de acesso bloqueados",
 "resendBlockedRecords": "Reenvios bloqueados",
 "otpResentRecords": "Registros de reenvio de código de acesso",
 "sessionStartedRecords": "Registros de início de sessão",
 "sessionEndedRecords": "Registros de encerramento de sessão",
 "otherEventRecords": "Registros de outros eventos",
 "recordsWithOtpReference": "Registros com referência ao código de acesso",
 "distinctScopedOtpReferences": "Referências distintas de códigos de acesso no escopo",
 "validationFailureRecordSharePercent": "Proporção de registros de falha de validação",
 "validationSuccessRecordSharePercent": "Proporção de registros de sucesso de validação",
 "otpReferenceRecordCoveragePercent": "Cobertura de registros com referência ao código de acesso",
 "repeatedFailureReferenceSharePercent": "Proporção de referências com falhas repetidas",
 "startedRecords": "Registros de operações iniciadas",
 "otherOutcomeRecords": "Registros de outros resultados",
 "accountCreatedSuccessRecords": "Registros de criação de conta com sucesso",
 "firstAccessResendSuccessRecords": "Registros de reenvio de primeiro acesso com sucesso",
 "accountAccessBlockSuccessRecords": "Registros de bloqueio de acesso com sucesso",
 "accountAccessReactivateSuccessRecords": "Registros de reativação de acesso com sucesso",
 "storeSuspendSuccessRecords": "Registros de suspensão de loja com sucesso",
 "storeReactivateSuccessRecords": "Registros de reativação de loja com sucesso",
 "whatsappPinListSuccessRecords": "Registros de listagem de PINs do WhatsApp com sucesso",
 "whatsappPinRevealSuccessRecords": "Registros de exibição de PIN do WhatsApp com sucesso",
 "otherActionSuccessRecords": "Registros de outras ações com sucesso",
 "singleOccurrenceIncidents": "Incidentes com uma única ocorrência",
 "additionalOccurrences": "Ocorrências adicionais",
 "maximumOccurrencesPerIncident": "Máximo de ocorrências por incidente",
 "directlyAffectedStores": "Lojas diretamente afetadas",
 "captureClockInversions": "Inversões de horário de captura",
 "invalidCaptureTimestamps": "Horários de captura inválidos",
 "currentRecords": "Registros no estado atual",
 "excludedInvalidDateRecords": "Registros excluídos por data inválida",
 "includedRecords": "Registros incluídos",
 "infoRecords": "Registros informativos",
 "warningRecords": "Registros de atenção",
 "errorRecords": "Registros de erro",
 "criticalRecords": "Registros críticos",
 "confirmedCauseRecords": "Registros com causa confirmada",
 "hypothesisCauseRecords": "Registros com hipótese de causa",
 "unknownCauseRecords": "Registros com causa desconhecida",
 "resolvedValidTimestampRecords": "Resolvidos com horário válido",
 "resolvedInvalidTimestampRecords": "Resolvidos com horário inválido",
 "nonResolvedWithResolutionTimestamp": "Não resolvidos com horário de resolução",
 "storesWithNonResolvedRecords": "Lojas com registros não resolvidos",
 "nonResolvedAgeSumSeconds": "Soma da idade dos registros não resolvidos (s)",
 "historyRecords": "Registros de histórico",
 "incidentsWithHistory": "Incidentes com histórico",
 "creationRecords": "Registros de criação",
 "resolutionTransitions": "Transições para resolução",
 "reopeningTransitions": "Transições de reabertura",
 "investigationTransitions": "Transições para investigação",
 "recoveryEvidenceHistoryRecords": "Registros históricos de evidência de recuperação",
 "resolutionRefreshRecords": "Registros de atualização da resolução",
 "otherHistoryRecords": "Outros registros históricos",
 "distinctResolvedIncidents": "Incidentes distintos resolvidos",
 "distinctReopenedIncidents": "Incidentes distintos reabertos",
 "failureRecords": "Registros de falha",
 "directRecoveryRecords": "Registros de recuperação direta",
 "indirectlyCoveredRecords": "Registros com cobertura indireta",
 "coveredRecords": "Registros com cobertura de recuperação",
 "withoutRecoveryEvidence": "Registros sem evidência de recuperação",
 "stores": "Total de lojas",
 "storesWithoutIntegration": "Lojas sem integração",
 "integrationRecords": "Registros de integração",
 "disabledIntegrations": "Integrações desabilitadas",
 "activeStatusDisabledIntegrations": "Integrações com status ativo, mas desabilitadas",
 "enabledNonActiveStatusIntegrations": "Integrações habilitadas com status não ativo",
 "standardIntegrations": "Integrações no modo padrão",
 "coexistenceIntegrations": "Integrações em coexistência",
 "unrecordedModeIntegrations": "Integrações sem modo registrado",
 "otherModeIntegrations": "Integrações em outros modos",
 "enabledStandardIntegrations": "Integrações habilitadas no modo padrão",
 "enabledCoexistenceIntegrations": "Integrações habilitadas em coexistência",
 "enabledUnrecordedModeIntegrations": "Integrações habilitadas sem modo registrado",
 "storesWithActiveSubscription": "Lojas com assinatura ativa",
 "storesWithPastDueSubscription": "Lojas com assinatura em atraso",
 "storesWithSuspendedSubscription": "Lojas com assinatura suspensa",
 "storesWithCanceledSubscription": "Lojas com assinatura cancelada",
 "storesWithoutSubscription": "Lojas sem assinatura",
 "storesWithOtherSubscription": "Lojas com outro estado de assinatura",
 "inboxRecords": "Registros na fila de entrada",
 "inboxNoncanonicalRecords": "Registros não canônicos na fila de entrada",
 "inboxInvalidProcessedTimeRecords": "Registros com horário de processamento inválido",
 "inboxProcessedCleanRecords": "Registros processados sem erro",
 "inboxProcessedWithErrorRecords": "Registros processados com erro",
 "inboxOtherErrorRecords": "Registros com outros erros na fila",
 "inboxInvalidAttemptRecords": "Registros com contador de tentativas inválido",
 "inboxUnexpiredLeaseRecords": "Registros com reserva de processamento vigente",
 "inboxAttemptLimitRecords": "Registros no limite de tentativas",
 "inboxClaimableCleanRecords": "Registros elegíveis para processamento sem erro",
 "inboxClaimableRetryableRecords": "Registros elegíveis para nova tentativa",
 "inboxClaimableAgeSumSeconds": "Soma da idade dos registros elegíveis (s)",
 "inboxInconsistentClaimRecords": "Registros com inconsistência na reserva de processamento",
 "inboxRecordedAttemptCounterSum": "Soma dos contadores registrados de tentativas da fila",
 "inboxMultipleAttemptRecords": "Registros com múltiplas tentativas",
 "inboxExcludedReceivedTimestampRecords": "Registros excluídos pelo horário de recebimento",
 "commercialOutboundIntentRecords": "Registros de intenção de envio comercial",
 "commercialPendingRecords": "Intenções de envio comercial pendentes",
 "commercialProcessingRecords": "Intenções de envio comercial em processamento",
 "commercialTemplateRequiredRecords": "Intenções comerciais que exigem modelo de mensagem",
 "commercialSentStateRecords": "Intenções comerciais com estado de envio registrado",
 "commercialFailedStateRecords": "Intenções comerciais com estado de falha",
 "commercialUnrecordedStateRecords": "Intenções comerciais sem estado registrado",
 "commercialOtherStateRecords": "Intenções comerciais em outros estados",
 "responsibleEventRecords": "Registros de eventos do responsável",
 "responsibleReceivedRecords": "Eventos do responsável em estado recebido",
 "responsibleProcessingRecords": "Eventos do responsável em processamento",
 "responsibleSentRecords": "Eventos do responsável em estado enviado",
 "responsibleFailedRecords": "Eventos do responsável em estado de falha",
 "responsibleUncertainRecords": "Eventos do responsável em estado incerto",
 "responsibleReceivedBelowAttemptLimitRecords": "Eventos recebidos do responsável abaixo do limite de tentativas",
 "responsibleReceivedAtAttemptLimitRecords": "Eventos recebidos do responsável no limite de tentativas",
 "responsibleSentWithResponseIdRecords": "Eventos enviados do responsável com identificador de resposta",
 "responsibleRecordedAttemptCounterSum": "Soma dos contadores de tentativas dos eventos do responsável",
 "responsibleInboundLinkRecords": "Eventos do responsável com vínculo de entrada",
 "responsibleAssistantLinkRecords": "Eventos do responsável com vínculo à Assistente",
 "notificationRecords": "Registros de notificações",
 "notificationSentStateRecords": "Notificações em estado enviado",
 "notificationFailedStateRecords": "Notificações em estado de falha",
 "notificationCanceledStateRecords": "Notificações canceladas",
 "notificationReadyStateRecords": "Notificações em estado pronto",
 "notificationOtherStateRecords": "Notificações em outros estados",
 "notificationTransportFailedRecords": "Notificações com falha de transporte",
 "notificationTransportSentRecords": "Notificações com transporte em estado enviado",
 "notificationTransportSendingRecords": "Notificações com transporte em envio",
 "notificationTransportPreparedRecords": "Notificações com transporte preparado",
 "notificationTransportUnrecordedRecords": "Notificações sem estado de transporte registrado",
 "notificationPanelSyncRecords": "Registros de sincronização de notificações com o painel",
 "notificationRecordedAttemptCounterSum": "Soma dos contadores de tentativas das notificações",
 "bindingOpenStateRecords": "Solicitações de vínculo abertas",
 "bindingCompletedStateRecords": "Solicitações de vínculo concluídas",
 "bindingFailedStateRecords": "Solicitações de vínculo com falha",
 "bindingCanceledStateRecords": "Solicitações de vínculo canceladas",
 "bindingExpiredStateRecords": "Solicitações de vínculo expiradas",
 "numberLinkIssuedStateRecords": "Vínculos de número emitidos",
 "numberLinkStartedStateRecords": "Vínculos de número iniciados",
 "numberLinkCompletedStateRecords": "Vínculos de número concluídos",
 "numberLinkRevokedStateRecords": "Vínculos de número revogados",
 "numberLinkExpiredStateRecords": "Vínculos de número expirados",
 "numberLinkOpenPastExpiryRecords": "Vínculos de número abertos após o vencimento",
 "rawWebhookRecords": "Registros brutos de webhook",
 "inboxReceivedRecords": "Registros recebidos na fila de entrada",
 "inboxCanonicalReceivedRecords": "Registros canônicos recebidos na fila de entrada",
 "inboxOtherReceivedRecords": "Outros registros recebidos na fila de entrada",
 "inboxMessageEventRecords": "Eventos de mensagem na fila de entrada",
 "inboxMessageEchoEventRecords": "Eventos de espelhamento de mensagem na fila de entrada",
 "inboxStatusEventRecords": "Eventos de status na fila de entrada",
 "inboxOtherEventKindRecords": "Outros tipos de evento na fila de entrada",
 "inboxCompletionEvidenceRecords": "Registros da fila com evidência de conclusão",
 "inboxWithoutCompletionEvidenceRecords": "Registros da fila sem evidência de conclusão",
 "inboxInvertedCompletionTimeRecords": "Registros da fila com horário de conclusão invertido",
 "inboxCompletionDurationSamples": "Amostras de duração até conclusão do processamento",
 "inboxCompletionDurationSumMs": "Soma das durações até conclusão do processamento (ms)",
 "messagePreparationDurationSamples": "Amostras de duração de preparação de mensagens",
 "messagePreparationDurationSumMs": "Soma das durações de preparação de mensagens (ms)",
 "messageAcceptanceDurationSamples": "Amostras de duração até aceite da mensagem",
 "messageAcceptanceDurationSumMs": "Soma das durações até aceite da mensagem (ms)",
 "messageAcceptanceToDeliveryInversionRecords": "Registros com inversão de horário entre aceite e entrega",
 "messageDeliveryDurationSamples": "Amostras de duração até entrega da mensagem",
 "messageDeliveryDurationSumMs": "Soma das durações até entrega da mensagem (ms)",
 "messageDeliveryToReadDurationSamples": "Amostras de duração entre entrega e leitura",
 "messageDeliveryToReadDurationSumMs": "Soma das durações entre entrega e leitura (ms)",
 "responsibleEventsRegistered": "Eventos do responsável registrados",
 "responsibleSentFinishEvidenceRecords": "Eventos enviados do responsável com evidência de conclusão",
 "responsibleSendDurationSamples": "Amostras de duração de envio ao responsável",
 "responsibleSendDurationSumMs": "Soma das durações de envio ao responsável (ms)",
 "assistantWhatsappInboundMirrorRecords": "Registros de espelhamento de entrada do WhatsApp na Assistente",
 "notificationSentCohortRecords": "Notificações na coorte de envio",
 "notificationDeliveryEvidenceRecords": "Notificações com evidência de entrega",
 "notificationReadEvidenceRecords": "Notificações com evidência de leitura",
 "notificationWithoutDeliveryEvidenceRecords": "Notificações sem evidência de entrega",
 "notificationDeliveryTimeInversionRecords": "Notificações com inversão de horário de entrega",
 "notificationReadTimeInversionRecords": "Notificações com inversão de horário de leitura",
 "notificationDeliveryDurationSamples": "Amostras de duração até entrega de notificações",
 "notificationDeliveryDurationSumMs": "Soma das durações até entrega de notificações (ms)",
 "notificationReadDurationSamples": "Amostras de duração de leitura de notificações",
 "notificationReadDurationSumMs": "Soma das durações de leitura de notificações (ms)",
 "notificationsRegistered": "Notificações registradas",
 "bindingRequestsRegistered": "Solicitações de vínculo registradas",
 "numberLinksRegistered": "Vínculos de número registrados",
 "uncertainReviewEventsRegistered": "Eventos registrados de revisão de resultados incertos",
 "salesCompleted": "Vendas concluídas",
 "salesRevenueCents": "Receita de vendas",
 "averageTicketCents": "Ticket médio",
 "commercialConversionRate": "Taxa de conversão comercial",
 "opportunityReopenings": "Reaberturas de oportunidades",
 "newCommercialCycles": "Novos ciclos comerciais",
 "confirmedPaymentCents": "Pagamentos confirmados",
 "reversedPaymentCents": "Pagamentos estornados",
 "netPaymentCents": "Valor líquido de pagamentos",
 "settledPaymentObligations": "Obrigações de pagamento quitadas",
 "acceptedCommercialProposals": "Propostas comerciais aceitas",
 "completedInstallationsDeliveries": "Instalações e entregas concluídas",
 "postSalePerformance": "Desempenho do pós-venda",
 "completedCommercialOpportunities": "Oportunidades comerciais concluídas",
 "commercialLossRate": "Taxa de perda comercial",
 "salesGoalAttainmentPercent": "Atingimento da meta de vendas",
 "securityIncidents": "Incidentes de segurança",
 "securityIncidentSeverityDistribution": "Distribuição da gravidade dos incidentes de segurança",
 "confirmedCrossStoreViolations": "Violações entre lojas confirmadas",
 "unauthorizedAccessAttempts": "Tentativas de acesso não autorizado",
 "currentAuthenticationCoveragePercent": "Cobertura atual de autenticação",
 "effectiveAccessViolations": "Violações efetivas de acesso",
 "rowLevelSecurityViolations": "Violações de segurança em nível de linha (RLS)",
 "credentialExposureIncidents": "Incidentes de exposição de credenciais",
 "storeSatisfaction": "Satisfação das lojas",
 "featureRequests": "Solicitações de funcionalidades",
 "perceivedProductQuality": "Qualidade percebida do produto",
 "financialImpactOfFailures": "Impacto financeiro das falhas",
 "definitiveImprovementEffectiveness": "Efetividade definitiva das melhorias",
 "completeDiagnosticCoveragePercent": "Cobertura completa de diagnósticos",
 "crossStoreIdenticalRootCauseCount": "Causas-raiz idênticas entre lojas",
 "perStoreCapturePipelineHealth": "Saúde do fluxo de captura por loja",
 "currentOperationalImpact": "Impacto operacional atual",
 "liveMetaConnectivity": "Conectividade em tempo real com a Meta",
 "historicalConnectionUptimePercent": "Disponibilidade histórica da conexão",
 "historicalWabaTransitions": "Transições históricas da conta WhatsApp Business",
 "completeHistoricalSendFailures": "Falhas históricas completas de envio",
 "completeWebhookReceptionCoveragePercent": "Cobertura completa de recebimento de webhooks",
 "providerDeliveryEventCount": "Contagem de eventos de entrega do provedor",
 "verifiedDocumentShareTransport": "Transporte verificado de compartilhamento de documentos",
 "metaAccountQualityRating": "Classificação de qualidade da conta Meta",
 "completePhysicalMessageVolume": "Volume físico completo de mensagens",
 "confirmedCurrentCustomerImpact": "Impacto atual confirmado no cliente",
 "leads_created": "Leads criados",
 "opportunities_created": "Oportunidades criadas",
 "followup_events_recorded": "Eventos de Follow-up registrados",
 "quotes_created": "Orçamentos criados",
 "quotes_sent_recorded": "Orçamentos com envio registrado",
 "human_quote_customer_sends": "Envios humanos de orçamentos ao cliente",
 "quote_pdf_versions_recorded": "Versões de PDF de orçamento registradas",
 "contracts_completed": "Contratos com conclusão registrada",
 "contract_pdf_versions_recorded": "Versões de PDF de contrato registradas",
 "catalog_quote_items_recorded": "Itens de catálogo registrados em orçamentos",
 "sales_ai_messages": "Mensagens da IA Vendedora",
 "assistant_messages": "Mensagens da IA Assistente",
 "assistant_incoming_messages": "Mensagens recebidas pela Assistente",
 "appointments_created": "Compromissos criados",
 "whatsapp_incoming_recorded": "Mensagens recebidas pelo WhatsApp registradas",
 "whatsapp_accepted_recorded": "Mensagens com aceite do WhatsApp registrado",
 "payment_events_recorded": "Eventos de pagamento registrados"
};
const ADMIN_SIGNAL_SUFFIXES:Readonly<Record<string,string>>={
 " — eventos registrados":" — eventos registrados",
 " — dias-loja registrados":" — dias-loja registrados",
 " — PDFs registrados":" — PDFs registrados"
};
function ownLabel(map:Readonly<Record<string,string>>,key:string):string|undefined{
 return Object.prototype.hasOwnProperty.call(map,key)?map[key]:undefined;
}
function preserveAcronyms(text:string){return text.replace(/\bcrm\b/gi,"CRM").replace(/\bia(s?)\b/gi,(_,plural:string)=>"IA"+plural.toLowerCase()).replace(/\bpdf(s?)\b/gi,(_,plural:string)=>"PDF"+plural.toLowerCase()).replace(/\bwhatsapp\b/gi,"WhatsApp");}
export function metricLabel(item:VisualCard){
 const alias=ownLabel(METRIC_LABELS,item.id);if(alias)return alias;
 const label=item.label;
 const direct=ownLabel(ADMIN_LABELS,label);if(direct)return direct;
 for(const suffix of Object.keys(ADMIN_SIGNAL_SUFFIXES)){
  if(label.endsWith(suffix)){
   const stem=label.slice(0,-suffix.length);const translated=ownLabel(ADMIN_LABELS,stem);
   if(translated)return translated+ADMIN_SIGNAL_SUFFIXES[suffix];
   // Unknown future signal: maintain card/value/status without surfacing raw identifier.
   if(/^[A-Za-z0-9_]+$/.test(stem))return "Sinal sem título cadastrado"+ADMIN_SIGNAL_SUFFIXES[suffix];
  }
 }
 if(label===item.id||/^[a-z][a-z0-9]*[A-Z][A-Za-z0-9]*$/.test(label)||/^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/.test(label))return "Indicador sem título cadastrado";
 return preserveAcronyms(label);
}
export function showMetricStatus(item:VisualCard){return item.status!=="Aguardando consulta"||Boolean(item.reason)||Boolean(item.detail);}
export function Metric({item,compact=false}:{item:VisualCard;compact?:boolean}){return <div className={compact?"zi-mini":"zi-metric"}><h4>{metricLabel(item)}</h4><strong>{item.value}</strong>{!compact&&<>{item.percent !== undefined&&<progress aria-label={metricLabel(item)} max={100} value={item.percent}/>}{showMetricStatus(item)&&<p className="zi-status">{item.status}</p>}{item.reason&&<p>Motivo: {item.reason}</p>}{item.detail&&<p>{item.detail}</p>}</>}{compact&&showMetricStatus(item)&&<small className={item.status === "Registro disponível" || item.status === "Disponível" ? "zi-available" : "zi-nonavailable"}>{item.status}</small>}</div>}
function metricIcon(item:VisualCard,index:number):Icon {
 const s=(item.label+" "+item.id).toLowerCase();
 if(/falha|erro|failed|denied|vencid|risco/.test(s))return "warning";
 if(/sucesso|success|conclu|aceite/.test(s))return "check";
 if(/token/.test(s))return "chip";
 if(/custo|cost|pagamento|finance/.test(s))return "database";
 if(/latência|latency|tempo|duração/.test(s))return "gauge";
 if(/mensage|message|conversa|chat/.test(s))return "chat";
 if(/cobertura|coverage|segurança|audit/.test(s))return "shield";
 return (["layers","activity","chart","trend","spark"] as const)[index%5];
}
export function decorateGroups(groups:readonly VisualGroup[],tab:string):VisualGroup[]{
 const tabIcon=tabs[tab]??"layers";
 return groups.map((g,i)=>{
  const t=g.title.toLowerCase();
  const icon:Icon=/latência|tempo|duração/.test(t)?"gauge":/custo|token|cobertura|fontes/.test(t)?"database":/falha|incidente|erro/.test(t)?"warning":/segurança|auditoria|acesso/.test(t)?"shield":/mensagen|mensagem|conversa/.test(t)?"chat":/whatsapp|webhook/.test(t)?"whatsapp":/ia |ias|assistente|vendedora/.test(t)?"brain":/histórico|período/.test(t)?"history":([tabIcon,"activity","chart","trend"] as const)[i%4];
  return {...g,icon:g.icon??icon,description:g.description??`Indicadores de ${preserveAcronyms(g.title.toLowerCase()).replace(/\bfollow-up\b/g,"Follow-up")}.`};
 });
}
export function Highlights({cards,icons}:{cards:readonly VisualCard[];icons?:readonly Icon[]}){return <div className={`zi-kpis zi-kpis-${cards.length}`}>{cards.map((item,i)=><article key={item.id} className="zi-kpi"><IconTile kind={icons?.[i]??metricIcon(item,i)}/><Metric item={item} compact/></article>)}</div>}
export function pageItems<T>(items:readonly T[],page:number){const pages=Math.max(1,Math.ceil(items.length/5));const current=Math.max(0,Math.min(page,pages-1));return {pages,current,items:items.slice(current*5,current*5+5)};}
export function DetailDialog({title,onClose,children,icon="layers",footerExtra}:{title:string;onClose:()=>void;children:ReactNode;icon?:Icon;footerExtra?:ReactNode}){
 const ref=useRef<HTMLDialogElement>(null); const titleId=useId();
 useEffect(()=>{const dialog=ref.current;if(!dialog)return;const prior=document.activeElement instanceof HTMLElement?document.activeElement:null;dialog.showModal();return()=>{if(dialog.open)dialog.close();if(prior?.isConnected)prior.focus();};},[]);
 return <dialog ref={ref} className="zi-dialog" aria-labelledby={titleId} onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===e.currentTarget)onClose();}}><div className="zi-dialog-frame"><header className="zi-dialog-header"><IconTile kind={icon}/><div><h3 id={titleId}>{title}</h3><p className="zi-help">Indicadores e evidências do módulo</p></div><button autoFocus type="button" className="zi-button zi-close" aria-label="Fechar detalhes" onClick={onClose}>×</button></header><div className="zi-dialog-body">{children}</div><footer className="zi-dialog-footer">{footerExtra}<button type="button" className="zi-primary" onClick={onClose}>Fechar</button></footer></div></dialog>;
}
export function GroupCard({group}:{group:VisualGroup}){
 const [open,setOpen]=useState(false);const [page,setPage]=useState(0);const [detailTab,setDetailTab]=useState<"indicators"|"coverage">("indicators");const {pages,current,items}=pageItems(group.cards,page);
 return <article className="zi-group"><button type="button" className="zi-group-trigger" aria-haspopup="dialog" onClick={()=>{setPage(0);setDetailTab("indicators");setOpen(true);}}><span className="zi-group-head"><IconTile kind={group.icon??"layers"}/><span><strong>{group.title}</strong><small>{group.description??`${group.cards.length} indicadores`}</small></span><span className="zi-arrow"><IntelIcon kind="right"/></span></span><span className="zi-summary">{group.cards.slice(0,3).map(item=><span className="zi-mini" key={item.id}><span className="zi-mini-label">{metricLabel(item)}</span><strong>{item.value}</strong>{showMetricStatus(item)&&<small className={item.status === "Registro disponível" || item.status === "Disponível" ? "zi-available" : "zi-nonavailable"}>{item.status}</small>}</span>)}</span></button>{open&&<DetailDialog title={group.title} icon={group.icon} onClose={()=>setOpen(false)} footerExtra={pages>1?<div className="zi-pages"><span>Página {current+1} de {pages}</span><button type="button" aria-label="Página anterior" disabled={current===0} onClick={()=>setPage(current-1)}><IntelIcon kind="left"/></button><button type="button" aria-label="Próxima página" disabled={current+1>=pages} onClick={()=>setPage(current+1)}><IntelIcon kind="right"/></button></div>:undefined}><nav className="zi-detail-tabs" aria-label="Áreas dos detalhes"><button type="button" className={detailTab==="indicators"?"zi-primary":"zi-button"} aria-pressed={detailTab==="indicators"} onClick={()=>setDetailTab("indicators")}>Indicadores</button><button type="button" className={detailTab==="coverage"?"zi-primary":"zi-button"} aria-pressed={detailTab==="coverage"} onClick={()=>setDetailTab("coverage")}>Cobertura e limitações</button></nav>{group.description&&<p className="zi-help">{group.description}</p>}{group.cards.some(item=>!showMetricStatus(item))&&<p className="zi-help" role="status">Aguardando consulta. Os valores ainda não foram consultados.</p>}<div className="zi-detail-grid">{items.map(item=>detailTab==="indicators"?<Metric key={item.id} item={item}/>:<div className="zi-metric" key={item.id}><h4>{metricLabel(item)}</h4>{showMetricStatus(item)&&<p className="zi-status">{item.status}</p>}{item.reason&&<p>Motivo: {item.reason}</p>}{item.detail&&<p>{item.detail}</p>}{showMetricStatus(item)&&!item.reason&&!item.detail&&<p>{item.value==="—"?"Nenhuma evidência confirmada nesta consulta.":"Nenhuma limitação adicional informada neste registro."}</p>}</div>)}</div></DetailDialog>}</article>;
}
export function Groups({groups}:{groups:readonly VisualGroup[]}){const ai=groups[0]?.title==="Operação das IAs";const rest=groups.slice(4);const extra=ai?rest.filter(g=>!(/latência|identificação|cobertura/i.test(g.title))):rest.length?rest:groups.map(g=>({...g,cards:g.cards.slice(3)})).filter(g=>g.cards.length);const analysis=ai?rest.filter(g=>/latência|identificação|cobertura/i.test(g.title)):[];return <><div className="zi-groups">{groups.slice(0,4).map((g,i)=><GroupCard key={`${i}:${g.title}`} group={g}/>)}</div>{[{title:ai?"Mais indicadores de IA":"Mais indicadores",items:extra},{title:"Detalhamentos e análises",items:analysis}].filter(g=>g.items.length).map(g=><details key={g.title} className="zi-more"><summary><IconTile kind="layers"/><span><strong>{g.title}</strong><small>{g.items.length} grupos de informações detalhadas</small></span><IntelIcon kind="down"/></summary><div className="zi-groups">{g.items.map((item,i)=><GroupCard key={`${i}:${item.title}`} group={item}/>)}</div></details>)}</>}
export function ContextDetails({children}:{children:ReactNode}){return <details className="zi-context"><summary>Contexto e cobertura da consulta</summary>{children}</details>}
