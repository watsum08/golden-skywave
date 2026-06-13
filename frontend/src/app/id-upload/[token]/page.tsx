import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { MobileIdUploadForm } from "./mobile-id-upload-form";

export default async function IdUploadPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;

  const session = await prisma.idUploadSession.findUnique({
    where: { token },
  });

  if (!session) {
    notFound();
  }

  if (session.expiresAt < new Date()) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md items-center justify-center p-6">
        <div className="rounded-xl border p-6 text-center">
          <h1 className="text-xl font-semibold">Upload link expired</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Please ask the receptionist to generate a new QR code.
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto min-h-screen max-w-md p-6">
      <MobileIdUploadForm
        token={token}
        initialFrontFileKey={session.idFrontFileKey}
        initialBackFileKey={session.idBackFileKey}
      />
    </main>
  );
}