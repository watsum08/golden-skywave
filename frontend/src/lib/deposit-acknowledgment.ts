export const depositTerms = "Refundable at checkout, subject to the hotel's deposit policy.";

export function depositReference(receiptNumber: string) {
  return "DEP-" + receiptNumber;
}
