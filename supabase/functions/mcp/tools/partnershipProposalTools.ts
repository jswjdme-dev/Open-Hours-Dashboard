import type {
  Client,
  Project,
  Partner,
  PartnerStage,
  Payment,
  TeamMemberProfile,
  TimeEntry,
} from '../_shared/types.ts';
import { computePartnerEarnings } from '../_shared/partners.ts';
import { CLINIC_ONBOARDING_REQUESTS_TEMPLATE } from '../_shared/logic.ts';
import type { McpToolDefinition } from '../types.ts';
import {
  ADMIN_AM_ROLES,
  makeId,
  paginateList,
  todayIsoDate,
} from './common.ts';
import {
  PermissionError,
  canSeeFinance,
  redactClientForActor,
  redactPartnerForActor,
} from '../permissions.ts';

const PARTNER_STAGES: PartnerStage[] = [
  'Identified',
  'Contacted',
  'Conversation',
  'Proposal',
  'Active',
  'Inactive',
];

export const partnershipProposalTools: McpToolDefinition[] = [
  {
    name: 'list_partners',
    title: 'List Partners',
    description:
      'Lists strategic partners with optional stage and search filtering. Partner users strictly receive their own record.',
    moduleId: 'partnerships',
    actionType: 'read',
    allowedRoles: ['Admin', 'Account Manager', 'Partner'],
    inputSchema: {
      type: 'object',
      properties: {
        stage: { type: 'string', enum: PARTNER_STAGES },
        search: { type: 'string' },
        includeArchived: { type: 'boolean' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const [partners, clients] = await Promise.all([
        store.listCollection('partners') as Promise<Partner[]>,
        store.listCollection('clients') as Promise<Client[]>,
      ]);
      const q = args.search ? String(args.search).toLowerCase() : '';
      const filtered = partners.filter((p) => {
        if (actor.role === 'Partner' && p.id !== actor.partnerId) return false;
        if (!args.includeArchived && p.archivedAt) return false;
        if (args.stage && p.stage !== args.stage) return false;
        if (q && !`${p.name} ${p.organisation} ${p.city}`.toLowerCase().includes(q)) return false;
        return true;
      });
      return paginateList(
        filtered.map((p) => {
          const referralsCount = clients.filter(
            (c) => !c.archivedAt && (c.sourcePartnerId === p.id || c.source === p.name)
          ).length;
          return redactPartnerForActor({ ...p, referralsCount }, actor);
        }),
        args.limit,
        args.offset
      );
    },
  },
  {
    name: 'get_partner',
    title: 'Get Partner Details & Earnings',
    description:
      'Returns partner record, cash-basis earnings computation (via computePartnerEarnings), referred clients, and activities.',
    moduleId: 'partnerships',
    actionType: 'read',
    allowedRoles: ['Admin', 'Account Manager', 'Partner'],
    inputSchema: {
      type: 'object',
      properties: { partnerId: { type: 'string', minLength: 1 } },
      required: ['partnerId'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      if (actor.role === 'Partner' && args.partnerId !== actor.partnerId) {
        throw new PermissionError('Partner accounts may only view their own partner details.');
      }

      const [partners, clients, payments, timeEntries, teamMembers, activities] = await Promise.all([
        store.listCollection('partners') as Promise<Partner[]>,
        store.listCollection('clients') as Promise<Client[]>,
        canSeeFinance(actor) ? (store.listCollection('payments') as Promise<Payment[]>) : Promise.resolve([]),
        actor.role === 'Admin' ? (store.listCollection('timeEntries') as Promise<TimeEntry[]>) : Promise.resolve([]),
        actor.role === 'Admin' ? (store.listCollection('teamMembers') as Promise<TeamMemberProfile[]>) : Promise.resolve([]),
        actor.role !== 'Partner' ? store.listCollection('partnerActivities') : Promise.resolve([]),
      ]);

      const partner = partners.find((p) => p.id === args.partnerId);
      if (!partner) throw new Error(`Partner "${args.partnerId}" not found.`);

      const referredClients = clients.filter(
        (c) => !c.archivedAt && (c.sourcePartnerId === partner.id || c.source === partner.name)
      );
      const partnerWithDerivedCount = { ...partner, referralsCount: referredClients.length };

      const earnings = canSeeFinance(actor)
        ? computePartnerEarnings(partner, clients, payments, timeEntries, teamMembers)
        : null;

      return {
        partner: redactPartnerForActor(partnerWithDerivedCount, actor),
        earnings,
        referredClients: referredClients.map((c) => redactClientForActor(c, actor)),
        activities: activities.filter((a: any) => a.partnerId === partner.id),
      };
    },
  },
  {
    name: 'create_partner',
    title: 'Create Partner',
    description: 'Creates a new strategic partner record.',
    moduleId: 'partnerships',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', minLength: 1 },
        organisation: { type: 'string' },
        type: { type: 'string' },
        country: { type: 'string' },
        city: { type: 'string' },
        email: { type: 'string' },
        stage: { type: 'string', enum: PARTNER_STAGES },
        notes: { type: 'string' },
      },
      required: ['name'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const partner: Partner = {
        id: makeId('partner'),
        name: args.name,
        organisation: args.organisation || '',
        type: args.type || 'Other',
        country: args.country || 'Ireland',
        city: args.city || '',
        contactChannels: args.email ? [{ type: 'Email', value: args.email }] : [],
        email: args.email,
        stage: args.stage || 'Identified',
        referralTerms: { type: 'Percentage', amount: 10 },
        notes: args.notes || '',
        owner: actor.displayName,
        referralsCount: 0,
        feesOwed: 0,
        feesPaid: 0,
        createdAt: todayIsoDate(),
      };
      await store.upsertRecord('partners', partner);
      await store.upsertRecord('partnerActivities', {
        id: makeId('pact'),
        partnerId: partner.id,
        type: 'created',
        text: `Partner created by ${actor.displayName}.`,
        createdAt: new Date().toISOString(),
        createdBy: actor.displayName,
      });
      return partner;
    },
  },
  {
    name: 'update_partner',
    title: 'Update Partner',
    description: 'Updates partner contact details, organisation, notes, or branding.',
    moduleId: 'partnerships',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        partnerId: { type: 'string', minLength: 1 },
        name: { type: 'string' },
        organisation: { type: 'string' },
        type: { type: 'string' },
        country: { type: 'string' },
        city: { type: 'string' },
        email: { type: 'string' },
        notes: { type: 'string' },
      },
      required: ['partnerId'],
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const partners = (await store.listCollection('partners')) as Partner[];
      const existing = partners.find((p) => p.id === args.partnerId);
      if (!existing) throw new Error(`Partner "${args.partnerId}" not found.`);
      const updated = {
        ...existing,
        ...(args.name ? { name: args.name } : {}),
        ...(args.organisation !== undefined ? { organisation: args.organisation } : {}),
        ...(args.type ? { type: args.type } : {}),
        ...(args.country ? { country: args.country } : {}),
        ...(args.city !== undefined ? { city: args.city } : {}),
        ...(args.email !== undefined ? { email: args.email } : {}),
        ...(args.notes !== undefined ? { notes: args.notes } : {}),
      };
      await store.upsertRecord('partners', updated);
      return updated;
    },
  },
  {
    name: 'move_partner_stage',
    title: 'Move Partner Stage',
    description: 'Transitions a partner stage and logs activity.',
    moduleId: 'partnerships',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        partnerId: { type: 'string', minLength: 1 },
        toStage: { type: 'string', enum: PARTNER_STAGES },
      },
      required: ['partnerId', 'toStage'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const partners = (await store.listCollection('partners')) as Partner[];
      const existing = partners.find((p) => p.id === args.partnerId);
      if (!existing) throw new Error(`Partner "${args.partnerId}" not found.`);
      const fromStage = existing.stage;
      const updated = { ...existing, stage: args.toStage as PartnerStage };
      await store.upsertRecord('partners', updated);
      await store.upsertRecord('partnerActivities', {
        id: makeId('pact'),
        partnerId: updated.id,
        type: 'stage_changed',
        fromStage,
        toStage: updated.stage,
        text: `Stage moved from "${fromStage}" to "${updated.stage}" by ${actor.displayName}.`,
        createdAt: new Date().toISOString(),
        createdBy: actor.displayName,
      });
      return updated;
    },
  },
  {
    name: 'update_partner_deal_terms',
    title: 'Update Partner Deal Terms',
    description: 'Updates structured partner deal terms and appends a dealHistory version.',
    moduleId: 'partnerships',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    requiresFinanceAccess: true,
    inputSchema: {
      type: 'object',
      properties: {
        partnerId: { type: 'string', minLength: 1 },
        dealSummary: { type: 'string', minLength: 1 },
        dealModel: {
          type: 'string',
          enum: ['Revenue share % per client', 'Fixed fee per client', 'One-time referral fee', 'Custom'],
        },
        sharePercentage: { type: 'number', minimum: 0, maximum: 100 },
        fixedAmount: { type: 'number', minimum: 0 },
        appliesTo: { type: 'string', enum: ['Setup fees', 'Monthly fees', 'Both'] },
        currency: { type: 'string', enum: ['EUR', 'BDT'] },
        summaryOfChange: { type: 'string' },
      },
      required: ['partnerId', 'dealSummary', 'dealModel', 'appliesTo'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const partners = (await store.listCollection('partners')) as Partner[];
      const existing = partners.find((p) => p.id === args.partnerId);
      if (!existing) throw new Error(`Partner "${args.partnerId}" not found.`);

      const terms = {
        dealSummary: args.dealSummary,
        dealModel: args.dealModel,
        sharePercentage: args.sharePercentage,
        fixedAmount: args.fixedAmount,
        appliesTo: args.appliesTo,
        cashBasis: true,
        currency: args.currency || 'EUR',
        startDate: todayIsoDate(),
      };
      const prevHistory = existing.dealHistory || [];
      const version = {
        id: makeId('pdeal'),
        version: prevHistory.length + 1,
        terms,
        changedAt: new Date().toISOString(),
        changedBy: actor.displayName,
        summaryOfChange: args.summaryOfChange || 'Updated deal terms',
      };
      const updated = {
        ...existing,
        dealTerms: terms,
        dealHistory: [...prevHistory, version],
      };
      await store.upsertRecord('partners', updated);
      return updated;
    },
  },
  {
    name: 'approve_partner_client',
    title: 'Approve Pending Partner Client',
    description: 'Approves a partner-submitted client and sets status to Onboarding.',
    moduleId: 'partnerships',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: { clientId: { type: 'string', minLength: 1 } },
      required: ['clientId'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const clients = (await store.listCollection('clients')) as Client[];
      const client = clients.find((c) => c.id === args.clientId);
      if (!client) throw new Error(`Client "${args.clientId}" not found.`);
      if (client.status !== 'Pending approval') {
        throw new Error(`Only partner referrals with Pending approval status can be approved (current status: "${client.status}").`);
      }

      const today = todayIsoDate();
      const updated: Client = { ...client, status: 'Onboarding' };
      const project: Project = {
        id: makeId('proj'),
        clientId: updated.id,
        currentStageKey: 'Kickoff',
        ballInCourt: 'Client',
        targetLaunchDate: today,
        stages: [
          {
            key: 'Kickoff',
            name: 'Kickoff',
            status: 'In progress',
            order: 1,
            visibleToClient: true,
            plannedStart: today,
            plannedEnd: today,
            ownerId: actor.displayName,
            checklist: [],
          },
        ],
      };
      const portal = {
        id: makeId('portal'),
        clientId: updated.id,
        portalEnabled: true,
        visibleSections: {
          projectProgress: true,
          requests: true,
          files: true,
          meetings: true,
          tickets: true,
          monthlyReport: true,
        },
        createdAt: today,
        updatedAt: today,
      };
      const onboardingRequests = CLINIC_ONBOARDING_REQUESTS_TEMPLATE.map((tpl, idx) => ({
        id: `${updated.id}_req_${idx + 1}`,
        clientId: updated.id,
        clientName: updated.businessName,
        type: tpl.type,
        title: tpl.title,
        description: tpl.description,
        exampleHelpText: tpl.exampleHelpText,
        status: 'Pending',
        assignedToClient: tpl.assignedToClient,
        createdAt: today,
        visibleToClient: true,
        comments: [],
      }));

      // Approval creates the complete onboarding workspace, not just a status
      // change, so referred clients can immediately use the Client Portal.
      await store.upsertRecord('clients', updated);
      await store.upsertRecord('projects', project);
      await store.upsertRecord('portals', portal);
      await store.upsertMany('requests', onboardingRequests);
      return {
        client: updated,
        project,
        portal,
        onboardingRequestsCreated: onboardingRequests.length,
      };
    },
  },
  {
    name: 'reject_partner_client',
    title: 'Reject Pending Partner Client',
    description: 'Soft-archives a rejected partner-submitted client application.',
    moduleId: 'partnerships',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: { clientId: { type: 'string', minLength: 1 }, reason: { type: 'string' } },
      required: ['clientId'],
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const clients = (await store.listCollection('clients')) as Client[];
      const client = clients.find((c) => c.id === args.clientId);
      if (!client) throw new Error(`Client "${args.clientId}" not found.`);
      const updated: Client = {
        ...client,
        archivedAt: new Date().toISOString(),
        notes: args.reason ? `${client.notes}\nRejected: ${args.reason}` : client.notes,
      };
      await store.upsertRecord('clients', updated);
      return updated;
    },
  },
  {
    name: 'submit_partner_client',
    title: 'Submit Partner Referred Client',
    description: 'Allows a Partner (scoped to own partnerId) or Admin/AM to submit a prospective referred client as Pending approval.',
    moduleId: 'partnerships',
    actionType: 'write',
    allowedRoles: ['Admin', 'Account Manager', 'Partner'],
    inputSchema: {
      type: 'object',
      properties: {
        partnerId: { type: 'string' },
        businessName: { type: 'string', minLength: 1 },
        specialty: { type: 'string' },
        country: { type: 'string' },
        city: { type: 'string' },
        ownerName: { type: 'string' },
        email: { type: 'string' },
        phone: { type: 'string' },
        claimedPrice: { type: 'number', minimum: 0 },
      },
      required: ['businessName', 'country', 'city'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const targetPartnerId = actor.role === 'Partner' ? actor.partnerId : args.partnerId;
      if (!targetPartnerId) throw new Error('partnerId is required.');
      if (actor.role === 'Partner' && args.partnerId && args.partnerId !== actor.partnerId) {
        throw new PermissionError('Partners may only submit clients under their own partner account.');
      }
      const partners = (await store.listCollection('partners')) as Partner[];
      const partner = partners.find((p) => p.id === targetPartnerId);
      if (!partner) throw new Error(`Partner "${targetPartnerId}" not found.`);

      const client: Client = {
        id: makeId('client'),
        sourcePartnerId: partner.id,
        sourcePartnerName: partner.name,
        source: partner.name,
        claimedPrice: args.claimedPrice,
        claimedCurrency: 'EUR',
        businessName: args.businessName,
        specialty: (args.specialty || 'Other') as any,
        country: args.country,
        city: args.city,
        ownerName: args.ownerName || 'Owner',
        ownerRole: 'Owner',
        package: 'Regular',
        status: 'Pending approval',
        startDate: todayIsoDate(),
        monthlyFeeEUR: 0,
        setupFeeEUR: 0,
        accountManagerId: 'Unassigned',
        healthScore: 100,
        notes: 'Submitted via Partner Portal',
        email: args.email,
        phone: args.phone,
      };
      await store.upsertRecord('clients', client);
      return redactClientForActor(client, actor);
    },
  },
  // Two-stage confirmation for marking partner fee paid
  {
    name: 'prepare_mark_partner_fee_paid',
    title: 'Prepare Mark Partner Fee Paid',
    description: 'Stage 1 of 2: Validates partner payout amount against Partner record and issues single-use confirmation token.',
    moduleId: 'partnerships',
    actionType: 'prepare',
    requiresConfirmation: true,
    requiresFinanceAccess: true,
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        partnerId: { type: 'string', minLength: 1 },
        amountEUR: { type: 'number', minimum: 1 },
        referenceNote: { type: 'string' },
      },
      required: ['partnerId', 'amountEUR'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      const partners = (await store.listCollection('partners')) as Partner[];
      const partner = partners.find((p) => p.id === args.partnerId);
      if (!partner) throw new Error(`Partner "${args.partnerId}" not found.`);
      return await confirmationService.prepare({
        actor,
        confirmToolName: 'confirm_mark_partner_fee_paid',
        payload: args,
        previewSummary: {
          partnerId: partner.id,
          partnerName: partner.name,
          previousFeesPaidEUR: partner.feesPaid || 0,
          payoutAmountEUR: args.amountEUR,
          newTotalPaidEUR: (partner.feesPaid || 0) + Number(args.amountEUR),
        },
      });
    },
  },
  {
    name: 'confirm_mark_partner_fee_paid',
    title: 'Confirm Mark Partner Fee Paid',
    description: 'Stage 2 of 2: Records partner payout after consuming single-use confirmation token.',
    moduleId: 'partnerships',
    actionType: 'confirm',
    requiresConfirmation: true,
    requiresFinanceAccess: true,
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        confirmationToken: { type: 'string', minLength: 10 },
        partnerId: { type: 'string', minLength: 1 },
        amountEUR: { type: 'number', minimum: 1 },
        referenceNote: { type: 'string' },
      },
      required: ['confirmationToken', 'partnerId', 'amountEUR'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      const { confirmationToken, ...payload } = args;
      const consumed = await confirmationService.consume({
        actor,
        confirmToolName: 'confirm_mark_partner_fee_paid',
        confirmationToken,
        payload,
      });

      const partners = (await store.listCollection('partners')) as Partner[];
      const partner = partners.find((p) => p.id === payload.partnerId);
      if (!partner) throw new Error(`Partner "${payload.partnerId}" not found.`);

      const updated: Partner = {
        ...partner,
        feesPaid: (partner.feesPaid || 0) + Number(payload.amountEUR),
        feesOwed: Math.max(0, (partner.feesOwed || 0) - Number(payload.amountEUR)),
      };
      await store.upsertRecord('partners', updated);
      await store.upsertRecord('partnerActivities', {
        id: makeId('pact'),
        partnerId: partner.id,
        type: 'fee_paid',
        text: `Marked partner fee paid: €${payload.amountEUR} (${payload.referenceNote || 'manual transfer'}) by ${actor.displayName}.`,
        createdAt: new Date().toISOString(),
        createdBy: actor.displayName,
      });
      return { confirmationId: consumed.id, partner: updated };
    },
  },
  {
    name: 'list_proposals',
    title: 'List Proposals',
    description: 'Lists proposals filtered by status, leadId, partnerId, or clientId.',
    moduleId: 'partnerships',
    actionType: 'read',
    allowedRoles: ['Admin', 'Account Manager', 'Partner'],
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string' },
        partnerId: { type: 'string' },
        leadId: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const list = await store.listCollection('proposals');
      const filtered = list.filter((p: any) => {
        if (actor.role === 'Partner' && p.partnerId !== actor.partnerId) return false;
        if (args.status && p.status !== args.status) return false;
        if (args.partnerId && p.partnerId !== args.partnerId) return false;
        if (args.leadId && p.leadId !== args.leadId) return false;
        return true;
      });
      return paginateList(filtered, args.limit, args.offset);
    },
  },
  {
    name: 'save_proposal',
    title: 'Create or Update Proposal',
    description: 'Creates or updates a sales/partner proposal.',
    moduleId: 'partnerships',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        title: { type: 'string', minLength: 1 },
        leadId: { type: 'string' },
        partnerId: { type: 'string' },
        clientId: { type: 'string' },
        status: { type: 'string', enum: ['Draft', 'Sent', 'Viewed', 'Accepted', 'Declined'] },
        items: { type: 'array' },
        totalAmountEUR: { type: 'number', minimum: 0 },
      },
      required: ['title'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const proposal = {
        id: args.id || makeId('prop'),
        title: args.title,
        leadId: args.leadId,
        partnerId: args.partnerId,
        clientId: args.clientId,
        status: args.status || 'Draft',
        items: args.items || [],
        totalAmountEUR: Number(args.totalAmountEUR ?? 0),
        updatedAt: new Date().toISOString(),
        createdBy: actor.displayName,
      };
      await store.upsertRecord('proposals', proposal);
      return proposal;
    },
  },
];
