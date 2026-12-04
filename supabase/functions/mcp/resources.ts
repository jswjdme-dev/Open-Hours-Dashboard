import type { McpActor, McpBackendStore } from './types.ts';
import {
  PermissionError,
  canSeeFinance,
  listVisibleModulesForActor,
  redactClientForActor,
  redactPartnerForActor,
  stripForbiddenClientPortalFields,
} from './permissions.ts';
import { computeWorkspaceOverview } from './domainAnalytics.ts';

export interface McpResourceDescriptor {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
}

export interface McpResourceTemplateDescriptor {
  uriTemplate: string;
  name: string;
  description: string;
  mimeType: string;
}

export function listResourcesForActor(actor: McpActor): McpResourceDescriptor[] {
  const resources: McpResourceDescriptor[] = [
    {
      uri: 'openhours://modules/catalog',
      name: 'Authorized Modules Catalog',
      description: 'Dashboard modules and access levels permitted for the authenticated user.',
      mimeType: 'application/json',
    },
    {
      uri: 'openhours://permissions/matrix',
      name: 'Resolved Role & Permissions Matrix',
      description: 'Effective role, client/partner scoping, finance/studio capabilities, and redaction policy.',
      mimeType: 'application/json',
    },
  ];

  if (actor.role !== 'Client' && actor.role !== 'Partner') {
    resources.push({
      uri: 'openhours://workspace/summary',
      name: 'Live Workspace Overview',
      description: 'Current counts across leads, clients, delivery, tasks, tickets, and authorized revenue.',
      mimeType: 'application/json',
    });
  }

  if (canSeeFinance(actor)) {
    resources.push({
      uri: 'openhours://settings/packages',
      name: 'Service Packages Pricing Configuration',
      description: 'Configured Regular, Advanced, and Premium package pricing and features.',
      mimeType: 'application/json',
    });
  }

  if (actor.role === 'Admin' || actor.role === 'Account Manager' || actor.role === 'Client') {
    resources.push({
      uri: 'openhours://settings/referral',
      name: 'Referral Programme Configuration',
      description: 'Referral programme tiers and reward defaults.',
      mimeType: 'application/json',
    });
  }

  return resources;
}

export function listResourceTemplatesForActor(actor: McpActor): McpResourceTemplateDescriptor[] {
  const templates: McpResourceTemplateDescriptor[] = [];

  if (actor.role !== 'Partner') {
    templates.push({
      uriTemplate: 'openhours://clients/{clientId}',
      name: 'Client Workspace Summary',
      description: 'Scoped client overview, delivery project, and portal status for a given clientId.',
      mimeType: 'application/json',
    });
  }

  if (actor.role !== 'Client' && actor.role !== 'Partner') {
    templates.push({
      uriTemplate: 'openhours://leads/{leadId}',
      name: 'Lead Record & Activities',
      description: 'Full lead profile, scoring breakdown, outreach channels, and timeline.',
      mimeType: 'application/json',
    });
  }

  return templates;
}

export async function readResourceForActor(
  uri: string,
  actor: McpActor,
  store: McpBackendStore
): Promise<{ contents: Array<{ uri: string; mimeType: string; text: string }> }> {
  const wrapJson = (data: any) => ({
    contents: [
      {
        uri,
        mimeType: 'application/json',
        text: JSON.stringify(data, null, 2),
      },
    ],
  });

  if (uri === 'openhours://modules/catalog') {
    return wrapJson({
      actorRole: actor.role,
      modules: listVisibleModulesForActor(actor),
    });
  }

  if (uri === 'openhours://permissions/matrix') {
    return wrapJson({
      userId: actor.userId,
      email: actor.email,
      displayName: actor.displayName,
      role: actor.role,
      clientId: actor.clientId || null,
      partnerId: actor.partnerId || null,
      canSeeFinance: canSeeFinance(actor),
      permissions: actor.permissions || null,
      scopes: actor.scopes,
    });
  }

  if (uri === 'openhours://workspace/summary') {
    if (actor.role === 'Client' || actor.role === 'Partner') {
      throw new PermissionError('Clients and Partners cannot read global workspace summary.');
    }
    const overview = await computeWorkspaceOverview(store, actor);
    return wrapJson(overview);
  }

  if (uri === 'openhours://settings/packages') {
    if (!canSeeFinance(actor)) {
      throw new PermissionError(`Role "${actor.role}" is blocked from reading package pricing.`);
    }
    const pkgs = await store.getSetting('packages_settings');
    return wrapJson(pkgs || {});
  }

  if (uri === 'openhours://settings/referral') {
    if (actor.role === 'Developer' || actor.role === 'Ads Manager' || actor.role === 'Partner') {
      throw new PermissionError(`Role "${actor.role}" cannot read referral programme configuration.`);
    }
    const refCfg = await store.getSetting('referral_programme_config');
    return wrapJson(refCfg || {});
  }

  const clientMatch = uri.match(/^openhours:\/\/clients\/([^/]+)$/);
  if (clientMatch) {
    const requestedClientId = decodeURIComponent(clientMatch[1]);
    if (actor.role === 'Partner') {
      const clients = await store.listCollection('clients');
      const client = clients.find(
        (c: any) => c.id === requestedClientId && c.sourcePartnerId === actor.partnerId
      );
      if (!client) throw new PermissionError('Client not found or outside your partner scope.');
      return wrapJson({ client: redactClientForActor(client, actor) });
    }
    if (actor.role === 'Client' && actor.clientId !== requestedClientId) {
      throw new PermissionError('Client accounts may only read their own business resource.');
    }

    const [clients, projects, portals] = await Promise.all([
      store.listCollection('clients'),
      store.listCollection('projects'),
      store.listCollection('portals'),
    ]);
    const client = clients.find((c: any) => c.id === requestedClientId);
    if (!client) throw new Error(`Client "${requestedClientId}" not found.`);
    const project = projects.find((p: any) => p.clientId === requestedClientId) || null;
    const portal = portals.find((pt: any) => pt.clientId === requestedClientId) || null;

    const payload = {
      client: redactClientForActor(client, actor),
      project,
      portal,
    };
    return wrapJson(actor.role === 'Client' ? stripForbiddenClientPortalFields(payload) : payload);
  }

  const leadMatch = uri.match(/^openhours:\/\/leads\/([^/]+)$/);
  if (leadMatch) {
    if (actor.role === 'Client' || actor.role === 'Partner') {
      throw new PermissionError('Lead resources are restricted to internal staff.');
    }
    const leadId = decodeURIComponent(leadMatch[1]);
    const [leads, activities] = await Promise.all([
      store.listCollection('leads'),
      store.listCollection('leadActivities'),
    ]);
    const lead = leads.find((l: any) => l.id === leadId);
    if (!lead) throw new Error(`Lead "${leadId}" not found.`);
    return wrapJson({
      lead,
      activities: activities.filter((a: any) => a.leadId === leadId),
    });
  }

  // Optional partner resource alias
  const partnerMatch = uri.match(/^openhours:\/\/partners\/([^/]+)$/);
  if (partnerMatch) {
    const partnerId = decodeURIComponent(partnerMatch[1]);
    if (actor.role === 'Client' || actor.role === 'Developer' || actor.role === 'Ads Manager') {
      throw new PermissionError('Partner resources are not permitted for your role.');
    }
    if (actor.role === 'Partner' && actor.partnerId !== partnerId) {
      throw new PermissionError('Partner accounts may only inspect their own partner record.');
    }
    const partners = await store.listCollection('partners');
    const partner = partners.find((p: any) => p.id === partnerId);
    if (!partner) throw new Error(`Partner "${partnerId}" not found.`);
    return wrapJson({ partner: redactPartnerForActor(partner, actor) });
  }

  throw new Error(`Resource not found: ${uri}`);
}
