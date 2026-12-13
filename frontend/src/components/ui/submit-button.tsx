"use client";

import { LoaderCircle } from "lucide-react";
import type { ComponentProps } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "./button";

type SubmitProps = Omit<ComponentProps<typeof Button>, "type" | "asChild"> & {
  pendingLabel: string;
};

export function SubmitButton({ children, pendingLabel, disabled, ...props }: SubmitProps) {
  const { pending, data } = useFormStatus();
  // Forms with multiple submit buttons should only spin the chosen action.
  const active = pending && (!props.name || data?.get(props.name) === props.value);

  return (
    <Button {...props} type="submit" disabled={disabled || pending} aria-busy={active}>
      {active && <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" />}
      <span aria-live="polite">{active ? pendingLabel : children}</span>
    </Button>
  );
}
