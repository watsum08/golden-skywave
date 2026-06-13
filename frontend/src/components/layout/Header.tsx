import Link from "next/link";
import { Button } from "../ui/button";
import Image from "next/image";

export function Header() {
  return (
    <header className="sticky top-0 z-50 border-b bg-background/80 backdrop-blur mb-4">
      <div className="mx-auto flex h-16 items-center justify-between p-8">
        <Link href="/" className="text-xl font-semibold tracking-tight">
          <Image
            src="/img/goldenskywave-logo.png"
            alt="Golden Sky Wave Logo"
            width={48}
            height={48}
            loading="eager"
          />
        </Link>

        <nav className="hidden items-center gap-6 text-sm font-medium md:flex">
          <Link
            href="/dashboard"
            className="text-muted-foreground hover:text-foreground"
          >
            Dashboard
          </Link>
          <Link
            href="/reservations"
            className="text-muted-foreground hover:text-foreground"
          >
            Reservations
          </Link>
          <Link
            href="/guests"
            className="text-muted-foreground hover:text-foreground"
          >
            Guests
          </Link>
          <Link
            href="/rooms"
            className="text-muted-foreground hover:text-foreground"
          >
            Rooms
          </Link>
        </nav>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm">
            Login
          </Button>
          <Button size="sm" asChild><Link href="/check-ins/new">New Check-in</Link></Button>
        </div>
      </div>
    </header>
  );
}
