import type { NextRequest } from "next/server";
import { isConfigured, serverEnv } from "@/lib/env";
import { currentViewer } from "@/lib/auth";
import { serviceClient } from "@/lib/supabase";
import { firstError, formToObject, reportSchema } from "@/lib/validation";
import { riskFlags } from "@/lib/safety";
import { pngLocalToIso } from "@/lib/time";
import { badForm, guard, readForm, MAX_REPORT_FORM_BYTES, redirectTo } from "@/lib/http";
import { RateLimiter } from "@/lib/rate-limit";
import { userMessage } from "@/lib/errors";

const limiter = new RateLimiter(8, 10 * 60_000);
const MAX_MEDIA_BYTES = 2 * 1024 * 1024;
const MEDIA_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

function validImageSignature(bytes: Buffer, mime: string): boolean {
  if (mime === "image/jpeg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === "image/png") return bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (mime === "image/webp") return bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  return false;
}

export async function POST(req: NextRequest) {
  const blocked = guard(req, limiter, "report");
  if (blocked) return blocked;
  if (!isConfigured()) return redirectTo(req, "/report", { error: "This site is not connected to its database yet." });
  const viewer = await currentViewer();
  if (!viewer && !serverEnv().allowAnonymousReports) return redirectTo(req, "/login", { error: "Log in to submit a report.", next: "/report" });

  const form = await readForm(req, MAX_REPORT_FORM_BYTES);
  if (!form) return badForm();
  const parsed = reportSchema.safeParse(formToObject(form));
  if (!parsed.success) return redirectTo(req, "/report", { error: firstError(parsed.error) });
  const d = parsed.data;
  const entry = form.get("media");
  const media = entry && typeof entry !== "string" && entry.size > 0 ? entry : null;

  if (media && !viewer) return redirectTo(req, "/report", { error: "Log in to attach photo evidence." });
  if (media && (media.size > MAX_MEDIA_BYTES || !MEDIA_TYPES.includes(media.type as typeof MEDIA_TYPES[number]))) {
    return redirectTo(req, "/report", { error: "Choose one JPEG, PNG or WebP image no larger than 2 MB." });
  }
  if (media && form.get("public_photo_consent") !== "yes") {
    return redirectTo(req, "/report", { error: "Confirm that you understand the photo will be publicly accessible before uploading it." });
  }

  const db = serviceClient();
  let storagePath: string | null = null;
  let mimeType: string | null = null;
  let sizeBytes: number | null = null;

  if (media && viewer) {
    const bytes = Buffer.from(await media.arrayBuffer());
    mimeType = media.type;
    sizeBytes = bytes.byteLength;
    if (!validImageSignature(bytes, mimeType)) {
      return redirectTo(req, "/report", { error: "The selected file is not a valid image. Choose a JPEG, PNG or WebP photo." });
    }
    const extension = mimeType === "image/jpeg" ? "jpg" : mimeType === "image/png" ? "png" : "webp";
    storagePath = `${viewer.id}/${crypto.randomUUID()}.${extension}`;
    const { error: uploadError } = await db.storage.from("report-media").upload(storagePath, bytes, {
      contentType: mimeType,
      cacheControl: "3600",
      upsert: false,
    });
    if (uploadError) return redirectTo(req, "/report", { error: "The photo could not be uploaded. Please try again with a smaller image or without the photo." });
  }

  const reportArgs = {
    p_user: viewer?.id ?? null,
    p_category: d.category,
    p_title: d.title,
    p_description: d.description,
    p_province: d.province,
    p_district: d.district ?? null,
    p_locality: d.locality,
    p_occurred_at: pngLocalToIso(d.occurred_at),
    p_source_url: d.source_url ?? null,
    p_risk_flags: riskFlags(d.title, d.description),
  };
  const result = media && storagePath && mimeType && sizeBytes !== null
    ? await db.rpc("submit_incident_with_media", {
        ...reportArgs,
        p_storage_path: storagePath,
        p_mime_type: mimeType,
        p_size_bytes: sizeBytes,
      })
    : await db.rpc("submit_incident", reportArgs);

  if (result.error) {
    if (storagePath) await db.storage.from("report-media").remove([storagePath]);
    return redirectTo(req, "/report", { error: userMessage(result.error.message) });
  }
  return redirectTo(req, "/report", { ok: "Your report has been published." });
}
