"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { QrDocumentUpload } from "./qr-document-upload";

export function SignedCheckInFormUpload({ checkInId, formId }: { checkInId: string; formId: string }) {
  const [uploadedId, setUploadedId] = useState(formId);
  const router = useRouter();
  const handleUpload = useCallback((id: string) => {
    setUploadedId(id);
    if (id) router.refresh();
  }, [router]);
  return <QrDocumentUpload kind="signedForm" checkInId={checkInId} uploadedId={uploadedId}
    onUploaded={handleUpload} disabled={false} />;
}
