"use client";

import Link from "next/link";
import { CatalogDrawer, CatalogPhotoLayer, CatalogVisualStyles, CatalogIcon, catalogCategoryIcon, catalogChipTone } from "@/app/(app)/configuracoes/catalog-visual-shell";
import { useParams } from "next/navigation";
import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { useStoreContext } from "@/components/StoreProvider";
import { getCatalogPriceSemantics, getCatalogStockSemantics } from "@/lib/catalog/presentation";
import { supabase } from "@/lib/supabaseBrowser";

type CatalogItemMetadata = {
  categoria?: string | null;
  source_file_name?: string | null;
  clean_description?: string | null;
  destination?: string | null;
  categoryHint?: string | null;
  price?: string | null;
  dimensions?: string | null;
  depth?: string | null;
  capacity?: string | null;
  material?: string | null;
  shape?: string | null;
  brand?: string | null;
  sku?: string | null;
  weight?: string | null;
  dosage?: string | null;
  color?: string | null;
  usage?: string | null;
  notes?: string | null;
  indication?: string | null;
  composition?: string | null;
  embalagem?: string | null;
  packaging?: string | null;
  model?: string | null;
  size?: string | null;
  compatibility?: string | null;
  function?: string | null;
  environment?: string | null;
  diferencial?: string | null;
  application?: string | null;
  feature?: string | null;
  [key: string]: any;
};

type CatalogItemRow = {
  id: string;
  organization_id: string;
  store_id: string;
  sku: string | null;
  name: string;
  description: string | null;
  price_cents: number | null;
  currency: string;
  price_status?: string | null;
  is_active: boolean;
  track_stock: boolean;
  stock_quantity: number | null;
  stock_status?: string | null;
  metadata: CatalogItemMetadata | null;
  created_at?: string | null;
  updated_at?: string | null;
};

type CatalogItemPhotoRow = {
  id: string;
  catalog_item_id: string;
  storage_path: string;
  file_name: string | null;
  file_size_bytes: number | null;
  sort_order: number | null;
  created_at?: string | null;
};

type EditCatalogForm = {
  name: string;
  sku: string;
  description: string;
  descriptionEdited: boolean;
  price: string;
  is_active: boolean;
  track_stock: boolean;
  stock_quantity: string;
  brand: string;
  line: string;
  unit_label: string;
  size_details: string;
  width_cm: string;
  height_cm: string;
  length_cm: string;
  weight_kg: string;
  application: string;
  technical_notes: string;
};

type CharacteristicRow = {
  label: string;
  value: string;
};

type ManualPriceStatus = "valid" | "missing";
type ManualStockStatus = "available" | "zero" | "unknown" | "not_tracked";

function resolveManualPriceStatusFromCents(value: number | null): ManualPriceStatus {
  return value == null ? "missing" : "valid";
}

function resolveManualStockState(args: {
  rawQuantity: string;
  trackStock: boolean;
}): {
  stockQuantity: number | null;
  stockStatus: ManualStockStatus;
} {
  if (!args.trackStock) {
    return {
      stockQuantity: null,
      stockStatus: "not_tracked" as const,
    };
  }

  const trimmedQuantity = args.rawQuantity.trim();
  if (!trimmedQuantity) {
    return {
      stockQuantity: null,
      stockStatus: "unknown" as const,
    };
  }

  if (!/^\d+$/.test(trimmedQuantity)) {
    throw new Error("O estoque deve ser um número inteiro igual ou maior que zero.");
  }

  const parsedQuantity = Number(trimmedQuantity);
  if (!Number.isSafeInteger(parsedQuantity) || parsedQuantity < 0) {
    throw new Error("O estoque deve ser um número inteiro igual ou maior que zero.");
  }

  return {
    stockQuantity: parsedQuantity,
    stockStatus: parsedQuantity > 0 ? ("available" as const) : ("zero" as const),
  };
}

const STORAGE_BUCKET = "store-catalog-photos";
const MAX_CATALOG_PHOTOS = 10;
const MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024;
const SIGNED_URL_TTL_SECONDS = 60 * 60;

function normalizeCategory(category: string | null | undefined) {
  if (category === "acessorios") return "acessorios";
  if (category === "quimicos") return "quimicos";
  return "outros";
}

function categoryLabel(category: string) {
  if (category === "acessorios") return "Acessórios";
  if (category === "quimicos") return "Produtos químicos";
  return "Outros itens";
}

function formatFileSize(size: number) {
  if (!Number.isFinite(size) || size <= 0) return "0 B";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function toPriceInput(cents: number | null | undefined) {
  if (typeof cents !== "number") return "";
  return (cents / 100).toFixed(2).replace(".", ",");
}

function parsePriceInput(value: string) {
  const raw = value.trim();
  if (!raw) return null;

  const dotDecimal = /^-?\d+\.\d{1,2}$/.test(raw);
  const brazilianPrice =
    /^-?\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?$/.test(raw) ||
    /^-?\d+(?:,\d{1,2})?$/.test(raw);

  if (!dotDecimal && !brazilianPrice) return Number.NaN;

  const normalized = dotDecimal
    ? raw
    : raw.replace(/\./g, "").replace(",", ".");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function priceInputToCents(value: string) {
  const parsed = parsePriceInput(value);
  if (parsed === null) return null;
  if (!Number.isFinite(parsed)) return Number.NaN;
  return Math.round(parsed * 100);
}

function parseLooseNumber(value: string | null | undefined) {
  const raw = String(value || "").trim().replace(/\s+/g, "");
  if (!raw) return null;
  if (!/^-?\d+(?:[.,]\d+)?$/.test(raw)) return Number.NaN;

  const parsed = Number(raw.replace(",", "."));
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function formatLooseNumber(value: unknown) {
  if (value == null || value === "") return "";
  if (typeof value === "number") return Number.isInteger(value) ? String(value) : String(value).replace(".", ",");
  return cleanLooseText(String(value));
}

function getPublicImageUrl(storagePath: string) {
  const { data } = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(storagePath);
  return data.publicUrl;
}

async function getCatalogPhotoUrl(storagePath: string) {
  const normalizedPath = String(storagePath || "").trim();
  if (!normalizedPath) return null;

  const { data, error } = await supabase.storage
    .from(STORAGE_BUCKET)
    .createSignedUrl(normalizedPath, SIGNED_URL_TTL_SECONDS);

  if (!error && data?.signedUrl) {
    return data.signedUrl;
  }

  const publicUrl = getPublicImageUrl(normalizedPath);
  return publicUrl || null;
}

function cleanLooseText(value: string | null | undefined) {
  return String(value || "")
    .replace(/\r/g, "")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function normalizeLoose(value: string | null | undefined) {
  return cleanLooseText(value)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function chunkArray<T>(items: T[], chunkSize: number) {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += chunkSize) {
    chunks.push(items.slice(index, index + chunkSize));
  }
  return chunks;
}

function isJunkDescriptionLine(value: string) {
  const normalized = normalizeLoose(value);
  if (!normalized) return true;

  const blockedExact = new Set([
    "campo",
    "valor",
    "descricao detalhada",
    "descrição detalhada",
    "nome do item",
    "categoria",
    "preco",
    "preço",
    "marca",
    "peso",
    "cor",
    "funcao",
    "função",
    "material",
    "dosagem",
    "aplicacao",
    "aplicação",
    "compatibilidade",
    "modelo",
    "tamanho",
    "embalagem",
    "composicao",
    "composição",
    "indicacao",
    "indicação",
    "ambiente indicado",
    "diferencial",
    "uso",
    "observacao",
    "observação",
    "capacidade",
    "medidas",
    "profundidade",
    "largura",
    "comprimento",
    "formato",
  ]);

  if (blockedExact.has(normalized)) return true;

  return (
    normalized.startsWith("arquivo de teste") ||
    normalized.startsWith("categoria esperada") ||
    normalized.startsWith("objetivo validar") ||
    normalized.startsWith("salvar em configuracoes") ||
    normalized.startsWith("salvar em configurações")
  );
}

function characteristicValue(raw: unknown) {
  const value = cleanLooseText(
    typeof raw === "string" || typeof raw === "number" ? String(raw) : ""
  );
  return value || "";
}

function pushCharacteristic(rows: CharacteristicRow[], label: string, value: unknown) {
  const safeValue = characteristicValue(value);
  if (!safeValue) return;
  if (rows.some((row) => row.label === label && row.value === safeValue)) return;
  rows.push({ label, value: safeValue });
}

function buildCatalogCharacteristics(item: CatalogItemRow, category: string): CharacteristicRow[] {
  const metadata = item.metadata || {};
  const rows: CharacteristicRow[] = [];
  const price = getCatalogPriceSemantics({
    priceStatus: item.price_status,
    priceCents: item.price_cents,
  });
  const stock = getCatalogStockSemantics({
    stockStatus: item.stock_status,
    stockQuantity: item.stock_quantity,
    trackStock: item.track_stock,
  });

  const dimensionsParts = [
    metadata.width_cm ? `L ${formatLooseNumber(metadata.width_cm)} cm` : "",
    metadata.height_cm ? `A ${formatLooseNumber(metadata.height_cm)} cm` : "",
    metadata.length_cm ? `C ${formatLooseNumber(metadata.length_cm)} cm` : "",
  ].filter(Boolean);

  pushCharacteristic(rows, "Nome", item.name);
  pushCharacteristic(rows, "Preço", price.label);
  pushCharacteristic(rows, "Estoque", stock.valueLabel);
  pushCharacteristic(rows, "SKU", item.sku || metadata.sku);
  pushCharacteristic(rows, "Marca", metadata.brand);
  pushCharacteristic(rows, "Linha / modelo", metadata.line || metadata.model);
  pushCharacteristic(rows, "Unidade", metadata.unit_label);
  pushCharacteristic(rows, "Tamanho / variação", metadata.size_details || metadata.size || metadata.dimensions);
  pushCharacteristic(rows, "Largura (cm)", metadata.width_cm);
  pushCharacteristic(rows, "Altura (cm)", metadata.height_cm);
  pushCharacteristic(rows, "Comprimento (cm)", metadata.length_cm);
  pushCharacteristic(rows, "Peso (kg)", metadata.weight_kg || metadata.weight);

  if (category === "quimicos") {
    pushCharacteristic(rows, "Aplicação", metadata.application || metadata.usage);
    pushCharacteristic(rows, "Observações técnicas", metadata.technical_notes || metadata.indication || metadata.notes);
    pushCharacteristic(rows, "Composição", metadata.composition);
    pushCharacteristic(rows, "Embalagem", metadata.embalagem || metadata.packaging);
    pushCharacteristic(rows, "Cor", metadata.color);
    pushCharacteristic(rows, "Dosagem", metadata.dosage);
    pushCharacteristic(rows, "Concentração", metadata.concentration || metadata.capacity);
  } else if (category === "acessorios") {
    pushCharacteristic(rows, "Material", metadata.material);
    pushCharacteristic(rows, "Compatibilidade", metadata.compatibility || metadata.usage);
    pushCharacteristic(rows, "Função", metadata.function);
    pushCharacteristic(rows, "Aplicação", metadata.application);
    pushCharacteristic(rows, "Observações técnicas", metadata.technical_notes || metadata.notes);
    pushCharacteristic(rows, "Cor", metadata.color);
  } else {
    pushCharacteristic(rows, "Material", metadata.material);
    pushCharacteristic(rows, "Aplicação", metadata.application || metadata.usage);
    pushCharacteristic(rows, "Observações técnicas", metadata.technical_notes || metadata.notes);
    pushCharacteristic(rows, "Diferencial", metadata.diferencial || metadata.feature);
    pushCharacteristic(rows, "Ambiente indicado", metadata.environment);
    pushCharacteristic(rows, "Cor", metadata.color);
  }

  if (dimensionsParts.length > 0) {
    pushCharacteristic(rows, "Medidas resumidas", dimensionsParts.join(" • "));
  }

  return rows;
}

function buildComplementaryDescription(item: CatalogItemRow, characteristics: CharacteristicRow[]) {
  const metadata = item.metadata || {};
  const sourceText = cleanLooseText(String(metadata.clean_description || item.description || ""));
  if (!sourceText) return "";

  const characteristicValues = characteristics
    .map((row) => normalizeLoose(row.value))
    .filter(Boolean);

  const lines = sourceText
    .split(/\n+/)
    .map((line) => cleanLooseText(line))
    .filter(Boolean)
    .filter((line) => !isJunkDescriptionLine(line))
    .filter((line) => {
      const normalized = normalizeLoose(line);
      if (!normalized) return false;
      if (characteristicValues.includes(normalized)) return false;
      return !characteristicValues.some(
        (value) => value.length >= 10 && normalized === value
      );
    });

  const unique: string[] = [];
  for (const line of lines) {
    if (!unique.some((existing) => normalizeLoose(existing) === normalizeLoose(line))) {
      unique.push(line);
    }
  }

  return unique.join("\n").trim();
}

function buildCategoryDescriptionLabel(category: string) {
  if (category === "acessorios") return "Acessorios";
  if (category === "quimicos") return "Quimicos";
  return "Outros";
}

function buildEditedCatalogItemDescription(form: EditCatalogForm, category: string) {
  const dimensions = [
    form.width_cm.trim() ? `Largura: ${form.width_cm.trim()} cm` : "",
    form.height_cm.trim() ? `Altura: ${form.height_cm.trim()} cm` : "",
    form.length_cm.trim() ? `Comprimento: ${form.length_cm.trim()} cm` : "",
  ].filter(Boolean);

  const lines = [
    form.name.trim(),
    form.sku.trim() ? `SKU: ${form.sku.trim()}` : "",
    `Categoria: ${buildCategoryDescriptionLabel(category)}`,
    form.price.trim() ? `Preco: ${form.price.trim()}` : "",
    form.track_stock && form.stock_quantity.trim() ? `Estoque: ${form.stock_quantity.trim()}` : "",
    form.brand.trim() ? `Marca: ${form.brand.trim()}` : "",
    form.line.trim() ? `Linha/Modelo: ${form.line.trim()}` : "",
    form.unit_label.trim() ? `Unidade: ${form.unit_label.trim()}` : "",
    form.size_details.trim() ? `Tamanho/Variacao: ${form.size_details.trim()}` : "",
    ...dimensions,
    form.weight_kg.trim() ? `Peso: ${form.weight_kg.trim()} kg` : "",
    form.application.trim() ? `Aplicacao/Uso recomendado: ${form.application.trim()}` : "",
    form.technical_notes.trim() ? `Observacoes tecnicas: ${form.technical_notes.trim()}` : "",
  ]
    .map((value) => cleanLooseText(value))
    .filter(Boolean);

  return lines.join("\n").trim();
}

function buildFinalEditedCatalogItemDescription(args: {
  currentItem: CatalogItemRow;
  form: EditCatalogForm;
  category: string;
}) {
  const baseline = buildEditForm(args.currentItem);
  const descriptionEdited = Boolean(args.form.descriptionEdited);
  const structuredFieldsChanged = [
    args.form.name !== baseline.name,
    args.form.sku !== baseline.sku,
    args.form.price !== baseline.price,
    args.form.stock_quantity !== baseline.stock_quantity,
    args.form.is_active !== baseline.is_active,
    args.form.track_stock !== baseline.track_stock,
    args.form.brand !== baseline.brand,
    args.form.line !== baseline.line,
    args.form.unit_label !== baseline.unit_label,
    args.form.size_details !== baseline.size_details,
    args.form.width_cm !== baseline.width_cm,
    args.form.height_cm !== baseline.height_cm,
    args.form.length_cm !== baseline.length_cm,
    args.form.weight_kg !== baseline.weight_kg,
    args.form.application !== baseline.application,
    args.form.technical_notes !== baseline.technical_notes,
  ].some(Boolean);

  if (descriptionEdited) {
    return cleanLooseText(args.form.description);
  }

  if (structuredFieldsChanged) {
    return buildEditedCatalogItemDescription(args.form, args.category);
  }

  return cleanLooseText(args.form.description);
}

function buildEditForm(item: CatalogItemRow): EditCatalogForm {
  const metadata = item.metadata || {};
  return {
    name: item.name || "",
    sku: item.sku || "",
    description: item.description || "",
    descriptionEdited: false,
    price: toPriceInput(item.price_cents),
    is_active: item.is_active,
    track_stock: item.track_stock,
    stock_quantity: item.stock_quantity == null ? "" : String(item.stock_quantity),
    brand: cleanLooseText(metadata.brand),
    line: cleanLooseText(metadata.line || metadata.model),
    unit_label: cleanLooseText(metadata.unit_label),
    size_details: cleanLooseText(metadata.size_details || metadata.size || metadata.dimensions),
    width_cm: formatLooseNumber(metadata.width_cm),
    height_cm: formatLooseNumber(metadata.height_cm),
    length_cm: formatLooseNumber(metadata.length_cm),
    weight_kg: formatLooseNumber(metadata.weight_kg || metadata.weight),
    application: cleanLooseText(metadata.application || metadata.usage),
    technical_notes: cleanLooseText(metadata.technical_notes || metadata.notes || metadata.indication),
  };
}

function DetailChip({ value }: { value: string }) {
  return (
    <span data-catalog-chip={catalogChipTone(value)} className="inline-flex rounded-full bg-gray-100 px-2.5 py-1 text-xs font-semibold text-gray-700">
      {value}
    </span>
  );
}

function SectionCard({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="border-t border-gray-200 pt-4 first:border-t-0 first:pt-0">
      <h3 data-catalog-section-title="true" className="mb-3 text-sm font-bold text-zion-brand"><CatalogIcon kind={/foto/i.test(title) ? "photo" : /caracter/i.test(title) ? "ruler" : "info"} className="h-4 w-4" />{title}</h3>
      {children}
    </section>
  );
}

function SelectField({
  value,
  onChange,
  children,
}: {
  value: string;
  onChange: (event: ChangeEvent<HTMLSelectElement>) => void;
  children: React.ReactNode;
}) {
  return (
    <div className="relative min-w-[150px]">
      <select
        value={value}
        onChange={onChange}
        className="w-full appearance-none rounded-xl border border-zion-border bg-white py-2.5 pl-3 pr-10 text-base sm:text-sm font-medium text-gray-700 outline-none transition hover:border-gray-300 focus:border-gray-400"
      >
        {children}
      </select>
      <svg
        viewBox="0 0 20 20"
        className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="m6 8 4 4 4-4" />
      </svg>
    </div>
  );
}

function CharacteristicsTable({
  title,
  rows,
}: {
  title: string;
  rows: CharacteristicRow[];
}) {
  if (rows.length === 0) return null;

  return (
    <SectionCard title={title}>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {rows.map((row, index) => (
          <div data-catalog-characteristic="true"
            key={`${row.label}-${index}`}
            className="min-w-0 rounded-xl bg-gray-50 px-3 py-2.5"
          >
            <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-gray-500">
              {row.label}
            </div>
            <div className="mt-1 break-words text-sm font-medium text-gray-900">
              {row.value}
            </div>
          </div>
        ))}
      </div>
    </SectionCard>
  );
}

export default function CatalogCategoryPage() {
  const params = useParams<{ categoria?: string }>();
  const category = normalizeCategory(
    Array.isArray(params?.categoria) ? params?.categoria[0] : params?.categoria
  );

  const { organizationId, activeStoreId } = useStoreContext();

  const [items, setItems] = useState<CatalogItemRow[]>([]);
  const [photosByItemId, setPhotosByItemId] = useState<Record<string, CatalogItemPhotoRow[]>>({});
  const [photoUrlByPhotoId, setPhotoUrlByPhotoId] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [successText, setSuccessText] = useState<string | null>(null);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<EditCatalogForm | null>(null);
  const [savingItemId, setSavingItemId] = useState<string | null>(null);
  const [deletingItemId, setDeletingItemId] = useState<string | null>(null);
  const [deletingAllItems, setDeletingAllItems] = useState(false);
  const [deletingPhotoId, setDeletingPhotoId] = useState<string | null>(null);
  const [selectedCatalogFilesByItemId, setSelectedCatalogFilesByItemId] = useState<Record<string, File[]>>({});
  const [uploadingPhotosItemId, setUploadingPhotosItemId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [stockFilter, setStockFilter] = useState<"all" | "available" | "zero" | "unknown">("all");
  const [sortBy, setSortBy] = useState<"recent" | "name" | "price_asc" | "price_desc">("recent");
  const [currentPage, setCurrentPage] = useState(1);
  const [expandedItemId, setExpandedItemId] = useState<string | null>(null);
  const [selectedCatalogPhoto, setSelectedCatalogPhoto] = useState<{
    url: string;
    fileName: string;
    itemName: string;
  } | null>(null);

  const hasValidStoreContext = Boolean(organizationId && activeStoreId);
  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const advancedActionsRef = useRef<HTMLDetailsElement | null>(null);

  async function fetchData() {
    if (!organizationId || !activeStoreId) {
      setItems([]);
      setPhotosByItemId({});
      setPhotoUrlByPhotoId({});
      setLoading(false);
      return;
    }

    setLoading(true);
    setErrorText(null);

    try {
      const { data: rows, error } = await supabase
        .from("store_catalog_items")
        .select("*")
        .eq("organization_id", organizationId)
        .eq("store_id", activeStoreId)
        .order("created_at", { ascending: false });

      if (error) throw error;

      const filtered = ((rows || []) as CatalogItemRow[]).filter(
        (item) => normalizeCategory(item.metadata?.categoria) === category
      );

      setItems(filtered);

      if (filtered.length === 0) {
        setPhotosByItemId({});
        setPhotoUrlByPhotoId({});
        return;
      }

      const itemIds = filtered.map((item) => item.id);
      const photoRows: CatalogItemPhotoRow[] = [];
      for (const ids of chunkArray(itemIds, 200)) {
        if (ids.length === 0) continue;

        const { data: photoChunk, error: photosError } = await supabase
          .from("store_catalog_item_photos")
          .select("*")
          .in("catalog_item_id", ids)
          .order("sort_order", { ascending: true })
          .order("created_at", { ascending: true });

        if (photosError) throw photosError;
        photoRows.push(...((photoChunk || []) as CatalogItemPhotoRow[]));
      }

      const grouped: Record<string, CatalogItemPhotoRow[]> = {};
      for (const photo of photoRows) {
        if (!grouped[photo.catalog_item_id]) grouped[photo.catalog_item_id] = [];
        grouped[photo.catalog_item_id].push(photo);
      }

      setPhotosByItemId(grouped);

      const resolvedUrls = await Promise.all(
        photoRows.map(async (photo) => {
          const url = await getCatalogPhotoUrl(photo.storage_path);
          return [photo.id, url] as const;
        })
      );

      const nextPhotoUrlByPhotoId: Record<string, string> = {};
      for (const [photoId, url] of resolvedUrls) {
        if (url) {
          nextPhotoUrlByPhotoId[photoId] = url;
        }
      }
      setPhotoUrlByPhotoId(nextPhotoUrlByPhotoId);
    } catch (error: any) {
      setErrorText(error?.message ?? "Erro ao carregar itens do catálogo.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void fetchData();
  }, [organizationId, activeStoreId, category]);

  useEffect(() => {
    function closeAdvancedActionsOnOutsidePointer(event: MouseEvent | TouchEvent) {
      const details = advancedActionsRef.current;
      if (!details?.open) return;
      const target = event.target;
      if (target instanceof Node && !details.contains(target)) {
        details.removeAttribute("open");
      }
    }

    function closeAdvancedActionsOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        advancedActionsRef.current?.removeAttribute("open");
      }
    }

    document.addEventListener("mousedown", closeAdvancedActionsOnOutsidePointer);
    document.addEventListener("touchstart", closeAdvancedActionsOnOutsidePointer);
    document.addEventListener("keydown", closeAdvancedActionsOnEscape);

    return () => {
      document.removeEventListener("mousedown", closeAdvancedActionsOnOutsidePointer);
      document.removeEventListener("touchstart", closeAdvancedActionsOnOutsidePointer);
      document.removeEventListener("keydown", closeAdvancedActionsOnEscape);
    };
  }, []);

  function startEditing(item: CatalogItemRow) {
    setExpandedItemId(item.id);
    setEditingItemId(item.id);
    setEditForm(buildEditForm(item));
    setErrorText(null);
    setSuccessText(null);
  }

  function cancelEditing() {
    setEditingItemId(null);
    setEditForm(null);
  }

  function handleCatalogFilesChange(itemId: string, event: ChangeEvent<HTMLInputElement>) {
    const fileList = Array.from(event.target.files || []);
    const currentCount = (photosByItemId[itemId] || []).length;

    if (currentCount + fileList.length > MAX_CATALOG_PHOTOS) {
      setErrorText(`Esse item pode ter no máximo ${MAX_CATALOG_PHOTOS} fotos no total.`);
      event.target.value = "";
      return;
    }

    const oversized = fileList.find((file) => file.size > MAX_FILE_SIZE_BYTES);
    if (oversized) {
      setErrorText(`A imagem "${oversized.name}" ultrapassa o limite de 50 MB.`);
      event.target.value = "";
      return;
    }

    const invalidType = fileList.find((file) => !file.type.startsWith("image/"));
    if (invalidType) {
      setErrorText(`O arquivo "${invalidType.name}" não é uma imagem válida.`);
      event.target.value = "";
      return;
    }

    setErrorText(null);
    setSelectedCatalogFilesByItemId((prev) => ({ ...prev, [itemId]: fileList }));
  }

  async function uploadCatalogFiles(itemId: string, files: File[]) {
    if (!organizationId || !activeStoreId) throw new Error("Loja ativa não encontrada.");

    const existingPhotos = photosByItemId[itemId] || [];
    let nextSortOrder = existingPhotos.length;

    for (const file of files) {
      const extension = file.name.split(".").pop() || "jpg";
      const safeFileName = `${crypto.randomUUID()}.${extension}`;
      const storagePath = `${organizationId}/${activeStoreId}/${itemId}/${safeFileName}`;

      const { error: uploadError } = await supabase.storage
        .from(STORAGE_BUCKET)
        .upload(storagePath, file, {
          cacheControl: "3600",
          upsert: false,
        });

      if (uploadError) throw uploadError;

      const { error: metadataError } = await supabase.from("store_catalog_item_photos").insert({
        catalog_item_id: itemId,
        storage_path: storagePath,
        file_name: file.name,
        file_size_bytes: file.size,
        sort_order: nextSortOrder,
      });

      if (metadataError) throw metadataError;
      nextSortOrder += 1;
    }
  }

  async function handleUploadNewPhotos(itemId: string) {
    const files = selectedCatalogFilesByItemId[itemId] || [];
    if (files.length === 0) {
      setErrorText("Selecione uma ou mais fotos para adicionar.");
      return;
    }

    setErrorText(null);
    setSuccessText(null);
    setUploadingPhotosItemId(itemId);

    try {
      await uploadCatalogFiles(itemId, files);
      setSelectedCatalogFilesByItemId((prev) => ({ ...prev, [itemId]: [] }));
      const input = fileInputRefs.current[itemId];
      if (input) input.value = "";
      setSuccessText("Fotos adicionadas com sucesso.");
      await fetchData();
    } catch (error: any) {
      setErrorText(error?.message ?? "Erro ao adicionar fotos do item.");
    } finally {
      setUploadingPhotosItemId(null);
    }
  }

  async function handleDeletePhoto(photo: CatalogItemPhotoRow) {
    setErrorText(null);
    setSuccessText(null);
    setDeletingPhotoId(photo.id);

    try {
      const { error: storageError } = await supabase.storage
        .from(STORAGE_BUCKET)
        .remove([photo.storage_path]);
      if (storageError) throw storageError;

      const { error: dbError } = await supabase
        .from("store_catalog_item_photos")
        .delete()
        .eq("id", photo.id);

      if (dbError) throw dbError;

      setSuccessText("Foto excluída com sucesso.");
      await fetchData();
    } catch (error: any) {
      setErrorText(error?.message ?? "Erro ao excluir foto.");
    } finally {
      setDeletingPhotoId(null);
    }
  }

  async function handleSaveItem(itemId: string) {
    if (!editForm || !organizationId || !activeStoreId) return;

    setSavingItemId(itemId);
    setErrorText(null);
    setSuccessText(null);

    try {
      const currentItem = items.find((item) => item.id === itemId);
      if (!currentItem) throw new Error("Não foi possível localizar o item para salvar.");

      const itemName = editForm.name.trim();
      if (!itemName) {
        throw new Error("Preencha o nome do item antes de salvar.");
      }

      const stockState = resolveManualStockState({
        rawQuantity: editForm.stock_quantity,
        trackStock: editForm.track_stock,
      });

      const priceCents = priceInputToCents(editForm.price);
      if (editForm.price.trim() && !Number.isFinite(priceCents)) {
        throw new Error("Preencha um preço numérico válido.");
      }
      if (priceCents !== null && priceCents < 0) {
        throw new Error("O preço não pode ser negativo.");
      }

      const widthCm = parseLooseNumber(editForm.width_cm);
      const heightCm = parseLooseNumber(editForm.height_cm);
      const lengthCm = parseLooseNumber(editForm.length_cm);
      const weightKg = parseLooseNumber(editForm.weight_kg);

      if (editForm.width_cm.trim() && (!Number.isFinite(widthCm) || widthCm === null || widthCm <= 0)) {
        throw new Error("A largura deve ser maior que zero.");
      }
      if (editForm.height_cm.trim() && (!Number.isFinite(heightCm) || heightCm === null || heightCm <= 0)) {
        throw new Error("A altura deve ser maior que zero.");
      }
      if (editForm.length_cm.trim() && (!Number.isFinite(lengthCm) || lengthCm === null || lengthCm <= 0)) {
        throw new Error("O comprimento deve ser maior que zero.");
      }
      if (editForm.weight_kg.trim() && (!Number.isFinite(weightKg) || weightKg === null || weightKg <= 0)) {
        throw new Error("O peso deve ser maior que zero.");
      }

      const finalDescription = buildFinalEditedCatalogItemDescription({
        currentItem,
        form: editForm,
        category,
      });

      const nextMetadata = {
        ...(currentItem.metadata || {}),
        categoria: normalizeCategory(currentItem.metadata?.categoria || category),
        sku: editForm.sku.trim() || null,
        clean_description: finalDescription || null,
        description: finalDescription || null,
        descricao: finalDescription || null,
        brand: editForm.brand.trim() || null,
        line: editForm.line.trim() || null,
        model: editForm.line.trim() || null,
        unit_label: editForm.unit_label.trim() || null,
        size_details: editForm.size_details.trim() || null,
        size: editForm.size_details.trim() || null,
        dimensions: editForm.size_details.trim() || null,
        width_cm: widthCm,
        height_cm: heightCm,
        length_cm: lengthCm,
        weight_kg: weightKg,
        weight: editForm.weight_kg.trim() || null,
        application: editForm.application.trim() || null,
        usage: editForm.application.trim() || null,
        technical_notes: editForm.technical_notes.trim() || null,
        notes: editForm.technical_notes.trim() || null,
      };

      const payload = {
        name: itemName,
        sku: editForm.sku.trim() || null,
        description: finalDescription || null,
        price_cents: priceCents,
        is_active: editForm.is_active,
        price_status: resolveManualPriceStatusFromCents(priceCents),
        stock_status: stockState.stockStatus,
        track_stock: editForm.track_stock,
        stock_quantity: stockState.stockQuantity,
        metadata: nextMetadata,
      };

      const { error: updateError } = await supabase
        .from("store_catalog_items")
        .update(payload)
        .eq("id", itemId)
        .eq("organization_id", organizationId)
        .eq("store_id", activeStoreId);

      if (updateError) throw updateError;

      const { data: refreshedItem, error: refreshedError } = await supabase
        .from("store_catalog_items")
        .select("*")
        .eq("id", itemId)
        .eq("organization_id", organizationId)
        .eq("store_id", activeStoreId)
        .maybeSingle();

      if (refreshedError) throw refreshedError;
      if (!refreshedItem) {
        throw new Error("O item foi salvo, mas não pôde ser recarregado. Verifique as permissões de leitura dessa tabela.");
      }

      const pendingFiles = selectedCatalogFilesByItemId[itemId] || [];
      if (pendingFiles.length > 0) {
        await uploadCatalogFiles(itemId, pendingFiles);
        setSelectedCatalogFilesByItemId((prev) => ({ ...prev, [itemId]: [] }));
        const input = fileInputRefs.current[itemId];
        if (input) input.value = "";
      }

      setItems((prev) =>
        prev.map((item) => (item.id === itemId ? (refreshedItem as CatalogItemRow) : item))
      );

      setSuccessText("Item salvo com sucesso.");
      setEditingItemId(null);
      setEditForm(null);
      await fetchData();
    } catch (error: any) {
      setErrorText(error?.message ?? "Erro ao salvar item.");
    } finally {
      setSavingItemId(null);
    }
  }

async function handleDeleteItem(itemId: string) {
    if (!organizationId || !activeStoreId) return;

    const confirmed = window.confirm(
      "Tem certeza que deseja excluir este item? Essa ação também apaga as fotos dele."
    );
    if (!confirmed) return;

    setDeletingItemId(itemId);
    setErrorText(null);
    setSuccessText(null);

    try {
      const itemPhotos = photosByItemId[itemId] || [];
      const storagePaths = itemPhotos.map((photo) => photo.storage_path).filter(Boolean);

      if (storagePaths.length > 0) {
        const { error: storageError } = await supabase.storage
          .from(STORAGE_BUCKET)
          .remove(storagePaths);
        if (storageError) throw storageError;
      }

      if (itemPhotos.length > 0) {
        const { error: photoDeleteError } = await supabase
          .from("store_catalog_item_photos")
          .delete()
          .eq("catalog_item_id", itemId);

        if (photoDeleteError) throw photoDeleteError;
      }

      const { error: itemDeleteError } = await supabase
        .from("store_catalog_items")
        .delete()
        .eq("id", itemId)
        .eq("organization_id", organizationId)
        .eq("store_id", activeStoreId);

      if (itemDeleteError) throw itemDeleteError;

      setSuccessText("Item excluído com sucesso.");
      setItems((prev) => prev.filter((item) => item.id !== itemId));
      setPhotosByItemId((prev) => {
        const next = { ...prev };
        delete next[itemId];
        return next;
      });

      if (editingItemId === itemId) {
        setEditingItemId(null);
        setEditForm(null);
      }
    } catch (error: any) {
      setErrorText(error?.message ?? "Erro ao excluir item.");
    } finally {
      setDeletingItemId(null);
    }
  }

  async function handleDeleteAllItemsInCategory() {
    if (!organizationId || !activeStoreId) {
      setErrorText("Nenhuma loja ativa foi encontrada para apagar os itens.");
      setSuccessText(null);
      return;
    }

    if (deletingAllItems) return;

    const sectionName =
      category === "quimicos"
        ? "produtos químicos"
        : category === "acessorios"
          ? "acessórios"
          : "itens de outros";
    const confirmed = window.confirm(
      `Você está prestes a apagar todos os ${sectionName} cadastrados nesta loja. Essa ação não apaga outras categorias.\nItens que serão apagados: ${items.length}. Deseja continuar?`
    );
    if (!confirmed) return;

    setDeletingAllItems(true);
    setErrorText(null);
    setSuccessText(null);

    try {
      const { data: catalogRows, error: catalogError } = await supabase
        .from("store_catalog_items")
        .select("id, metadata")
        .eq("organization_id", organizationId)
        .eq("store_id", activeStoreId);

      if (catalogError) throw catalogError;

      const itemIds = ((catalogRows || []) as Array<{ id: string; metadata: CatalogItemMetadata | null }>)
        .filter((item) => normalizeCategory(item.metadata?.categoria) === category)
        .map((item) => item.id);

      if (itemIds.length === 0) {
        setSuccessText(`Não havia itens de ${pageTitle.toLowerCase()} para apagar nesta loja.`);
        await fetchData();
        return;
      }

      const photoRows: CatalogItemPhotoRow[] = [];
      for (const ids of chunkArray(itemIds, 200)) {
        const { data: photoChunk, error: photosError } = await supabase
          .from("store_catalog_item_photos")
          .select("*")
          .in("catalog_item_id", ids);

        if (photosError) throw photosError;
        photoRows.push(...((photoChunk || []) as CatalogItemPhotoRow[]));
      }

      const storagePaths = photoRows.map((photo) => photo.storage_path).filter(Boolean);
      for (const paths of chunkArray(storagePaths, 100)) {
        const { error: storageError } = await supabase.storage
          .from(STORAGE_BUCKET)
          .remove(paths);

        if (storageError) throw storageError;
      }

      for (const ids of chunkArray(itemIds, 200)) {
        const { error: photoDeleteError } = await supabase
          .from("store_catalog_item_photos")
          .delete()
          .in("catalog_item_id", ids);

        if (photoDeleteError) throw photoDeleteError;
      }

      for (const ids of chunkArray(itemIds, 200)) {
        const { error: itemDeleteError } = await supabase
          .from("store_catalog_items")
          .delete()
          .eq("organization_id", organizationId)
          .eq("store_id", activeStoreId)
          .in("id", ids);

        if (itemDeleteError) throw itemDeleteError;
      }

      setSuccessText(`${itemIds.length} item(ns) de ${pageTitle.toLowerCase()} apagado(s) com sucesso.`);
      setEditingItemId(null);
      setEditForm(null);
      setSelectedCatalogFilesByItemId({});
      await fetchData();
    } catch (error: any) {
      setErrorText(error?.message ?? `Erro ao apagar os itens de ${pageTitle.toLowerCase()}.`);
    } finally {
      setDeletingAllItems(false);
    }
  }

  const pageTitle = useMemo(() => categoryLabel(category), [category]);

  const filteredItems = useMemo(() => {
    const safeSearch = searchTerm
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .trim();

    const next = items.filter((item) => {
      if (safeSearch) {
        const haystack = [
          item.name,
          item.sku || "",
          item.metadata?.brand || "",
          item.metadata?.line || "",
          item.metadata?.model || "",
        ]
          .join(" ")
          .toLowerCase()
          .normalize("NFD")
          .replace(/[̀-ͯ]/g, "");

        if (!haystack.includes(safeSearch)) return false;
      }

      if (statusFilter === "active" && !item.is_active) return false;
      if (statusFilter === "inactive" && item.is_active) return false;

      const stockStatus = String(item.stock_status || "").trim().toLowerCase();
      if (stockFilter === "available" && stockStatus !== "available") return false;
      if (stockFilter === "zero" && stockStatus !== "zero") return false;
      if (
        stockFilter === "unknown" &&
        stockStatus !== "unknown" &&
        stockStatus !== "not_tracked"
      ) {
        return false;
      }

      return true;
    });

    if (sortBy === "name") {
      return [...next].sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
    }

    if (sortBy === "price_asc" || sortBy === "price_desc") {
      return [...next].sort((a, b) => {
        const aPrice =
          typeof a.price_cents === "number" ? a.price_cents : Number.POSITIVE_INFINITY;
        const bPrice =
          typeof b.price_cents === "number" ? b.price_cents : Number.POSITIVE_INFINITY;
        return sortBy === "price_asc" ? aPrice - bPrice : bPrice - aPrice;
      });
    }

    return next;
  }, [items, searchTerm, statusFilter, stockFilter, sortBy]);

  const pageSize = 20;
  const totalPages = Math.max(1, Math.ceil(filteredItems.length / pageSize));
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const visibleItems = filteredItems.slice(
    (safeCurrentPage - 1) * pageSize,
    safeCurrentPage * pageSize
  );

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, statusFilter, stockFilter, sortBy]);

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  return (
    <div data-zion-catalog-page="true" className="space-y-4">
<CatalogVisualStyles />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 data-catalog-title="true" className="text-2xl font-bold tracking-[-0.02em] text-zion-brand"><CatalogIcon kind={catalogCategoryIcon(pageTitle)} />
            {pageTitle}
          </h1>
          <span className="rounded-full bg-gray-200 px-2.5 py-1 text-xs font-bold text-gray-700">
            {items.length} itens
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <details ref={advancedActionsRef} className="relative">
            <summary
              className="flex h-10 w-10 cursor-pointer list-none items-center justify-center rounded-xl border border-red-200 bg-red-50 text-red-600 transition hover:bg-red-100"
              title="Apagar opções"
            >
              <svg
                viewBox="0 0 24 24"
                className="h-5 w-5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M3 6h18" />
                <path d="M8 6V4h8v2" />
                <path d="M19 6l-1 14H6L5 6" />
                <path d="M10 11v6" />
                <path d="M14 11v6" />
              </svg>
              <span className="sr-only">Abrir ações de apagar</span>
            </summary>
            <div className="absolute right-0 z-20 mt-2 w-72 rounded-xl border border-zion-border bg-white p-2 shadow-xl">
              <button
                type="button"
                onClick={() => void handleDeleteAllItemsInCategory()}
                disabled={!hasValidStoreContext || deletingAllItems || items.length === 0}
                className="w-full rounded-lg px-3 py-2 text-left text-sm font-semibold text-red-700 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {deletingAllItems
                  ? "Apagando itens..."
                  : category === "quimicos"
                    ? "Apagar todos os produtos químicos"
                    : category === "acessorios"
                      ? "Apagar todos os acessórios"
                      : "Apagar todos os itens de outros"}
              </button>
              <p className="px-3 pb-1 pt-2 text-xs leading-5 text-gray-500">
                Use apenas quando quiser remover toda esta categoria da loja.
              </p>
            </div>
          </details>

          <Link
            href="/configuracoes"
            className="rounded-xl border border-zion-border bg-white px-3 py-2 text-sm font-semibold text-gray-900 transition hover:bg-zion-selected/40"
          >
            Voltar para configurações
          </Link>
        </div>
      </div>
      <div data-catalog-filters="true" className="rounded-2xl border border-zion-border bg-white p-3">
        <div className="flex flex-col gap-2 xl:flex-row xl:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-zion-border bg-gray-50 px-3 py-2.5">
            <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-gray-500" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="11" cy="11" r="7"></circle>
              <path d="m20 20-3.5-3.5"></path>
            </svg>
            <input
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
              placeholder={`Buscar em ${pageTitle.toLowerCase()} por nome, SKU, marca ou modelo...`}
              className="w-full bg-transparent text-base sm:text-sm text-gray-900 outline-none placeholder:text-gray-400"
            />
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 xl:flex">
            <SelectField
              value={statusFilter}
              onChange={(event) =>
                setStatusFilter(event.target.value as "all" | "active" | "inactive")
              }
            >
              <option value="all">Todos os status</option>
              <option value="active">Ativos</option>
              <option value="inactive">Inativos</option>
            </SelectField>

            <SelectField
              value={stockFilter}
              onChange={(event) =>
                setStockFilter(event.target.value as "all" | "available" | "zero" | "unknown")
              }
            >
              <option value="all">Todo estoque</option>
              <option value="available">Com estoque</option>
              <option value="zero">Estoque zerado</option>
              <option value="unknown">Não informado</option>
            </SelectField>

            <SelectField
              value={sortBy}
              onChange={(event) =>
                setSortBy(
                  event.target.value as "recent" | "name" | "price_asc" | "price_desc"
                )
              }
            >
              <option value="recent">Mais recentes</option>
              <option value="name">Nome A–Z</option>
              <option value="price_asc">Menor preço</option>
              <option value="price_desc">Maior preço</option>
            </SelectField>
          </div>
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-gray-500">
          <span>{filteredItems.length} item(ns) encontrado(s)</span>
          {(searchTerm.trim() || statusFilter !== "all" || stockFilter !== "all") ? (
            <button
              type="button"
              onClick={() => {
                setSearchTerm("");
                setStatusFilter("all");
                setStockFilter("all");
              }}
              className="font-semibold text-gray-700 hover:text-black"
            >
              Limpar filtros
            </button>
          ) : null}
        </div>
      </div>

      {errorText ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
          {errorText}
        </div>
      ) : null}

      {successText ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-700">
          {successText}
        </div>
      ) : null}

      {!hasValidStoreContext ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-sm text-amber-900">
          Nenhuma loja ativa encontrada.
        </div>
      ) : loading ? (
        <div className="rounded-xl border border-zion-border bg-white px-4 py-4 text-sm text-gray-600">
          Carregando itens...
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-zion-border bg-white px-4 py-4 text-sm text-gray-600">
          Nenhum item cadastrado nesta categoria.
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-xl border border-zion-border bg-white px-4 py-4 text-sm text-gray-600">
          Nenhum item encontrado para a busca "{searchTerm}".
        </div>
      ) : (
        <div data-catalog-list="true" className="overflow-hidden rounded-2xl border border-zion-border bg-white">
          <div data-catalog-table-head="true" className="hidden grid-cols-[minmax(280px,1.5fr)_minmax(170px,0.75fr)_minmax(120px,0.55fr)_minmax(210px,0.9fr)_96px] items-center gap-4 border-b border-gray-200 bg-gray-50 px-4 py-2.5 text-[11px] font-bold uppercase tracking-[0.08em] text-gray-500 lg:grid">
            <div>Produto</div>
            <div>Identificação</div>
            <div>Preço</div>
            <div>Situação</div>
            <div className="text-right">Ações</div>
          </div>

          <div className="divide-y divide-gray-200">
          {visibleItems.map((item) => {
            const itemPhotos = photosByItemId[item.id] || [];
            const primaryItemPhoto = itemPhotos[0] || null;
            const primaryItemPhotoUrl = primaryItemPhoto
              ? photoUrlByPhotoId[primaryItemPhoto.id] || ""
              : "";
            const isEditing = editingItemId === item.id;
            const isExpanded = expandedItemId === item.id;
            const characteristics = buildCatalogCharacteristics(item, category);
            const priceLabel = getCatalogPriceSemantics({
              priceStatus: item.price_status,
              priceCents: item.price_cents,
            }).label;
            const stockLabel = getCatalogStockSemantics({
              stockStatus: item.stock_status,
              stockQuantity: item.stock_quantity,
              trackStock: item.track_stock,
            }).label;
            const complementaryDescription = buildComplementaryDescription(
              item,
              characteristics
            );

            return (
              <section key={item.id} className={isExpanded || isEditing ? "bg-gray-50/40" : "bg-white"}>
                <div data-catalog-table-row="true" className="grid gap-3 px-4 py-3.5 transition hover:bg-gray-50 lg:grid-cols-[minmax(280px,1.5fr)_minmax(170px,0.75fr)_minmax(120px,0.55fr)_minmax(210px,0.9fr)_96px] lg:items-center lg:gap-4">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedItemId((current) => (current === item.id ? null : item.id))
                    }
                    disabled={isEditing}
                    className="flex min-w-0 items-center gap-3 text-left disabled:cursor-default"
                    aria-expanded={isExpanded}
                  >
                    <div className="flex h-14 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-gray-100 text-[11px] font-semibold text-gray-400">
                      {primaryItemPhotoUrl ? (
                        <img
                          src={primaryItemPhotoUrl}
                          alt={primaryItemPhoto?.file_name || item.name}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <span>Sem foto</span>
                      )}
                    </div>

                    <div className="min-w-0">
                      <div className="truncate text-base font-bold text-gray-950">
                        {item.name}
                      </div>
                      <div className="mt-1 truncate text-sm text-gray-500">
                        {cleanLooseText(item.metadata?.brand) || "Sem marca"}
                      </div>
                    </div>
                  </button>

                  <div className="pl-0 sm:pl-[76px] text-sm text-gray-700 lg:pl-0">
                    <div className="font-medium text-gray-800">
                      {item.sku ? `SKU: ${item.sku}` : "Sem SKU"}
                    </div>
                    <div className="mt-1 truncate text-xs text-gray-500">
                      {cleanLooseText(item.metadata?.line || item.metadata?.model) || "Sem linha/modelo"}
                    </div>
                  </div>

                  <div data-catalog-price="true" className="pl-0 sm:pl-[76px] text-sm font-bold text-gray-950 lg:pl-0">
                    {priceLabel}
                  </div>

                  <div className="flex flex-wrap gap-1.5 pl-0 sm:pl-[76px] lg:pl-0">
                    <DetailChip value={item.is_active ? "Ativo" : "Inativo"} />
                    <DetailChip value={stockLabel} />
                  </div>

                  <div className="flex items-center justify-end gap-1.5 pl-0 sm:pl-[76px] lg:pl-0">
                    <button data-catalog-edit="true"
                      type="button"
                      onClick={() => startEditing(item)}
                      className="rounded-lg border border-zion-border bg-white px-2.5 py-2 text-xs font-semibold text-gray-800 transition hover:bg-zion-selected/40"
                    ><CatalogIcon kind="edit" className="h-3.5 w-3.5" />
                      Editar
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setExpandedItemId((current) => (current === item.id ? null : item.id))
                      }
                      disabled={isEditing}
                      className="flex h-11 sm:h-9 w-11 sm:w-9 items-center justify-center rounded-lg border border-zion-border bg-white text-gray-600 transition hover:bg-zion-selected/40 disabled:cursor-default disabled:opacity-50"
                      aria-label={isExpanded ? "Ocultar detalhes" : "Ver detalhes"}
                      title={isExpanded ? "Ocultar detalhes" : "Ver detalhes"}
                    >
                      <svg
                        viewBox="0 0 24 24"
                        className={`h-4 w-4 transition-transform ${isExpanded ? "rotate-180" : ""}`}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                      >
                        <path d="m6 9 6 6 6-6" />
                      </svg>
                    </button>
                  </div>
                </div>

                {isExpanded || isEditing ? (
                  ((isEditing || !editingItemId) ? (<CatalogDrawer title={String(item.name ?? "")} category={pageTitle} editing={isEditing} onDismiss={() => setExpandedItemId(null)} editAction={<button data-catalog-edit="true"
                      type="button"
                      onClick={() => startEditing(item)}
                      className="rounded-lg border border-zion-border bg-white px-2.5 py-2 text-xs font-semibold text-gray-800 transition hover:bg-zion-selected/40"
                    ><CatalogIcon kind="edit" className="h-3.5 w-3.5" />
                      Editar
                    </button>} summary={<div className="flex min-w-0 flex-1 flex-wrap items-center gap-3"><div data-catalog-price="true" className="pl-0 sm:pl-[76px] text-sm font-bold text-gray-950 lg:pl-0">
                    {priceLabel}
                  </div><div className="flex flex-wrap gap-1.5 pl-0 sm:pl-[76px] lg:pl-0">
                    <DetailChip value={item.is_active ? "Ativo" : "Inativo"} />
                    <DetailChip value={stockLabel} />
                  </div></div>} notice={<div data-catalog-notices="true">{errorText ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
          {errorText}
        </div>
      ) : null}{successText ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-700">
          {successText}
        </div>
      ) : null}</div>}><div data-catalog-detail-body="true" className="space-y-5 border-t border-gray-200 bg-white px-4 py-5 sm:px-5">
                  {isEditing && editForm ? (
                    <div data-catalog-edit-form="true" className="rounded-2xl bg-gray-50 p-4">
                      <div className="mb-4">
                        <div className="text-sm font-bold text-gray-950">Editar item</div>
                        <div className="mt-1 text-xs text-gray-500">Atualize somente os dados que precisam mudar.</div>
                      </div>
                      <div className="grid gap-3 lg:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-gray-500">
                            Nome
                          </label>
                          <input
                            value={editForm.name}
                            onChange={(event) =>
                              setEditForm((current) =>
                                current ? { ...current, name: event.target.value } : current
                              )
                            }
                            className="w-full rounded-xl border border-zion-border bg-white px-3 py-2 text-base sm:text-sm outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15"
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-gray-500">
                            SKU
                          </label>
                          <input
                            value={editForm.sku}
                            onChange={(event) =>
                              setEditForm((current) =>
                                current ? { ...current, sku: event.target.value } : current
                              )
                            }
                            className="w-full rounded-xl border border-zion-border bg-white px-3 py-2 text-base sm:text-sm outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15"
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-gray-500">
                            Marca
                          </label>
                          <input
                            value={editForm.brand}
                            onChange={(event) =>
                              setEditForm((current) =>
                                current ? { ...current, brand: event.target.value } : current
                              )
                            }
                            className="w-full rounded-xl border border-zion-border bg-white px-3 py-2 text-base sm:text-sm outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15"
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-gray-500">
                            Linha / modelo
                          </label>
                          <input
                            value={editForm.line}
                            onChange={(event) =>
                              setEditForm((current) =>
                                current ? { ...current, line: event.target.value } : current
                              )
                            }
                            className="w-full rounded-xl border border-zion-border bg-white px-3 py-2 text-base sm:text-sm outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15"
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-gray-500">
                            Unidade
                          </label>
                          <input
                            value={editForm.unit_label}
                            onChange={(event) =>
                              setEditForm((current) =>
                                current ? { ...current, unit_label: event.target.value } : current
                              )
                            }
                            className="w-full rounded-xl border border-zion-border bg-white px-3 py-2 text-base sm:text-sm outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15"
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-gray-500">
                            Tamanho / variação
                          </label>
                          <input
                            value={editForm.size_details}
                            onChange={(event) =>
                              setEditForm((current) =>
                                current ? { ...current, size_details: event.target.value } : current
                              )
                            }
                            className="w-full rounded-xl border border-zion-border bg-white px-3 py-2 text-base sm:text-sm outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15"
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-gray-500">
                            Largura (cm)
                          </label>
                          <input
                            value={editForm.width_cm}
                            onChange={(event) =>
                              setEditForm((current) =>
                                current ? { ...current, width_cm: event.target.value } : current
                              )
                            }
                            className="w-full rounded-xl border border-zion-border bg-white px-3 py-2 text-base sm:text-sm outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15"
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-gray-500">
                            Altura (cm)
                          </label>
                          <input
                            value={editForm.height_cm}
                            onChange={(event) =>
                              setEditForm((current) =>
                                current ? { ...current, height_cm: event.target.value } : current
                              )
                            }
                            className="w-full rounded-xl border border-zion-border bg-white px-3 py-2 text-base sm:text-sm outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15"
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-gray-500">
                            Comprimento (cm)
                          </label>
                          <input
                            value={editForm.length_cm}
                            onChange={(event) =>
                              setEditForm((current) =>
                                current ? { ...current, length_cm: event.target.value } : current
                              )
                            }
                            className="w-full rounded-xl border border-zion-border bg-white px-3 py-2 text-base sm:text-sm outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15"
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-gray-500">
                            Peso (kg)
                          </label>
                          <input
                            value={editForm.weight_kg}
                            onChange={(event) =>
                              setEditForm((current) =>
                                current ? { ...current, weight_kg: event.target.value } : current
                              )
                            }
                            className="w-full rounded-xl border border-zion-border bg-white px-3 py-2 text-base sm:text-sm outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15"
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-gray-500">
                            Preço
                          </label>
                          <input
                            value={editForm.price}
                            onChange={(event) =>
                              setEditForm((current) =>
                                current ? { ...current, price: event.target.value } : current
                              )
                            }
                            className="w-full rounded-xl border border-zion-border bg-white px-3 py-2 text-base sm:text-sm outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15"
                            placeholder="129,90"
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-gray-500">
                            Quantidade em estoque
                          </label>
                          <input
                            value={editForm.stock_quantity}
                            onChange={(event) =>
                              setEditForm((current) =>
                                current
                                  ? { ...current, stock_quantity: event.target.value }
                                  : current
                              )
                            }
                            className="w-full rounded-xl border border-zion-border bg-white px-3 py-2 text-base sm:text-sm outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15"
                            placeholder="Ex.: 0"
                          />
                        </div>

                        <div className="flex flex-wrap items-center gap-4 pt-6 text-sm text-gray-800 lg:col-span-2">
                          <label className="inline-flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={editForm.is_active}
                              onChange={(event) =>
                                setEditForm((current) =>
                                  current
                                    ? { ...current, is_active: event.target.checked }
                                    : current
                                )
                              }
                            />
                            Item ativo
                          </label>

                          <label className="inline-flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={editForm.track_stock}
                              onChange={(event) =>
                                setEditForm((current) =>
                                  current
                                    ? { ...current, track_stock: event.target.checked }
                                    : current
                                )
                              }
                            />
                            Controlar estoque
                          </label>
                        </div>

                        <div className="lg:col-span-2">
                          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-gray-500">
                            Aplicação / uso recomendado
                          </label>
                          <textarea
                            value={editForm.application}
                            onChange={(event) =>
                              setEditForm((current) =>
                                current
                                  ? { ...current, application: event.target.value }
                                  : current
                              )
                            }
                            rows={3}
                            className="w-full rounded-xl border border-zion-border bg-white px-3 py-2 text-base sm:text-sm outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15"
                          />
                        </div>

                        <div className="lg:col-span-2">
                          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-gray-500">
                            Observações técnicas
                          </label>
                          <textarea
                            value={editForm.technical_notes}
                            onChange={(event) =>
                              setEditForm((current) =>
                                current
                                  ? { ...current, technical_notes: event.target.value }
                                  : current
                              )
                            }
                            rows={3}
                            className="w-full rounded-xl border border-zion-border bg-white px-3 py-2 text-base sm:text-sm outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15"
                          />
                        </div>

                        <div className="lg:col-span-2">
                          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-gray-500">
                            Descrição
                          </label>
                          <textarea
                            value={editForm.description}
                            onChange={(event) =>
                              setEditForm((current) =>
                                current
                                  ? {
                                      ...current,
                                      description: event.target.value,
                                      descriptionEdited: true,
                                    }
                                  : current
                              )
                            }
                            rows={5}
                            className="w-full rounded-xl border border-zion-border bg-white px-3 py-2 text-base sm:text-sm outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15"
                          />
                        </div>
                      </div>

                      <div data-catalog-form-actions="true" className="mt-3 flex flex-wrap gap-2">
                        <button data-catalog-primary="true"
                          type="button"
                          onClick={() => void handleSaveItem(item.id)}
                          disabled={savingItemId === item.id}
                          className="rounded-xl bg-[linear-gradient(90deg,#061632_0%,#0B315D_50%,#174C85_100%)] px-3 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50 shadow-sm focus-visible:ring-2 focus-visible:ring-zion-accent"
                        >
                          {savingItemId === item.id ? "Salvando..." : "Salvar"}
                        </button>

                        <button
                          type="button"
                          onClick={cancelEditing}
                          className="rounded-xl border border-zion-border bg-white px-3 py-2 text-sm font-semibold text-gray-900"
                        >
                          Cancelar
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleDeleteItem(item.id)}
                          disabled={deletingItemId === item.id}
                          className="rounded-xl bg-red-600 px-3 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {deletingItemId === item.id ? "Excluindo..." : "Excluir"}
                        </button>
                      </div>
                    </div>
                  ) : null}

                  {!isEditing ? (
                    <>
                      <CharacteristicsTable
                        title={category === "quimicos" ? "Características do produto" : "Características do item"}
                        rows={characteristics}
                      />

                      {complementaryDescription ? (
                        <SectionCard title="Descrição complementar">
                          <div className="whitespace-pre-wrap text-sm leading-6 text-gray-800">
                            {complementaryDescription}
                          </div>
                        </SectionCard>
                      ) : null}
                    </>
                  ) : null}

                  <SectionCard title="Fotos do item">
                    {isEditing ? (
                      <div className="space-y-3">
                        <div className="rounded-xl border border-zion-border bg-gray-50 p-3">
                          <input
                            ref={(element) => {
                              fileInputRefs.current[item.id] = element;
                            }}
                            type="file"
                            multiple
                            accept="image/*"
                            onChange={(event) => handleCatalogFilesChange(item.id, event)}
                            className="block w-full rounded-lg border border-zion-border bg-white px-3 py-2 text-sm text-gray-700 outline-none file:mr-3 file:rounded-lg file:border-0 file:bg-[linear-gradient(90deg,#061632_0%,#0B315D_50%,#174C85_100%)] file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-white focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15"
                          />
                          <p className="mt-2 text-xs text-gray-500">
                            Até {MAX_CATALOG_PHOTOS} imagens, máximo de 50 MB por arquivo.
                          </p>
                        </div>

                        {(selectedCatalogFilesByItemId[item.id] || []).length > 0 ? (
                          <div className="rounded-xl border border-zion-border bg-gray-50 px-3 py-2 text-sm text-gray-700">
                            {(selectedCatalogFilesByItemId[item.id] || []).map((file) => (
                              <div
                                key={`${file.name}-${file.size}`}
                                className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 py-2 last:border-b-0"
                              >
                                <span className="truncate font-medium text-gray-900">
                                  {file.name}
                                </span>
                                <span className="text-xs text-gray-500">
                                  {formatFileSize(file.size)}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : null}

                        <button data-catalog-primary="true"
                          type="button"
                          onClick={() => void handleUploadNewPhotos(item.id)}
                          disabled={uploadingPhotosItemId === item.id}
                          className="rounded-xl bg-[linear-gradient(90deg,#061632_0%,#0B315D_50%,#174C85_100%)] px-3 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50 shadow-sm focus-visible:ring-2 focus-visible:ring-zion-accent"
                        >
                          {uploadingPhotosItemId === item.id
                            ? "Adicionando fotos..."
                            : "Adicionar fotos"}
                        </button>

                        {itemPhotos.length === 0 ? (
                          <div className="rounded-xl border border-zion-border bg-gray-50 px-3 py-4 text-sm text-gray-600">
                            Nenhuma foto cadastrada para este item.
                          </div>
                        ) : (
                          <div data-catalog-photo-grid="true" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                            {itemPhotos.map((photo) => {
                              const isDeletingPhoto = deletingPhotoId === photo.id;
                              const photoUrl = photoUrlByPhotoId[photo.id] || "";

                              return (
                                <div data-catalog-photo-card="true"
                                  key={photo.id}
                                  className="overflow-hidden rounded-xl border border-zion-border bg-gray-50"
                                >
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (!photoUrl) return;
                                      setSelectedCatalogPhoto({
                                        url: photoUrl,
                                        fileName: photo.file_name || "Foto",
                                        itemName: item.name,
                                      });
                                    }}
                                    className="block w-full cursor-zoom-in text-left"
                                    aria-label={`Abrir foto ${photo.file_name || item.name}`}
                                    disabled={!photoUrl}
                                  >
                                    {photoUrl ? (
                                      <img
                                        src={photoUrl}
                                        alt={photo.file_name || item.name}
                                        className="block h-24 w-full object-cover"
                                      />
                                    ) : (
                                      <div className="flex h-24 items-center justify-center px-2 text-center text-xs text-gray-500">
                                        Carregando foto...
                                      </div>
                                    )}
                                  </button>
                                  <div className="space-y-2 p-2.5">
                                    <div className="truncate text-[11px] text-gray-600">
                                      {photo.file_name || "Foto"}
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => void handleDeletePhoto(photo)}
                                      disabled={isDeletingPhoto}
                                      className="w-full rounded-lg border border-red-200 bg-white px-2.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                                    >
                                      {isDeletingPhoto ? "Excluindo..." : "Excluir foto"}
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    ) : itemPhotos.length === 0 ? (
                      <div className="rounded-xl border border-zion-border bg-gray-50 px-3 py-4 text-sm text-gray-600">
                        Nenhuma foto cadastrada para este item.
                      </div>
                    ) : (
                      <div data-catalog-photo-grid="true" className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-5 xl:grid-cols-6">
                        {itemPhotos.map((photo) => {
                          const photoUrl = photoUrlByPhotoId[photo.id] || "";

                          return (
                            <div data-catalog-photo-card="true"
                              key={photo.id}
                              className="overflow-hidden rounded-lg border border-zion-border bg-gray-50"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  if (!photoUrl) return;
                                  setSelectedCatalogPhoto({
                                    url: photoUrl,
                                    fileName: photo.file_name || "Foto",
                                    itemName: item.name,
                                  });
                                }}
                                className="block w-full cursor-zoom-in text-left"
                                aria-label={`Abrir foto ${photo.file_name || item.name}`}
                                disabled={!photoUrl}
                              >
                                {photoUrl ? (
                                  <img
                                    src={photoUrl}
                                    alt={photo.file_name || item.name}
                                    className="block h-16 w-full object-cover"
                                  />
                                ) : (
                                  <div className="flex h-16 items-center justify-center px-2 text-center text-[11px] text-gray-500">
                                    Carregando...
                                  </div>
                                )}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </SectionCard>
                </div></CatalogDrawer>) : null)
                ) : null}
              </section>
            );
          })}
          </div>

          {filteredItems.length > pageSize ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 bg-gray-50 px-4 py-3">
              <div className="text-xs text-gray-500">
                Mostrando {(safeCurrentPage - 1) * pageSize + 1}–{Math.min(safeCurrentPage * pageSize, filteredItems.length)} de {filteredItems.length}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
                  disabled={safeCurrentPage === 1}
                  className="rounded-lg border border-zion-border bg-white px-3 py-2 text-sm font-semibold text-gray-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Anterior
                </button>
                <span className="text-sm font-semibold text-gray-700">
                  {safeCurrentPage} / {totalPages}
                </span>
                <button
                  type="button"
                  onClick={() => setCurrentPage((page) => Math.min(totalPages, page + 1))}
                  disabled={safeCurrentPage === totalPages}
                  className="rounded-lg border border-zion-border bg-white px-3 py-2 text-sm font-semibold text-gray-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Próxima
                </button>
              </div>
            </div>
          ) : null}
        </div>
      )}

      {selectedCatalogPhoto ? (
        <CatalogPhotoLayer><div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4 py-6"
          onClick={() => setSelectedCatalogPhoto(null)}
        >
          <div
            className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-gray-200 px-5 py-4">
              <div className="min-w-0">
                <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-gray-500">
                  Foto do item
                </div>
                <h2 className="mt-1 truncate text-base font-bold text-zion-brand">
                  {selectedCatalogPhoto.fileName}
                </h2>
                <div className="mt-0.5 truncate text-xs text-gray-500">
                  {selectedCatalogPhoto.itemName}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedCatalogPhoto(null)}
                className="shrink-0 rounded-xl border border-zion-border bg-white px-3 py-2 text-sm font-semibold text-gray-900 hover:bg-zion-selected/40"
              >
                Fechar
              </button>
            </div>

            <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-gray-50 p-4">
              <img
                src={selectedCatalogPhoto.url}
                alt={selectedCatalogPhoto.fileName}
                className="max-h-[72vh] max-w-full rounded-xl object-contain shadow-sm"
              />
            </div>
          </div>
        </div></CatalogPhotoLayer>
      ) : null}
    </div>
  );
}
