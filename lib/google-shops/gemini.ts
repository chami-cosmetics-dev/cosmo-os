import { z } from "@/lib/validation";
import { google, resolveLocation, ShopError, v4 } from "./google";
import { validateImage } from "./images";

type Part = { text: string } | { inlineData: { mimeType: string; data: string } };
export async function generate(model: string, contents: unknown, instruction?: string) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new ShopError("Configure Gemini to use this feature.", 503);
  const response = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/" +
      encodeURIComponent(model) +
      ":generateContent",
    {
      method: "POST",
      headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({
        contents,
        systemInstruction: instruction ? { parts: [{ text: instruction }] } : undefined,
      }),
      signal: AbortSignal.timeout(60000),
    },
  );
  if (!response.ok)
    throw new ShopError(
      response.status === 429
        ? "Gemini rate limit reached. Please retry later."
        : "Gemini could not generate a response.",
      response.status,
    );
  const result = await response.json();
  const text = result.candidates?.[0]?.content?.parts
    ?.map((p: { text?: string }) => p.text)
    .join("")
    .trim();
  if (!text) throw new ShopError("Gemini returned no text.", 502);
  return String(text);
}

const model = z
  .enum([
    "gemini-3.5-flash",
    "gemini-3.1-flash-lite",
    "gemini-3.0-flash",
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
  ])
  .optional();
const prompt = z.string().max(20000).nullish();
async function draft(parts: Part[], choice?: string) {
  return generate(choice || process.env.GEMINI_MODEL || "gemini-2.5-flash", [{ role: "user", parts }]);
}

export async function generatePost(input: unknown) {
  const p = z
    .object({
      imageBase64: z.string().max(14000000),
      mimeType: z.enum(["image/jpeg", "image/png"]),
      postType: z.enum(["STANDARD", "UPDATE", "EVENT", "OFFER"]),
      customPrompt: prompt,
      geminiModel: model,
    })
    .parse(input);
  await validateImage(Buffer.from(p.imageBase64, "base64"), p.mimeType);
  const reply = await draft(
    [
      {
        text: `Create a Google Business Profile ${p.postType} post from this image. ${p.customPrompt || ""}
    Return only JSON with title (up to 10 words) and content (up to 1500 characters).`,
      },
      { inlineData: { mimeType: p.mimeType, data: p.imageBase64 } },
    ],
    p.geminiModel,
  );
  try {
    return z
      .object({ title: z.string(), content: z.string() })
      .parse(JSON.parse(reply.replace(/^```(?:json)?|```$/gi, "")));
  } catch {
    return { title: "", content: reply };
  }
}

async function photo(url: string): Promise<Part | null> {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || !parsed.hostname.endsWith(".googleusercontent.com") || parsed.port)
      return null;
    const res = await fetch(parsed, { redirect: "error", signal: AbortSignal.timeout(5000) });
    const mimeType = res.headers.get("content-type")?.split(";")[0];
    if (!res.ok || !mimeType?.startsWith("image/") || Number(res.headers.get("content-length")) > 5000000)
      return null;
    const bytes = await res.arrayBuffer();
    if (bytes.byteLength > 5000000) return null;
    return { inlineData: { data: Buffer.from(bytes).toString("base64"), mimeType } };
  } catch {
    return null;
  }
}
const review = z.string().regex(/^accounts\/\d+\/locations\/\d+\/reviews\/[\w-]+$/);
export async function reply(action: string, input: unknown) {
  if (action === "reviews/post") {
    const data = z
      .object({ email: z.email(), reviewName: review, replyText: z.string().trim().min(1).max(4096) })
      .parse(input);
    const target = await resolveLocation(data.reviewName, data.email);
    return google(target.email, v4 + data.reviewName + "/reply", "PUT", { comment: data.replyText });
  }
  const data = z
    .object({
      email: z.email(),
      locationName: z.string().max(255),
      reviewId: review.optional(),
      reviewerName: z.string().max(512),
      reviewText: z.string().max(20000),
      starRating: z.union([z.string().max(30), z.number()]).nullish(),
      reviewPhotos: z.array(z.string().max(4096)).default([]),
      customInstruction: prompt,
      geminiModel: model,
    })
    .parse(input);
  const target = await resolveLocation(data.locationName, data.email);
  if (action === "reviews/reply" && !data.reviewId?.startsWith(target.parent + "/reviews/"))
    throw new ShopError("Review does not belong to this location.");
  const photos = await Promise.all(data.reviewPhotos.slice(0, 5).map(photo));
  const aiReply = await draft(
    [
      {
        text: `Write only a warm, professional Google review reply. Invite the reviewer back. Consider attached photos. ${data.customInstruction || ""}
  Reviewer: ${data.reviewerName}. Rating: ${data.starRating || "unknown"}. Review: ${data.reviewText}`,
      },
      ...photos.filter((p): p is Part => !!p),
    ],
    data.geminiModel,
  );
  if (action === "reviews/reply")
    await google(target.email, v4 + data.reviewId + "/reply", "PUT", { comment: aiReply });
  return { aiReply };
}
