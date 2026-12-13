import { redirect } from "next/navigation";
import { staffSession } from "@/lib/staff";
import { Credentials } from "../login/credentials";

export default async function Account() {
  const actor = await staffSession();
  if (!actor) redirect("/login");
  return (
    <main className="mx-auto mt-12 max-w-md rounded-xl border bg-card p-6">
      <h1 className="text-2xl font-semibold">Change password</h1>
      {actor.mustChangePassword && <p className="mt-2 text-sm text-primary">Set your own password before continuing.</p>}
      <Credentials change />
    </main>
  );
}
