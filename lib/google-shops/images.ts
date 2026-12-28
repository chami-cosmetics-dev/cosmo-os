import "server-only";
import { v2 as cloudinary, type UploadApiResponse } from "cloudinary";
import sharp from "sharp";
import { prisma } from "@/lib/prisma";
import { ShopError } from "./google";

const prefix = "cosmo-os/google-shops/posts/";
const day = 86400000;
const max = 10 * 1024 * 1024;

export async function validateImage(bytes: Buffer, mime: string) {
  if (!bytes.length || bytes.length > max) throw new ShopError("Choose an image up to 10 MiB.");
  try {
    const parser = sharp(bytes, { limitInputPixels: 40000000 });
    const { format } = await parser.metadata();
    if ((format === "jpeg" || format === "png") && mime === "image/" + format) {
      await parser.resize(1, 1).toBuffer();
      return;
    }
  } catch {}
  throw new ShopError("Choose a valid JPEG or PNG.");
}

export function checkAge(createdAt: Date, scheduled?: string | null, now = Date.now()) {
  if (
    now - createdAt.getTime() >= 7 * day ||
    (scheduled && Date.parse(scheduled) > createdAt.getTime() + 6 * day)
  )
    throw new ShopError("Upload a fresh image. Schedule publication within six days of upload.");
}

export async function verifyImage(url: string, scheduled?: string | null) {
  const row = await prisma.googleShopImage.findUnique({ where: { publicUrl: url } });
  if (!row?.cloudinaryPublicId.startsWith(prefix) || !url.startsWith("https://res.cloudinary.com/"))
    throw new ShopError("Upload this image through Google shops before publishing.");
  checkAge(row.createdAt, scheduled);
  const response = await fetch(url, {
    method: "HEAD",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok || !/^image\/(jpeg|png)/.test(response.headers.get("content-type") || ""))
    throw new ShopError("The image is unavailable publicly. Upload it again.");
}

async function cleanExpired() {
  const rows = await prisma.googleShopImage.findMany({
    where: { createdAt: { lt: new Date(Date.now() - 7 * day) }, cloudinaryPublicId: { startsWith: prefix } },
    take: 100,
    orderBy: { createdAt: "asc" },
  });
  for (const row of rows) {
    if (!row.cloudinaryPublicId.startsWith(prefix)) continue;
    try {
      const result = await cloudinary.uploader.destroy(row.cloudinaryPublicId, {
        invalidate: true,
        resource_type: "image",
        type: "upload",
      });
      if (["ok", "not found"].includes(result.result))
        await prisma.googleShopImage.deleteMany({ where: { id: row.id } });
    } catch {
      /* Retain the tracking row for the next upload. */
    }
  }
}

export async function upload(request: Request) {
  if (!process.env.CLOUDINARY_URL) throw new ShopError("Cloudinary is unavailable.", 503);
  if (Number(request.headers.get("content-length")) > max + 65536)
    throw new ShopError("Image exceeds 10 MiB.", 413);
  const file = (await request.formData()).get("file");
  if (!(file instanceof File) || file.size > max) throw new ShopError("Select a JPEG or PNG up to 10 MiB.");
  const bytes = Buffer.from(await file.arrayBuffer());
  await validateImage(bytes, file.type);
  const asset = await new Promise<UploadApiResponse>((resolve, reject) => {
    cloudinary.uploader
      .upload_stream(
        { public_id: prefix + crypto.randomUUID(), type: "upload", resource_type: "image", overwrite: false },
        (err, result) => (result ? resolve(result) : reject(err)),
      )
      .end(bytes);
  });
  try {
    await prisma.googleShopImage.create({
      data: { cloudinaryPublicId: asset.public_id, publicUrl: asset.secure_url },
    });
  } catch (e) {
    await cloudinary.uploader.destroy(asset.public_id, { invalidate: true });
    throw e;
  }
  await cleanExpired().catch(() => undefined);
  return { publicUrl: asset.secure_url };
}
