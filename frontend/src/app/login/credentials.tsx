"use client";

import { useActionState } from "react";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { changePassword, signIn } from "./actions";

export function Credentials({ change = false }: { change?: boolean }) {
  const [error, action] = useActionState(change ? changePassword : signIn, "");
  return (
    <form action={action} className="mt-6 space-y-4 text-sm [&_label]:block [&_input]:mt-1.5">
      {!change && <label>Staff email<Input required name="email" autoComplete="username" type="email" maxLength={254} /></label>}
      <label>{change ? "Current or temporary password" : "Password"}
        <Input required name="password" type="password" autoComplete="current-password" maxLength={256} />
      </label>
      {change && <>
        <label>New password · 15–256 characters<Input required name="next" type="password" autoComplete="new-password" minLength={15} maxLength={256} /></label>
        <label>Repeat new password<Input required name="repeat" type="password" autoComplete="new-password" minLength={15} maxLength={256} /></label>
      </>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <SubmitButton className="w-full" pendingLabel={change ? "Saving…" : "Signing in…"}>
        {change ? "Save and sign out everywhere" : "Sign in"}
      </SubmitButton>
    </form>
  );
}
