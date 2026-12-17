import type {
  Client,
  FileItem,
  Meeting,
  Project,
  Request as ClientRequest,
  Ticket,
} from '../_shared/types.ts';
import {
  checkRestrictedFileName,
  CLINIC_ONBOARDING_REQUESTS_TEMPLATE,
  computeBallInCourt,
} from '../_shared/logic.ts';
import type { McpToolDefinition } from '../types.ts';
import {
  ADMIN_AM_ROLES,
  ALL_AUTHENTICATED_ROLES,
  INTERNAL_ROLES,
  STUDIO_ROLES,
  makeId,
  paginateList,
  todayIsoDate,
} from './common.ts';
import {
  PermissionError,
  redactClientForActor,
  stripForbiddenClientPortalFields,
} from '../permissions.ts';

function assertClientScope(actor: any, clientId: string) {
  if (actor.role === 'Client' && actor.clientId !== clientId) {
    throw new PermissionError('Client accounts may only access their own business data.');
  }
}

function parseFileSizeLabel(value?: string): { label: string; bytes: number } {
  const label = String(value || '120 KB').trim();
  const match = /^(\d+(?:\.\d+)?)\s*(B|KB|MB|GB)$/i.exec(label);
  if (!match) {
    throw new Error('File size must use a non-negative number with B, KB, MB, or GB (for example, 120 KB).');
  }
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount < 0) {
    throw new Error('File size must be a valid non-negative number.');
  }
  const unit = match[2].toUpperCase();
  const multiplier = unit === 'GB' ? 1024 ** 3 : unit === 'MB' ? 1024 ** 2 : unit === 'KB' ? 1024 : 1;
  return { label, bytes: Math.round(amount * multiplier) };
}

export const clientsDeliveryTools: McpToolDefinition[] = [
  {
    name: 'list_clients',
    title: 'List Clients',
    description:
      'Lists active or archived clients with status/package/search filters. Respects Client, Partner, and non-finance role redactions.',
    moduleId: 'clients',
    actionType: 'read',
    allowedRoles: ALL_AUTHENTICATED_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string' },
        package: { type: 'string', enum: ['Regular', 'Advanced', 'Premium'] },
        search: { type: 'string' },
        includeArchived: { type: 'boolean' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const clients = (await store.listCollection('clients')) as Client[];
      const q = args.search ? String(args.search).toLowerCase() : '';
      const filtered = clients.filter((c) => {
        if (actor.role === 'Client' && c.id !== actor.clientId) return false;
        if (actor.role === 'Partner' && c.sourcePartnerId !== actor.partnerId) return false;
        if (!args.includeArchived && c.archivedAt) return false;
        if (args.status && c.status !== args.status) return false;
        if (args.package && c.package !== args.package) return false;
        if (q && !`${c.businessName} ${c.city} ${c.ownerName}`.toLowerCase().includes(q)) return false;
        return true;
      });
      return paginateList(
        filtered.map((c) => {
          const redacted = redactClientForActor(c, actor);
          return actor.role === 'Client' ? stripForbiddenClientPortalFields(redacted) : redacted;
        }),
        args.limit,
        args.offset
      );
    },
  },
  {
    name: 'get_client',
    title: 'Get Client Workspace',
    description: 'Returns full client record, delivery project, open requests, files, meetings, and tickets within caller permissions.',
    moduleId: 'clients',
    actionType: 'read',
    allowedRoles: ['Admin', 'Account Manager', 'Developer', 'Ads Manager', 'Client'],
    inputSchema: {
      type: 'object',
      properties: { clientId: { type: 'string', minLength: 1 } },
      required: ['clientId'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      assertClientScope(actor, args.clientId);
      const [clients, projects, requests, files, meetings, tickets] = await Promise.all([
        store.listCollection('clients') as Promise<Client[]>,
        store.listCollection('projects') as Promise<Project[]>,
        store.listCollection('requests') as Promise<ClientRequest[]>,
        store.listCollection('files') as Promise<FileItem[]>,
        store.listCollection('meetings') as Promise<Meeting[]>,
        store.listCollection('tickets') as Promise<Ticket[]>,
      ]);
      const client = clients.find((c) => c.id === args.clientId);
      if (!client) throw new Error(`Client "${args.clientId}" not found.`);

      const result = {
        client: redactClientForActor(client, actor),
        project: projects.find((p) => p.clientId === client.id) || null,
        requests: requests.filter(
          (r) => r.clientId === client.id && !(r as any).archivedAt && (actor.role !== 'Client' || (r as any).visibleToClient !== false)
        ),
        files: files.filter(
          (f) => f.clientId === client.id && !f.archivedAt && (actor.role !== 'Client' || (f as any).visibleToClient !== false)
        ),
        meetings: meetings.filter((m) => m.clientId === client.id && !(m as any).archivedAt),
        tickets: tickets.filter((t) => t.clientId === client.id && !(t as any).archivedAt),
      };
      return actor.role === 'Client' ? stripForbiddenClientPortalFields(result) : result;
    },
  },
  {
    name: 'create_client_with_portal',
    title: 'Create Client & Onboarding Portal',
    description: 'Creates a new Client along with Delivery Project, Client Portal, and 12 standard clinic onboarding requests.',
    moduleId: 'clients',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        businessName: { type: 'string', minLength: 1 },
        specialty: { type: 'string' },
        country: { type: 'string', minLength: 1 },
        city: { type: 'string', minLength: 1 },
        ownerName: { type: 'string' },
        package: { type: 'string', enum: ['Regular', 'Advanced', 'Premium'] },
        monthlyFeeEUR: { type: 'number', minimum: 0 },
        setupFeeEUR: { type: 'number', minimum: 0 },
        portalUserEmail: { type: 'string' },
        notes: { type: 'string' },
      },
      required: ['businessName', 'country', 'city', 'package'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const today = todayIsoDate();
      const clientId = makeId('client');
      const client: Client = {
        id: clientId,
        businessName: args.businessName,
        specialty: args.specialty || 'Other',
        country: args.country,
        city: args.city,
        ownerName: args.ownerName || 'Owner',
        ownerRole: 'Owner',
        package: args.package,
        status: 'Onboarding',
        startDate: today,
        monthlyFeeEUR: Number(args.monthlyFeeEUR ?? 1500),
        setupFeeEUR: Number(args.setupFeeEUR ?? 1000),
        accountManagerId: actor.displayName,
        healthScore: 100,
        notes: args.notes || '',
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
            ownerId: actor.displayName,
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
      const reqs = CLINIC_ONBOARDING_REQUESTS_TEMPLATE.map((tpl, idx) => ({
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
      await store.upsertMany('requests', reqs);
      return { client, project, onboardingRequestsCreated: reqs.length };
    },
  },
  {
    name: 'update_client',
    title: 'Update Client',
    description: 'Updates client status, package, notes, contact info, or pricing fields.',
    moduleId: 'clients',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        clientId: { type: 'string', minLength: 1 },
        status: { type: 'string', enum: ['Onboarding', 'Live', 'Care', 'Paused', 'Churned', 'Pending approval'] },
        package: { type: 'string', enum: ['Regular', 'Advanced', 'Premium'] },
        monthlyFeeEUR: { type: 'number', minimum: 0 },
        setupFeeEUR: { type: 'number', minimum: 0 },
        notes: { type: 'string' },
        portalUserEmail: { type: 'string' },
      },
      required: ['clientId'],
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const clients = (await store.listCollection('clients')) as Client[];
      const existing = clients.find((c) => c.id === args.clientId);
      if (!existing) throw new Error(`Client "${args.clientId}" not found.`);
      const updated = {
        ...existing,
        ...(args.status ? { status: args.status } : {}),
        ...(args.package ? { package: args.package } : {}),
        ...(args.monthlyFeeEUR !== undefined ? { monthlyFeeEUR: args.monthlyFeeEUR } : {}),
        ...(args.setupFeeEUR !== undefined ? { setupFeeEUR: args.setupFeeEUR } : {}),
        ...(args.notes !== undefined ? { notes: args.notes } : {}),
        ...(args.portalUserEmail !== undefined ? { portalUserEmail: args.portalUserEmail } : {}),
      };
      await store.upsertRecord('clients', updated);
      return updated;
    },
  },
  {
    name: 'archive_client',
    title: 'Soft Archive Client',
    description: 'Soft-archives a client by setting archivedAt.',
    moduleId: 'clients',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: { clientId: { type: 'string', minLength: 1 } },
      required: ['clientId'],
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const clients = (await store.listCollection('clients')) as Client[];
      const existing = clients.find((c) => c.id === args.clientId);
      if (!existing) throw new Error(`Client "${args.clientId}" not found.`);
      const updated = { ...existing, archivedAt: new Date().toISOString() };
      await store.upsertRecord('clients', updated);
      return updated;
    },
  },
  // Public Applications
  {
    name: 'list_applications',
    title: 'List Intake Applications',
    description: 'Lists public /apply intake applications with status filtering.',
    moduleId: 'clients',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['New', 'Reviewed', 'Approved', 'Rejected'] },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const apps = await store.listCollection('applications');
      const filtered = apps.filter((a: any) => !args.status || a.status === args.status);
      return paginateList(filtered, args.limit, args.offset);
    },
  },
  {
    name: 'approve_application',
    title: 'Approve Application & Convert to Client',
    description: 'Approves a /apply intake application and creates its Client + Project + Portal.',
    moduleId: 'clients',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        applicationId: { type: 'string', minLength: 1 },
        package: { type: 'string', enum: ['Regular', 'Advanced', 'Premium'] },
      },
      required: ['applicationId'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const apps = await store.listCollection('applications');
      const app = apps.find((a: any) => a.id === args.applicationId);
      if (!app) throw new Error(`Application "${args.applicationId}" not found.`);
      if (app.convertedClientId || app.status === 'Approved') {
        throw new Error('This application has already been approved and converted; duplicate Client creation is blocked.');
      }
      if (app.status === 'Rejected') {
        throw new Error('A rejected application cannot be approved. Change its status to Reviewed first.');
      }
      if (app.status && !['New', 'Reviewed'].includes(app.status)) {
        throw new Error(`Application status "${app.status}" cannot be approved.`);
      }

      const clientId = makeId('client');
      const today = todayIsoDate();
      const client: Client = {
        id: clientId,
        businessName: app.businessName || 'New Business',
        specialty: app.specialty || app.niche || 'Other',
        country: app.country || 'Ireland',
        city: app.city || '',
        ownerName: app.contactName || 'Owner',
        ownerRole: 'Owner',
        package: args.package || 'Regular',
        status: 'Onboarding',
        startDate: today,
        monthlyFeeEUR: 950,
        setupFeeEUR: 1000,
        accountManagerId: actor.displayName,
        healthScore: 100,
        notes: app.notes || '',
        email: app.email,
        phone: app.phone,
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
            ownerId: actor.displayName,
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

      // Persist the whole onboarding workspace before marking the application
      // converted. This mirrors create_client_with_portal and prevents an
      // Approved application from being left without its project/portal/tasks.
      await store.upsertRecord('clients', client);
      await store.upsertRecord('projects', project);
      await store.upsertRecord('portals', portal);
      await store.upsertMany('requests', onboardingRequests);
      await store.upsertRecord('applications', {
        ...app,
        status: 'Approved',
        convertedClientId: clientId,
        reviewedAt: new Date().toISOString(),
        reviewedBy: actor.displayName,
      });
      return {
        applicationId: app.id,
        client,
        project,
        portal,
        onboardingRequestsCreated: onboardingRequests.length,
      };
    },
  },
  {
    name: 'update_application_status',
    title: 'Update Application Status',
    description: 'Updates status or internal note on a public intake application.',
    moduleId: 'clients',
    actionType: 'write',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        applicationId: { type: 'string', minLength: 1 },
        status: { type: 'string', enum: ['New', 'Reviewed', 'Approved', 'Rejected'] },
        internalNotes: { type: 'string' },
      },
      required: ['applicationId', 'status'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const apps = await store.listCollection('applications');
      const app = apps.find((a: any) => a.id === args.applicationId);
      if (!app) throw new Error(`Application "${args.applicationId}" not found.`);
      const updated = {
        ...app,
        status: args.status,
        ...(args.internalNotes !== undefined ? { internalNotes: args.internalNotes } : {}),
        reviewedBy: actor.displayName,
        reviewedAt: new Date().toISOString(),
      };
      await store.upsertRecord('applications', updated);
      return updated;
    },
  },
  {
    name: 'prepare_update_application_settings',
    title: 'Prepare Update Public Application Page Settings',
    description: 'Stage 1 of 2: Validates /apply public intake settings and issues a confirmation token.',
    moduleId: 'clients',
    actionType: 'prepare',
    requiresConfirmation: true,
    requiresAdmin: true,
    allowedRoles: ['Admin'],
    inputSchema: {
      type: 'object',
      properties: {
        formEnabled: { type: 'boolean' },
        introText: { type: 'string' },
        privacyUrl: { type: 'string' },
        confirmationText: { type: 'string' },
        websiteUrl: { type: 'string' },
      },
      required: ['formEnabled'],
      additionalProperties: false,
    },
    handler: async (args, { actor, confirmationService }) =>
      confirmationService.prepare({
        actor,
        confirmToolName: 'confirm_update_application_settings',
        payload: args,
        previewSummary: args,
      }),
  },
  {
    name: 'confirm_update_application_settings',
    title: 'Confirm Update Public Application Page Settings',
    description: 'Stage 2 of 2: Saves /apply public intake configuration.',
    moduleId: 'clients',
    actionType: 'confirm',
    requiresConfirmation: true,
    requiresAdmin: true,
    allowedRoles: ['Admin'],
    inputSchema: {
      type: 'object',
      properties: {
        confirmationToken: { type: 'string', minLength: 10 },
        formEnabled: { type: 'boolean' },
        introText: { type: 'string' },
        privacyUrl: { type: 'string' },
        confirmationText: { type: 'string' },
        websiteUrl: { type: 'string' },
      },
      required: ['confirmationToken', 'formEnabled'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      const { confirmationToken, ...payload } = args;
      const consumed = await confirmationService.consume({
        actor,
        confirmToolName: 'confirm_update_application_settings',
        confirmationToken,
        payload,
      });
      const prev = (await store.getSetting('application_settings')) || {};
      const next = { ...prev, ...payload };
      await store.saveSetting('application_settings', next, actor.userId);
      return { confirmationId: consumed.id, settings: next };
    },
  },
  // Delivery Projects & Checklists
  {
    name: 'list_projects',
    title: 'List Delivery Projects',
    description: 'Lists client delivery projects and current stages.',
    moduleId: 'delivery',
    actionType: 'read',
    allowedRoles: ['Admin', 'Account Manager', 'Developer', 'Ads Manager', 'Client'],
    inputSchema: {
      type: 'object',
      properties: {
        clientId: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const projects = (await store.listCollection('projects')) as Project[];
      const filtered = projects.filter((p) => {
        if (actor.role === 'Client' && p.clientId !== actor.clientId) return false;
        if (args.clientId && p.clientId !== args.clientId) return false;
        return true;
      });
      const out = actor.role === 'Client' ? stripForbiddenClientPortalFields(filtered) : filtered;
      return paginateList(out, args.limit, args.offset);
    },
  },
  {
    name: 'update_project_stage',
    title: 'Update Delivery Project Stage Status',
    description: 'Updates a stage status on a client delivery project and recomputes Ball-in-court.',
    moduleId: 'delivery',
    actionType: 'write',
    allowedRoles: STUDIO_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        clientId: { type: 'string', minLength: 1 },
        stageKey: { type: 'string', minLength: 1 },
        status: { type: 'string', enum: ['Not started', 'In progress', 'Waiting on client', 'Pending approval', 'Done'] },
      },
      required: ['clientId', 'stageKey', 'status'],
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const [projects, requests] = await Promise.all([
        store.listCollection('projects') as Promise<Project[]>,
        store.listCollection('requests') as Promise<ClientRequest[]>,
      ]);
      const project = projects.find((p) => p.clientId === args.clientId);
      if (!project) throw new Error(`Project for client "${args.clientId}" not found.`);
      const stages = project.stages.map((s) =>
        s.key === args.stageKey ? { ...s, status: args.status } : s
      );
      const clientReqs = requests.filter((r) => r.clientId === args.clientId && !(r as any).archivedAt);
      const updated: Project = {
        ...project,
        currentStageKey: args.stageKey,
        stages,
        ballInCourt: computeBallInCourt(args.status, clientReqs),
      };
      await store.upsertRecord('projects', updated);
      return updated;
    },
  },
  {
    name: 'add_delivery_task',
    title: 'Add Delivery Checklist Task',
    description: 'Adds a delivery task item inside a project stage checklist.',
    moduleId: 'delivery',
    actionType: 'write',
    allowedRoles: STUDIO_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        clientId: { type: 'string', minLength: 1 },
        stageKey: { type: 'string', minLength: 1 },
        title: { type: 'string', minLength: 1 },
        priority: { type: 'string', enum: ['Urgent', 'High', 'Medium', 'Low'] },
        assigneeId: { type: 'string' },
        assigneeName: { type: 'string' },
        dueDate: { type: 'string' },
        required: { type: 'boolean' },
      },
      required: ['clientId', 'stageKey', 'title'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const projects = (await store.listCollection('projects')) as Project[];
      const project = projects.find((p) => p.clientId === args.clientId);
      if (!project) throw new Error(`Project for client "${args.clientId}" not found.`);
      const item = {
        id: makeId('dt'),
        title: args.title,
        done: false,
        required: Boolean(args.required),
        priority: args.priority || 'Medium',
        assigneeId: args.assigneeId,
        assigneeName: args.assigneeName,
        assignedBy: actor.displayName,
        assignedAt: todayIsoDate(),
        dueDate: args.dueDate,
        stageKey: args.stageKey,
        clientId: project.clientId,
        clientName: (project as any).clientName,
      };
      const updated: Project = {
        ...project,
        stages: project.stages.map((s) =>
          s.key === args.stageKey ? { ...s, checklist: [...(s.checklist || []), item] } : s
        ),
      };
      await store.upsertRecord('projects', updated);
      return item;
    },
  },
  {
    name: 'toggle_project_checklist_item',
    title: 'Toggle Project Checklist Item',
    description: 'Marks a delivery checklist item as done or not done.',
    moduleId: 'delivery',
    actionType: 'write',
    allowedRoles: STUDIO_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        clientId: { type: 'string', minLength: 1 },
        stageKey: { type: 'string', minLength: 1 },
        itemId: { type: 'string', minLength: 1 },
        done: { type: 'boolean' },
      },
      required: ['clientId', 'stageKey', 'itemId', 'done'],
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const projects = (await store.listCollection('projects')) as Project[];
      const project = projects.find((p) => p.clientId === args.clientId);
      if (!project) throw new Error(`Project for client "${args.clientId}" not found.`);
      const updated: Project = {
        ...project,
        stages: project.stages.map((s) =>
          s.key === args.stageKey
            ? {
                ...s,
                checklist: (s.checklist || []).map((i) =>
                  i.id === args.itemId ? { ...i, done: args.done } : i
                ),
              }
            : s
        ),
      };
      await store.upsertRecord('projects', updated);
      return updated;
    },
  },
  // Requests, Files, Meetings, Tickets
  {
    name: 'list_requests',
    title: 'List Client Requests',
    description: 'Lists onboarding and client action-item requests scoped to caller role.',
    moduleId: 'client-requests',
    actionType: 'read',
    allowedRoles: ['Admin', 'Account Manager', 'Developer', 'Ads Manager', 'Client'],
    inputSchema: {
      type: 'object',
      properties: {
        clientId: { type: 'string' },
        status: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const requests = (await store.listCollection('requests')) as ClientRequest[];
      const filtered = requests.filter((r) => {
        if ((r as any).archivedAt) return false;
        if (actor.role === 'Client') {
          if (r.clientId !== actor.clientId || (r as any).visibleToClient === false) return false;
        }
        if (args.clientId && r.clientId !== args.clientId) return false;
        if (args.status && r.status !== args.status) return false;
        return true;
      });
      const cleaned = actor.role === 'Client' ? stripForbiddenClientPortalFields(filtered) : filtered;
      return paginateList(cleaned, args.limit, args.offset);
    },
  },
  {
    name: 'create_request',
    title: 'Create Client Request',
    description: 'Creates a client request or action item.',
    moduleId: 'client-requests',
    actionType: 'write',
    allowedRoles: STUDIO_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        clientId: { type: 'string', minLength: 1 },
        type: { type: 'string', minLength: 1 },
        title: { type: 'string', minLength: 1 },
        description: { type: 'string' },
        dueDate: { type: 'string' },
        assignedToClient: { type: 'boolean' },
        visibleToClient: { type: 'boolean' },
      },
      required: ['clientId', 'type', 'title'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const clients = (await store.listCollection('clients')) as Client[];
      const client = clients.find((c) => c.id === args.clientId);
      if (!client) throw new Error(`Client "${args.clientId}" not found.`);
      const reqItem: ClientRequest = {
        id: makeId('req'),
        clientId: client.id,
        type: args.type,
        title: args.title,
        description: args.description || '',
        deadline: args.dueDate || todayIsoDate(),
        status: 'Pending',
        assignedToClient: args.assignedToClient !== false,
        createdBy: actor.displayName,
        createdAt: todayIsoDate(),
        reminderSchedule: [],
        comments: [],
      };
      if (args.visibleToClient !== undefined) {
        (reqItem as any).visibleToClient = args.visibleToClient;
      }
      await store.upsertRecord('requests', reqItem);
      return reqItem;
    },
  },
  {
    name: 'submit_client_request_response',
    title: 'Submit Client Request Response',
    description: 'Allows a Client (own requests only) or staff member to submit a response and mark request Submitted.',
    moduleId: 'client-requests',
    actionType: 'write',
    allowedRoles: ['Admin', 'Account Manager', 'Developer', 'Client'],
    inputSchema: {
      type: 'object',
      properties: {
        requestId: { type: 'string', minLength: 1 },
        responseText: { type: 'string', minLength: 1 },
      },
      required: ['requestId', 'responseText'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const requests = (await store.listCollection('requests')) as ClientRequest[];
      const reqItem = requests.find((r) => r.id === args.requestId);
      if (!reqItem) throw new Error(`Request "${args.requestId}" not found.`);
      assertClientScope(actor, reqItem.clientId);
      const updated: ClientRequest = {
        ...reqItem,
        status: 'Submitted',
        submittedContent: args.responseText,
        submittedAt: new Date().toISOString(),
        comments: [
          ...(reqItem.comments || []),
          {
            id: makeId('cmt'),
            authorName: actor.displayName,
            authorRole: actor.role === 'Client' ? 'client' : 'admin',
            text: args.responseText,
            createdAt: new Date().toISOString(),
          },
        ],
      };
      await store.upsertRecord('requests', updated);
      return actor.role === 'Client' ? stripForbiddenClientPortalFields(updated) : updated;
    },
  },
  {
    name: 'list_files',
    title: 'List Client Files',
    description: 'Lists client file metadata records scoped to caller permissions.',
    moduleId: 'client-files',
    actionType: 'read',
    allowedRoles: ['Admin', 'Account Manager', 'Developer', 'Ads Manager', 'Client'],
    inputSchema: {
      type: 'object',
      properties: {
        clientId: { type: 'string' },
        folder: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const files = (await store.listCollection('files')) as FileItem[];
      const filtered = files.filter((f) => {
        if (f.archivedAt) return false;
        if (actor.role === 'Client' && (f.clientId !== actor.clientId || (f as any).visibleToClient === false)) return false;
        if (args.clientId && f.clientId !== args.clientId) return false;
        if (args.folder && f.folder !== args.folder) return false;
        return true;
      });
      return paginateList(filtered, args.limit, args.offset);
    },
  },
  {
    name: 'upload_file_metadata',
    title: 'Register Client File Metadata',
    description:
      'Registers a shared file metadata record after enforcing the restricted patient/health filename guard (checkRestrictedFileName).',
    moduleId: 'client-files',
    actionType: 'write',
    allowedRoles: ['Admin', 'Account Manager', 'Developer', 'Client'],
    inputSchema: {
      type: 'object',
      properties: {
        clientId: { type: 'string', minLength: 1 },
        name: { type: 'string', minLength: 1 },
        folder: { type: 'string', enum: ['Client Uploads', 'Deliverables', 'Reports', 'Legal & GDPR'] },
        sizeLabel: { type: 'string' },
        visibleToClient: { type: 'boolean' },
      },
      required: ['clientId', 'name'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      assertClientScope(actor, args.clientId);
      const guard = checkRestrictedFileName(args.name);
      if (guard.isBlocked) {
        throw new Error(
          `Blocked filename "${args.name}": contains restricted health/patient pattern "${guard.matchedPattern}".`
        );
      }
      const parsedSize = parseFileSizeLabel(args.sizeLabel);
      const file: FileItem = {
        id: makeId('file'),
        clientId: args.clientId,
        name: args.name,
        folder: (args.folder || 'Deliverables') as any,
        sizeBytes: parsedSize.bytes,
        mime: 'application/octet-stream',
        direction: actor.role === 'Client' ? 'From client' : 'From us',
        uploadedBy: actor.displayName,
        uploadedAt: todayIsoDate(),
        storageRef: `local://files/${args.clientId}/${encodeURIComponent(args.name)}`,
      };
      (file as any).sizeLabel = parsedSize.label;
      (file as any).visibleToClient = actor.role === 'Client' ? true : args.visibleToClient !== false;
      await store.upsertRecord('files', file);
      return file;
    },
  },
  {
    name: 'list_meetings',
    title: 'List Client Meetings',
    description: 'Lists client strategy and kickoff meetings.',
    moduleId: 'meetings',
    actionType: 'read',
    allowedRoles: ['Admin', 'Account Manager', 'Developer', 'Ads Manager', 'Client'],
    inputSchema: {
      type: 'object',
      properties: {
        clientId: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const meetings = (await store.listCollection('meetings')) as Meeting[];
      const filtered = meetings.filter((m) => {
        if ((m as any).archivedAt) return false;
        if (actor.role === 'Client' && m.clientId !== actor.clientId) return false;
        if (args.clientId && m.clientId !== args.clientId) return false;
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
    name: 'create_meeting',
    title: 'Schedule Client Meeting',
    description: 'Creates a client meeting record with agenda and notes.',
    moduleId: 'meetings',
    actionType: 'write',
    allowedRoles: STUDIO_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        clientId: { type: 'string', minLength: 1 },
        title: { type: 'string', minLength: 1 },
        date: { type: 'string', minLength: 1 },
        type: { type: 'string', enum: ['Kickoff', 'Review', 'Check-in', 'Strategy'] },
        agenda: { type: 'string' },
      },
      required: ['clientId', 'title', 'date'],
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const meeting = {
        id: makeId('mtg'),
        clientId: args.clientId,
        title: args.title,
        date: args.date,
        type: args.type || 'Check-in',
        agenda: args.agenda || '',
        status: 'Scheduled',
      };
      await store.upsertRecord('meetings', meeting);
      return meeting;
    },
  },
  {
    name: 'list_tickets',
    title: 'List Support Tickets',
    description: 'Lists support tickets scoped to caller permissions.',
    moduleId: 'tickets',
    actionType: 'read',
    allowedRoles: ['Admin', 'Account Manager', 'Developer', 'Ads Manager', 'Client'],
    inputSchema: {
      type: 'object',
      properties: {
        clientId: { type: 'string' },
        status: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const tickets = (await store.listCollection('tickets')) as Ticket[];
      const filtered = tickets.filter((t) => {
        if ((t as any).archivedAt) return false;
        if (actor.role === 'Client' && t.clientId !== actor.clientId) return false;
        if (args.clientId && t.clientId !== args.clientId) return false;
        if (args.status && t.status !== args.status) return false;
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
    name: 'create_ticket',
    title: 'Create Support Ticket',
    description: 'Creates a client support ticket.',
    moduleId: 'tickets',
    actionType: 'write',
    allowedRoles: ['Admin', 'Account Manager', 'Developer', 'Client'],
    inputSchema: {
      type: 'object',
      properties: {
        clientId: { type: 'string', minLength: 1 },
        title: { type: 'string', minLength: 1 },
        description: { type: 'string' },
        type: { type: 'string', enum: ['Support', 'Change request', 'Bug', 'Complaint'] },
        priority: { type: 'string', enum: ['Low', 'Medium', 'High', 'Urgent'] },
      },
      required: ['clientId', 'title'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      assertClientScope(actor, args.clientId);
      const ticket: Ticket = {
        id: makeId('tkt'),
        clientId: args.clientId,
        title: args.title,
        description: args.description || '',
        type: args.type || 'Support',
        priority: args.priority || 'Medium',
        status: 'Open',
        createdAt: todayIsoDate(),
        comments: [],
      } as any;
      await store.upsertRecord('tickets', ticket);
      return actor.role === 'Client' ? stripForbiddenClientPortalFields(ticket) : ticket;
    },
  },
  {
    name: 'update_ticket',
    title: 'Update Support Ticket',
    description: 'Updates ticket status or priority (internal staff).',
    moduleId: 'tickets',
    actionType: 'write',
    allowedRoles: STUDIO_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        ticketId: { type: 'string', minLength: 1 },
        status: { type: 'string', enum: ['Open', 'In progress', 'Waiting on client', 'Resolved', 'Closed'] },
        priority: { type: 'string', enum: ['Low', 'Medium', 'High', 'Urgent'] },
        assignedTo: { type: 'string' },
      },
      required: ['ticketId'],
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const tickets = (await store.listCollection('tickets')) as Ticket[];
      const existing = tickets.find((t) => t.id === args.ticketId);
      if (!existing) throw new Error(`Ticket "${args.ticketId}" not found.`);
      const updated = {
        ...existing,
        ...(args.status ? { status: args.status } : {}),
        ...(args.priority ? { priority: args.priority } : {}),
        ...(args.assignedTo ? { assignedTo: args.assignedTo } : {}),
      };
      await store.upsertRecord('tickets', updated);
      return updated;
    },
  },
];
