import type {
  Client,
  FollowUpTask,
  Lead,
  LeadStage,
  Project,
  SuppressionEntry,
} from '../_shared/types.ts';
import {
  calculateLeadScore,
  CLINIC_ONBOARDING_REQUESTS_TEMPLATE,
  validateStageTransition,
  checkIsSuppressed,
} from '../_shared/logic.ts';
import type { McpToolDefinition } from '../types.ts';
import {
  ADMIN_AM_ROLES,
  INTERNAL_ROLES,
  SALES_WRITE_ROLES,
  makeId,
  paginateList,
  todayIsoDate,
} from './common.ts';

const VALID_LEAD_STAGES: LeadStage[] = [
  'New Lead',
  'Contacted',
  'Replied',
  'Audit Sent',
  'Concept Shown',
  'Interested',
  'Proposal Sent',
  'Won',
  'Lost',
  'Not Now',
];
// Shared stage-transition implementation for both the global CRM stage action
// and the channel-specific Pipeline board action.
function getChannelType(channel: any): string {
  const label = `${channel?.icon || ''} ${channel?.name || ''}`.toLowerCase();
  if (label.includes('linkedin')) return 'LinkedIn';
  if (label.includes('whatsapp')) return 'WhatsApp';
  if (label.includes('instagram')) return 'Instagram';
  if (label.includes('facebook')) return 'Facebook';
  if (label.includes('phone') || label.includes('call')) return 'Phone';
  return 'Email';
}

function evaluateSequenceTemplate(template: string, lead: Lead): string {
  const values: Record<string, string> = {
    businessName: lead.businessName || '',
    ownerName: lead.ownerName || 'Practice Owner',
    specialty: lead.specialty || 'Clinic',
    city: lead.city || 'City',
  };
  return String(template || '').replace(/\{\{\s*(businessName|ownerName|specialty|city)\s*\}\}/g, (_match, key) => values[key] || '');
}

function calculateSequenceDueDate(
  baseDate: Date,
  delayValue: number,
  delayUnit: 'hours' | 'days',
  timezone = 'Asia/Dhaka',
  skipWeekends = true,
): string {
  const delayMs = delayUnit === 'hours' ? delayValue * 3_600_000 : delayValue * 86_400_000;
  let target = new Date(baseDate.getTime() + delayMs);

  const weekdayAtTarget = (date: Date) => {
    try {
      return new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'short' }).format(date);
    } catch {
      return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][date.getDay()];
    }
  };

  if (skipWeekends) {
    const weekday = weekdayAtTarget(target);
    if (weekday === 'Sat') target = new Date(target.getTime() + 2 * 86_400_000);
    else if (weekday === 'Sun') target = new Date(target.getTime() + 86_400_000);
  }

  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(target);
  } catch {
    return target.toISOString().split('T')[0];
  }
}

async function applyLeadStageTransition(
  args: {
    leadId: string;
    toStage?: string;
    channelId?: string;
    channelStageId?: string;
    lostReason?: string;
    notNowUntil?: string;
  },
  context: { actor: { displayName: string }; store: any },
): Promise<{ lead: Lead; createdTasks: FollowUpTask[] }> {
  const { actor, store } = context;
  const leads = (await store.listCollection('leads')) as Lead[];
  const existing = leads.find((lead) => lead.id === args.leadId);
  if (!existing) throw new Error(`Lead "${args.leadId}" not found.`);

  const channelId =
    args.channelId ||
    existing.channelId ||
    existing.channels?.find((channel) => channel.channelId)?.channelId ||
    'chan_cold_email';

  const [channels, stages, sequences, allTasks, suppressionList] = await Promise.all([
    store.listCollection('outreachChannels'),
    store.listCollection('channelStages'),
    store.listCollection('channelSequences'),
    store.listCollection('tasks') as Promise<FollowUpTask[]>,
    store.listCollection('suppression') as Promise<SuppressionEntry[]>,
  ]);

  const channel = (channels as any[]).find((item) => item.id === channelId && !item.isArchived);
  const stage = (stages as any[]).find((item) =>
    !item.isArchived &&
    item.channelId === channelId &&
    (args.channelStageId ? item.id === args.channelStageId : item.name.toLowerCase() === String(args.toStage || '').toLowerCase())
  );

  if (args.channelStageId && !stage) {
    throw new Error(`Channel stage "${args.channelStageId}" not found for channel "${channelId}".`);
  }
  if (args.channelId && !channel) {
    throw new Error(`Outreach channel "${args.channelId}" not found or archived.`);
  }

  const toStage = args.toStage || stage?.name;
  if (!toStage) throw new Error('A target lead stage is required.');

  if (stage?.requiresReason && !args.lostReason) {
    throw new Error('A lostReason is required for this stage.');
  }
  if (stage?.requiresDate && !args.notNowUntil) {
    throw new Error('A notNowUntil date is required for this stage.');
  }

  const isLost = stage?.type === 'Lost' || toStage === 'Lost';
  const isNotNow = stage?.type === 'NotNow' || toStage === 'Not Now';
  const isWon = stage?.type === 'Won' || toStage === 'Won';
  const isReplied = stage?.type === 'Replied' || toStage === 'Replied';
  const validationStage = isLost ? 'Lost' : isNotNow ? 'Not Now' : toStage;
  const validation = validateStageTransition(validationStage as LeadStage, {
    lostReason: args.lostReason as any,
    notNowUntil: args.notNowUntil,
  });
  if (!validation.isValid) {
    throw new Error(validation.error || 'Invalid lead stage transition.');
  }

  const nowIso = new Date().toISOString();
  const today = todayIsoDate();
  const fromStage = existing.stage;
  const channelType = channel ? getChannelType(channel) : undefined;

  const updatedChannels: any[] = (existing.channels || []).map((contact) => {
    const matchesChannel =
      contact.channelId === channelId ||
      (!contact.channelId && channelType && contact.type === channelType);
    if (!matchesChannel) return contact;
    return {
      ...contact,
      channelId,
      ...(stage?.id ? { stageId: stage.id } : {}),
      ...(isReplied ? { status: 'Replied' } : toStage === 'Contacted' ? { status: 'Contacted', lastContactedAt: today } : {}),
    };
  });

  const updated: Lead = {
    ...existing,
    stage: toStage as LeadStage,
    channelId,
    ...(stage?.id ? { channelStageId: stage.id } : {}),
    channels: updatedChannels,
    lostReason: isLost ? (args.lostReason as any) : undefined,
    notNowUntil: isNotNow ? args.notNowUntil : undefined,
    contactedAt: toStage === 'Contacted' && !existing.contactedAt ? today : existing.contactedAt,
    repliedAt: toStage === 'Replied' && !existing.repliedAt ? today : existing.repliedAt,
    auditSentAt: toStage === 'Audit Sent' && !existing.auditSentAt ? today : existing.auditSentAt,
    conceptShownAt: toStage === 'Concept Shown' && !existing.conceptShownAt ? today : existing.conceptShownAt,
    interestedAt: toStage === 'Interested' && !existing.interestedAt ? today : existing.interestedAt,
    proposalSentAt: toStage === 'Proposal Sent' && !existing.proposalSentAt ? today : existing.proposalSentAt,
    wonAt: isWon && !existing.wonAt ? today : existing.wonAt,
    lastActivityAt: nowIso,
  };

  const alreadyAtTarget =
    fromStage === toStage &&
    existing.channelId === channelId &&
    (!stage?.id || existing.channelStageId === stage.id);
  if (alreadyAtTarget) return { lead: existing, createdTasks: [] };

  await store.upsertRecord('leads', updated);

  const tasks = [...allTasks];
  const pendingTasks = tasks.filter((task) => task.leadId === existing.id && task.status === 'Pending');
  const isSequenceTask = (task: FollowUpTask) =>
    Boolean(task.sourceTag?.startsWith('Sequence step')) || task.sequenceStepNumber !== undefined;

  // Match the dashboard lifecycle: leaving a stage cancels its stage/sequence work.
  const cancelIds = new Set<string>();
  if (fromStage && fromStage !== toStage) {
    for (const task of pendingTasks) {
      if (task.stageName?.toLowerCase() === fromStage.toLowerCase() || isSequenceTask(task)) {
        cancelIds.add(task.id);
      }
    }
  }
  if (isReplied || isNotNow) {
    for (const task of pendingTasks) if (isSequenceTask(task)) cancelIds.add(task.id);
  }
  if (isWon || isLost) {
    for (const task of pendingTasks) cancelIds.add(task.id);
  }
  for (const task of tasks) {
    if (cancelIds.has(task.id)) {
      await store.upsertRecord('tasks', { ...task, status: 'Cancelled' });
    }
  }

  const createdTasks: FollowUpTask[] = [];

  if (isNotNow && args.notNowUntil) {
    const reminder: FollowUpTask = {
      id: makeId('task'),
      leadId: updated.id,
      leadBusinessName: updated.businessName,
      taskText: `Follow up with ${updated.businessName} (Post-pause check-in)`,
      channelType: channelType as any,
      channelId,
      channelName: channel?.name || 'Email',
      stageId: stage?.id,
      stageName: toStage,
      dueDate: args.notNowUntil,
      priority: 'Normal',
      sourceTag: 'Not Now date',
      status: 'Pending',
      createdAt: today,
      assignedTo: updated.assignedTo || actor.displayName,
      isDemo: Boolean(updated.isDemo),
    };
    await store.upsertRecord('tasks', reminder);
    createdTasks.push(reminder);
    tasks.unshift(reminder);
  } else if (!isWon && !isLost && !isReplied && stage?.type === 'Open' && channel?.active !== false && !channel?.isArchived) {
    const suppressed = (updated.channels || []).some((contact) =>
      contact.value && checkIsSuppressed(contact.value, suppressionList).suppressed
    );
    if (!suppressed) {
      const activeSequences = (sequences as any[])
        .filter((sequence) =>
          sequence.isActive &&
          sequence.channelId === channelId &&
          (sequence.stageId === stage.id || sequence.stageName?.toLowerCase() === stage.name.toLowerCase()) &&
          Array.isArray(sequence.steps) &&
          sequence.steps.length > 0
        )
        .sort((a, b) => Number(b.versionNumber || 0) - Number(a.versionNumber || 0));
      const sequence = activeSequences[0];

      if (sequence) {
        for (const step of sequence.steps) {
          const stepNumber = Number(step.stepNumber);
          const duplicate = tasks.find((task) =>
            task.leadId === updated.id &&
            (task.stageId === stage.id || task.stageName?.toLowerCase() === stage.name.toLowerCase()) &&
            task.sequenceStepNumber === stepNumber &&
            task.status !== 'Cancelled'
          );
          if (duplicate) continue;

          const dueDate = calculateSequenceDueDate(
            new Date(),
            Number(step.delayValue || 0),
            step.delayUnit === 'hours' ? 'hours' : 'days',
            sequence.timezone || 'Asia/Dhaka',
            sequence.skipWeekends !== false,
          );
          const task: FollowUpTask = {
            id: makeId('task'),
            leadId: updated.id,
            leadBusinessName: updated.businessName,
            channelId: channel.id,
            channelName: channel.name,
            channelType: getChannelType(channel) as any,
            stageId: stage.id,
            stageName: stage.name,
            sequenceStepNumber: stepNumber,
            sequenceVersionId: sequence.id,
            taskText: evaluateSequenceTemplate(step.titleTemplate, updated),
            note: step.noteTemplate ? evaluateSequenceTemplate(step.noteTemplate, updated) : undefined,
            dueDate,
            priority: step.priority || 'Normal',
            sourceTag: `Sequence step ${stepNumber} (${channel.name})`,
            status: 'Pending',
            createdAt: today,
            assignedTo: updated.assignedTo || actor.displayName,
            isDemo: Boolean(updated.isDemo),
          };
          await store.upsertRecord('tasks', task);
          createdTasks.push(task);
          tasks.unshift(task);
        }
      }
    }
  }

  await store.upsertRecord('leadActivities', {
    id: makeId('act'),
    leadId: updated.id,
    type: 'stage_changed',
    fromStage,
    toStage: updated.stage,
    text: `Stage moved from "${fromStage}" to "${updated.stage}" by ${actor.displayName}.`,
    createdAt: nowIso,
    createdBy: actor.displayName,
  });

  return { lead: updated, createdTasks };
}


function getStableDefaultChannelStageId(channelId: string, stageName: string): string {
  const legacySuffixes: Record<string, string> = {
    'new lead': '0',
    contacted: '1',
    replied: '2',
    'audit sent': '3',
    'proposal sent': '4',
    won: '5',
    lost: '6',
    'not now': '7',
  };
  const normalizedName = String(stageName || '').trim().toLowerCase();
  const slug = normalizedName.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const suffix = legacySuffixes[normalizedName] ?? slug;
  return `stg_${channelId}_${suffix}`;
}

export const salesCrmTools: McpToolDefinition[] = [
  {
    name: 'list_leads',
    title: 'List Leads',
    description: 'Lists CRM leads with optional stage, band, country, specialty, assignedTo, search, and pagination filters.',
    moduleId: 'leads',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        stage: { type: 'string' },
        band: { type: 'string', enum: ['HOT', 'WARM', 'COLD'] },
        country: { type: 'string' },
        specialty: { type: 'string' },
        assignedTo: { type: 'string' },
        search: { type: 'string' },
        includeArchived: { type: 'boolean' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const leads = (await store.listCollection('leads')) as Lead[];
      const q = args.search ? String(args.search).toLowerCase() : '';
      const filtered = leads.filter((l) => {
        if (!args.includeArchived && l.archivedAt) return false;
        if (args.stage && l.stage !== args.stage) return false;
        if (args.band && l.score?.band !== args.band) return false;
        if (args.country && l.country !== args.country) return false;
        if (args.specialty && l.specialty !== args.specialty) return false;
        if (args.assignedTo && l.assignedTo !== args.assignedTo) return false;
        if (
          q &&
          !`${l.businessName} ${l.city} ${l.ownerName} ${l.notes || ''}`.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      });
      return paginateList(filtered, args.limit, args.offset);
    },
  },
  {
    name: 'get_lead',
    title: 'Get Lead',
    description: 'Returns a single lead along with its activity timeline and associated follow-up tasks.',
    moduleId: 'leads',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        leadId: { type: 'string', minLength: 1 },
      },
      required: ['leadId'],
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const [leads, activities, tasks] = await Promise.all([
        store.listCollection('leads') as Promise<Lead[]>,
        store.listCollection('leadActivities'),
        store.listCollection('tasks') as Promise<FollowUpTask[]>,
      ]);
      const lead = leads.find((l) => l.id === args.leadId);
      if (!lead) throw new Error(`Lead "${args.leadId}" not found.`);
      return {
        lead,
        activities: activities.filter((a: any) => a.leadId === lead.id),
        tasks: tasks.filter((t) => t.leadId === lead.id),
      };
    },
  },
  {
    name: 'create_lead',
    title: 'Create Lead',
    description: 'Creates a new prospect lead with duplicate and suppression-list guards, computes the 7-criteria score, and logs creation activity.',
    moduleId: 'leads',
    actionType: 'write',
    allowedRoles: SALES_WRITE_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        businessName: { type: 'string', minLength: 1, maxLength: 200 },
        specialty: { type: 'string', minLength: 1 },
        niche: { type: 'string' },
        country: { type: 'string', minLength: 1 },
        city: { type: 'string', minLength: 1 },
        hasWebsite: { type: 'string', enum: ['none', 'facebook-only', 'basic', 'good'] },
        googleReviewCount: { type: 'integer', minimum: 0 },
        googleRating: { type: 'number', minimum: 0, maximum: 5 },
        gbpStatus: { type: 'string', enum: ['missing', 'incomplete', 'complete'] },
        ownerName: { type: 'string' },
        ownerRole: { type: 'string' },
        source: { type: 'string', enum: ['Google Maps', 'LinkedIn', 'Facebook', 'Referral', 'Partner', 'Other'] },
        sourcePartnerId: { type: 'string' },
        assignedTo: { type: 'string' },
        notes: { type: 'string' },
        email: { type: 'string' },
        phone: { type: 'string' },
        scoreCriteria: {
          type: 'object',
          properties: {
            privateServices: { type: 'integer', minimum: 0, maximum: 2 },
            googleReviews: { type: 'integer', minimum: 0, maximum: 2 },
            websiteGap: { type: 'integer', minimum: 0, maximum: 2 },
            gbpGaps: { type: 'integer', minimum: 0, maximum: 2 },
            ownerAccessibility: { type: 'integer', minimum: 0, maximum: 2 },
            recentActivity: { type: 'integer', minimum: 0, maximum: 2 },
            scaleFit: { type: 'integer', minimum: 0, maximum: 2 },
          },
        },
        disqualifiers: {
          type: 'object',
          properties: {
            corporateChain: { type: 'boolean' },
            fullyPublicFunded: { type: 'boolean' },
          },
        },
        customFields: { type: 'object' },
      },
      required: ['businessName', 'country', 'city'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const [existingLeads, suppressionList] = await Promise.all([
        store.listCollection('leads') as Promise<Lead[]>,
        store.listCollection('suppression') as Promise<SuppressionEntry[]>,
      ]);

      const candidateChannels = [args.email, args.phone]
        .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
        .map((value) => value.trim().toLowerCase());

      // Suppression checks must run before any lead record is written.
      for (const contactValue of candidateChannels) {
        const supCheck = checkIsSuppressed(contactValue, suppressionList);
        if (supCheck.suppressed) {
          throw new Error(
            `BLOCKED BY SUPPRESSION LIST: "${contactValue}" matches "${supCheck.matchedEntry?.contactValue}" (${supCheck.matchedEntry?.reason}). Lead creation blocked.`
          );
        }
      }

      const cleanBusinessName = String(args.businessName).trim().toLowerCase();
      const cleanCity = String(args.city).trim().toLowerCase();
      const duplicate = existingLeads.find((existing) => {
        if (existing.archivedAt) return false;
        const sameBusinessAndCity =
          existing.businessName.trim().toLowerCase() === cleanBusinessName &&
          existing.city.trim().toLowerCase() === cleanCity;
        const sameContactChannel = (existing.channels || []).some((channel) =>
          candidateChannels.includes(String(channel.value || '').trim().toLowerCase())
        );
        return sameBusinessAndCity || sameContactChannel;
      });

      if (duplicate) {
        throw new Error(
          `Duplicate detected: Practice "${duplicate.businessName}" in ${duplicate.city} or one of its contact channels already exists.`
        );
      }

      const criteria = {
        privateServices: args.scoreCriteria?.privateServices ?? 1,
        googleReviews: args.scoreCriteria?.googleReviews ?? 1,
        websiteGap: args.scoreCriteria?.websiteGap ?? (args.hasWebsite === 'none' ? 2 : 1),
        gbpGaps: args.scoreCriteria?.gbpGaps ?? 1,
        ownerAccessibility: args.scoreCriteria?.ownerAccessibility ?? 1,
        recentActivity: args.scoreCriteria?.recentActivity ?? 1,
        scaleFit: args.scoreCriteria?.scaleFit ?? 1,
      };
      const disqualifiers = {
        corporateChain: Boolean(args.disqualifiers?.corporateChain),
        fullyPublicFunded: Boolean(args.disqualifiers?.fullyPublicFunded),
      };
      const score = calculateLeadScore(criteria, disqualifiers);

      const channels: any[] = [];
      if (args.email) {
        channels.push({ id: makeId('ch'), type: 'Email', value: args.email, status: 'Not contacted' });
      }
      if (args.phone) {
        channels.push({ id: makeId('ch'), type: 'Phone', value: args.phone, status: 'Not contacted' });
      }

      const nowIso = new Date().toISOString();
      const lead: Lead = {
        id: makeId('lead'),
        businessName: String(args.businessName).trim(),
        specialty: (args.specialty || 'Other') as any,
        niche: args.niche,
        country: String(args.country).trim(),
        city: String(args.city).trim(),
        hasWebsite: args.hasWebsite || 'basic',
        googleReviewCount: Number(args.googleReviewCount ?? 0),
        googleRating: Number(args.googleRating ?? 0),
        gbpStatus: args.gbpStatus || 'incomplete',
        ownerName: args.ownerName || 'Owner',
        ownerRole: args.ownerRole || 'Owner',
        source: args.source || 'Other',
        sourcePartnerId: args.sourcePartnerId,
        stage: 'New Lead',
        score,
        channels,
        customFields: args.customFields || {},
        notes: args.notes || '',
        assignedTo: args.assignedTo || actor.displayName,
        createdAt: todayIsoDate(),
        lastActivityAt: nowIso,
      };

      await store.upsertRecord('leads', lead);
      await store.upsertRecord('leadActivities', {
        id: makeId('act'),
        leadId: lead.id,
        type: 'created',
        text: `Lead created by ${actor.displayName} (${score.band} ${score.total}/14).`,
        createdAt: nowIso,
        createdBy: actor.displayName,
      });

      return lead;
    },
  },
  {
    name: 'update_lead',
    title: 'Update Lead',
    description: 'Updates lead details, score criteria, disqualifiers, notes, owner info, assignment, or custom fields.',
    moduleId: 'leads',
    actionType: 'write',
    allowedRoles: SALES_WRITE_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        leadId: { type: 'string', minLength: 1 },
        businessName: { type: 'string' },
        specialty: { type: 'string' },
        niche: { type: 'string' },
        country: { type: 'string' },
        city: { type: 'string' },
        ownerName: { type: 'string' },
        ownerRole: { type: 'string' },
        assignedTo: { type: 'string' },
        notes: { type: 'string' },
        customFields: { type: 'object' },
        scoreCriteria: { type: 'object' },
        disqualifiers: { type: 'object' },
      },
      required: ['leadId'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const leads = (await store.listCollection('leads')) as Lead[];
      const existing = leads.find((l) => l.id === args.leadId);
      if (!existing) throw new Error(`Lead "${args.leadId}" not found.`);

      const updated: Lead = {
        ...existing,
        ...(args.businessName !== undefined ? { businessName: args.businessName } : {}),
        ...(args.specialty !== undefined ? { specialty: args.specialty } : {}),
        ...(args.niche !== undefined ? { niche: args.niche } : {}),
        ...(args.country !== undefined ? { country: args.country } : {}),
        ...(args.city !== undefined ? { city: args.city } : {}),
        ...(args.ownerName !== undefined ? { ownerName: args.ownerName } : {}),
        ...(args.ownerRole !== undefined ? { ownerRole: args.ownerRole } : {}),
        ...(args.assignedTo !== undefined ? { assignedTo: args.assignedTo } : {}),
        ...(args.notes !== undefined ? { notes: args.notes } : {}),
        ...(args.customFields !== undefined ? { customFields: { ...(existing.customFields || {}), ...args.customFields } } : {}),
        lastActivityAt: new Date().toISOString(),
      };

      if (args.scoreCriteria || args.disqualifiers) {
        const criteria = { ...existing.score.criteria, ...(args.scoreCriteria || {}) };
        const disqualifiers = { ...existing.score.disqualifiers, ...(args.disqualifiers || {}) };
        updated.score = calculateLeadScore(criteria, disqualifiers);
      }

      await store.upsertRecord('leads', updated);
      await store.upsertRecord('leadActivities', {
        id: makeId('act'),
        leadId: updated.id,
        type: 'note',
        text: `Lead details updated by ${actor.displayName}.`,
        createdAt: new Date().toISOString(),
        createdBy: actor.displayName,
      });
      return updated;
    },
  },
  {
    name: 'move_lead_stage',
    title: 'Move Lead Stage',
    description:
      'Transitions a lead in the global and channel pipeline, validates Lost/Not Now rules, synchronizes contact-channel status, and applies follow-up sequence automation.',
    moduleId: 'leads',
    actionType: 'write',
    allowedRoles: SALES_WRITE_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        leadId: { type: 'string', minLength: 1 },
        toStage: { type: 'string', enum: VALID_LEAD_STAGES },
        lostReason: { type: 'string', enum: ['Price', 'Trust', 'No need', 'Existing agency', 'No reply', 'Other'] },
        notNowUntil: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
      },
      required: ['leadId', 'toStage'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const result = await applyLeadStageTransition(args, { actor, store });
      return result.lead;
    },
  },
  {
    name: 'add_lead_activity',
    title: 'Add Lead Activity',
    description: 'Appends an activity/note or reply record to a lead timeline.',
    moduleId: 'leads',
    actionType: 'write',
    allowedRoles: SALES_WRITE_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        leadId: { type: 'string', minLength: 1 },
        type: { type: 'string', enum: ['note', 'message_sent', 'reply_received', 'call_booked'] },
        text: { type: 'string', minLength: 1, maxLength: 2000 },
        channel: { type: 'string', enum: ['Email', 'LinkedIn', 'Facebook', 'Instagram', 'Phone', 'WhatsApp'] },
      },
      required: ['leadId', 'text'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const leads = (await store.listCollection('leads')) as Lead[];
      const existing = leads.find((l) => l.id === args.leadId);
      if (!existing) throw new Error(`Lead "${args.leadId}" not found.`);

      const nowIso = new Date().toISOString();
      const act = {
        id: makeId('act'),
        leadId: existing.id,
        type: args.type || 'note',
        channel: args.channel,
        text: args.text,
        createdAt: nowIso,
        createdBy: actor.displayName,
      };
      await store.upsertRecord('leadActivities', act);
      await store.upsertRecord('leads', { ...existing, lastActivityAt: nowIso });
      return act;
    },
  },
  {
    name: 'add_lead_channel',
    title: 'Add Lead Contact Channel',
    description: 'Adds a contact channel (Email, LinkedIn, Phone, etc.) to a lead.',
    moduleId: 'leads',
    actionType: 'write',
    allowedRoles: SALES_WRITE_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        leadId: { type: 'string', minLength: 1 },
        type: { type: 'string', enum: ['Email', 'LinkedIn', 'Facebook', 'Instagram', 'Phone', 'WhatsApp'] },
        value: { type: 'string', minLength: 1 },
      },
      required: ['leadId', 'type', 'value'],
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const leads = (await store.listCollection('leads')) as Lead[];
      const existing = leads.find((l) => l.id === args.leadId);
      if (!existing) throw new Error(`Lead "${args.leadId}" not found.`);
      const ch = {
        id: makeId('ch'),
        type: args.type,
        value: String(args.value).trim(),
        status: 'Not contacted',
      };
      const updated = {
        ...existing,
        channels: [...(existing.channels || []), ch],
        lastActivityAt: new Date().toISOString(),
      };
      await store.upsertRecord('leads', updated);
      return updated;
    },
  },
  {
    name: 'update_lead_channel_status',
    title: 'Update Lead Channel Status',
    description: 'Updates status on a lead contact channel (e.g. Contacted, Replied, Bounced, Opted out).',
    moduleId: 'leads',
    actionType: 'write',
    allowedRoles: SALES_WRITE_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        leadId: { type: 'string', minLength: 1 },
        channelId: { type: 'string', minLength: 1 },
        status: { type: 'string', enum: ['Not contacted', 'Contacted', 'Replied', 'Bounced', 'Opted out'] },
      },
      required: ['leadId', 'channelId', 'status'],
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const leads = (await store.listCollection('leads')) as Lead[];
      const existing = leads.find((l) => l.id === args.leadId);
      if (!existing) throw new Error(`Lead "${args.leadId}" not found.`);
      const updatedChannels = (existing.channels || []).map((c) =>
        c.id === args.channelId ? { ...c, status: args.status, lastContactedAt: todayIsoDate() } : c
      );
      const updated = { ...existing, channels: updatedChannels };
      await store.upsertRecord('leads', updated);
      return updated;
    },
  },
  {
    name: 'log_call_booked',
    title: 'Log Call Booked on Lead',
    description: 'Marks callBookedAt on a lead and creates an activity log.',
    moduleId: 'leads',
    actionType: 'write',
    allowedRoles: SALES_WRITE_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        leadId: { type: 'string', minLength: 1 },
        note: { type: 'string' },
      },
      required: ['leadId'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const leads = (await store.listCollection('leads')) as Lead[];
      const existing = leads.find((l) => l.id === args.leadId);
      if (!existing) throw new Error(`Lead "${args.leadId}" not found.`);
      const nowIso = new Date().toISOString();
      const updated = {
        ...existing,
        callBookedAt: todayIsoDate(),
        lastActivityAt: nowIso,
      };
      await store.upsertRecord('leads', updated);
      await store.upsertRecord('leadActivities', {
        id: makeId('act'),
        leadId: updated.id,
        type: 'call_booked',
        text: args.note || `Discovery call booked by ${actor.displayName}.`,
        createdAt: nowIso,
        createdBy: actor.displayName,
      });
      return updated;
    },
  },
  {
    name: 'archive_lead',
    title: 'Soft Archive Lead',
    description: 'Soft-archives a single lead by setting archivedAt (non-destructive).',
    moduleId: 'leads',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        leadId: { type: 'string', minLength: 1 },
      },
      required: ['leadId'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const leads = (await store.listCollection('leads')) as Lead[];
      const existing = leads.find((l) => l.id === args.leadId);
      if (!existing) throw new Error(`Lead "${args.leadId}" not found.`);
      const updated = { ...existing, archivedAt: new Date().toISOString() };
      await store.upsertRecord('leads', updated);
      await store.upsertRecord('leadActivities', {
        id: makeId('act'),
        leadId: updated.id,
        type: 'note',
        text: `Lead soft-archived by ${actor.displayName}.`,
        createdAt: new Date().toISOString(),
        createdBy: actor.displayName,
      });
      return updated;
    },
  },
  {
    name: 'list_lead_custom_fields',
    title: 'List Lead Custom Field Definitions',
    description: 'Lists configurable lead custom field definitions.',
    moduleId: 'leads',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: {
      type: 'object',
      properties: { includeArchived: { type: 'boolean' } },
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const fields = await store.listCollection('leadCustomFields');
      return fields.filter((f: any) => args.includeArchived || !f.archived);
    },
  },
  {
    name: 'save_lead_custom_field',
    title: 'Save Lead Custom Field Definition',
    description: 'Creates or updates a custom field definition for CRM leads.',
    moduleId: 'leads',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        label: { type: 'string', minLength: 1 },
        key: { type: 'string', minLength: 1 },
        type: { type: 'string', enum: ['text', 'long text', 'number', 'url', 'date', 'yes/no', 'single select'] },
        options: { type: 'array', items: { type: 'string' } },
        required: { type: 'boolean' },
        showInList: { type: 'boolean' },
        searchable: { type: 'boolean' },
      },
      required: ['label', 'key', 'type'],
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const def = {
        id: args.id || makeId('lcf'),
        label: args.label,
        key: args.key,
        type: args.type,
        options: args.options || [],
        required: Boolean(args.required),
        showInList: args.showInList !== false,
        searchable: args.searchable !== false,
        archived: false,
        createdAt: todayIsoDate(),
      };
      await store.upsertRecord('leadCustomFields', def);
      return def;
    },
  },
  {
    name: 'archive_lead_custom_field',
    title: 'Archive Lead Custom Field Definition',
    description: 'Soft-archives a lead custom field definition.',
    moduleId: 'leads',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: { fieldId: { type: 'string', minLength: 1 } },
      required: ['fieldId'],
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const fields = await store.listCollection('leadCustomFields');
      const found = fields.find((f: any) => f.id === args.fieldId);
      if (!found) throw new Error(`Custom field "${args.fieldId}" not found.`);
      const updated = { ...found, archived: true, archivedAt: new Date().toISOString() };
      await store.upsertRecord('leadCustomFields', updated);
      return updated;
    },
  },
  {
    name: 'get_channel_pipeline_summary',
    title: 'Get Channel Pipeline Board Summary',
    description: 'Returns leads grouped by channel stages for PipelinePage.',
    moduleId: 'pipeline',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: {
      type: 'object',
      properties: { channelId: { type: 'string' } },
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const [channels, stages, leads] = await Promise.all([
        store.listCollection('outreachChannels'),
        store.listCollection('channelStages'),
        store.listCollection('leads') as Promise<Lead[]>,
      ]);
      const activeChannels = channels.filter((c: any) => !c.isArchived && (!args.channelId || c.id === args.channelId));
      return activeChannels.map((ch: any) => {
        const sortedStages = stages
          .filter((s: any) => s.channelId === ch.id && !s.isArchived)
          .sort((a: any, b: any) => (a.order ?? 0) - (b.order ?? 0));
        const byName = new Map<string, any>();
        const exactLeadCount = (stage: any) => leads.filter(
          (lead) => !lead.archivedAt && lead.channelStageId === stage.id
        ).length;
        for (const stage of sortedStages) {
          const key = String(stage.name || '').trim().toLowerCase();
          const existing = byName.get(key);
          const stableDefault = stage.id === getStableDefaultChannelStageId(ch.id, stage.name);
          const existingStableDefault = existing
            ? existing.id === getStableDefaultChannelStageId(ch.id, existing.name)
            : false;
          if (
            !existing ||
            exactLeadCount(stage) > exactLeadCount(existing) ||
            (exactLeadCount(stage) === exactLeadCount(existing) && stableDefault && !existingStableDefault)
          ) {
            byName.set(key, stage);
          }
        }
        const chStages = [...byName.values()].sort(
          (a: any, b: any) => (a.order ?? 0) - (b.order ?? 0)
        );
        return {
          channel: ch,
          stages: chStages.map((st: any) => ({
            stage: st,
            leads: leads.filter((lead) => {
              if (lead.archivedAt) return false;
              if (lead.channelStageId) return lead.channelStageId === st.id;
              return lead.stage === st.name && (lead.channelId === ch.id || !lead.channelId);
            }),
          })),
        };
      });
    },
  },
  {
    name: 'move_lead_channel_stage',
    title: 'Move Lead Channel Pipeline Stage',
    description: 'Moves a lead across a configured channel stage and synchronizes its global CRM stage, channel metadata, activity, milestone timestamps, and follow-up automation.',
    moduleId: 'pipeline',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        leadId: { type: 'string', minLength: 1 },
        channelId: { type: 'string', minLength: 1 },
        channelStageId: { type: 'string', minLength: 1 },
        lostReason: { type: 'string', enum: ['Price', 'Trust', 'No need', 'Existing agency', 'No reply', 'Other'] },
        notNowUntil: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
      },
      required: ['leadId', 'channelId', 'channelStageId'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const result = await applyLeadStageTransition(args, { actor, store });
      return result.lead;
    },
  },
  {
    name: 'convert_lead_to_client',
    title: 'Convert Lead to Client',
    description:
      'Converts a lead to an active Client with Delivery Project, Portal, and 12 standard clinic onboarding requests (matching convertToClient in repo.ts).',
    moduleId: 'pipeline',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        leadId: { type: 'string', minLength: 1 },
        package: { type: 'string', enum: ['Regular', 'Advanced', 'Premium'] },
        monthlyFeeEUR: { type: 'number', minimum: 0 },
        setupFeeEUR: { type: 'number', minimum: 0 },
        accountManagerId: { type: 'string' },
        portalUserEmail: { type: 'string' },
      },
      required: ['leadId', 'package'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const leads = (await store.listCollection('leads')) as Lead[];
      const lead = leads.find((l) => l.id === args.leadId);
      if (!lead) throw new Error(`Lead "${args.leadId}" not found.`);
      if (lead.clientId) {
        throw new Error(`Lead "${lead.id}" is already converted to client "${lead.clientId}".`);
      }

      const today = todayIsoDate();
      const clientId = makeId('client');
      const client: Client = {
        id: clientId,
        leadId: lead.id,
        sourcePartnerId: lead.sourcePartnerId,
        businessName: lead.businessName,
        specialty: lead.specialty,
        niche: lead.niche,
        country: lead.country,
        city: lead.city,
        ownerName: lead.ownerName,
        ownerRole: lead.ownerRole,
        package: args.package,
        status: 'Onboarding',
        startDate: today,
        monthlyFeeEUR: Number(args.monthlyFeeEUR ?? (args.package === 'Premium' ? 2500 : args.package === 'Advanced' ? 1500 : 950)),
        setupFeeEUR: Number(args.setupFeeEUR ?? 1000),
        accountManagerId: args.accountManagerId || actor.displayName,
        healthScore: 100,
        notes: lead.notes || '',
        portalUserEmail: args.portalUserEmail,
      };

      const project: Project = {
        id: makeId('proj'),
        clientId,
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
            ownerId: client.accountManagerId,
            checklist: [],
          },
        ],
      };

      const portal = {
        id: makeId('portal'),
        clientId,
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
        id: `${clientId}_req_${idx + 1}`,
        clientId,
        clientName: client.businessName,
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

      await store.upsertRecord('clients', client);
      await store.upsertRecord('projects', project);
      await store.upsertRecord('portals', portal);
      await store.upsertMany('requests', onboardingRequests);
      await store.upsertRecord('leads', {
        ...lead,
        stage: 'Won',
        wonAt: lead.wonAt || today,
        clientId,
        lastActivityAt: new Date().toISOString(),
      });
      await store.upsertRecord('leadActivities', {
        id: makeId('act'),
        leadId: lead.id,
        type: 'converted_to_client',
        text: `Converted to client "${client.businessName}" (${client.package}) by ${actor.displayName}.`,
        createdAt: new Date().toISOString(),
        createdBy: actor.displayName,
      });

      return { client, project, onboardingRequestsCreated: onboardingRequests.length };
    },
  },
  {
    name: 'list_tasks',
    title: 'List Follow-Up Tasks',
    description: 'Lists follow-up tasks filtered by status, priority, leadId, or assignedTo.',
    moduleId: 'tasks',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['Pending', 'Completed', 'Cancelled'] },
        priority: { type: 'string', enum: ['Normal', 'High', 'Urgent'] },
        leadId: { type: 'string' },
        assignedTo: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const tasks = (await store.listCollection('tasks')) as FollowUpTask[];
      const filtered = tasks.filter((t) => {
        if (args.status && t.status !== args.status) return false;
        if (args.priority && t.priority !== args.priority) return false;
        if (args.leadId && t.leadId !== args.leadId) return false;
        if (args.assignedTo && t.assignedTo !== args.assignedTo) return false;
        return true;
      });
      return paginateList(filtered, args.limit, args.offset);
    },
  },
  {
    name: 'get_task_counts',
    title: 'Get Task Due Counts',
    description: 'Returns overdue, due today, upcoming, and total pending task counts.',
    moduleId: 'tasks',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async (_args, { store }) => {
      const tasks = (await store.listCollection('tasks')) as FollowUpTask[];
      const today = todayIsoDate();
      const pending = tasks.filter((t) => t.status === 'Pending');
      return {
        pendingTotal: pending.length,
        overdue: pending.filter((t) => t.dueDate && t.dueDate < today).length,
        dueToday: pending.filter((t) => t.dueDate === today).length,
        upcoming: pending.filter((t) => t.dueDate && t.dueDate > today).length,
      };
    },
  },
  {
    name: 'create_task',
    title: 'Create Follow-Up Task',
    description: 'Creates a follow-up task linked to a lead.',
    moduleId: 'tasks',
    actionType: 'write',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        leadId: { type: 'string', minLength: 1 },
        taskText: { type: 'string', minLength: 1, maxLength: 500 },
        dueDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        priority: { type: 'string', enum: ['Normal', 'High', 'Urgent'] },
        channelType: { type: 'string' },
        note: { type: 'string' },
        assignedTo: { type: 'string' },
      },
      required: ['leadId', 'taskText', 'dueDate'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const leads = (await store.listCollection('leads')) as Lead[];
      const lead = leads.find((l) => l.id === args.leadId);
      if (!lead) throw new Error(`Lead "${args.leadId}" not found.`);
      const task: FollowUpTask = {
        id: makeId('task'),
        leadId: lead.id,
        leadBusinessName: lead.businessName,
        taskText: args.taskText,
        dueDate: args.dueDate,
        priority: args.priority || 'Normal',
        channelType: args.channelType,
        note: args.note,
        sourceTag: 'Manual',
        status: 'Pending',
        createdAt: todayIsoDate(),
        assignedTo: args.assignedTo || actor.displayName,
      };
      await store.upsertRecord('tasks', task);
      return task;
    },
  },
  {
    name: 'complete_task',
    title: 'Complete Follow-Up Task',
    description: 'Marks a follow-up task as Completed.',
    moduleId: 'tasks',
    actionType: 'write',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: {
      type: 'object',
      properties: { taskId: { type: 'string', minLength: 1 } },
      required: ['taskId'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const tasks = (await store.listCollection('tasks')) as FollowUpTask[];
      const task = tasks.find((t) => t.id === args.taskId);
      if (!task) throw new Error(`Task "${args.taskId}" not found.`);
      const updated: FollowUpTask = {
        ...task,
        status: 'Completed',
        completedAt: new Date().toISOString(),
      };
      await store.upsertRecord('tasks', updated);
      await store.upsertRecord('leadActivities', {
        id: makeId('act'),
        leadId: task.leadId,
        type: 'task_done',
        text: `Completed task "${task.taskText}" (${actor.displayName}).`,
        createdAt: new Date().toISOString(),
        createdBy: actor.displayName,
      });
      return updated;
    },
  },
  {
    name: 'cancel_task',
    title: 'Cancel Follow-Up Task',
    description: 'Marks a follow-up task as Cancelled.',
    moduleId: 'tasks',
    actionType: 'write',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: {
      type: 'object',
      properties: { taskId: { type: 'string', minLength: 1 } },
      required: ['taskId'],
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const tasks = (await store.listCollection('tasks')) as FollowUpTask[];
      const task = tasks.find((t) => t.id === args.taskId);
      if (!task) throw new Error(`Task "${args.taskId}" not found.`);
      const updated: FollowUpTask = { ...task, status: 'Cancelled' };
      await store.upsertRecord('tasks', updated);
      return updated;
    },
  },
  // Two-stage high-impact confirmation tools for bulk lead actions
  {
    name: 'prepare_bulk_update_leads',
    title: 'Prepare Bulk Update Leads',
    description: 'Stage 1 of 2: Validates a bulk lead update (stage/assignment), previews affected count, and returns a single-use confirmation token.',
    moduleId: 'leads',
    actionType: 'prepare',
    requiresConfirmation: true,
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        leadIds: { type: 'array', minItems: 1, maxItems: 200, items: { type: 'string' } },
        stage: { type: 'string', enum: VALID_LEAD_STAGES },
        lostReason: { type: 'string' },
        notNowUntil: { type: 'string' },
        assignedTo: { type: 'string' },
      },
      required: ['leadIds'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      if (args.stage) {
        const check = validateStageTransition(args.stage as LeadStage, {
          lostReason: args.lostReason,
          notNowUntil: args.notNowUntil,
        });
        if (!check.isValid) throw new Error(check.error);
      }
      const leads = (await store.listCollection('leads')) as Lead[];
      const matched = leads.filter((l) => args.leadIds.includes(l.id));
      return await confirmationService.prepare({
        actor,
        confirmToolName: 'confirm_bulk_update_leads',
        payload: args,
        previewSummary: {
          requestedCount: args.leadIds.length,
          matchedCount: matched.length,
          stage: args.stage || null,
          assignedTo: args.assignedTo || null,
        },
      });
    },
  },
  {
    name: 'confirm_bulk_update_leads',
    title: 'Confirm Bulk Update Leads',
    description: 'Stage 2 of 2: Consumes single-use confirmation token and applies the exact bulk lead update.',
    moduleId: 'leads',
    actionType: 'confirm',
    requiresConfirmation: true,
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        confirmationToken: { type: 'string', minLength: 10 },
        leadIds: { type: 'array', minItems: 1, maxItems: 200, items: { type: 'string' } },
        stage: { type: 'string', enum: VALID_LEAD_STAGES },
        lostReason: { type: 'string' },
        notNowUntil: { type: 'string' },
        assignedTo: { type: 'string' },
      },
      required: ['confirmationToken', 'leadIds'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      const { confirmationToken, ...payload } = args;
      const consumed = await confirmationService.consume({
        actor,
        confirmToolName: 'confirm_bulk_update_leads',
        confirmationToken,
        payload,
      });

      const leads = (await store.listCollection('leads')) as Lead[];
      const toUpdate = leads
        .filter((l) => payload.leadIds.includes(l.id))
        .map((l) => ({
          ...l,
          ...(payload.stage ? { stage: payload.stage as LeadStage } : {}),
          ...(payload.lostReason ? { lostReason: payload.lostReason } : {}),
          ...(payload.notNowUntil ? { notNowUntil: payload.notNowUntil } : {}),
          ...(payload.assignedTo ? { assignedTo: payload.assignedTo } : {}),
          lastActivityAt: new Date().toISOString(),
        }));
      await store.upsertMany('leads', toUpdate);
      return {
        confirmationId: consumed.id,
        updatedCount: toUpdate.length,
      };
    },
  },
  {
    name: 'prepare_import_leads',
    title: 'Prepare Bulk Lead Import',
    description: 'Stage 1 of 2: Validates a batch of new leads for import, checks duplicates by businessName+city, and issues a single-use confirmation token.',
    moduleId: 'leads',
    actionType: 'prepare',
    requiresConfirmation: true,
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        leads: {
          type: 'array',
          minItems: 1,
          maxItems: 250,
          items: {
            type: 'object',
            properties: {
              businessName: { type: 'string', minLength: 1 },
              specialty: { type: 'string' },
              country: { type: 'string', minLength: 1 },
              city: { type: 'string', minLength: 1 },
              ownerName: { type: 'string' },
              email: { type: 'string' },
              phone: { type: 'string' },
              source: { type: 'string' },
            },
            required: ['businessName', 'country', 'city'],
          },
        },
      },
      required: ['leads'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      const existing = (await store.listCollection('leads')) as Lead[];
      const existingKeys = new Set(
        existing.map((l) => `${l.businessName.trim().toLowerCase()}::${l.city.trim().toLowerCase()}`)
      );
      let duplicateCount = 0;
      for (const item of args.leads) {
        const key = `${String(item.businessName).trim().toLowerCase()}::${String(item.city).trim().toLowerCase()}`;
        if (existingKeys.has(key)) duplicateCount += 1;
      }
      return await confirmationService.prepare({
        actor,
        confirmToolName: 'confirm_import_leads',
        payload: args,
        previewSummary: {
          incomingCount: args.leads.length,
          potentialDuplicates: duplicateCount,
          netNewEstimate: args.leads.length - duplicateCount,
        },
      });
    },
  },
  {
    name: 'confirm_import_leads',
    title: 'Confirm Bulk Lead Import',
    description: 'Stage 2 of 2: Consumes confirmation token and imports validated leads (skipping exact businessName+city duplicates).',
    moduleId: 'leads',
    actionType: 'confirm',
    requiresConfirmation: true,
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        confirmationToken: { type: 'string', minLength: 10 },
        leads: { type: 'array', minItems: 1, maxItems: 250 },
      },
      required: ['confirmationToken', 'leads'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      const { confirmationToken, ...payload } = args;
      const consumed = await confirmationService.consume({
        actor,
        confirmToolName: 'confirm_import_leads',
        confirmationToken,
        payload,
      });

      const existing = (await store.listCollection('leads')) as Lead[];
      const existingKeys = new Set(
        existing.map((l) => `${l.businessName.trim().toLowerCase()}::${l.city.trim().toLowerCase()}`)
      );

      const created: Lead[] = [];
      let skippedDuplicates = 0;

      for (const item of payload.leads) {
        const key = `${String(item.businessName).trim().toLowerCase()}::${String(item.city).trim().toLowerCase()}`;
        if (existingKeys.has(key)) {
          skippedDuplicates += 1;
          continue;
        }
        existingKeys.add(key);
        const channels: any[] = [];
        if (item.email) channels.push({ id: makeId('ch'), type: 'Email', value: item.email, status: 'Not contacted' });
        if (item.phone) channels.push({ id: makeId('ch'), type: 'Phone', value: item.phone, status: 'Not contacted' });
        created.push({
          id: makeId('lead'),
          businessName: item.businessName,
          specialty: item.specialty || 'Other',
          country: item.country,
          city: item.city,
          hasWebsite: 'basic',
          googleReviewCount: 0,
          googleRating: 0,
          gbpStatus: 'incomplete',
          ownerName: item.ownerName || 'Owner',
          ownerRole: 'Owner',
          source: item.source || 'Other',
          stage: 'New Lead',
          score: calculateLeadScore(
            {
              privateServices: 1,
              googleReviews: 1,
              websiteGap: 1,
              gbpGaps: 1,
              ownerAccessibility: 1,
              recentActivity: 1,
              scaleFit: 1,
            },
            { corporateChain: false, fullyPublicFunded: false }
          ),
          channels,
          notes: '',
          assignedTo: actor.displayName,
          createdAt: todayIsoDate(),
          lastActivityAt: new Date().toISOString(),
        });
      }

      if (created.length > 0) {
        await store.upsertMany('leads', created);
      }
      return {
        confirmationId: consumed.id,
        importedCount: created.length,
        skippedDuplicates,
      };
    },
  },
  {
    name: 'prepare_delete_archive_leads',
    title: 'Prepare Bulk Soft-Archive Leads',
    description: 'Stage 1 of 2: Previews leads to soft-archive (archivedAt) and returns a confirmation token.',
    moduleId: 'leads',
    actionType: 'prepare',
    requiresConfirmation: true,
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        leadIds: { type: 'array', minItems: 1, maxItems: 200, items: { type: 'string' } },
      },
      required: ['leadIds'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      const leads = (await store.listCollection('leads')) as Lead[];
      const matched = leads.filter((l) => args.leadIds.includes(l.id) && !l.archivedAt);
      return await confirmationService.prepare({
        actor,
        confirmToolName: 'confirm_delete_archive_leads',
        payload: args,
        previewSummary: {
          matchedActiveLeads: matched.length,
          businessNames: matched.slice(0, 10).map((l) => l.businessName),
        },
      });
    },
  },
  {
    name: 'confirm_delete_archive_leads',
    title: 'Confirm Bulk Soft-Archive Leads',
    description: 'Stage 2 of 2: Soft-archives matched leads after confirmation verification.',
    moduleId: 'leads',
    actionType: 'confirm',
    requiresConfirmation: true,
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        confirmationToken: { type: 'string', minLength: 10 },
        leadIds: { type: 'array', minItems: 1, maxItems: 200, items: { type: 'string' } },
      },
      required: ['confirmationToken', 'leadIds'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      const { confirmationToken, ...payload } = args;
      const consumed = await confirmationService.consume({
        actor,
        confirmToolName: 'confirm_delete_archive_leads',
        confirmationToken,
        payload,
      });
      const leads = (await store.listCollection('leads')) as Lead[];
      const nowIso = new Date().toISOString();
      const archived = leads
        .filter((l) => payload.leadIds.includes(l.id) && !l.archivedAt)
        .map((l) => ({ ...l, archivedAt: nowIso }));
      await store.upsertMany('leads', archived);
      return {
        confirmationId: consumed.id,
        archivedCount: archived.length,
      };
    },
  },
];
