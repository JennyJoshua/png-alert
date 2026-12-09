import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({
  anonymous: false, viewer: null as null | { id: string; role: string },
  rpc: [] as { fn: string; args: any }[], signedIn: 0,
  uploads: [] as { path: string; size: number; options: any }[], removals: [] as string[],
  uploadError: null as null | { message: string }, rpcError: null as null | { message: string },
  signupOptions: null as any, confirmationCode: null as string | null,
  confirmationError: null as null | { message: string },
}));
vi.mock("@/lib/auth", () => ({
  currentViewer: async () => state.viewer,
  isModerator: (v: any) => v?.role === "moderator" || v?.role === "admin",
  isAdmin: (v: any) => v?.role === "admin",
}));
vi.mock("@/lib/supabase", () => ({
  serviceClient: () => ({
    rpc: async (fn: string, args: any) => { state.rpc.push({ fn, args }); return { data: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", error: state.rpcError }; },
    storage: { from: () => ({
      upload: async (path: string, bytes: Uint8Array, options: any) => { state.uploads.push({ path, size: bytes.byteLength, options }); return { error: state.uploadError }; },
      remove: async (paths: string[]) => { state.removals.push(...paths); return { error: null }; },
    }) },
  }),
  sessionClient: async () => ({ auth: {
    signOut: async () => ({}),
    signInWithPassword: async () => { state.signedIn++; return { error: null }; },
    signUp: async (credentials: any) => { state.signupOptions = credentials.options; return { data: { session: null }, error: null }; },
    exchangeCodeForSession: async (code: string) => { state.confirmationCode = code; return { error: state.confirmationError }; },
  } }),
}));

import { POST as reports } from "@/app/api/reports/route";
import { POST as sources } from "@/app/api/sources/route";
import { POST as moderation } from "@/app/api/moderation/route";
import { POST as adminSources } from "@/app/api/admin/sources/route";
import { POST as auth } from "@/app/api/auth/[action]/route";
import { GET as authCallback } from "@/app/auth/callback/route";
import { POST as incidentAction } from "@/app/api/incidents/[id]/[action]/route";

const UUID = "6f1c1b0e-9c7b-4a43-8f55-0a3f6d3a2f10";
const report = { category: "roads_transport", title: "Landslide on highway", description: "Road is blocked near the turn-off.", province: "Western Highlands", locality: "Kagamuga" };
const source = { platform: "facebook", url: "https://facebook.com/x/posts/1", context: "Page post about road works", province: "Western Highlands", locality: "Hagen" };

let testIpCounter = 1;
const nextTestIp = () => `192.0.2.${testIpCounter++}`;

function postMultipart(path: string, fields: Record<string, string>, file?: { type: string; bytes: number[] }) {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.append(key, value);
  if (file) body.append("media", new Blob([new Uint8Array(file.bytes)], { type: file.type }), "evidence");
  return new NextRequest(`http://app.test${path}`, {
    method: "POST",
    headers: { origin: "http://app.test", "x-forwarded-host": "app.test", "x-forwarded-for": nextTestIp() },
    body,
  });
}

function post(path: string, fields: Record<string, string>, o: { origin?: string | null; type?: string; body?: string } = {}) {
  const headers: Record<string, string> = { "x-forwarded-host": "app.test", "x-forwarded-for": nextTestIp(), "content-type": o.type ?? "application/x-www-form-urlencoded" };
  const origin = o.origin === undefined ? "http://app.test" : o.origin;
  if (origin) headers.origin = origin;
  return new NextRequest(`http://app.test${path}`, { method: "POST", headers, body: o.body ?? new URLSearchParams(fields).toString() });
}
const ctx = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) });

type Case = { name: string; path: string; fields: Record<string, string>; role: string; call: (r: NextRequest) => Promise<Response> };
const CASES: Case[] = [
  { name: "reports", path: "/api/reports", fields: report, role: "reporter", call: reports },
  { name: "sources", path: "/api/sources", fields: source, role: "reporter", call: sources },
  { name: "moderation", path: "/api/moderation", fields: { target: "incident", id: UUID, action: "approve", title: "Road closed near Kagamuga", summary: "The road is blocked near the turn-off." }, role: "moderator", call: moderation },
  { name: "admin/sources", path: "/api/admin/sources", fields: { name: "Example Agency", domain: "example.gov.pg", source_type: "official_notice" }, role: "admin", call: adminSources },
  { name: "auth/login", path: "/api/auth/login", fields: { email: "a@example.test", password: "correct-horse-battery" }, role: "reporter", call: (r) => auth(r, ctx({ action: "login" })) },
  { name: "incidents/vote", path: `/api/incidents/${UUID}/vote`, fields: { kind: "confirm" }, role: "reporter", call: (r) => incidentAction(r, ctx({ id: UUID, action: "vote" })) },
  { name: "incidents/flag", path: `/api/incidents/${UUID}/flag`, fields: { reason: "This looks wrong to me" }, role: "reporter", call: (r) => incidentAction(r, ctx({ id: UUID, action: "flag" })) },
];

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("PNG_ALERT_PUBLIC_ORIGIN", "http://app.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://supabase.example.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-anon-key");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-key");
  vi.stubEnv("ALLOW_ANONYMOUS_REPORTS", "false");
  state.anonymous = false; state.viewer = null; state.rpc = []; state.signedIn = 0; state.uploads = []; state.removals = []; state.uploadError = null; state.rpcError = null;
  state.signupOptions = null; state.confirmationCode = null; state.confirmationError = null;
});
afterEach(() => vi.unstubAllEnvs());

describe.each(CASES)("$name: request hardening applies to every mutating route", (c) => {
  beforeEach(() => { state.viewer = { id: "11111111-1111-4111-8111-111111111111", role: c.role }; });

  it("blocks cross-site and origin-less posts before touching the database", async () => {
    expect((await c.call(post(c.path, c.fields, { origin: "https://evil.test" }))).status).toBe(403);
    expect((await c.call(post(c.path, c.fields, { origin: null }))).status).toBe(403);
    expect(state.rpc).toHaveLength(0);
    expect(state.signedIn).toBe(0);
  });

  it("answers 400, not a server error, for wrong content type, oversized or malformed bodies", async () => {
    expect((await c.call(post(c.path, c.fields, { type: "application/json", body: "{}" }))).status).toBe(400);
    expect((await c.call(post(c.path, c.fields, { body: "x=" + "a".repeat(c.name === "reports" ? 2_200_000 : 70_000) }))).status).toBe(400);
    expect((await c.call(post(c.path, c.fields, { type: "multipart/form-data; boundary=zzz", body: "not multipart" }))).status).toBe(400);
    expect(state.rpc).toHaveLength(0);
  });

  it("accepts a valid same-origin post from an authorised caller", async () => {
    const res = await c.call(post(c.path, c.fields));
    expect(res.status).toBe(303);
    if (c.name !== "auth/login") expect(state.rpc.length).toBeGreaterThan(0);
  });
});

describe("canonical origin trust", () => {
  it("uses the configured origin for CSRF checks and redirects despite spoofed forwarded headers", async () => {
    vi.stubEnv("PNG_ALERT_PUBLIC_ORIGIN", "https://alerts.example.org");
    state.viewer = { id: "11111111-1111-4111-8111-111111111111", role: "reporter" };
    const req = new NextRequest("https://alerts.example.org/api/reports", {
      method: "POST",
      headers: {
        origin: "https://alerts.example.org",
        "x-forwarded-host": "attacker.example",
        "x-forwarded-proto": "http",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(report).toString(),
    });
    const res = await reports(req);
    expect(res.status).toBe(303);
    expect(new URL(res.headers.get("location")!).origin).toBe("https://alerts.example.org");
    expect(state.rpc).toHaveLength(1);
  });

  it.each([
    ["host", "https://attacker.example"],
    ["scheme", "https://app.test"],
    ["port", "http://app.test:444"],
  ])("rejects a mismatched Origin %s before touching the database", async (_kind, origin) => {
    state.viewer = { id: "11111111-1111-4111-8111-111111111111", role: "reporter" };
    const req = post("/api/reports", report, { origin });
    const res = await reports(req);
    expect(res.status).toBe(403);
    expect(state.rpc).toHaveLength(0);
  });

  it.each(["", "not a URL", "http://alerts.example.org", "https://alerts.example.org/path"])(
    "fails closed with HTTP 503 in production for missing or invalid origin configuration (%s)",
    async (configuredOrigin) => {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("PNG_ALERT_PUBLIC_ORIGIN", configuredOrigin);
      state.viewer = { id: "11111111-1111-4111-8111-111111111111", role: "reporter" };
      const res = await reports(post("/api/reports", report));
      expect(res.status).toBe(503);
      expect(state.rpc).toHaveLength(0);
    },
  );
});

describe("report photo uploads", () => {
  beforeEach(() => { state.viewer = { id: "11111111-1111-4111-8111-111111111111", role: "reporter" }; });

  it("uploads a valid image for public display after explicit consent and links its metadata through the atomic report RPC", async () => {
    const req = postMultipart("/api/reports", { ...report, public_photo_consent: "yes" }, { type: "image/jpeg", bytes: [255, 216, 255, 217] });
    const res = await reports(req);
    expect(res.status).toBe(303);
    expect(state.uploads).toHaveLength(1);
    expect(state.uploads[0].path).toMatch(/^11111111-1111-4111-8111-111111111111\/[0-9a-f-]+[.]jpg$/);
    expect(state.uploads[0].options).toMatchObject({ contentType: "image/jpeg", upsert: false });
    expect(state.rpc[0]).toMatchObject({
      fn: "submit_incident_with_media",
      args: { p_mime_type: "image/jpeg", p_size_bytes: 4, p_storage_path: state.uploads[0].path },
    });
  });

  it("requires explicit public-photo consent before uploading an attached image", async () => {
    const res = await reports(postMultipart("/api/reports", report, { type: "image/jpeg", bytes: [255, 216, 255, 217] }));
    expect(res.headers.get("location")).toContain("publicly+accessible");
    expect(state.uploads).toHaveLength(0);
    expect(state.rpc).toHaveLength(0);
  });

  it("rejects unsupported file types before storage or database writes", async () => {
    const res = await reports(postMultipart("/api/reports", report, { type: "application/pdf", bytes: [37, 80, 68, 70] }));
    expect(res.headers.get("location")).toContain("Choose+one+JPEG");
    expect(state.uploads).toHaveLength(0);
    expect(state.rpc).toHaveLength(0);
  });

  it("does not create a report when the public photo upload fails", async () => {
    state.uploadError = { message: "storage unavailable" };
    const res = await reports(postMultipart("/api/reports", { ...report, public_photo_consent: "yes" }, { type: "image/jpeg", bytes: [255, 216, 255, 217] }));
    expect(res.headers.get("location")).toContain("photo+could+not+be+uploaded");
    expect(state.rpc).toHaveLength(0);
  });

  it("removes the staged photo if the atomic database submission fails", async () => {
    state.rpcError = { message: "duplicate_submission" };
    await reports(postMultipart("/api/reports", { ...report, public_photo_consent: "yes" }, { type: "image/jpeg", bytes: [255, 216, 255, 217] }));
    expect(state.rpc[0].fn).toBe("submit_incident_with_media");
    expect(state.removals).toEqual([state.uploads[0].path]);
  });
});

describe("authentication and authorisation", () => {
  it("signup emails use the canonical production confirmation callback", async () => {
    const req = post("/api/auth/signup", { email: "new@example.test", password: "correct-horse-battery" });
    const res = await auth(req, ctx({ action: "signup" }));
    expect(res.status).toBe(303);
    expect(state.signupOptions).toEqual({ emailRedirectTo: "http://app.test/auth/callback" });
    expect(new URL(res.headers.get("location")!).searchParams.get("ok")).toContain("Check your email");
  });

  it("confirmation callback exchanges the code and redirects to the login success message", async () => {
    const req = new NextRequest("https://app.test/auth/callback?code=valid-code");
    const res = await authCallback(req);
    expect(state.confirmationCode).toBe("valid-code");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toContain("/login?ok=Your+email+has+been+confirmed");
  });

  it("confirmation callback gives a safe message for missing or expired codes", async () => {
    const missing = await authCallback(new NextRequest("https://app.test/auth/callback"));
    expect(missing.headers.get("location")).toContain("/login?error=");
    state.confirmationError = { message: "expired" };
    const expired = await authCallback(new NextRequest("https://app.test/auth/callback?code=expired-code"));
    expect(expired.headers.get("location")).toContain("/login?error=");
  });

  it("reporting and link sharing require an account unless anonymous mode is explicitly enabled", async () => {
    for (const [path, fields, fn] of [["/api/reports", report, reports], ["/api/sources", source, sources]] as const) {
      const res = await fn(post(path, fields));
      expect(res.headers.get("location")).toContain("/login");
    }
    expect(state.rpc).toHaveLength(0);
    state.anonymous = true;
    vi.stubEnv("ALLOW_ANONYMOUS_REPORTS", "true");
    await reports(post("/api/reports", report));
    expect(state.rpc[0]).toMatchObject({ fn: "submit_incident", args: { p_user: null } });
  });

  it("anonymous mode never lets an anonymous caller vote", async () => {
    state.anonymous = true;
    const res = await incidentAction(post(`/api/incidents/${UUID}/vote`, { kind: "confirm" }), ctx({ id: UUID, action: "vote" }));
    expect(res.headers.get("location")).toContain("/login");
    expect(state.rpc).toHaveLength(0);
  });

  it("moderation: anonymous is sent to login, a reporter gets 403, a moderator is passed through as the actor", async () => {
    const body = { target: "incident", id: UUID, action: "approve", title: "Road closed near Kagamuga", summary: "The road is blocked near the turn-off." };
    expect((await moderation(post("/api/moderation", body))).headers.get("location")).toContain("/login");
    state.viewer = { id: "22222222-2222-4222-8222-222222222222", role: "reporter" };
    expect((await moderation(post("/api/moderation", body))).status).toBe(403);
    expect(state.rpc).toHaveLength(0);
    state.viewer = { id: "33333333-3333-4333-8333-333333333333", role: "moderator" };
    await moderation(post("/api/moderation", body));
    expect(state.rpc[0]).toMatchObject({ fn: "moderate_incident", args: { p_actor: "33333333-3333-4333-8333-333333333333", p_action: "approve" } });
  });

  it("moderation rejects unknown actions and malformed ids without calling the database", async () => {
    state.viewer = { id: "33333333-3333-4333-8333-333333333333", role: "moderator" };
    await moderation(post("/api/moderation", { target: "incident", id: UUID, action: "delete_everything" }));
    await moderation(post("/api/moderation", { target: "incident", id: "nope", action: "approve" }));
    expect(state.rpc).toHaveLength(0);
  });

  it("source registry is admin-only and always saves with ingestion disabled", async () => {
    const body = { name: "Example Agency", domain: "example.gov.pg", source_type: "official_notice" };
    state.viewer = { id: "33333333-3333-4333-8333-333333333333", role: "moderator" };
    expect((await adminSources(post("/api/admin/sources", body))).status).toBe(403);
    expect(state.rpc).toHaveLength(0);
    state.viewer = { id: "44444444-4444-4444-8444-444444444444", role: "admin" };
    await adminSources(post("/api/admin/sources", { ...body, enabled: "on", ingestion_method: "rss" }));
    expect(state.rpc[0].args).toMatchObject({ p_method: "manual", p_enabled: false });
  });

  it("invalid input is rejected with a readable message and no database call", async () => {
    state.viewer = { id: "11111111-1111-4111-8111-111111111111", role: "reporter" };
    const res = await reports(post("/api/reports", { ...report, description: "Short" }));
    expect(new URL(res.headers.get("location") ?? "").searchParams.get("error")).toContain("at least 10 characters");
    expect(state.rpc).toHaveLength(0);
  });

  it("flagging is deliberately open to anonymous readers (rate limited) while voting is not", async () => {
    const res = await incidentAction(post(`/api/incidents/${UUID}/flag`, { reason: "This is wrong and harmful" }), ctx({ id: UUID, action: "flag" }));
    expect(res.status).toBe(303);
    expect(state.rpc[0]).toMatchObject({ fn: "submit_flag", args: { p_user: null } });
  });
});
