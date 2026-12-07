import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { formatCostMetric } from "@/lib/server/zion-admin-costs";

const source = readFileSync("src/app/zion-admin/ZionAdminCostsSection.tsx", "utf8");
const costUsd = (value: number | null, availability: "available" | "partial" | "unavailable", completeness: "complete" | "incomplete" | "no_runs") => formatCostMetric(value, availability, completeness, (known) => `$${known.toFixed(4)}`);
const costNumber = (value: number | null, availability: "available" | "partial" | "unavailable", completeness: "complete" | "incomplete" | "no_runs") => formatCostMetric(value, availability, completeness, (known) => String(known));

assert.equal(costUsd(0, "available", "complete"), "$0.0000");
assert.equal(costUsd(1.25, "available", "complete"), "$1.2500");
assert.equal(costUsd(0.75, "available", "complete"), "$0.7500");
assert.equal(costUsd(null, "available", "incomplete"), "Incompleto");
assert.equal(costUsd(0, "available", "no_runs"), "Sem execuções");
assert.equal(costUsd(0, "partial", "complete"), "Parcial");
assert.equal(costUsd(0, "unavailable", "complete"), "Indisponível");
assert.equal(costUsd(0, "available", undefined as never), "Incompleto");
assert.equal(costNumber(0, "available", "complete"), "0");
assert.equal(costNumber(null, "available", "incomplete"), "Incompleto");

assert.equal(source.includes("Consumo total em USD"), true);
assert.equal(source.includes("data.totals.aiCostUsd"), true);
assert.equal(source.includes("Custo individual em USD"), true);
assert.equal(source.includes("data.dataAvailability?.aiRuns"), true);
assert.equal(source.includes("data.totals.costCompleteness"), true);
assert.equal(source.includes("data.totals.tokenCompleteness"), true);
assert.equal(source.includes("data.dataAvailability?.messagesSales"), true);
assert.equal(source.includes("data.dataAvailability?.messagesAssistant"), true);
assert.equal(source.includes("Geração de imagem"), true);
assert.equal(source.includes("Catálogo visual"), true);
assert.equal(source.includes("Não classificado"), true);
assert.equal(source.includes("Mensagens IA vendedora"), false);
assert.equal(source.includes("Mensagens IA assistente"), false);
assert.equal(source.includes("Consumo em dólares"), false);

assert.equal(source.includes("Custos fixos"), true);
assert.equal(source.includes("Despesas variáveis manuais"), true);
assert.equal(source.includes("add_variable"), true);
assert.equal(source.includes("edit_variable"), true);
assert.equal(source.includes("cancel_variable"), true);
assert.equal(source.includes("operationKey"), true);
assert.equal(source.includes("expectedUpdatedAt"), true);
assert.equal(source.includes("data.variableExpenses===null"), true);
assert.equal(source.includes("Nenhuma despesa manual encontrada"), true);
assert.equal(source.includes("O lançamento continuará disponível no histórico"), true);
assert.equal(source.includes("Não entram automaticamente no total consolidado"), false);
assert.equal(source.includes("Despesas ativas em BRL entram no subtotal conhecido."), true);
assert.equal(source.includes("Valores em USD dependem de conversão disponível."), true);
// O historico foi movido para o painel proprio; o valor legado continua preservado.
const historySource = readFileSync("src/app/zion-admin/ZionAdminFinancialHistory.tsx", "utf8");
assert.ok(source.includes("<ZionAdminFinancialHistory />"), "historico deve permanecer acessivel em Custos");
assert.ok(historySource.includes("Variáveis no fechamento legado (sem divisão comprovada)"), "variaveis legadas devem permanecer identificadas");
assert.ok(historySource.includes("brl(view.frozen.variable)"), "valor variavel legado deve ser renderizado");
assert.ok(historySource.includes("v = c.variable_brl_cents"), "origem canonica do valor variavel legado");
assert.ok(historySource.includes("Variáveis: {brl(frozen.variable)}"), "detalhe do fechamento deve preservar valor variavel");

// Os blocos de custos legados preservam empilhamento responsivo; o historico tem navegacao propria.
assert.ok(source.includes('<div hidden={historyOpen}><ZionAdminCostsLegacy /></div>'));
assert.ok(source.includes('{historyOpen ? <ZionAdminFinancialHistory /> : null}'));
assert.equal(source.includes('role="tablist"'), false);
assert.equal(source.includes("activeTab"), false);
assert.ok(source.includes('<CostDisclosure kind="layers"'), "despesas fixas em bloco expansível");
assert.ok(source.includes('<CostDisclosure kind="cpu"'), "uso da IA em bloco expansível");
assert.ok(source.indexOf('<CostDisclosure kind="receipt"') < source.indexOf('<CostDisclosure kind="layers"'), "ordem visual R2 aprovada");
assert.ok(source.indexOf('<CostDisclosure kind="layers"') < source.indexOf('<CostDisclosure kind="cpu"'));

console.log("zion-admin-costs-ui: consolidated total and availability tests passed");
