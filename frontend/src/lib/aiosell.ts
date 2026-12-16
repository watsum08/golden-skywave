import { z } from "zod";
import { dateOnly, iso } from "./reservations/calendar";

const base = "https://live.aiosell.com/api/v2/cm";
const code = z.string().min(1).max(200);
const room = z.object({
  room_id: code, room_name: z.string(), count: z.number().int().nonnegative(), active: z.boolean(),
  rateplans: z.array(z.object({ rateplan_id: code, rateplan_name: z.string(), occupancy: z.number().int().positive() })),
});
const propertyResponse = z.object({
  hotel_id: code, hotel_name: z.string(), currency: z.string().regex(/^[A-Z]{3}$/), timezone: z.string(),
  rooms: z.array(room),
  connected_channels: z.array(z.object({ operation: z.string(), partner_id: z.string() })).optional(),
});
const range = z.object({ startDate: z.iso.date(), endDate: z.iso.date() }).refine(data => data.startDate <= data.endDate);
const inventoryResponse = z.object({
  hotelCode: code, updates: z.array(range.and(z.object({
    rooms: z.array(z.object({ roomCode: code, available: z.number().int().nonnegative() })),
  }))),
});
const rateResponse = z.object({
  hotelCode: code, updates: z.array(range.and(z.object({
    rates: z.array(z.object({ roomCode: code, rateplanCode: code, rate: z.number().nonnegative() })),
  }))),
});

export type AiosellProperty = z.infer<typeof propertyResponse>;
type Credentials = { partnerId: string; hotelCode: string; username: string; password: string };
export class AiosellError extends Error {
  constructor(message: string, readonly authorizationStatus?: number) {
    super(message);
  }
}

export function aiosellCredentials() {
  const partnerId = process.env.AIOSELL_PARTNER_ID?.trim();
  const hotelCode = process.env.AIOSELL_HOTEL_CODE?.trim();
  const username = process.env.AIOSELL_API_USERNAME?.trim();
  const password = process.env.AIOSELL_API_PASSWORD;
  return partnerId && hotelCode && username && password?.trim() ? { partnerId, hotelCode, username, password } : null;
}

async function requestAiosell<T>(credentials: Credentials, resource: string, schema: z.ZodType<T>, filters?: object) {
  let response: Response;
  try {
    const auth = Buffer.from(`${credentials.username}:${credentials.password}`, "utf8").toString("base64");
    response = await fetch(base + resource, {
      method: filters ? "POST" : "GET", headers: { Authorization: "Basic " + auth, Accept: "application/json",
        ...(filters ? { "Content-Type": "application/json" } : {}) },
      body: filters ? JSON.stringify(filters) : undefined, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new AiosellError("Could not complete the Aiosell request. Check the sandbox calendar before retrying a push.");
  }
  const body: unknown = await response.json().catch(() => null);
  const message = z.object({ message: z.string() }).safeParse(body);
  if (response.status === 401 || response.status === 403 ||
      (response.status === 400 && message.success && /^Authentication Required!?$/i.test(message.data.message.trim())))
    throw new AiosellError("Aiosell did not authorize the PMS request. Check the partner credentials and hotel access.", response.status);
  if (!response.ok) throw new AiosellError(`Aiosell could not return this data (HTTP ${response.status}).`);
  if (typeof body === "object" && body && "success" in body && body.success === false)
    throw new AiosellError("Aiosell rejected the request. Check the hotel code and partner access.");
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new AiosellError("Aiosell returned a response the PMS could not read.");
  return parsed.data;
}

function segment(value: string) {
  if (value === "." || value === "..") throw new AiosellError("Check the Aiosell hotel code and partner ID.");
  return encodeURIComponent(value);
}

function checkHotel(expected: string, received: string) {
  if (expected.toLowerCase() !== received.toLowerCase()) throw new AiosellError("Aiosell returned data for a different hotel.");
}

export async function readAiosellProperty(credentials: Credentials) {
  const query = new URLSearchParams({ partnerId: credentials.partnerId });
  const property = await requestAiosell(credentials, `/property_details/${segment(credentials.hotelCode)}?${query}`, propertyResponse);
  checkHotel(credentials.hotelCode, property.hotel_id);
  return property;
}

function dailyValues<T>(updates: (T & { startDate: string; endDate: string })[], startDate: string, endDate: string, getValue: (update: T) => number | undefined) {
  const values = new Map<string, number>();
  for (const update of updates) {
    const value = getValue(update);
    if (value === undefined || update.endDate < startDate || update.startDate > endDate) continue;
    const first = dateOnly(update.startDate > startDate ? update.startDate : startDate);
    const last = dateOnly(update.endDate < endDate ? update.endDate : endDate);
    for (let ms = +first; ms <= +last; ms += 86_400_000) {
      const day = iso(new Date(ms));
      const previous = values.get(day);
      if (previous !== undefined && previous !== value) throw new AiosellError("Aiosell returned conflicting values for the same date.");
      values.set(day, value);
    }
  }
  return values;
}

export async function readAiosellInventory(credentials: Credentials, roomCode: string, startDate: string, endDate: string) {
  const data = await requestAiosell(credentials, `/data/${segment(credentials.partnerId)}`, inventoryResponse, {
    type: "inventory", hotelCode: credentials.hotelCode, startDate, endDate,
  });
  checkHotel(credentials.hotelCode, data.hotelCode);
  return dailyValues(data.updates, startDate, endDate, update => update.rooms.find(entry => entry.roomCode === roomCode)?.available);
}

export async function readAiosellRates(credentials: Credentials, roomCode: string, rateplanCode: string, startDate: string, endDate: string) {
  const data = await requestAiosell(credentials, `/data/${segment(credentials.partnerId)}`, rateResponse, {
    type: "rates", hotelCode: credentials.hotelCode, startDate, endDate,
  });
  checkHotel(credentials.hotelCode, data.hotelCode);
  return dailyValues(data.updates, startDate, endDate, update => update.rates.find(entry =>
    entry.roomCode === roomCode && entry.rateplanCode === rateplanCode)?.rate);
}

export const aiosellSandboxHotel = "sandbox-pms";
const aiosellSandboxPartner = "sample-pms";
const pushResponse = z.object({ success: z.literal(true), message: z.string() });
const sandboxPush = z.object({
  date: z.iso.date(), roomCode: code, rateplanCode: code,
  available: z.number().int().nonnegative(), rate: z.number().positive(),
  channel: code,
});

function sandboxCredentials(): Credentials {
  const username = process.env.AIOSELL_SANDBOX_USERNAME?.trim();
  const password = process.env.AIOSELL_SANDBOX_PASSWORD;
  if (!username || !password?.trim()) throw new AiosellError("Set the shared Aiosell sandbox username and password in the server environment.");
  return { partnerId: aiosellSandboxPartner, hotelCode: aiosellSandboxHotel, username, password };
}

export function readAiosellSandboxProperty() {
  return readAiosellProperty(sandboxCredentials());
}

export async function testAiosellSandboxPush(input: z.input<typeof sandboxPush>, onStep: (step: string) => void) {
  const parsed = sandboxPush.safeParse(input);
  if (!parsed.success) throw new AiosellError("Enter a date, mapped room and rate plan, nonnegative inventory, positive rate, and sandbox channel.");
  const { date, roomCode, rateplanCode, available, rate, channel } = parsed.data;
  const credentials = sandboxCredentials();
  const property = await readAiosellProperty(credentials);
  onStep("Read property mapping");
  const mappedRoom = property.rooms.find(room => room.active && room.room_id === roomCode);
  if (!mappedRoom?.rateplans.some(plan => plan.rateplan_id === rateplanCode))
    throw new AiosellError("Choose a room and rate plan from the shared sandbox property mapping.");
  if (available > mappedRoom.count) throw new AiosellError("The test inventory exceeds the configured sandbox room count.");
  const operations = property.connected_channels?.filter(entry => entry.partner_id === channel).map(entry => entry.operation);
  if (!operations?.includes("inventory") || !operations.includes("rates"))
    throw new AiosellError("Choose a sandbox channel mapped for both inventory and rates.");
  const restrictions = {
    stopSell: false, minimumStay: 1, maximumStay: null, closeOnArrival: false, closeOnDeparture: false,
    minimumStayArrival: null, maximumStayArrival: null, exactStayArrival: null,
    minimumAdvanceReservation: null, maximumAdvanceReservation: null,
  };
  const dates = { startDate: date, endDate: date };
  const hotelCode = credentials.hotelCode;
  const inventoryPath = `/update/${aiosellSandboxPartner}`;
  const ratesPath = `/update-rates/${aiosellSandboxPartner}`;
  const steps = [
    ["Inventory push accepted", inventoryPath, { hotelCode, updates: [{ ...dates, rooms: [{ roomCode, available }] }] }],
    ["Rate push accepted", ratesPath, { hotelCode, updates: [{ ...dates, rates: [{ roomCode, rateplanCode, rate }] }] }],
    ["Room restrictions push accepted", inventoryPath, { hotelCode, toChannels: [channel], updates: [{ ...dates, rooms: [{ roomCode, restrictions }] }] }],
    ["Rate plan restrictions push accepted", ratesPath, { hotelCode, toChannels: [channel], updates: [{ ...dates, rates: [{ roomCode, rateplanCode, restrictions }] }] }],
  ] as const;
  for (const [label, path, body] of steps) {
    await requestAiosell(credentials, path, pushResponse, body);
    onStep(label);
  }
  const [inventory, rates] = await Promise.all([
    readAiosellInventory(credentials, roomCode, date, date),
    readAiosellRates(credentials, roomCode, rateplanCode, date, date),
  ]);
  return { available: inventory.get(date) ?? null, rate: rates.get(date) ?? null,
    inventoryMatches: inventory.get(date) === available, rateMatches: rates.get(date) === rate };
}
