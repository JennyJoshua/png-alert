import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb, newUser, as, submit, moderate } from "./db-helpers";

let db: PGlite;
beforeEach(async () => { db = await freshDb(); }, 30000);

const publicRows = (q = "select * from public_incidents") => as(db, "anon", async () => (await db.query<any>(q)).rows);
const vote = (user: string, id: string, kind: "confirm" | "dispute", reason: string | null = null) =>
  as(db, "service_role", () => db.query("select cast_confirmation($1,$2,$3,$4)", [user, id, kind, reason]));

describe("private report media storage", () => {
  it("creates a private bucket with the same image types and 2 MB limit as the media table", async () => {
    const bucket = (await db.query<any>("select id, public, file_size_limit, allowed_mime_types from storage.buckets where id='report-media'")).rows[0];
    expect(bucket).toEqual({
      id: "report-media",
      public: false,
      file_size_limit: 2097152,
      allowed_mime_types: ["image/jpeg", "image/png", "image/webp"],
    });
  });

  it("creates a published incident and its media metadata in one database transaction", async () => {
    const reporter = await newUser(db);
    const path = `${reporter}/11111111-1111-4111-8111-111111111111.jpg`;
    const id = (await as(db, "service_role", () => db.query<any>(
      "select submit_incident_with_media($1,'roads_transport','Landslide on highway','Road is blocked near the turn-off, vehicles are turning back.','Western Highlands',null,'Kagamuga',null,null,'{}',$2,'image/jpeg',4096)",
      [reporter, path]
    ))).rows[0].submit_incident_with_media;
    const media = (await db.query<any>("select incident_id, storage_path, mime_type, size_bytes from media where incident_id=$1", [id])).rows[0];
    expect(media).toEqual({ incident_id: id, storage_path: path, mime_type: "image/jpeg", size_bytes: 4096 });
    expect(await publicRows()).toHaveLength(1);
    expect((await publicRows())[0]).toMatchObject({ title: "Landslide on highway", trust_label: "community_report" });
  });

  it("rejects invalid media paths, types and sizes without creating an incident", async () => {
    const reporter = await newUser(db);
    const submitWith = (path: string, mime: string, size: number) => as(db, "service_role", () => db.query(
      "select submit_incident_with_media($1,'roads_transport','Landslide on highway','Road is blocked near the turn-off, vehicles are turning back.','Western Highlands',null,'Kagamuga',null,null,'{}',$2,$3,$4)",
      [reporter, path, mime, size]
    ));
    await expect(submitWith("someone-else/11111111-1111-4111-8111-111111111111.jpg", "image/jpeg", 1024)).rejects.toThrow(/invalid_media_path/);
    await expect(submitWith(`${reporter}/11111111-1111-4111-8111-111111111111.pdf`, "application/pdf", 1024)).rejects.toThrow(/invalid_media_path|invalid_media/);
    await expect(submitWith(`${reporter}/11111111-1111-4111-8111-111111111111.jpg`, "image/jpeg", 2097153)).rejects.toThrow(/invalid_media/);
    expect((await db.query("select id from incidents")).rows).toHaveLength(0);
  });

  it("rejects contact details through the media RPC before persisting an incident or media metadata", async () => {
    const reporter = await newUser(db);
    await expect(as(db, "service_role", () => db.query(
      "select submit_incident_with_media($1,'roads_transport','Call 71234567 for help','Road is blocked near the turn-off, vehicles are turning back.','Western Highlands',null,'Kagamuga',null,null,'{}',$2,'image/jpeg',4096)",
      [reporter, `${reporter}/11111111-1111-4111-8111-111111111111.jpg`]
    ))).rejects.toThrow(/contact_info_not_allowed/);
    expect((await db.query("select id from incidents")).rows).toHaveLength(0);
    expect((await db.query("select id from media")).rows).toHaveLength(0);
  });

  it("allows the media submission RPC only to service_role", async () => {
    const signature = "public.submit_incident_with_media(uuid,incident_category,text,text,text,text,text,timestamp with time zone,text,text[],text,text,integer)";
    const grants = (await db.query<any>(
      "select has_function_privilege('anon',$1,'EXECUTE') as anon_exec, has_function_privilege('authenticated',$1,'EXECUTE') as authenticated_exec, has_function_privilege('service_role',$1,'EXECUTE') as service_exec",
      [signature]
    )).rows[0];
    expect(grants).toEqual({ anon_exec: false, authenticated_exec: false, service_exec: true });
  });

  it("allows the incident submission RPC only to service_role", async () => {
    const signature = "public.submit_incident(uuid,public.incident_category,text,text,text,text,text,timestamp with time zone,text,text[])";
    const grants = (await db.query<any>(
      "select has_function_privilege('anon',$1,'EXECUTE') as anon_exec, has_function_privilege('authenticated',$1,'EXECUTE') as authenticated_exec, has_function_privilege('service_role',$1,'EXECUTE') as service_exec",
      [signature]
    )).rows[0];
    expect(grants).toEqual({ anon_exec: false, authenticated_exec: false, service_exec: true });
  });
});

describe("automatic community report publishing", () => {
  it("rejects contact details and only exposes explicit public text", async () => {
    const reporter = await newUser(db);
    await expect(as(db, "service_role", () => db.query(
      "select submit_incident($1,'roads_transport','Call 71234567 for help','Road is blocked near the turn-off.','Western Highlands',null,'Kagamuga',null,null,'{}')",
      [reporter]
    ))).rejects.toThrow(/contact_info_not_allowed/);

    const id = (await as(db, "service_role", () => db.query<any>(
      "select submit_incident($1,'roads_transport','Landslide blocks highway','Road is blocked near the turn-off, vehicles are turning back.','Western Highlands',null,'Kagamuga',null,null,'{}')",
      [reporter]
    ))).rows[0].submit_incident;
    const row = (await publicRows("select title, summary from public_incidents where id = '" + id + "'"))[0];
    expect(row).toEqual({
      title: "Landslide blocks highway",
      summary: "Road is blocked near the turn-off, vehicles are turning back.",
    });

    const pending = await submit(db, reporter, "A second road closure report", "Elsewhere");
    await db.query("update incidents set public_title = null, public_summary = null where id = $1", [pending]);
    await expect(db.query("update incidents set review_status = 'published', published_at = now() where id = $1", [pending]))
      .rejects.toThrow(/public_wording_required/);
  });

  it("requires moderator-written public wording before approving a pending incident", async () => {
    const reporter = await newUser(db), mod = await newUser(db, "moderator");
    const id = await submit(db, reporter);
    await expect(as(db, "service_role", () => db.query(
      "select moderate_incident($1,$2,'approve',null,null,null,'{}'::jsonb)", [mod, id]
    ))).rejects.toThrow(/public_wording_required/);
    await moderate(db, mod, id, "approve", null, "Landslide blocks Highlands Highway", "Road is blocked near the turn-off.");
    expect(await publicRows()).toHaveLength(1);
  });


  it("publishes a submitted report immediately without moderator approval", async () => {
    const reporter = await newUser(db);
    const id = (await as(db, "service_role", () => db.query<any>(
      "select submit_incident($1,'roads_transport','Road closed after tribal fight','The road is blocked near the settlement and traffic cannot pass.','Western Highlands',null,'Kagamuga',null,null,'{conflict}')",
      [reporter]
    ))).rows[0].submit_incident;
    const row = (await publicRows("select * from public_incidents where id = '" + id + "'"))[0];
    expect(row).toMatchObject({
      title: "Road closed after tribal fight",
      summary: "The road is blocked near the settlement and traffic cannot pass.",
      trust_label: "community_report",
    });
    const stored = (await db.query<any>("select review_status, published_at from incidents where id=$1", [id])).rows[0];
    expect(stored.review_status).toBe("published");
    expect(stored.published_at).not.toBeNull();
  });
});

describe("report -> moderation -> public feed", () => {
  it("keeps a new report out of the public feed until a moderator approves it, and audits the action", async () => {
    const reporter = await newUser(db), mod = await newUser(db, "moderator");
    const id = await submit(db, reporter);
    expect(await publicRows()).toHaveLength(0);

    await moderate(db, mod, id, "approve", null, "Landslide on Highlands Highway near Kagamuga");
    const rows = await publicRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ title: "Landslide on Highlands Highway near Kagamuga", trust_label: "community_report", is_current: true, province: "Western Highlands" });

    // The moderator dashboard uses service_role to read this same public view.
    const serviceRows = await as(db, "service_role", async () =>
      (await db.query<any>("select id from public_incidents")).rows
    );
    expect(serviceRows.map((row) => row.id)).toEqual([id]);

    const audit = (await db.query<any>("select actor_id, action from moderation_actions where target_id = $1", [id])).rows;
    expect(audit).toEqual([{ actor_id: mod, action: "approve" }]);
  });

  it("edits the public title without altering the original submitted text", async () => {
    const reporter = await newUser(db), mod = await newUser(db, "moderator");
    const id = await submit(db, reporter);
    await moderate(db, mod, id, "approve");
    await moderate(db, mod, id, "edit", null, "Clearer public title here");
    const orig = (await db.query<any>("select title, public_title from incidents where id=$1", [id])).rows[0];
    expect(orig).toEqual({ title: "Landslide blocks Highlands Highway", public_title: "Clearer public title here" });
  });

  it("requires a reason to reject, and reject keeps the item private", async () => {
    const reporter = await newUser(db), mod = await newUser(db, "moderator");
    const id = await submit(db, reporter);
    await expect(moderate(db, mod, id, "reject")).rejects.toThrow(/reason_required/);
    await moderate(db, mod, id, "reject", "Duplicate of an earlier notice");
    expect(await publicRows()).toHaveLength(0);
  });

  it("requires a reason to publish an item carrying risk flags", async () => {
    const reporter = await newUser(db), mod = await newUser(db, "moderator");
    const id = await submit(db, reporter, "Road closed after tribal fight", "Kagamuga", ["conflict"]);
    await expect(moderate(db, mod, id, "approve")).rejects.toThrow(/reason_required/);
    await moderate(db, mod, id, "approve", "Rewritten to describe road status only");
    expect(await publicRows()).toHaveLength(1);
  });

  it("rejects moderation by a non-moderator", async () => {
    const reporter = await newUser(db);
    const id = await submit(db, reporter);
    await expect(moderate(db, reporter, id, "approve")).rejects.toThrow(/forbidden/);
  });

  it("merges a duplicate into a published incident", async () => {
    const [a, b, mod] = [await newUser(db), await newUser(db), await newUser(db, "moderator")];
    const first = await submit(db, a), second = await submit(db, b);
    const flagged = (await db.query<any>("select possible_duplicate_of from incidents where id=$1", [second])).rows[0];
    expect(flagged.possible_duplicate_of).toBe(first);
    await moderate(db, mod, first, "approve");
    await moderate(db, mod, second, "merge", "Same landslide, reported twice", null, null, { merge_into: first });
    expect(await publicRows()).toHaveLength(1);
  });
});

describe("moderator-authored public text privacy", () => {
  it("does not expose raw legacy text between the view and privacy migrations", async () => {
    db = await freshDb(false);
    const reporter = await newUser(db);
    const id = await submit(db, reporter, "Reporter-only private headline", "Reporter-only private details.");
    await db.query(
      "update incidents set public_title = null, public_summary = null, review_status = 'published', published_at = now() where id = $1",
      [id]
    );

    const beforePrivacyMigration = (await publicRows(
      "select title, summary from public_incidents where id = '" + id + "'"
    ))[0];
    expect(beforePrivacyMigration).toEqual({
      title: "Community report",
      summary: "Public details are unavailable.",
    });
    expect(JSON.stringify(beforePrivacyMigration)).not.toContain("Reporter-only");

    await db.exec(readFileSync(join(process.cwd(), "supabase/migrations/20261209100000_prevent_unreviewed_report_text.sql"), "utf8"));
    const afterPrivacyMigration = (await publicRows(
      "select title, summary from public_incidents where id = '" + id + "'"
    ))[0];
    expect(afterPrivacyMigration).toEqual(beforePrivacyMigration);
  });

  it("backfills legacy published reports with generic wording, never raw reporter text", async () => {
    db = await freshDb(false);
    const reporter = await newUser(db);
    const id = await submit(db, reporter, "Reporter-only private headline", "Kagamuga");
    await db.query(
      "update incidents set title = $2, description = $3, public_title = null, public_summary = null, review_status = 'published', published_at = now() where id = $1",
      [id, "Reporter-only private headline", "Reporter-only private details that were never approved."]
    );
    await db.exec(readFileSync(join(process.cwd(), "supabase/migrations/20261209100000_prevent_unreviewed_report_text.sql"), "utf8"));
    const row = (await publicRows("select title, summary from public_incidents where id = '" + id + "'"))[0];
    expect(row).toEqual({ title: "Community report", summary: "Public details are unavailable." });
    expect(JSON.stringify(row)).not.toContain("Reporter-only");
  });

  it("database constraints reject contact details in public incident and source text", async () => {
    const reporter = await newUser(db);
    const incident = await submit(db, reporter);
    await expect(as(db, "service_role", () => db.query(
      "update incidents set public_title = 'Call 71234567 for help' where id = $1", [incident]
    ))).rejects.toThrow(/incidents_public_title_no_contact/);
    await expect(as(db, "service_role", () => db.query(
      "update incidents set public_summary = 'Email help@example.org for details' where id = $1", [incident]
    ))).rejects.toThrow(/incidents_public_summary_no_contact/);

    const source = (await as(db, "service_role", () => db.query<any>(
      "select submit_source_item($1,'facebook','https://facebook.com/example/1','https://facebook.com/example/1','A source context with enough words','Western Highlands',null,'Mount Hagen',null,'{}')",
      [reporter]
    ))).rows[0].submit_source_item;
    await expect(as(db, "service_role", () => db.query(
      "update source_items set title = 'Call 71234567 now' where id = $1", [source]
    ))).rejects.toThrow(/source_items_title_no_contact/);
    await expect(as(db, "service_role", () => db.query(
      "update source_items set summary = 'Email help@example.org for details' where id = $1", [source]
    ))).rejects.toThrow(/source_items_summary_no_contact/);
  });
});

describe("confirmation, staleness and trust labels", () => {
  async function published() {
    const reporter = await newUser(db), mod = await newUser(db, "moderator");
    const id = await submit(db, reporter);
    await moderate(db, mod, id, "approve");
    return { id, reporter, mod };
  }

  it("confirming moves last_confirmed_at but never reported_at", async () => {
    const { id } = await published();
    const before = (await db.query<any>("select reported_at from incidents where id=$1", [id])).rows[0].reported_at;
    await vote(await newUser(db), id, "confirm");
    const row = (await publicRows("select * from public_incidents"))[0];
    expect(new Date(row.reported_at).getTime()).toBe(new Date(before).getTime());
    expect(row.last_confirmed_at).not.toBeNull();
    expect(row.confirm_count).toBe(1);
    expect(row.trust_label).toBe("community_report"); // clicks alone never corroborate
  });

  it("blocks self-confirmation and repeat votes from one account", async () => {
    const { id, reporter } = await published();
    await expect(vote(reporter, id, "confirm")).rejects.toThrow(/own_report/);
    const other = await newUser(db);
    await vote(other, id, "dispute", "Road was cleared this morning");
    await expect(vote(other, id, "confirm")).rejects.toThrow(/already_voted/);
  });

  it("marks an unconfirmed road report stale after its window and revives it on a fresh confirmation", async () => {
    const { id } = await published();
    await db.query("update incidents set reported_at = now() - interval '13 hours' where id=$1", [id]);
    let row = (await publicRows())[0];
    expect(row).toMatchObject({ is_stale: true, is_current: false, trust_label: "stale" });
    await vote(await newUser(db), id, "confirm");
    row = (await publicRows())[0];
    expect(row).toMatchObject({ is_stale: false, is_current: true });
  });

  it("keeps history after resolution and refuses further votes", async () => {
    const { id, mod } = await published();
    await moderate(db, mod, id, "resolve", "Road reopened per transport operator");
    const row = (await publicRows())[0];
    expect(row).toMatchObject({ trust_label: "resolved", is_current: false });
    await expect(vote(await newUser(db), id, "confirm")).rejects.toThrow(/not_active/);
  });

  it("distinguishes official source from officially confirmed and requires evidence for both", async () => {
    const { id, mod } = await published();
    await expect(moderate(db, mod, id, "mark_official_source")).rejects.toThrow(/authority_required/);
    const extra = { authority_name: "Example Roads Authority", authority_source_url: "https://example.org/notice/1" };
    await moderate(db, mod, id, "mark_official_source", null, null, null, extra);
    expect((await publicRows())[0].trust_label).toBe("official_source");
    await expect(moderate(db, mod, id, "confirm_official", "Notice 1", null, null, extra)).rejects.toThrow(/authority_required/);
    await moderate(db, mod, id, "confirm_official", "Notice 1 states route closed", null, null, { ...extra, confirmed_at: "2026-11-04T01:00:00Z" });
    expect((await publicRows())[0].trust_label).toBe("officially_confirmed");
  });

  it("treats news/notice items as archive unless they carry a validity period", async () => {
    const reporter = await newUser(db), mod = await newUser(db, "moderator");
    const id = (await as(db, "service_role", () => db.query<any>(
      "select submit_incident($1,'official_notices','Market closed for repairs','The central market will be closed while the roof is repaired.','Western Highlands',null,'Mount Hagen',null,null,'{}')", [reporter]))).rows[0].submit_incident;
    await db.query("update incidents set review_status='pending', published_at=null where id=$1", [id]);
    await moderate(db, mod, id, "approve");
    expect((await publicRows())[0].is_current).toBe(false);
    const id2 = (await as(db, "service_role", () => db.query<any>(
      "select submit_incident($1,'official_notices','Clinic hours changed','Clinic opens late this week while staff attend training.','Western Highlands',null,'Mount Hagen',null,null,'{}')", [reporter]))).rows[0].submit_incident;
    await db.query("update incidents set review_status='pending', published_at=null where id=$1", [id2]);
    await moderate(db, mod, id2, "approve", null, "Clinic hours changed", "Clinic opens late this week while staff attend training.", { valid_until: new Date(Date.now() + 86400000).toISOString() });
    expect((await publicRows("select * from public_incidents where title like 'Clinic%'"))[0].is_current).toBe(true);
  });
});

describe("content flags", () => {
  it("lets anyone flag published content and only moderators resolve it, with an audit entry", async () => {
    const reporter = await newUser(db), mod = await newUser(db, "moderator");
    const id = await submit(db, reporter);
    await expect(as(db, "service_role", () => db.query("select submit_flag(null,'incident',$1,'looks false')", [id]))).rejects.toThrow(/not_found/); // not public yet
    await moderate(db, mod, id, "approve");
    await as(db, "service_role", () => db.query("select submit_flag(null,'incident',$1,'Road was cleared yesterday')", [id]));
    const flag = (await db.query<any>("select id from content_flags")).rows[0].id;
    await expect(as(db, "service_role", () => db.query("select resolve_flag($1,$2)", [reporter, flag]))).rejects.toThrow(/forbidden/);
    await as(db, "service_role", () => db.query("select resolve_flag($1,$2)", [mod, flag]));
    expect((await db.query<any>("select resolved from content_flags")).rows[0].resolved).toBe(true);
    expect((await db.query<any>("select action from moderation_actions where action='resolve_flag'")).rows).toHaveLength(1);
  });
});

describe("database flag limits", () => {
  it("bounds anonymous flags globally and authenticated flags per account", async () => {
    const reporter = await newUser(db), mod = await newUser(db, "moderator");
    const id = await submit(db, reporter);
    await moderate(db, mod, id, "approve");

    for (let i = 0; i < 60; i++) {
      await as(db, "service_role", () => db.query(
        "select submit_flag(null,'incident',$1,$2)", [id, `Anonymous concern number ${i}`]
      ));
    }
    await expect(as(db, "service_role", () => db.query(
      "select submit_flag(null,'incident',$1,'Anonymous limit exceeded')", [id]
    ))).rejects.toThrow(/rate_limited/);

    const account = await newUser(db);
    for (let i = 0; i < 10; i++) {
      await as(db, "service_role", () => db.query(
        "select submit_flag($1,'incident',$2,$3)", [account, id, `Account concern number ${i}`]
      ));
    }
    await expect(as(db, "service_role", () => db.query(
      "select submit_flag($1,'incident',$2,'Account limit exceeded')", [account, id]
    ))).rejects.toThrow(/rate_limited/);
  });
});


describe("concurrent anonymous flag quota", () => {
  async function publishedIncident() {
    const reporter = await newUser(db), mod = await newUser(db, "moderator");
    const id = await submit(db, reporter);
    await moderate(db, mod, id, "approve");
    return id;
  }

  it("atomically admits at most 60 simultaneous anonymous submissions in the shared bucket", async () => {
    const id = await publishedIncident();
    const attempts = await Promise.allSettled(Array.from({ length: 65 }, (_, i) =>
      db.query("select submit_flag(null, 'incident', $1, $2)", [id, "Concurrent anonymous flag " + i])
    ));
    const accepted = attempts.filter((result) => result.status === "fulfilled");
    const rejected = attempts.filter((result) => result.status === "rejected");
    expect(accepted).toHaveLength(60);
    expect(rejected).toHaveLength(5);
    expect(rejected.every((result) => result.status === "rejected" && /rate_limited/.test(String(result.reason)))).toBe(true);
    const bucket = (await db.query<any>("select submission_count from flag_rate_limits where bucket_key = 'anonymous-global'")).rows[0];
    expect(bucket.submission_count).toBe(60);
  });

  it("resets the shared anonymous bucket after its one-hour window expires", async () => {
    const id = await publishedIncident();
    for (let i = 0; i < 60; i++) {
      await db.query("select submit_flag(null, 'incident', $1, $2)", [id, "Before reset flag " + i]);
    }
    await expect(db.query("select submit_flag(null, 'incident', $1, 'Before reset limit exceeded')", [id])).rejects.toThrow(/rate_limited/);
    await db.query("update flag_rate_limits set window_started_at = now() - interval '61 minutes' where bucket_key = 'anonymous-global'");
    await db.query("select submit_flag(null, 'incident', $1, 'First flag after reset')", [id]);
    const bucket = (await db.query<any>("select submission_count, window_started_at > now() - interval '1 minute' as recently_reset from flag_rate_limits where bucket_key = 'anonymous-global'")).rows[0];
    expect(bucket.submission_count).toBe(1);
    expect(bucket.recently_reset).toBe(true);
  });
});

describe("abuse controls", () => {
  it("rejects an identical resubmission by the same account and rate-limits bursts", async () => {
    const u = await newUser(db);
    await submit(db, u);
    await expect(submit(db, u)).rejects.toThrow(/duplicate_submission/);
    for (let i = 0; i < 9; i++) await submit(db, u, `Different title number ${i}`, `Place ${i}`);
    await expect(submit(db, u, "One more distinct report", "Elsewhere")).rejects.toThrow(/rate_limited/);
  });
});

describe("external source items", () => {
  const submitSource = (user: string, url = "https://www.facebook.com/example/posts/1") =>
    as(db, "service_role", async () => (await db.query<any>(
      "select submit_source_item($1,'facebook',$2,$2,'Page post about road works near the market','Western Highlands','Mount Hagen','Mount Hagen',null,'{}')", [user, url])).rows[0].submit_source_item);
  const modSource = (actor: string, id: string, action: string, reason: string | null, title: string | null, summary: string | null, extra: object = {}) =>
    as(db, "service_role", () => db.query("select moderate_source_item($1,$2,$3,$4,$5,$6,$7::jsonb)", [actor, id, action, reason, title, summary, JSON.stringify(extra)]));

  it("publishes only after a moderator writes a short summary, and rejects duplicate URLs", async () => {
    const u = await newUser(db), mod = await newUser(db, "moderator");
    const id = await submitSource(u);
    await expect(submitSource(u)).rejects.toThrow(/duplicate_source/);
    expect(await publicRows("select * from public_source_items")).toHaveLength(0);
    await expect(modSource(mod, id, "approve", null, null, null)).rejects.toThrow(/summary_required/);
    await modSource(mod, id, "approve", null, "Road works near Hagen market", "Page says works start Monday; no end date given.", { source_name: "Example Page" });
    const rows = await publicRows("select * from public_source_items");
    expect(rows[0]).toMatchObject({ title: "Road works near Hagen market", is_official: false, source_name: "Example Page" });
  });

  it("links a published source to a published incident and refuses 'official' without an official registry entry", async () => {
    const u = await newUser(db), mod = await newUser(db, "moderator"), admin = await newUser(db, "admin");
    const inc = await submit(db, u); await moderate(db, mod, inc, "approve");
    const sid = await submitSource(u);
    await expect(modSource(mod, sid, "approve", null, "Official notice title", "Short factual summary of the notice.", { is_official: true })).rejects.toThrow(/official_requires_registry/);
    const reg = (await as(db, "service_role", () => db.query<any>(
      "select admin_save_source($1,'Example Agency','example.gov.pg','official_notice',true,null,'manual','Manual links only',false)", [admin]))).rows[0].admin_save_source;
    await modSource(mod, sid, "approve", null, "Official notice title", "Short factual summary of the notice.", { is_official: true, registry_id: reg, link_incident: inc });
    const linked = await publicRows("select * from public_incident_sources");
    expect(linked).toHaveLength(1);
    expect(linked[0]).toMatchObject({ incident_id: inc, is_official: true, source_name: "Example Agency" });
  });

  it("only admins can manage the source registry", async () => {
    const mod = await newUser(db, "moderator");
    await expect(as(db, "service_role", () => db.query("select admin_save_source($1,'X News','x.example','news',false,null,'manual',null,false)", [mod]))).rejects.toThrow(/forbidden/);
  });
});
