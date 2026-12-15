export const staffAccountSelect = {
  firstName: true, lastName: true, email: true, removedAt: true,
} as const;

export function StaffAccount({ account }: {
  account: { firstName: string; lastName: string; email: string | null; removedAt: Date | null };
}) {
  return <>
    <span>{account.firstName} {account.lastName}</span>
    {(account.email || account.removedAt) && (
      <span className="block break-all text-xs font-normal text-muted-foreground">
        {account.removedAt ? "Removed staff account" : account.email}
      </span>
    )}
  </>;
}
