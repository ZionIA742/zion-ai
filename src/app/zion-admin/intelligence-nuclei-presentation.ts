import { createIntelligenceMetric } from "../../lib/zion-admin-intelligence-engine";
import type { NucleusEnvelope, NucleusTab } from "./intelligence-nuclei-client";

type Card = Readonly<{id:string;label:string;value:string;status:string;reason:string|null;detail?:string;percent?:number}>;
export type NucleusGroup = Readonly<{title:string;cards:readonly Card[]}>;
export type NucleusPresentation = Readonly<{groups:readonly NucleusGroup[];note:string}>;
type Descriptor = readonly [string,string,Readonly<Record<string,string>>];
export const NUCLEUS_PRESENTATION_DESCRIPTORS: Record<Exclude<NucleusTab,"product-usage">, readonly Descriptor[]> = {
  "ai-performance": [],
  "conversation-quality": [
    [
      "Mensagens do CRM — período",
      "global.historical.crmMessages",
      {
        "retainedRecords": "Mensagens registradas",
        "customerIncoming": "Mensagens recebidas",
        "salesAiOutgoing": "Mensagens da IA Vendedora",
        "humanOutgoing": "Mensagens humanas",
        "capturedContextCoveragePercent": "Cobertura de contexto",
        "aiAcceptanceCoveragePercent": "Cobertura de aceite de mensagens da IA",
        "humanAcceptanceCoveragePercent": "Cobertura de aceite de mensagens humanas",
        "actualCustomerReceiptRatePercent": "Recebimento efetivo pelo cliente"
      }
    ],
    [
      "IA Vendedora — período",
      "global.historical.salesAi",
      {
        "recordedSets": "Conjuntos de resposta registrados",
        "validPairs": "Pares válidos",
        "providerAcceptedPairs": "Pares aceitos pelo provedor",
        "pairsWithDeliveryTimestamp": "Pares com entrega registrada",
        "pairsWithReadTimestamp": "Pares com leitura registrada",
        "acceptanceCoveragePercent": "Cobertura de aceite",
        "pairsWithoutAcceptanceEvidence": "Pares sem evidência de aceite",
        "deliveryTimestampCoveragePercent": "Cobertura de registro de entrega",
        "readTimestampCoveragePercent": "Cobertura de registro de leitura",
        "actualCustomerResponseRatePercent": "Taxa real de resposta do cliente",
        "provenSendFailureRatePercent": "Taxa comprovada de falha de envio"
      }
    ],
    [
      "Latência de aceite da Vendedora — período",
      "global.historical.salesAi.acceptanceLatency",
      {
        "samples": "Amostras",
        "sampleCoveragePercent": "Cobertura de amostras",
        "averageMs": "Média",
        "p50Ms": "Mediana",
        "p95Ms": "P95"
      }
    ],
    [
      "IA Assistente — período",
      "global.historical.assistantAi",
      {
        "outgoingRecords": "Registros de saída",
        "matchedRequestRecords": "Solicitações vinculadas",
        "validLinkedReplyRecords": "Respostas vinculadas válidas",
        "explicitReplyCoveragePercent": "Cobertura de respostas vinculadas",
        "referenceMatchCoveragePercent": "Cobertura de correspondência de referências",
        "firstResponseTimeMs": "Primeira resposta",
        "actualRequestResponseRatePercent": "Taxa efetiva de resposta"
      }
    ],
    [
      "Latência registrada da Assistente — período",
      "global.historical.assistantAi.recordedReplyLatency",
      {
        "samples": "Amostras",
        "averageMs": "Média",
        "p50Ms": "Mediana",
        "p95Ms": "P95"
      }
    ],
    [
      "Conversas — estado atual",
      "global.current.conversations",
      {
        "scopedConversations": "Conversas no escopo",
        "closedConversations": "Conversas encerradas",
        "withoutEligibleMessages": "Sem mensagens elegíveis",
        "projectionLastTimestampMismatches": "Divergências de projeção"
      }
    ],
    [
      "Compromissos — estado atual",
      "global.current.commitments",
      {
        "activeCommitments": "Compromissos ativos",
        "overdueActiveCommitments": "Compromissos ativos vencidos",
        "overdueActiveSharePercent": "Proporção de vencidos",
        "fulfillmentRatePercent": "Taxa de cumprimento"
      }
    ],
    [
      "Avaliações ainda sem autoridade",
      "global.qualityAssessment",
      {
        "semanticQualityScore": "Qualidade semântica",
        "commercialQualityScore": "Qualidade comercial",
        "customerSatisfactionScore": "Satisfação do cliente"
      }
    ],
    [
      "Controle humano — estado atual",
      "global.current.humanControl",
      {
        "humanControlFlag": "Conversas com controle humano",
        "unreleasedLeases": "Reservas não liberadas",
        "hardHolds": "Bloqueios rígidos",
        "flagWithoutUnreleasedLease": "Controle sem reserva ativa",
        "unreleasedLeaseWithoutFlag": "Reserva sem indicação de controle",
        "flagLeaseMismatchCount": "Divergências entre controle e reserva",
        "humanControlFlagSharePercent": "Proporção sob controle humano",
        "flagLeaseAgreementCoveragePercent": "Cobertura de concordância entre controle e reserva"
      }
    ],
    [
      "Sinais de espera — estado atual",
      "global.current.waiting",
      {
        "recordedWaitingSignals": "Sinais de espera registrados",
        "nonclosedWaitingSignals": "Sinais em conversas não encerradas",
        "nonclosedWaitingUnderHumanControl": "Espera sob controle humano",
        "missingLaterAcceptanceEvidence": "Sem evidência posterior de aceite",
        "waitingSignalSharePercent": "Proporção de sinais de espera",
        "missingAcceptanceEvidenceSharePercent": "Proporção sem evidência de aceite posterior",
        "waitingUnderHumanControlSharePercent": "Espera sob controle humano (%)",
        "provenUnansweredCustomers": "Clientes comprovadamente sem resposta"
      }
    ],
    [
      "Idade dos sinais de espera — estado atual",
      "global.current.waiting.age",
      {
        "samples": "Amostras",
        "averageMs": "Idade média",
        "longestMs": "Maior idade registrada"
      }
    ]
  ],
  "commercial-performance": [
    [
      "Eventos comerciais — período",
      "global.historical.counts",
      {
        "earlyStageTransitionEvents": "Transições iniciais registradas",
        "opportunitiesWithEarlyTransitions": "opportunitiesWithEarlyTransitions",
        "transitionsIntoNewLead": "transitionsIntoNewLead",
        "transitionsIntoQualification": "transitionsIntoQualification",
        "transitionsIntoQuote": "transitionsIntoQuote",
        "transitionsIntoTechnicalVisit": "transitionsIntoTechnicalVisit",
        "transitionsIntoNegotiation": "transitionsIntoNegotiation",
        "humanLeadQuoteAcceptedOperations": "Operações de envio humano aceitas pelo provedor",
        "humanLeadQuotesWithAcceptance": "humanLeadQuotesWithAcceptance",
        "humanLeadQuoteVersionsWithAcceptance": "humanLeadQuoteVersionsWithAcceptance",
        "contractRecordsCreated": "Registros de contratos criados"
      }
    ],
    [
      "Funil e metas — estado atual",
      "global.current.counts",
      {
        "opportunityRecords": "Oportunidades registradas",
        "newLeadStageRecords": "Novo lead",
        "qualificationStageRecords": "Qualificação",
        "quoteStageRecords": "Orçamento",
        "technicalVisitStageRecords": "Visita técnica",
        "negotiationStageRecords": "Negociação",
        "paymentClosingStageRecords": "Pagamento / fechamento",
        "installationDeliveryStageRecords": "Instalação / entrega",
        "postSaleStageRecords": "Pós-venda",
        "lostStageRecords": "Perdidas",
        "concludedStageRecords": "Concluídas",
        "otherStageRecords": "Outras etapas",
        "goalConfigurationRecords": "goalConfigurationRecords",
        "goalEnabledRecords": "goalEnabledRecords",
        "goalDisabledRecords": "goalDisabledRecords",
        "goalEnabledValidAmountRecords": "goalEnabledValidAmountRecords",
        "goalEnabledInvalidAmountRecords": "goalEnabledInvalidAmountRecords",
        "goalEnabledValidAmountCents": "Soma das metas mensais válidas habilitadas"
      }
    ],
    [
      "Metas — configuração atual",
      "global.current.goals",
      {
        "goalConfigurationCoveragePercent": "Cobertura da configuração",
        "goalEnabledStoreSharePercent": "Lojas com meta habilitada",
        "validEnabledGoalCoveragePercent": "Cobertura de metas válidas",
        "averageConfiguredGoalCents": "Meta mensal média configurada"
      }
    ],
    [
      "Avaliações indisponíveis",
      "global.unavailableAssessments",
      {
        "verifiedCustomerReceiptRatePercent": "verifiedCustomerReceiptRatePercent",
        "historicalStageDistribution": "historicalStageDistribution",
        "historicalMonthlyGoal": "historicalMonthlyGoal",
        "quoteAcceptanceSuccessRatePercent": "quoteAcceptanceSuccessRatePercent"
      }
    ],
    [
      "Distribuição do funil — estado atual",
      "global.current.stageDistributionPercent",
      {
        "newLeadStageRecords": "Novo lead",
        "qualificationStageRecords": "Qualificação",
        "quoteStageRecords": "Orçamento",
        "technicalVisitStageRecords": "Visita técnica",
        "negotiationStageRecords": "Negociação",
        "paymentClosingStageRecords": "Pagamento / fechamento",
        "installationDeliveryStageRecords": "Instalação / entrega",
        "postSaleStageRecords": "Pós-venda",
        "lostStageRecords": "Perdidas",
        "concludedStageRecords": "Concluídas",
        "otherStageRecords": "Outras etapas"
      }
    ],
    [
      "Distribuição das transições iniciais — período",
      "global.historical.earlyTransitionDistributionPercent",
      {
        "transitionsIntoNewLead": "Novo lead",
        "transitionsIntoQualification": "Qualificação",
        "transitionsIntoQuote": "Orçamento",
        "transitionsIntoTechnicalVisit": "Visita técnica",
        "transitionsIntoNegotiation": "Negociação"
      }
    ]
  ],
  "security": [
    [
      "Eventos de login e OTP — período",
      "global.login.counts",
      {
        "eventRecords": "Eventos de login",
        "requestOtpRecords": "requestOtpRecords",
        "otpSentRecords": "otpSentRecords",
        "otpValidateFailedRecords": "Validações OTP com falha",
        "otpValidateSucceededRecords": "Validações OTP com sucesso",
        "otpExpiredRecords": "otpExpiredRecords",
        "otpBlockedRecords": "otpBlockedRecords",
        "resendBlockedRecords": "resendBlockedRecords",
        "otpResentRecords": "otpResentRecords",
        "sessionStartedRecords": "sessionStartedRecords",
        "sessionEndedRecords": "sessionEndedRecords",
        "otherEventRecords": "otherEventRecords",
        "recordsWithOtpReference": "recordsWithOtpReference",
        "distinctScopedOtpReferences": "distinctScopedOtpReferences",
        "repeatedFailedOtpReferenceGroups": "Referências com falhas repetidas"
      }
    ],
    [
      "Cobertura de evidência de OTP — período",
      "global.login",
      {
        "validationFailureRecordSharePercent": "validationFailureRecordSharePercent",
        "recordedValidationEvents": "Eventos de validação OTP registrados",
        "validationSuccessRecordSharePercent": "validationSuccessRecordSharePercent",
        "otpReferenceRecordCoveragePercent": "otpReferenceRecordCoveragePercent",
        "repeatedFailureReferenceSharePercent": "repeatedFailureReferenceSharePercent"
      }
    ],
    [
      "Auditoria administrativa — período",
      "global.administrativeAudit.counts",
      {
        "eventRecords": "Eventos de auditoria",
        "distinctOperationIds": "Operações distintas",
        "startedRecords": "startedRecords",
        "successRecords": "Registros de sucesso",
        "failedRecords": "Registros de falha",
        "deniedRecords": "Registros de acesso negado",
        "otherOutcomeRecords": "otherOutcomeRecords",
        "accountCreatedSuccessRecords": "accountCreatedSuccessRecords",
        "firstAccessResendSuccessRecords": "firstAccessResendSuccessRecords",
        "accountAccessBlockSuccessRecords": "accountAccessBlockSuccessRecords",
        "accountAccessReactivateSuccessRecords": "accountAccessReactivateSuccessRecords",
        "storeSuspendSuccessRecords": "storeSuspendSuccessRecords",
        "storeReactivateSuccessRecords": "storeReactivateSuccessRecords",
        "whatsappPinListSuccessRecords": "whatsappPinListSuccessRecords",
        "whatsappPinRevealSuccessRecords": "whatsappPinRevealSuccessRecords",
        "otherActionSuccessRecords": "otherActionSuccessRecords"
      }
    ],
    [
      "Resultados de auditoria — período",
      "global.administrativeAudit",
      {
        "recordedTerminalEvents": "Eventos com resultado terminal",
        "terminalSuccessRecordSharePercent": "Sucesso registrado",
        "terminalFailureRecordSharePercent": "Falha registrada",
        "terminalDenialRecordSharePercent": "Negação registrada"
      }
    ],
    [
      "Distribuição dos resultados de auditoria — período",
      "global.administrativeAudit.outcomeDistributionPercent",
      {
        "startedRecords": "Iniciados",
        "successRecords": "Sucesso",
        "failedRecords": "Falha",
        "deniedRecords": "Negados",
        "otherOutcomeRecords": "Outros resultados"
      }
    ]
  ],
  "continuous-improvement": [
    [
      "Ocorrências capturadas — período",
      "global.historical.counts",
      {
        "occurrenceRecords": "Ocorrências capturadas",
        "distinctIncidents": "Incidentes distintos",
        "singleOccurrenceIncidents": "singleOccurrenceIncidents",
        "repeatedOccurrenceIncidents": "Incidentes com ocorrências repetidas",
        "additionalOccurrences": "additionalOccurrences",
        "maximumOccurrencesPerIncident": "maximumOccurrencesPerIncident",
        "directlyAffectedStores": "directlyAffectedStores",
        "captureClockInversions": "captureClockInversions",
        "invalidCaptureTimestamps": "invalidCaptureTimestamps"
      }
    ],
    [
      "Incidentes — estado atual",
      "global.current.counts",
      {
        "currentRecords": "currentRecords",
        "excludedInvalidDateRecords": "excludedInvalidDateRecords",
        "includedRecords": "includedRecords",
        "openRecords": "Registros abertos",
        "investigatingRecords": "Em investigação",
        "resolvedRecords": "Registros resolvidos",
        "nonResolvedRecords": "Incidentes não resolvidos",
        "nonResolvedCriticalRecords": "Críticos não resolvidos",
        "nonResolvedAtLeast30Days": "Não resolvidos há 30 dias ou mais",
        "infoRecords": "infoRecords",
        "warningRecords": "warningRecords",
        "errorRecords": "errorRecords",
        "criticalRecords": "criticalRecords",
        "confirmedCauseRecords": "confirmedCauseRecords",
        "hypothesisCauseRecords": "hypothesisCauseRecords",
        "unknownCauseRecords": "unknownCauseRecords",
        "resolvedValidTimestampRecords": "resolvedValidTimestampRecords",
        "resolvedInvalidTimestampRecords": "resolvedInvalidTimestampRecords",
        "nonResolvedWithResolutionTimestamp": "nonResolvedWithResolutionTimestamp",
        "storesWithNonResolvedRecords": "storesWithNonResolvedRecords",
        "nonResolvedAgeSumSeconds": "nonResolvedAgeSumSeconds"
      }
    ],
    [
      "Evolução registrada — período",
      "global.history.counts",
      {
        "historyRecords": "historyRecords",
        "incidentsWithHistory": "incidentsWithHistory",
        "creationRecords": "creationRecords",
        "resolutionTransitions": "resolutionTransitions",
        "reopeningTransitions": "reopeningTransitions",
        "investigationTransitions": "investigationTransitions",
        "recoveryEvidenceHistoryRecords": "recoveryEvidenceHistoryRecords",
        "resolutionRefreshRecords": "resolutionRefreshRecords",
        "otherHistoryRecords": "otherHistoryRecords",
        "distinctResolvedIncidents": "distinctResolvedIncidents",
        "distinctReopenedIncidents": "distinctReopenedIncidents"
      }
    ],
    [
      "Recuperação operacional registrada",
      "global.operationalRecovery.counts",
      {
        "failureRecords": "failureRecords",
        "directRecoveryRecords": "directRecoveryRecords",
        "indirectlyCoveredRecords": "indirectlyCoveredRecords",
        "coveredRecords": "coveredRecords",
        "withoutRecoveryEvidence": "withoutRecoveryEvidence"
      }
    ],
    [
      "Cobertura de recuperação operacional",
      "global.operationalRecovery",
      {
        "directRecoveryEvidenceSharePercent": "Recuperação direta registrada",
        "indirectRecoveryEvidenceSharePercent": "Recuperação indireta registrada",
        "recoveryEvidenceCoveragePercent": "Cobertura de evidência de recuperação",
        "withoutRecoveryEvidenceSharePercent": "Sem evidência de recuperação"
      }
    ],
    [
      "Recorrência e qualidade da captura — período",
      "global.historical",
      {
        "repeatedIncidentSharePercent": "Incidentes com repetição",
        "singleOccurrenceIncidentSharePercent": "Incidentes com ocorrência única",
        "averageOccurrencesPerIncident": "Média de ocorrências por incidente",
        "affectedStoreSharePercent": "Proporção de lojas diretamente afetadas",
        "captureClockInversionSharePercent": "Inversões de horário",
        "invalidCaptureTimestampSharePercent": "Horários inválidos"
      }
    ]
  ],
  "whatsapp-meta": [
    [
      "Integrações e filas — estado atual",
      "global.current.counts",
      {
        "stores": "stores",
        "storesWithIntegration": "Lojas com integração registrada",
        "storesWithoutIntegration": "storesWithoutIntegration",
        "integrationRecords": "integrationRecords",
        "enabledActiveIntegrations": "Integrações habilitadas e ativas no cadastro",
        "disabledIntegrations": "disabledIntegrations",
        "activeStatusDisabledIntegrations": "activeStatusDisabledIntegrations",
        "enabledNonActiveStatusIntegrations": "enabledNonActiveStatusIntegrations",
        "standardIntegrations": "standardIntegrations",
        "coexistenceIntegrations": "coexistenceIntegrations",
        "unrecordedModeIntegrations": "unrecordedModeIntegrations",
        "otherModeIntegrations": "otherModeIntegrations",
        "enabledStandardIntegrations": "enabledStandardIntegrations",
        "enabledCoexistenceIntegrations": "enabledCoexistenceIntegrations",
        "enabledUnrecordedModeIntegrations": "enabledUnrecordedModeIntegrations",
        "storesWithActiveSubscription": "storesWithActiveSubscription",
        "storesWithPastDueSubscription": "storesWithPastDueSubscription",
        "storesWithSuspendedSubscription": "storesWithSuspendedSubscription",
        "storesWithCanceledSubscription": "storesWithCanceledSubscription",
        "storesWithoutSubscription": "storesWithoutSubscription",
        "storesWithOtherSubscription": "storesWithOtherSubscription",
        "inboxRecords": "inboxRecords",
        "inboxNoncanonicalRecords": "inboxNoncanonicalRecords",
        "inboxInvalidProcessedTimeRecords": "inboxInvalidProcessedTimeRecords",
        "inboxProcessedCleanRecords": "inboxProcessedCleanRecords",
        "inboxProcessedWithErrorRecords": "inboxProcessedWithErrorRecords",
        "inboxTerminalErrorRecords": "Erros terminais na fila",
        "inboxOtherErrorRecords": "inboxOtherErrorRecords",
        "inboxInvalidAttemptRecords": "inboxInvalidAttemptRecords",
        "inboxUnexpiredLeaseRecords": "inboxUnexpiredLeaseRecords",
        "inboxAttemptLimitRecords": "inboxAttemptLimitRecords",
        "inboxClaimableCleanRecords": "inboxClaimableCleanRecords",
        "inboxClaimableRetryableRecords": "inboxClaimableRetryableRecords",
        "inboxClaimableOver24HoursRecords": "Registros elegíveis na fila há mais de 24 h",
        "inboxClaimableAgeSumSeconds": "inboxClaimableAgeSumSeconds",
        "inboxInconsistentClaimRecords": "inboxInconsistentClaimRecords",
        "inboxRecordedAttemptCounterSum": "inboxRecordedAttemptCounterSum",
        "inboxMultipleAttemptRecords": "inboxMultipleAttemptRecords",
        "inboxExcludedReceivedTimestampRecords": "inboxExcludedReceivedTimestampRecords",
        "commercialOutboundIntentRecords": "commercialOutboundIntentRecords",
        "commercialPendingRecords": "commercialPendingRecords",
        "commercialProcessingRecords": "commercialProcessingRecords",
        "commercialTemplateRequiredRecords": "commercialTemplateRequiredRecords",
        "commercialSentStateRecords": "commercialSentStateRecords",
        "commercialUncertainRecords": "Intenções comerciais incertas",
        "commercialFailedStateRecords": "commercialFailedStateRecords",
        "commercialUnrecordedStateRecords": "commercialUnrecordedStateRecords",
        "commercialOtherStateRecords": "commercialOtherStateRecords",
        "responsibleEventRecords": "responsibleEventRecords",
        "responsibleReceivedRecords": "responsibleReceivedRecords",
        "responsibleProcessingRecords": "responsibleProcessingRecords",
        "responsibleSentRecords": "responsibleSentRecords",
        "responsibleFailedRecords": "responsibleFailedRecords",
        "responsibleUncertainRecords": "responsibleUncertainRecords",
        "responsibleReceivedBelowAttemptLimitRecords": "responsibleReceivedBelowAttemptLimitRecords",
        "responsibleReceivedAtAttemptLimitRecords": "responsibleReceivedAtAttemptLimitRecords",
        "responsibleSentWithResponseIdRecords": "responsibleSentWithResponseIdRecords",
        "responsibleRecordedAttemptCounterSum": "responsibleRecordedAttemptCounterSum",
        "responsibleInboundLinkRecords": "responsibleInboundLinkRecords",
        "responsibleAssistantLinkRecords": "responsibleAssistantLinkRecords",
        "notificationRecords": "notificationRecords",
        "notificationSentStateRecords": "notificationSentStateRecords",
        "notificationFailedStateRecords": "notificationFailedStateRecords",
        "notificationCanceledStateRecords": "notificationCanceledStateRecords",
        "notificationReadyStateRecords": "notificationReadyStateRecords",
        "notificationOtherStateRecords": "notificationOtherStateRecords",
        "notificationTransportUncertainRecords": "Notificações com transporte incerto",
        "notificationTransportFailedRecords": "notificationTransportFailedRecords",
        "notificationTransportSentRecords": "notificationTransportSentRecords",
        "notificationTransportSendingRecords": "notificationTransportSendingRecords",
        "notificationTransportPreparedRecords": "notificationTransportPreparedRecords",
        "notificationTransportUnrecordedRecords": "notificationTransportUnrecordedRecords",
        "notificationPanelSyncRecords": "notificationPanelSyncRecords",
        "notificationRecordedAttemptCounterSum": "notificationRecordedAttemptCounterSum",
        "bindingRequestRecords": "Solicitações de vínculo",
        "bindingOpenStateRecords": "bindingOpenStateRecords",
        "bindingCompletedStateRecords": "bindingCompletedStateRecords",
        "bindingFailedStateRecords": "bindingFailedStateRecords",
        "bindingCanceledStateRecords": "bindingCanceledStateRecords",
        "bindingExpiredStateRecords": "bindingExpiredStateRecords",
        "numberLinkRecords": "Vínculos de número registrados",
        "numberLinkIssuedStateRecords": "numberLinkIssuedStateRecords",
        "numberLinkStartedStateRecords": "numberLinkStartedStateRecords",
        "numberLinkCompletedStateRecords": "numberLinkCompletedStateRecords",
        "numberLinkRevokedStateRecords": "numberLinkRevokedStateRecords",
        "numberLinkExpiredStateRecords": "numberLinkExpiredStateRecords",
        "numberLinkOpenPastExpiryRecords": "numberLinkOpenPastExpiryRecords"
      }
    ],
    [
      "Mensagens e eventos — período",
      "global.historical.counts",
      {
        "rawWebhookRecords": "rawWebhookRecords",
        "inboxReceivedRecords": "inboxReceivedRecords",
        "inboxCanonicalReceivedRecords": "inboxCanonicalReceivedRecords",
        "inboxOtherReceivedRecords": "inboxOtherReceivedRecords",
        "inboxMessageEventRecords": "inboxMessageEventRecords",
        "inboxMessageEchoEventRecords": "inboxMessageEchoEventRecords",
        "inboxStatusEventRecords": "inboxStatusEventRecords",
        "inboxOtherEventKindRecords": "inboxOtherEventKindRecords",
        "inboxCompletionEvidenceRecords": "inboxCompletionEvidenceRecords",
        "inboxWithoutCompletionEvidenceRecords": "inboxWithoutCompletionEvidenceRecords",
        "inboxInvertedCompletionTimeRecords": "inboxInvertedCompletionTimeRecords",
        "inboxCompletionDurationSamples": "inboxCompletionDurationSamples",
        "inboxCompletionDurationSumMs": "inboxCompletionDurationSumMs",
        "messageAcceptanceCohortRecords": "Mensagens na coorte de aceite",
        "messageAcceptanceCohortDeliveryEvidenceRecords": "Com evidência de entrega",
        "messageAcceptanceCohortReadEvidenceRecords": "Com evidência de leitura",
        "messageAcceptanceCohortWithoutDeliveryEvidenceRecords": "Sem evidência de entrega",
        "messagePreparationDurationSamples": "messagePreparationDurationSamples",
        "messagePreparationDurationSumMs": "messagePreparationDurationSumMs",
        "messageAcceptanceDurationSamples": "messageAcceptanceDurationSamples",
        "messageAcceptanceDurationSumMs": "messageAcceptanceDurationSumMs",
        "messageAcceptanceToDeliveryInversionRecords": "messageAcceptanceToDeliveryInversionRecords",
        "messageDeliveryDurationSamples": "messageDeliveryDurationSamples",
        "messageDeliveryDurationSumMs": "messageDeliveryDurationSumMs",
        "messageDeliveryToReadDurationSamples": "messageDeliveryToReadDurationSamples",
        "messageDeliveryToReadDurationSumMs": "messageDeliveryToReadDurationSumMs",
        "responsibleEventsRegistered": "responsibleEventsRegistered",
        "responsibleSentFinishEvidenceRecords": "responsibleSentFinishEvidenceRecords",
        "responsibleSendDurationSamples": "responsibleSendDurationSamples",
        "responsibleSendDurationSumMs": "responsibleSendDurationSumMs",
        "assistantWhatsappInboundMirrorRecords": "assistantWhatsappInboundMirrorRecords",
        "notificationSentCohortRecords": "notificationSentCohortRecords",
        "notificationDeliveryEvidenceRecords": "notificationDeliveryEvidenceRecords",
        "notificationReadEvidenceRecords": "notificationReadEvidenceRecords",
        "notificationWithoutDeliveryEvidenceRecords": "notificationWithoutDeliveryEvidenceRecords",
        "notificationDeliveryTimeInversionRecords": "notificationDeliveryTimeInversionRecords",
        "notificationReadTimeInversionRecords": "notificationReadTimeInversionRecords",
        "notificationDeliveryDurationSamples": "notificationDeliveryDurationSamples",
        "notificationDeliveryDurationSumMs": "notificationDeliveryDurationSumMs",
        "notificationReadDurationSamples": "notificationReadDurationSamples",
        "notificationReadDurationSumMs": "notificationReadDurationSumMs",
        "notificationsRegistered": "notificationsRegistered",
        "bindingRequestsRegistered": "bindingRequestsRegistered",
        "numberLinksRegistered": "numberLinksRegistered",
        "uncertainReviewEventsRegistered": "uncertainReviewEventsRegistered"
      }
    ],
    [
      "Evidência de entrega e leitura — período",
      "global.historical",
      {
        "messageDeliveryEvidenceSharePercent": "Cobertura de entrega registrada",
        "messageReadEvidenceSharePercent": "Cobertura de leitura registrada",
        "messageWithoutDeliveryEvidenceSharePercent": "Sem evidência de entrega",
        "inboxCompletionMeanDurationMs": "Duração média de processamento",
        "messageDeliveryMeanDurationMs": "Duração média de entrega"
      }
    ],
    [
      "Recuperação operacional registrada",
      "global.operationalRecovery.counts",
      {
        "failureRecords": "failureRecords",
        "directRecoveryRecords": "directRecoveryRecords",
        "indirectlyCoveredRecords": "indirectlyCoveredRecords",
        "coveredRecords": "coveredRecords",
        "withoutRecoveryEvidence": "withoutRecoveryEvidence"
      }
    ],
    [
      "Cobertura de integração e filas — estado atual",
      "global.current",
      {
        "integrationCoveragePercent": "Cobertura de integração",
        "enabledActiveIntegrationRecordSharePercent": "Integrações habilitadas e ativas",
        "inboxTerminalErrorRecordSharePercent": "Erros terminais registrados",
        "inboxClaimableRecordSharePercent": "Registros elegíveis na fila (%)",
        "inboxClaimableRecords": "Registros elegíveis na fila",
        "inboxClaimableOver24HoursSharePercent": "Proporção de elegíveis há mais de 24 h",
        "inboxClaimableMeanAgeSeconds": "Idade média dos registros elegíveis",
        "commercialUncertainIntentSharePercent": "Intenções comerciais incertas",
        "notificationTransportUncertainRecordSharePercent": "Notificações com transporte incerto"
      }
    ],
    [
      "Cobertura da recuperação operacional",
      "global.operationalRecovery",
      {
        "coveragePercent": "Cobertura registrada",
        "directCoveragePercent": "Cobertura direta",
        "indirectCoveragePercent": "Cobertura indireta",
        "withoutRecoveryEvidencePercent": "Sem evidência de recuperação"
      }
    ]
  ]
};
const featureLabels = {crm:"CRM",follow_up:"Follow-up",quotes:"Orçamentos",contracts:"Contratos",documents:"Central de documentos",catalog:"Catálogo",sales_ai:"IA Vendedora",assistant_ai:"IA Assistente",agenda:"Agenda",whatsapp:"WhatsApp",commercial_finance:"Financeiro comercial"} as const;
const aiLabels = {all:"Todas as execuções",sales_explicit_type:"Vendedora — tipo explícito",assistant_explicit:"Assistente — identificação explícita",sales_other_marker:"Vendedora — outro marcador",sales_capture_only:"Vendedora — somente captura",assistant_capture_only:"Assistente — somente captura",conflicting_markers:"Marcadores conflitantes",unclassified:"Sem classificação"} as const;
const notes:Record<NucleusTab,string> = {
 "product-usage":"Evidência operacional registrada não equivale à adoção completa. A geração de PDF não comprova uso da interface de documentos.",
 "ai-performance":"Grupos de atribuição não devem ser somados ao total. Custos registrados em USD não são faturas do provedor.",
 "conversation-quality":"Tempos e respostas são evidências registradas. Estado atual não é reconstrução histórica; ausência de evidência não prova falha.",
 "commercial-performance":"Transições e documentos não são vendas reconhecidas. Metas e funil atuais não representam posições históricas.",
 security:"Eventos registrados não comprovam ausência de incidentes. Auditoria sem atribuição à loja aparece somente no escopo global.",
 "continuous-improvement":"Ocorrências capturadas não são todas as falhas do sistema. Recuperação é evidência registrada, não resolução presumida.",
 "whatsapp-meta":"Configuração registrada não comprova conectividade ao vivo. Ausência de comprovante de entrega não prova falha de envio.",
};
function invalid():never{throw Error("INVALID_NUCLEUS_PRESENTATION");}
function obj(v:unknown):Record<string,unknown>{if(!v||typeof v!=="object"||Array.isArray(v))return invalid();return v as Record<string,unknown>;}
function own(v:unknown,k:string):unknown{const r=obj(v);if(!Object.prototype.hasOwnProperty.call(r,k))return invalid();return r[k];}
function at(v:unknown,path:string):unknown{return path.split(".").reduce((r,k)=>own(r,k),v);}
function arr(v:unknown):unknown[]{if(!Array.isArray(v))return invalid();return v;}
function count(v:unknown,max=Number.MAX_SAFE_INTEGER):number{if(typeof v!=="number"||!Number.isSafeInteger(v)||v<0||v>max)return invalid();return v;}
function code(v:unknown):string{if(typeof v!=="string"||!(/^[A-Za-z0-9_]{1,120}$/).test(v))return invalid();return v;}
const nf=new Intl.NumberFormat("pt-BR",{maximumFractionDigits:4});
function display(v:number|null,id:string,unit?:string):string{if(v===null)return "—";if(unit==="percent"||/Percent$/.test(id))return nf.format(v)+"%";if(unit==="milliseconds"||/Ms$/.test(id))return nf.format(v)+" ms";if(unit==="seconds"||/Seconds$/.test(id))return nf.format(v)+" s";if(/Cents$/.test(id))return new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"}).format(v/100);return nf.format(v);}
function card(id:string,label:string,raw:unknown):Card{
 const r=obj(raw);let v:unknown=r,unit:string|undefined,detail:string|undefined;
 if(Object.prototype.hasOwnProperty.call(r,"metric")){
  if(Object.keys(r).sort().join(",")!=="denominator,metric,numerator,unit"||(r.unit!=="percent"&&r.unit!=="milliseconds"&&r.unit!=="seconds"))return invalid();
  if((r.numerator===null)!==(r.denominator===null))return invalid();
  if(r.numerator!==null){const n=count(r.numerator),d=count(r.denominator);if((r.unit==="percent"&&n>d)||(d===0&&n!==0))return invalid();detail=`Numerador: ${nf.format(n)} · denominador/amostras: ${nf.format(d)}`;}
  unit=r.unit;v=r.metric;
 }
 const x=obj(v);
 if(id.endsWith("recordedUsd")){
  if(Object.keys(x).sort().join(",")!=="availability,currency,reason,value"||x.currency!=="USD"||(x.availability!=="partial"&&x.availability!=="unavailable"))return invalid();
  const reason=code(x.reason);
  if(x.availability==="unavailable"?x.value!==null:typeof x.value!=="string"||!/^[0-9]+(?:\.[0-9]+)?$/.test(x.value)||x.value.length>256)return invalid();
  return {id,label,value:x.value===null?"—":"US$ "+String(x.value).replace(".",","),status:x.availability==="partial"?"Parcial":"Indisponível",reason};
 }
 const m=createIntelligenceMetric(v);
 if(unit!==undefined){
  if(r.denominator===null||r.denominator===0){if(m.value!==null)return invalid();}
  else {const n=count(r.numerator),d=count(r.denominator);const expected=n/d*(unit==="percent"?100:1);if(m.value===null||Math.abs(m.value-expected)>Math.max(1e-9,Math.abs(expected)*1e-12))return invalid();}
 }
 const percentUnit=unit==="percent"||/\.(?:observedStoreRate|adoptionLowerBound)$/.test(id)||/Percent$/.test(id)||/\.(?:stageDistributionPercent|earlyTransitionDistributionPercent|outcomeDistributionPercent)\./.test(id)||/^(?:globalAudit|globalDiagnostics)\./.test(id);
 if(percentUnit&&m.value!==null&&(m.value<0||m.value>100))return invalid();
 return {id,label,value:display(m.value,id,percentUnit?"percent":unit),...(percentUnit&&m.value!==null?{percent:m.value}:{}),status:m.availability==="available"?"Registro disponível":m.availability==="partial"?"Parcial":"Indisponível",reason:m.reason,detail};
}
function group(title:string,raw:unknown,path:string,fields:Readonly<Record<string,string>>):NucleusGroup{return {title,cards:Object.entries(fields).map(([k,label])=>card(path+"."+k,label,own(raw,k)))};}
function descriptiveCount(id:string,label:string,v:unknown,max:number):Card{return {id,label,value:nf.format(count(v,max)),status:"Contagem de evidência",reason:null};}
export const AI_PRESENTATION_DESCRIPTORS:readonly Descriptor[]=[
 ["Execuções","executions",{recorded:"Registradas",completed:"Concluídas",completedSucceeded:"Concluídas com sucesso",completedFailed:"Concluídas com falha",successRatePercent:"Taxa de sucesso das concluídas",failureRatePercent:"Taxa de falha das concluídas"}],
 ["Custos registrados","costs",{recordedUsd:"Custo registrado",samples:"Amostras de custo",coveragePercent:"Cobertura de custo"}],
 ["Tokens","tokens",{input:"Entrada",output:"Saída",total:"Total",coveragePercent:"Cobertura de tokens"}],
 ["Latência registrada","latency",{samples:"Amostras",coveragePercent:"Cobertura",recordedAverageMs:"Média",recordedP50Ms:"Mediana",recordedP95Ms:"P95",positiveP95Ms:"P95 de durações positivas"}],
];
// Supplemental evidence selected during coverage reconciliation. No new data sources.
export const COVERAGE_DETAIL_DESCRIPTORS: Readonly<Partial<Record<NucleusTab,readonly Descriptor[]>>> = {
 "ai-performance": [
  ["Execuções — estados registrados", "executions", {currentQueuedOrRunning:"Registros em fila ou em execução",terminalWithoutFinishedAt:"Registros terminais sem horário de conclusão"}],
  ["Cobertura de custos e tokens", "costs", {missingSamples:"Execuções sem amostra de custo"}],
  ["Cobertura de latência", "latency", {zeroSamples:"Amostras de latência zero",zeroSampleRatePercent:"Proporção de amostras de latência zero",positiveAverageMs:"Média das durações positivas"}],
 ],
 security: [
  ["Auditoria sem atribuição a loja — organizações", "globalOnlyAudit.organizationOnly.counts", {eventRecords:"Eventos registrados",failedRecords:"Falhas registradas",deniedRecords:"Negações registradas"}],
  ["Auditoria sem atribuição — não atribuídos", "globalOnlyAudit.unattributed.counts", {eventRecords:"Eventos registrados",failedRecords:"Falhas registradas",deniedRecords:"Negações registradas"}],
  ["Auditoria — escopo inválido registrado", "globalOnlyAudit.invalidScope.counts", {eventRecords:"Eventos registrados",failedRecords:"Falhas registradas",deniedRecords:"Negações registradas"}],
 ],
 "continuous-improvement": [
  ["Diagnósticos de organizações — estado atual", "globalOnlyDiagnostics.organizationOnly.current.counts", {nonResolvedRecords:"Incidentes não resolvidos",nonResolvedCriticalRecords:"Críticos não resolvidos"}],
  ["Diagnósticos do sistema — estado atual", "globalOnlyDiagnostics.systemOnly.current.counts", {nonResolvedRecords:"Incidentes não resolvidos",nonResolvedCriticalRecords:"Críticos não resolvidos"}],
  ["Captura de execuções de IA — estado atual", "capturePipeline.ai_run.current.counts", {pendingRecords:"Registros pendentes",retryableFailedRecords:"Falhas elegíveis para nova tentativa",needsReviewRecords:"Registros que exigem revisão",dueRecords:"Registros de captura com prazo atingido"}],
  ["Captura operacional — estado atual", "capturePipeline.operational.current.counts", {pendingRecords:"Registros pendentes",retryableFailedRecords:"Falhas elegíveis para nova tentativa",needsReviewRecords:"Registros que exigem revisão",dueRecords:"Registros de captura com prazo atingido"}],
 ],
 "whatsapp-meta": [
  ["Lojas com erros terminais na fila — estado atual", "currentStoreBreadth.withTerminalInboxErrors", {stores:"Lojas com erros terminais registrados",sharePercent:"Proporção de lojas"}],
  ["Lojas com registros elegíveis há mais de 24 h", "currentStoreBreadth.withClaimableRecordsOver24Hours", {stores:"Lojas com registros elegíveis há mais de 24 h",sharePercent:"Proporção de lojas"}],
  ["Lojas com intenções comerciais incertas", "currentStoreBreadth.withUncertainCommercialIntents", {stores:"Lojas com intenções comerciais incertas",sharePercent:"Proporção de lojas"}],
 ],
};
export function presentNucleus(e:NucleusEnvelope):NucleusPresentation{
 const r=e.projection,gs:NucleusGroup[]=[];
 if(e.tab==="product-usage"){
  const seen=new Set<string>();
  for(const item of arr(own(r,"features"))){const f=obj(item),id=code(f.featureId);if(!Object.prototype.hasOwnProperty.call(featureLabels,id)||seen.has(id))return invalid();seen.add(id);
   const n=count(f.observedPopulation,e.eligibleStoreCount),observed=count(f.observedStores,n),none=count(f.noRecordedActivityStores,n),insufficient=count(f.insufficientEvidenceStores,n);
   if(observed+none+insufficient!==n||count(f.outsideObservationStores,e.eligibleStoreCount)+n!==e.eligibleStoreCount)return invalid();
   const cards:Card[]=[descriptiveCount(id+".observed","Lojas com atividade registrada",observed,n),descriptiveCount(id+".none","Lojas sem atividade registrada",none,n),descriptiveCount(id+".insufficient","Lojas com evidência insuficiente",insufficient,n),descriptiveCount(id+".recurring","Lojas com recorrência observada",f.recurringStoresObserved,n),card(id+".observedStoreRate","Taxa de atividade registrada (valor canônico)",f.observedStoreRate),card(id+".adoptionLowerBound","Limite inferior de adoção (valor canônico)",f.adoptionLowerBound)];
   cards.push(descriptiveCount(id+".humanActivity","Lojas com atividade humana observada",f.humanActivityObservedStores,n),descriptiveCount(id+".aiActivity","Lojas com atividade de IA observada",f.aiActivityObservedStores,n),descriptiveCount(id+".unspecifiedActivity","Lojas com atividade sem autoria especificada",f.unspecifiedActivityObservedStores,n));
   const signals=new Set<string>();for(const x of arr(f.signalSummaries)){const s=obj(x),sid=code(s.signalId);if(signals.has(sid))return invalid();signals.add(sid);cards.push(card(id+"."+sid+".recordedEvents",sid+" — eventos registrados",s.recordedEvents),card(id+"."+sid+".recordedStoreDays",sid+" — dias-loja registrados",s.recordedStoreDays));}
   gs.push({title:featureLabels[id as keyof typeof featureLabels],cards});
  }if(seen.size!==Object.keys(featureLabels).length)return invalid();
  const doc=obj(own(r,"documentProduction"));if(doc.evidenceKind!=="pdf_production_only"||doc.provesDocumentsInterfaceUsage!==false)return invalid();
  const cards:Card[]=[];for(const x of arr(doc.signals)){const s=obj(x),id=code(s.signalId);cards.push(card("pdf."+id,id+" — PDFs registrados",s.recordedEvents));}if(cards.length)gs.push({title:"Produção de PDF (não uso da interface)",cards});
 }else{
  for(const [title,path,keys] of NUCLEUS_PRESENTATION_DESCRIPTORS[e.tab])gs.push(group(title,at(r,path),path,keys));
  if(e.tab==="ai-performance"){
   const seen=new Set<string>();for(const x of arr(at(r,"global.groups"))){const g=obj(x),id=code(g.evidenceClass);if(!Object.prototype.hasOwnProperty.call(aiLabels,id)||seen.has(id))return invalid();seen.add(id);for(const [title,path,keys] of AI_PRESENTATION_DESCRIPTORS)gs.push(group(aiLabels[id as keyof typeof aiLabels]+" — "+title,own(g,path),id+"."+path,keys));}if(seen.size!==Object.keys(aiLabels).length)return invalid();
   const all=arr(at(r,"global.groups")).map(obj).find(g=>g.evidenceClass==="all");if(!all)return invalid();
   for(const [title,path,keys] of COVERAGE_DETAIL_DESCRIPTORS["ai-performance"]??[])gs.push(group("Todas as execuções — "+title,at(all,path),"all."+path,keys));
   gs.push(group("Identificação das IAs",at(r,"global.identification"),"identification",{explicitRecorded:"Identificação explícita",candidateRecorded:"Identificação candidata",conflictingRecorded:"Conflitos",unclassifiedRecorded:"Sem classificação",explicitRecordedCoveragePercent:"Cobertura de identificação explícita",explicitCompletedCoveragePercent:"Cobertura de identificação nas concluídas",unresolvedRecorded:"Execuções sem identificação explícita",unclassifiedCompletedFailures:"Falhas sem classificação",unresolvedCompletedFailures:"Falhas sem identificação explícita"}));
  }
  if(e.tab==="security"&&e.scope.kind==="global")gs.push(group("Auditoria global — sem atribuição exclusiva a loja",at(r,"globalOnlyAudit.attributionDistributionPercent"),"globalAudit",{storeAttributed:"Atribuída a loja",organizationOnly:"Somente organização",unattributed:"Sem atribuição",invalidScope:"Escopo inválido"}));
  if(e.tab==="continuous-improvement"&&e.scope.kind==="global")gs.push(group("Atribuição global das ocorrências — período",at(r,"globalOnlyDiagnostics.occurrenceAttributionPercent"),"globalDiagnostics",{storeAttributed:"Atribuídas a lojas",organizationOnly:"Somente organizações",systemOnly:"Somente sistema"}));
  if(e.tab==="whatsapp-meta"&&e.scope.kind==="global")gs.push(group("Webhooks globais — período",at(r,"globalOnlyWebhooks.counts"),"globalWebhooks",{unattributedWebhookRecords:"Sem atribuição",organizationOnlyWebhookRecords:"Somente organização",invalidStoreScopeWebhookRecords:"Escopo de loja inválido"}));
  if(e.scope.kind==="global"&&e.tab!=="ai-performance")for(const [title,path,keys] of COVERAGE_DETAIL_DESCRIPTORS[e.tab]??[])gs.push(group(title,at(r,path),path,keys));
  if(e.tab==="security"&&e.scope.kind==="store"&&r.globalOnlyAudit!==null)return invalid();
  if(e.tab==="continuous-improvement"&&e.scope.kind==="store"&&(r.globalOnlyDiagnostics!==null||r.capturePipeline!==null))return invalid();
  if(e.tab==="whatsapp-meta"&&e.scope.kind==="store"&&r.globalOnlyWebhooks!==null)return invalid();
  if(["commercial-performance","security","continuous-improvement","whatsapp-meta"].includes(e.tab)){
   const deferred=obj(own(r,"deferredMetrics"));const cards=Object.keys(deferred).map(id=>{code(id);const v=card("deferred."+id,id,deferred[id]);if(v.value!=="—"||v.status!=="Indisponível")return invalid();return v;});if(cards.length)gs.push({title:"Indicadores sem autoridade disponível",cards});
  }
 }
 return {groups:gs,note:notes[e.tab]};
}

// R2.2: display metadata only. This is not an envelope or a measured observation.
// Static feature signals and deferred IDs are copied from the guarded canonical inventories.
const pendingFeatureSignals: Readonly<Record<string,readonly string[]>> = {"crm":["leads_created","opportunities_created"],"follow_up":["followup_events_recorded"],"quotes":["quotes_created","quotes_sent_recorded","human_quote_customer_sends","quote_pdf_versions_recorded"],"contracts":["contracts_completed","contract_pdf_versions_recorded"],"documents":[],"catalog":["catalog_quote_items_recorded"],"sales_ai":["sales_ai_messages"],"assistant_ai":["assistant_messages","assistant_incoming_messages"],"agenda":["appointments_created"],"whatsapp":["whatsapp_incoming_recorded","whatsapp_accepted_recorded"],"commercial_finance":["payment_events_recorded"]};
const pendingPdfSignals = ["quote_pdf_versions_recorded","contract_pdf_versions_recorded"];
const pendingDeferredIds: Readonly<Partial<Record<NucleusTab,readonly string[]>>> = {"commercial-performance":["salesCompleted","salesRevenueCents","averageTicketCents","commercialConversionRate","opportunityReopenings","newCommercialCycles","confirmedPaymentCents","reversedPaymentCents","netPaymentCents","settledPaymentObligations","acceptedCommercialProposals","completedInstallationsDeliveries","postSalePerformance","completedCommercialOpportunities","commercialLossRate","salesGoalAttainmentPercent"],"security":["securityIncidents","securityIncidentSeverityDistribution","confirmedCrossStoreViolations","unauthorizedAccessAttempts","currentAuthenticationCoveragePercent","effectiveAccessViolations","rowLevelSecurityViolations","credentialExposureIncidents"],"continuous-improvement":["storeSatisfaction","featureRequests","perceivedProductQuality","financialImpactOfFailures","definitiveImprovementEffectiveness","completeDiagnosticCoveragePercent","crossStoreIdenticalRootCauseCount","perStoreCapturePipelineHealth","currentOperationalImpact"],"whatsapp-meta":["liveMetaConnectivity","historicalConnectionUptimePercent","historicalWabaTransitions","completeHistoricalSendFailures","completeWebhookReceptionCoveragePercent","providerDeliveryEventCount","verifiedDocumentShareTransport","metaAccountQualityRating","completePhysicalMessageVolume","confirmedCurrentCustomerImpact"]};
const pendingFeatureFields = {"observed":"Lojas com atividade registrada","none":"Lojas sem atividade registrada","insufficient":"Lojas com evidência insuficiente","recurring":"Lojas com recorrência observada","observedStoreRate":"Taxa de atividade registrada (valor canônico)","adoptionLowerBound":"Limite inferior de adoção (valor canônico)","humanActivity":"Lojas com atividade humana observada","aiActivity":"Lojas com atividade de IA observada","unspecifiedActivity":"Lojas com atividade sem autoria especificada"};
const pendingIdentification = {explicitRecorded:"Identificação explícita",candidateRecorded:"Identificação candidata",conflictingRecorded:"Conflitos",unclassifiedRecorded:"Sem classificação",explicitRecordedCoveragePercent:"Cobertura de identificação explícita",explicitCompletedCoveragePercent:"Cobertura de identificação nas concluídas",unresolvedRecorded:"Execuções sem identificação explícita",unclassifiedCompletedFailures:"Falhas sem classificação",unresolvedCompletedFailures:"Falhas sem identificação explícita"};
const pendingGlobal: Readonly<Partial<Record<NucleusTab,Descriptor>>> = {
  "security": ["Auditoria global — sem atribuição exclusiva a loja","globalAudit",{storeAttributed:"Atribuída a loja",organizationOnly:"Somente organização",unattributed:"Sem atribuição",invalidScope:"Escopo inválido"}],
  "continuous-improvement": ["Atribuição global das ocorrências — período","globalDiagnostics",{storeAttributed:"Atribuídas a lojas",organizationOnly:"Somente organizações",systemOnly:"Somente sistema"}],
  "whatsapp-meta": ["Webhooks globais — período","globalWebhooks",{unattributedWebhookRecords:"Sem atribuição",organizationOnlyWebhookRecords:"Somente organização",invalidStoreScopeWebhookRecords:"Escopo de loja inválido"}],
};
export function pendingCard(id:string,label:string,status:string):Card {
 return {id,label,value:"—",status,reason:null};
}
export function describePendingNucleus(tab:NucleusTab,globalScope:boolean,status:string):readonly NucleusGroup[] {
 const groups:NucleusGroup[]=[];
 const add=(title:string,path:string,fields:Readonly<Record<string,string>>)=>{
  groups.push({title,cards:Object.entries(fields).map(([key,label])=>pendingCard(path+"."+key,label,status))});
 };
 if(tab==="product-usage"){
  for(const [id,title] of Object.entries(featureLabels)){
   const cards=Object.entries(pendingFeatureFields).map(([key,label])=>pendingCard(id+"."+key,label,status));
   for(const sid of pendingFeatureSignals[id]??[])cards.push(pendingCard(id+"."+sid+".recordedEvents",sid+" — eventos registrados",status),pendingCard(id+"."+sid+".recordedStoreDays",sid+" — dias-loja registrados",status));
   groups.push({title,cards});
  }
  groups.push({title:"Produção de PDF (não uso da interface)",cards:pendingPdfSignals.map(id=>pendingCard("pdf."+id,id+" — PDFs registrados",status))});
 }else{
  for(const [title,path,fields] of NUCLEUS_PRESENTATION_DESCRIPTORS[tab])add(title,path,fields);
  if(tab==="ai-performance"){
   for(const [id,label] of Object.entries(aiLabels))for(const [title,path,fields] of AI_PRESENTATION_DESCRIPTORS)add(label+" — "+title,id+"."+path,fields);
   for(const [title,path,fields] of COVERAGE_DETAIL_DESCRIPTORS[tab]??[])add("Todas as execuções — "+title,"all."+path,fields);
   add("Identificação das IAs","identification",pendingIdentification);
  }else if(globalScope){
   const descriptor=pendingGlobal[tab];if(descriptor)add(...descriptor);
   for(const descriptor of COVERAGE_DETAIL_DESCRIPTORS[tab]??[])add(...descriptor);
  }
  const deferred=pendingDeferredIds[tab];
  if(deferred?.length)groups.push({title:"Indicadores sem autoridade disponível",cards:deferred.map(id=>pendingCard("deferred."+id,id,status))});
 }
 return groups;
}
