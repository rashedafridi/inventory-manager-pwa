import imageCompression from "browser-image-compression";

export interface ImageCompressionOptions {
  maxSizeMB?: number;
  maxWidthOrHeight?: number;
  fileType?: string;
}

export async function compressProductImage(
  file: File,
  options: ImageCompressionOptions = {}
): Promise<File> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Please select an image file.");
  }

  const allowedTypes = [
    "image/jpeg",
    "image/png",
    "image/webp",
  ];

  if (!allowedTypes.includes(file.type)) {
    throw new Error("Only JPEG, PNG and WebP images are supported.");
  }

  return imageCompression(file, {
    maxSizeMB: options.maxSizeMB ?? 0.2,
    maxWidthOrHeight: options.maxWidthOrHeight ?? 1200,
    useWebWorker: true,
    fileType: options.fileType ?? "image/webp",
  });
}