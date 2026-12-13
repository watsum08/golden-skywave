import { redirect } from "next/navigation";
import { staffSession } from "@/lib/staff";
import { Credentials } from "./credentials";

export default async function Login({ searchParams }: { searchParams: Promise<{ changed?: string }> }) {
  const actor = await staffSession();
  if (actor) redirect(actor.mustChangePassword ? "/account" : actor.level === "HOUSEKEEPING" ? "/housekeeping" : "/");
  return (
    <main className="mx-auto mt-[9vh] max-w-md px-4">
      <section className="rounded-xl border bg-card p-6 sm:p-8">
        <p className="text-xs font-medium uppercase tracking-widest text-primary">Golden Sky Wave</p>
        <h1 className="mt-2 text-3xl font-semibold">Staff sign-in</h1>
        {(await searchParams).changed && <p className="mt-3 text-sm text-primary">Password updated. Sign in again.</p>}
        <Credentials />
        <p className="mt-5 text-sm text-muted-foreground">For a password reset, contact your administrator.</p>
      </section>
    </main>
  );
}
