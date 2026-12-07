"use client";

import type { ReactNode } from "react";
import QuoteCatalogPrefillPicker from "./lead/[id]/QuoteCatalogPrefillPicker";
import type { HumanQuoteEditItem } from "./lead/[id]/human-quote-edit-request";
import type {
  QuoteCatalogPrefillValues,
  QuoteTechnicalServicesPolicy,
} from "./lead/[id]/quote-catalog-prefill";
import {
  getQuoteItemTypeLabel,
  parseQuoteQuantityValue,
  parseQuoteMoneyValue,
  formatCurrencyBRL,
  type QuoteFormItem,
} from "./quote-editor-model";

export type QuoteEditorModalProps = {
  isEditingQuote: boolean;
  humanQuoteEditView: ReadonlyMap<string, HumanQuoteEditItem["item_type"]> | null;
  editingQuoteNumber: string | null;
  isGeneratingManualQuote: boolean;
  closeQuoteModalAndReset: () => void;
  creationLinkSection: ReactNode;
  quoteTitle: string;
  setQuoteTitle: (value: string) => void;
  quoteWarrantyTerms: string;
  setQuoteWarrantyTerms: (value: string) => void;
  quoteValidityDays: string;
  setQuoteValidityDays: (value: string) => void;
  quoteCustomerNotes: string;
  setQuoteCustomerNotes: (value: string) => void;
  quoteItems: QuoteFormItem[];
  removeQuoteItem: (itemId: string) => void;
  updateQuoteItem: (itemId: string, field: keyof Omit<QuoteFormItem, "id">, value: string) => void;
  addQuoteItem: () => void;
  quoteServiceOptionEnabled: boolean;
  catalogScope: { organizationId: string; storeId: string } | null;
  quoteTechnicalServicesPolicy: QuoteTechnicalServicesPolicy | null;
  applyCatalogPrefillToQuoteItem: (itemId: string, values: QuoteCatalogPrefillValues) => void;
  quoteFormError: string | null;
  quoteFormSuccess: string | null;
  quoteValidationMessage: string | null | undefined;
  quoteSubtotalReais: number;
  quoteDiscountTotalReais: number;
  quoteGlobalDiscountReais: number;
  quoteTotalReais: number;
  canGenerateQuotePdf: boolean;
  onSubmit: () => void | Promise<void>;
};

export default function QuoteEditorModal({
  isEditingQuote,
  humanQuoteEditView,
  editingQuoteNumber,
  isGeneratingManualQuote,
  closeQuoteModalAndReset,
  creationLinkSection,
  quoteTitle,
  setQuoteTitle,
  quoteWarrantyTerms,
  setQuoteWarrantyTerms,
  quoteValidityDays,
  setQuoteValidityDays,
  quoteCustomerNotes,
  setQuoteCustomerNotes,
  quoteItems,
  removeQuoteItem,
  updateQuoteItem,
  addQuoteItem,
  quoteServiceOptionEnabled,
  catalogScope,
  quoteTechnicalServicesPolicy,
  applyCatalogPrefillToQuoteItem,
  quoteFormError,
  quoteFormSuccess,
  quoteValidationMessage,
  quoteSubtotalReais,
  quoteDiscountTotalReais,
  quoteGlobalDiscountReais,
  quoteTotalReais,
  canGenerateQuotePdf,
  onSubmit,
}: QuoteEditorModalProps) {
  return (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-0 sm:px-3 sm:py-3 lg:px-6 lg:py-5">
    <div className="flex h-dvh max-h-dvh w-full min-w-0 max-w-6xl flex-col overflow-hidden rounded-none bg-zion-surface shadow-2xl ring-1 ring-zion-border sm:h-auto sm:max-h-[92vh] sm:rounded-3xl">
      <div className="flex min-w-0 justify-between gap-2 border-b border-zion-border bg-[linear-gradient(90deg,_#061632_0%,_#0B315D_50%,_#174C85_100%)] px-3 text-white sm:gap-4 sm:px-5 shrink-0 items-center py-2.5">
        <div>
          <div className="sr-only">
            {isEditingQuote ? "Edicao de orcamento" : "Orçamento manual"}
          </div>
          <h2 className="flex min-w-0 items-center gap-2 break-words text-base font-bold leading-6 tracking-tight sm:text-lg"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/10 ring-1 ring-white/20"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-5 w-5"><path d="M6 2h8l4 4v16H6z M14 2v5h4 M9 12h6 M9 16h6" /></svg></span>
            {isEditingQuote ? "Editar orçamento" : "Novo orçamento"}
          </h2>
        </div>

        <button
          type="button"
          onClick={closeQuoteModalAndReset}
          disabled={isGeneratingManualQuote}
          className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9"
        ><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-4 w-4 shrink-0"><path d="M6 6l12 12M18 6L6 18" /></svg>
          Fechar
        </button>
      </div>

      <div className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain p-3 sm:max-h-[80vh] sm:p-5 lg:p-7">
        <div className="grid gap-4">
          <div>
            {!isEditingQuote ? creationLinkSection : null}
            <p className="text-sm leading-6 text-zion-muted">
              {isEditingQuote
                ? (humanQuoteEditView ? "Revise os dados atuais e salve as alterações." : "Revise os dados atuais do orcamento antes de gerar uma nova versao.")
                : "Crie um orçamento com ou sem vínculo com o cliente."}
            </p>
            <p className="mt-1 text-xs text-zion-muted">
              {isEditingQuote
                ? editingQuoteNumber
                  ? `Edicao carregada de ${editingQuoteNumber}.`
                  : "Edicao carregada do orcamento atual."
                : "Rascunho salvo temporariamente neste navegador."}
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="md:col-span-2">
              <label className="text-xs font-semibold uppercase tracking-wide text-zion-muted">
                Título do orçamento
              </label>
              <input
                value={quoteTitle}
                onChange={(event) => setQuoteTitle(event.target.value)}
                className="mt-1 w-full min-w-0 rounded-2xl border border-zion-border bg-zion-canvas px-4 py-3 text-base text-zion-ink outline-none transition focus:border-zion-accent sm:text-sm"
                placeholder="Ex.: Orçamento piscina premium"
              />
            </div>

            <div>
              <label className="text-xs font-semibold uppercase tracking-wide text-zion-muted">
                Garantia
              </label>
              <input
                value={quoteWarrantyTerms}
                onChange={(event) => setQuoteWarrantyTerms(event.target.value)}
                className="mt-1 w-full min-w-0 rounded-2xl border border-zion-border bg-zion-canvas px-4 py-3 text-base text-zion-ink outline-none transition focus:border-zion-accent sm:text-sm"
                placeholder="Ex.: 12 meses"
              />
            </div>

            <div>
              <label className="text-xs font-semibold uppercase tracking-wide text-zion-muted">
                Validade em dias
              </label>
              <input
                value={quoteValidityDays}
                onChange={(event) => setQuoteValidityDays(event.target.value)}
                className="mt-1 w-full min-w-0 rounded-2xl border border-zion-border bg-zion-canvas px-4 py-3 text-base text-zion-ink outline-none transition focus:border-zion-accent sm:text-sm"
                placeholder="Ex.: 7"
                inputMode="numeric"
              />
            </div>

            <div className="md:col-span-2">
              <label className="text-xs font-semibold uppercase tracking-wide text-zion-muted">
                Observações para o cliente
              </label>
              <textarea
                value={quoteCustomerNotes}
                onChange={(event) => setQuoteCustomerNotes(event.target.value)}
                className="mt-1 min-h-[96px] w-full min-w-0 rounded-2xl border border-zion-border bg-zion-canvas px-4 py-3 text-base text-zion-ink outline-none transition focus:border-zion-accent sm:text-sm"
                placeholder="Ex.: Condições comerciais, escopo, observações gerais..."
              />
            </div>
          </div>

          <div className="rounded-3xl bg-zion-canvas p-4 ring-1 ring-zion-border">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-bold text-zion-ink">Itens do orçamento</div>
                <div className="text-xs text-zion-muted">
                  Adicione produtos ou serviços manualmente.
                </div>
              </div>

            </div>

            <div className="mt-4 space-y-4">
              {quoteItems.map((item, index) => {
                const quantity = parseQuoteQuantityValue(item.quantity);
                const unitPrice = parseQuoteMoneyValue(item.unitPriceReais);
                const discount = parseQuoteMoneyValue(item.discountReais);
                const itemSubtotal = quantity * unitPrice;
                const itemTotal = Math.max(itemSubtotal - discount, 0);

                return (
                  <div
                    key={item.id}
                    className="rounded-2xl bg-zion-surface p-4 shadow-sm ring-1 ring-zion-border"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="text-sm font-semibold text-zion-ink">
                        Item {index + 1}
                      </div>

                      <button
                        type="button"
                        onClick={() => removeQuoteItem(item.id)}
                        className="rounded-xl bg-zion-canvas px-3 py-2 text-xs font-semibold text-zion-ink ring-1 ring-zion-border hover:bg-zion-selected"
                      >
                        Remover
                      </button>
                    </div>

                    <div className="mt-4 grid gap-4 md:grid-cols-2">
                      <div>
                        <label className="text-xs font-semibold uppercase tracking-wide text-zion-muted">
                          Tipo do item
                        </label>
                        <select
                          value={item.itemType}
                          disabled={isEditingQuote && humanQuoteEditView?.has(item.id)}
                          onChange={(event) => {
                            const nextItemType = event.target.value;

                            if (
                              nextItemType === "service" &&
                              !quoteServiceOptionEnabled
                            ) {
                              return;
                            }

                            updateQuoteItem(item.id, "itemType", nextItemType);
                          }}
                          className="mt-1 w-full min-w-0 rounded-2xl border border-zion-border bg-zion-canvas px-4 py-3 text-base text-zion-ink outline-none transition focus:border-zion-accent sm:text-sm"
                        >
                          <option value="pool_installation">
                            {getQuoteItemTypeLabel("pool_installation")}
                          </option>
                          <option value="custom">{isEditingQuote && humanQuoteEditView?.get(item.id) === "pool" ? "Piscina" : isEditingQuote && humanQuoteEditView?.get(item.id) === "catalog_item" ? "Produto do catálogo" : getQuoteItemTypeLabel("custom")}</option>
                          <option
                            value="service"
                            disabled={!quoteServiceOptionEnabled}
                          >
                            {getQuoteItemTypeLabel("service")}
                            {!quoteServiceOptionEnabled ? " (não disponível)" : ""}
                          </option>
                        </select>
                      </div>

                      {!isEditingQuote &&
                      catalogScope ? (
                        <div className="md:col-span-2">
                          <QuoteCatalogPrefillPicker
                            organizationId={catalogScope.organizationId}
                            storeId={catalogScope.storeId}
                            itemType={item.itemType}
                            technicalServicesPolicy={quoteTechnicalServicesPolicy}
                            onSelect={(values) =>
                              applyCatalogPrefillToQuoteItem(item.id, values)
                            }
                          />
                        </div>
                      ) : null}

                      <div>
                        <label className="text-xs font-semibold uppercase tracking-wide text-zion-muted">
                          Quantidade
                        </label>
                        <input
                          value={item.quantity}
                          onChange={(event) =>
                            updateQuoteItem(item.id, "quantity", event.target.value)
                          }
                          className="mt-1 w-full min-w-0 rounded-2xl border border-zion-border bg-zion-canvas px-4 py-3 text-base text-zion-ink outline-none transition focus:border-zion-accent sm:text-sm"
                          placeholder="1"
                          inputMode="decimal"
                        />
                      </div>

                      <div className="md:col-span-2">
                        <label className="text-xs font-semibold uppercase tracking-wide text-zion-muted">
                          Nome
                        </label>
                        <input
                          value={item.name}
                          onChange={(event) =>
                            updateQuoteItem(item.id, "name", event.target.value)
                          }
                          className="mt-1 w-full min-w-0 rounded-2xl border border-zion-border bg-zion-canvas px-4 py-3 text-base text-zion-ink outline-none transition focus:border-zion-accent sm:text-sm"
                          placeholder="Ex.: Piscina Premium"
                        />
                      </div>

                      <div className="md:col-span-2">
                        <label className="text-xs font-semibold uppercase tracking-wide text-zion-muted">
                          Descrição
                        </label>
                        <textarea
                          value={item.description}
                          onChange={(event) =>
                            updateQuoteItem(item.id, "description", event.target.value)
                          }
                          className="mt-1 min-h-[88px] w-full min-w-0 rounded-2xl border border-zion-border bg-zion-canvas px-4 py-3 text-base text-zion-ink outline-none transition focus:border-zion-accent sm:text-sm"
                          placeholder="Detalhes do item ou serviço"
                        />
                      </div>

                      <div>
                        <label className="text-xs font-semibold uppercase tracking-wide text-zion-muted">
                          Preço unitário (R$)
                        </label>
                        <input
                          value={item.unitPriceReais}
                          onChange={(event) =>
                            updateQuoteItem(item.id, "unitPriceReais", event.target.value)
                          }
                          className="mt-1 w-full min-w-0 rounded-2xl border border-zion-border bg-zion-canvas px-4 py-3 text-base text-zion-ink outline-none transition focus:border-zion-accent sm:text-sm"
                          placeholder="0,00"
                          inputMode="decimal"
                        />
                      </div>

                      <div>
                        <label className="text-xs font-semibold uppercase tracking-wide text-zion-muted">
                          Desconto (R$)
                        </label>
                        <input
                          value={item.discountReais}
                          onChange={(event) =>
                            updateQuoteItem(item.id, "discountReais", event.target.value)
                          }
                          className="mt-1 w-full min-w-0 rounded-2xl border border-zion-border bg-zion-canvas px-4 py-3 text-base text-zion-ink outline-none transition focus:border-zion-accent sm:text-sm"
                          placeholder="0,00"
                          inputMode="decimal"
                        />
                      </div>
                    </div>

                    <div className="mt-4 grid gap-3 sm:grid-cols-3">
                      <div className="rounded-2xl bg-zion-canvas px-4 py-3 ring-1 ring-zion-border">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-zion-muted">
                          Subtotal
                        </div>
                        <div className="mt-1 text-sm font-bold text-zion-ink">
                          {formatCurrencyBRL(itemSubtotal)}
                        </div>
                      </div>

                      <div className="rounded-2xl bg-zion-canvas px-4 py-3 ring-1 ring-zion-border">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-zion-muted">
                          Desconto
                        </div>
                        <div className="mt-1 text-sm font-bold text-zion-ink">
                          {formatCurrencyBRL(discount)}
                        </div>
                      </div>

                      <div className="rounded-2xl bg-zion-primary px-4 py-3 text-white ring-1 ring-zion-border">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-white/60">
                          Total do item
                        </div>
                        <div className="mt-1 text-sm font-bold">
                          {formatCurrencyBRL(itemTotal)}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}

              <div className="flex justify-start">
                <button
                  type="button"
                  onClick={addQuoteItem}
                  className="rounded-xl bg-zion-surface px-3.5 py-2 text-xs font-semibold text-zion-ink shadow-sm ring-1 ring-zion-border hover:bg-zion-selected"
                >
                  Adicionar item
                </button>
              </div>
            </div>
          </div>

          <div className="rounded-3xl bg-zion-primary p-4 text-white ring-1 ring-zion-border">
            {quoteFormError ? (
              <div className="mb-4 rounded-2xl bg-red-500/15 px-4 py-3 text-sm text-red-100 ring-1 ring-red-300/20">
                {quoteFormError}
              </div>
            ) : null}

            {quoteFormSuccess ? (
              <div className="mb-4 rounded-2xl bg-emerald-500/15 px-4 py-3 text-sm text-emerald-100 ring-1 ring-emerald-300/20">
                {quoteFormSuccess}
              </div>
            ) : null}

            {quoteValidationMessage ? (
              <div className="mb-4 rounded-2xl bg-white/10 px-4 py-3 text-sm text-white/90 ring-1 ring-white/10">
                {quoteValidationMessage}
              </div>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-white/60">
                  Subtotal
                </div>
                <div className="mt-1 text-lg font-bold">
                  {formatCurrencyBRL(quoteSubtotalReais)}
                </div>
              </div>

              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-white/60">
                  Desconto total
                </div>
                <div className="mt-1 text-lg font-bold">
                  {formatCurrencyBRL(quoteDiscountTotalReais + quoteGlobalDiscountReais)}
                  {quoteGlobalDiscountReais > 0 && (
                    <span className="block text-xs font-normal">Inclui desconto global preservado: {formatCurrencyBRL(quoteGlobalDiscountReais)}</span>
                  )}
                </div>
              </div>

              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-white/60">
                  Total
                </div>
                <div className="mt-1 text-lg font-bold">
                  {formatCurrencyBRL(quoteTotalReais)}
                </div>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={closeQuoteModalAndReset}
                disabled={isGeneratingManualQuote}
                className="min-h-11 rounded-xl bg-white/10 px-4 py-2 text-sm font-semibold text-white ring-1 ring-white/15 hover:bg-white/15"
              >
                Fechar
              </button>

              <button
                type="button"
                onClick={() => void onSubmit()}
                disabled={
                  isGeneratingManualQuote ||
                  (isEditingQuote ? !canGenerateQuotePdf : !canGenerateQuotePdf)
                }
                className="min-h-11 rounded-xl bg-zion-surface px-4 py-2 text-sm font-semibold text-zion-ink ring-1 ring-white/15 disabled:cursor-not-allowed disabled:text-gray-400"
              >
                {isEditingQuote
                  ? isGeneratingManualQuote
                    ? (humanQuoteEditView ? "Salvando..." : "Gerando nova versao...")
                    : (humanQuoteEditView ? "Salvar" : "Gerar nova versao")
                  : isGeneratingManualQuote
                    ? "Gerando..."
                    : "Gerar PDF"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
  );
}
