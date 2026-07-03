"use client";

import type { ComponentProps } from "react";

import { Button } from "@/components/ui/button";

type ButtonVariant = ComponentProps<typeof Button>["variant"];

export function StayActionForm({
  action,
  checkInId,
  buttonText,
  confirmationMessage,
  variant = "default",
}: {
  action: (formData: FormData) => void | Promise<void>;
  checkInId: string;
  buttonText: string;
  confirmationMessage: string;
  variant?: ButtonVariant;
}) {
  return (
    <form
      action={action}
      onSubmit={(event) => {
        const confirmed = window.confirm(confirmationMessage);

        if (!confirmed) {
          event.preventDefault();
        }
      }}
    >
      <input type="hidden" name="checkInId" value={checkInId} />

      <Button type="submit" variant={variant}>
        {buttonText}
      </Button>
    </form>
  );
}
