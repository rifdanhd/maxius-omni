export const RESEARCH_BUSINESS_ID = "business-research-maxspeed";
export const RESEARCH_ADMIN_ID = "research-admin";
export const RESEARCH_DB = "maxius_research_demo";
export const RESEARCH_MODE = process.env.RESEARCH_DEMO_MODE === "1";
export function assertResearchDatabase() {
  if (!RESEARCH_MODE) throw new Error("Mode penelitian tidak aktif.");
  const url = new URL(process.env.POSTGRES_URL ?? "");
  if (!["postgres:","postgresql:"].includes(url.protocol) || !["localhost","127.0.0.1","[::1]","db"].includes(url.hostname) || url.pathname !== "/" + RESEARCH_DB || url.username !== "maxius_research") {
    throw new Error("Database khusus penelitian wajib digunakan.");
  }
  for (const name of ["TIKTOK_APP_SECRET", "SHOPEE_PARTNER_KEY", "SHOPEE_PUSH_PARTNER_KEY"]) {
    if (process.env[name]) throw new Error("Kredensial marketplace tidak diizinkan pada demo.");
  }
}
