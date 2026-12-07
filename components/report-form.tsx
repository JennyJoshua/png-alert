"use client";

import { useState, type ChangeEvent } from "react";
import { Select, categoryOptions, provinceOptions } from "@/components/ui";

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp"];

function canvasBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Could not process this image.")), "image/jpeg", quality);
  });
}

export default function ReportForm() {
  const [imageStatus, setImageStatus] = useState("");
  const [processing, setProcessing] = useState(false);

  async function prepareImage(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    setImageStatus("");
    if (!file) return;
    if (file.size > 12 * 1024 * 1024) {
      input.value = "";
      setImageStatus("Choose an image smaller than 12 MB before compression.");
      return;
    }
    if (!ACCEPTED_TYPES.includes(file.type)) {
      input.value = "";
      setImageStatus("Choose a JPEG, PNG or WebP image.");
      return;
    }
    setProcessing(true);
    try {
      if (typeof createImageBitmap !== "function") throw new Error("Image preparation is not supported by this browser. Please try a recent browser.");
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Could not prepare this image.");
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();

      let blob = await canvasBlob(canvas, 0.82);
      for (const quality of [0.72, 0.62, 0.52]) {
        if (blob.size <= MAX_IMAGE_BYTES) break;
        blob = await canvasBlob(canvas, quality);
      }
      if (blob.size > MAX_IMAGE_BYTES) throw new Error("This image is still larger than 2 MB after compression. Choose a smaller image.");
      const baseName = file.name.split(".").slice(0, -1).join(".") || "report-evidence";
      const prepared = new File([blob], baseName + ".jpg", { type: "image/jpeg", lastModified: Date.now() });
      const transfer = new DataTransfer();
      transfer.items.add(prepared);
      input.files = transfer.files;
      setImageStatus("Image prepared and location metadata removed. Ready to upload.");
    } catch (error) {
      input.value = "";
      setImageStatus(error instanceof Error ? error.message : "Could not prepare this image.");
    } finally {
      setProcessing(false);
    }
  }

  return (
    <form className="stack" method="post" action="/api/reports" encType="multipart/form-data">
      <Select name="category" label="Category" options={categoryOptions} />
      <label>Short title<input name="title" required minLength={5} maxLength={120} placeholder="Landslide blocks highway near the turn-off" /></label>
      <label>What is happening?<small>Facts only: what, where, and what you saw. No names of people, no phone numbers.</small><textarea name="description" required minLength={10} maxLength={2000} /></label>
      <Select name="province" label="Province" options={provinceOptions} />
      <label>District <small>(optional)</small><input name="district" maxLength={80} /></label>
      <label>Locality<small>Town, road or area. Do not give a home address.</small><input name="locality" required minLength={2} maxLength={120} /></label>
      <label>When did it start? <small>(optional, PNG time)</small><input type="datetime-local" name="occurred_at" /></label>
      <label>Link to supporting source <small>(optional)</small><input type="url" name="source_url" maxLength={500} placeholder="https://" /></label>
      <label>Photo evidence <small>Optional. One JPEG, PNG or WebP image. It is compressed to 1600px and stripped of location metadata before upload; maximum 2 MB.</small>
        <input name="media" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={prepareImage} disabled={processing} />
      </label>
      {imageStatus && <p className="meta" role="status">{imageStatus}</p>}
      <p className="meta">Reports about crime, tribal conflict, political violence or named people are not published here. Uploaded photos remain private while the report is awaiting review.</p>
      <button className="btn primary" type="submit" disabled={processing}>{processing ? "Preparing photo…" : "Send for review"}</button>
    </form>
  );
}
