"use client";

import NextLink, { useLinkStatus } from "next/link";
import type { ComponentProps } from "react";
import { createPortal } from "react-dom";
import { PageSpinner } from "./page-spinner";

function NavigationProgress() {
  const { pending } = useLinkStatus();
  // Keep the status outside the anchor and any scrolling tables or sticky headers.
  return pending ? createPortal(<PageSpinner />, document.body) : null;
}

export default function Link({ children, ...props }: ComponentProps<typeof NextLink>) {
  return (
    <NextLink {...props}>
      {children}
      <NavigationProgress />
    </NextLink>
  );
}
