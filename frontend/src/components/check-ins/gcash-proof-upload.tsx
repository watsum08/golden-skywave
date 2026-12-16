"use client";

import { QrDocumentUpload } from "./qr-document-upload";

export function GcashProofUpload({ checkInId, proofId, onProof, disabled }: {
  checkInId: string;
  proofId: string;
  onProof: (id: string) => void;
  disabled: boolean;
}) {
  return <QrDocumentUpload kind="gcash" checkInId={checkInId} uploadedId={proofId} onUploaded={onProof} disabled={disabled} />;
}
