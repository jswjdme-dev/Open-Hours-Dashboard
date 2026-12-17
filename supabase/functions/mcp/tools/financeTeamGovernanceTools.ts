import type {
  Client,
  Invoice,
  Payment,
  Project,
  TeamMemberProfile,
  SubTeam,
  SubTeamMember,
  TeamRequest,
  TimeEntry,
} from '../_shared/types.ts';
import { computeMRRFromPayments } from '../_shared/logic.ts';
import type { McpToolDefinition } from '../types.ts';
import {
  ADMIN_AM_ROLES,
  INTERNAL_ROLES,
  makeId,
  paginateList,
  todayIsoDate,
} from './common.ts';
import {
  canExportData,
  redactTeamMemberForActor,
} from '../permissions.ts';
import {
  computeLiveConsistencyChecks,
  computeTeamPerformance,
} from '../domainAnalytics.ts';

/**
 * Keeps MCP role changes aligned with the Team Members UI role presets.
 * A role change must never inherit the previous role's broader permissions.
 */
function getTeamMemberRolePermissionDefaults(role: string): TeamMemberProfile['permissions'] {
  const allNavKeys = [
    'overview',
    'reports-growth',
    'growth-trend',
    'growth-funnel',
    'growth-comparison',
    'leads',
    'pipeline',
    'tasks',
    'channel-settings',
    'follow-up-settings',
    'outreach',
    'suppression',
    'partnerships',
    'intelligence-performance',
    'intelligence-niche',
    'intelligence-bottleneck',
    'intelligence-score',
    'intelligence-learning',
    'intelligence-experiments',
    'clients',
    'delivery',
    'client-reports',
    'client-requests',
    'client-files',
    'meetings',
    'tickets',
    'payments',
    'invoices',
    'mrr',
    'partner-fees',
    'team-my-work',
    'team-members',
    'team-sub-teams',
    'team-time-tracker',
    'team-performance',
    'team-settings',
    'studio-projects',
    'studio-templates',
    'settings-audit',
    'settings-backup',
    'settings-consistency',
    'settings',
  ];
  const navigationAccess: TeamMemberProfile['permissions']['navigationAccess'] = {};

  if (role === 'Admin') {
    allNavKeys.forEach((key) => { navigationAccess[key] = 'edit'; });
    return {
      navigationAccess,
      canSeeRevenuePayments: true,
      canSeeCostRates: true,
      canExportData: true,
      canSeeClientContactDetails: true,
    };
  }

  if (role === 'Account Manager') {
    allNavKeys.forEach((key) => {
      if (['payments', 'mrr', 'partner-fees', 'settings-backup', 'settings-consistency', 'team-settings'].includes(key)) {
        navigationAccess[key] = 'none';
      } else if (['invoices', 'settings-audit', 'team-performance', 'intelligence-performance', 'client-reports'].includes(key)) {
        navigationAccess[key] = 'view';
      } else {
        navigationAccess[key] = 'edit';
      }
    });
    return {
      navigationAccess,
      canSeeRevenuePayments: false,
      canSeeCostRates: false,
      canExportData: false,
      canSeeClientContactDetails: true,
    };
  }

  if (role === 'Developer') {
    allNavKeys.forEach((key) => {
      if (['delivery', 'client-requests', 'client-files', 'tickets', 'tasks', 'team-time-tracker', 'team-my-work', 'studio-projects', 'studio-templates'].includes(key)) {
        navigationAccess[key] = 'edit';
      } else if (['overview', 'clients', 'client-reports', 'meetings', 'team-members', 'settings'].includes(key)) {
        navigationAccess[key] = 'view';
      } else {
        navigationAccess[key] = 'none';
      }
    });
    return {
      navigationAccess,
      canSeeRevenuePayments: false,
      canSeeCostRates: false,
      canExportData: false,
      canSeeClientContactDetails: false,
    };
  }

  if (role === 'Ads Manager') {
    allNavKeys.forEach((key) => {
      if (['reports-growth', 'growth-trend', 'growth-funnel', 'growth-comparison', 'outreach', 'intelligence-niche', 'team-time-tracker', 'team-my-work'].includes(key)) {
        navigationAccess[key] = 'edit';
      } else if (['overview', 'leads', 'clients', 'client-reports', 'team-members', 'settings'].includes(key)) {
        navigationAccess[key] = 'view';
      } else {
        navigationAccess[key] = 'none';
      }
    });
    return {
      navigationAccess,
      canSeeRevenuePayments: false,
      canSeeCostRates: false,
      canExportData: false,
      canSeeClientContactDetails: false,
    };
  }

  allNavKeys.forEach((key) => { navigationAccess[key] = 'view'; });
  return {
    navigationAccess,
    canSeeRevenuePayments: false,
    canSeeCostRates: false,
    canExportData: false,
    canSeeClientContactDetails: false,
  };
}

function validatePackageTiers(packages: unknown): asserts packages is Array<{
  id: string;
  name: string;
  startingPriceEUR: number;
  currency: string;
  featureList: string[];
  isStartingFrom: boolean;
}> {
  if (!Array.isArray(packages) || packages.length < 3) {
    throw new Error('Packages configuration must contain all 3 tiers.');
  }
  const ids = new Set<string>();
  for (const [index, raw] of packages.entries()) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error(`Package tier ${index + 1} must be an object.`);
    }
    const tier = raw as Record<string, unknown>;
    for (const field of ['id', 'name', 'currency'] as const) {
      if (typeof tier[field] !== 'string' || !tier[field].trim()) {
        throw new Error(`Package tier ${index + 1} requires a non-empty ${field}.`);
      }
    }
    if (ids.has(tier.id as string)) {
      throw new Error(`Package tier ID "${tier.id}" must be unique.`);
    }
    ids.add(tier.id as string);
    if (typeof tier.startingPriceEUR !== 'number' || !Number.isFinite(tier.startingPriceEUR) || tier.startingPriceEUR < 0) {
      throw new Error(`Package tier "${tier.id}" requires a non-negative numeric startingPriceEUR.`);
    }
    if (!Array.isArray(tier.featureList) || !tier.featureList.every((feature) => typeof feature === 'string')) {
      throw new Error(`Package tier "${tier.id}" requires a featureList array of strings.`);
    }
    if (typeof tier.isStartingFrom !== 'boolean') {
      throw new Error(`Package tier "${tier.id}" requires a boolean isStartingFrom value.`);
    }
  }
}

const DEFAULT_PACKAGES_SETTINGS = {
  packages: [
    {
      id: 'regular',
      name: 'Regular Care',
      startingPriceEUR: 450,
      currency: 'EUR',
      featureList: [
        'Single responsive website experience',
        'Mobile optimization & speed tuning',
        'Continuous SSL, security monitoring & hosting',
        'Monthly content update allowance',
        'Dedicated account manager support',
      ],
      isStartingFrom: true,
    },
    {
      id: 'advanced',
      name: 'Advanced Growth',
      startingPriceEUR: 750,
      currency: 'EUR',
      featureList: [
        'Multi-page dynamic digital presence',
        'Lead capture form & workflow routing',
        'Quarterly design & section updates',
        'Google Business Profile integration',
        'Priority technical SLA & weekly backups',
      ],
      isStartingFrom: true,
    },
    {
      id: 'premium',
      name: 'Premium Custom',
      startingPriceEUR: 1200,
      currency: 'EUR',
      featureList: [
        'Custom bespoke website architecture',
        'Multi-location or multi-service routing',
        'Advanced booking / enquiry workflows',
        'Continuous conversion rate optimization',
        'Strategic quarterly review & dedicated developer',
      ],
      isStartingFrom: true,
    },
  ],
  updatedAt: '2026-10-15T12:00:00Z',
  updatedBy: 'Founder',
};

const PACKAGE_TIER_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string', minLength: 1 },
    name: { type: 'string', minLength: 1 },
    startingPriceEUR: { type: 'number', minimum: 0 },
    currency: { type: 'string', minLength: 1 },
    featureList: { type: 'array', items: { type: 'string' } },
    isStartingFrom: { type: 'boolean' },
  },
  required: ['id', 'name', 'startingPriceEUR', 'currency', 'featureList', 'isStartingFrom'],
  additionalProperties: false,
};

export const financeTeamGovernanceTools: McpToolDefinition[] = [
  // ========================================================================
  // BUSINESS / FINANCE (Strict Admin & authorized AM ONLY)
  // ========================================================================
  {
    name: 'list_payments',
    title: 'List Client Payments',
    description: 'Lists client payments filtered by clientId or status. Strictly blocked for Developer, Ads Manager, Client, and Partner.',
    moduleId: 'payments',
    actionType: 'read',
    requiresFinanceAccess: true,
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        clientId: { type: 'string' },
        status: { type: 'string', enum: ['Pending', 'Paid', 'Overdue', 'Failed', 'Refunded'] },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const list = (await store.listCollection('payments')) as Payment[];
      const filtered = list.filter(
        (p) => (!args.clientId || p.clientId === args.clientId) && (!args.status || p.status === args.status)
      );
      return paginateList(filtered, args.limit, args.offset);
    },
  },
  {
    name: 'create_payment',
    title: 'Record Client Payment',
    description: 'Creates a payment record for a client.',
    moduleId: 'payments',
    actionType: 'write',
    requiresFinanceAccess: true,
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        clientId: { type: 'string', minLength: 1 },
        amountEUR: { type: 'number', minimum: 0 },
        kind: { type: 'string', enum: ['Setup', 'Monthly care', 'Other'] },
        method: { type: 'string', enum: ['Bank transfer', 'Stripe', 'Card', 'Other'] },
        status: { type: 'string', enum: ['Pending', 'Paid'] },
        paidAt: { type: 'string' },
      },
      required: ['clientId', 'amountEUR', 'kind'],
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const status = args.status || 'Paid';
      const payment = {
        id: makeId('pay'),
        clientId: args.clientId,
        amountEUR: args.amountEUR,
        kind: args.kind,
        method: args.method || 'Bank transfer',
        status,
        // A Pending payment must not look as though funds were received.
        ...(args.paidAt
          ? { paidAt: args.paidAt }
          : status === 'Paid'
            ? { paidAt: todayIsoDate() }
            : {}),
        createdAt: todayIsoDate(),
      };
      await store.upsertRecord('payments', payment);
      return payment;
    },
  },
  {
    name: 'prepare_update_payment',
    title: 'Prepare Update Payment Status/Amount',
    description: 'Stage 1 of 2: Validates a payment financial mutation and issues a single-use confirmation token.',
    moduleId: 'payments',
    actionType: 'prepare',
    requiresConfirmation: true,
    requiresFinanceAccess: true,
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        paymentId: { type: 'string', minLength: 1 },
        status: { type: 'string', enum: ['Pending', 'Paid', 'Overdue', 'Failed', 'Refunded'] },
        amountEUR: { type: 'number', minimum: 0 },
        paidAt: { type: 'string' },
      },
      required: ['paymentId', 'status'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      const list = (await store.listCollection('payments')) as Payment[];
      const payment = list.find((p) => p.id === args.paymentId);
      if (!payment) throw new Error(`Payment "${args.paymentId}" not found.`);
      return confirmationService.prepare({
        actor,
        confirmToolName: 'confirm_update_payment',
        payload: args,
        previewSummary: {
          paymentId: payment.id,
          clientId: payment.clientId,
          previousStatus: payment.status,
          nextStatus: args.status,
          previousAmountEUR: payment.amountEUR,
          nextAmountEUR: args.amountEUR ?? payment.amountEUR,
        },
      });
    },
  },
  {
    name: 'confirm_update_payment',
    title: 'Confirm Update Payment Status/Amount',
    description: 'Stage 2 of 2: Updates payment financial status/amount after consuming confirmation token.',
    moduleId: 'payments',
    actionType: 'confirm',
    requiresConfirmation: true,
    requiresFinanceAccess: true,
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        confirmationToken: { type: 'string', minLength: 10 },
        paymentId: { type: 'string', minLength: 1 },
        status: { type: 'string', enum: ['Pending', 'Paid', 'Overdue', 'Failed', 'Refunded'] },
        amountEUR: { type: 'number', minimum: 0 },
        paidAt: { type: 'string' },
      },
      required: ['confirmationToken', 'paymentId', 'status'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      const { confirmationToken, ...payload } = args;
      const consumed = await confirmationService.consume({
        actor,
        confirmToolName: 'confirm_update_payment',
        confirmationToken,
        payload,
      });
      const list = (await store.listCollection('payments')) as Payment[];
      const payment = list.find((p) => p.id === payload.paymentId);
      if (!payment) throw new Error(`Payment "${payload.paymentId}" not found.`);
      const updated = {
        ...payment,
        status: payload.status,
        ...(payload.amountEUR !== undefined ? { amountEUR: payload.amountEUR } : {}),
        ...(payload.paidAt ? { paidAt: payload.paidAt } : {}),
      };
      await store.upsertRecord('payments', updated);
      return { confirmationId: consumed.id, payment: updated };
    },
  },
  {
    name: 'list_invoices',
    title: 'List Invoices',
    description: 'Lists client invoices with status/clientId filters.',
    moduleId: 'invoices',
    actionType: 'read',
    requiresFinanceAccess: true,
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        clientId: { type: 'string' },
        status: { type: 'string', enum: ['Draft', 'Sent', 'Paid', 'Overdue', 'Void'] },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const list = (await store.listCollection('invoices')) as Invoice[];
      const filtered = list.filter(
        (i) => (!args.clientId || i.clientId === args.clientId) && (!args.status || i.status === args.status)
      );
      return paginateList(filtered, args.limit, args.offset);
    },
  },
  {
    name: 'create_invoice',
    title: 'Create Draft Invoice',
    description: 'Creates a client invoice.',
    moduleId: 'invoices',
    actionType: 'write',
    requiresFinanceAccess: true,
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        clientId: { type: 'string', minLength: 1 },
        amountEUR: { type: 'number', minimum: 0 },
        dueDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        description: { type: 'string' },
      },
      required: ['clientId', 'amountEUR', 'dueDate'],
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const inv = {
        id: makeId('inv'),
        invoiceNumber: `INV-${Date.now().toString().slice(-6)}`,
        clientId: args.clientId,
        amountEUR: args.amountEUR,
        dueDate: args.dueDate,
        description: args.description || 'Monthly Retainer & Website Care',
        status: 'Draft',
        issuedAt: todayIsoDate(),
      };
      await store.upsertRecord('invoices', inv);
      return inv;
    },
  },
  {
    name: 'prepare_update_invoice_status',
    title: 'Prepare Update Invoice Status',
    description: 'Stage 1 of 2: Validates an invoice status transition (e.g. Sent, Paid, Void) and issues confirmation token.',
    moduleId: 'invoices',
    actionType: 'prepare',
    requiresConfirmation: true,
    requiresFinanceAccess: true,
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        invoiceId: { type: 'string', minLength: 1 },
        status: { type: 'string', enum: ['Draft', 'Sent', 'Paid', 'Overdue', 'Void'] },
      },
      required: ['invoiceId', 'status'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      const list = (await store.listCollection('invoices')) as Invoice[];
      const inv = list.find((i) => i.id === args.invoiceId);
      if (!inv) throw new Error(`Invoice "${args.invoiceId}" not found.`);
      return confirmationService.prepare({
        actor,
        confirmToolName: 'confirm_update_invoice_status',
        payload: args,
        previewSummary: {
          invoiceId: inv.id,
          invoiceNumber: inv.number || (inv as any).invoiceNumber || inv.id,
          clientId: inv.clientId,
          amountEUR: inv.total ?? (inv as any).amountEUR ?? 0,
          previousStatus: inv.status,
          nextStatus: args.status,
        },
      });
    },
  },
  {
    name: 'confirm_update_invoice_status',
    title: 'Confirm Update Invoice Status',
    description: 'Stage 2 of 2: Applies invoice status transition after confirmation verification.',
    moduleId: 'invoices',
    actionType: 'confirm',
    requiresConfirmation: true,
    requiresFinanceAccess: true,
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        confirmationToken: { type: 'string', minLength: 10 },
        invoiceId: { type: 'string', minLength: 1 },
        status: { type: 'string', enum: ['Draft', 'Sent', 'Paid', 'Overdue', 'Void'] },
      },
      required: ['confirmationToken', 'invoiceId', 'status'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      const { confirmationToken, ...payload } = args;
      const consumed = await confirmationService.consume({
        actor,
        confirmToolName: 'confirm_update_invoice_status',
        confirmationToken,
        payload,
      });
      const list = (await store.listCollection('invoices')) as Invoice[];
      const inv = list.find((i) => i.id === payload.invoiceId);
      if (!inv) throw new Error(`Invoice "${payload.invoiceId}" not found.`);
      const updated = {
        ...inv,
        status: payload.status,
        ...(payload.status === 'Paid' ? { paidAt: todayIsoDate() } : {}),
      };
      await store.upsertRecord('invoices', updated);
      return { confirmationId: consumed.id, invoice: updated };
    },
  },
  {
    name: 'get_mrr_metrics',
    title: 'Get MRR / ARR Roadmap Metrics',
    description: 'Computes MRR, ARR, ARPU, and contributing payments via computeMRRFromPayments.',
    moduleId: 'mrr',
    actionType: 'read',
    requiresFinanceAccess: true,
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async (_args, { store }) => {
      const [clients, payments] = await Promise.all([
        store.listCollection('clients') as Promise<Client[]>,
        store.listCollection('payments') as Promise<Payment[]>,
      ]);
      const active = clients.filter((c) => !c.archivedAt);
      const { mrrEUR, contributingPayments } = computeMRRFromPayments(active, payments);
      const billableCount = active.filter((c) =>
        ['Live', 'Care', 'Onboarding'].includes(c.status)
      ).length;
      return {
        mrrEUR,
        arrEUR: mrrEUR * 12,
        arpuEUR: billableCount > 0 ? Math.round(mrrEUR / billableCount) : 0,
        activeBillableClients: billableCount,
        contributingPaymentsCount: contributingPayments.length,
      };
    },
  },
  {
    name: 'get_packages_settings',
    title: 'Get Packages Pricing Configuration',
    description: 'Reads configured Regular, Advanced, and Premium package pricing tiers.',
    moduleId: 'payments',
    actionType: 'read',
    requiresFinanceAccess: true,
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async (_args, { store }) => {
      const configured = await store.getSetting('packages_settings');
      // Match the Settings UI's seeded defaults when this workspace has never
      // explicitly saved package pricing to Supabase.
      if (!configured || !Array.isArray(configured.packages) || configured.packages.length < 3) {
        return {
          ...DEFAULT_PACKAGES_SETTINGS,
          packages: DEFAULT_PACKAGES_SETTINGS.packages.map((tier) => ({
            ...tier,
            featureList: [...tier.featureList],
          })),
        };
      }
      return configured;
    },
  },
  {
    name: 'prepare_update_packages_settings',
    title: 'Prepare Update Packages Pricing Configuration',
    description: 'Stage 1 of 2: Validates updates to service package tiers/pricing and issues confirmation token.',
    moduleId: 'payments',
    actionType: 'prepare',
    requiresConfirmation: true,
    requiresFinanceAccess: true,
    requiresAdmin: true,
    allowedRoles: ['Admin'],
    inputSchema: {
      type: 'object',
      properties: { packages: { type: 'array', minItems: 3, items: PACKAGE_TIER_SCHEMA } },
      required: ['packages'],
      additionalProperties: false,
    },
    handler: async (args, { actor, confirmationService }) => {
      validatePackageTiers(args.packages);
      return confirmationService.prepare({
        actor,
        confirmToolName: 'confirm_update_packages_settings',
        payload: args,
        previewSummary: { packageCount: args.packages.length },
      });
    },
  },
  {
    name: 'confirm_update_packages_settings',
    title: 'Confirm Update Packages Pricing Configuration',
    description: 'Stage 2 of 2: Saves updated package tiers after confirmation verification.',
    moduleId: 'payments',
    actionType: 'confirm',
    requiresConfirmation: true,
    requiresFinanceAccess: true,
    requiresAdmin: true,
    allowedRoles: ['Admin'],
    inputSchema: {
      type: 'object',
      properties: {
        confirmationToken: { type: 'string', minLength: 10 },
        packages: { type: 'array', minItems: 3, items: PACKAGE_TIER_SCHEMA },
      },
      required: ['confirmationToken', 'packages'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      validatePackageTiers(args.packages);
      const { confirmationToken, ...payload } = args;
      const consumed = await confirmationService.consume({
        actor,
        confirmToolName: 'confirm_update_packages_settings',
        confirmationToken,
        payload,
      });
      await store.saveSetting('packages_settings', { packages: payload.packages }, actor.userId);
      return { confirmationId: consumed.id, packages: payload.packages };
    },
  },

  // ========================================================================
  // TEAM, SUB-TEAMS, TIME TRACKER & PERFORMANCE
  // ========================================================================
  {
    name: 'list_team_members',
    title: 'List Team Members',
    description: 'Lists active team members. Cost rates are automatically stripped unless actor has canSeeCostRates.',
    moduleId: 'team-members',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: {
      type: 'object',
      properties: { includeDeactivated: { type: 'boolean' } },
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const members = (await store.listCollection('teamMembers')) as TeamMemberProfile[];
      return members
        .filter((m) => args.includeDeactivated || (m.status !== 'Deactivated' && !m.deactivatedAt))
        .map((m) => redactTeamMemberForActor(m, actor));
    },
  },
  {
    name: 'get_my_work',
    title: 'Get My Assigned Work',
    description: 'Returns delivery tasks, follow-up tasks, and internal team requests assigned to the current user.',
    moduleId: 'team-my-work',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async (_args, { actor, store }) => {
      const [projects, clients, followUps, teamRequests, teamMembers] = await Promise.all([
        store.listCollection('projects') as Promise<Project[]>,
        store.listCollection('clients') as Promise<Client[]>,
        store.listCollection('tasks'),
        store.listCollection('teamRequests') as Promise<TeamRequest[]>,
        store.listCollection('teamMembers') as Promise<TeamMemberProfile[]>,
      ]);
      const ownMember = teamMembers.find(
        (member) => member.authUserId === actor.userId || member.id === actor.userId
      );
      const ownMemberIsActive = Boolean(
        ownMember && ownMember.status === 'Active' && !ownMember.deactivatedAt
      );
      const clientMap = new Map(clients.map((c) => [c.id, c.businessName]));
      const nameLower = actor.displayName.toLowerCase();
      const memberNameLower = ownMember?.name?.toLowerCase();
      const deliveryTasks = ownMemberIsActive
        ? projects.flatMap((p) =>
            p.stages.flatMap((stage) =>
              (stage.checklist || [])
                .filter(
                  (item) =>
                    !item.done &&
                    (item.assigneeId === ownMember!.id ||
                      item.assigneeId === actor.userId ||
                      (item.assigneeName &&
                        (item.assigneeName.toLowerCase() === nameLower ||
                          item.assigneeName.toLowerCase() === memberNameLower)))
                )
                .map((item) => ({
                  ...item,
                  clientId: p.clientId,
                  clientName: clientMap.get(p.clientId) || (p as any).clientName || p.clientId,
                  stageKey: stage.key,
                }))
            )
          )
        : [];
      return {
        deliveryTasks,
        followUpTasks: ownMemberIsActive
          ? followUps.filter((task: any) => {
              const assignedTo = typeof task.assignedTo === 'string' ? task.assignedTo.toLowerCase() : '';
              return task.status === 'Pending' && Boolean(assignedTo) &&
                (assignedTo === ownMember!.id.toLowerCase() ||
                  assignedTo === nameLower ||
                  assignedTo === memberNameLower);
            })
          : [],
        teamRequests: ownMemberIsActive
          ? teamRequests.filter(
              (request) => request.toMemberId === ownMember!.id && request.status !== 'Accepted'
            )
          : [],
      };
    },
  },
  {
    name: 'list_time_entries',
    title: 'List Time Entries',
    description: 'Lists time tracker logs filtered by memberId or clientId.',
    moduleId: 'team-time-tracker',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        memberId: { type: 'string' },
        clientId: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const entries = (await store.listCollection('timeEntries')) as TimeEntry[];
      const canViewAll = actor.role === 'Admin' || actor.role === 'Account Manager';
      let requestedMemberId = args.memberId as string | undefined;

      if (!canViewAll) {
        const members = await store.listCollection('teamMembers') as any[];
        const ownMember = members.find(
          (item) => item.authUserId === actor.userId || item.id === actor.userId
        );
        if (!ownMember || ownMember.status === 'Deactivated') {
          throw new Error('Your Supabase login is not linked to an active Team Member profile.');
        }
        if (requestedMemberId && requestedMemberId !== ownMember.id) {
          throw new Error('You can only view your own time entries.');
        }
        requestedMemberId = ownMember.id;
      }

      const filtered = entries.filter((entry) => {
        if (requestedMemberId && entry.memberId !== requestedMemberId) return false;
        if (args.clientId && entry.clientId !== args.clientId) return false;
        return true;
      });
      return paginateList(filtered, args.limit, args.offset);
    },
  },
  {
    name: 'log_manual_time_entry',
    title: 'Log Manual Time Entry',
    description: 'Logs manual work duration for a member and optional client/task.',
    moduleId: 'team-time-tracker',
    actionType: 'write',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        durationMinutes: { type: 'integer', minimum: 1, maximum: 1440 },
        clientId: { type: 'string' },
        deliveryItemTitle: { type: 'string' },
        manualReason: { type: 'string', minLength: 1 },
      },
      required: ['durationMinutes', 'manualReason'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const members = await store.listCollection('teamMembers') as any[];
      const member = members.find(
        (item) => item.authUserId === actor.userId || item.id === actor.userId
      );
      if (!member || member.status === 'Deactivated') {
        throw new Error('Your Supabase login is not linked to an active Team Member profile. Ask an Admin to link it in Team Members before logging time.');
      }

      const nowIso = new Date().toISOString();
      const entry: TimeEntry = {
        id: makeId('time'),
        memberId: member.id,
        clientId: args.clientId,
        deliveryItemTitle: args.deliveryItemTitle,
        startTime: nowIso,
        endTime: nowIso,
        durationMinutes: args.durationMinutes,
        manualReason: args.manualReason,
        source: 'manual',
        createdAt: todayIsoDate(),
      };
      await store.upsertRecord('timeEntries', entry);
      return entry;
    },
  },
  {
    name: 'list_sub_teams',
    title: 'List Sub-Teams / Pods',
    description: 'Lists sub-teams and assignments within the caller’s team-member scope.',
    moduleId: 'team-sub-teams',
    actionType: 'read',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async (_args, { actor, store }) => {
      const [subTeams, memberships, clients, teamMembers] = await Promise.all([
        store.listCollection('subTeams') as Promise<SubTeam[]>,
        store.listCollection('subTeamMembers') as Promise<SubTeamMember[]>,
        store.listCollection('subTeamClients'),
        store.listCollection('teamMembers') as Promise<TeamMemberProfile[]>,
      ]);
      const activeTeams = subTeams.filter((team) => !team.archivedAt);
      let visibleTeams = activeTeams;

      if (actor.role !== 'Admin') {
        const ownMember = teamMembers.find(
          (member) => member.authUserId === actor.userId || member.id === actor.userId
        );
        if (!ownMember || ownMember.status !== 'Active' || ownMember.deactivatedAt) {
          return [];
        }
        const memberTeamIds = new Set(
          memberships.filter((item) => item.memberId === ownMember.id).map((item) => item.subTeamId)
        );
        visibleTeams = activeTeams.filter(
          (team) => team.managerMemberId === ownMember.id || memberTeamIds.has(team.id)
        );
      }

      return visibleTeams.map((team) => ({
        ...team,
        members: memberships.filter((item) => item.subTeamId === team.id),
        clients: clients.filter((item: any) => item.subTeamId === team.id && !item.unassignedAt),
      }));
    },
  },
  {
    name: 'create_sub_team',
    title: 'Create Sub-Team / Pod',
    description: 'Creates a valid delivery pod with an active manager and optional active member assignments.',
    moduleId: 'team-sub-teams',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', minLength: 1, maxLength: 120 },
        managerMemberId: { type: 'string', minLength: 1 },
        description: { type: 'string', maxLength: 1000 },
        color: { type: 'string' },
        maxClients: { type: 'integer', minimum: 1, maximum: 1000 },
        notes: { type: 'string', maxLength: 4000 },
        checkInDay: { type: 'integer', minimum: 0, maximum: 6 },
        checkInTemplate: { type: 'string', maxLength: 4000 },
        memberIds: { type: 'array', items: { type: 'string', minLength: 1 }, maxItems: 100 },
      },
      required: ['name', 'managerMemberId'],
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const [teamMembers, existingTeams] = await Promise.all([
        store.listCollection('teamMembers') as Promise<TeamMemberProfile[]>,
        store.listCollection('subTeams') as Promise<SubTeam[]>,
      ]);
      const name = String(args.name).trim();
      if (!name) throw new Error('A sub-team name is required.');
      if (existingTeams.some((team) => !team.archivedAt && team.name.trim().toLowerCase() === name.toLowerCase())) {
        throw new Error(`An active sub-team named "${name}" already exists.`);
      }

      const manager = teamMembers.find(
        (member) => member.id === args.managerMemberId && member.status === 'Active' && !member.deactivatedAt
      );
      if (!manager) throw new Error('The selected sub-team manager must be an active Team Member.');

      const memberIds = [...new Set([manager.id, ...((args.memberIds || []) as string[])])];
      const assignments = memberIds.map((memberId) => {
        const member = teamMembers.find(
          (candidate) => candidate.id === memberId && candidate.status === 'Active' && !candidate.deactivatedAt
        );
        if (!member) throw new Error(`Cannot assign inactive or unknown team member "${memberId}".`);
        return {
          id: makeId('podmember'),
          subTeamId: '',
          memberId,
          roleLabel: memberId === manager.id ? 'Pod Lead / Manager' : 'Member',
          joinedAt: new Date().toISOString(),
          isDemo: false,
        };
      });

      const now = new Date().toISOString();
      const subTeamId = makeId('pod');
      const subTeam: SubTeam = {
        id: subTeamId,
        name,
        color: String(args.color || '#2563EB'),
        managerMemberId: manager.id,
        maxClients: args.maxClients,
        notes: String(args.notes || args.description || ''),
        checkInDay: args.checkInDay ?? 1,
        checkInTemplate: String(args.checkInTemplate || 'Weekly progress update: summarize completed delivery tasks, blockers, and next priorities.'),
        archivedAt: null,
        isDemo: false,
        createdAt: now,
      };
      const memberAssignments = assignments.map((item) => ({ ...item, subTeamId }));

      await store.upsertRecord('subTeams', subTeam);
      await store.upsertMany('subTeamMembers', memberAssignments);
      return { ...subTeam, members: memberAssignments, clients: [] };
    },
  },
  {
    name: 'list_team_requests',
    title: 'List Team Requests',
    description: 'Lists internal Team Requests within the caller’s assigned pod scope or requests involving the caller.',
    moduleId: 'team-sub-teams',
    actionType: 'read',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['Open', 'Submitted', 'Accepted', 'Needs changes'] },
        subTeamId: { type: 'string' },
      },
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const [requests, subTeams, memberships, teamMembers] = await Promise.all([
        store.listCollection('teamRequests') as Promise<TeamRequest[]>,
        store.listCollection('subTeams') as Promise<SubTeam[]>,
        store.listCollection('subTeamMembers') as Promise<SubTeamMember[]>,
        store.listCollection('teamMembers') as Promise<TeamMemberProfile[]>,
      ]);
      let visibleRequests = requests;

      if (actor.role !== 'Admin') {
        const ownMember = teamMembers.find(
          (member) => member.authUserId === actor.userId || member.id === actor.userId
        );
        if (!ownMember || ownMember.status !== 'Active' || ownMember.deactivatedAt) return [];

        const activeTeams = subTeams.filter((team) => !team.archivedAt);
        const managedTeamIds = new Set(
          activeTeams.filter((team) => team.managerMemberId === ownMember.id).map((team) => team.id)
        );
        const assignedTeamIds = new Set(
          memberships.filter((item) => item.memberId === ownMember.id).map((item) => item.subTeamId)
        );
        visibleRequests = requests.filter((request) => {
          const activeTeam = activeTeams.some((team) => team.id === request.subTeamId);
          if (!activeTeam) return false;
          return managedTeamIds.has(request.subTeamId) ||
            (assignedTeamIds.has(request.subTeamId) &&
              (request.toMemberId === ownMember.id || request.fromMemberId === ownMember.id));
        });
      }

      return visibleRequests.filter((request) => {
        if (args.status && request.status !== args.status) return false;
        if (args.subTeamId && request.subTeamId !== args.subTeamId) return false;
        return true;
      });
    },
  },

  {
    name: 'get_team_performance_scores',
    title: 'Get Team Performance Scores',
    description: 'Computes team delivery performance respecting Team Settings visibility and >=10 completed tasks threshold.',
    moduleId: 'team-performance',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async (_args, { actor, store }) => computeTeamPerformance(store, actor),
  },
  {
    name: 'prepare_update_team_settings',
    title: 'Prepare Update Team Performance Settings',
    description: 'Stage 1 of 2: Validates Team Settings weight changes (must sum to 1.0) and issues confirmation token.',
    moduleId: 'team-settings',
    actionType: 'prepare',
    requiresConfirmation: true,
    requiresAdmin: true,
    allowedRoles: ['Admin'],
    inputSchema: {
      type: 'object',
      properties: {
        showRankingToMembers: { type: 'boolean' },
        weights: {
          type: 'object',
          properties: {
            onTimeCompletionWeight: { type: 'number', minimum: 0, maximum: 1 },
            lowRevisionWeight: { type: 'number', minimum: 0, maximum: 1 },
            turnaroundWeight: { type: 'number', minimum: 0, maximum: 1 },
            qaChecklistPassWeight: { type: 'number', minimum: 0, maximum: 1 },
            hoursConsistencyWeight: { type: 'number', minimum: 0, maximum: 1 },
          },
        },
      },
      required: ['showRankingToMembers'],
      additionalProperties: false,
    },
    handler: async (args, { actor, confirmationService }) => {
      if (args.weights) {
        const sum = Object.values(args.weights).reduce((s: number, v: any) => s + Number(v || 0), 0);
        if (Math.abs(sum - 1) > 0.01) {
          throw new Error(`Team performance weights must sum to 1.0 (received ${sum.toFixed(2)}).`);
        }
      }
      return confirmationService.prepare({
        actor,
        confirmToolName: 'confirm_update_team_settings',
        payload: args,
        previewSummary: args,
      });
    },
  },
  {
    name: 'confirm_update_team_settings',
    title: 'Confirm Update Team Performance Settings',
    description: 'Stage 2 of 2: Saves Team Settings after confirmation verification.',
    moduleId: 'team-settings',
    actionType: 'confirm',
    requiresConfirmation: true,
    requiresAdmin: true,
    allowedRoles: ['Admin'],
    inputSchema: {
      type: 'object',
      properties: {
        confirmationToken: { type: 'string', minLength: 10 },
        showRankingToMembers: { type: 'boolean' },
        weights: { type: 'object' },
      },
      required: ['confirmationToken', 'showRankingToMembers'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      const { confirmationToken, ...payload } = args;
      const consumed = await confirmationService.consume({
        actor,
        confirmToolName: 'confirm_update_team_settings',
        confirmationToken,
        payload,
      });
      const prev = (await store.getSetting('team_settings')) || {};
      const next = { ...prev, ...payload };
      await store.saveSetting('team_settings', next, actor.userId);
      return { confirmationId: consumed.id, teamSettings: next };
    },
  },
  {
    name: 'prepare_manage_team_member_role',
    title: 'Prepare Team Member Role / Permission Change',
    description: 'Stage 1 of 2: Previews a role/permission or deactivation change on a team member and issues confirmation token.',
    moduleId: 'team-members',
    actionType: 'prepare',
    requiresConfirmation: true,
    requiresAdmin: true,
    allowedRoles: ['Admin'],
    inputSchema: {
      type: 'object',
      properties: {
        memberId: { type: 'string', minLength: 1 },
        role: { type: 'string', enum: ['Admin', 'Account Manager', 'Developer', 'Ads Manager'] },
        status: { type: 'string', enum: ['Active', 'Deactivated'] },
        permissions: { type: 'object' },
      },
      required: ['memberId'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      const members = (await store.listCollection('teamMembers')) as TeamMemberProfile[];
      const member = members.find((m) => m.id === args.memberId);
      if (!member) throw new Error(`Team member "${args.memberId}" not found.`);
      return confirmationService.prepare({
        actor,
        confirmToolName: 'confirm_manage_team_member_role',
        payload: args,
        previewSummary: {
          memberId: member.id,
          name: member.name,
          previousRole: member.role,
          nextRole: args.role || member.role,
          rolePermissionsWillReset: Boolean(args.role && args.role !== member.role && !args.permissions),
          customPermissionsProvided: Boolean(args.permissions),
          previousStatus: member.status,
          nextStatus: args.status || member.status,
        },
      });
    },
  },
  {
    name: 'confirm_manage_team_member_role',
    title: 'Confirm Team Member Role / Permission Change',
    description: 'Stage 2 of 2: Updates team member role, permissions, or status after confirmation verification.',
    moduleId: 'team-members',
    actionType: 'confirm',
    requiresConfirmation: true,
    requiresAdmin: true,
    allowedRoles: ['Admin'],
    inputSchema: {
      type: 'object',
      properties: {
        confirmationToken: { type: 'string', minLength: 10 },
        memberId: { type: 'string', minLength: 1 },
        role: { type: 'string', enum: ['Admin', 'Account Manager', 'Developer', 'Ads Manager'] },
        status: { type: 'string', enum: ['Active', 'Deactivated'] },
        permissions: { type: 'object' },
      },
      required: ['confirmationToken', 'memberId'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      const { confirmationToken, ...payload } = args;
      const consumed = await confirmationService.consume({
        actor,
        confirmToolName: 'confirm_manage_team_member_role',
        confirmationToken,
        payload,
      });
      const members = (await store.listCollection('teamMembers')) as TeamMemberProfile[];
      const member = members.find((m) => m.id === payload.memberId);
      if (!member) throw new Error(`Team member "${payload.memberId}" not found.`);
      const nextRole = payload.role || member.role;
      const roleChanged = Boolean(payload.role && payload.role !== member.role);
      const hasStoredPermissions = Boolean(
        member.permissions && Object.keys(member.permissions).length > 0
      );
      const basePermissions = roleChanged || !hasStoredPermissions
        ? getTeamMemberRolePermissionDefaults(nextRole)
        : member.permissions;
      const requestedPermissions = payload.permissions || {};
      const nextPermissions = {
        ...basePermissions,
        ...requestedPermissions,
        navigationAccess: {
          ...(basePermissions.navigationAccess || {}),
          ...(requestedPermissions.navigationAccess || {}),
        },
      };
      const updated = {
        ...member,
        ...(payload.role ? { role: payload.role } : {}),
        ...(payload.status ? { status: payload.status } : {}),
        ...(payload.status === 'Deactivated' ? { deactivatedAt: new Date().toISOString() } : payload.status === 'Active' ? { deactivatedAt: null } : {}),
        ...(roleChanged || payload.permissions ? { permissions: nextPermissions } : {}),
      };
      await store.upsertRecord('teamMembers', updated);
      return { confirmationId: consumed.id, member: updated };
    },
  },

  // ========================================================================
  // GOVERNANCE, AUDIT LOGS, CONSISTENCY, BACKUP & MCP OAUTH APPS
  // ========================================================================
  {
    name: 'get_audit_log',
    title: 'Get Dashboard Activity Audit Log',
    description: 'Lists chronological lead and workspace activity audit entries.',
    moduleId: 'settings-audit',
    actionType: 'read',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const [leadActs, partnerActs] = await Promise.all([
        store.listCollection('leadActivities'),
        store.listCollection('partnerActivities'),
      ]);
      const combined = [...leadActs, ...partnerActs].sort(
        (a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      return paginateList(combined, args.limit, args.offset);
    },
  },
  {
    name: 'get_mcp_audit_log',
    title: 'Get MCP Server Execution Audit Log',
    description: 'Lists secret-redacted MCP tool invocation audit records.',
    moduleId: 'settings-audit',
    actionType: 'read',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'integer', minimum: 1, maximum: 200 } },
      additionalProperties: false,
    },
    handler: async (args, { store }) => store.listAuditLogs(args.limit || 50),
  },
  {
    name: 'run_consistency_checks',
    title: 'Run Live Data Consistency Checks',
    description: 'Runs integrity checks across leads, clients, projects, tasks, requests, and invoices.',
    moduleId: 'settings-consistency',
    actionType: 'read',
    requiresAdmin: true,
    allowedRoles: ['Admin'],
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async (_args, { store }) => computeLiveConsistencyChecks(store),
  },
  {
    name: 'export_workspace_backup',
    title: 'Create & Export Workspace Backup Snapshot',
    description: 'Creates a persisted workspace backup snapshot (strictly excluding userCredentials hashes/salts).',
    moduleId: 'settings-backup',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: { label: { type: 'string' } },
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      if (!canExportData(actor)) {
        throw new Error('Data export permission is disabled for your account.');
      }
      return await store.createWorkspaceBackup(
        args.label || `MCP Backup ${todayIsoDate()}`,
        'mcp',
        actor.userId
      );
    },
  },
  {
    name: 'list_workspace_backups',
    title: 'List Workspace Backups',
    description: 'Lists available pre-migration and manual workspace backup snapshots.',
    moduleId: 'settings-backup',
    actionType: 'read',
    requiresAdmin: true,
    allowedRoles: ['Admin'],
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'integer', minimum: 1, maximum: 50 } },
      additionalProperties: false,
    },
    handler: async (args, { store }) => store.listWorkspaceBackups(args.limit || 20),
  },
  {
    name: 'prepare_restore_workspace_backup',
    title: 'Prepare Restore Workspace Backup',
    description: 'Stage 1 of 2: Inspects a stored workspace backup snapshot and issues a single-use confirmation token.',
    moduleId: 'settings-backup',
    actionType: 'prepare',
    requiresConfirmation: true,
    requiresAdmin: true,
    allowedRoles: ['Admin'],
    inputSchema: {
      type: 'object',
      properties: { backupId: { type: 'string', minLength: 1 } },
      required: ['backupId'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      const backup = await store.getWorkspaceBackupById(args.backupId);
      if (!backup) throw new Error(`Workspace backup "${args.backupId}" not found.`);
      return confirmationService.prepare({
        actor,
        confirmToolName: 'confirm_restore_workspace_backup',
        payload: args,
        previewSummary: {
          backupId: backup.id,
          label: backup.label,
          createdAt: backup.created_at || backup.createdAt,
          entityCounts: backup.entity_counts || backup.entityCounts,
        },
      });
    },
  },
  {
    name: 'confirm_restore_workspace_backup',
    title: 'Confirm Restore Workspace Backup',
    description: 'Stage 2 of 2: Restores workspace records non-destructively from a confirmed backup snapshot.',
    moduleId: 'settings-backup',
    actionType: 'confirm',
    requiresConfirmation: true,
    requiresAdmin: true,
    allowedRoles: ['Admin'],
    inputSchema: {
      type: 'object',
      properties: {
        confirmationToken: { type: 'string', minLength: 10 },
        backupId: { type: 'string', minLength: 1 },
      },
      required: ['confirmationToken', 'backupId'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      const { confirmationToken, ...payload } = args;
      const consumed = await confirmationService.consume({
        actor,
        confirmToolName: 'confirm_restore_workspace_backup',
        confirmationToken,
        payload,
      });
      const backup = await store.getWorkspaceBackupById(payload.backupId);
      if (!backup) throw new Error(`Workspace backup "${payload.backupId}" not found.`);
      const sanitizedSnapshot = { ...(backup.snapshot || {}) };
      delete sanitizedSnapshot.userCredentials;
      const res = await store.restoreWorkspaceBackupSnapshot(sanitizedSnapshot, actor.userId);
      return {
        confirmationId: consumed.id,
        backupId: backup.id,
        restoredCounts: res.restoredCounts,
      };
    },
  },
  {
    name: 'list_mcp_connected_apps',
    title: 'List Connected MCP OAuth Apps',
    description: 'Lists OAuth applications connected to the MCP server.',
    moduleId: 'settings',
    actionType: 'read',
    requiresAdmin: true,
    allowedRoles: ['Admin'],
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async (_args, { store }) => store.listConnectedApps(),
  },
  {
    name: 'revoke_mcp_connected_app',
    title: 'Revoke Connected MCP OAuth App',
    description: 'Immediately revokes an OAuth client access record so future Bearer requests fail closed.',
    moduleId: 'settings',
    actionType: 'write',
    requiresAdmin: true,
    allowedRoles: ['Admin'],
    inputSchema: {
      type: 'object',
      properties: { appId: { type: 'string', minLength: 1 } },
      required: ['appId'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const ok = await store.revokeConnectedApp(args.appId, actor.userId);
      return { appId: args.appId, revoked: ok };
    },
  },
];
