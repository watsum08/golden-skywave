// Only server-listed services can be posted. Prices are per unit, VAT included.
export const catalog = [
  { code: "TOWEL", label: "Extra towel", rate: "50.00", unit: "towel" },
  { code: "PILLOW", label: "Extra pillow", rate: "50.00", unit: "pillow" },
  { code: "BLANKET", label: "Extra blanket", rate: "100.00", unit: "blanket" },
  { code: "LINEN", label: "Linen change on request", rate: "150.00", unit: "change" },
  { code: "LAUNDRY", label: "Laundry", rate: "100.00", unit: "kg" },
] as const;

export const lostKeycardFee = {
  code: "LOST_KEYCARD",
  label: "Lost keycard fee",
  rate: "300.00",
  quantity: 1,
  taxMode: "INCLUSIVE",
} as const;
