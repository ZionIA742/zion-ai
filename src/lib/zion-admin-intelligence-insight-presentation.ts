/**
 * ZION-ADM Intelligence - presentation layer.
 *
 * Portuguese deterministic explanations of trusted
 * classifier decisions. No reclassification or
 * operational, authorization or persistence authority.
 */

import {
  getInsightRule,
  INSIGHT_RULES,
  INSIGHT_RULE_CATALOG_VERSION,
  type InsightRuleId,
  type InsightTemporalMode,
} from "./zion-admin-intelligence-insight-rules";

import type {
  InsightClassification,
} from "./zion-admin-intelligence-insight-classifier";

import type {
  evaluateInsightEvidenceBatch,
  evaluateInsightRun,
} from "./zion-admin-intelligence-insight-engine";

type Batch =
  ReturnType<typeof evaluateInsightEvidenceBatch>;

type Run =
  ReturnType<typeof evaluateInsightRun>;

type TextDefinition = Readonly<{
  title: string;
  explanation: string;
  recommendation: string;
  limitations: readonly string[];
  countLabel?: string;
}>;

function freezeText(
  value: TextDefinition,
): TextDefinition {
  return Object.freeze({
    ...value,
    limitations:Object.freeze([
      ...value.limitations,
    ]),
  });
}

export const INSIGHT_PRESENTATION_VERSION =
  1 as const;

export const INSIGHT_PRESENTATION_POLICY =
  Object.freeze({
    locale:"pt-BR",
    deterministic:true,
    paidAiRequired:false,
    externalCallsRequired:false,
    classificationAuthority:false,
    recomputeEvidence:false,
    automaticOperationalActions:false,
    insufficientEvidenceIsNormality:false,
    recommendationRequiresTriggeredDecision:true,
    currentStateIsHistoricalState:false,
    sourcePathsAreDeclaredDependencies:true,
    lifecycleTransitionsEnabled:false,
  } as const);

const definitions: Record<
  InsightRuleId,TextDefinition
> = {
  U01:{
    title:"Oportunidade de utilização",
    explanation:
      "A funcionalidade mapeada não apresentou atividade registrada durante os 30 dias completos observados.",
    recommendation:
      "Verificar a necessidade da funcionalidade para a loja e avaliar orientação de utilização.",
    limitations:[
      "Ausência de registros não comprova ausência real de uso.",
      "Atividade da IA não comprova adoção humana.",
      "Produção de PDFs não comprova acesso à Central de Documentos.",
    ],
    countLabel:"Eventos mapeados observados",
  },

  U02:{
    title:"Utilização recorrente registrada",
    explanation:
      "Foi comprovada atividade mapeada recorrente em múltiplos dias distintos do período observado.",
    recommendation:
      "Identificar as práticas de utilização registradas e avaliar sua continuidade.",
    limitations:[
      "Dias de sinais sobrepostos não devem ser somados.",
      "Recorrência não comprova adoção completa nem sucesso comercial.",
      "Não confundir atividade humana e atividade da IA.",
    ],
    countLabel:"Dias de atividade comprovados",
  },

  U03:{
    title:"Redução de atividade registrada",
    explanation:
      "O mesmo sinal mapeado apresentou redução de pelo menos 30% diante de uma referência comparável com pelo menos 20 eventos.",
    recommendation:
      "Investigar a redução do sinal específico e verificar possíveis mudanças de rotina ou necessidade de orientação.",
    limitations:[
      "A comparação é restrita ao mesmo sinal e à população equivalente.",
      "Não representa a soma de todas as atividades da funcionalidade.",
      "Redução registrada não comprova abandono.",
    ],
  },

  IA01:{
    title:"Aumento de atenção às falhas técnicas",
    explanation:
      "A proporção registrada de falhas está entre 10% inclusive e 30% exclusive, em uma amostra de pelo menos 20 execuções concluídas.",
    recommendation:
      "Revisar os registros técnicos das falhas e investigar padrões recorrentes.",
    limitations:[
      "A conclusão se restringe às execuções registradas e à classe de evidência.",
      "Classes sem atribuição explícita não identificam uma IA específica.",
      "Falha técnica não comprova falha comercial.",
    ],
  },

  IA02:{
    title:"Taxa crítica de falhas técnicas",
    explanation:
      "A proporção registrada de falhas atingiu pelo menos 30%, em uma amostra de pelo menos 20 execuções concluídas.",
    recommendation:
      "Priorizar o diagnóstico técnico das execuções com falha e verificar suas causas antes de qualquer intervenção.",
    limitations:[
      "Classes sem atribuição explícita não identificam uma IA específica.",
      "Não comprova indisponibilidade do serviço nem quantidade de clientes afetados.",
      "A classificação crítica substitui a classificação de atenção da mesma família quando aplicável.",
    ],
  },

  IA03:{
    title:"Taxa elevada de sucesso técnico",
    explanation:
      "A proporção registrada de sucesso atingiu pelo menos 98%, em uma amostra de pelo menos 50 execuções concluídas.",
    recommendation:
      "Acompanhar a continuidade do desempenho técnico e investigar práticas associadas ao resultado.",
    limitations:[
      "Classes sem atribuição explícita não identificam uma IA específica.",
      "Sucesso técnico não comprova qualidade semântica, satisfação ou conversão comercial.",
    ],
  },

  Q01:{
    title:"Compromissos humanos vencidos",
    explanation:
      "Há pelo menos um compromisso registrado atualmente como ativo e vencido.",
    recommendation:
      "Revisar os compromissos identificados e solicitar a conferência pelo responsável.",
    limitations:[
      "O estado atual não representa a pontualidade histórica.",
      "Não autoriza envio, cancelamento ou reatribuição automática.",
    ],
    countLabel:"Compromissos ativos vencidos observados",
  },

  Q02:{
    title:"Divergência no controle humano",
    explanation:
      "Há divergência registrada entre indicadores de controle humano e registros de posse de atendimento não liberados.",
    recommendation:
      "Investigar a consistência dos registros de controle humano antes de qualquer intervenção.",
    limitations:[
      "A divergência não comprova retomada indevida pela IA.",
      "O controle humano não pode ser liberado automaticamente por este insight.",
    ],
    countLabel:"Divergências registradas",
  },

  Q03:{
    title:"Latência elevada de aceitação pelo provedor",
    explanation:
      "O P95 registrado entre a âncora e a aceitação pelo provedor ultrapassou 60 segundos, com pelo menos 30 amostras e cobertura integral da população elegível definida.",
    recommendation:
      "Investigar os tempos do processamento e da aceitação pelo provedor dentro da população registrada.",
    limitations:[
      "A cobertura integral refere-se somente à população elegível definida.",
      "Não representa recebimento pelo cliente nem tempo de primeira resposta.",
      "Percentis de lojas não podem ser simplesmente promediados.",
    ],
  },

  C01:{
    title:"Atividade comercial sem meta habilitada",
    explanation:
      "Foi observada atividade comercial e confirmada a ausência de uma meta mensal habilitada na configuração atual da loja.",
    recommendation:
      "Verificar com o responsável se a configuração de uma meta mensal é adequada à operação.",
    limitations:[
      "Ausência de evidência não equivale à ausência de configuração.",
      "Atividades de teste não comprovam atividade de clientes pagantes.",
      "Os sinais comerciais podem se sobrepor e não são somados.",
    ],
  },

  C02:{
    title:"Meta mensal com valor inválido",
    explanation:
      "Existe configuração de meta mensal habilitada com valor registrado como inválido.",
    recommendation:
      "Solicitar a revisão da configuração da meta por uma pessoa autorizada.",
    limitations:[
      "A configuração da meta não representa receita reconhecida.",
      "Não autoriza alteração automática da meta.",
    ],
    countLabel:"Metas habilitadas com valor inválido",
  },

  C03:{
    title:"Crescimento nos envios registrados de orçamentos",
    explanation:
      "As operações humanas de envio de orçamentos vinculados a leads e aceitas pelo provedor cresceram pelo menos 20%, diante de uma referência comparável com pelo menos 20 operações.",
    recommendation:
      "Investigar quais práticas comerciais podem ter contribuído para o crescimento e avaliar sua replicação.",
    limitations:[
      "A conclusão abrange somente operações aceitas vinculadas a leads.",
      "Não representa cobertura completa dos orçamentos livres.",
      "Aceitação pelo provedor não comprova recebimento, venda ou receita.",
    ],
  },

  S01:{
    title:"Falhas recorrentes de validação OTP",
    explanation:
      "Foi registrado pelo menos um grupo de referência OTP, dentro do escopo canônico, com falhas repetidas de validação.",
    recommendation:
      "Revisar os registros agregados e investigar a recorrência sem expor códigos, credenciais ou material secreto.",
    limitations:[
      "A evidência consiste em grupos agregados de referências.",
      "Falhas repetidas não comprovam tentativa de ataque.",
    ],
    countLabel:"Grupos com falhas repetidas",
  },

  S02:{
    title:"Escopo inválido em auditoria administrativa",
    explanation:
      "Foi registrado pelo menos um evento de auditoria administrativa com escopo inválido.",
    recommendation:
      "Investigar a origem do evento e verificar a integridade da atribuição administrativa.",
    limitations:[
      "Esta regra é exclusivamente global.",
      "Não atribuir o evento a uma loja sem evidência.",
      "Não comprova invasão nem acesso indevido.",
    ],
    countLabel:"Eventos com escopo inválido",
  },

  S03:{
    title:"Proporção elevada de falhas OTP",
    explanation:
      "A proporção de falhas entre as validações OTP registradas atingiu pelo menos 30%, em uma amostra de pelo menos 20 validações.",
    recommendation:
      "Investigar a distribuição das falhas e a consistência do fluxo de autenticação.",
    limitations:[
      "A população é restrita às validações registradas.",
      "A cobertura completa de autenticação não está comprovada.",
      "Não representa taxa de falha de todos os logins nem comprova violação de segurança.",
    ],
  },

  M01:{
    title:"Incidentes críticos não resolvidos",
    explanation:
      "Existe pelo menos um incidente crítico registrado na população atual de incidentes não resolvidos.",
    recommendation:
      "Priorizar a revisão do incidente e verificar as evidências técnicas de sua situação.",
    limitations:[
      "A população global incluída deve ser contabilizada uma única vez.",
      "Não somar populações diagnósticas sobrepostas.",
      "A severidade registrada não comprova impacto sobre clientes.",
    ],
    countLabel:"Incidentes críticos não resolvidos",
  },

  M02:{
    title:"Incidentes antigos não resolvidos",
    explanation:
      "Há incidente atualmente não resolvido cuja primeira observação registrada ocorreu há pelo menos 30 dias.",
    recommendation:
      "Revisar o histórico do incidente, seu estado atual e as pendências de diagnóstico.",
    limitations:[
      "A idade desde a primeira observação não significa indisponibilidade contínua.",
      "A idade é obtida da população canônica, sem reconstrução artificial.",
    ],
    countLabel:"Incidentes não resolvidos com idade mínima de 30 dias",
  },

  M03:{
    title:"Crescimento de ocorrências diagnósticas",
    explanation:
      "As ocorrências registradas cresceram pelo menos 30%, diante de referência comparável com pelo menos 20 ocorrências.",
    recommendation:
      "Investigar os grupos de ocorrências e verificar a continuidade da equivalência da política de captura.",
    limitations:[
      "Ocorrências registradas não são necessariamente incidentes distintos.",
      "Mudanças na política de captura invalidam a comparação.",
      "Não comprova causa comum.",
      "A equivalência histórica da captura ainda precisa ser comprovada.",
    ],
  },

  W01:{
    title:"Eventos WhatsApp pendentes há mais de 24 horas",
    explanation:
      "Há evento registrado na fila de entrada do WhatsApp elegível para reivindicação e pertencente à faixa canônica superior a 24 horas.",
    recommendation:
      "Investigar a condição dos eventos pendentes e revisar os mecanismos de processamento autorizados.",
    limitations:[
      "Evento pendente não comprova impacto sobre cliente.",
      "Não autoriza nova tentativa ou alteração automática da fila.",
    ],
    countLabel:"Eventos elegíveis pendentes há mais de 24 horas",
  },

  W02:{
    title:"Envios comerciais com estado incerto",
    explanation:
      "Existe intenção de envio comercial pelo WhatsApp registrada em estado incerto.",
    recommendation:
      "Verificar as evidências disponíveis de envio e aceitação antes de decidir qualquer intervenção.",
    limitations:[
      "Incerteza não equivale a falha confirmada de envio.",
      "Não autoriza reenvio ou solicitação automática ao provedor.",
    ],
    countLabel:"Intenções comerciais com estado incerto",
  },

  W03:{
    title:"Inconsistência na reivindicação da fila WhatsApp",
    explanation:
      "Há inconsistência registrada na população canônica de reivindicação de eventos da fila de entrada.",
    recommendation:
      "Investigar os registros técnicos de reivindicação e posse de processamento.",
    limitations:[
      "Não autoriza reparo automático de posse ou reivindicação.",
      "Não comprova conectividade atual com a Meta nem impacto sobre clientes.",
    ],
    countLabel:"Registros com inconsistência de reivindicação",
  },
};

export const INSIGHT_PRESENTATION_CATALOG =
  Object.freeze(
    Object.fromEntries(
      INSIGHT_RULES.map(rule=>[
        rule.id,
        freezeText(definitions[rule.id]),
      ]),
    ),
  ) as Readonly<
    Record<InsightRuleId,TextDefinition>
  >;

if (
  Object.keys(definitions).length !==
    INSIGHT_RULES.length ||
  INSIGHT_RULES.some(
    rule=>!Object.hasOwn(definitions,rule.id),
  )
) {
  throw new Error(
    "INVALID_INSIGHT_PRESENTATION_INVENTORY",
  );
}

const temporalLabels: Record<
  InsightTemporalMode,string
> = {
  current:
    "Estado atual observado",

  recent_7_completed_days:
    "Sete dias completos recentes",

  recent_30_completed_days:
    "Trinta dias completos recentes",

  comparable_30_completed_days:
    "Dois períodos comparáveis de trinta dias completos",

  current_with_recent_30_completed_days:
    "Configuração atual e atividade dos trinta dias completos recentes",
};

const severityLabels = Object.freeze({
  critical:"Crítico",
  attention:"Atenção",
  opportunity:"Oportunidade",
  positive:"Positivo",
});

const nucleusLabels = Object.freeze({
  product_usage:"Utilização do ZION",
  ai_performance:"Desempenho das IAs",
  conversation_quality:"Qualidade das conversas",
  commercial_performance:"Desempenho comercial",
  security:"Segurança",
  continuous_improvement:"Melhoria contínua",
  whatsapp_meta:"WhatsApp e Meta",
});

const featureLabels: Readonly<
  Record<string,string>
> = Object.freeze({
  agenda:"Agenda",
  assistant_ai:"IA Assistente",
  catalog:"Catálogo",
  commercial_finance:"Financeiro comercial",
  contracts:"Contratos",
  crm:"CRM",
  documents:"Central de Documentos",
  follow_up:"Follow-up",
  quotes:"Orçamentos",
  sales_ai:"IA Vendedora",
  whatsapp:"WhatsApp",
});

const aiClassLabels: Readonly<
  Record<string,string>
> = Object.freeze({
  all:"Conjunto das execuções registradas",

  assistant_explicit:
    "IA Assistente com atribuição explícita",

  sales_explicit_type:
    "IA Vendedora com atribuição explícita",

  assistant_capture_only:
    "Classe com marcador de captura da Assistente",

  sales_capture_only:
    "Classe com marcador de captura da Vendedora",

  sales_other_marker:
    "Classe com outro marcador comercial",

  conflicting_markers:
    "Classe com marcadores conflitantes",

  unclassified:
    "Execuções sem classificação",
});

const evidenceLabels: Readonly<
  Record<string,string>
> = Object.freeze({
  observedCount:"Contagem observada",
  minimumCount:"Limite mínimo da regra",
  observedCompletedDays:"Dias completos observados",

  numerator:"Eventos da condição avaliada",
  denominator:"Eventos da população avaliada",
  observedPercent:"Percentual observado",
  minimumPercent:"Percentual mínimo da regra",
  maximumExclusivePercent:"Limite percentual exclusivo",

  currentCount:"Contagem do período recente",
  baselineCount:"Contagem do período de referência",
  relativeChangePercent:"Variação relativa",

  activityCount:"Contagem do sinal comercial selecionado",
  configurationRecords:"Configurações registradas",
  enabledRecords:"Configurações habilitadas",
  disabledRecords:"Configurações desabilitadas",

  percentileMs:"P95 observado em milissegundos",
  samples:"Amostras de latência",
  eligibleRecords:"Registros elegíveis",
  sampleCoveragePercent:"Cobertura da população elegível",
});

const percentageKeys = new Set([
  "observedPercent",
  "minimumPercent",
  "maximumExclusivePercent",
  "relativeChangePercent",
  "sampleCoveragePercent",
]);

const dayKeys = new Set([
  "observedCompletedDays",
]);

const reasonDescriptions: Readonly<
  Record<string,string>
> = Object.freeze({
  INSUFFICIENT_SAMPLE:
    "A amostra disponível não atende ao mínimo exigido pela regra.",

  INSUFFICIENT_BASELINE:
    "O período de referência não contém a quantidade mínima de registros exigida.",

  UNVERIFIED_OBSERVATION:
    "A observação não possui comprovação suficiente para uma conclusão.",

  INSUFFICIENT_LATENCY_COVERAGE:
    "A cobertura da população elegível de latência não atende à exigência da regra.",

  LOWER_BOUND_CANNOT_EXCLUDE_CONDITION:
    "A evidência observada não permite excluir a condição avaliada.",

  RULE_SCOPE_MISMATCH:
    "O escopo da evidência não é compatível com a regra.",

  RULE_EVIDENCE_KIND_MISMATCH:
    "O tipo de evidência não é compatível com a regra.",

  COMPARISON_SCOPE_OR_ENTITY_MISMATCH:
    "Os elementos comparados não possuem identidade de escopo e entidade compatível.",
});

function invalid(reason: string): never {
  throw new Error(
    `INVALID_INSIGHT_PRESENTATION:${reason}`,
  );
}

function ownLabel(
  dictionary:Readonly<Record<string,string>>,
  key:string,
):string|null {
  return Object.hasOwn(dictionary,key)
    ? dictionary[key]
    : null;
}

function describeEntity(
  decision:InsightClassification,
):string {
  if (
    decision.ruleId==="U01" ||
    decision.ruleId==="U02"
  ) {
    return ownLabel(
      featureLabels,decision.entityKey,
    ) ?? "Funcionalidade mapeada";
  }

  if (decision.ruleId==="U03") {
    let parsed:unknown;

    try {
      parsed = JSON.parse(decision.entityKey);
    } catch {
      return "Sinal mapeado";
    }

    if (
      Array.isArray(parsed) &&
      parsed.length===2 &&
      typeof parsed[0]==="string" &&
      typeof parsed[1]==="string"
    ) {
      const feature = ownLabel(
        featureLabels,parsed[0],
      );

      return feature
        ? `${feature} — sinal específico`
        : "Sinal específico mapeado";
    }

    return "Sinal específico mapeado";
  }

  if (decision.nucleusId==="ai_performance") {
    return ownLabel(
      aiClassLabels,decision.entityKey,
    ) ?? "Classe de evidência das execuções";
  }

  return nucleusLabels[decision.nucleusId];
}

export type InsightPresentedEvidence = Readonly<{
  key:string;
  label:string;
  value:number;
  unit:"count"|"days"|"percent"|"milliseconds";
}>;

function evidenceRows(
  decision:InsightClassification,
  definition:TextDefinition,
):readonly InsightPresentedEvidence[] {
  if (decision.evidenceValues===null) {
    return Object.freeze([]);
  }

  const rows:InsightPresentedEvidence[] = [];

  // The classifier emits each evidence family in the catalog order below.
  // JSONB does not preserve object member order; keep the original v1
  // presentation order without altering evidence values or history arrays.
  const keyOrder = Object.keys(evidenceLabels);
  const entries = Object.entries(decision.evidenceValues).sort(
    ([a],[b])=>keyOrder.indexOf(a)-keyOrder.indexOf(b),
  );
  for (const [key,value] of entries) {
    if (
      typeof value!=="number" ||
      !Number.isFinite(value)
    ) {
      return invalid("NONFINITE_EVIDENCE");
    }

    const baseLabel = ownLabel(
      evidenceLabels,key,
    );

    if (baseLabel===null) {
      return invalid("UNRECONCILED_EVIDENCE_KEY");
    }

    let label = baseLabel;

    if (
      key==="observedCount" &&
      definition.countLabel
    ) {
      label = definition.countLabel;
    }

    if (
      key==="numerator" &&
      (
        decision.ruleId==="IA01" ||
        decision.ruleId==="IA02"
      )
    ) {
      label = "Execuções concluídas com falha";
    }

    if (
      key==="numerator" &&
      decision.ruleId==="IA03"
    ) {
      label = "Execuções concluídas com sucesso";
    }

    if (
      key==="numerator" &&
      decision.ruleId==="S03"
    ) {
      label = "Validações OTP com falha registradas";
    }

    if (
      key==="denominator" &&
      decision.nucleusId==="ai_performance"
    ) {
      label = "Execuções concluídas registradas";
    }

    if (
      key==="denominator" &&
      decision.ruleId==="S03"
    ) {
      label = "Validações OTP registradas";
    }

    const unit =
      percentageKeys.has(key)
        ? "percent" as const
        : key==="percentileMs"
          ? "milliseconds" as const
          : dayKeys.has(key) ||
            (
              decision.ruleId==="U02" &&
              (
                key==="observedCount" ||
                key==="minimumCount"
              )
            )
            ? "days" as const
            : "count" as const;

    rows.push(Object.freeze({
      key,label,value,unit,
    }));
  }

  return Object.freeze(rows);
}

/**
 * Presents an internally produced classifier decision.
 * Not a validator for untrusted browser submissions.
 */
export function presentInsightEvaluation(
  decision:InsightClassification,
) {
  const rule = getInsightRule(
    decision.ruleId,
  );

  if (
    decision.catalogVersion !==
      INSIGHT_RULE_CATALOG_VERSION ||
    decision.ruleVersion!==rule.version ||
    decision.nucleusId!==rule.nucleusId ||
    decision.family!==rule.family
  ) {
    return invalid("RULE_METADATA_MISMATCH");
  }

  if (
    !decision.scope ||
    (
      decision.scope.kind!=="global" &&
      decision.scope.kind!=="store"
    ) ||
    (
      rule.scope!=="both" &&
      rule.scope!==decision.scope.kind
    )
  ) {
    // Retain explicitly inconclusive scope mismatch
    // decisions, but never present them as findings.
    if (
      decision.state!=="insufficient_evidence"
    ) {
      return invalid("RULE_SCOPE_MISMATCH");
    }
  }

  const triggered =
    decision.state==="triggered";

  if (
    decision.state!=="triggered" &&
    decision.state!=="not_triggered" &&
    decision.state!=="insufficient_evidence"
  ) {
    return invalid("INVALID_STATE");
  }

  if (
    decision.severity !==
      (triggered ? rule.severity : null)
  ) {
    return invalid("SEVERITY_MISMATCH");
  }

  if (
    triggered &&
    (
      decision.reason!=="RULE_CONDITION_MET" ||
      decision.evidenceValues===null
    )
  ) {
    return invalid("MISSING_TRIGGERED_EVIDENCE");
  }

  if (
    decision.ruleId==="M03" &&
    triggered
  ) {
    // The currently approved comparative mapper
    // has no capture-policy equivalence authority.
    return invalid("M03_CAPTURE_EQUIVALENCE_UNVERIFIED");
  }

  const definition =
    INSIGHT_PRESENTATION_CATALOG[
      decision.ruleId
    ];

  const inconclusive =
    decision.state==="insufficient_evidence";

  const captureBlocked =
    decision.sourceReasons.includes(
      "CAPTURE_POLICY_EQUIVALENCE_UNVERIFIED",
    );

  const explanation = triggered
    ? definition.explanation

    : inconclusive

      ? captureBlocked
        ? "Não foi comprovada a equivalência histórica da política de captura. A comparação não permite concluir crescimento ou redução de ocorrências."

        : (
            ownLabel(
              reasonDescriptions,
              decision.reason,
            ) ??
            "A evidência disponível não satisfaz as condições necessárias para uma conclusão."
          )

      : "A condição desta regra não foi atendida na avaliação realizada. Isso não comprova normalidade geral nem encerra automaticamente um insight anterior.";

  const stateLabel = triggered

    ? "Insight identificado"

    : inconclusive

      ? "Evidência insuficiente"

      : "Condição não atendida";

  const title = triggered
    ? definition.title
    : `${stateLabel}: ${definition.title}`;

  const recommendation = triggered
    ? Object.freeze({
        kind:"administrative_review" as const,
        humanDecisionRequired:true as const,
        automaticExecution:false as const,
        text:definition.recommendation,
      })
    : null;

  return Object.freeze({
    presentationVersion:
      INSIGHT_PRESENTATION_VERSION,

    classification:decision,

    title,
    ruleTitle:definition.title,
    stateLabel,

    severityLabel:decision.severity===null
      ? null
      : severityLabels[decision.severity],

    nucleusLabel:
      nucleusLabels[decision.nucleusId],

    entityLabel:describeEntity(decision),

    scopeLabel:
      decision.scope.kind==="global"
        ? "Escopo global"
        : "Loja individual",

    temporalLabel:temporalLabels[rule.temporal],

    explanation,

    evidence:evidenceRows(
      decision,definition,
    ),

    recommendation,

    limitations:definition.limitations,

    provenance:Object.freeze({
      catalogVersion:decision.catalogVersion,
      ruleId:decision.ruleId,
      ruleVersion:decision.ruleVersion,

      reason:decision.reason,

      sourceReasons:Object.freeze([
        ...decision.sourceReasons,
      ]),

      declaredSourcePaths:Object.freeze([
        ...rule.sourcePaths,
      ]),

      canonicalCondition:rule.condition,

      canonicalLimitations:Object.freeze([
        ...rule.limitations,
      ]),

      sourcePathsAreNotRecordReferences:true,
    }),

    policy:INSIGHT_PRESENTATION_POLICY,
  });
}

export type InsightPresentation =
  ReturnType<typeof presentInsightEvaluation>;

function decisionKey(
  item:InsightClassification,
):string {
  return JSON.stringify([
    item.identity,item.ruleId,
  ]);
}

/**
 * Preserves the approved engine output and presents
 * exactly its selected effective insights.
 */
export function presentInsightBatch(
  batch:Batch,
) {
  if (
    batch.catalogVersion !==
      INSIGHT_RULE_CATALOG_VERSION ||
    batch.schemaVersion!==1
  ) {
    return invalid("ENGINE_VERSION_MISMATCH");
  }

  const index = new Map<
    string,InsightPresentation
  >();

  const evaluations = batch.ruleEvaluations.map(
    decision=>{
      const key = decisionKey(decision);

      if (index.has(key)) {
        return invalid("DUPLICATE_EVALUATION");
      }

      const presented =
        presentInsightEvaluation(decision);

      index.set(key,presented);

      return presented;
    },
  );

  const identities = new Set<string>();

  const insights = batch.insights.map(
    decision=>{
      const presented = index.get(
        decisionKey(decision),
      );

      if (
        !presented ||
        presented.classification!==decision ||
        decision.state!=="triggered" ||
        identities.has(decision.identity)
      ) {
        return invalid("INVALID_EFFECTIVE_INSIGHT");
      }

      identities.add(decision.identity);

      return presented;
    },
  );

  if (
    insights.length!==
      batch.counts.triggeredFamilies ||
    evaluations.length!==
      batch.counts.distinctRuleEvaluations
  ) {
    return invalid("ENGINE_COUNT_MISMATCH");
  }

  return Object.freeze({
    presentationVersion:
      INSIGHT_PRESENTATION_VERSION,

    catalogVersion:batch.catalogVersion,

    evaluations:Object.freeze(evaluations),

    insights:Object.freeze(insights),

    counts:batch.counts,

    unrepresentedRuleIds:
      batch.unrepresentedRuleIds,

    policy:INSIGHT_PRESENTATION_POLICY,
  });
}

export function presentInsightRun(
  run:Run,
) {
  return Object.freeze({
    ...presentInsightBatch(run),

    scope:run.scope,
    asOf:run.asOf,

    evaluatedNuclei:run.evaluatedNuclei,
    comparedNuclei:run.comparedNuclei,
  });
}
