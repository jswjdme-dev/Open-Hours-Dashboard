import type {
  Client,
  ClientMonthlyReport,
  ClientPortal,
  ClientSuggestion,
  ClientWeeklySnapshot,
  Project,
  ReferralCredit,
} from '../../../../src/types/index.ts';
import type { McpToolDefinition } from '../types.ts';
import {
  ADMIN_AM_ROLES,
  INTERNAL_ROLES,
  makeId,
  paginateList,
  todayIsoDate,
} from './common.ts';
import {
  PermissionError,
  redactClientForActor,
  stripForbiddenClientPortalFields,
} from '../permissions.ts';

function assertClientOwner(actor: any, clientId: string) {
  if (actor.role === 'Client' && actor.clientId !== clientId) {
    throw new PermissionError('Client accounts may only view or act on their own portal.');
  }
}

export const reportsPortalReferralsTools: McpToolDefinition[] = [
  {
    name: 'list_monthly_reports',
    title: 'List Monthly Reports',
    description:
      'Lists client monthly reports. Client accounts strictly see Published reports for their own clientId.',
    moduleId: 'client-reports',
    actionType: 'read',
    allowedRoles: ['Admin', 'Account Manager', 'Developer', 'Ads Manager', 'Client'],
    inputSchema: {
      type: 'object',
      properties: {
        clientId: { type: 'string' },
        status: { type: 'string', enum: ['Draft', 'Published'] },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const list = (await store.listCollection('monthlyReports')) as ClientMonthlyReport[];
      const filtered = list.filter((r) => {
        if (actor.role === 'Client') {
          if (r.clientId !== actor.clientId || r.status !== 'Published') return false;
        }
        if (args.clientId && r.clientId !== args.clientId) return false;
        if (args.status && r.status !== args.status) return false;
        return true;
      });
      return paginateList(
        actor.role === 'Client' ? stripForbiddenClientPortalFields(filtered) : filtered,
        args.limit,
        args.offset
      );
    },
  },
  {
    name: 'save_monthly_report_draft',
    title: 'Save Monthly Report Draft',
    description: 'Creates or updates a Draft monthly report for a client.',
    moduleId: 'client-reports',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        clientId: { type: 'string', minLength: 1 },
        month: { type: 'string', minLength: 1 },
        headlineSummary: { type: 'string', minLength: 1 },
        highlights: { type: 'array', items: { type: 'string' } },
        nextMonthPlan: { type: 'string' },
        metrics: { type: 'array' },
      },
      required: ['clientId', 'month', 'headlineSummary'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const report = {
        id: args.id || makeId('mrep'),
        clientId: args.clientId,
        month: args.month,
        status: 'Draft',
        headlineSummary: args.headlineSummary,
        highlights: args.highlights || [],
        nextMonthPlan: args.nextMonthPlan || '',
        metrics: args.metrics || [],
        updatedAt: new Date().toISOString(),
        preparedBy: actor.displayName,
      };
      await store.upsertRecord('monthlyReports', report);
      return report;
    },
  },
  {
    name: 'prepare_publish_monthly_report',
    title: 'Prepare Publish Monthly Report',
    description:
      'Stage 1 of 2: Validates a monthly report draft before making it visible inside the Client Portal.',
    moduleId: 'client-reports',
    actionType: 'prepare',
    requiresConfirmation: true,
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: { reportId: { type: 'string', minLength: 1 } },
      required: ['reportId'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      const reports = (await store.listCollection('monthlyReports')) as any[];
      const report = reports.find((r) => r.id === args.reportId);
      if (!report) throw new Error(`Monthly report "${args.reportId}" not found.`);
      return confirmationService.prepare({
        actor,
        confirmToolName: 'confirm_publish_monthly_report',
        payload: args,
        previewSummary: {
          reportId: report.id,
          clientId: report.clientId,
          month: report.month,
          currentStatus: report.status,
          headlineSummary: report.headlineSummary,
        },
      });
    },
  },
  {
    name: 'confirm_publish_monthly_report',
    title: 'Confirm Publish Monthly Report',
    description: 'Stage 2 of 2: Publishes the monthly report to the Client Portal.',
    moduleId: 'client-reports',
    actionType: 'confirm',
    requiresConfirmation: true,
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        confirmationToken: { type: 'string', minLength: 10 },
        reportId: { type: 'string', minLength: 1 },
      },
      required: ['confirmationToken', 'reportId'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      const { confirmationToken, ...payload } = args;
      const consumed = await confirmationService.consume({
        actor,
        confirmToolName: 'confirm_publish_monthly_report',
        confirmationToken,
        payload,
      });
      const reports = (await store.listCollection('monthlyReports')) as any[];
      const report = reports.find((r) => r.id === payload.reportId);
      if (!report) throw new Error(`Monthly report "${payload.reportId}" not found.`);
      const updated = {
        ...report,
        status: 'Published',
        publishedAt: new Date().toISOString(),
        publishedBy: actor.displayName,
      };
      await store.upsertRecord('monthlyReports', updated);
      return { confirmationId: consumed.id, report: updated };
    },
  },
  {
    name: 'list_weekly_snapshots',
    title: 'List Weekly Snapshots',
    description: 'Lists weekly client performance snapshots (Client sees own Published snapshots only).',
    moduleId: 'client-reports',
    actionType: 'read',
    allowedRoles: ['Admin', 'Account Manager', 'Developer', 'Ads Manager', 'Client'],
    inputSchema: {
      type: 'object',
      properties: { clientId: { type: 'string' } },
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const snaps = (await store.listCollection('weeklySnapshots')) as ClientWeeklySnapshot[];
      return snaps.filter((s) => {
        if (actor.role === 'Client' && (s.clientId !== actor.clientId || s.status !== 'Published')) return false;
        if (args.clientId && s.clientId !== args.clientId) return false;
        return true;
      });
    },
  },
  {
    name: 'list_client_suggestions',
    title: 'List Growth Suggestions',
    description: 'Lists upgrade/service suggestions for clients (Client only sees non-Draft suggestions for own account).',
    moduleId: 'client-reports',
    actionType: 'read',
    allowedRoles: ['Admin', 'Account Manager', 'Developer', 'Client'],
    inputSchema: {
      type: 'object',
      properties: { clientId: { type: 'string' } },
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const list = (await store.listCollection('clientSuggestions')) as ClientSuggestion[];
      const filtered = list.filter((s) => {
        if (s.archivedAt) return false;
        if (actor.role === 'Client') {
          if (s.clientId !== actor.clientId || s.status === 'Draft') return false;
        }
        if (args.clientId && s.clientId !== args.clientId) return false;
        return true;
      });
      return actor.role === 'Client' ? stripForbiddenClientPortalFields(filtered) : filtered;
    },
  },
  {
    name: 'get_client_portal_view',
    title: 'Get Client Portal View Model',
    description:
      'Returns the 5-tab Client Portal view (Home, Progress, Action Items, Reports, Files & Support) with strict privacy redaction.',
    moduleId: 'client-portal',
    actionType: 'read',
    allowedRoles: ['Admin', 'Account Manager', 'Client'],
    inputSchema: {
      type: 'object',
      properties: { clientId: { type: 'string' } },
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const targetClientId = actor.role === 'Client' ? actor.clientId : args.clientId;
      if (!targetClientId) throw new Error('clientId is required.');
      assertClientOwner(actor, targetClientId);

      const [clients, projects, requests, files, reports, tickets, portalExp] = await Promise.all([
        store.listCollection('clients') as Promise<Client[]>,
        store.listCollection('projects') as Promise<Project[]>,
        store.listCollection('requests'),
        store.listCollection('files'),
        store.listCollection('monthlyReports'),
        store.listCollection('tickets'),
        store.getSetting('portal_experience_config'),
      ]);

      const client = clients.find((c) => c.id === targetClientId);
      if (!client) throw new Error(`Client "${targetClientId}" not found.`);

      const viewModel = {
        tabs: ['home', 'progress', 'actions', 'reports', 'files_support'],
        client: redactClientForActor(client, { ...actor, role: 'Client' } as any),
        project: projects.find((p) => p.clientId === targetClientId) || null,
        actionItems: requests.filter(
          (r: any) => r.clientId === targetClientId && !r.archivedAt && r.visibleToClient !== false
        ),
        publishedReports: reports.filter(
          (r: any) => r.clientId === targetClientId && r.status === 'Published'
        ),
        sharedFiles: files.filter(
          (f: any) => f.clientId === targetClientId && !f.archivedAt && f.visibleToClient !== false
        ),
        tickets: tickets.filter((t: any) => t.clientId === targetClientId && !t.archivedAt),
        portalExperience: portalExp || null,
      };
      return stripForbiddenClientPortalFields(viewModel);
    },
  },
  {
    name: 'update_client_portal_settings',
    title: 'Update Client Portal Settings',
    description: 'Updates Client Portal visibility flags, feature overrides, or portal presets for a client.',
    moduleId: 'client-portal',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        clientId: { type: 'string', minLength: 1 },
        portalEnabled: { type: 'boolean' },
        visibleSections: { type: 'object' },
        featureOverrides: { type: 'object' },
      },
      required: ['clientId'],
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const portals = (await store.listCollection('portals')) as ClientPortal[];
      const existing = portals.find((p) => p.clientId === args.clientId) || {
        id: makeId('portal'),
        clientId: args.clientId,
        portalEnabled: true,
        visibleSections: {
          projectProgress: true,
          requests: true,
          files: true,
          meetings: true,
          tickets: true,
          monthlyReport: true,
        },
        createdAt: todayIsoDate(),
        updatedAt: todayIsoDate(),
      };
      const updated = {
        ...existing,
        ...(args.portalEnabled !== undefined ? { portalEnabled: args.portalEnabled } : {}),
        ...(args.visibleSections ? { visibleSections: { ...existing.visibleSections, ...args.visibleSections } } : {}),
        updatedAt: todayIsoDate(),
      };
      await store.upsertRecord('portals', updated);
      if (args.featureOverrides) {
        const clients = (await store.listCollection('clients')) as Client[];
        const client = clients.find((c) => c.id === args.clientId);
        if (client) {
          await store.upsertRecord('clients', {
            ...client,
            portalFeatureOverrides: { ...(client.portalFeatureOverrides || {}), ...args.featureOverrides },
          });
        }
      }
      return updated;
    },
  },
  {
    name: 'prepare_update_portal_experience',
    title: 'Prepare Update Portal Experience Config',
    description: 'Stage 1 of 2: Previews changes to global Client Portal experience settings and issues confirmation token.',
    moduleId: 'client-portal',
    actionType: 'prepare',
    requiresConfirmation: true,
    requiresAdmin: true,
    allowedRoles: ['Admin'],
    inputSchema: {
      type: 'object',
      properties: {
        welcomeHeadline: { type: 'string' },
        welcomeMessage: { type: 'string' },
        checklistItems: { type: 'array' },
        welcomeFlow: { type: 'object' },
      },
      additionalProperties: false,
    },
    handler: async (args, { actor, confirmationService }) =>
      confirmationService.prepare({
        actor,
        confirmToolName: 'confirm_update_portal_experience',
        payload: args,
        previewSummary: args,
      }),
  },
  {
    name: 'confirm_update_portal_experience',
    title: 'Confirm Update Portal Experience Config',
    description: 'Stage 2 of 2: Saves global Client Portal experience settings.',
    moduleId: 'client-portal',
    actionType: 'confirm',
    requiresConfirmation: true,
    requiresAdmin: true,
    allowedRoles: ['Admin'],
    inputSchema: {
      type: 'object',
      properties: {
        confirmationToken: { type: 'string', minLength: 10 },
        welcomeHeadline: { type: 'string' },
        welcomeMessage: { type: 'string' },
        checklistItems: { type: 'array' },
        welcomeFlow: { type: 'object' },
      },
      required: ['confirmationToken'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      const { confirmationToken, ...payload } = args;
      const consumed = await confirmationService.consume({
        actor,
        confirmToolName: 'confirm_update_portal_experience',
        confirmationToken,
        payload,
      });
      const prev = (await store.getSetting('portal_experience_config')) || {};
      const next = { ...prev, ...payload };
      await store.saveSetting('portal_experience_config', next, actor.userId);
      return { confirmationId: consumed.id, portalExperienceConfig: next };
    },
  },
  // Referral Programme & Credits
  {
    name: 'get_client_referral_details',
    title: 'Get Client Referral Summary',
    description: 'Returns a client referral summary and credits within caller permissions.',
    moduleId: 'client-portal',
    actionType: 'read',
    allowedRoles: ['Admin', 'Account Manager', 'Client'],
    inputSchema: {
      type: 'object',
      properties: { clientId: { type: 'string' } },
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const targetClientId = actor.role === 'Client' ? actor.clientId : args.clientId;
      if (!targetClientId) throw new Error('clientId is required.');
      assertClientOwner(actor, targetClientId);

      const [credits, cfg] = await Promise.all([
        store.listCollection('referralCredits') as Promise<ReferralCredit[]>,
        store.getSetting('referral_programme_config'),
      ]);
      const clientCredits = credits.filter(
        (c) => c.referrerClientId === targetClientId || (c as any).clientId === targetClientId
      );
      return stripForbiddenClientPortalFields({
        clientId: targetClientId,
        credits: clientCredits,
        programmeConfig: cfg || null,
      });
    },
  },
  {
    name: 'prepare_update_referral_programme',
    title: 'Prepare Update Referral Programme Defaults',
    description: 'Stage 1 of 2: Previews changes to Referral Programme rewards and tiers and issues confirmation token.',
    moduleId: 'client-portal',
    actionType: 'prepare',
    requiresConfirmation: true,
    requiresAdmin: true,
    allowedRoles: ['Admin'],
    inputSchema: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean' },
        friendRewardMonths: { type: 'number', minimum: 0 },
        defaultMilestoneRows: { type: 'array' },
      },
      additionalProperties: false,
    },
    handler: async (args, { actor, confirmationService }) =>
      confirmationService.prepare({
        actor,
        confirmToolName: 'confirm_update_referral_programme',
        payload: args,
        previewSummary: args,
      }),
  },
  {
    name: 'confirm_update_referral_programme',
    title: 'Confirm Update Referral Programme Defaults',
    description: 'Stage 2 of 2: Saves Referral Programme defaults.',
    moduleId: 'client-portal',
    actionType: 'confirm',
    requiresConfirmation: true,
    requiresAdmin: true,
    allowedRoles: ['Admin'],
    inputSchema: {
      type: 'object',
      properties: {
        confirmationToken: { type: 'string', minLength: 10 },
        enabled: { type: 'boolean' },
        friendRewardMonths: { type: 'number', minimum: 0 },
        defaultMilestoneRows: { type: 'array' },
      },
      required: ['confirmationToken'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      const { confirmationToken, ...payload } = args;
      const consumed = await confirmationService.consume({
        actor,
        confirmToolName: 'confirm_update_referral_programme',
        confirmationToken,
        payload,
      });
      const prev = (await store.getSetting('referral_programme_config')) || {};
      const next = { ...prev, ...payload };
      await store.saveSetting('referral_programme_config', next, actor.userId);
      return { confirmationId: consumed.id, referralProgrammeConfig: next };
    },
  },
];
