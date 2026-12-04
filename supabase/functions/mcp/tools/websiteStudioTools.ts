import type { DemoPin, WebsiteProject, WebsiteTemplate } from '../../../../src/types/index.ts';
import {
  DEFAULT_ALLOWED_PREVIEW_DOMAINS,
  validateChangelog,
  validateCommitSha,
  validatePreviewUrl,
} from '../../../../src/lib/customWebsiteValidation.ts';
import { validateReactTemplateManifest } from '../../../../src/lib/reactTemplateManifest.ts';
import { CAMPAIGN_MAX_LEADS } from '../../../../src/lib/websiteCampaign.ts';
import type { McpToolDefinition } from '../types.ts';
import { STUDIO_ROLES, makeId, paginateList, todayIsoDate } from './common.ts';
import { PermissionError, stripForbiddenClientPortalFields } from '../permissions.ts';

export const websiteStudioTools: McpToolDefinition[] = [
  {
    name: 'list_website_templates',
    title: 'List Website Templates',
    description: 'Lists HTML and React website templates in Website Studio.',
    moduleId: 'studio-templates',
    actionType: 'read',
    requiresStudioAccess: true,
    allowedRoles: STUDIO_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        templateType: { type: 'string', enum: ['html', 'react'] },
        includeArchived: { type: 'boolean' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const list = (await store.listCollection('websiteTemplates')) as WebsiteTemplate[];
      const filtered = list.filter((t) => {
        if (!args.includeArchived && t.archivedAt) return false;
        if (args.templateType && (t.templateType || 'html') !== args.templateType) return false;
        return true;
      });
      return paginateList(filtered, args.limit, args.offset);
    },
  },
  {
    name: 'save_website_template',
    title: 'Save Website Template',
    description: 'Creates or updates a Website Studio HTML or React template (validates React manifest if React template).',
    moduleId: 'studio-templates',
    actionType: 'write',
    requiresStudioAccess: true,
    allowedRoles: STUDIO_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        name: { type: 'string', minLength: 1 },
        specialty: { type: 'string' },
        templateType: { type: 'string', enum: ['html', 'react'] },
        templateKey: { type: 'string' },
        html: { type: 'string' },
        reactPreviewUrl: { type: 'string' },
        manifest: { type: 'object' },
      },
      required: ['name'],
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      if (args.templateType === 'react' && args.manifest) {
        const res = validateReactTemplateManifest(args.manifest);
        if (!res.valid) {
          throw new Error(`Invalid React template manifest: ${res.errors.join('; ')}`);
        }
      }
      const tpl = {
        id: args.id || makeId('wtpl'),
        name: args.name,
        specialty: args.specialty || 'Other',
        templateType: args.templateType || 'html',
        templateKey: args.templateKey || args.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        html: args.html || '',
        reactPreviewUrl: args.reactPreviewUrl,
        reactManifest: args.manifest,
        updatedAt: new Date().toISOString(),
      };
      await store.upsertRecord('websiteTemplates', tpl);
      return tpl;
    },
  },
  {
    name: 'list_template_sources',
    title: 'List GitHub Template Sources',
    description: 'Lists configured GitHub repository template sources in Website Studio.',
    moduleId: 'studio-templates',
    actionType: 'read',
    requiresStudioAccess: true,
    allowedRoles: STUDIO_ROLES,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async (_args, { store }) => {
      const list = await store.listCollection('templateSources');
      return list.filter((s: any) => !s.archivedAt);
    },
  },
  {
    name: 'list_website_projects',
    title: 'List Website Studio Projects',
    description: 'Lists Website Studio projects (HTML, React config-driven, or Custom coded). Client only sees own shared projects.',
    moduleId: 'studio-projects',
    actionType: 'read',
    requiresStudioAccess: true,
    allowedRoles: ['Admin', 'Account Manager', 'Developer', 'Client'],
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['html', 'react', 'custom'] },
        clientId: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const projects = (await store.listCollection('websiteProjects')) as WebsiteProject[];
      const filtered = projects.filter((p) => {
        if (p.deletedAt) return false;
        if (actor.role === 'Client') {
          if (p.clientId !== actor.clientId || p.status === 'Draft') return false;
        }
        if (args.mode && (p.mode || 'html') !== args.mode) return false;
        if (args.clientId && p.clientId !== args.clientId) return false;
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
    name: 'save_website_project',
    title: 'Create or Update Website Project',
    description: 'Creates or updates a Website Studio project.',
    moduleId: 'studio-projects',
    actionType: 'write',
    requiresStudioAccess: true,
    allowedRoles: STUDIO_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        title: { type: 'string', minLength: 1 },
        mode: { type: 'string', enum: ['html', 'react', 'custom'] },
        clientId: { type: 'string' },
        leadId: { type: 'string' },
        templateId: { type: 'string' },
        templateKey: { type: 'string' },
        reactConfig: { type: 'object' },
      },
      required: ['title'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const proj = {
        id: args.id || makeId('wproj'),
        title: args.title,
        mode: args.mode || 'html',
        status: 'Draft',
        clientId: args.clientId,
        leadId: args.leadId,
        templateId: args.templateId,
        templateKey: args.templateKey,
        reactConfig: args.reactConfig,
        createdAt: todayIsoDate(),
        updatedAt: new Date().toISOString(),
        createdBy: actor.displayName,
      };
      await store.upsertRecord('websiteProjects', proj);
      return proj;
    },
  },
  {
    name: 'update_website_project_custom_setup',
    title: 'Update Custom Coded Website Setup',
    description: 'Updates custom preview URL/repo/branch after running validatePreviewUrl allowlist checks.',
    moduleId: 'studio-projects',
    actionType: 'write',
    requiresStudioAccess: true,
    allowedRoles: STUDIO_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', minLength: 1 },
        previewUrl: { type: 'string', minLength: 1 },
        repoUrl: { type: 'string' },
        branch: { type: 'string' },
        confirmUntrustedDomain: { type: 'boolean' },
      },
      required: ['projectId', 'previewUrl'],
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const settings = await store.getSetting('website_studio_settings');
      const allowedDomains = settings?.allowedPreviewDomains || DEFAULT_ALLOWED_PREVIEW_DOMAINS;
      const check = validatePreviewUrl(args.previewUrl, allowedDomains);
      if (!check.valid) {
        throw new Error(check.error || 'Invalid preview URL.');
      }
      if (!check.isAllowedDomain && !args.confirmUntrustedDomain) {
        throw new Error(check.domainWarning || 'Preview URL host is outside allowed preview domains.');
      }
      const projects = (await store.listCollection('websiteProjects')) as any[];
      const proj = projects.find((p) => p.id === args.projectId);
      if (!proj) throw new Error(`Website project "${args.projectId}" not found.`);
      const updated = {
        ...proj,
        mode: 'custom',
        customSetup: {
          ...(proj.customSetup || {}),
          previewUrl: args.previewUrl,
          repoUrl: args.repoUrl,
          branch: args.branch || 'main',
        },
        updatedAt: new Date().toISOString(),
      };
      await store.upsertRecord('websiteProjects', updated);
      return updated;
    },
  },
  {
    name: 'list_custom_versions',
    title: 'List Custom Website Versions',
    description: 'Lists version history for custom coded website projects (Client never sees Draft versions).',
    moduleId: 'studio-projects',
    actionType: 'read',
    requiresStudioAccess: true,
    allowedRoles: ['Admin', 'Account Manager', 'Developer', 'Client'],
    inputSchema: {
      type: 'object',
      properties: { projectId: { type: 'string', minLength: 1 } },
      required: ['projectId'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const [projects, versions] = await Promise.all([
        store.listCollection('websiteProjects') as Promise<any[]>,
        store.listCollection('customVersions') as Promise<any[]>,
      ]);
      const proj = projects.find((p) => p.id === args.projectId);
      if (!proj) throw new Error(`Website project "${args.projectId}" not found.`);
      if (actor.role === 'Client' && proj.clientId !== actor.clientId) {
        throw new PermissionError('You may only inspect custom versions for your own business project.');
      }
      return versions.filter(
        (v) => v.projectId === args.projectId && (actor.role !== 'Client' || v.status !== 'Draft')
      );
    },
  },
  {
    name: 'save_custom_version',
    title: 'Save Custom Website Version',
    description: 'Saves a custom version after validating previewUrl, changelog, and optional commitSha.',
    moduleId: 'studio-projects',
    actionType: 'write',
    requiresStudioAccess: true,
    allowedRoles: STUDIO_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', minLength: 1 },
        versionLabel: { type: 'string', minLength: 1 },
        previewUrl: { type: 'string', minLength: 1 },
        changelog: { type: 'array', minItems: 1, maxItems: 10, items: { type: 'string', minLength: 1 } },
        commitSha: { type: 'string' },
        confirmUntrustedDomain: { type: 'boolean' },
      },
      required: ['projectId', 'versionLabel', 'previewUrl', 'changelog'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const settings = await store.getSetting('website_studio_settings');
      const allowedDomains = settings?.allowedPreviewDomains || DEFAULT_ALLOWED_PREVIEW_DOMAINS;
      const urlCheck = validatePreviewUrl(args.previewUrl, allowedDomains);
      if (!urlCheck.valid) throw new Error(urlCheck.error || 'Invalid previewUrl');
      if (!urlCheck.isAllowedDomain && !args.confirmUntrustedDomain) {
        throw new Error(urlCheck.domainWarning || 'Preview URL domain is outside allowed domains.');
      }
      const bullets = Array.isArray(args.changelog) ? args.changelog : [String(args.changelog)];
      const logCheck = validateChangelog(bullets);
      if (!logCheck.valid) throw new Error(logCheck.error || 'Invalid changelog');
      if (args.commitSha) {
        const shaCheck = validateCommitSha(args.commitSha);
        if (!shaCheck.valid) throw new Error(shaCheck.error || 'Invalid commitSha');
      }
      const ver = {
        id: makeId('cver'),
        projectId: args.projectId,
        versionLabel: args.versionLabel,
        previewUrl: args.previewUrl,
        changelog: logCheck.cleanBullets,
        commitSha: args.commitSha,
        status: 'Draft',
        createdAt: new Date().toISOString(),
        createdBy: actor.displayName,
      };
      await store.upsertRecord('customVersions', ver);
      return ver;
    },
  },
  {
    name: 'list_demo_pins',
    title: 'List Website Review Pins',
    description: 'Lists spatial review pins attached to a Website Studio project.',
    moduleId: 'studio-projects',
    actionType: 'read',
    requiresStudioAccess: true,
    allowedRoles: ['Admin', 'Account Manager', 'Developer', 'Client'],
    inputSchema: {
      type: 'object',
      properties: { projectId: { type: 'string', minLength: 1 } },
      required: ['projectId'],
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      const pins = (await store.listCollection('demoPins')) as DemoPin[];
      return pins.filter((p) => p.projectId === args.projectId);
    },
  },
  {
    name: 'create_tasks_from_open_pins',
    title: 'Convert Open Website Pins to Delivery Tasks',
    description: 'Idempotently converts open review pins on a Website Studio project into Delivery tasks.',
    moduleId: 'studio-projects',
    actionType: 'write',
    requiresStudioAccess: true,
    allowedRoles: STUDIO_ROLES,
    inputSchema: {
      type: 'object',
      properties: { projectId: { type: 'string', minLength: 1 } },
      required: ['projectId'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store }) => {
      const [webProjects, deliveryProjects, pins] = await Promise.all([
        store.listCollection('websiteProjects') as Promise<any[]>,
        store.listCollection('projects') as Promise<any[]>,
        store.listCollection('demoPins') as Promise<any[]>,
      ]);
      const wp = webProjects.find((p) => p.id === args.projectId);
      if (!wp || !wp.clientId) throw new Error('Website project must be linked to a clientId.');
      const dp = deliveryProjects.find((p) => p.clientId === wp.clientId);
      if (!dp) throw new Error(`Delivery project for client "${wp.clientId}" not found.`);

      const openPins = pins.filter((p) => p.projectId === args.projectId && p.status === 'Open' && !p.convertedTaskId);
      let createdCount = 0;
      const targetStage = dp.stages[0];
      if (!targetStage) return { createdCount: 0 };

      for (const pin of openPins) {
        const taskId = makeId('pintask');
        targetStage.checklist = targetStage.checklist || [];
        targetStage.checklist.push({
          id: taskId,
          title: `Website review pin: ${pin.comment || pin.label || pin.id}`,
          done: false,
          required: false,
          priority: 'Medium',
          assignedBy: actor.displayName,
          assignedAt: todayIsoDate(),
          clientId: wp.clientId,
        });
        await store.upsertRecord('demoPins', { ...pin, convertedTaskId: taskId });
        createdCount += 1;
      }

      if (createdCount > 0) {
        await store.upsertRecord('projects', dp);
      }
      return { projectId: wp.id, createdCount };
    },
  },
  {
    name: 'list_website_campaigns',
    title: 'List Hosted Website Campaigns',
    description: 'Lists bulk hosted preview campaigns and their status.',
    moduleId: 'studio-projects',
    actionType: 'read',
    requiresStudioAccess: true,
    allowedRoles: STUDIO_ROLES,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async (_args, { store }) => {
      if (store.listWebsiteCampaigns) {
        return store.listWebsiteCampaigns();
      }
      return [];
    },
  },
  {
    name: 'create_website_campaign',
    title: 'Create Hosted Website Preview Campaign',
    description: `Creates a hosted preview campaign (enforcing CAMPAIGN_MAX_LEADS=${CAMPAIGN_MAX_LEADS}) via existing create_website_campaign RPC.`,
    moduleId: 'studio-projects',
    actionType: 'write',
    requiresStudioAccess: true,
    allowedRoles: STUDIO_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', minLength: 1 },
        templateKey: { type: 'string', minLength: 1 },
        days: { type: 'integer', minimum: 1, maximum: 90 },
        items: { type: 'array', minItems: 1, maxItems: CAMPAIGN_MAX_LEADS },
      },
      required: ['name', 'templateKey', 'days', 'items'],
      additionalProperties: false,
    },
    handler: async (args, { store }) => {
      if (args.items.length > CAMPAIGN_MAX_LEADS) {
        throw new Error(`Campaign exceeds maximum batch size of ${CAMPAIGN_MAX_LEADS} leads.`);
      }
      if (!store.createWebsiteCampaign) {
        throw new Error('Website campaign RPC is unavailable in this store.');
      }
      return await store.createWebsiteCampaign(args);
    },
  },
  // Two-stage confirmation for publishing/sharing website to client
  {
    name: 'prepare_publish_share_website',
    title: 'Prepare Publish / Share Website to Client',
    description: 'Stage 1 of 2: Validates website project or custom version before publishing/sharing with client.',
    moduleId: 'studio-projects',
    actionType: 'prepare',
    requiresConfirmation: true,
    requiresStudioAccess: true,
    allowedRoles: STUDIO_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', minLength: 1 },
        customVersionId: { type: 'string' },
      },
      required: ['projectId'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      const projects = (await store.listCollection('websiteProjects')) as any[];
      const proj = projects.find((p) => p.id === args.projectId);
      if (!proj) throw new Error(`Website project "${args.projectId}" not found.`);
      return confirmationService.prepare({
        actor,
        confirmToolName: 'confirm_publish_share_website',
        payload: args,
        previewSummary: {
          projectId: proj.id,
          title: proj.title,
          clientId: proj.clientId || null,
          customVersionId: args.customVersionId || null,
        },
      });
    },
  },
  {
    name: 'confirm_publish_share_website',
    title: 'Confirm Publish / Share Website to Client',
    description: 'Stage 2 of 2: Shares Website Studio project or custom version to client portal after confirmation.',
    moduleId: 'studio-projects',
    actionType: 'confirm',
    requiresConfirmation: true,
    requiresStudioAccess: true,
    allowedRoles: STUDIO_ROLES,
    inputSchema: {
      type: 'object',
      properties: {
        confirmationToken: { type: 'string', minLength: 10 },
        projectId: { type: 'string', minLength: 1 },
        customVersionId: { type: 'string' },
      },
      required: ['confirmationToken', 'projectId'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      const { confirmationToken, ...payload } = args;
      const consumed = await confirmationService.consume({
        actor,
        confirmToolName: 'confirm_publish_share_website',
        confirmationToken,
        payload,
      });

      const projects = (await store.listCollection('websiteProjects')) as any[];
      const proj = projects.find((p) => p.id === payload.projectId);
      if (!proj) throw new Error(`Website project "${payload.projectId}" not found.`);

      const updatedProj = {
        ...proj,
        status: 'Shared',
        sharedAt: new Date().toISOString(),
        sharedBy: actor.displayName,
      };
      await store.upsertRecord('websiteProjects', updatedProj);

      if (payload.customVersionId) {
        const versions = (await store.listCollection('customVersions')) as any[];
        const ver = versions.find((v) => v.id === payload.customVersionId);
        if (ver) {
          await store.upsertRecord('customVersions', { ...ver, status: 'Shared' });
        }
      }

      return { confirmationId: consumed.id, project: updatedProj };
    },
  },
  {
    name: 'prepare_delete_website_campaign',
    title: 'Prepare Soft-Delete Website Campaign',
    description: 'Stage 1 of 2: Previews campaign deletion before invoking delete_website_campaign.',
    moduleId: 'studio-projects',
    actionType: 'prepare',
    requiresConfirmation: true,
    requiresStudioAccess: true,
    allowedRoles: ['Admin', 'Account Manager'],
    inputSchema: {
      type: 'object',
      properties: { campaignId: { type: 'string', minLength: 1 } },
      required: ['campaignId'],
      additionalProperties: false,
    },
    handler: async (args, { actor, confirmationService }) =>
      confirmationService.prepare({
        actor,
        confirmToolName: 'confirm_delete_website_campaign',
        payload: args,
        previewSummary: { campaignId: args.campaignId },
      }),
  },
  {
    name: 'confirm_delete_website_campaign',
    title: 'Confirm Soft-Delete Website Campaign',
    description: 'Stage 2 of 2: Soft-deletes website campaign via delete_website_campaign RPC.',
    moduleId: 'studio-projects',
    actionType: 'confirm',
    requiresConfirmation: true,
    requiresStudioAccess: true,
    allowedRoles: ['Admin', 'Account Manager'],
    inputSchema: {
      type: 'object',
      properties: {
        confirmationToken: { type: 'string', minLength: 10 },
        campaignId: { type: 'string', minLength: 1 },
      },
      required: ['confirmationToken', 'campaignId'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      const { confirmationToken, ...payload } = args;
      const consumed = await confirmationService.consume({
        actor,
        confirmToolName: 'confirm_delete_website_campaign',
        confirmationToken,
        payload,
      });
      if (store.deleteWebsiteCampaign) {
        await store.deleteWebsiteCampaign(payload.campaignId, actor.displayName);
      }
      return { confirmationId: consumed.id, deletedCampaignId: payload.campaignId };
    },
  },
  {
    name: 'get_website_studio_settings',
    title: 'Get Website Studio Settings',
    description: 'Reads Website Studio expiry, domain allowlist, and grid card settings.',
    moduleId: 'studio-projects',
    actionType: 'read',
    requiresStudioAccess: true,
    allowedRoles: STUDIO_ROLES,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async (_args, { store }) =>
      (await store.getSetting('website_studio_settings')) || {
        defaultExpiryDays: 14,
        allowedPreviewDomains: DEFAULT_ALLOWED_PREVIEW_DOMAINS,
        cardMinWidthPx: 260,
      },
  },
];
