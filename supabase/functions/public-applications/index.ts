import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "@supabase/supabase-js";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}

function getSecretKey(): string {
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) return legacy;
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
    if (typeof keys.default === "string") return keys.default;
    const firstSecret = Object.values(keys).find((value) => typeof value === "string");
    return typeof firstSecret === "string" ? firstSecret : "";
  } catch {
    return "";
  }
}

function cleanText(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function makeHexToken(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
}

function publicStatus(application: Record<string, any>) {
  let status: "Received" | "Under review" | "Approved" | "Not accepted" = "Received";
  let message = "Your application has been received and is waiting in our queue for review.";
  if (application.status === "Under review" || application.status === "Reviewed") {
    status = "Under review";
    message = "Our team is actively reviewing your application and clinic details.";
  } else if (application.status === "Approved") {
    status = "Approved";
    message = "Congratulations! Your application has been approved. Our team will contact you shortly with onboarding next steps.";
  } else if (application.status === "Rejected" || application.status === "Spam") {
    status = "Not accepted";
    message = "Thank you for your interest in Open Hours. Unfortunately we are unable to accept your application at this time.";
  }
  return {
    referenceCode: application.referenceCode,
    status,
    submittedDate: String(application.createdAt || "").split("T")[0],
    message,
  };
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > 20000) return jsonResponse({ error: "Request is too large." }, 413);

  let payload: Record<string, any>;
  try {
    payload = await request.json();
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return jsonResponse({ error: "Invalid request body." }, 400);
    }
  } catch {
    return jsonResponse({ error: "Invalid JSON request body." }, 400);
  }

  const action = payload.action;
  if (action !== "submit" && action !== "status" && action !== "settings") {
    return jsonResponse({ error: "Unsupported application action." }, 400);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = getSecretKey();
  if (!supabaseUrl || !serviceKey) {
    console.error("Public applications function is missing server-side Supabase credentials.");
    return jsonResponse({ error: "Application service is temporarily unavailable." }, 503);
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  if (action === "settings") {
    const { data: settingsRow, error: settingsError } = await admin
      .from("workspace_settings")
      .select("data")
      .eq("key", "application_settings")
      .maybeSingle();
    if (settingsError) {
      console.error("Public application settings lookup failed:", settingsError.message);
      return jsonResponse({ error: "Unable to load application settings." }, 500);
    }

    const stored = settingsRow?.data && typeof settingsRow.data === "object" ? settingsRow.data : {};
    const privacyUrl = cleanText(stored.privacyUrl, 300);
    const websiteUrl = cleanText(stored.websiteUrl, 300);
    const settings = {
      formEnabled: stored.formEnabled !== false,
      introText: typeof stored.introText === "string"
        ? stored.introText.trim().slice(0, 1000)
        : "Apply to work with Open Hours. We design, build, and support high-performing websites and digital systems for independent businesses.",
      privacyUrl: privacyUrl.startsWith("/") || privacyUrl.startsWith("https://") || privacyUrl.startsWith("http://") ? privacyUrl : "/privacy",
      confirmationText: typeof stored.confirmationText === "string"
        ? stored.confirmationText.trim().slice(0, 1000)
        : "Thank you. Open Hours will verify your details and contact you soon.",
      websiteUrl: websiteUrl.startsWith("https://") || websiteUrl.startsWith("http://") ? websiteUrl : "https://openhours.example.com",
    };
    return jsonResponse({ settings });
  }

  if (action === "status") {
    const token = cleanText(payload.token, 100);
    if (!/^app_tok_[a-f0-9]{64}$/.test(token)) {
      return jsonResponse({ application: null });
    }
    const { data, error } = await admin
      .from("mcp_workspace_records")
      .select("data")
      .eq("collection", "applications")
      .filter("data->>token", "eq", token)
      .limit(1)
      .maybeSingle();
    if (error) {
      console.error("Application status lookup failed:", error.message);
      return jsonResponse({ error: "Unable to load application status." }, 500);
    }
    return jsonResponse({ application: data?.data ? publicStatus(data.data) : null });
  }

  // Honeypot submissions receive a harmless success response and are never stored.
  if (cleanText(payload.honeypot, 300)) {
    return jsonResponse({
      token: `app_tok_${makeHexToken(32)}`,
      referenceCode: `APP-${new Date().getFullYear()}-0000`,
    });
  }

  const { data: settingsRow, error: settingsError } = await admin
    .from("workspace_settings")
    .select("data")
    .eq("key", "application_settings")
    .maybeSingle();
  if (settingsError) {
    console.error("Application submission settings check failed:", settingsError.message);
    return jsonResponse({ error: "Unable to verify whether applications are open. Please try again." }, 503);
  }
  if (settingsRow?.data && settingsRow.data.formEnabled === false) {
    return jsonResponse({ error: "Applications are currently closed." }, 403);
  }

  const businessName = cleanText(payload.businessName, 120);
  const contactName = cleanText(payload.contactName, 100);
  const email = cleanText(payload.email, 100).toLowerCase();
  const phone = cleanText(payload.phone, 40);
  const niche = cleanText(payload.niche, 120);
  const country = cleanText(payload.country, 60) || "Ireland";
  const currentWebsite = cleanText(payload.currentWebsite, 200);
  const needs = cleanText(payload.needs, 1000);
  const source = cleanText(payload.source, 100) || "Website";
  const suppliedReferralCode = cleanText(payload.referralCode, 40).toUpperCase();

  if (payload.consent !== true) return jsonResponse({ error: "Consent is required before submitting an application." }, 400);
  if (!businessName) return jsonResponse({ error: "Practice/Business name is required." }, 400);
  if (!contactName) return jsonResponse({ error: "Contact person name is required." }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return jsonResponse({ error: "A valid email address is required." }, 400);
  if (!niche) return jsonResponse({ error: "Specialty or industry niche is required." }, 400);
  if (currentWebsite && !/^https:\/\//i.test(currentWebsite)) return jsonResponse({ error: "Current website must begin with https://" }, 400);

  const cutoff = new Date(Date.now() - 60_000).toISOString();
  const { data: recent, error: duplicateError } = await admin
    .from("mcp_workspace_records")
    .select("record_id")
    .eq("collection", "applications")
    .filter("data->>email", "eq", email)
    .gte("data->>createdAt", cutoff)
    .limit(1);
  if (duplicateError) {
    console.error("Application duplicate check failed:", duplicateError.message);
    return jsonResponse({ error: "Unable to verify this application. Please try again." }, 500);
  }
  if (recent && recent.length > 0) {
    return jsonResponse({ error: "An application was already submitted recently from this email. Please wait 60 seconds before submitting again." }, 409);
  }

  let validReferralCode: string | undefined;
  if (suppliedReferralCode) {
    const { data: clientRows, error: clientsError } = await admin
      .from("mcp_workspace_records")
      .select("record_id,data")
      .eq("collection", "clients");
    if (!clientsError && clientRows) {
      const referrer = clientRows.find((row: any) =>
        !row.data?.archivedAt &&
        typeof row.data?.referralCode === "string" &&
        row.data.referralCode.toUpperCase() === suppliedReferralCode
      );
      if (referrer?.data?.referralCode) validReferralCode = referrer.data.referralCode;
    }
  }

  const now = new Date().toISOString();
  const id = `app_${crypto.randomUUID()}`;
  const token = `app_tok_${makeHexToken(32)}`;
  const referenceCode = `APP-${new Date().getFullYear()}-${String(1000 + Math.floor(Math.random() * 9000))}`;
  const application = {
    id,
    token,
    referenceCode,
    businessName,
    contactName,
    email,
    phone: phone || undefined,
    niche,
    country,
    currentWebsite: currentWebsite || undefined,
    needs: needs || undefined,
    source,
    referralCode: validReferralCode,
    consentAt: now,
    status: "Received",
    isDemo: false,
    createdAt: now,
  };

  const { error: insertError } = await admin.from("mcp_workspace_records").insert({
    id: `applications:${id}`,
    collection: "applications",
    record_id: id,
    data: application,
    updated_at: now,
  });
  if (insertError) {
    console.error("Application insert failed:", insertError.message);
    return jsonResponse({ error: "Your application could not be saved. Please try again." }, 500);
  }

  // Persist the Admin notification and activity in the shared workspace as well.
  const notification = {
    id: `notif_${crypto.randomUUID()}`,
    recipientId: "all",
    title: "New website application received",
    message: `"${businessName}" (${niche}) submitted an application from ${country}.`,
    read: false,
    createdAt: now,
  };
  const activity = {
    id: `act_${crypto.randomUUID()}`,
    leadId: "application",
    type: "note",
    text: `Public application received for "${businessName}" (${referenceCode}). Source: ${source}.`,
    createdAt: now,
    createdBy: "Public Intake",
  };
  const sideEffects = await Promise.all([
    admin.from("mcp_workspace_records").upsert({
      id: `notifications:${notification.id}`, collection: "notifications",
      record_id: notification.id, data: notification, updated_at: now,
    }, { onConflict: "collection,record_id" }),
    admin.from("mcp_workspace_records").upsert({
      id: `leadActivities:${activity.id}`, collection: "leadActivities",
      record_id: activity.id, data: activity, updated_at: now,
    }, { onConflict: "collection,record_id" }),
  ]);
  for (const result of sideEffects) {
    if (result.error) console.error("Application side-effect persistence failed:", result.error.message);
  }

  return jsonResponse({ token, referenceCode });
});
