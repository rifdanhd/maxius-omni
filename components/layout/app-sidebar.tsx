"use client";

import { useState, useEffect } from "react";
import { usePathname } from "next/navigation";
import { researchGroups, researchSections, useResearchTab } from "@/lib/research/navigation";
import { useAuthStore } from "@/stores/auth-store";
import { useLayout } from "@/context/layout-provider";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarRail,
  SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarMenuItem, SidebarMenuButton, useSidebar,
} from "@/components/ui/sidebar";
import { NavGroup } from "./nav-group";
import { NavUser } from "./nav-user";
import { TeamSwitcher } from "./team-switcher";
import { MaxiusMark } from "@/components/icons/MaxiusLogo";
import { sidebarData } from "./data/sidebar-data";
import { authFetch } from "@/lib/utils/api-client";
import type { NavItem } from "./types";

type Summary = { readyToShip: number; criticalStock: number; oversell: number };
type Kpi = { mismatch?: { total?: number } };

function formatBadge(value: number | undefined) {
  if (!value || value < 1) return undefined;
  return value > 99 ? "99+" : String(value);
}

const researchDemo = process.env.NEXT_PUBLIC_RESEARCH_DEMO === "1";

function ResearchNav() {
  const selected = useResearchTab();
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();
  return <>{researchGroups.map(group => (
    <SidebarGroup key={group}>
      <SidebarGroupLabel className="text-[10px] font-semibold uppercase tracking-wider">{group}</SidebarGroupLabel>
      <SidebarMenu>
        {researchSections.map((section, index) => ({ section, index })).filter(({section}) => section.group === group && section.id !== "penyesuaian").map(({section, index}) => {
          const active = pathname === "/research" && selected === index;
          return <SidebarMenuItem key={section.id}>
            <SidebarMenuButton asChild isActive={active} tooltip={section.title} className="h-auto min-h-9 py-2 data-[active=true]:bg-sidebar-primary data-[active=true]:text-sidebar-primary-foreground [&>span:last-child]:whitespace-normal [&>span:last-child]:text-clip">
              {/* Native fragment navigation keeps back/forward working without remounting the demo. */}
              <a href={(pathname === "/research" ? "" : "/research") + "#" + section.id}
                aria-current={active ? "page" : undefined} onClick={() => setOpenMobile(false)}>
                <section.icon className="shrink-0" /><span className="whitespace-normal text-[13px] leading-snug">{section.title}</span>
              </a>
            </SidebarMenuButton>
          </SidebarMenuItem>;
        })}
      </SidebarMenu>
    </SidebarGroup>
  ))}</>;
}

export function AppSidebar() {
  const { collapsible, variant } = useLayout();
  const authenticated = useAuthStore((state) => state.auth.authenticated);
  const authUser = useAuthStore((state) => state.auth.user);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [kpi, setKpi] = useState<Kpi | null>(null);
  const displayName = authUser?.accountNo ?? (authenticated ? "User" : "Masuk");
  const userEmail = authUser?.email ?? "";

  const user = {
    name: displayName,
    email: userEmail,
    avatar: "/avatars/default.png",
  };

  useEffect(() => {
    if (!authenticated || researchDemo) return;
    let cancelled = false;
    Promise.all([
      authFetch("/api/summary").then((response) => response.ok ? response.json() as Promise<Summary> : null),
      authFetch("/api/dashboard/kpi").then((response) => response.ok ? response.json() as Promise<Kpi> : null),
    ]).then(([nextSummary, nextKpi]) => {
      if (cancelled) return;
      setSummary(nextSummary);
      setKpi(nextKpi);
    }).catch(() => {
      if (!cancelled) {
        setSummary(null);
        setKpi(null);
      }
    });
    return () => { cancelled = true; };
  }, [authenticated]);

  const withBadge = (item: NavItem): NavItem => {
    const badge = item.title === "Pesanan"
      ? formatBadge(summary?.readyToShip)
      : item.title === "Inventori"
        ? formatBadge((summary?.criticalStock ?? 0) + (summary?.oversell ?? 0))
        : item.title === "Kelola Pesanan"
          ? formatBadge(summary?.readyToShip)
          : item.url === "/inventory/mismatch"
            ? formatBadge(kpi?.mismatch?.total)
            : item.badge;
    if (!item.items) return { ...item, badge };
    const items = item.items.map((child) => ({
      ...child,
      badge: child.title === "Kelola Pesanan"
        ? formatBadge(summary?.readyToShip)
        : child.url === "/inventory/mismatch"
          ? formatBadge(kpi?.mismatch?.total)
          : child.badge,
    }));
    return { ...item, badge, items };
  };
  const navGroups = sidebarData.navGroups.map((group) => ({
    ...group,
    items: group.items.map(withBadge),
  }));

  return (
    <Sidebar collapsible={collapsible} variant={variant} className={researchDemo ? "[--sidebar:#191c23] [--sidebar-foreground:#eef1f5] [--sidebar-primary:#343d4c] [--sidebar-primary-foreground:#ffffff] [--sidebar-accent:#2b313b] [--sidebar-accent-foreground:#eef1f5] [--sidebar-border:#353b46] [--sidebar-ring:#94a3b8] text-sidebar-foreground" : undefined}>
      <SidebarHeader>
        {researchDemo ? <div className="flex min-h-12 items-center gap-3 overflow-hidden px-2 py-2 group-data-[collapsible=icon]:gap-0 group-data-[collapsible=icon]:px-0"> <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-white"><MaxiusMark className="size-6" /></div><div className="min-w-0 group-data-[collapsible=icon]:hidden"><p className="truncate text-sm font-semibold tracking-tight">MAXIUS</p><p className="truncate text-xs text-sidebar-foreground/70">Research Edition</p></div></div> : <TeamSwitcher teams={sidebarData.teams} />}
      </SidebarHeader>
      <SidebarContent>
        {researchDemo ? <ResearchNav /> : navGroups.map((props) => (
          <NavGroup key={props.title} {...props} />
        ))}
      </SidebarContent>
      <SidebarFooter>
        <NavUser user={user} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
