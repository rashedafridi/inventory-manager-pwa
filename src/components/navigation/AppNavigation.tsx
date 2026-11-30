"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import LogoutButton from "@/components/auth/LogoutButton";
import { useAuth } from "@/contexts/AuthContext";

type IconName = "grid" | "package" | "arrow-down" | "arrow-up" | "sliders" | "history" | "calendar" | "bell" | "menu" | "close" | "logout" | "boxes" | "arrow-up-down";

function NavIcon({ name, className = "" }: { name: IconName; className?: string }) {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  const paths: Record<IconName, ReactNode> = {
    grid: <><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.5" /></>,
    package: <><path d="m12 3 8.5 4.5v9L12 21l-8.5-4.5v-9L12 3Z" /><path d="m3.8 7.7 8.2 4.5 8.2-4.5M12 12.2V21M7.8 5.2l8.4 4.5" /></>,
    "arrow-down": <><path d="M12 3v12m-5-5 5 5 5-5" /><path d="M4 17v3h16v-3" /></>,
    "arrow-up": <><path d="M12 21V9m-5 5 5-5 5 5" /><path d="M4 7V4h16v3" /></>,
    "arrow-up-down": <><path d="M4 7V4h16v3" /><path d="M8 16V8m-3 3 3-3 3 3" /><path d="M16 8v8m-3-3 3 3 3-3" /><path d="M4 17v3h16v-3" /></>,
    // "arrow-up-down": <><path d="M4 7V4h16v3" /><path d="M8 17V4m-4 4 4-4 4 4" /><path d="M16 7v13m-4-4 4 4 4-4" /><path d="M4 17v3h16v-3" /></>,
    sliders: <><path d="M4 6h7m4 0h5M4 12h3m4 0h9M4 18h9m4 0h3" /><circle cx="13" cy="6" r="2" /><circle cx="9" cy="12" r="2" /><circle cx="15" cy="18" r="2" /></>,
    history: <><path d="M3 12a9 9 0 1 0 2.6-6.4L3 8" /><path d="M3 3v5h5m4-1v5l3 2" /></>,
    calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 17h.01M12 17h.01" /></>,
    bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></>,
    menu: <><path d="M4 7h16M4 12h16M4 17h16" /></>,
    close: <><path d="m6 6 12 12M18 6 6 18" /></>,
    logout: <><path d="M10 17l5-5-5-5M15 12H3" /><path d="M12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6" /></>,
    boxes: <><path d="m12 3 8.5 4.5v9L12 21l-8.5-4.5v-9L12 3Z" /><path d="m3.8 7.7 8.2 4.5 8.2-4.5M12 12.2V21" /></>,
  };
  return <svg aria-hidden="true" viewBox="0 0 24 24" className={className} {...common}>{paths[name]}</svg>;
}

const desktopGroups: { heading: string; items: { label: string; href: string; icon: IconName; match?: string[] }[] }[] = [
  {
    heading: "WORKSPACE", items: [
      { label: "Dashboard", href: "/dashboard", icon: "grid", match: ["/", "/dashboard"] },
      { label: "Products", href: "/products", icon: "package" },
      { label: "Stock", href: "/stock", icon: "arrow-up-down" },
    ]
  },
  {
    heading: "STOCK MANAGEMENT", items: [
      { label: "Quick stock input", href: "/input", icon: "package" },
      { label: "Stock in", href: "/stock/in", icon: "arrow-down" },
      { label: "Stock out", href: "/stock/out", icon: "arrow-up" },
      { label: "Adjustments", href: "/stock/adjustment", icon: "sliders" },
      { label: "Stock history", href: "/stock/history", icon: "history" },
      { label: "Expiry tracking", href: "/expiry", icon: "calendar" },
    ]
  },
  {
    heading: "UPDATES", items: [
      { label: "Notifications", href: "/notifications", icon: "bell" },
    ]
  },
];

const mobilePrimary: { label: string; href: string; icon: IconName; match?: string[] }[] = [
  { label: "Home", href: "/dashboard", icon: "grid", match: ["/", "/dashboard"] },
  { label: "Products", href: "/products", icon: "package" },
  { label: "Stock", href: "/stock", icon: "arrow-up-down" },
  { label: "Stock in", href: "/stock/in", icon: "arrow-down" },
  { label: "Stock out", href: "/stock/out", icon: "arrow-up" },
];
const mobileMore = [
  { label: "Quick stock input", href: "/input", icon: "package" as const },
  { label: "Adjustments", href: "/stock/adjustment", icon: "sliders" as const },
  { label: "Stock history", href: "/stock/history", icon: "history" as const },
  { label: "Expiry tracking", href: "/expiry", icon: "calendar" as const },
  { label: "Notifications", href: "/notifications", icon: "bell" as const },
];

function isActive(pathname: string, href: string, match?: string[]) {
  // console.log('{pathname, href, match} :>> ', {pathname, href, match});
  if (match?.includes(pathname)) return true;
  // if (href === "/stock") return pathname.startsWith("/stock");
  // return pathname === href || pathname.startsWith(`${href}/`);
  return (pathname === href );
}

export default function AppNavigation() {
  const pathname = usePathname();
  const { user, profile } = useAuth();
  const [moreOpen, setMoreOpen] = useState(false);
  const isMoreActive = mobileMore.some((item) => isActive(pathname, item.href));
  const displayName = profile?.displayName || user?.displayName || user?.email || "Your account";
  const initials = displayName.trim().slice(0, 1).toUpperCase();

  return (
    <>
      <aside className="app-sidebar" aria-label="Main navigation">
        <Link href="/dashboard" className="app-brand">
          <span className="app-brand-mark"><NavIcon name="boxes" /></span>
          {/* <span className="app-brand-mark"><NavIcon name="arrow-up-down" /></span> */}
          <span className="app-brand-copy"><strong>Stockwise</strong><small>INVENTORY MANAGER</small></span>
        </Link>

        <nav className="app-sidebar-nav">
          {desktopGroups.map((group) => (
            <section className="app-nav-group" key={group.heading}>
              <p className="app-nav-heading">{group.heading}</p>
              <div className="app-nav-items">
                {group.items.map((item) => {
                  const active = isActive(pathname, item.href, item.match);
                  return <Link key={item.href} href={item.href} aria-current={active ? "page" : undefined} className={`app-nav-link${active ? " is-active" : ""}`}>
                    <NavIcon name={item.icon} className="app-nav-icon" /><span>{item.label}</span>
                    {active && <span className="app-nav-active-dot" />}
                  </Link>;
                })}
              </div>
            </section>
          ))}
        </nav>

        <div className="app-sidebar-footer">
          <div className="app-account">
            <span className="app-avatar">{initials}</span>
            <span className="app-account-copy"><strong>{displayName}</strong><small>{profile?.role || "Account"}</small></span>
          </div>
          <LogoutButton className="app-signout"><NavIcon name="logout" className="app-nav-icon" /><span>Sign out</span></LogoutButton>
        </div>
      </aside>

      <div className="app-mobile-header">
        <Link href="/dashboard" className="app-brand app-brand-mobile">
          <span className="app-brand-mark"><NavIcon name="boxes" /></span>
          <span className="app-brand-copy"><strong>Stockwise</strong><small>INVENTORY MANAGER</small></span>
        </Link>
        <span className="app-mobile-avatar" aria-label={displayName}>{initials}</span>
      </div>

      <nav className="app-bottom-nav" aria-label="Mobile navigation">
        {mobilePrimary.map((item) => {
          const active = isActive(pathname, item.href, item.match);
          return <Link key={item.href} href={item.href} aria-current={active ? "page" : undefined} className={`app-bottom-link${active ? " is-active" : ""}`}>
            <NavIcon name={item.icon} className="app-bottom-icon" /><span>{item.label}</span>
          </Link>;
        })}
        <button type="button" className={`app-bottom-link${moreOpen || isMoreActive ? " is-active" : ""}`} aria-expanded={moreOpen} aria-controls="mobile-more-menu" onClick={() => setMoreOpen((open) => !open)}>
          <NavIcon name={moreOpen ? "close" : "menu"} className="app-bottom-icon" /><span>More</span>
        </button>
      </nav>

      {moreOpen && <>
        <button className="app-more-backdrop" aria-label="Close navigation menu" onClick={() => setMoreOpen(false)} />
        <section id="mobile-more-menu" className="app-more-menu" aria-label="More navigation links">
          <div className="app-more-menu-heading"><strong>More</strong><button type="button" onClick={() => setMoreOpen(false)} aria-label="Close menu"><NavIcon name="close" /></button></div>
          {mobileMore.map((item) => {
            const active = isActive(pathname, item.href);
            return <Link key={item.href} href={item.href} onClick={() => setMoreOpen(false)} aria-current={active ? "page" : undefined} className={`app-more-link${active ? " is-active" : ""}`}><NavIcon name={item.icon} className="app-nav-icon" /><span>{item.label}</span></Link>;
          })}
          <LogoutButton className="app-more-signout"><NavIcon name="logout" className="app-nav-icon" /><span>Sign out</span></LogoutButton>
        </section>
      </>}
    </>
  );
}
