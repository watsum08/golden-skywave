import { isOtaPrepayment, paymentLabels } from "./payment-methods";
import { pesos } from "./reservations/calendar";
import { depositReference, depositTerms } from "./deposit-acknowledgment";
import type { ThermalReceipt } from "./thermal-receipt";
import {
  escapeEmailHtml as html, hotelAddress as address, hotelEmail as receiptContactEmail,
  hotelLogoCid as receiptLogoCid, hotelWebsite as site,
} from "./hotel-contact";

const night = new Intl.DateTimeFormat("en-PH", {
  timeZone: "UTC", month: "short", day: "numeric", year: "numeric",
});
const paid = new Intl.DateTimeFormat("en-PH", {
  timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short",
});

export function primaryReceiptGuest(receipt: ThermalReceipt) {
  return (receipt.checkIn.guests.find(entry => entry.isPrimaryGuest) ?? receipt.checkIn.guests[0])?.guest;
}

export function buildReceiptEmail(receipt: ThermalReceipt) {
  const guest = primaryReceiptGuest(receipt);
  const greeting = guest?.firstName ? "Hi " + guest.firstName + "," : "Hello,";
  const isPrepaid = isOtaPrepayment(receipt.method);
  const title = isPrepaid ? "Your prepayment acknowledgment" : "Your payment receipt";
  const intro = "Thank you for staying with us in Cebu. Here’s your payment summary. Your itemized receipt is attached.";
  const totalLabel = isPrepaid ? "Total prepaid" : "Total paid";
  const total = pesos(receipt.amount.toFixed(2));
  const deposit = receipt.depositAmount ? pesos(receipt.depositAmount.toFixed(2)) : null;
  const depositRef = depositReference(receipt.receiptNumber);
  const paidOn = paid.format(receipt.paidAt) + " Cebu";
  const room = "Room " + receipt.checkIn.room.roomNumber + " · " + (receipt.checkIn.room.name || "Accommodation");
  const detailRows = [
    ["Receipt number", receipt.receiptNumber],
    [isPrepaid ? "Recorded on" : "Payment date", paidOn],
    ["Room", room],
    ["Payment method", paymentLabels[receipt.method]],
  ];
  const itemRows = receipt.folioLines.map(line => ({
    name: line.description,
    dates: line.startsOn && line.endsOn ? night.format(line.startsOn) + " to " + night.format(line.endsOn) : "",
    amount: pesos(line.amount.toFixed(2)),
  }));
  const subject = (isPrepaid ? "Golden Sky Wave prepayment " : "Golden Sky Wave receipt ") + receipt.receiptNumber;
  const text = [
    "GOLDEN SKY WAVE", title, "", greeting, intro, "",
    ...detailRows.map(([label, value]) => label + "  " + value), "",
    ...itemRows.map(entry => entry.name + (entry.dates ? " · " + entry.dates : "") + "  " + entry.amount),
    "", totalLabel + "  " + total,
    ...(deposit ? ["", "Refundable cash deposit received  " + deposit, "Deposit reference  " + depositRef, depositTerms] : []),
    "", "Golden Sky Wave Condotel", ...address, receiptContactEmail, site,
  ].join("\n");

  return { subject, text, html: `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${html(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#151818;color:#f3efe6;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#151818;">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellspacing="0" cellpadding="0" style="width:100%;max-width:600px;background-color:#202220;border:1px solid #3c3d36;border-radius:14px;">
<tr><td style="padding:28px 28px 23px;border-bottom:1px solid #3c3d36;">
  <table role="presentation" cellspacing="0" cellpadding="0"><tr>
    <td width="64" valign="middle">
      <img src="cid:${receiptLogoCid}" width="64" height="64" alt="Golden Sky Wave logo"
        style="display:block;width:64px;height:64px;border:0;border-radius:10px;color:#dcbf83;font-size:12px;">
    </td>
    <td valign="middle" style="padding-left:16px;">
      <p style="margin:0 0 5px;color:#dcbf83;font-size:13px;font-weight:bold;letter-spacing:1.6px;">GOLDEN SKY WAVE</p>
      <p style="margin:0;color:#c7c3b9;font-size:12px;letter-spacing:1px;">MACTAN ISLAND · CEBU</p>
    </td>
  </tr></table>
</td></tr>
<tr><td style="padding:28px 28px 12px;">
  <h1 style="margin:0 0 18px;color:#f3efe6;font-size:29px;line-height:1.2;letter-spacing:-0.5px;">${html(title)}</h1>
  <p style="margin:0 0 8px;color:#e8e3d8;font-size:16px;line-height:1.55;">${html(greeting)}</p>
  <p style="margin:0 0 22px;color:#c7c3b9;font-size:15px;line-height:1.6;">${html(intro)}</p>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#292b26;border:1px solid #444338;border-radius:10px;">
  <tr><td style="padding:18px 17px 10px;color:#dcbf83;font-size:12px;font-weight:bold;letter-spacing:1px;">PAYMENT SUMMARY</td></tr>
  ${detailRows.map(([label, value]) => `<tr><td style="padding:5px 17px;color:#c7c3b9;font-size:14px;">
    <p style="margin:0;line-height:1.5;"><span style="font-weight:bold;color:#f3efe6;">${html(label)}</span><br>${html(value)}</p>
  </td></tr>`).join("")}
  <tr><td style="padding:9px 17px 0;"></td></tr>
  </table>
</td></tr>
<tr><td style="padding:9px 28px 25px;">
  <table aria-label="Itemized payment" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">
  ${itemRows.map(item => `<tr>
    <td style="padding:9px 8px 9px 0;color:#f3efe6;font-size:14px;line-height:1.5;">${html(item.name)}
      ${item.dates ? `<br><span style="font-size:12px;color:#c7c3b9;">${html(item.dates)}</span>` : ""}
    </td>
    <td align="right" style="padding:9px 0;color:#f3efe6;font-size:14px;white-space:nowrap;">${html(item.amount)}</td>
  </tr>`).join("")}
  <tr>
    <th align="left" scope="row" style="padding:15px 8px 0 0;border-top:1px solid #555040;color:#f3efe6;font-size:16px;">${html(totalLabel)}</th>
    <td align="right" style="padding:15px 0 0;border-top:1px solid #555040;color:#dcbf83;font-size:24px;font-weight:bold;white-space:nowrap;">${html(total)}</td>
  </tr>
  </table>
  ${deposit ? `<p style="margin:18px 0 0;padding:14px 16px;border:1px solid #444338;border-radius:10px;color:#c7c3b9;font-size:14px;line-height:1.55;">
    <strong style="color:#f3efe6;">Refundable cash deposit received · ${html(deposit)}</strong><br>
    Deposit reference ${html(depositRef)}<br>${html(depositTerms)}
  </p>` : ""}
</td></tr>
<tr><td style="padding:22px 28px 25px;border-top:1px solid #3c3d36;">
  <p style="margin:0 0 15px;color:#c7c3b9;font-size:14px;line-height:1.6;">We hope to welcome you back to Golden Sky Wave.</p>
  <table role="presentation" cellspacing="0" cellpadding="0"><tr>
  <td bgcolor="#dcbf83" style="border-radius:6px;"><a href="${site}" style="display:inline-block;padding:11px 18px;color:#1e211c;text-decoration:none;font-size:14px;font-weight:bold;">Visit our website</a></td>
  </tr></table>
</td></tr>
</table>
<p style="margin:16px 0 0;color:#c7c3b9;font-size:12px;line-height:1.7;">
  <strong style="color:#f3efe6;">Golden Sky Wave Condotel</strong><br>
  ${address.map(html).join("<br>")}<br>
  <a href="mailto:${receiptContactEmail}" style="color:#dcbf83;text-decoration:underline;">${receiptContactEmail}</a>
</p>
</td></tr></table>
</body>
</html>` };
}
