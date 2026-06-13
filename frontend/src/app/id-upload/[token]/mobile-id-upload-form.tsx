"use client";

import {
  type FormEvent,
  useEffect,
  useRef,
  useState,
} from "react";

const CLIENT_MAX_FILE_SIZE = 20 * 1024 * 1024;
const MAX_IMAGE_DIMENSION = 1600;
const JPEG_QUALITY = 0.75;

type MobileIdUploadFormProps = {
  token: string;
  initialFrontFileKey: string | null;
  initialBackFileKey: string | null;
};

type UploadResult = {
  fileKey: string;
};

type DecodedImage = {
  image: HTMLImageElement;
  width: number;
  height: number;
  cleanup: () => void;
};

export function MobileIdUploadForm({
  token,
  initialFrontFileKey,
  initialBackFileKey,
}: MobileIdUploadFormProps) {
  const [frontFile, setFrontFile] = useState<File | null>(null);
  const [backFile, setBackFile] = useState<File | null>(null);

  const [frontPreviewUrl, setFrontPreviewUrl] = useState("");
  const [backPreviewUrl, setBackPreviewUrl] = useState("");

  const [frontFileKey, setFrontFileKey] = useState(
    initialFrontFileKey ?? "",
  );

  const [backFileKey, setBackFileKey] = useState(
    initialBackFileKey ?? "",
  );

  const [isUploading, setIsUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState("");

  const frontInputRef = useRef<HTMLInputElement>(null);
  const backInputRef = useRef<HTMLInputElement>(null);
  const statusRef = useRef<HTMLDivElement>(null);

  const isComplete = Boolean(frontFileKey && backFileKey);

  useEffect(() => {
    if (!frontFile) {
      setFrontPreviewUrl("");
      return;
    }

    const objectUrl = URL.createObjectURL(frontFile);

    setFrontPreviewUrl(objectUrl);

    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [frontFile]);

  useEffect(() => {
    if (!backFile) {
      setBackPreviewUrl("");
      return;
    }

    const objectUrl = URL.createObjectURL(backFile);

    setBackPreviewUrl(objectUrl);

    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [backFile]);

  function formatFileSize(size: number) {
    return `${(size / 1024 / 1024).toFixed(2)} MB`;
  }

  function showStatus(message: string) {
    setUploadStatus(message);

    window.setTimeout(() => {
      statusRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
    }, 0);
  }

  function validateSelectedFile(file: File): string | null {
    if (file.type && !file.type.startsWith("image/")) {
      return "Only image files are allowed.";
    }

    if (file.size > CLIENT_MAX_FILE_SIZE) {
      return `The selected image is ${formatFileSize(
        file.size,
      )}. The maximum allowed size is ${formatFileSize(
        CLIENT_MAX_FILE_SIZE,
      )}.`;
    }

    return null;
  }

  function handleFrontFileChange(file: File | undefined) {
    if (!file) {
      return;
    }

    const validationError = validateSelectedFile(file);

    if (validationError) {
      setFrontFile(null);
      showStatus(validationError);
      return;
    }

    setFrontFile(file);

    // A newly selected image replaces any previously uploaded front image.
    setFrontFileKey("");

    showStatus("Front ID photo selected.");
  }

  function handleBackFileChange(file: File | undefined) {
    if (!file) {
      return;
    }

    const validationError = validateSelectedFile(file);

    if (validationError) {
      setBackFile(null);
      showStatus(validationError);
      return;
    }

    setBackFile(file);

    // A newly selected image replaces any previously uploaded back image.
    setBackFileKey("");

    showStatus("Back ID photo selected.");
  }

  async function decodeImage(file: File): Promise<DecodedImage> {
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();

    image.decoding = "async";

    try {
      await new Promise<void>((resolve, reject) => {
        image.onload = () => {
          resolve();
        };

        image.onerror = () => {
          reject(
            new Error(
              "The selected photo could not be opened by this browser.",
            ),
          );
        };

        image.src = objectUrl;
      });

      if (image.naturalWidth <= 0 || image.naturalHeight <= 0) {
        throw new Error("The selected photo has invalid dimensions.");
      }

      return {
        image,
        width: image.naturalWidth,
        height: image.naturalHeight,
        cleanup: () => {
          image.src = "";
          URL.revokeObjectURL(objectUrl);
        },
      };
    } catch (error) {
      image.src = "";
      URL.revokeObjectURL(objectUrl);

      throw error;
    }
  }

  async function compressImage(file: File): Promise<File> {
    let decodedImage: DecodedImage | null = null;

    try {
      decodedImage = await decodeImage(file);

      const scale = Math.min(
        1,
        MAX_IMAGE_DIMENSION / decodedImage.width,
        MAX_IMAGE_DIMENSION / decodedImage.height,
      );

      const outputWidth = Math.max(
        1,
        Math.round(decodedImage.width * scale),
      );

      const outputHeight = Math.max(
        1,
        Math.round(decodedImage.height * scale),
      );

      const canvas = document.createElement("canvas");

      canvas.width = outputWidth;
      canvas.height = outputHeight;

      const context = canvas.getContext("2d");

      if (!context) {
        throw new Error(
          "The browser could not prepare the photo for upload.",
        );
      }

      context.drawImage(
        decodedImage.image,
        0,
        0,
        outputWidth,
        outputHeight,
      );

      const compressedBlob = await new Promise<Blob>(
        (resolve, reject) => {
          canvas.toBlob(
            (blob) => {
              if (!blob) {
                reject(
                  new Error("The photo could not be compressed."),
                );
                return;
              }

              resolve(blob);
            },
            "image/jpeg",
            JPEG_QUALITY,
          );
        },
      );

      const originalName =
        file.name.replace(/\.[^.]+$/, "") || "guest-id";

      return new File(
        [compressedBlob],
        `${originalName}.jpg`,
        {
          type: "image/jpeg",
          lastModified: Date.now(),
        },
      );
    } catch (error) {
      console.error("Image processing failed:", error);

      if (error instanceof Error) {
        throw error;
      }

      throw new Error(
        "This photo could not be processed. Please take another photo.",
      );
    } finally {
      decodedImage?.cleanup();
    }
  }

  async function uploadIdPhoto(
    file: File,
    side: "front" | "back",
  ): Promise<UploadResult> {
    const compressedFile = await compressImage(file);

    const formData = new FormData();

    formData.append("file", compressedFile);
    formData.append("token", token);
    formData.append("side", side);

    const response = await fetch("/api/uploads/id-photo", {
      method: "POST",
      body: formData,
    });

    let result: unknown = null;

    try {
      result = await response.json();
    } catch {
      if (!response.ok) {
        throw new Error(
          `The ${side} ID upload failed. Server status: ${response.status}.`,
        );
      }

      throw new Error(
        "The server returned an invalid response.",
      );
    }

    if (!response.ok) {
      const errorMessage =
        typeof result === "object" &&
        result !== null &&
        "error" in result &&
        typeof result.error === "string"
          ? result.error
          : `The ${side} ID photo could not be uploaded.`;

      throw new Error(errorMessage);
    }

    if (
      typeof result !== "object" ||
      result === null ||
      !("fileKey" in result) ||
      typeof result.fileKey !== "string" ||
      !result.fileKey
    ) {
      throw new Error(
        `The server did not return a file key for the ${side} ID photo.`,
      );
    }

    return {
      fileKey: result.fileKey,
    };
  }

  async function sendToReception() {
    if (isUploading) {
      return;
    }

    if (!frontFile && !frontFileKey) {
      showStatus(
        "Please select or take the front ID photo first.",
      );
      return;
    }

    if (!backFile && !backFileKey) {
      showStatus(
        "Please select or take the back ID photo first.",
      );
      return;
    }

    setIsUploading(true);

    let completedFrontFileKey = frontFileKey;
    let completedBackFileKey = backFileKey;

    try {
      /*
       * Upload sequentially instead of using Promise.all().
       *
       * If the front upload succeeds but the back upload fails,
       * the successful front upload remains saved and only the
       * back photo needs to be retried.
       */

      if (frontFile) {
        showStatus(
          "Compressing and uploading the front ID photo...",
        );

        const frontResult = await uploadIdPhoto(
          frontFile,
          "front",
        );

        completedFrontFileKey = frontResult.fileKey;

        setFrontFileKey(frontResult.fileKey);
        setFrontFile(null);

        if (frontInputRef.current) {
          frontInputRef.current.value = "";
        }
      }

      if (backFile) {
        showStatus(
          "Compressing and uploading the back ID photo...",
        );

        const backResult = await uploadIdPhoto(
          backFile,
          "back",
        );

        completedBackFileKey = backResult.fileKey;

        setBackFileKey(backResult.fileKey);
        setBackFile(null);

        if (backInputRef.current) {
          backInputRef.current.value = "";
        }
      }

      if (!completedFrontFileKey || !completedBackFileKey) {
        throw new Error(
          "One or more ID photos were not uploaded.",
        );
      }

      showStatus(
        "Both ID photos were successfully sent to reception.",
      );
    } catch (error) {
      console.error("ID upload failed:", error);

      showStatus(
        error instanceof Error
          ? error.message
          : "The ID upload failed. Please try again.",
      );
    } finally {
      setIsUploading(false);
    }
  }

  function handleSubmit(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    void sendToReception();
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className="space-y-6"
    >
      <div>
        <h1 className="text-2xl font-bold">
          Upload Guest ID
        </h1>

        <p className="mt-1 text-sm text-muted-foreground">
          Take photos of the front and back, then send them
          to reception.
        </p>
      </div>

      <section className="space-y-3 rounded-xl border p-4">
        <label
          htmlFor="frontId"
          className="block text-sm font-medium"
        >
          Front of ID
        </label>

        <input
          ref={frontInputRef}
          id="frontId"
          name="frontId"
          type="file"
          accept="image/*"
          capture="environment"
          disabled={isUploading}
          onChange={(event) => {
            handleFrontFileChange(
              event.currentTarget.files?.[0],
            );
          }}
          className="block min-h-12 w-full cursor-pointer rounded-md border bg-background px-3 py-2 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-2 file:text-sm file:font-medium disabled:cursor-not-allowed disabled:opacity-50"
        />

        {frontPreviewUrl && (
          <img
            src={frontPreviewUrl}
            alt="Preview of the front of the guest ID"
            className="max-h-[450px] w-full rounded-lg border object-contain"
          />
        )}

        {frontFile && (
          <p className="text-xs text-muted-foreground">
            Selected: {frontFile.name} (
            {formatFileSize(frontFile.size)})
          </p>
        )}

        {frontFileKey && !frontFile && (
          <p className="text-sm font-medium text-green-600">
            ✓ Front ID sent
          </p>
        )}
      </section>

      <section className="space-y-3 rounded-xl border p-4">
        <label
          htmlFor="backId"
          className="block text-sm font-medium"
        >
          Back of ID
        </label>

        <input
          ref={backInputRef}
          id="backId"
          name="backId"
          type="file"
          accept="image/*"
          capture="environment"
          disabled={isUploading}
          onChange={(event) => {
            handleBackFileChange(
              event.currentTarget.files?.[0],
            );
          }}
          className="block min-h-12 w-full cursor-pointer rounded-md border bg-background px-3 py-2 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-2 file:text-sm file:font-medium disabled:cursor-not-allowed disabled:opacity-50"
        />

        {backPreviewUrl && (
          <img
            src={backPreviewUrl}
            alt="Preview of the back of the guest ID"
            className="max-h-[450px] w-full rounded-lg border object-contain"
          />
        )}

        {backFile && (
          <p className="text-xs text-muted-foreground">
            Selected: {backFile.name} (
            {formatFileSize(backFile.size)})
          </p>
        )}

        {backFileKey && !backFile && (
          <p className="text-sm font-medium text-green-600">
            ✓ Back ID sent
          </p>
        )}
      </section>

      {uploadStatus && (
        <div
          ref={statusRef}
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="rounded-md border bg-background p-3 text-sm"
        >
          {uploadStatus}
        </div>
      )}

      <button
        type="submit"
        disabled={isUploading}
        className="min-h-14 w-full touch-manipulation rounded-md bg-primary px-4 py-3 text-base font-medium text-primary-foreground shadow-sm transition-opacity disabled:cursor-not-allowed disabled:opacity-50"
        style={{
          WebkitTapHighlightColor: "transparent",
          touchAction: "manipulation",
        }}
      >
        {isUploading
          ? "Sending..."
          : "Send to reception"}
      </button>

      {isComplete && (
        <div className="rounded-xl border bg-muted p-4 text-center">
          <p className="font-semibold">
            ID photos sent.
          </p>

          <p className="mt-1 text-sm text-muted-foreground">
            You can return to the reception desk.
          </p>
        </div>
      )}
    </form>
  );
}