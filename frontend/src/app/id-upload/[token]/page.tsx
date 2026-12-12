import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";

type PageProps = {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ uploaded?: string; error?: string }>;
};

export default async function IdUploadPage({ params, searchParams }: PageProps) {
  const { token } = await params;
  const { uploaded, error } = await searchParams;

  const session = await prisma.idUploadSession.findUnique({
    where: { token },
    select: { expiresAt: true, idFrontFileKey: true, idBackFileKey: true },
  });

  if (!session) notFound();

  const expired = session.expiresAt.getTime() <= Date.now();
  const complete = Boolean(session.idFrontFileKey && session.idBackFileKey);

  const errorMessages: Record<string, string> = {
    missing: "Please select both ID photos before sending.",
    invalid: "Only supported image files are allowed (JPEG, PNG, WebP or HEIC).",
    too_large: "Each photo must be 20 MB or smaller.",
    expired: "This QR session has expired. Please ask reception for a new QR code.",
    upload: "The upload failed. Please try again. Reception can check the server log.",
  };

  return (
    <main className="mx-auto w-full max-w-md space-y-6 p-4 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold">Upload Guest ID</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Take photos of both sides, then send them to reception.
        </p>
      </div>

      {uploaded === "1" && complete && (
        <div role="status" className="rounded-xl border border-green-500 bg-green-50 p-4 font-semibold text-green-900">
          Both ID photos were successfully sent to reception.
        </div>
      )}

      {error && errorMessages[error] && (
        <div role="alert" className="rounded-xl border border-red-500 bg-red-50 p-4 text-red-900">
          {errorMessages[error]}
        </div>
      )}

      {expired ? (
        <div className="rounded-xl border p-4">
          This QR link has expired. Ask reception to generate a new QR code.
        </div>
      ) : complete ? (
        <div className="space-y-2 rounded-xl border p-4">
          <p className="font-semibold text-green-600">✓ Front ID received</p>
          <p className="font-semibold text-green-600">✓ Back ID received</p>
          <p className="text-sm">You can return to reception.</p>
        </div>
      ) : (
        <form
          action="/api/uploads/id-photo-pair"
          method="POST"
          encType="multipart/form-data"
          className="space-y-6"
        >
          <input type="hidden" name="token" value={token} />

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
              className="block min-h-12 w-full cursor-pointer rounded-md border bg-background px-3 py-2 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-2 file:text-sm file:font-medium"
            />
          </section>

          <section className="space-y-3 rounded-xl border p-4">
            <label htmlFor="backId" className="block text-sm font-medium">
              Back of ID *
            </label>
            <input
              id="backId"
              name="back"
              type="file"
              accept="image/*"
              capture="environment"
              required
              className="block min-h-12 w-full cursor-pointer rounded-md border bg-background px-3 py-2 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-2 file:text-sm file:font-medium"
            />
          </section>

          <button
            type="submit"
            className="block min-h-14 w-full rounded-lg bg-blue-600 px-4 py-3 text-base font-semibold text-white"
          >
            Send to reception
          </button>
          <p className="text-xs text-muted-foreground">
            Keep this page open until the upload confirmation appears.
          </p>
        </form>
      )}
    </main>
  );
}