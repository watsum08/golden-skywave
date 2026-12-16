import { identityKey, sameName } from "@/lib/guests";
import type { GuestChoice } from "./guest-match";

export type UploadState = {
  session: symbol;
  identity?: Record<string, string>;
  token: string;
  deadline: number;
  problem: "expired" | "missing" | null;
  isCreating: boolean;
  frontVersion: string;
  needsReview: boolean;
};

export type GuestFormState = {
  choice?: GuestChoice;
  lastProfileId?: string;
  clientId: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  nationality: string;
  dateOfBirth: string;
  primaryIdType: string;
  primaryIdNumber: string;
  primaryIdExpiresOn: string;
  seniorCitizenIdExpiresOn: string;
  freshPrimary: boolean;
  freshSenior: boolean;
  isSeniorCitizen: boolean;
  pwd: boolean;
  pwdIdNumber: string;
  pwdExpiresOn: string;
  seniorCitizenIdNumber: string;
  primaryUpload: UploadState;
  seniorUpload: UploadState;
};

export function createEmptyUpload(): UploadState {
  return {
    session: Symbol(),
    identity: undefined,
    token: "",
    deadline: 0,
    problem: null,
    isCreating: false,
    frontVersion: "",
    needsReview: false,
  };
}

export function createEmptyGuest(
  clientId: string,
): GuestFormState {
  return {
    clientId,
    firstName: "",
    lastName: "",
    phone: "",
    email: "",
    nationality: "",
    dateOfBirth: "",
    primaryIdType: "",
    primaryIdNumber: "",
    primaryIdExpiresOn: "",
    seniorCitizenIdExpiresOn: "",
    freshPrimary: false,
    freshSenior: false,
    isSeniorCitizen: false,
    pwd: false,
    pwdIdNumber: "",
    pwdExpiresOn: "",
    seniorCitizenIdNumber: "",
    primaryUpload: createEmptyUpload(),
    seniorUpload: createEmptyUpload(),
  };
}

type UploadField = "primaryUpload" | "seniorUpload";

function documentIdentity(guest: GuestFormState, field: UploadField) {
  const fields = field === "primaryUpload"
    ? ["firstName", "lastName", "primaryIdType", "primaryIdNumber"] as const
    : ["firstName", "lastName", "seniorCitizenIdNumber"] as const;
  return Object.fromEntries(fields.map(key => [key, guest[key].trim().toUpperCase()]));
}

export function updateUpload(
  guest: GuestFormState,
  field: UploadField,
  expected: UploadState,
  patch: Partial<UploadState>,
): GuestFormState {
  // A response may arrive after switching profiles or replacing a QR code.
  const current = guest[field];
  if (current.session !== expected.session) return guest;
  const upload = { ...current, ...patch };
  if (upload.frontVersion && (!upload.identity || patch.needsReview === false)) {
    upload.identity = documentIdentity(guest, field);
  }
  return { ...guest, [field]: upload };
}

function checkPhotos(guest: GuestFormState, field: UploadField, patch: Partial<GuestFormState>) {
  const upload = guest[field];
  if (!upload.identity || upload.needsReview) return;
  const identity = { ...upload.identity };
  for (const [key, value] of Object.entries(documentIdentity(guest, field))) {
    // If photos arrived first, let reception finish typing each empty field.
    if (!identity[key] && !(key in patch)) identity[key] = value;
    if (identity[key] && identity[key] !== value) {
      guest[field] = { ...upload, needsReview: true };
      return;
    }
  }
  guest[field] = { ...upload, identity };
}

export function updateGuestDetails(guest: GuestFormState, patch: Partial<GuestFormState>): GuestFormState {
  const next = { ...guest, ...patch };
  if (patch.choice) next.lastProfileId = patch.choice.id;
  // Editing the identity re-runs guest matching. Only switching the selected
  // profile should discard the guest's document sessions and expiry dates.
  if (guest.lastProfileId && guest.lastProfileId !== next.lastProfileId) {
    next.dateOfBirth = "";
    next.primaryUpload = createEmptyUpload();
    next.seniorUpload = createEmptyUpload();
    next.primaryIdExpiresOn = "";
    next.seniorCitizenIdExpiresOn = "";
    next.seniorCitizenIdNumber = "";
    next.isSeniorCitizen = false;
    next.pwd = false;
    next.pwdIdNumber = "";
    next.pwdExpiresOn = "";
    next.freshPrimary = false;
    next.freshSenior = false;
  } else {
    checkPhotos(next, "primaryUpload", patch);
    checkPhotos(next, "seniorUpload", patch);
  }
  if (("choice" in patch && !patch.choice) || !sameName(next, guest)) {
    next.freshPrimary = false;
    next.freshSenior = false;
  }
  if (!("choice" in patch) && guest.choice && identityKey(next) !== identityKey(guest)) {
    if (guest.choice.awaitingId && sameName(guest, next)) return next;
    return { ...next, ...guest.choice.filled, choice: undefined };
  }
  if (!("choice" in patch) && guest.choice?.filled) {
    const filled = { ...guest.choice.filled };
    for (const field of ["phone", "email", "nationality"] as const) {
      if (field in patch) delete filled[field];
    }
    next.choice = { ...guest.choice, filled };
  }
  return next;
}
