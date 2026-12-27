export const scenarios = [
  ["U01", "Pemetaan dua kanal ke satu varian"],
  ["U02", "Barang masuk / penyesuaian sah"],
  ["U03", "Satu pesanan dengan stok cukup"],
  ["U04", "Dua pesanan serentak"],
  ["U05", "Lima dan sepuluh pesanan serentak"],
  ["U06", "Webhook identik berulang"],
  ["U07", "Status tidak berurutan"],
  ["U08", "Stok tidak mencukupi"],
  ["U09", "Respons mock API berhasil"],
  ["U10", "Timeout / penolakan sementara"],
  ["U11", "Retry setelah stok berubah"],
  ["U12", "Respons sukses, stok berbeda"],
  ["U13", "Readback API resmi"],
  ["U14", "Worker berhenti dan pulih"],
] as const;
export type ScenarioId = typeof scenarios[number][0];
export type ResearchMetrics = {
  ledgerDifference: number; duplicateMutations: number; negativeMutations: number;
  mappingCorrect?: number; mappingTested?: number;
  diffBefore?: number; diffAfter?: number; validPairs?: number; consistentPairs?: number;
  sent?: number; verified?: number; recoveryFailed?: number; recoverySucceeded?: number;
  consistencyMs?: number; outboxEvents?: number;
};
export type Evidence = {
  id: string; scenario: ScenarioId; status: "PASS" | "FAIL" | "PARTIAL" | "NOT_TESTED";
  kind: "simulasi"; input: string; initial: number; expected: string; actual: string;
  final: number | null; durationMs: number; references: string[]; timestamp: string; metrics?: ResearchMetrics;
};
