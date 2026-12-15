"use client";

import Link from "@/components/layout/link";
import { usePathname } from "next/navigation";
import { Button } from "../ui/button";
import Image from "next/image";
import { CebuClock } from "./cebu-clock";
import { Login } from "../login/Login";
import { supervisors } from "@/lib/staff-roles";
import type { UserLevel } from "@prisma/client";

type Staff = { name: string; level: UserLevel; change: boolean; remaining: number };

export function Header({ staff, initialTime }: { staff: Staff | null; initialTime: number }) {
  const pathname = usePathname();
  if (pathname.startsWith("/id-upload/")) return null;
  const desk = staff && !staff.change && staff.level !== "HOUSEKEEPING";
  const navigation = [
    { href: "/", label: "Dashboard" },
    { href: "/reservations", label: "Reservations" },
    { href: "/guests", label: "Guests" },
    ...(desk ? [{ href: "/cashier", label: "Cashier" }] : []),
    { href: "/rooms", label: "Rooms" },
    { href: "/housekeeping", label: "Housekeeping" },
  ];

  return (
    <header className="sticky top-0 z-50 border-b bg-background text-foreground print:hidden">
      <div className="mx-auto flex min-h-16 max-w-[1600px] flex-wrap items-center justify-between gap-2 px-4 py-2 sm:px-6 lg:min-h-20 lg:px-10">
        <div className="flex items-center gap-2.5 sm:gap-3">
          <Link href={!staff ? "/login" : desk ? "/" : staff.change ? "/account" : "/housekeeping"}
            className="flex shrink-0 items-center gap-2 font-heading text-xl font-bold">
            <Image src="/img/goldenskywave-logo.png" alt="Golden Sky Wave" width={48} height={48} loading="eager" />
            <span aria-hidden="true" className="hidden min-[1360px]:inline">Golden Sky Wave</span>
          </Link>
          {staff && <CebuClock initialTime={initialTime} />}
        </div>
        {staff && !staff.change && (
          <nav aria-label="Main" className="order-last flex w-full flex-wrap justify-between gap-2 text-xs font-medium sm:text-sm lg:order-none lg:w-auto lg:gap-4">
            {(desk ? navigation : navigation.slice(-2)).map(({ href, label }) => (
              <Link key={href} href={href}
                aria-current={pathname === href || pathname.startsWith(href + "/") ? "page" : undefined}
                className="border-b border-transparent py-2 hover:text-primary aria-[current=page]:border-primary aria-[current=page]:text-primary">
                {label}
              </Link>
            ))}
          </nav>
        )}
        {staff && <div className="flex items-center gap-2">
          <Login name={staff.name} remaining={staff.remaining} admin={!staff.change && staff.level === "ADMIN"}
            audit={!staff.change && supervisors.includes(staff.level)} />
          {desk && <>
            <Button size="sm" variant="outline" asChild><Link href="/reservations/new">Reserve</Link></Button>
            <Button size="sm" asChild><Link href="/check-ins/new">Check-in</Link></Button>
          </>}
        </div>}
      </div>
    </header>
  );
}
