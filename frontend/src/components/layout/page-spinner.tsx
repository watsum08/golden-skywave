import { LoaderCircle } from "lucide-react";

export function PageSpinner() {
  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-0 z-[60] grid cursor-progress place-items-center bg-background/35 print:hidden"
    >
      <div className="flex items-center gap-3 rounded-xl border bg-card px-6 py-4 text-base font-medium text-card-foreground shadow-xl">
        <LoaderCircle aria-hidden="true" className="size-6 text-primary motion-safe:animate-spin" />
        Loading page…
      </div>
    </div>
  );
}
