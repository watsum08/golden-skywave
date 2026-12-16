export const hotelName = "Golden Sky Wave Condotel";
export const hotelWebsite = "https://goldenskywave.com/";
export const hotelEmail = "info@goldenskywave.com";
export const hotelAddress = [
  "3351 Basak-Marigondon Road, Marigondon Crossing",
  "Lapu-Lapu City, Cebu 6015, Philippines",
];
export const hotelLogoPath = "/img/goldenskywave-email-logo.png";
export const hotelLogoCid = "golden-sky-wave-email-logo";

export function escapeEmailHtml(value: string) {
  return value.replace(/[&<>"']/g, char =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}
