"use client";

import { useActionState, useState } from "react";
import { manageStaff } from "./actions";
import { assignableRoles } from "@/lib/staff-roles";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { Button } from "@/components/ui/button";

export function StaffControls({ user }: { user?: { id: string; active: boolean; level: string; email: string | null } }) {
  const [state, action] = useActionState(manageStaff, {});
  const [hidden, setHidden] = useState(false);
  return (
    <form action={action} className="flex flex-wrap items-end gap-3 text-sm" onSubmit={e => {
      const op = ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement)?.value;
      const prompt = op === "remove"
        ? `Remove the account for ${user?.email}?\n\nThis signs the employee out everywhere and permanently clears their login. Past check-ins, payments and activity will keep their name. This cannot be undone.`
        : "Apply this change and sign this employee out of all devices?";
      if (user && !confirm(prompt)) {
        e.preventDefault();
        return;
      }
      if (op) setHidden(false);
    }}>
      {user ? <input type="hidden" name="id" value={user.id} /> : <>
        <label className="flex-1">First name<Input name="firstName" maxLength={80} required /></label>
        <label className="flex-1">Last name<Input name="lastName" maxLength={80} required /></label>
        <label className="w-full sm:w-64">Staff email<Input type="email" name="email" autoComplete="off" required /></label>
      </>}
      <label>Role<select name="level" defaultValue={user?.level ?? "RECEPTIONIST"}>
        {user?.level === "VIEWER" && <option value="VIEWER" disabled>Unassigned</option>}
        {assignableRoles.map(role => <option value={role} key={role}>{role.charAt(0) + role.slice(1).toLowerCase()}</option>)}
      </select></label>
      {!user ? <SubmitButton name="operation" value="create" pendingLabel="Creating…">Create account</SubmitButton> :
        <>
          <SubmitButton name="operation" value="role" variant="outline" pendingLabel="Saving…">Save role</SubmitButton>
          {user.active && <SubmitButton name="operation" value="reset" variant="outline" pendingLabel="Resetting…">Reset password</SubmitButton>}
          <SubmitButton name="operation" value={user.active ? "disable" : "enable"}
            disabled={!user.active && user.level === "VIEWER"} variant="secondary"
            pendingLabel="Saving…">{user.active ? "Deactivate" : "Activate"}</SubmitButton>
          <SubmitButton name="operation" value="remove" variant="destructive" pendingLabel="Removing…">
            Remove account
          </SubmitButton>
        </>}
      {state.temporary && !hidden ?
        <div className="w-full space-y-2 rounded-lg border bg-accent p-4 print:hidden">
          <p>Share this temporary password privately. The employee must replace it at sign-in.</p>
          <code className="block break-all text-lg text-primary">{state.temporary}</code>
          <Button type="button" size="sm" onClick={() => setHidden(true)}>Hide password</Button>
        </div> : state.message && <p role="status" className="w-full">{state.message}</p>}
    </form>
  );
}
