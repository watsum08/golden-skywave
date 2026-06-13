// components/layout/page-container.tsx

import type { ReactNode } from "react";

type PageContainerProps = {
  children: ReactNode;
};

export function PageContainer({ children }: PageContainerProps) {
  return <main className="mx-auto w-full max-w-[1600px] px-8">{children}</main>;
}