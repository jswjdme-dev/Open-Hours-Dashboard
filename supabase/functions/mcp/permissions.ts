import type { Role } from '../../../src/types/index.ts';
import type { McpActor, McpToolDefinition } from './types.ts';

export function normalizeMcpRole(rawRole: string | null | undefined): Role {
  if (!rawRole) return 'Account Manager';
  const normalized = rawRole.trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (normalized === 'founder' || normalized === 'admin') return 'Admin';
  if (normalized === 'accountmanager') return 'Account Manager';
  if (normalized === 'developer') return 'Developer';
  if (normalized === 'adsmanager') return 'Ads Manager';
  if (normalized === 'client') return 'Client';
  if (normalized === 'partner') return 'Partner';
  return 'Account Manager';
}

export function canSeeFinance(actor: McpActor): boolean {
  if (!actor.isActive) return false;
  if (actor.role === 'Developer' || actor.role === 'Ads Manager' || actor.role === 'Client' || actor.role === 'Partner') {
    return false;
  }
  if (actor.role === 'Admin') return true;
  if (actor.permissions && actor.permissions.canSeeRevenuePayments === false) {
    return false;
  }
  return actor.role === 'Account Manager';
}

export function canSeeCostRates(actor: McpActor): boolean {
  if (!actor.isActive) return false;
  if (actor.role === 'Admin') return true;
  if (actor.role === 'Developer' || actor.role === 'Ads Manager' || actor.role === 'Client' || actor.role === 'Partner') {
    return false;
  }
  return Boolean(actor.permissions?.canSeeCostRates);
}

export function canSeeStudio(actor: McpActor): boolean {
  if (!actor.isActive) return false;
  return actor.role === 'Admin' || actor.role === 'Account Manager' || actor.role === 'Developer';
}

export function canExportData(actor: McpActor): boolean {
  if (!actor.isActive) return false;
  if (actor.role === 'Admin') return true;
  if (actor.role === 'Client' || actor.role === 'Partner') return false;
  return Boolean(actor.permissions?.canExportData);
}

export function assertToolAuthorized(actor: McpActor, tool: McpToolDefinition): void {
  if (!actor.isActive) {
    throw new PermissionError('Account is inactive or deactivated.');
  }

  if (!tool.allowedRoles.includes(actor.role)) {
    throw new PermissionError(`Role "${actor.role}" is not permitted to invoke tool "${tool.name}".`);
  }

  if (tool.requiresAdmin && actor.role !== 'Admin') {
    throw new PermissionError(`Admin privileges are required to invoke tool "${tool.name}".`);
  }

  if (tool.requiresFinanceAccess && !canSeeFinance(actor)) {
    throw new PermissionError(
      `Access denied: financial data and pricing settings are blocked for role "${actor.role}".`
    );
  }

  if (tool.requiresStudioAccess && !canSeeStudio(actor) && actor.role !== 'Client') {
    throw new PermissionError(`Website Studio access is not permitted for role "${actor.role}".`);
  }

  // Respect granular navigationAccess overrides for non-Admin internal roles
  if (actor.role !== 'Admin' && actor.permissions?.navigationAccess) {
    const navLevel = actor.permissions.navigationAccess[tool.moduleId];
    if (navLevel === 'none') {
      throw new PermissionError(`Module "${tool.moduleId}" access is disabled in member permissions.`);
    }
    if (navLevel === 'view' && (tool.actionType === 'write' || tool.actionType === 'prepare' || tool.actionType === 'confirm')) {
      throw new PermissionError(`Module "${tool.moduleId}" is read-only for your account.`);
    }
  }
}

export class PermissionError extends Error {
  statusCode = 403;
  constructor(message: string) {
    super(message);
    this.name = 'PermissionError';
  }
}

/**
 * Strips restricted fields from TeamMemberProfile for roles without cost-rate access.
 */
export function redactTeamMemberForActor(member: any, actor: McpActor): any {
  if (!member) return member;
  if (canSeeCostRates(actor)) return { ...member };
  const copy = { ...member };
  delete copy.costRatePerHour;
  delete copy.costCurrency;
  return copy;
}

/**
 * Redacts financial/contact details on Clients based on actor role & permissions.
 */
export function redactClientForActor(client: any, actor: McpActor): any {
  if (!client) return client;
  if (actor.role === 'Admin') return { ...client };

  if (actor.role === 'Client') {
    const clean: Record<string, any> = {
      id: client.id,
      businessName: client.businessName,
      clinicName: client.clinicName,
      specialty: client.specialty,
      niche: client.niche,
      country: client.country,
      city: client.city,
      ownerName: client.ownerName,
      package: client.package,
      status: client.status,
      startDate: client.startDate,
      liveReportUrl: client.liveReportUrl,
      liveReportLabel: client.liveReportLabel,
      googleReviewLink: client.googleReviewLink,
      securityBasics: client.securityBasics,
      referralCode: client.referralCode,
      receivedFreeMonthsFromReferral: client.receivedFreeMonthsFromReferral,
      showPlanPriceInPortal: client.showPlanPriceInPortal,
    };
    if (client.showPlanPriceInPortal === true) {
      clean.monthlyFeeEUR = client.monthlyFeeEUR;
    }
    return clean;
  }

  if (actor.role === 'Partner') {
    return {
      id: client.id,
      businessName: client.businessName,
      specialty: client.specialty,
      country: client.country,
      city: client.city,
      status: client.status,
      sourcePartnerId: client.sourcePartnerId,
      partnerOutcome: client.partnerOutcome,
    };
  }

  const copy = { ...client };
  if (!canSeeFinance(actor)) {
    delete copy.monthlyFeeEUR;
    delete copy.setupFeeEUR;
    delete copy.monthlyRetainer;
    delete copy.claimedPrice;
  }
  if (actor.permissions?.canSeeClientContactDetails === false) {
    delete copy.email;
    delete copy.phone;
    delete copy.portalUserEmail;
  }
  return copy;
}

/**
 * Redacts partner records when accessed by a Partner (own record only, no internal notes/margins)
 * or restricted internal roles.
 */
export function redactPartnerForActor(partner: any, actor: McpActor): any {
  if (!partner) return partner;
  if (actor.role === 'Partner') {
    return {
      id: partner.id,
      name: partner.name,
      organisation: partner.organisation,
      type: partner.type,
      country: partner.country,
      city: partner.city,
      stage: partner.stage,
      referralTerms: partner.referralTerms,
      dealTerms: partner.dealTerms,
      referralsCount: partner.referralsCount,
      feesOwed: partner.feesOwed,
      feesPaid: partner.feesPaid,
      portalType: partner.portalType,
      portalBranding: partner.portalBranding,
      clientVisibility: partner.clientVisibility,
      poweredByOpenHours: partner.poweredByOpenHours,
      allowDemoRevealSharing: partner.allowDemoRevealSharing,
    };
  }
  const copy = { ...partner };
  if (!canSeeFinance(actor)) {
    delete copy.feesOwed;
    delete copy.feesPaid;
    delete copy.referralTerms;
    delete copy.dealTerms;
    delete copy.dealHistory;
  }
  return copy;
}

const FORBIDDEN_CLIENT_PORTAL_KEYS = new Set([
  'healthScore',
  'internalNotes',
  'leadId',
  'leadScore',
  'leadScoring',
  'costRatePerHour',
  'costCurrency',
  'margin',
  'margins',
  'teamHours',
  'loggedHours',
  'durationMinutes',
]);

/**
 * Recursively strips forbidden internal keys from any payload returned to a Client actor.
 */
export function stripForbiddenClientPortalFields<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripForbiddenClientPortalFields(item)) as unknown as T;
  }
  const out: Record<string, any> = {};
  for (const [key, val] of Object.entries(value as Record<string, any>)) {
    if (FORBIDDEN_CLIENT_PORTAL_KEYS.has(key)) continue;
    out[key] = stripForbiddenClientPortalFields(val);
  }
  return out as T;
}

export function listVisibleModulesForActor(actor: McpActor): Array<{
  id: string;
  label: string;
  access: 'edit' | 'view' | 'scoped';
  notes?: string;
}> {
  if (actor.role === 'Client') {
    return [
      { id: 'client-portal', label: 'Client Portal (Own Business)', access: 'scoped' },
      { id: 'client-reports', label: 'Published Reports', access: 'view' },
      { id: 'client-requests', label: 'Action Items & Requests', access: 'scoped' },
      { id: 'client-files', label: 'Shared Files', access: 'scoped' },
      { id: 'tickets', label: 'Support Tickets', access: 'scoped' },
    ];
  }
  if (actor.role === 'Partner') {
    return [
      { id: 'partnerships', label: 'Partner Portal (Own Account)', access: 'scoped' },
    ];
  }

  const modules: Array<{ id: string; label: string; access: 'edit' | 'view' | 'scoped'; notes?: string }> = [
    { id: 'overview', label: 'Overview', access: 'view' },
    { id: 'reports-growth', label: 'Growth Reports & Funnel', access: 'view' },
    { id: 'leads', label: 'Sales — Leads', access: actor.role === 'Developer' ? 'view' : 'edit' },
    { id: 'pipeline', label: 'Sales — Pipeline', access: actor.role === 'Admin' || actor.role === 'Account Manager' ? 'edit' : 'view' },
    { id: 'tasks', label: 'Tasks & Reminders', access: 'edit' },
    { id: 'channel-settings', label: 'Channel & Sequence Settings', access: actor.role === 'Admin' || actor.role === 'Account Manager' ? 'edit' : 'view' },
    { id: 'outreach', label: 'Outreach Templates & Logs', access: actor.role === 'Developer' ? 'view' : 'edit', notes: 'Logs outreach records only; does not send external email automatically.' },
    { id: 'suppression', label: 'Suppression List', access: actor.role === 'Admin' || actor.role === 'Account Manager' ? 'edit' : 'view' },
    { id: 'partnerships', label: 'Partnerships & Proposals', access: actor.role === 'Admin' || actor.role === 'Account Manager' ? 'edit' : 'none' as any },
    { id: 'intelligence', label: 'Intelligence & Analytics', access: 'view' },
    { id: 'clients', label: 'Clients & Applications', access: actor.role === 'Admin' || actor.role === 'Account Manager' ? 'edit' : 'view' },
    { id: 'delivery', label: 'Delivery, Requests, Files, Meetings & Tickets', access: actor.role === 'Ads Manager' ? 'view' : 'edit' },
    { id: 'client-reports', label: 'Monthly Reports, Weekly Snapshots & Suggestions', access: actor.role === 'Admin' || actor.role === 'Account Manager' ? 'edit' : 'view' },
    { id: 'client-portal', label: 'Client Portal Admin & Referrals', access: actor.role === 'Admin' || actor.role === 'Account Manager' ? 'edit' : 'none' as any },
    { id: 'website-studio', label: 'Website Studio (Projects, Templates, Campaigns)', access: canSeeStudio(actor) ? 'edit' : 'none' as any },
    { id: 'business', label: 'Business / Finance (Payments, Invoices, MRR, Packages)', access: canSeeFinance(actor) ? 'edit' : 'none' as any },
    { id: 'team', label: 'Team, Sub-Teams, Time Tracker & Performance', access: actor.role === 'Admin' ? 'edit' : 'scoped' },
    { id: 'settings', label: 'Governance, Audit, Consistency, Backup & Sync', access: actor.role === 'Admin' ? 'edit' : 'view' },
  ];

  return modules.filter((m) => m.access !== ('none' as any));
}
