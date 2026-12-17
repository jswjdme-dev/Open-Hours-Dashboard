import type { Role, MemberPermissions } from './_shared/types.ts';

export interface McpActor {
  userId: string;
  email: string;
  displayName: string;
  role: Role;
  isActive: boolean;
  clientId?: string | null;
  partnerId?: string | null;
  oauthClientId?: string | null;
  scopes: string[];
  permissions?: MemberPermissions | null;
  accessToken: string;
}

export type ToolActionType = 'read' | 'write' | 'prepare' | 'confirm';

export interface JsonSchemaProperty {
  type?: 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array';
  description?: string;
  enum?: Array<string | number | boolean>;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  pattern?: string;
  items?: JsonSchemaProperty;
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
  additionalProperties?: boolean;
  default?: any;
}

export interface JsonSchema {
  type: 'object';
  properties: Record<string, JsonSchemaProperty>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface McpToolDefinition {
  name: string;
  title: string;
  description: string;
  moduleId: string;
  actionType: ToolActionType;
  allowedRoles: Role[];
  requiresFinanceAccess?: boolean;
  requiresStudioAccess?: boolean;
  requiresAdmin?: boolean;
  requiresConfirmation?: boolean;
  inputSchema: JsonSchema;
  handler: (args: Record<string, any>, ctx: McpToolExecutionContext) => Promise<any>;
}

export interface McpToolExecutionContext {
  actor: McpActor;
  store: McpBackendStore;
  idempotencyKey?: string;
  confirmationService: ConfirmationService;
  authAdminClient?: any;
}

export interface ConfirmationRecord {
  id: string;
  tokenHash: string;
  actorUserId: string;
  actorRole: Role;
  toolName: string;
  payloadHash: string;
  previewSummary: Record<string, any>;
  expiresAt: string;
  consumedAt?: string | null;
  createdAt: string;
}

export interface ConfirmationService {
  prepare(params: {
    actor: McpActor;
    confirmToolName: string;
    payload: Record<string, any>;
    previewSummary: Record<string, any>;
    ttlSeconds?: number;
  }): Promise<{
    confirmationToken: string;
    confirmationId: string;
    expiresAt: string;
    payloadHash: string;
    confirmToolName: string;
    previewSummary: Record<string, any>;
  }>;
  consume(params: {
    actor: McpActor;
    confirmToolName: string;
    confirmationToken: string;
    payload: Record<string, any>;
  }): Promise<ConfirmationRecord>;
}

export interface IdempotencyRecord {
  actorUserId: string;
  toolName: string;
  idempotencyKey: string;
  requestHash: string;
  responseJson: any;
  createdAt: string;
}

export interface AuditLogInput {
  actorUserId?: string;
  actorEmail?: string;
  actorRole?: string;
  oauthClientId?: string | null;
  toolName: string;
  actionType: ToolActionType | 'system';
  resourceType?: string;
  resourceId?: string;
  status: 'success' | 'denied' | 'validation_error' | 'error';
  requestSummary: Record<string, any>;
  resultSummary: Record<string, any>;
  confirmationId?: string;
  idempotencyKey?: string;
  errorMessage?: string;
}

export interface McpBackendStore {
  mode: 'supabase' | 'repo';
  // Generic table/store operations routed cleanly to Supabase RLS tables or repo.ts in-memory store
  listCollection(collection: string): Promise<any[]>;
  upsertRecord(collection: string, record: any): Promise<any>;
  upsertMany(collection: string, records: any[]): Promise<any[]>;
  deleteRecord?(collection: string, id: string): Promise<boolean>;
  getSetting(key: string): Promise<any>;
  saveSetting(key: string, value: any, actorUserId?: string): Promise<any>;
  // Confirmation, idempotency, audit, connected apps & backups
  insertConfirmation(rec: Omit<ConfirmationRecord, 'id' | 'createdAt'>): Promise<ConfirmationRecord>;
  consumeConfirmation(params: {
    tokenHash: string;
    actorUserId: string;
    toolName: string;
    payloadHash: string;
  }): Promise<ConfirmationRecord>;
  getIdempotency(actorUserId: string, toolName: string, key: string): Promise<IdempotencyRecord | null>;
  saveIdempotency(rec: Omit<IdempotencyRecord, 'createdAt'>): Promise<void>;
  insertAuditLog(entry: AuditLogInput): Promise<void>;
  listAuditLogs(limit?: number): Promise<any[]>;
  listNotificationReadReceiptIds?(readerUserId: string, notificationIds: string[]): Promise<string[]>;
  saveNotificationReadReceipt?(notificationId: string, readerUserId: string): Promise<void>;
  listConnectedApps(userId?: string): Promise<any[]>;
  revokeConnectedApp(appId: string, actorUserId: string): Promise<boolean>;
  createWorkspaceBackup(label: string, source: string, actorUserId: string): Promise<any>;
  listWorkspaceBackups(limit?: number): Promise<any[]>;
  getWorkspaceBackupById(backupId: string): Promise<any | null>;
  restoreWorkspaceBackupSnapshot(snapshot: any, actorUserId: string): Promise<{ restoredCounts: Record<string, number> }>;
  // Domain helper operations preserving repo.ts business rules & RPCs
  createWebsitePreviewLink?(input: any): Promise<any>;
  revokeWebsitePreviewLink?(previewId: string, actorName: string): Promise<void>;
  softDeleteWebsitePreviewLink?(previewId: string, actorName: string): Promise<void>;
  listWebsitePreviewLinks?(params?: any): Promise<any>;
  createWebsiteCampaign?(input: any): Promise<any>;
  listWebsiteCampaigns?(params?: any): Promise<any[]>;
  revokeWebsiteCampaign?(campaignId: string, actorName: string): Promise<number>;
  deleteWebsiteCampaign?(campaignId: string, actorName: string): Promise<void>;
  callRepoMethod?(methodName: string, ...args: any[]): Promise<any>;
}
