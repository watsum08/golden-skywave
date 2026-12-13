import { requireStaff } from "@/lib/staff";
import { prisma } from "@/lib/prisma";
import { PageContainer } from "@/components/layout/PageContainer";
import { StaffControls } from "./controls";

export default async function StaffPage() {
  const actor = await requireStaff(["ADMIN"]);
  const users = await prisma.user.findMany({ where: { removedAt: null }, orderBy: { lastName: "asc" }, select: {
    id: true, firstName: true, lastName: true, email: true, level: true, active: true, mustChangePassword: true,
  } });
  return (
    <PageContainer>
      <h1 className="text-3xl font-semibold">Staff accounts</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Only one administrator can be active. Administrator accounts are protected from staff changes.
      </p>
      <div className="my-6 rounded-xl border bg-card p-5">
        <h2 className="mb-4 text-lg font-semibold">Add employee</h2>
        <StaffControls />
      </div>
      <p className="mb-3 text-sm text-muted-foreground">
        Deactivate to pause access. Remove an account to permanently clear its login and free the email for reuse.
        Past activity stays on record.
      </p>
      <div className="divide-y rounded-xl border bg-card">
        {users.map(user => (
          <section key={user.id} className="flex flex-wrap items-center justify-between gap-4 p-5">
            <div>
              <h2 className="font-semibold">{user.firstName} {user.lastName} {user.id === actor.id && "· You"}</h2>
              <p className="break-all text-sm text-muted-foreground">{user.email}</p>
              <p className="mt-1 text-xs text-primary">{user.level} · {!user.active ? "Inactive" : user.mustChangePassword ? "Password change due" : "Active"}</p>
            </div>
            {user.level === "ADMIN" ? (
              <span className="text-sm text-muted-foreground">Protected administrator</span>
            ) : (
              <StaffControls user={{ id: user.id, active: user.active, level: user.level, email: user.email }} />
            )}
          </section>
        ))}
      </div>
    </PageContainer>
  );
}
