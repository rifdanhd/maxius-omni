export const COLOR_OPTIONS = [
  { key: "merah", label: "Merah", swatch: "#dc2626", aliases: ["merah", "red", "crimson"] },
  { key: "putih", label: "Putih", swatch: "#f8fafc", aliases: ["putih", "white"] },
  { key: "oren", label: "Oren", swatch: "#ea580c", aliases: ["oren", "oranye", "orange"] },
  { key: "biru-muda", label: "Biru Muda", swatch: "#38bdf8", aliases: ["biru muda", "biru-muda", "light blue", "baby blue", "sky blue"] },
  { key: "hitam", label: "Hitam", swatch: "#171717", aliases: ["hitam", "black"] },
  { key: "stabilo", label: "Stabilo", swatch: "#84cc16", aliases: ["stabilo", "neon", "fluorescent", "hijau stabilo"] },
  { key: "turkis", label: "Turkis", swatch: "#14b8a6", aliases: ["turkis", "türkis", "turquoise", "teal"] },
  { key: "biru", label: "Biru", swatch: "#2563eb", aliases: ["biru", "blue", "navy", "dark blue"] },
  { key: "kuning", label: "Kuning", swatch: "#eab308", aliases: ["kuning", "yellow"] },
  { key: "hijau", label: "Hijau", swatch: "#16a34a", aliases: ["hijau", "green"] },
  { key: "abu-abu", label: "Abu-abu", swatch: "#6b7280", aliases: ["abu abu", "abu-abu", "grey", "gray"] },
  { key: "pink", label: "Pink", swatch: "#ec4899", aliases: ["pink", "merah muda"] },
  { key: "coklat", label: "Coklat", swatch: "#78350f", aliases: ["coklat", "cokelat", "brown"] },
  { key: "ungu", label: "Ungu", swatch: "#7c3aed", aliases: ["ungu", "purple", "violet"] },
] as const;

export const SKU_PART = /^[A-Za-z0-9]+(?:[._-][A-Za-z0-9]+)*$/;

const SEGMENT_WORDS = ["anak", "kids", "kid", "child", "junior", "balita", "dewasa", "adult"];

const SORTED_COLOR_ALIASES = COLOR_OPTIONS.flatMap((option) =>
  option.aliases.map((alias) => ({
    key: option.key,
    normalized: normalizeSkuPart(alias),
  }))
).sort((a, b) => b.normalized.length - a.normalized.length);

export function colorMeta(color: string) {
  const key = canonicalColor(color) ?? normalizeSkuPart(color);
  return COLOR_OPTIONS.find((option) => option.key === key) ?? null;
}

export function normalizeSkuPart(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[\s/,]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/[^a-z0-9._-]/g, "")
    .replace(/^[._-]+|[._-]+$/g, "");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function canonicalColor(value: string): string | null {
  const normalized = normalizeSkuPart(value);
  if (!normalized) return null;
  const exact = SORTED_COLOR_ALIASES.find((entry) => entry.normalized === normalized);
  if (exact) return exact.key;
  for (const entry of SORTED_COLOR_ALIASES) {
    if (!entry.normalized) continue;
    const pattern = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(entry.normalized)}(?:$|[^a-z0-9])`);
    if (pattern.test(normalized)) return entry.key;
  }
  return null;
}

export function composeCentralSku(base: string, color: string, suffix?: string | null): string {
  const cleanBase = normalizeSkuPart(base).toUpperCase();
  const cleanColor = normalizeSkuPart(color);
  const cleanSuffix = suffix ? normalizeSkuPart(suffix) : "";
  if (!cleanBase || !cleanColor) return "";
  const parts = [cleanBase, cleanColor];
  if (cleanSuffix && cleanSuffix !== cleanColor && !cleanColor.endsWith(`-${cleanSuffix}`)) {
    parts.push(cleanSuffix);
  }
  const sku = parts.join("-");
  return sku.length <= 200 && SKU_PART.test(sku) ? sku : "";
}

export function suggestBaseSku(skus: string[]): string {
  const normalized = skus.map((sku) => sku.trim().toUpperCase()).filter(Boolean);
  if (!normalized.length) return "";
  const removable = new Set([
    ...COLOR_OPTIONS.flatMap((option) => [normalizeSkuPart(option.key), ...option.aliases.map(normalizeSkuPart)]),
    ...SEGMENT_WORDS,
  ]);
  const stems = normalized.map((sku) => {
    const parts = sku.toLowerCase().split(/[-_.\s]+/).filter(Boolean);
    while (parts.length > 1 && removable.has(parts[parts.length - 1])) parts.pop();
    // Handle multi-word trailing colors like "biru-muda" or "abu-abu" or "merah-muda"
    while (parts.length > 2) {
      const tail2 = `${parts[parts.length - 2]}-${parts[parts.length - 1]}`;
      if (removable.has(tail2)) {
        parts.pop();
        parts.pop();
      } else {
        break;
      }
    }
    return parts.join("-");
  });
  if (new Set(stems).size === 1 && stems[0]) return stems[0].toUpperCase();
  // Fallback: longest common dash-separated prefix if at least 2 chars
  const splitAll = normalized.map((sku) => sku.split(/[-_\s]+/).filter(Boolean));
  const first = splitAll[0];
  const common: string[] = [];
  for (let i = 0; i < first.length - 1; i++) {
    const token = first[i];
    if (splitAll.every((parts) => parts.length > i + 1 && parts[i] === token)) {
      common.push(token);
    } else {
      break;
    }
  }
  const candidate = common.join("-").toUpperCase();
  return candidate.length >= 2 && SKU_PART.test(candidate) ? candidate : "";
}

export type VariantSegment = "anak" | "dewasa" | "unknown";

const ANAK = /\b(anak|kids?|child|junior|balita)\b/i;
const DEWASA = /\b(dewasa|adult|orang tua|utama)\b/i;

export function inferVariantSegment(values: Array<string | null | undefined>): VariantSegment {
  const text = values.filter(Boolean).join(" ").toLowerCase();
  const children = ANAK.test(text);
  const adults = DEWASA.test(text);
  if (children && adults) return "unknown";
  if (children) return "anak";
  if (adults) return "dewasa";
  return "unknown";
}

function findAllColorsInValue(value: string): string[] {
  const normalized = normalizeSkuPart(value);
  if (!normalized) return [];
  const matched: string[] = [];
  let remaining = normalized;
  for (const entry of SORTED_COLOR_ALIASES) {
    if (!entry.normalized) continue;
    const pattern = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(entry.normalized)}(?:$|[^a-z0-9])`, "g");
    if (pattern.test(remaining)) {
      if (!matched.includes(entry.key)) matched.push(entry.key);
      remaining = remaining.replace(pattern, " ");
    }
  }
  return matched;
}

export function inspectAttributeColors(values: Array<string | null | undefined>): {
  colors: string[];
  conflict: boolean;
  segment: VariantSegment;
  segmentConflict: boolean;
} {
  const found = new Set<string>();
  const nonEmpty = values.filter((value): value is string => Boolean(value));
  for (const value of nonEmpty) {
    for (const color of findAllColorsInValue(value)) {
      found.add(color);
    }
  }
  const colors = [...found].sort();
  const segments = nonEmpty.map((value) => inferVariantSegment([value]));
  const knownSegments = new Set(segments.filter((segment) => segment !== "unknown"));
  const segment = knownSegments.size === 1 ? [...knownSegments][0] : inferVariantSegment(values);
  return {
    colors,
    conflict: colors.length > 1,
    segment,
    segmentConflict: knownSegments.size > 1,
  };
}

export type SplitListing = { id: string; variantAttributes: string | null };
export type SplitChoice = { id: string; color: string; segment: VariantSegment };
export type SplitAmount = { sku: string; stock: number; safety: number };

export function suggestListing(row: SplitListing): SplitChoice {
  const label = row.variantAttributes ?? "";
  const { colors, segment } = inspectAttributeColors([label]);
  // Only preselect exact color + age labels. Preserve extra sizes, packs
  // and shades for manual review instead of folding them into a basic color.
  const parts = label.split(/[,/|;]+/).map(normalizeSkuPart).filter(Boolean);
  const exact = parts.length === 2 && parts.some(p => SEGMENT_WORDS.includes(p)) &&
    parts.some(p => SORTED_COLOR_ALIASES.some(a => a.normalized === p));
  return { id: row.id, color: exact && colors.length === 1 ? colors[0] : "", segment };
}

export function listingSku(base: string, item: SplitChoice) {
  if (item.segment === "unknown" || !SKU_PART.test(item.color) ||
      /(^|[._-])(anak|dewasa|kids?|child|adult|junior|balita)($|[._-])/i.test(item.color)) return "";
  return composeCentralSku(base, item.color, item.segment === "anak" ? "anak" : "");
}

export function validateSplit(source: { stock: number; safetyStock: number; mappings: SplitListing[] },
  base: string, choices: SplitChoice[], amounts: SplitAmount[]) {
  if (!SKU_PART.test(base)) throw Error("Periksa kode dasar SKU.");
  const remaining = new Map(source.mappings.map(row => [row.id, row]));
  const groups = new Map<string, string[]>();
  for (const c of choices) {
    const row = remaining.get(c.id);
    if (!row) throw Error("Listing ganda atau tidak dikenal.");
    remaining.delete(c.id);
    const expected = suggestListing(row);
    if (expected.segment !== "unknown" && expected.segment !== c.segment)
      throw Error("Ukuran berbeda dari atribut toko.");
    const sku = listingSku(base, c);
    if (!sku) throw Error("Lengkapi warna dan ukuran setiap listing.");
    const ids = groups.get(sku) ?? [];
    ids.push(c.id);
    groups.set(sku, ids);
  }
  if (remaining.size || groups.size < 2) throw Error("Periksa seluruh listing dan buat minimal dua varian.");
  const pending = new Set(groups.keys());
  let stock = 0, safety = 0;
  for (const a of amounts) {
    if (!pending.delete(a.sku) || !Number.isSafeInteger(a.stock) || !Number.isSafeInteger(a.safety) ||
        a.stock < 0 || a.safety < 0 || a.safety > a.stock) throw Error("Periksa jumlah stok dan cadangan tiap varian.");
    stock += a.stock;
    safety += a.safety;
  }
  if (pending.size || stock !== source.stock || safety !== source.safetyStock)
    throw Error("Jumlah stok dan cadangan harus sama dengan saldo awal.");
  return groups;
}
