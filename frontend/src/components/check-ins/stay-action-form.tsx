"use client";

import { useId, type ComponentProps } from "react";
import { Tooltip } from "radix-ui";

import { Button } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";

type ButtonVariant = ComponentProps<typeof SubmitButton>["variant"];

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

      <SubmitButton pendingLabel="Updating stay…" variant={variant}>
        {buttonText}
      </SubmitButton>
    </form>
  );
}

export function BlockedCheckoutButton({ reason, targetId }: { reason: string; targetId: string }) {
  const reasonId = useId();

  return (
    <Tooltip.Provider delayDuration={200}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>
          <Button type="button" aria-disabled="true" aria-describedby={reasonId} className="opacity-60"
            onClick={() => {
              const target = document.getElementById(targetId);
              target?.focus({ preventScroll: true });
              target?.scrollIntoView({ block: "start" });
            }}>
            Check out
          </Button>
        </Tooltip.Trigger>
        <span id={reasonId} className="sr-only">{reason}</span>
        <Tooltip.Portal>
          <Tooltip.Content sideOffset={6} collisionPadding={12}
            className="z-[60] max-w-64 rounded-md border bg-popover px-3 py-2 text-sm text-popover-foreground shadow-md">
            {reason}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}
