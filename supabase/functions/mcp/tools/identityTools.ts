import type { McpToolDefinition } from '../types.ts';
import {
  ALL_AUTHENTICATED_ROLES,
  INTERNAL_ROLES,
  paginateList,
} from './common.ts';
import {
  canExportData,
  canSeeCostRates,
  canSeeFinance,
  canSeeStudio,
  listVisibleModulesForActor,
  redactClientForActor,
  redactPartnerForActor,
} from '../permissions.ts';
import {
  computeAttentionItemsForMcp,
  computeWorkspaceOverview,
} from '../domainAnalytics.ts';

export const identityAndOverviewTools: McpToolDefinition[] = [
  {
    name: 'who_am_i',
    title: 'Who Am I',
    description:
      'Returns the authenticated user profile, canonical role, scoped client/partner IDs, OAuth client ID, and granted scopes.',
    moduleId: 'overview',
    actionType: 'read',
    allowedRoles: ALL_AUTHENTICATED_ROLES,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    handler: async (_args, { actor }) => ({
      userId: actor.userId,
      email: actor.email,
      displayName: actor.displayName,
      role: actor.role,
      isActive: actor.isActive,
      clientId: actor.clientId || null,
      partnerId: actor.partnerId || null,
      oauthClientId: actor.oauthClientId || null,
      scopes: actor.scopes,
    }),
  },
  {
    name: 'get_my_permissions',
    title: 'Get My Permissions',
    description:
      'Returns the effective permission matrix for the current user across modules, finance visibility, cost rates, data export, and Website Studio.',
    moduleId: 'overview',
    actionType: 'read',
    allowedRoles: ALL_AUTHENTICATED_ROLES,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    handler: async (_args, { actor }) => ({
      role: actor.role,
      canSeeFinance: canSeeFinance(actor),
      canSeeCostRates: canSeeCostRates(actor),
      canSeeStudio: canSeeStudio(actor),
      canExportData: canExportData(actor),
      scopedClientId: actor.role === 'Client' ? actor.clientId || null : null,
      scopedPartnerId: actor.role === 'Partner' ? actor.partnerId || null : null,
      memberPermissions: actor.permissions || null,
    }),
  },
  {
    name: 'list_dashboard_modules',
    title: 'List Dashboard Modules',
    description: 'Lists every Open Hours Dashboard module accessible to the current user.',
    moduleId: 'overview',
    actionType: 'read',
    allowedRoles: ALL_AUTHENTICATED_ROLES,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    handler: async (_args, { actor }) => ({
      role: actor.role,
      modules: listVisibleModulesForActor(actor),
    }),
  },
  {
    name: 'search_workspace',
    title: 'Search Workspace',
    description:
      'Global command-palette search across leads, clients, partners, tasks, tickets, and website projects within the caller permissions scope.',
    moduleId: 'overview',
    actionType: 'read',
    allowedRoles: ALL_AUTHENTICATED_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 1, maxLength: 120 },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
      },
      required: ['query'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const q = String(args.query).trim().toLowerCase();
      const limit = Math.min(Math.max(Number(args.limit || 20), 1), 50);

      if (actor.role === 'Client') {
        const [clients, requests, tickets] = await Promise.all([
          store.listCollection('clients'),
          store.listCollection('requests'),
          store.listCollection('tickets'),
        ]);
        const ownClient = clients.find((c: any) => c.id === actor.clientId);
        return {
          query: q,
          clients: ownClient ? [redactClientForActor(ownClient, actor)] : [],
          requests: requests.filter(
            (r: any) =>
              r.clientId === actor.clientId &&
              r.visibleToClient !== false &&
              `${r.title} ${r.description || ''}`.toLowerCase().includes(q)
          ),
          tickets: tickets.filter(
            (t: any) =>
              t.clientId === actor.clientId &&
              `${t.title} ${t.description || ''}`.toLowerCase().includes(q)
          ),
        };
      }

      if (actor.role === 'Partner') {
        const [partners, clients] = await Promise.all([
          store.listCollection('partners'),
          store.listCollection('clients'),
        ]);
        const ownPartner = partners.find((p: any) => p.id === actor.partnerId);
        const referred = clients
          .filter(
            (c: any) =>
              c.sourcePartnerId === actor.partnerId &&
              `${c.businessName} ${c.city || ''}`.toLowerCase().includes(q)
          )
          .map((c: any) => redactClientForActor(c, actor));
        return {
          query: q,
          partner: ownPartner ? redactPartnerForActor(ownPartner, actor) : null,
          clients: referred.slice(0, limit),
        };
      }

      const [leads, clients, tasks, tickets] = await Promise.all([
        store.listCollection('leads'),
        store.listCollection('clients'),
        store.listCollection('tasks'),
        store.listCollection('tickets'),
      ]);

      return {
        query: q,
        leads: leads
          .filter((l: any) => !l.archivedAt && `${l.businessName} ${l.city} ${l.ownerName}`.toLowerCase().includes(q))
          .slice(0, limit),
        clients: clients
          .filter((c: any) => !c.archivedAt && `${c.businessName} ${c.city} ${c.ownerName}`.toLowerCase().includes(q))
          .slice(0, limit)
          .map((c: any) => redactClientForActor(c, actor)),
        tasks: tasks
          .filter((t: any) => `${t.taskText} ${t.leadBusinessName}`.toLowerCase().includes(q))
          .slice(0, limit),
        tickets: tickets
          .filter((t: any) => !t.archivedAt && `${t.title} ${t.clientName || ''}`.toLowerCase().includes(q))
          .slice(0, limit),
      };
    },
  },
  {
    name: 'get_notifications',
    title: 'Get In-App Notifications',
    description: 'Lists unread and recent in-app notifications visible to the caller.',
    moduleId: 'overview',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        unreadOnly: { type: 'boolean' },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const [notifications, teamMembers] = await Promise.all([
        store.listCollection('notifications'),
        actor.role === 'Admin' ? Promise.resolve([]) : store.listCollection('teamMembers'),
      ]);
      const ownMember = teamMembers.find(
        (member: any) =>
          (member.authUserId === actor.userId || member.id === actor.userId) &&
          member.status === 'Active' &&
          !member.deactivatedAt
      );
      const recipientVisible = (notification: any) =>
        actor.role === 'Admin' ||
        notification.recipientId === 'all' ||
        Boolean(ownMember && notification.recipientId === ownMember.id);

      const visible = notifications.filter((notification: any) =>
        recipientVisible(notification) &&
        (!notification.targetRole ||
          String(notification.targetRole).toLowerCase().replace(/[_-]/g, ' ').trim() ===
            String(actor.role).toLowerCase().replace(/[_-]/g, ' ').trim() ||
          actor.role === 'Admin')
      );
      const receiptIds = store.listNotificationReadReceiptIds
        ? new Set(await store.listNotificationReadReceiptIds(actor.userId, visible.map((n: any) => n.id)))
        : new Set<string>();

      const filtered = visible
        .map((notification: any) => ({
          ...notification,
          read: Boolean(notification.read || receiptIds.has(notification.id) ||
            notification.readByUserIds?.includes(actor.userId)),
        }))
        .filter((notification: any) => !args.unreadOnly || !notification.read);

      return paginateList(filtered, args.limit, args.offset);
    },
  },
  {
    name: 'mark_notification_read',
    title: 'Mark Notification Read',
    description: 'Marks a notification as read.',
    moduleId: 'overview',
    actionType: 'write',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        notificationId: { type: 'string', minLength: 1 },
      },
      required: ['notificationId'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const [notifications, teamMembers] = await Promise.all([
        store.listCollection('notifications'),
        actor.role === 'Admin' ? Promise.resolve([]) : store.listCollection('teamMembers'),
      ]);
      const found = notifications.find((notification: any) => notification.id === args.notificationId);
      const ownMember = teamMembers.find(
        (member: any) =>
          (member.authUserId === actor.userId || member.id === actor.userId) &&
          member.status === 'Active' &&
          !member.deactivatedAt
      );
      const canRead = Boolean(
        found && (
          actor.role === 'Admin' ||
          found.recipientId === 'all' ||
          (ownMember && found.recipientId === ownMember.id)
        )
      );
      if (!canRead) {
        throw new Error('Notification not found or not visible to this user.');
      }

      if (found.read) return found;
      if (store.saveNotificationReadReceipt) {
        await store.saveNotificationReadReceipt(found.id, actor.userId);
      } else {
        const readByUserIds = new Set(found.readByUserIds || []);
        readByUserIds.add(actor.userId);
        await store.upsertRecord('notifications', {
          ...found,
          readByUserIds: [...readByUserIds],
        });
      }
      return { ...found, read: true };
    },
  },
  {
    name: 'get_overview_summary',
    title: 'Get Overview Summary',
    description:
      'Returns live workspace KPIs matching OverviewPage (active leads, hot leads, clients, delivery, tasks, tickets, and authorized MRR/ARR).',
    moduleId: 'overview',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    handler: async (_args, { actor, store }) => computeWorkspaceOverview(store, actor),
  },
  {
    name: 'get_attention_items',
    title: 'Get Attention Items',
    description:
      'Returns actionable attention items (due follow-up tasks, urgent tickets, client-blocked projects, and overdue invoices if finance is permitted).',
    moduleId: 'overview',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    handler: async (_args, { actor, store }) => computeAttentionItemsForMcp(store, actor),
  },
];
