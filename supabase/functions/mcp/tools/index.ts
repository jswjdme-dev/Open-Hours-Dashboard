import type { McpToolDefinition } from '../types.ts';
import { identityAndOverviewTools } from './identityTools.ts';
import { salesCrmTools } from './salesCrmTools.ts';
import { outreachSuppressionTools } from './outreachSuppressionTools.ts';
import { partnershipProposalTools } from './partnershipProposalTools.ts';
import { intelligenceGrowthTools } from './intelligenceGrowthTools.ts';
import { clientsDeliveryTools } from './clientsDeliveryTools.ts';
import { reportsPortalReferralsTools } from './reportsPortalReferralsTools.ts';
import { websiteStudioTools } from './websiteStudioTools.ts';
import { financeTeamGovernanceTools } from './financeTeamGovernanceTools.ts';
import { portalAccountTools } from './portalAccountTools.ts';
import { teamAccountTools } from './teamAccountTools.ts';

export const ALL_MCP_TOOLS: McpToolDefinition[] = [
  ...identityAndOverviewTools,
  ...salesCrmTools,
  ...outreachSuppressionTools,
  ...partnershipProposalTools,
  ...intelligenceGrowthTools,
  ...clientsDeliveryTools,
  ...reportsPortalReferralsTools,
  ...websiteStudioTools,
  ...financeTeamGovernanceTools,
  ...portalAccountTools,
  ...teamAccountTools,
];

export const MCP_TOOL_MAP = new Map<string, McpToolDefinition>(
  ALL_MCP_TOOLS.map((tool) => [tool.name, tool])
);
