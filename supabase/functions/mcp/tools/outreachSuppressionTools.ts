import type { Lead, SuppressionEntry } from '../_shared/types.ts';
import { checkIsSuppressed } from '../_shared/logic.ts';
import type { McpToolDefinition } from '../types.ts';
import {
  ADMIN_AM_ROLES,
  INTERNAL_ROLES,
  SALES_WRITE_ROLES,
  makeId,
  paginateList,
  todayIsoDate,
} from './common.ts';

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

export const outreachSuppressionTools: McpToolDefinition[] = [
  {
    name: 'list_outreach_channels',
    title: 'List Outreach Channels',
    description: 'Lists configured outreach channels (Email, LinkedIn, Phone, etc.).',
    moduleId: 'channel-settings',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: {
      type: 'object',
      properties: { includeArchived: { type: 'boolean' } },
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const list = await store.listCollection('outreachChannels');
      return list.filter((c: any) => args.includeArchived || !c.isArchived);
    },
  },
  {
    name: 'save_outreach_channel',
    title: 'Save Outreach Channel',
    description: 'Creates or updates an outreach channel configuration.',
    moduleId: 'channel-settings',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        name: { type: 'string', minLength: 1 },
        icon: { type: 'string' },
        color: { type: 'string' },
        active: { type: 'boolean' },
        dailyCap: { type: 'integer', minimum: 1, maximum: 1000 },
        throttlingNote: { type: 'string' },
      },
      required: ['name'],
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const nowIso = new Date().toISOString();
      const ch = {
        id: args.id || makeId('och'),
        name: args.name,
        icon: args.icon || 'Mail',
        color: args.color || '#D92D50',
        active: args.active !== false,
        dailyCap: args.dailyCap ?? null,
        throttlingNote: args.throttlingNote,
        isArchived: false,
        createdAt: todayIsoDate(),
        updatedAt: nowIso,
      };
      await store.upsertRecord('outreachChannels', ch);
      return ch;
    },
  },
  {
    name: 'archive_outreach_channel',
    title: 'Archive Outreach Channel',
    description: 'Soft-archives an outreach channel.',
    moduleId: 'channel-settings',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: { channelId: { type: 'string', minLength: 1 } },
      required: ['channelId'],
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const list = await store.listCollection('outreachChannels');
      const found = list.find((c: any) => c.id === args.channelId);
      if (!found) throw new Error(`Outreach channel "${args.channelId}" not found.`);
      const updated = { ...found, isArchived: true, archivedAt: new Date().toISOString() };
      await store.upsertRecord('outreachChannels', updated);
      return updated;
    },
  },
  {
    name: 'list_channel_stages',
    title: 'List Channel Pipeline Stages',
    description: 'Lists ordered pipeline stages for a channel or all channels.',
    moduleId: 'channel-settings',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: {
      type: 'object',
      properties: { channelId: { type: 'string' } },
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const stages = await store.listCollection('channelStages');
      const visible = stages
        .filter((s: any) => !s.isArchived && (!args.channelId || s.channelId === args.channelId))
        .sort((a: any, b: any) => (a.order ?? 0) - (b.order ?? 0));
      const byName = new Map<string, any>();
      for (const stage of visible) {
        const key = `${stage.channelId}::${String(stage.name || '').trim().toLowerCase()}`;
        const existing = byName.get(key);
        const isStableDefault = stage.id === getStableDefaultChannelStageId(stage.channelId, stage.name);
        const existingIsStableDefault = existing
          ? existing.id === getStableDefaultChannelStageId(existing.channelId, existing.name)
          : false;
        if (!existing || (isStableDefault && !existingIsStableDefault)) byName.set(key, stage);
      }
      return [...byName.values()].sort((a: any, b: any) =>
        (a.order ?? 0) - (b.order ?? 0) || String(a.name).localeCompare(String(b.name))
      );
    },
  },
  {
    name: 'save_channel_stage',
    title: 'Save Channel Pipeline Stage',
    description: 'Creates or updates a pipeline stage for an outreach channel.',
    moduleId: 'channel-settings',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        channelId: { type: 'string', minLength: 1 },
        name: { type: 'string', minLength: 1 },
        type: { type: 'string', enum: ['Open', 'Replied', 'Won', 'Lost', 'NotNow'] },
        order: { type: 'integer', minimum: 0 },
        requiresReason: { type: 'boolean' },
        requiresDate: { type: 'boolean' },
      },
      required: ['channelId', 'name', 'type'],
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const stages = await store.listCollection('channelStages');
      const existing = args.id
        ? stages.find((item: any) => item.id === args.id && item.channelId === args.channelId)
        : null;
      if (args.id && !existing) {
        throw new Error(`Pipeline stage "${args.id}" was not found in this channel.`);
      }
      const normalizedName = String(args.name).trim().toLowerCase();
      const duplicate = stages.find((item: any) =>
        !item.isArchived &&
        item.channelId === args.channelId &&
        item.id !== existing?.id &&
        String(item.name || '').trim().toLowerCase() === normalizedName
      );
      if (duplicate) {
        throw new Error(`A stage named "${duplicate.name}" already exists for this channel.`);
      }

      const nextOrder = stages
        .filter((item: any) => item.channelId === args.channelId && !item.isArchived && item.id !== existing?.id)
        .reduce((max: number, item: any) => Math.max(max, Number(item.order ?? -1)), -1) + 1;
      const stage = {
        ...(existing || {}),
        id: existing?.id || makeId('cst'),
        channelId: args.channelId,
        name: String(args.name).trim(),
        type: args.type,
        order: args.order ?? existing?.order ?? nextOrder,
        requiresReason: Boolean(args.requiresReason),
        requiresDate: Boolean(args.requiresDate),
        isArchived: false,
        createdAt: existing?.createdAt || todayIsoDate(),
        updatedAt: new Date().toISOString(),
      };
      await store.upsertRecord('channelStages', stage);
      return stage;
    },
  },
  {
    name: 'list_channel_sequences',
    title: 'List Channel Follow-Up Sequences',
    description: 'Lists follow-up step rules configured per channel & stage.',
    moduleId: 'follow-up-settings',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: {
      type: 'object',
      properties: { channelId: { type: 'string' } },
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const seqs = await store.listCollection('channelSequences');
      return seqs.filter((s: any) => !args.channelId || s.channelId === args.channelId);
    },
  },
  {
    name: 'save_channel_sequence',
    title: 'Save Channel Sequence',
    description: 'Saves an immutable new channel follow-up sequence version.',
    moduleId: 'follow-up-settings',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        channelId: { type: 'string', minLength: 1 },
        stageId: { type: 'string', minLength: 1 },
        name: { type: 'string', minLength: 1 },
        timezone: { type: 'string' },
        skipWeekends: { type: 'boolean' },
        steps: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            properties: {
              stepNumber: { type: 'integer', minimum: 1 },
              delayValue: { type: 'integer', minimum: 0 },
              delayUnit: { type: 'string', enum: ['hours', 'days'] },
              titleTemplate: { type: 'string', minLength: 1 },
              priority: { type: 'string', enum: ['Normal', 'High', 'Urgent'] },
            },
            required: ['stepNumber', 'delayValue', 'delayUnit', 'titleTemplate'],
          },
        },
      },
      required: ['channelId', 'stageId', 'name', 'steps'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const seqs = await store.listCollection('channelSequences');
      const prevForStage = seqs.filter((s: any) => s.channelId === args.channelId && s.stageId === args.stageId);
      const nextVersion = prevForStage.reduce((m: number, s: any) => Math.max(m, s.versionNumber || 0), 0) + 1;
      for (const old of prevForStage) {
        if (old.isActive) {
          await store.upsertRecord('channelSequences', { ...old, isActive: false });
        }
      }
      const seq = {
        id: makeId('cseq'),
        channelId: args.channelId,
        stageId: args.stageId,
        versionNumber: nextVersion,
        name: args.name,
        isActive: true,
        steps: args.steps,
        timezone: args.timezone || 'Europe/Dublin',
        skipWeekends: args.skipWeekends !== false,
        createdAt: todayIsoDate(),
        createdBy: actor.displayName,
      };
      await store.upsertRecord('channelSequences', seq);
      return seq;
    },
  },
  {
    name: 'get_sequence_versions',
    title: 'List Legacy Sequence Versions',
    description: 'Lists versioned global follow-up sequence rules.',
    moduleId: 'follow-up-settings',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async (_args, { store }) => store.listCollection('sequenceVersions'),
  },
  {
    name: 'get_sequence_timezone_settings',
    title: 'Get Sequence Timezone Settings',
    description: 'Gets sequence scheduling timezone and weekend-skip settings.',
    moduleId: 'follow-up-settings',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async (_args, { store }) =>
      (await store.getSetting('sequence_timezone_settings')) || {
        timezone: 'Europe/Dublin',
        skipWeekends: true,
      },
  },
  {
    name: 'update_sequence_timezone_settings',
    title: 'Update Sequence Timezone Settings',
    description: 'Updates follow-up sequence timezone and weekend scheduling settings.',
    moduleId: 'follow-up-settings',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        timezone: { type: 'string', minLength: 1 },
        skipWeekends: { type: 'boolean' },
      },
      required: ['timezone', 'skipWeekends'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      // Reject invalid IANA timezone identifiers before persisting them. An
      // invalid zone otherwise falls through to browser/server local time and
      // can silently schedule follow-ups on the wrong calendar day.
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: args.timezone }).format(new Date());
      } catch {
        throw new Error(`Invalid IANA timezone "${args.timezone}". Use a valid zone such as "Europe/Dublin" or "Asia/Dhaka".`);
      }
      const value = { timezone: args.timezone, skipWeekends: args.skipWeekends };
      await store.saveSetting('sequence_timezone_settings', value, actor.userId);
      return value;
    },
  },
  {
    name: 'list_message_templates',
    title: 'List Outreach Message Templates',
    description: 'Lists message templates used for prospect outreach.',
    moduleId: 'outreach',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: {
      type: 'object',
      properties: { channel: { type: 'string' } },
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const list = await store.listCollection('templates');
      return list.filter((t: any) => !args.channel || t.channel === args.channel);
    },
  },
  {
    name: 'update_message_template',
    title: 'Update Outreach Message Template',
    description: 'Updates a message template and increments its version counter.',
    moduleId: 'outreach',
    actionType: 'write',
    allowedRoles: SALES_WRITE_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        templateId: { type: 'string', minLength: 1 },
        title: { type: 'string' },
        content: { type: 'string', minLength: 1 },
        description: { type: 'string' },
      },
      required: ['templateId', 'content'],
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const list = await store.listCollection('templates');
      const existing = list.find((t: any) => t.id === args.templateId);
      if (!existing) throw new Error(`Message template "${args.templateId}" not found.`);
      const updated = {
        ...existing,
        ...(args.title ? { title: args.title } : {}),
        ...(args.description !== undefined ? { description: args.description } : {}),
        content: args.content,
        version: Number(existing.version || 1) + 1,
      };
      await store.upsertRecord('templates', updated);
      return updated;
    },
  },
  {
    name: 'list_outreach_logs',
    title: 'List Outreach Logs',
    description: 'Lists actual persisted outreach logs with pagination (does not return OutreachPage static demo numbers).',
    moduleId: 'outreach',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        leadId: { type: 'string' },
        channel: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const logs = await store.listCollection('outreachLogs');
      const filtered = logs.filter(
        (l: any) =>
          (!args.leadId || l.leadId === args.leadId) &&
          (!args.channel || l.channel === args.channel)
      );
      return paginateList(filtered, args.limit, args.offset);
    },
  },
  {
    name: 'get_daily_send_limit',
    title: 'Get Daily Send Limit',
    description: 'Reads the configured daily outreach send throttle cap.',
    moduleId: 'outreach',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async (_args, { store }) => {
      const raw = await store.getSetting('daily_send_limit');
      return { dailySendLimit: typeof raw === 'number' ? raw : raw?.limit ?? 30 };
    },
  },
  {
    name: 'update_daily_send_limit',
    title: 'Update Daily Send Limit',
    description: 'Updates the daily cold outreach throttle cap (5-150).',
    moduleId: 'outreach',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        dailySendLimit: { type: 'integer', minimum: 5, maximum: 150 },
      },
      required: ['dailySendLimit'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      await store.saveSetting('daily_send_limit', { limit: args.dailySendLimit }, actor.userId);
      return { dailySendLimit: args.dailySendLimit };
    },
  },
  // Two-stage confirmation for logging outbound outreach (blocks suppressed contacts, never claims external email sent)
  {
    name: 'prepare_log_outreach',
    title: 'Prepare Log Outreach Event',
    description:
      'Stage 1 of 2: Checks suppression list & daily throttle before recording an outreach event in the CRM log (Note: logging outreach records the event inside the dashboard only and does NOT automatically send an external email or message).',
    moduleId: 'outreach',
    actionType: 'prepare',
    requiresConfirmation: true,
    allowedRoles: SALES_WRITE_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        leadId: { type: 'string', minLength: 1 },
        channel: { type: 'string', enum: ['Email', 'LinkedIn', 'Facebook', 'Instagram', 'Phone', 'WhatsApp'] },
        contactValue: { type: 'string', minLength: 1 },
        templateId: { type: 'string' },
        notes: { type: 'string' },
      },
      required: ['leadId', 'channel', 'contactValue'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      const [leads, suppressionList, logs] = await Promise.all([
        store.listCollection('leads') as Promise<Lead[]>,
        store.listCollection('suppression') as Promise<SuppressionEntry[]>,
        store.listCollection('outreachLogs'),
      ]);

      const lead = leads.find((l) => l.id === args.leadId);
      if (!lead) throw new Error(`Lead "${args.leadId}" not found.`);

      const supCheck = checkIsSuppressed(args.contactValue, suppressionList);
      if (supCheck.suppressed) {
        throw new Error(
          `BLOCKED BY SUPPRESSION LIST: "${args.contactValue}" matches "${supCheck.matchedEntry?.contactValue}" (${supCheck.matchedEntry?.reason}).`
        );
      }

      const today = todayIsoDate();
      const sentToday = logs.filter((l: any) => String(l.sentAt || '').startsWith(today)).length;
      const limitCfg = await store.getSetting('daily_send_limit');
      const dailyLimit = typeof limitCfg === 'number' ? limitCfg : limitCfg?.limit ?? 30;
      if (sentToday >= dailyLimit) {
        throw new Error(`Daily send throttle reached (${sentToday}/${dailyLimit}).`);
      }

      return await confirmationService.prepare({
        actor,
        confirmToolName: 'confirm_log_outreach',
        payload: args,
        previewSummary: {
          leadId: lead.id,
          leadBusinessName: lead.businessName,
          channel: args.channel,
          contactValue: args.contactValue,
          sentToday,
          dailyLimit,
          deliveryNote: 'Records manual outreach log in dashboard only; does NOT transmit an external email/message.',
        },
      });
    },
  },
  {
    name: 'confirm_log_outreach',
    title: 'Confirm Log Outreach Event',
    description:
      'Stage 2 of 2: Verifies confirmation token, re-checks suppression list, logs outreach event and activity inside CRM (does NOT transmit external emails).',
    moduleId: 'outreach',
    actionType: 'confirm',
    requiresConfirmation: true,
    allowedRoles: SALES_WRITE_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        confirmationToken: { type: 'string', minLength: 10 },
        leadId: { type: 'string', minLength: 1 },
        channel: { type: 'string', enum: ['Email', 'LinkedIn', 'Facebook', 'Instagram', 'Phone', 'WhatsApp'] },
        contactValue: { type: 'string', minLength: 1 },
        templateId: { type: 'string' },
        notes: { type: 'string' },
      },
      required: ['confirmationToken', 'leadId', 'channel', 'contactValue'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      const { confirmationToken, ...payload } = args;
      const consumed = await confirmationService.consume({
        actor,
        confirmToolName: 'confirm_log_outreach',
        confirmationToken,
        payload,
      });

      const [leads, suppressionList] = await Promise.all([
        store.listCollection('leads') as Promise<Lead[]>,
        store.listCollection('suppression') as Promise<SuppressionEntry[]>,
      ]);
      const lead = leads.find((l) => l.id === payload.leadId);
      if (!lead) throw new Error(`Lead "${payload.leadId}" not found.`);

      const supCheck = checkIsSuppressed(payload.contactValue, suppressionList);
      if (supCheck.suppressed) {
        throw new Error(`BLOCKED BY SUPPRESSION LIST: "${payload.contactValue}" is suppressed.`);
      }

      const nowIso = new Date().toISOString();
      const logEntry = {
        id: makeId('outlog'),
        leadId: lead.id,
        leadBusinessName: lead.businessName,
        channel: payload.channel,
        templateId: payload.templateId,
        status: 'Sent',
        sentAt: nowIso,
        sentBy: actor.displayName,
        notes: payload.notes,
      };

      await store.upsertRecord('outreachLogs', logEntry);
      await store.upsertRecord('leadActivities', {
        id: makeId('act'),
        leadId: lead.id,
        type: 'message_sent',
        channel: payload.channel,
        text: `Outreach logged (${payload.channel} -> ${payload.contactValue}) by ${actor.displayName}.`,
        createdAt: nowIso,
        createdBy: actor.displayName,
      });

      return {
        confirmationId: consumed.id,
        logEntry,
        externalDeliveryTriggered: false,
        note: 'Outreach event recorded in Open Hours CRM log only. External delivery is handled outside the dashboard.',
      };
    },
  },
  {
    name: 'list_suppression_list',
    title: 'List Suppression Entries',
    description: 'Lists active (non-archived) Do-Not-Contact suppression list entries.',
    moduleId: 'suppression',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        includeArchived: { type: 'boolean' },
        search: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const list = (await store.listCollection('suppression')) as SuppressionEntry[];
      const q = args.search ? String(args.search).toLowerCase() : '';
      const filtered = list.filter((s) => {
        if (!args.includeArchived && s.archivedAt) return false;
        if (q && !`${s.contactValue} ${s.notes || ''}`.toLowerCase().includes(q)) return false;
        return true;
      });
      return paginateList(filtered, args.limit, args.offset);
    },
  },
  {
    name: 'add_suppression_entry',
    title: 'Add Suppression List Entry',
    description: 'Adds an email, domain, phone, social handle, or business name to the Do-Not-Contact suppression list.',
    moduleId: 'suppression',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        contactValue: { type: 'string', minLength: 1 },
        type: { type: 'string', enum: ['email', 'domain', 'phone', 'social_handle', 'business_name'] },
        reason: { type: 'string', enum: ['Asked to stop', 'Bounced', 'Complained', 'Other'] },
        notes: { type: 'string' },
      },
      required: ['contactValue', 'type', 'reason'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const entry: SuppressionEntry = {
        // Live suppression_list schema uses a UUID primary key (unlike
        // workspace collections, which use prefixed text IDs).
        id: crypto.randomUUID(),
        contactValue: String(args.contactValue).trim().toLowerCase(),
        type: args.type,
        reason: args.reason,
        dateAdded: todayIsoDate(),
        addedBy: actor.displayName,
        notes: args.notes,
        archivedAt: null,
      };
      await store.upsertRecord('suppression', entry);
      return entry;
    },
  },
  {
    name: 'archive_suppression_entry',
    title: 'Archive Suppression Entry',
    description: 'Soft-archives a suppression entry.',
    moduleId: 'suppression',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: { entryId: { type: 'string', minLength: 1 } },
      required: ['entryId'],
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const list = (await store.listCollection('suppression')) as SuppressionEntry[];
      const found = list.find((s) => s.id === args.entryId);
      if (!found) throw new Error(`Suppression entry "${args.entryId}" not found.`);
      const updated = { ...found, archivedAt: new Date().toISOString() };
      await store.upsertRecord('suppression', updated);
      return updated;
    },
  },
];
