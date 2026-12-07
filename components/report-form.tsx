"use client";

import { useState, type ChangeEvent } from "react";
import { Select, categoryOptions, provinceOptions } from "@/components/ui";

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp"];

export default function ReportForm() {
  const [imageStatus, setImageStatus] = useState("");

  function validateImage(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    setImageStatus("");
    if (!file) return;
    if (!ACCEPTED_TYPES.includes(file.type)) {
      input.value = "";
      setImageStatus("Choose a JPEG, PNG or WebP image.");
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      input.value = "";
      setImageStatus("Choose an image no larger than 2 MB.");
      return;
    }
    setImageStatus("Photo selected and ready to upload.");
  }

  return (
    <form className="stack" method="post" action="/api/reports" encType="multipart/form-data">
      <Select name="category" label="Category" options={categoryOptions} />
      <label>Short title<input name="title" required minLength={5} maxLength={120} placeholder="Landslide blocks highway near the turn-off" /></label>
      <label>What is happening?<small>Describe what happened and include any details you consider relevant.</small><textarea name="description" required minLength={10} maxLength={2000} /></label>
      <Select name="province" label="Province" options={provinceOptions} />
      <label>District <small>(optional)</small><input name="district" maxLength={80} /></label>
      <label>Locality<small>Town, road or area.</small><input name="locality" required minLength={2} maxLength={120} /></label>
      <label>When did it start? <small>(optional, PNG time)</small><input type="datetime-local" name="occurred_at" /></label>
      <label>Link to supporting source <small>(optional)</small><input type="url" name="source_url" maxLength={500} placeholder="https://" /></label>
      <label>Photo evidence <small>Optional. One JPEG, PNG or WebP image, up to 2 MB. The original selected image is uploaded without re-encoding.</small>
        <input name="media" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={validateImage} />
      </label>
      {imageStatus && <p className="meta" role="status">{imageStatus}</p>}
      <button className="btn primary" type="submit">Send report</button>
    </form>
  );
}
