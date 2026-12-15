import { prisma } from "@/lib/prisma";
import { notFound } from "next/navigation";
import { IdPhotoUploadForm } from "./id-photo-upload-form";

type PageProps = {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ uploaded?: string; error?: string }>;
};

export default async function IdUploadPage({
  params,
  searchParams,
}: PageProps) {
  const { token } = await params;
  const { uploaded, error } = await searchParams;

  const session = await prisma.idUploadSession.findUnique({
    where: { token },
    select: { expiresAt: true, idFrontFileKey: true },
  });

  if (!session) notFound();

  const expired = session.expiresAt.getTime() <= Date.now();
  const complete = Boolean(session.idFrontFileKey);

  const errorMessages: Record<string, string> = {
    missing: "Select a photo of the front of the ID.",
    invalid:
      "Only supported image files are allowed (JPEG, PNG, WebP or HEIC).",
    too_large: "The photo must be 20 MB or smaller.",
    expired:
      "This QR session has expired. Please ask reception for a new QR code.",
    upload:
      "The upload failed. Please try again. Reception can check the server log.",
  };

  return (
    <main className="mx-auto w-full max-w-md space-y-6 p-4 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold">Upload Guest ID</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Take a photo of the front of the ID, then send it to reception.
        </p>
      </div>

      {uploaded === "1" && complete && (
        <div
          role="status"
          className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 font-semibold text-emerald-900 dark:text-emerald-200"
        >
          The ID photo was successfully sent to reception.
        </div>
      )}

      {error && errorMessages[error] && (
        <div
          role="alert"
          className="rounded-xl border border-destructive/50 bg-destructive/10 p-4 text-destructive"
        >
          {errorMessages[error]}
        </div>
      )}

      {expired ? (
        <div className="rounded-xl border p-4">
          This QR link has expired. Ask reception to generate a new QR code.
        </div>
      ) : complete ? (
        <div className="space-y-2 rounded-xl border p-4">
          <p className="font-semibold text-primary">✓ Front ID received</p>
          <p className="text-sm">You can return to reception.</p>
        </div>
      ) : (
        <IdPhotoUploadForm token={token}>
          <section className="space-y-3 rounded-xl border p-4">
            <label htmlFor="frontId" className="block text-sm font-medium">
              Front of ID *
            </label>
            <input
              id="frontId"
              name="front"
              type="file"
              accept="image/*"
              capture="environment"
              required
              className="block min-h-12 w-full cursor-pointer rounded-md border border-input bg-card text-card-foreground px-3 py-2 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-2 file:text-sm file:font-medium"
            />
          </section>
        </IdPhotoUploadForm>
      )}
    </main>
  );
}
