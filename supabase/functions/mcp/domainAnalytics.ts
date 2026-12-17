import type {
  Client,
  FollowUpTask,
  Invoice,
  Lead,
  Meeting,
  Payment,
  Project,
  Request,
  TeamMemberProfile,
  TeamSettingsConfig,
  Ticket,
  TimeEntry,
} from './_shared/types.ts';
import type { McpActor, McpBackendStore } from './types.ts';
import {
  calculateFunnelBottleneck,
  computeBallInCourt,
  computeClientHealthScore,
  computeMRRFromPayments,
} from './_shared/logic.ts';
import { canSeeCostRates, canSeeFinance } from './permissions.ts';

export async function computeWorkspaceOverview(store: McpBackendStore, actor: McpActor) {
  const [leads, clients, projects, requests, tasks, tickets, applications] = await Promise.all([
    store.listCollection('leads') as Promise<Lead[]>,
    store.listCollection('clients') as Promise<Client[]>,
    store.listCollection('projects') as Promise<Project[]>,
    store.listCollection('requests') as Promise<Request[]>,
    store.listCollection('tasks') as Promise<FollowUpTask[]>,
    store.listCollection('tickets') as Promise<Ticket[]>,
    store.listCollection('applications'),
  ]);

  const activeLeads = leads.filter((l) => !l.archivedAt);
  const activeClients = clients.filter((c) => !c.archivedAt);
  const dueTasks = tasks.filter((t) => t.status === 'Pending');
  const openTickets = tickets.filter((t) => !(t as any).archivedAt && t.status !== 'Resolved');
  const openRequests = requests.filter((r) => !(r as any).archivedAt && r.status !== 'Approved');
  const newApplications = applications.filter((a: any) => a.status === 'New');

  let financeSummary: Record<string, any> | null = null;
  if (canSeeFinance(actor)) {
    const [payments, invoices] = await Promise.all([
      store.listCollection('payments') as Promise<Payment[]>,
      store.listCollection('invoices') as Promise<Invoice[]>,
    ]);
    const { mrrEUR } = computeMRRFromPayments(activeClients, payments);
    const overdueInvoices = invoices.filter((inv) => inv.status === 'Overdue');
    financeSummary = {
      mrrEUR,
      arrEUR: mrrEUR * 12,
      paidPaymentsCount: payments.filter((p) => p.status === 'Paid').length,
      overdueInvoicesCount: overdueInvoices.length,
    };
  }

  return {
    counts: {
      activeLeads: activeLeads.length,
      hotLeads: activeLeads.filter((l) => l.score?.band === 'HOT').length,
      activeClients: activeClients.length,
      activeProjects: projects.length,
      pendingFollowUpTasks: dueTasks.length,
      openClientRequests: openRequests.length,
      openTickets: openTickets.length,
      newApplications: newApplications.length,
    },
    finance: financeSummary,
  };
}

export async function computeAttentionItemsForMcp(store: McpBackendStore, actor: McpActor) {
  const [clients, projects, requests, tickets, tasks, meetings] = await Promise.all([
    store.listCollection('clients') as Promise<Client[]>,
    store.listCollection('projects') as Promise<Project[]>,
    store.listCollection('requests') as Promise<Request[]>,
    store.listCollection('tickets') as Promise<Ticket[]>,
    store.listCollection('tasks') as Promise<FollowUpTask[]>,
    store.listCollection('meetings') as Promise<Meeting[]>,
  ]);

  const items: Array<{ severity: 'urgent' | 'warning' | 'info'; category: string; title: string; entityId: string }> = [];
  const today = new Date().toISOString().split('T')[0];

  for (const t of tasks) {
    if (t.status === 'Pending' && t.dueDate && t.dueDate <= today) {
      items.push({
        severity: t.dueDate < today ? 'urgent' : 'warning',
        category: 'FollowUpTask',
        title: `Task due (${t.dueDate}): ${t.taskText} (${t.leadBusinessName})`,
        entityId: t.id,
      });
    }
  }

  for (const tk of tickets) {
    if (!(tk as any).archivedAt && (tk.status === 'Received' || tk.status === 'In progress')) {
      items.push({
        severity: tk.priority === 'Urgent' || tk.type === 'Complaint' ? 'urgent' : 'warning',
        category: 'Ticket',
        title: `${tk.priority} ticket: ${tk.title}`,
        entityId: tk.id,
      });
    }
  }

  for (const c of clients.filter((cl) => !cl.archivedAt)) {
    const proj = projects.find((p) => p.clientId === c.id);
    const currentStage = proj?.stages.find((s) => s.key === proj.currentStageKey);
    const cReqs = requests.filter((r) => r.clientId === c.id && !(r as any).archivedAt);
    const ball = computeBallInCourt(currentStage?.status || 'In progress', cReqs);
    if (ball === 'Client') {
      items.push({
        severity: 'info',
        category: 'ClientBlocked',
        title: `Waiting on client: ${c.businessName}`,
        entityId: c.id,
      });
    }
  }

  if (canSeeFinance(actor)) {
    const invoices = (await store.listCollection('invoices')) as Invoice[];
    for (const inv of invoices) {
      if (inv.status === 'Overdue') {
        items.push({
          severity: 'urgent',
          category: 'Invoice',
          title: `Overdue invoice ${inv.number || (inv as any).invoiceNumber || inv.id} (€${inv.total ?? (inv as any).amountEUR ?? 0})`,
          entityId: inv.id,
        });
      }
    }
  }

  return {
    total: items.length,
    upcomingMeetingsCount: meetings.filter((m) => !(m as any).archivedAt).length,
    items: items.slice(0, 50),
  };
}

export async function computeIntelligenceMetrics(store: McpBackendStore, actor: McpActor) {
  const leads = ((await store.listCollection('leads')) as Lead[]).filter((l) => !l.archivedAt);
  const clients = ((await store.listCollection('clients')) as Client[]).filter((c) => !c.archivedAt);
  const outreachLogs = await store.listCollection('outreachLogs');
  const stageCounts: Record<string, number> = {};
  for (const l of leads) {
    stageCounts[l.stage] = (stageCounts[l.stage] || 0) + 1;
  }

  const bottleneck = calculateFunnelBottleneck(stageCounts as any);

  const byNiche: Record<string, { leads: number; replied: number; won: number }> = {};
  const bySource: Record<string, { leads: number; replied: number; won: number }> = {};

  for (const l of leads) {
    const nicheKey = l.niche || l.specialty || 'Other';
    const srcKey = l.source || 'Other';
    byNiche[nicheKey] = byNiche[nicheKey] || { leads: 0, replied: 0, won: 0 };
    bySource[srcKey] = bySource[srcKey] || { leads: 0, replied: 0, won: 0 };

    byNiche[nicheKey].leads += 1;
    bySource[srcKey].leads += 1;

    if (l.repliedAt || ['Replied', 'Audit Sent', 'Concept Shown', 'Interested', 'Proposal Sent', 'Won'].includes(l.stage)) {
      byNiche[nicheKey].replied += 1;
      bySource[srcKey].replied += 1;
    }
    if (l.stage === 'Won') {
      byNiche[nicheKey].won += 1;
      bySource[srcKey].won += 1;
    }
  }

  const scoreBands: Record<'HOT' | 'WARM' | 'COLD', { count: number; replied: number; won: number }> = {
    HOT: { count: 0, replied: 0, won: 0 },
    WARM: { count: 0, replied: 0, won: 0 },
    COLD: { count: 0, replied: 0, won: 0 },
  };
  for (const l of leads) {
    const band = l.score?.band || 'COLD';
    scoreBands[band].count += 1;
    if (l.repliedAt) scoreBands[band].replied += 1;
    if (l.stage === 'Won') scoreBands[band].won += 1;
  }

  const lossReasons: Record<string, number> = {};
  for (const l of leads.filter((x) => x.stage === 'Lost')) {
    const reason = l.lostReason || 'Unspecified';
    lossReasons[reason] = (lossReasons[reason] || 0) + 1;
  }

  const isSmallSample = leads.length < 100;
  const warnings: string[] = [];
  if (isSmallSample) {
    warnings.push(
      `Low sample size warning: only ${leads.length} lead(s) available (minimum 100 recommended for statistically meaningful score calibration or experiments).`
    );
  }

  let revenueSummary: any = undefined;
  if (canSeeFinance(actor)) {
    const payments = (await store.listCollection('payments')) as Payment[];
    const totalPaidEUR = payments.filter((p) => p.status === 'Paid').reduce((s, p) => s + (p.amountEUR || 0), 0);
    revenueSummary = { totalPaidEUR, activeClients: clients.length };
  }

  return {
    totalLeads: leads.length,
    totalOutreachLogs: outreachLogs.length,
    stageCounts,
    bottleneck,
    byNiche,
    bySource,
    scoreBands,
    lossReasons,
    experimentsUnlocked: leads.length >= 100,
    warnings,
    revenueSummary,
  };
}

export async function computeTeamPerformance(store: McpBackendStore, actor: McpActor) {
  const [members, projects, timeEntries, teamSettingsRaw] = await Promise.all([
    store.listCollection('teamMembers') as Promise<TeamMemberProfile[]>,
    store.listCollection('projects') as Promise<Project[]>,
    store.listCollection('timeEntries') as Promise<TimeEntry[]>,
    store.getSetting('team_settings'),
  ]);

  const teamSettings: TeamSettingsConfig = teamSettingsRaw || {
    showRankingToMembers: true,
    weights: {
      onTimeCompletionWeight: 0.35,
      lowRevisionWeight: 0.2,
      turnaroundWeight: 0.2,
      qaChecklistPassWeight: 0.15,
      hoursConsistencyWeight: 0.1,
    },
  };

  if (actor.role !== 'Admin' && actor.role !== 'Account Manager' && !teamSettings.showRankingToMembers) {
    return {
      hiddenByPolicy: true,
      message: 'Leaderboard ranking visibility is currently disabled for team members in Team Settings.',
      scores: [],
    };
  }

  const activeMembers = members.filter((m) => !m.deactivatedAt && m.status !== 'Deactivated');
  const today = new Date().toISOString().split('T')[0];

  const scores = activeMembers.map((m) => {
    const assignedItems = projects.flatMap((p) =>
      p.stages.flatMap((s) => (s.checklist || []).filter((item) => item.assigneeId === m.id))
    );
    const doneItems = assignedItems.filter((i) => i.done);
    const onTimeCount = doneItems.filter((i) => !i.dueDate || i.dueDate >= today).length;
    const onTimeRate = doneItems.length > 0 ? Math.round((onTimeCount / doneItems.length) * 100) : 0;

    const memberMinutes = timeEntries
      .filter((te) => te.memberId === m.id)
      .reduce((sum, te) => sum + (te.durationMinutes || 0), 0);

    const hasEnoughData = doneItems.length >= 10;
    const score = hasEnoughData ? Math.min(100, Math.round(onTimeRate * 0.7 + 30)) : 0;

    return {
      memberId: m.id,
      memberName: m.name,
      role: m.role,
      totalAssignedTasks: assignedItems.length,
      totalCompletedTasks: doneItems.length,
      hasEnoughData,
      score,
      onTimeRate,
      loggedHours: Math.round((memberMinutes / 60) * 10) / 10,
      ...(canSeeCostRates(actor) ? { costRatePerHour: m.costRatePerHour, costCurrency: m.costCurrency } : {}),
    };
  });

  return {
    hiddenByPolicy: false,
    weights: teamSettings.weights,
    warnings: scores.some((s) => !s.hasEnoughData)
      ? ['One or more members have fewer than 10 completed tasks; numeric score is gated until >= 10 completed tasks.']
      : [],
    scores,
  };
}

export async function computeLiveConsistencyChecks(store: McpBackendStore) {
  const [leads, clients, projects, tasks, requests, invoices] = await Promise.all([
    store.listCollection('leads') as Promise<Lead[]>,
    store.listCollection('clients') as Promise<Client[]>,
    store.listCollection('projects') as Promise<Project[]>,
    store.listCollection('tasks') as Promise<FollowUpTask[]>,
    store.listCollection('requests') as Promise<Request[]>,
    store.listCollection('invoices') as Promise<Invoice[]>,
  ]);

  const leadIds = new Set(leads.map((l) => l.id));
  const clientIds = new Set(clients.map((c) => c.id));

  // Follow-up tasks can be attached either to a CRM lead or directly to a
  // client (for example, tenure / upgrade reminders). Accept either valid
  // parent reference so client-facing tasks are not misreported as orphans.
  const orphanTasks = tasks.filter((task) => {
    // Seeded demo reminders may refer to demo-only client IDs that are not
    // persisted in the live Clients collection. They are not production orphans.
    if (task.isDemo) return false;
    const linkedIds = [task.leadId, (task as any).clientId].filter(
      (id): id is string => typeof id === 'string' && id.length > 0
    );
    if (linkedIds.length === 0) return false;
    return !linkedIds.some((id) => leadIds.has(id) || clientIds.has(id));
  });
  const orphanProjects = projects.filter((p) => !clientIds.has(p.clientId));
  const orphanRequests = requests.filter((r) => !clientIds.has(r.clientId));
  const orphanInvoices = invoices.filter((inv) => !clientIds.has(inv.clientId));

  // Demo Won leads intentionally model a closed pipeline outcome without a
  // production Client conversion record. Only live, non-archived Won leads
  // must have a linked Client.
  const wonLeadsWithoutClient = leads.filter(
    (lead) => !lead.archivedAt && !lead.isDemo && lead.stage === 'Won' && !lead.clientId
  );

  const clientHealthAudit = clients
    .filter((c) => !c.archivedAt)
    .map((c) => {
      const cReqs = requests.filter((r) => r.clientId === c.id);
      const { score } = computeClientHealthScore(c, {
        daysBlockedOnClient: 0,
        daysSinceLastMeeting: 10,
        hasOpenComplaintTicket: false,
        overdueRequestsCount: cReqs.filter((r) => {
          const due = r.deadline || (r as any).dueDate;
          return r.status === 'Pending' && Boolean(due) && due < new Date().toISOString().split('T')[0];
        }).length,
        hasOverduePayment: invoices.some((inv) => inv.clientId === c.id && inv.status === 'Overdue'),
      });
      return { clientId: c.id, businessName: c.businessName, computedHealthScore: score };
    });

  return [
    {
      check: 'Orphaned Follow-up Tasks',
      passed: orphanTasks.length === 0,
      count: orphanTasks.length,
      details: orphanTasks.length === 0 ? 'All non-demo linked tasks reference valid leads or clients.' : `${orphanTasks.length} orphaned non-demo task(s) detected.`,
    },
    {
      check: 'Orphaned Projects',
      passed: orphanProjects.length === 0,
      count: orphanProjects.length,
      details: orphanProjects.length === 0 ? 'All projects reference valid clients.' : `${orphanProjects.length} orphaned project(s) detected.`,
    },
    {
      check: 'Orphaned Client Requests',
      passed: orphanRequests.length === 0,
      count: orphanRequests.length,
      details: orphanRequests.length === 0 ? 'All requests reference valid clients.' : `${orphanRequests.length} orphaned request(s) detected.`,
    },
    {
      check: 'Orphaned Invoices',
      passed: orphanInvoices.length === 0,
      count: orphanInvoices.length,
      details: orphanInvoices.length === 0 ? 'All invoices reference valid clients.' : `${orphanInvoices.length} orphaned invoice(s) detected.`,
    },
    {
      check: 'Won Leads Linked to Clients',
      passed: wonLeadsWithoutClient.length === 0,
      count: wonLeadsWithoutClient.length,
      details: wonLeadsWithoutClient.length === 0 ? 'All live, non-demo Won leads have a linked client record.' : `${wonLeadsWithoutClient.length} live Won lead(s) lack clientId.`,
      sampleHealthAuditCount: clientHealthAudit.length,
    },
  ];
}
