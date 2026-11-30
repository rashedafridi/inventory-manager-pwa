import {
  deleteObject,
  getDownloadURL,
  ref,
  uploadBytes,
} from "firebase/storage";

import { getFirebaseStorage, getFirebaseAuth } from "@/lib/firebase/client";
import { compressProductImage } from "@/utils/image-compression";
const enum provider {
  firebase = "firebase",
  cloudflareR2 = "cloudflare",
}
async function getAccessToken(): Promise<string> {
  const auth = getFirebaseAuth();
  const user = auth.currentUser;
  if (!user) throw new Error("user not found.");
  return  user.getIdToken();
}
async function uploadToR2(uploadUrl: string, file: File) {
  // Do NOT use FormData — send the raw File/Blob directly as the body
  const response = await fetch(uploadUrl, {
    method: "PUT",
    headers: {
      "Content-Type": "image/webp", // Must match PutObjectCommand.ContentType
      "Cache-Control": "public, max-age=31536000, immutable", // Must match PutObjectCommand.CacheControl
    },
    body: file,
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`R2 upload failed (${response.status}): ${errorText}`);
  }

  return response;
}

export async function uploadProductImage(
  userId: string,
  productId: string,
  file: File,
): Promise<{ path: string; url: string }> {
  // compress
  // console.log("compressing image", );
  const ctime = Date.now();
  const compressed = await compressProductImage(file);
  console.log("compressing image done  ", (Date.now() - ctime) / 1000);

  const safeFileName = `${crypto.randomUUID()}.webp`;
  const path = `product-images/${userId}/${productId}/${safeFileName}`;
  // upload
  if (process.env.NEXT_PUBLIC_IMAGE_PROVIDER === provider.firebase) {
    const storageRef = ref(getFirebaseStorage(), path);

    await uploadBytes(storageRef, compressed, {
      contentType: "image/webp",
      customMetadata: {
        productId,
        uploadedBy: userId,
      },
    });

    const url = await getDownloadURL(storageRef);

    return { path, url };
  } else if (process.env.NEXT_PUBLIC_IMAGE_PROVIDER === provider.cloudflareR2) {
    // 1. Ask your Cloudflare Worker for the presigned uploadUrl
    const workerUrl = process.env.NEXT_PUBLIC_IMAGE_R2_API_URL;
    if (!workerUrl) {
      throw new Error("Image storage API URL is not configured.");
    }
    const token = await getAccessToken();
    const res = await fetch(`${workerUrl}/images/upload-url`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ path, contentType: "image/webp"}),
    });
    const { uploadUrl,  url, expiresIn } = await res.json();
    console.log('{ uploadUrl, path, url, expiresIn } :>> ', { uploadUrl, url, expiresIn });
    // 2. Upload the file straight to R2
    // await uploadToR2(uploadUrl, file);

    const response = await fetch(uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Type": "image/webp", // Must match PutObjectCommand.ContentType
        "Cache-Control": "public, max-age=31536000, immutable", // Must match PutObjectCommand.CacheControl
      },
      body: compressed,
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.log('errorText :>> ', errorText);
      throw new Error(`R2 upload failed (${response.status}): ${errorText}`);
    }

    console.log("Uploaded! File available at:", url);
    return { path, url };
  } else {
    console.error("no Image provider specified");
    return { path: "", url: "" };
  }
}

export async function deleteProductImage(path: string): Promise<void> {
  if (process.env.NEXT_PUBLIC_IMAGE_PROVIDER === provider.cloudflareR2) {
    const workerUrl = process.env.NEXT_PUBLIC_IMAGE_R2_API_URL;
    if (!workerUrl) {
      throw new Error("Image storage API URL is not configured.");
    }

    const token = await getAccessToken();

    const response = await fetch(`${workerUrl}/images/delete`, {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ path }),
    });

    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.error || "Image deletion failed.");
    }
  } else{
    await deleteObject(ref(getFirebaseStorage(), path));
  }
  
}
