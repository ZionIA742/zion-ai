"use client";

import { useMemo, useState } from "react";

type HelpTopic = {
  id: string;
  title: string;
  description: string;
  bullets: string[];
};

type FaqItem = {
  question: string;
  answer: string;
};

const helpTopics: HelpTopic[] = [
  {
    id: "comecando",
    title: "Começando no ZION",
    description:
      "O primeiro passo é preencher o onboarding da loja. Ele alimenta as informações básicas que o sistema e as IAs usam para trabalhar com segurança.",
    bullets: [
      "Preencha os dados da loja, horários, região atendida e regras principais.",
      "Confira as Configurações depois do onboarding para ajustar informações importantes.",
      "Cadastre piscinas, produtos, acessórios, químicos e outros itens no Catálogo.",
      "Use Inbox e CRM para acompanhar clientes, conversas e oportunidades.",
      "Use a Agenda para controlar visitas, instalações, manutenções, medições e bloqueios.",
      "Acompanhe o Dashboard para ver resultados, pendências, leads e compromissos.",
    ],
  },
  {
    id: "dashboard",
    title: "Dashboard",
    description:
      "O Dashboard mostra uma visão rápida do desempenho e da operação da loja.",
    bullets: [
      "Faturamento do mês mostra os valores registrados no sistema.",
      "Vendas hoje, vendas da semana e leads do mês ajudam a acompanhar o movimento comercial.",
      "Pendências mostram pontos que precisam de atenção da loja.",
      "Meta mensal aparece quando a loja configura uma meta nas Configurações ou no Onboarding.",
      "Próximos compromissos ajudam a enxergar visitas, instalações e tarefas próximas.",
      "Os números devem ser usados como apoio operacional, sempre com base nos dados cadastrados no sistema.",
    ],
  },
  {
    id: "crm",
    title: "CRM",
    description:
      "O CRM organiza os clientes por etapa comercial para a loja entender quem está começando, quem está negociando e quem precisa de atenção.",
    bullets: [
      "Novo lead: cliente novo ou oportunidade recém-chegada.",
      "Qualificação: etapa para entender interesse, região, espaço, modelo desejado e urgência.",
      "Orçamento: cliente já tem informações suficientes para avançar para valores ou proposta.",
      "Negociação: cliente está comparando, tirando dúvidas, pedindo condição ou avaliando fechar.",
      "Fechamento / Pagamento: etapa para tratar confirmação de compra, pagamento, comprovante ou próximo passo final.",
      "Instalação / Entrega: acompanhamento após a venda, quando existe entrega, instalação, visita técnica ou execução.",
      "Pós-venda / Follow-up: acompanhamento depois da compra, recompra, indicação, manutenção ou relacionamento.",
      "Perdido: cliente desistiu, não respondeu, saiu da região atendida ou não avançou.",
      "Badges como Humano assumiu, Pedido de visita, Pagamento pendente e Ação humana necessária são avisos operacionais, não etapas principais do funil.",
    ],
  },
  {
    id: "inbox",
    title: "Inbox",
    description:
      "A Inbox concentra as conversas com clientes e permite acompanhar o histórico do atendimento.",
    bullets: [
      "Use a Inbox para ler mensagens, responder manualmente e acompanhar o contexto da conversa.",
      "Quando o humano assume uma conversa, a IA vendedora não deve responder por cima.",
      "A conversa pode ter avisos de pendência, pedido de visita, orçamento ou necessidade de ação humana.",
      "Arquivos, imagens e documentos enviados pelo cliente devem ser analisados com cuidado quando estiverem disponíveis.",
      "Antes de tomar decisões sensíveis, confira o histórico da conversa e os dados do cliente.",
    ],
  },
  {
    id: "agenda",
    title: "Agenda",
    description:
      "A Agenda organiza compromissos da loja, como visitas, instalações, manutenções, medições e bloqueios.",
    bullets: [
      "Use a Agenda para visualizar compromissos por dia e acompanhar o que precisa ser feito.",
      "Compromissos podem ser criados, remarcados, cancelados ou concluídos conforme as regras do sistema.",
      "Bloqueios servem para impedir agendamentos em horários ou dias indisponíveis.",
      "Quando um compromisso envolve cliente, alterações importantes devem ser comunicadas ao cliente.",
      "A IA assistente pode ajudar a consultar a agenda e preparar ações, mas não deve afirmar que alterou algo se a alteração não aconteceu no banco.",
    ],
  },
  {
    id: "ia-vendedora",
    title: "IA Vendedora",
    description:
      "A IA Vendedora ajuda no atendimento comercial dos clientes, usando as configurações da loja, o catálogo e o histórico da conversa.",
    bullets: [
      "Ela conversa com clientes, tira dúvidas e ajuda a conduzir a venda.",
      "Ela pode qualificar o lead perguntando sobre modelo desejado, espaço, região, urgência e forma de pagamento.",
      "Ela deve recomendar apenas itens ativos, vendáveis e compatíveis com o que a loja cadastrou.",
      "Ela pode ajudar o cliente a avançar para orçamento, visita, negociação ou próximo passo comercial.",
      "Ela não deve prometer prazo, desconto, garantia, instalação ou condição que não esteja configurada.",
      "Ela não confirma pagamento sozinha; comprovantes precisam de validação da loja.",
      "Quando houver situação sensível, exceção ou falta de configuração, ela deve acionar o responsável.",
    ],
  },
  {
    id: "ia-assistente",
    title: "IA Assistente",
    description:
      "A IA Assistente é a central operacional interna da loja. Ela ajuda o responsável a entender o que está acontecendo no sistema.",
    bullets: [
      "Ela pode consultar agenda, clientes, pendências, conversas, tarefas e informações importantes.",
      "Ela ajuda o responsável com resumos, alertas e próximos passos.",
      "Ela pode apoiar ações como remarcar, cancelar, criar bloqueios ou consultar compromissos, respeitando regras de segurança.",
      "Ela deve explicar o contexto de cada pendência para o humano não ficar perdido.",
      "Quando uma ação sensível exigir confirmação, ela deve pedir aprovação clara antes de executar.",
      "Futuramente, ela também pode funcionar por WhatsApp do responsável, canal separado da IA vendedora.",
    ],
  },
  {
    id: "catalogo",
    title: "Catálogo",
    description:
      "O Catálogo é a base de produtos que a IA e a loja usam para vender com mais precisão.",
    bullets: [
      "Cadastre piscinas, produtos, acessórios, químicos e outros itens vendidos pela loja.",
      "Mantenha nomes, preços, fotos, descrições e estoque atualizados.",
      "Marque como ativo apenas o que pode ser vendido ou recomendado ao cliente.",
      "Quanto melhor o catálogo, melhor a IA consegue responder e sugerir opções corretas.",
      "A importação inteligente ajuda a acelerar o cadastro, mas itens importados devem ser revisados antes de uso comercial.",
      "Fotos e descrições devem representar produtos reais para evitar promessa errada ao cliente.",
    ],
  },
  {
    id: "configuracoes",
    title: "Configurações",
    description:
      "As Configurações definem como a loja funciona e quais regras o sistema deve seguir.",
    bullets: [
      "Revise dados da loja, horários, região atendida e regras comerciais.",
      "Configure formas de pagamento aceitas e regras de Pix, quando disponíveis.",
      "Defina regras de desconto, visita técnica, follow-up e acionamento humano.",
      "Mantenha as informações atualizadas para a IA não operar com dados antigos ou incompletos.",
      "Quando uma regra não estiver configurada, a IA deve evitar prometer e pode pedir confirmação ao responsável.",
    ],
  },
];

const faqItems: FaqItem[] = [
  {
    question: "Como começo a usar o ZION?",
    answer:
      "Comece preenchendo o onboarding. Depois confira as Configurações, cadastre o catálogo, verifique a agenda e acompanhe Inbox, CRM e Dashboard no dia a dia.",
  },
  {
    question: "Como cadastrar piscinas e produtos?",
    answer:
      "Use a área de Catálogo para cadastrar piscinas, produtos, acessórios, químicos e outros itens. Inclua nome, preço, descrição, fotos, estoque e status ativo/inativo sempre que possível.",
  },
  {
    question: "Como funciona a IA Vendedora?",
    answer:
      "Ela atende clientes, tira dúvidas, qualifica leads e conduz a conversa para orçamento, visita, negociação ou próximo passo comercial. Ela usa o catálogo, as configurações e o histórico da conversa.",
  },
  {
    question: "A IA pode responder sozinha?",
    answer:
      "Sim, quando a loja tem dados suficientes configurados e a situação é segura. Em casos sensíveis, como pagamento, desconto especial, contrato, prazo, garantia ou exceção, a IA deve acionar o responsável.",
  },
  {
    question: "Como assumo uma conversa?",
    answer:
      "Pela Inbox, o responsável pode responder manualmente e assumir o atendimento. Quando o humano está no controle, a IA não deve responder por cima.",
  },
  {
    question: "A IA pode confirmar pagamento?",
    answer:
      "Não. A IA pode receber comprovante e avisar o responsável, mas a validação final de Pix, transferência, cartão, dinheiro ou qualquer pagamento é responsabilidade da loja.",
  },
  {
    question: "A IA pode mandar chave Pix?",
    answer:
      "Somente se a loja tiver cadastrado a chave Pix oficial e permitido que a IA envie essa informação. Se não estiver configurado, a IA deve pedir confirmação ao responsável.",
  },
  {
    question: "A IA pode dar desconto?",
    answer:
      "Ela pode seguir regras configuradas pela loja. Se o desconto pedido estiver fora da regra ou envolver exceção, a IA deve consultar o responsável antes de prometer qualquer condição.",
  },
  {
    question: "Como funciona o CRM?",
    answer:
      "O CRM organiza clientes por etapa comercial: Novo lead, Qualificação, Orçamento, Negociação, Fechamento / Pagamento, Instalação / Entrega, Pós-venda / Follow-up e Perdido.",
  },
  {
    question: "Como funciona a Agenda?",
    answer:
      "A Agenda mostra compromissos, visitas, instalações, manutenções, medições e bloqueios. Ela ajuda a loja a organizar horários e acompanhar tarefas relacionadas a clientes.",
  },
  {
    question: "Como funciona a IA Assistente?",
    answer:
      "Ela é uma assistente interna da loja. Ajuda o responsável a consultar informações, entender pendências, organizar agenda, acompanhar clientes e receber alertas importantes.",
  },
  {
    question: "Como pausar a IA?",
    answer:
      "A IA deve pausar quando o humano assume a conversa ou quando existe uma trava operacional. A liberação deve acontecer conforme as regras do sistema e da loja.",
  },
  {
    question: "O que acontece se o cliente estiver fora da região atendida?",
    answer:
      "A IA deve seguir a região configurada. Em casos ambíguos ou com potencial, ela pode acionar o responsável antes de recusar ou continuar o atendimento.",
  },
];

const notIncludedItems = [
  "O ZION não substitui a responsabilidade da loja nas decisões comerciais, operacionais ou financeiras.",
  "O ZION não confirma pagamentos sozinho. A validação de comprovantes, Pix, transferências, cartão ou dinheiro é responsabilidade da loja.",
  "O ZION não promete prazos, garantias, descontos, condições comerciais ou serviços que a loja não configurou ou não consegue cumprir.",
  "O ZION não assina contratos pela loja e não substitui a validação jurídica, comercial ou operacional da empresa.",
  "O ZION não garante fechamento de venda. Ele ajuda no atendimento e na condução, mas a decisão final é do cliente.",
  "O ZION não executa instalação, entrega, manutenção, medição ou visita técnica. Essas ações são responsabilidade da loja, equipe técnica ou parceiros.",
  "O ZION não deve ser usado para passar informações falsas, enganosas ou diferentes do que a loja realmente oferece.",
];

const responsibilityItems = [
  "Manter dados da loja, horários e região atendida atualizados.",
  "Manter catálogo, preços, fotos, descrições, estoque e disponibilidade corretos.",
  "Configurar corretamente formas de pagamento, Pix, regras de desconto, visita técnica e follow-up.",
  "Validar pagamentos e comprovantes antes de confirmar qualquer compra.",
  "Cumprir prazos, garantias, visitas, instalações, entregas e manutenções prometidas ao cliente.",
  "Revisar situações sensíveis quando a IA pedir ajuda ou quando houver dúvida.",
  "Garantir que as informações cadastradas no sistema sejam verdadeiras e estejam atualizadas.",
];

function normalizeText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function matchesSearch(value: string, search: string) {
  const normalizedSearch = normalizeText(search.trim());
  if (!normalizedSearch) return true;
  return normalizeText(value).includes(normalizedSearch);
}

const helpIconPaths: Record<string, string> = {
  comecando: "M4 14c-1 2-1 4-1 7 3 0 5 0 7-1m-2-7 3 3m-5-4 1-5 5-1m-2 10 5-1 1-5M8 13c1-5 5-9 13-10 0 8-4 12-9 13l-4-3Z M15 9a1.5 1.5 0 1 0 3 0 1.5 1.5 0 0 0-3 0Z",
  dashboard: "M4 19V9h4v10H4ZM10 19V4h4v15h-4ZM16 19v-7h4v7h-4Z",
  crm: "M15 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2m10-14a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm9 14v-2a4 4 0 0 0-3-3.9M16 3a4 4 0 0 1 0 8",
  inbox: "M4 4h16l2 10v5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-5L4 4Zm-2 10h6l2 3h4l2-3h6",
  agenda: "M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm2-2v4m10-4v4M3 10h18M8 15h2m4 0h2",
  "ia-vendedora": "M12 3l2.3 6.7L21 12l-6.7 2.3L12 21l-2.3-6.7L3 12l6.7-2.3L12 3ZM5 3v4M3 5h4m13 12v4m-2-2h4",
  "ia-assistente": "M12 3v3M9 3h6M5 7h14a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3v-7a3 3 0 0 1 3-3Zm3 5h.01M16 12h.01M9 16h6",
  catalogo: "M12 2 3 7v10l9 5 9-5V7l-9-5ZM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5",
  configuracoes: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM10 2h4l.7 3 2 .9 2.6-1.6 2.4 3.5-2.1 2.3.1 2.8 2.1 2.3-2.4 3.5-2.6-1.6-2 .9-.7 3h-4l-.7-3-2-.9-2.6 1.6-2.4-3.5 2.1-2.3-.1-2.8L2.2 7.8l2.4-3.5L7.2 6l2-.9L10 2Z",
  search: "M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-2.3 5.7L22 22",
  faq: "M3 3h15a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H8l-5 4v-4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm5 5a3 3 0 0 1 6 0c0 2-3 2-3 4m0 2h.01",
  limits: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 11v6m0-10h.01",
  responsibilities: "M12 2 3.5 6v6c0 5 3.5 8 8.5 10 5-2 8.5-5 8.5-10V6L12 2ZM8 12l3 3 5-6",
};

function HelpVisualIcon({ name, className = "h-5 w-5 shrink-0" }: { name: string; className?: string }) {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d={helpIconPaths[name] ?? helpIconPaths.limits} />
    </svg>
  );
}

export default function HelpPage() {
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);

  const filteredTopics = useMemo(() => {
    return helpTopics.filter((topic) =>
      matchesSearch(`${topic.title} ${topic.description} ${topic.bullets.join(" ")}`, search)
    );
  }, [search]);

  const filteredFaqItems = useMemo(() => {
    return faqItems.filter((item) =>
      matchesSearch(`${item.question} ${item.answer}`, search)
    );
  }, [search]);

  const shouldShowLimits = useMemo(() => {
    return matchesSearch(
      `O que o ZION não faz limites responsabilidade ${notIncludedItems.join(" ")}`,
      search
    );
  }, [search]);

  const shouldShowResponsibilities = useMemo(() => {
    return matchesSearch(
      `Responsabilidades da loja cuidados obrigação ${responsibilityItems.join(" ")}`,
      search
    );
  }, [search]);

  const hasResults =
    filteredTopics.length > 0 ||
    filteredFaqItems.length > 0 ||
    shouldShowLimits ||
    shouldShowResponsibilities;

  function toggleOpen(id: string) {
    setOpenId((current) => (current === id ? null : id));
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl min-w-0 flex-col gap-3.5 text-zion-brand">
      <section className="rounded-2xl border border-zion-border bg-white p-4 shadow-[0_3px_12px_rgba(15,35,65,0.07)] sm:px-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-zion-muted">
              Central de Ajuda
            </p>
            <h1 className="mt-1 text-xl font-bold tracking-tight text-zion-brand sm:text-2xl">
              Como usar o ZION
            </h1>
          </div>

          <label className="relative block w-full lg:w-[46%] lg:max-w-xl">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zion-brand">
              <HelpVisualIcon name="search" className="h-[19px] w-[19px]" />
            </span>
            <input
              type="search"
              aria-label="Pesquisar na Central de Ajuda"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Procure uma dúvida ou digite uma pergunta..."
              className="h-11 w-full rounded-xl border border-zion-border bg-[#FAFBFD] pl-10 pr-3 text-base sm:text-sm text-zion-brand shadow-sm outline-none transition placeholder:text-zion-muted focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15"
            />
          </label>
        </div>
      </section>

      {!hasResults ? (
        <section className="rounded-2xl border border-dashed border-zion-border bg-white p-5 text-sm text-zion-muted shadow-sm">
          Nenhum resultado encontrado. Tente procurar por palavras como CRM, agenda,
          pagamento, IA, catálogo, desconto ou Pix.
        </section>
      ) : null}

      {filteredTopics.length > 0 ? (
        <section className="grid items-start gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {filteredTopics.map((topic) => {
            const isOpen = openId === topic.id;

            return (
              <article
                key={topic.id}
                className="min-w-0 overflow-hidden rounded-xl border border-zion-border bg-white shadow-[0_2px_6px_rgba(15,35,65,0.08)]"
              >
                <button
                  type="button"
                  onClick={() => toggleOpen(topic.id)}
                  aria-expanded={isOpen}
                  className={`flex min-w-0 w-full items-center justify-between gap-3 px-4 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-zion-accent min-h-[52px] py-2.5 ${isOpen ? "bg-zion-selected/75" : "hover:bg-zion-selected/40"}`}
                >
                  <span className="flex min-w-0 flex-1 items-center gap-3 text-sm font-semibold text-zion-brand"><HelpVisualIcon name={topic.id} /><span className="min-w-0 break-words">{topic.title}</span></span>
                  <span className="shrink-0 text-lg leading-none text-zion-brand">
                    {isOpen ? "−" : "+"}
                  </span>
                </button>

                {isOpen ? (
                  <div className="border-t border-zion-border bg-[#F3F6FB] px-4 py-3">
                    <p className="text-[13px] leading-5 text-zion-brand">
                      {topic.description}
                    </p>
                    <ul className="mt-2 space-y-1.5 text-[13px] leading-5 text-zion-brand">
                      {topic.bullets.map((bullet) => (
                        <li key={bullet} className="flex gap-2">
                          <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-zion-accent" />
                          <span>{bullet}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </article>
            );
          })}
        </section>
      ) : null}

      {filteredFaqItems.length > 0 ? (
        <section className="rounded-2xl border border-zion-border bg-white p-4 shadow-[0_3px_12px_rgba(15,35,65,0.07)] sm:px-5">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="flex min-w-0 items-center gap-2.5 text-base font-bold text-zion-brand sm:text-lg"><HelpVisualIcon name="faq" />Perguntas frequentes</h2>
            <span className="text-xs text-zion-muted">
              {filteredFaqItems.length} resultado(s)
            </span>
          </div>

          <div className="grid items-start gap-2 lg:grid-cols-2">
            {filteredFaqItems.map((item) => {
              const id = `faq-${item.question}`;
              const isOpen = openId === id;

              return (
                <article
                  key={item.question}
                  className="min-w-0 overflow-hidden rounded-xl border border-zion-border bg-white"
                >
                  <button
                    type="button"
                    onClick={() => toggleOpen(id)}
                    aria-expanded={isOpen}
                    className={`flex min-w-0 w-full items-center justify-between gap-3 px-4 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-zion-accent min-h-11 py-2 ${isOpen ? "bg-zion-selected/75" : "hover:bg-zion-selected/40"}`}
                  >
                    <span className="min-w-0 break-words text-[13px] font-semibold leading-5 text-zion-brand">
                      {item.question}
                    </span>
                    <span className="shrink-0 text-base leading-none text-zion-brand">
                      {isOpen ? "−" : "+"}
                    </span>
                  </button>

                  {isOpen ? (
                    <p className="border-t border-zion-border bg-[#F3F6FB] px-4 py-3 text-[13px] leading-5 text-zion-brand">
                      {item.answer}
                    </p>
                  ) : null}
                </article>
              );
            })}
          </div>
        </section>
      ) : null}

      <section className="grid items-start gap-2 lg:grid-cols-2">
        {shouldShowLimits ? (
          <article className="min-w-0 overflow-hidden rounded-xl border border-zion-border bg-white shadow-[0_2px_6px_rgba(15,35,65,0.08)]">
            <button
              type="button"
              onClick={() => toggleOpen("limits")}
              aria-expanded={openId === "limits"}
              className={`flex min-w-0 w-full items-center justify-between gap-3 px-4 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-zion-accent min-h-[52px] py-2.5 ${openId === "limits" ? "bg-zion-selected/75" : "hover:bg-zion-selected/40"}`}
            >
              <span className="flex min-w-0 flex-1 items-center gap-3 text-sm font-semibold text-zion-brand"><HelpVisualIcon name="limits" /><span className="min-w-0 break-words">O que o ZION não faz</span></span>
              <span className="shrink-0 text-lg leading-none text-zion-brand">
                {openId === "limits" ? "−" : "+"}
              </span>
            </button>

            {openId === "limits" ? (
              <ul className="border-t border-zion-border bg-[#F3F6FB] px-4 py-3 text-[13px] leading-5 text-zion-brand">
                {notIncludedItems.map((item) => (
                  <li key={item} className="mb-1.5 flex gap-2 last:mb-0">
                    <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-zion-accent" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </article>
        ) : null}

        {shouldShowResponsibilities ? (
          <article className="min-w-0 overflow-hidden rounded-xl border border-zion-border bg-white shadow-[0_2px_6px_rgba(15,35,65,0.08)]">
            <button
              type="button"
              onClick={() => toggleOpen("responsibilities")}
              aria-expanded={openId === "responsibilities"}
              className={`flex min-w-0 w-full items-center justify-between gap-3 px-4 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-zion-accent min-h-[52px] py-2.5 ${openId === "responsibilities" ? "bg-zion-selected/75" : "hover:bg-zion-selected/40"}`}
            >
              <span className="flex min-w-0 flex-1 items-center gap-3 text-sm font-semibold text-zion-brand"><HelpVisualIcon name="responsibilities" /><span className="min-w-0 break-words">Responsabilidades da loja</span></span>
              <span className="shrink-0 text-lg leading-none text-zion-brand">
                {openId === "responsibilities" ? "−" : "+"}
              </span>
            </button>

            {openId === "responsibilities" ? (
              <ul className="border-t border-zion-border bg-[#F3F6FB] px-4 py-3 text-[13px] leading-5 text-zion-brand">
                {responsibilityItems.map((item) => (
                  <li key={item} className="mb-1.5 flex gap-2 last:mb-0">
                    <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-zion-accent" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </article>
        ) : null}
      </section>
    </div>
  );
}
