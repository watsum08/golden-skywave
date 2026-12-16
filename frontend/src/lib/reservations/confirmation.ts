import type { Reservation, Room } from "@prisma/client";
import { escapeEmailHtml, hotelAddress, hotelEmail, hotelLogoCid, hotelName, hotelWebsite } from "../hotel-contact";
import { nights, pesos } from "./calendar";
import { isOtaSource, sourceLabel } from "./sources";

type QuotedStay = Pick<Reservation, "arrival" | "departure" | "guestCount" | "nightlyRate">;

export function reservationSubtotal(booking: QuotedStay, roomType: Room["type"]) {
  const units = roomType === "DORM" ? booking.guestCount : 1;
  return booking.nightlyRate.mul(nights(booking.arrival, booking.departure)).mul(units).toFixed(2);
}

type ConfirmationBooking = QuotedStay & Pick<Reservation,
  "confirmationCode" | "leadFirstName" | "leadLastName" | "source" | "externalReference"> & {
    room: Pick<Room, "name" | "type">;
  };

const stayDate = new Intl.DateTimeFormat("en-PH", { timeZone: "UTC", dateStyle: "long" });

export function reservationConfirmation(booking: ConfirmationBooking) {
  const duration = nights(booking.arrival, booking.departure);
  const dorm = booking.room.type === "DORM";
  const ota = isOtaSource(booking.source);
  const details = [
    { label: "Lead guest", value: booking.leadFirstName + " " + booking.leadLastName },
    { label: "Accommodation", value: booking.room.name || (dorm ? "Dormitory bed" : "Private room") },
    { label: "Check-in", value: stayDate.format(booking.arrival) },
    { label: "Check-out", value: stayDate.format(booking.departure) },
    { label: "Nights", value: String(duration) },
    { label: dorm ? "Guests and beds" : "Guests", value: String(booking.guestCount) },
  ];
  if (ota && booking.externalReference)
    details.push({ label: sourceLabel(booking.source) + " reference", value: booking.externalReference });
  // Channel bookings may have a different guest-facing price from the PMS quote.
  if (!ota) {
    details.push(
      { label: dorm ? "Quoted rate per bed per night" : "Quoted rate per night", value: pesos(booking.nightlyRate.toFixed(2)) },
      { label: "Quoted accommodation subtotal", value: pesos(reservationSubtotal(booking, booking.room.type)) },
    );
  }
  return { code: booking.confirmationCode, details };
}

export function buildReservationEmail(booking: ConfirmationBooking) {
  const { code, details } = reservationConfirmation(booking);
  const subject = "Golden Sky Wave reservation confirmation " + code;
  const title = "Your reservation is confirmed";
  const greeting = "Hi " + booking.leadFirstName + ",";
  const intro = "Thank you for booking with Golden Sky Wave. We look forward to welcoming you to Cebu.";
  const help = "Keep your confirmation code handy for check-in. Reply to this email if you have questions about your stay.";
  const text = [
    hotelName, title, "", greeting, intro, "", "Confirmation code  " + code,
    ...details.map(({ label, value }) => label + "  " + value),
    "", help, "", hotelName, ...hotelAddress, hotelEmail, hotelWebsite,
  ].join("\n");

  return { subject, text, html: `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeEmailHtml(subject)}</title></head>
<body style="margin:0;background:#151818;color:#f3efe6;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#151818"><tr>
<td align="center" style="padding:24px 12px">
  <table role="presentation" width="600" cellspacing="0" cellpadding="0"
    style="width:100%;max-width:600px;background:#202220;border:1px solid #3c3d36;border-radius:12px">
    <tr><td style="padding:24px 26px;border-bottom:1px solid #3c3d36">
      <table role="presentation" cellspacing="0" cellpadding="0"><tr>
        <td><img src="cid:${hotelLogoCid}" width="60" height="60" alt="Golden Sky Wave logo" style="display:block;border:0"></td>
        <td style="padding-left:16px;color:#dcbf83;font-size:14px;font-weight:bold;letter-spacing:1px">GOLDEN SKY WAVE</td>
      </tr></table>
    </td></tr>
    <tr><td style="padding:24px 26px;color:#f3efe6">
      <h1 style="margin:0 0 16px;font-size:28px;line-height:1.2">${title}</h1>
      <p style="margin:0 0 8px;font-size:16px">${escapeEmailHtml(greeting)}</p>
      <p style="margin:0 0 20px;color:#c7c3b9;line-height:1.6">${intro}</p>
      <p style="margin:0;padding:14px 16px;background:#292b26;border:1px solid #444338;border-radius:8px;color:#dcbf83">
        Confirmation code<br><strong style="font-size:22px;line-height:1.5">${escapeEmailHtml(code)}</strong>
      </p>
      <table width="100%" cellspacing="0" cellpadding="0" style="margin-top:14px;color:#f3efe6;font-size:14px">
        ${details.map(({ label, value }) => `<tr>
          <th scope="row" align="left" width="42%" style="padding:10px 10px 10px 0;border-bottom:1px solid #3c3d36;color:#c7c3b9;font-weight:normal">${escapeEmailHtml(label)}</th>
          <td style="padding:10px 0;border-bottom:1px solid #3c3d36;overflow-wrap:anywhere">${escapeEmailHtml(value)}</td>
        </tr>`).join("")}
      </table>
      <p style="margin:18px 0 0;color:#c7c3b9;font-size:14px;line-height:1.6">${help}</p>
    </td></tr>
  </table>
  <p style="margin:16px 0 0;color:#c7c3b9;font-size:13px;line-height:1.65">
    <strong style="color:#f3efe6">${hotelName}</strong><br>
    ${hotelAddress.join("<br>")}<br>
    <a style="color:#dcbf83" href="mailto:${hotelEmail}">${hotelEmail}</a><br>
    <a style="color:#dcbf83" href="${hotelWebsite}">goldenskywave.com</a>
  </p>
</td></tr></table>
</body></html>` };
}
