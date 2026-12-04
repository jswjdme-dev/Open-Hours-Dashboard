import type { McpToolDefinition } from '../types.ts';
import { ADMIN_AM_ROLES, INTERNAL_ROLES } from './common.ts';
import { computeIntelligenceMetrics } from '../domainAnalytics.ts';

export const intelligenceGrowthTools: McpToolDefinition[] = [
  {
    name: 'get_growth_report',
    title: 'Get Growth Report',
    description:
      'Returns lead pipeline progression, reply/win rates, active client counts, and authorized revenue summary.',
    moduleId: 'reports-growth',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async (_args, { actor, store }) => {
      const intel = await computeIntelligenceMetrics(store, actor);
      return {
        totalLeads: intel.totalLeads,
        totalOutreachLogs: intel.totalOutreachLogs,
        stageCounts: intel.stageCounts,
        revenueSummary: intel.revenueSummary || null,
        warnings: intel.warnings,
      };
    },
  },
  {
    name: 'get_funnel_metrics',
    title: 'Get Funnel Drop-Off Metrics',
    description: 'Returns stage counts and conversion bottleneck calculation across the sales funnel.',
    moduleId: 'growth-funnel',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async (_args, { actor, store }) => {
      const intel = await computeIntelligenceMetrics(store, actor);
      return {
        totalLeads: intel.totalLeads,
        stageCounts: intel.stageCounts,
        bottleneck: intel.bottleneck,
      };
    },
  },
  {
    name: 'get_performance_metrics',
    title: 'Get Intelligence Performance Metrics',
    description:
      'Returns headline sales/delivery performance metrics for Admin & Account Manager. Flags <100 leads threshold for experiments.',
    moduleId: 'intelligence-performance',
    actionType: 'read',
    allowedRoles: ADMIN_AM_ROLES,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async (_args, { actor, store }) => computeIntelligenceMetrics(store, actor),
  },
  {
    name: 'get_niche_source_metrics',
    title: 'Get Niche & Lead Source Breakdown',
    description: 'Returns lead volume, replies, and wins broken down by specialty/niche and acquisition source.',
    moduleId: 'intelligence-niche',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async (_args, { actor, store }) => {
      const intel = await computeIntelligenceMetrics(store, actor);
      return {
        totalLeads: intel.totalLeads,
        byNiche: intel.byNiche,
        bySource: intel.bySource,
      };
    },
  },
  {
    name: 'get_bottleneck_analysis',
    title: 'Get Funnel Bottleneck Analysis',
    description: 'Identifies the lowest conversion transition in the sales funnel using calculateFunnelBottleneck.',
    moduleId: 'intelligence-bottleneck',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async (_args, { actor, store }) => {
      const intel = await computeIntelligenceMetrics(store, actor);
      return {
        stageCounts: intel.stageCounts,
        bottleneck: intel.bottleneck,
        warnings: intel.warnings,
      };
    },
  },
  {
    name: 'get_score_calibration',
    title: 'Get Lead Score Band Calibration',
    description:
      'Compares HOT / WARM / COLD lead bands against reply and win rates. Explicitly flags weak statistical evidence when < 100 leads.',
    moduleId: 'intelligence-score',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async (_args, { actor, store }) => {
      const intel = await computeIntelligenceMetrics(store, actor);
      return {
        totalLeads: intel.totalLeads,
        minimumRecommendedLeads: 100,
        evidenceSufficient: intel.totalLeads >= 100,
        scoreBands: intel.scoreBands,
        experimentsUnlocked: intel.experimentsUnlocked,
        warnings: intel.warnings,
      };
    },
  },
  {
    name: 'get_learning_log',
    title: 'Get Loss Reasons & Learning Log',
    description: 'Aggregates real Lost lead reason counts and funnel insights directly from stored lead records.',
    moduleId: 'intelligence-learning',
    actionType: 'read',
    allowedRoles: INTERNAL_ROLES,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async (_args, { actor, store }) => {
      const intel = await computeIntelligenceMetrics(store, actor);
      return {
        totalLeads: intel.totalLeads,
        lossReasons: intel.lossReasons,
        bottleneck: intel.bottleneck,
        warnings: intel.warnings,
      };
    },
  },
];
