"use client";

import { useEffect, useState } from "react";

const MAX_FILE_SIZE = 20 * 1024 * 1024;

type Side = "front" | "back";

function PhotoSelector({ side, title }: { side: Side; title: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!file) {
      setPreviewUrl("");
      return;
    }

    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  return (
    <section className="space-y-3 rounded-xl border p-4">
      <label htmlFor={`${side}Id`} className="block text-sm font-medium">
        {title} *
      </label>
      <input
        id={`${side}Id`}
        name={side}
        type="file"
        accept="image/*"
        capture="environment"
        required
        onChange={(event) => {
          const selectedFile = event.currentTarget.files?.[0] ?? null;
          if (selectedFile && selectedFile.size > MAX_FILE_SIZE) {
            setFile(null);
            setError("This photo is larger than 20 MB. Choose a smaller photo.");
            event.currentTarget.value = "";
            return;
          }
          setError("");
          setFile(selectedFile);
        }}
        className="block min-h-12 w-full cursor-pointer rounded-md border bg-background px-3 py-2 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-2 file:text-sm file:font-medium disabled:cursor-not-allowed disabled:opacity-50"
      />
      {previewUrl && (
        <img
          src={previewUrl}
          alt={`Preview of the ${side} of the guest ID`}
          className="max-h-[450px] w-full rounded-lg border object-contain"
        />
      )}
      {file && (
        <p className="text-xs text-muted-foreground">
          Selected: {file.name} ({(file.size / 1024 / 1024).toFixed(2)} MB)
        </p>
      )}
      {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
    </section>
  );
}

export function PhotoSelectors() {
  return (
    <>
      <PhotoSelector side="front" title="Front of ID" />
      <PhotoSelector side="back" title="Back of ID" />
    </>
  );
}
