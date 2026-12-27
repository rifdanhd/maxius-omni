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
  ["U13", "Verifikasi pembacaan ulang snapshot mock"],
  ["U14", "Worker berhenti dan pulih"],
  ["U15", "Pengiriman pesanan yang sudah dialokasikan"],
  ["U16", "Pembatalan dan notifikasi pembatalan duplikat"],
  ["U17", "Retur setelah diterima dan terverifikasi"],
  ["U18", "Penyesuaian stok dan stok pengaman"],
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
  commit?: string; scope?: "database_local_mock"; initialVersion?: number; finalVersion?: number;
  ledger?: { id: string; reason: string; changeQty: number; stockAfter: number; referenceId: string | null; createdAt: string }[];
  outboxCount?: number;
};

export const criticalScenarios: readonly ScenarioId[] = ["U01","U02","U03","U04","U05","U06","U07","U08","U09","U10","U11","U12","U13","U14","U15","U16","U17","U18"];
