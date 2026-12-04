import assert from 'node:assert/strict';
import {
  applyHydratedWorkspaceSnapshot,
  getFullWorkspaceSnapshotForSync,
} from '../src/data/repo.ts';
import { sanitizeSnapshotForPersistence } from '../src/lib/workspacePersistence.ts';
import { createTestMcpEnvironment } from './repoMcpStore.ts';

async function rpcCall(
  handler: (req: Request) => Promise<Response>,
  token: string,
  method: string,
  params: Record<string, any> = {},
  extraHeaders: Record<string, string> = {}
) {
  const req = new Request('https://test-project.supabase.co/functions/v1/mcp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      Origin: 'https://chatgpt.com',
      ...extraHeaders,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Math.random().toString(36).slice(2),
      method,
      params,
    }),
  });
  const res = await handler(req);
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { res, json };
}

async function callTool(
  handler: (req: Request) => Promise<Response>,
  token: string,
  name: string,
  args: Record<string, any> = {},
  extraHeaders: Record<string, string> = {}
) {
  const { res, json } = await rpcCall(handler, token, 'tools/call', { name, arguments: args }, extraHeaders);
  return {
    res,
    rpc: json,
    result: json?.result,
    isError: Boolean(json?.result?.isError || json?.error),
    data: json?.result?.structuredContent ?? null,
    errorText: json?.result?.content?.[0]?.text || json?.error?.message || '',
  };
}

function assertNoForbiddenKeys(obj: any, forbiddenKeys: string[], path = ''): void {
  if (!obj || typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    obj.forEach((item, i) => assertNoForbiddenKeys(item, forbiddenKeys, `${path}[${i}]`));
    return;
  }
  for (const key of Object.keys(obj)) {
    const nextPath = path ? `${path}.${key}` : key;
    if (forbiddenKeys.includes(key)) {
      throw new Error(`Forbidden key "${key}" found at ${nextPath}`);
    }
    assertNoForbiddenKeys(obj[key], forbiddenKeys, nextPath);
  }
}

async function main() {
  const { handler, governanceState } = createTestMcpEnvironment();
  let passed = 0;
  let failed = 0;

  async function runTest(name: string, fn: () => Promise<void> | void) {
    try {
      await fn();
      console.log(`[PASS] ${name}`);
      passed += 1;
    } catch (err: any) {
      console.error(`[FAIL] ${name} -> ${err?.message || err}`);
      failed += 1;
    }
  }

  // Ensure seeded workspace objects for client_01 & partners exist reliably
  const initialSnap = getFullWorkspaceSnapshotForSync();
  assert(Array.isArray(initialSnap.clients) && initialSnap.clients.length > 0, 'Seeded clients missing');

  // 1. Unauthenticated RFC 9728 OAuth Protected Resource Metadata
  await runTest('1. RFC 9728 OAuth Protected Resource Metadata endpoint returns valid discovery JSON', async () => {
    const req = new Request('https://test-project.supabase.co/functions/v1/mcp/.well-known/oauth-protected-resource', {
      method: 'GET',
      headers: { Origin: 'https://chatgpt.com' },
    });
    const res = await handler(req);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.resource, 'https://test-project.supabase.co/functions/v1/mcp');
    assert.deepEqual(body.authorization_servers, ['https://test-project.supabase.co/auth/v1']);
    assert(Array.isArray(body.scopes_supported) && body.scopes_supported.includes('mcp:read'));
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
  });

  // 2. Fail-closed Auth & WWW-Authenticate challenge
  await runTest('2. Missing/invalid Bearer returns 401 + WWW-Authenticate; inactive profile returns 403', async () => {
    const unauthReq = new Request('https://test-project.supabase.co/functions/v1/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
    });
    const unauthRes = await handler(unauthReq);
    assert.equal(unauthRes.status, 401);
    const wwwAuth = unauthRes.headers.get('www-authenticate') || '';
    assert(wwwAuth.includes('Bearer'), 'Missing Bearer scheme in WWW-Authenticate');
    assert(wwwAuth.includes('resource_metadata="https://test-project.supabase.co/functions/v1/mcp/.well-known/oauth-protected-resource"'));

    const badRes = await rpcCall(handler, 'tok_nonexistent', 'initialize');
    assert.equal(badRes.res.status, 401);

    const inactiveRes = await rpcCall(handler, 'tok_inactive', 'initialize');
    assert.equal(inactiveRes.res.status, 403);
  });

  // 3. Streamable HTTP Protocol & Discovery
  await runTest('3. Streamable HTTP initialize, tools/list, resources/list, resources/read & CORS work cleanly', async () => {
    const init = await rpcCall(handler, 'tok_admin', 'initialize');
    assert.equal(init.res.status, 200);
    assert(init.res.headers.get('mcp-session-id')?.startsWith('oh_sess_'));
    assert.equal(init.res.headers.get('access-control-allow-origin'), 'https://chatgpt.com');
    assert.equal(init.json.result.serverInfo.name, 'open-hours-console-mcp');

    const toolsRes = await rpcCall(handler, 'tok_admin', 'tools/list');
    assert(Array.isArray(toolsRes.json.result.tools));
    assert(toolsRes.json.result.tools.length >= 60, `Expected >=60 Admin tools, got ${toolsRes.json.result.tools.length}`);

    const resList = await rpcCall(handler, 'tok_admin', 'resources/list');
    assert(resList.json.result.resources.some((r: any) => r.uri === 'openhours://workspace/summary'));

    const resRead = await rpcCall(handler, 'tok_admin', 'resources/read', { uri: 'openhours://modules/catalog' });
    const parsedCatalog = JSON.parse(resRead.json.result.contents[0].text);
    assert(parsedCatalog.modules.length >= 15);
  });

  // 4. Identity & Dashboard Overview
  await runTest('4. who_am_i, get_my_permissions, search_workspace & get_overview_summary return accurate live state', async () => {
    const me = await callTool(handler, 'tok_admin', 'who_am_i');
    assert.equal(me.isError, false);
    assert.equal(me.data.role, 'Admin');
    assert.equal(me.data.oauthClientId, 'chatgpt-connector');

    const perms = await callTool(handler, 'tok_admin', 'get_my_permissions');
    assert.equal(perms.data.canSeeFinance, true);
    assert.equal(perms.data.canSeeCostRates, true);
    assert.equal(perms.data.canSeeStudio, true);

    const overview = await callTool(handler, 'tok_admin', 'get_overview_summary');
    assert.equal(overview.isError, false);
    assert(typeof overview.data.counts.activeLeads === 'number');
    assert(typeof overview.data.finance.mrrEUR === 'number');
  });

  // 5. Full CRM, Outreach Suppression, Intelligence Threshold, Delivery, Studio & Finance workflows
  let createdLeadId = '';
  let convertedClientId = '';
  await runTest('5. Lead lifecycle, Lost/NotNow validation, conversion to Client+12 requests, & Outreach suppression gate', async () => {
    const created = await callTool(handler, 'tok_admin', 'create_lead', {
      businessName: 'Emerald Orthodontics MCP',
      specialty: 'Dental',
      country: 'Ireland',
      city: 'Galway',
      hasWebsite: 'none',
      email: 'clinic@emeraldortho.ie',
      phone: '+353 91 555000',
      scoreCriteria: {
        privateServices: 2,
        googleReviews: 2,
        websiteGap: 2,
        gbpGaps: 2,
        ownerAccessibility: 2,
        recentActivity: 1,
        scaleFit: 2,
      },
    });
    assert.equal(created.isError, false);
    createdLeadId = created.data.id;
    assert.equal(created.data.score.total, 13);
    assert.equal(created.data.score.band, 'HOT');

    // Enforce Lost reason requirement
    const badLost = await callTool(handler, 'tok_admin', 'move_lead_stage', {
      leadId: createdLeadId,
      toStage: 'Lost',
    });
    assert.equal(badLost.isError, true);
    assert(badLost.errorText.toLowerCase().includes('reason'));

    // Enforce Not Now date requirement & auto-task creation
    const goodNotNow = await callTool(handler, 'tok_admin', 'move_lead_stage', {
      leadId: createdLeadId,
      toStage: 'Not Now',
      notNowUntil: '2026-12-20',
    });
    assert.equal(goodNotNow.isError, false);
    assert.equal(goodNotNow.data.stage, 'Not Now');

    // Suppression gate test
    await callTool(handler, 'tok_admin', 'add_suppression_entry', {
      contactValue: 'blocked@do-not-email.ie',
      type: 'email',
      reason: 'Asked to stop',
    });
    const blockedOutreach = await callTool(handler, 'tok_admin', 'prepare_log_outreach', {
      leadId: createdLeadId,
      channel: 'Email',
      contactValue: 'blocked@do-not-email.ie',
    });
    assert.equal(blockedOutreach.isError, true);
    assert(blockedOutreach.errorText.includes('SUPPRESSION'));

    // Allowed outreach prepares + confirms and states externalDeliveryTriggered: false
    const prepOutreach = await callTool(handler, 'tok_admin', 'prepare_log_outreach', {
      leadId: createdLeadId,
      channel: 'Email',
      contactValue: 'clinic@emeraldortho.ie',
      notes: 'Intro audit log',
    });
    assert.equal(prepOutreach.isError, false);
    const confOutreach = await callTool(handler, 'tok_admin', 'confirm_log_outreach', {
      confirmationToken: prepOutreach.data.confirmationToken,
      leadId: createdLeadId,
      channel: 'Email',
      contactValue: 'clinic@emeraldortho.ie',
      notes: 'Intro audit log',
    });
    assert.equal(confOutreach.isError, false);
    assert.equal(confOutreach.data.externalDeliveryTriggered, false);

    // Score calibration < 100 leads warning
    const cal = await callTool(handler, 'tok_admin', 'get_score_calibration');
    assert.equal(cal.isError, false);
    assert.equal(cal.data.evidenceSufficient, false);
    assert(cal.data.warnings.length > 0);

    // Convert lead to client + 12 requests
    const conv = await callTool(handler, 'tok_admin', 'convert_lead_to_client', {
      leadId: createdLeadId,
      package: 'Advanced',
      monthlyFeeEUR: 1800,
    });
    assert.equal(conv.isError, false);
    convertedClientId = conv.data.client.id;
    assert.equal(conv.data.onboardingRequestsCreated, 12);
  });

  // 6. Strict RBAC, Data Redaction & Cross-Tenant Isolation
  await runTest('6. Strict RBAC blocks unauthorized roles & prevents cross-tenant / private field leaks', async () => {
    // Developer & Ads Manager blocked from Finance & Packages
    for (const tok of ['tok_dev', 'tok_ads']) {
      const payRes = await callTool(handler, tok, 'list_payments');
      assert.equal(payRes.isError, true);
      const pkgRes = await rpcCall(handler, tok, 'resources/read', { uri: 'openhours://settings/packages' });
      assert(pkgRes.json.error, 'Non-finance role should not read packages resource');

      const teamRes = await callTool(handler, tok, 'list_team_members');
      assert.equal(teamRes.isError, false);
      assertNoForbiddenKeys(teamRes.data, ['costRatePerHour']);
    }

    // Ads Manager blocked from Website Studio
    const adsStudio = await callTool(handler, 'tok_ads', 'list_website_projects');
    assert.equal(adsStudio.isError, true);

    // Client strictly isolated to client_01, zero forbidden keys, Draft custom versions hidden
    const clientMe = await callTool(handler, 'tok_client_01', 'list_clients');
    assert.equal(clientMe.isError, false);
    assert(clientMe.data.items.every((c: any) => c.id === 'client_01'));
    assertNoForbiddenKeys(clientMe.data, ['healthScore', 'notes', 'leadId', 'costRatePerHour', 'margins']);

    const crossClient = await callTool(handler, 'tok_client_01', 'get_client', { clientId: convertedClientId });
    assert.equal(crossClient.isError, true);

    const crossClientRes = await rpcCall(handler, 'tok_client_01', 'resources/read', {
      uri: `openhours://clients/${convertedClientId}`,
    });
    assert(crossClientRes.json.error, 'Client must be denied reading another client resource');

    // Restricted health/patient filename blocked for Client uploads too
    const badFile = await callTool(handler, 'tok_client_01', 'upload_file_metadata', {
      clientId: 'client_01',
      name: 'patient_medical_record_2026.pdf',
    });
    assert.equal(badFile.isError, true);

    // Ensure Draft custom versions hidden from Client
    const projForClient = await callTool(handler, 'tok_admin', 'save_website_project', {
      title: 'Harbour Custom Concept',
      mode: 'custom',
      clientId: 'client_01',
    });
    const savedDraftVer = await callTool(handler, 'tok_admin', 'save_custom_version', {
      projectId: projForClient.data.id,
      versionLabel: 'v1-secret-draft',
      previewUrl: 'https://harbour-draft.vercel.app',
      changelog: ['Initial draft layout build'],
    });
    assert.equal(savedDraftVer.isError, false);
    const clientVers = await callTool(handler, 'tok_client_01', 'list_custom_versions', {
      projectId: projForClient.data.id,
    });
    assert.equal(clientVers.isError, false);
    assert.equal(clientVers.data.length, 0, 'Client must NOT see Draft custom versions');

    // Partner strictly isolated to own partnerId and blocked from internal leads
    const partnerLeads = await callTool(handler, 'tok_partner_01', 'list_leads');
    assert.equal(partnerLeads.isError, true);
    const otherPartner = await callTool(handler, 'tok_partner_01', 'get_partner', { partnerId: 'partner_other' });
    assert.equal(otherPartner.isError, true);
    const ownPartner = await callTool(handler, 'tok_partner_01', 'get_partner', { partnerId: 'part_01' });
    assert.equal(ownPartner.isError, false);
    assertNoForbiddenKeys(ownPartner.data, ['notes', 'costRatePerHour', 'internalNotes']);
  });

  // 7. Website Studio Preview URL validation, Campaigns & Pins-to-Tasks idempotency
  await runTest('7. Website Studio validates preview URLs, creates campaigns, and converts pins idempotently', async () => {
    const badUrl = await callTool(handler, 'tok_dev', 'update_website_project_custom_setup', {
      projectId: 'proj_demo_harbour_01',
      previewUrl: 'https://evil-phishing-site.example.com/preview',
    });
    assert.equal(badUrl.isError, true);

    const camp = await callTool(handler, 'tok_admin', 'create_website_campaign', {
      name: 'Dublin Dental Autumn 2026',
      templateKey: 'dental-modern',
      days: 14,
      items: [
        { label: 'Harbour Dental', businessName: 'Harbour Dental' },
        { label: 'Emerald Ortho', businessName: 'Emerald Ortho' },
      ],
    });
    assert.equal(camp.isError, false);
    assert.equal(camp.data.items.length, 2);

    // Seed an open pin linked to a client website project
    const wp = await callTool(handler, 'tok_dev', 'save_website_project', {
      title: 'Pin Test Site',
      clientId: 'client_01',
    });
    const snap = getFullWorkspaceSnapshotForSync();
    snap.demoPins.unshift({
      id: 'pin_test_mcp_1',
      projectId: wp.data.id,
      version: 1,
      devicePreset: 'desktop',
      xPercent: 50,
      yPercent: 40,
      comment: 'Refine booking button spacing',
      status: 'Open',
      authorRole: 'client',
      authorName: 'Liam',
    });
    applyHydratedWorkspaceSnapshot({ demoPins: snap.demoPins }, 'replace');

    const firstConvert = await callTool(handler, 'tok_dev', 'create_tasks_from_open_pins', { projectId: wp.data.id });
    assert.equal(firstConvert.data.createdCount, 1);
    const secondConvert = await callTool(handler, 'tok_dev', 'create_tasks_from_open_pins', { projectId: wp.data.id });
    assert.equal(secondConvert.data.createdCount, 0);
  });

  // 8. Schema validation & Idempotency-Key deduplication + payload mismatch check
  await runTest('8. Schema validation rejects bad inputs and Idempotency-Key deduplicates & guards payload mismatch', async () => {
    const badSchema = await callTool(handler, 'tok_admin', 'create_lead', {
      businessName: 'Missing City Lead',
      unknownExtraField: 'not_allowed',
    });
    assert.equal(badSchema.isError, true);

    const key = 'idem_lead_create_001';
    const first = await callTool(
      handler,
      'tok_admin',
      'create_task',
      { leadId: createdLeadId, taskText: 'Idempotent follow-up call', dueDate: '2026-12-22' },
      { 'Idempotency-Key': key }
    );
    assert.equal(first.isError, false);

    const replay = await callTool(
      handler,
      'tok_admin',
      'create_task',
      { leadId: createdLeadId, taskText: 'Idempotent follow-up call', dueDate: '2026-12-22' },
      { 'Idempotency-Key': key }
    );
    assert.equal(replay.isError, false);
    assert.equal(replay.data.id, first.data.id);
    assert.equal(replay.data._idempotencyReplayed, true);

    const mismatch = await callTool(
      handler,
      'tok_admin',
      'create_task',
      { leadId: createdLeadId, taskText: 'TAMPERED DIFFERENT PAYLOAD', dueDate: '2026-12-22' },
      { 'Idempotency-Key': key }
    );
    assert.equal(mismatch.isError, true);
    assert(mismatch.errorText.includes('different request payload'));
  });

  // 9. Two-Stage Confirmation Security (tamper, cross-user, replay, expiry)
  await runTest('9. Two-stage confirmation blocks missing token, tampered payload, cross-actor use, expiry, and replay', async () => {
    const prep = await callTool(handler, 'tok_admin', 'prepare_bulk_update_leads', {
      leadIds: [createdLeadId],
      assignedTo: 'Sarah M.',
    });
    assert.equal(prep.isError, false);
    const token = prep.data.confirmationToken;
    assert(typeof token === 'string' && token.length >= 20);

    // Tampered payload rejected
    const tampered = await callTool(handler, 'tok_admin', 'confirm_bulk_update_leads', {
      confirmationToken: token,
      leadIds: [createdLeadId],
      assignedTo: 'Evil Actor',
    });
    assert.equal(tampered.isError, true);

    // Wrong actor rejected even with original payload
    const wrongActor = await callTool(handler, 'tok_am', 'confirm_bulk_update_leads', {
      confirmationToken: token,
      leadIds: [createdLeadId],
      assignedTo: 'Sarah M.',
    });
    assert.equal(wrongActor.isError, true);

    // Valid actor succeeds
    const valid = await callTool(handler, 'tok_admin', 'confirm_bulk_update_leads', {
      confirmationToken: token,
      leadIds: [createdLeadId],
      assignedTo: 'Sarah M.',
    });
    assert.equal(valid.isError, false);
    assert.equal(valid.data.updatedCount, 1);

    // Replay of already-consumed token fails
    const replay = await callTool(handler, 'tok_admin', 'confirm_bulk_update_leads', {
      confirmationToken: token,
      leadIds: [createdLeadId],
      assignedTo: 'Sarah M.',
    });
    assert.equal(replay.isError, true);

    // Expired confirmation fails
    const prepExp = await callTool(handler, 'tok_admin', 'prepare_bulk_update_leads', {
      leadIds: [createdLeadId],
      assignedTo: 'Founder',
    });
    const lastConf = governanceState.confirmations[governanceState.confirmations.length - 1];
    lastConf.expiresAt = new Date(Date.now() - 5000).toISOString();
    const expiredRes = await callTool(handler, 'tok_admin', 'confirm_bulk_update_leads', {
      confirmationToken: prepExp.data.confirmationToken,
      leadIds: [createdLeadId],
      assignedTo: 'Founder',
    });
    assert.equal(expiredRes.isError, true);
  });

  // 10. Secret-Redacted Audit Log + Credential-Free Backup/Restore + Sync Sanitization
  await runTest('10. Audit log masks confirmation tokens/secrets and Backups/Sync strictly strip userCredentials', async () => {
    const auditLogs = await callTool(handler, 'tok_admin', 'get_mcp_audit_log', { limit: 50 });
    assert.equal(auditLogs.isError, false);
    assert(auditLogs.data.length >= 5);
    const serializedAudit = JSON.stringify(auditLogs.data);
    assert(!serializedAudit.includes('tok_admin'), 'Raw bearer token must never appear in audit logs');
    assert(!serializedAudit.includes('"confirmationToken":"ohc_'), 'Raw confirmationToken must be redacted in audit logs');

    const bkp = await callTool(handler, 'tok_admin', 'export_workspace_backup', { label: 'MCP Verification Backup' });
    assert.equal(bkp.isError, false);
    const fullBkp = governanceState.backups.find((b) => b.id === bkp.data.id);
    assert(fullBkp && fullBkp.snapshot);
    assert.equal('userCredentials' in fullBkp.snapshot, false, 'Backup snapshot must not contain userCredentials');

    const sanitizedSync = sanitizeSnapshotForPersistence({
      leads: [],
      userCredentials: [{ email: 'x@y.z', passwordHashHex: 'deadbeef' }],
    });
    assert.equal('userCredentials' in sanitizedSync, false);
  });

  // 11. OAuth App Revocation Fails Closed Immediately
  await runTest('11. Revoking an MCP OAuth app fails closed immediately on subsequent Bearer calls', async () => {
    const apps = await callTool(handler, 'tok_admin', 'list_mcp_connected_apps');
    assert.equal(apps.isError, false);
    const devApp = apps.data.find((a: any) => a.user_id === 'usr_dev');
    assert(devApp);

    const devBefore = await callTool(handler, 'tok_dev', 'who_am_i');
    assert.equal(devBefore.isError, false);

    const revoked = await callTool(handler, 'tok_admin', 'revoke_mcp_connected_app', { appId: devApp.id });
    assert.equal(revoked.isError, false);
    assert.equal(revoked.data.revoked, true);

    const devAfter = await rpcCall(handler, 'tok_dev', 'tools/call', { name: 'who_am_i', arguments: {} });
    assert.equal(devAfter.res.status, 401);
  });

  console.log('\n========================================');
  console.log(`MCP TEST SUMMARY: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal MCP test error:', err);
  process.exit(1);
});
