import {
  TemplateSource,
  WebsiteTemplate,
  ReactTemplateManifest,
  GitHubRateLimitInfo,
} from '../types/index.ts';
import { allowedFetch } from './allowedHosts.ts';
import { validateTemplateHtml } from './templateEngine.ts';
import { validateReactTemplateManifest } from './reactTemplateManifest.ts';

// Allowed regex for GitHub owner and repository names
const GITHUB_NAME_REGEX = /^[A-Za-z0-9_.-]{1,100}$/;

export const GITHUB_UNAUTH_HOURLY_LIMIT = 60;
export const GITHUB_SCAN_CACHE_TTL_MS = 10 * 60 * 1000;
export const GITHUB_RATE_LIMIT_FALLBACK_WINDOW_MS = 60 * 60 * 1000;
export const MAX_HTML_FILE_BYTES = 300 * 1024;
export const MAX_JSON_SIDECAR_BYTES = 50 * 1024;
export const MAX_THUMBNAIL_BYTES = 200 * 1024;
export const MAX_TREE_HTML_FILES = 100;
export const RAW_FETCH_BATCH_SIZE = 10;

export interface GitHubApiCallOptions {
  onRateLimitUpdate?: (info: GitHubRateLimitInfo) => void;
}

export function buildGitHubScanCacheKey(
  source: Pick<TemplateSource, 'owner' | 'repo' | 'branch' | 'folder'>
): string {
  const owner = (source.owner || '').trim().toLowerCase();
  const repo = (source.repo || '').trim().toLowerCase();
  const branch = (source.branch || 'main').trim();
  const folder = (source.folder || '').trim().replace(/^\/+|\/+$/g, '');
  return `${owner}/${repo}@${branch}/${folder}`;
}

export function formatGitHubResetTime(resetAtMs: number): string {
  if (!Number.isFinite(resetAtMs) || resetAtMs <= 0) {
    return '--:--';
  }
  const date = new Date(resetAtMs);
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

export function buildPlainRateLimitMessage(resetAtMs: number): string {
  const hhmm = formatGitHubResetTime(resetAtMs);
  return `GitHub allows ${GITHUB_UNAUTH_HOURLY_LIMIT} requests per hour without sign-in. Try again at ${hhmm}. Raw template files do not use this limit, so React templates should rarely hit it.`;
}

export class GitHubRateLimitError extends Error {
  rateLimit: GitHubRateLimitInfo;
  technicalDetails: string;

  constructor(rateLimit: GitHubRateLimitInfo, technicalDetails: string) {
    super(buildPlainRateLimitMessage(rateLimit.resetAt));
    this.name = 'GitHubRateLimitError';
    this.rateLimit = rateLimit;
    this.technicalDetails = technicalDetails;
  }
}

export function extractGitHubRateLimitFromResponse(
  response: Response,
  bodyText?: string
): GitHubRateLimitInfo | null {
  const limitHeader = response.headers.get('x-ratelimit-limit');
  const remainingHeader = response.headers.get('x-ratelimit-remaining');
  const resetHeader = response.headers.get('x-ratelimit-reset');

  const parsedLimit = limitHeader !== null ? Number(limitHeader) : NaN;
  const parsedRemaining = remainingHeader !== null ? Number(remainingHeader) : NaN;
  const parsedResetSec = resetHeader !== null ? Number(resetHeader) : NaN;

  const isRateLimitStatus = response.status === 403 || response.status === 429;
  const bodyIndicatesRateLimit =
    typeof bodyText === 'string' && bodyText.toLowerCase().includes('rate limit');

  if (Number.isNaN(parsedRemaining) && !(isRateLimitStatus && bodyIndicatesRateLimit) && response.status !== 429) {
    return null;
  }

  const limit =
    Number.isFinite(parsedLimit) && parsedLimit > 0
      ? parsedLimit
      : GITHUB_UNAUTH_HOURLY_LIMIT;

  const remaining = Number.isFinite(parsedRemaining)
    ? Math.max(0, parsedRemaining)
    : 0;

  const resetAt =
    Number.isFinite(parsedResetSec) && parsedResetSec > 0
      ? parsedResetSec * 1000
      : Date.now() + GITHUB_RATE_LIMIT_FALLBACK_WINDOW_MS;

  return {
    limit,
    remaining,
    resetAt,
    updatedAt: new Date().toISOString(),
  };
}

function sha1PureJs(bytes: Uint8Array): string {
  const words: number[] = [];
  for (let i = 0; i < bytes.length; i += 1) {
    words[i >> 2] = (words[i >> 2] || 0) | (bytes[i] << (24 - (i % 4) * 8));
  }
  const bitLen = bytes.length * 8;
  words[bitLen >> 5] = (words[bitLen >> 5] || 0) | (0x80 << (24 - (bitLen % 32)));
  const totalWords = (((bytes.length + 8) >> 6) + 1) * 16;
  while (words.length < totalWords) words.push(0);
  words[totalWords - 1] = bitLen >>> 0;
  words[totalWords - 2] = Math.floor(bitLen / 0x100000000);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;

  const rotl = (n: number, s: number) => ((n << s) | (n >>> (32 - s))) >>> 0;
  const w = new Array<number>(80);

  for (let i = 0; i < words.length; i += 16) {
    for (let j = 0; j < 16; j += 1) w[j] = words[i + j] || 0;
    for (let j = 16; j < 80; j += 1) w[j] = rotl(w[j - 3] ^ w[j - 8] ^ w[j - 14] ^ w[j - 16], 1);

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;

    for (let t = 0; t < 80; t += 1) {
      let f = 0;
      let k = 0;
      if (t < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (t < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (t < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const temp = (rotl(a, 5) + f + e + k + w[t]) >>> 0;
      e = d;
      d = c;
      c = rotl(b, 30);
      b = a;
      a = temp;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }

  return [h0, h1, h2, h3, h4]
    .map((v) => v.toString(16).padStart(8, '0'))
    .join('');
}

export async function computeGitBlobSha1Hex(content: string): Promise<string> {
  const encoder = new TextEncoder();
  const payload = encoder.encode(content);
  const header = encoder.encode(`blob ${payload.length}\0`);
  const full = new Uint8Array(header.length + payload.length);
  full.set(header, 0);
  full.set(payload, header.length);

  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    try {
      const digest = await globalThis.crypto.subtle.digest('SHA-1', full);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    } catch {
      // Fallback to pure JS SHA-1
    }
  }
  return sha1PureJs(full);
}

export interface ParseRepoResult {
  valid: boolean;
  owner?: string;
  repo?: string;
  branch?: string;
  folder?: string;
  error?: string;
}

/**
 * Parses user input into a validated GitHub source configuration.
 * Accepts "owner/repo" or "https://github.com/owner/repo" (and variants).
 * Strictly validates characters and rejects ".." or leading "/" in branch and folder.
 */
export function parseGitHubRepoInput(
  repoInput: string,
  branchInput = 'main',
  folderInput = ''
): ParseRepoResult {
  if (!repoInput || !repoInput.trim()) {
    return { valid: false, error: 'Repository name or URL is required.' };
  }

  let cleaned = repoInput.trim();

  // Strip protocol and domain if full URL was provided
  cleaned = cleaned.replace(/^https?:\/\//i, '');
  cleaned = cleaned.replace(/^github\.com\//i, '');
  // Strip trailing .git and trailing slashes
  cleaned = cleaned.replace(/\.git$/i, '');
  cleaned = cleaned.replace(/\/+$/, '');

  const segments = cleaned.split('/');
  if (segments.length !== 2) {
    return {
      valid: false,
      error: 'Invalid repository format. Please enter "owner/repo" or a valid github.com URL.',
    };
  }

  const [owner, repo] = segments;

  if (!GITHUB_NAME_REGEX.test(owner)) {
    return {
      valid: false,
      error: 'Owner name contains invalid characters. Use letters, numbers, hyphens, periods, or underscores (up to 100 characters).',
    };
  }

  if (!GITHUB_NAME_REGEX.test(repo)) {
    return {
      valid: false,
      error: 'Repository name contains invalid characters. Use letters, numbers, hyphens, periods, or underscores (up to 100 characters).',
    };
  }

  // Validate branch: reject ".." and leading "/"
  const branch = (branchInput || 'main').trim();
  if (branch.includes('..')) {
    return { valid: false, error: 'Branch cannot contain ".." path traversal characters.' };
  }
  if (branch.startsWith('/')) {
    return { valid: false, error: 'Branch cannot start with a leading slash.' };
  }
  if (!branch) {
    return { valid: false, error: 'Branch name cannot be empty.' };
  }

  // Validate folder: reject ".." and leading "/"
  let folder = (folderInput || '').trim();
  if (folder.includes('..')) {
    return { valid: false, error: 'Folder path cannot contain ".." path traversal characters.' };
  }
  if (folder.startsWith('/')) {
    return { valid: false, error: 'Folder path cannot start with a leading slash.' };
  }
  // Strip trailing slashes
  folder = folder.replace(/\/+$/, '');

  return {
    valid: true,
    owner,
    repo,
    branch,
    folder,
  };
}

export interface GitHubRepoDetails {
  owner: string;
  repo: string;
  defaultBranch: string;
  description?: string;
  isPrivate?: boolean;
}

/**
 * Fetches GitHub repository details via GET /repos/{owner}/{repo}.
 * Detects default_branch and verifies repository is public and accessible.
 * Extracts rate-limit headers from every api.github.com response.
 */
export async function fetchGitHubRepoDetails(
  owner: string,
  repo: string,
  options?: GitHubApiCallOptions
): Promise<GitHubRepoDetails> {
  const repoUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  let response: Response;
  try {
    response = await allowedFetch(
      repoUrl,
      {
        cache: 'no-store',
        headers: {
          Accept: 'application/vnd.github.v3+json',
          'User-Agent': 'OpenHoursConsole/1.0',
        },
      },
      'github'
    );
  } catch (err: any) {
    throw new Error(`Network error connecting to GitHub: ${err?.message || 'Unable to reach api.github.com'}`);
  }

  const initialRateLimit = extractGitHubRateLimitFromResponse(response);
  if (initialRateLimit) {
    options?.onRateLimitUpdate?.(initialRateLimit);
  }

  if (response.status === 404) {
    throw new Error(`Repository "${owner}/${repo}" was not found or is not public.`);
  }

  if (response.status === 403 || response.status === 429) {
    const responseText = await response.text();
    const rateLimit = extractGitHubRateLimitFromResponse(response, responseText);
    if (rateLimit) {
      options?.onRateLimitUpdate?.(rateLimit);
    }
    if (
      rateLimit &&
      (rateLimit.remaining === 0 ||
        response.status === 429 ||
        responseText.toLowerCase().includes('rate limit'))
    ) {
      const technicalDetails = [
        `HTTP ${response.status} ${response.statusText || ''}`.trim(),
        `Endpoint: ${repoUrl}`,
        `x-ratelimit-remaining: ${response.headers.get('x-ratelimit-remaining') ?? '0'}`,
        `x-ratelimit-reset: ${response.headers.get('x-ratelimit-reset') ?? 'unknown'} (${formatGitHubResetTime(rateLimit.resetAt)})`,
        responseText ? `Response: ${responseText.slice(0, 300)}` : '',
      ]
        .filter(Boolean)
        .join(' | ');
      throw new GitHubRateLimitError(rateLimit, technicalDetails);
    }
    throw new Error(`Repository "${owner}/${repo}" access forbidden or repository is private.`);
  }

  if (!response.ok) {
    throw new Error(`GitHub API error (${response.status}): ${response.statusText}`);
  }

  const data = await response.json();
  if (data.private) {
    throw new Error(`Repository "${owner}/${repo}" is private. Only public repositories are supported.`);
  }

  return {
    owner: data.owner?.login || owner,
    repo: data.name || repo,
    defaultBranch: data.default_branch || 'main',
    description: data.description,
    isPrivate: !!data.private,
  };
}

/**
 * Extracts optional metadata comment from HTML.
 * Format: <!--meta name="Title" tags="tag1,tag2" description="Description"-->
 */
export function parseTemplateCommentMeta(html: string): {
  name?: string;
  tags?: string[];
  description?: string;
} {
  const commentMatch = html.match(/<!--\s*meta\s+([^>]+?)-->/i);
  if (!commentMatch) return {};

  const attrsString = commentMatch[1];
  const result: { name?: string; tags?: string[]; description?: string } = {};

  const nameMatch = attrsString.match(/\bname\s*=\s*["']([^"']+)["']/i);
  if (nameMatch && nameMatch[1].trim()) {
    result.name = nameMatch[1].trim();
  }

  const tagsMatch = attrsString.match(/\btags\s*=\s*["']([^"']+)["']/i);
  if (tagsMatch && tagsMatch[1].trim()) {
    result.tags = tagsMatch[1]
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t.length > 0);
  }

  const descMatch = attrsString.match(/\bdescription\s*=\s*["']([^"']+)["']/i);
  if (descMatch && descMatch[1].trim()) {
    result.description = descMatch[1].trim();
  }

  return result;
}

/**
 * Parses optional sidecar JSON metadata.
 */
export function parseSidecarJson(jsonStr: string): {
  name?: string;
  tags?: string[];
  description?: string;
} | null {
  try {
    const parsed = JSON.parse(jsonStr);
    if (!parsed || typeof parsed !== 'object') return null;

    const result: { name?: string; tags?: string[]; description?: string } = {};
    if (typeof parsed.name === 'string' && parsed.name.trim()) {
      result.name = parsed.name.trim();
    }
    if (typeof parsed.description === 'string' && parsed.description.trim()) {
      result.description = parsed.description.trim();
    }
    if (Array.isArray(parsed.nicheTags)) {
      result.tags = parsed.nicheTags
        .filter((t: any) => typeof t === 'string' && t.trim().length > 0)
        .map((t: string) => t.trim());
    } else if (Array.isArray(parsed.tags)) {
      result.tags = parsed.tags
        .filter((t: any) => typeof t === 'string' && t.trim().length > 0)
        .map((t: string) => t.trim());
    }
    return result;
  } catch {
    return null;
  }
}

/**
 * Converts a file path into a clean human-readable name.
 * e.g. "templates/modern-clinical.html" -> "Modern Clinical"
 */
export function humanizeFileName(filePath: string): string {
  const fileName = filePath.split('/').pop() || filePath;
  const base = fileName.replace(/\.html?$/i, '');
  return base
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

/**
 * Validates PNG magic bytes: 0x89 0x50 0x4E 0x47 0x0D 0x0A 0x1A 0x0A
 */
export function isValidPngBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  return (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  );
}

export type TemplateScanStatus =
  | 'New'
  | 'Update available'
  | 'Unchanged'
  | 'Missing in repo'
  | 'Invalid';

export interface ScannedTemplateItem {
  path: string;
  fileName: string;
  name: string;
  description: string;
  nicheTags: string[];
  sizeBytes: number;
  status: TemplateScanStatus;
  validatorReason?: string;
  errors?: string[];
  warnings?: string[];
  blobSha?: string;
  commitSha?: string;
  html?: string;
  thumbnailDataUrl?: string;
  existingTemplateId?: string;
  existingVersion?: number;
  templateType?: 'html' | 'react';
  manifest?: ReactTemplateManifest;
  previewUrl?: string;
  previewHost?: string;
  requiresDomainConfirmation?: boolean;
}

export interface ScanDiagnostics {
  branch: string;
  folder: string;
  totalTreeFiles: number;
  hasPackageJson: boolean;
  hasOhTemplateJson: boolean;
  ohTemplateJsonPath?: string;
  ignoredHtmlCount?: number;
  apiRequestCount?: number;
  rawMode?: boolean;
  hint: string;
}

export interface GitHubScanResult {
  headSha: string;
  scannedAt: string;
  items: ScannedTemplateItem[];
  totalFound: number;
  validCount: number;
  ignoredHtmlCount?: number;
  diagnostics?: ScanDiagnostics;
  error?: string;
}

function buildRawGitHubUrl(
  owner: string,
  repo: string,
  ref: string,
  filePath: string,
  cacheBust?: string | number
): string {
  const encodedPath = filePath
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  const baseUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(ref)}/${encodedPath}`;
  if (cacheBust !== undefined && cacheBust !== '') {
    return `${baseUrl}?t=${encodeURIComponent(String(cacheBust))}`;
  }
  return baseUrl;
}

/**
 * Re-computes New / Update available / Unchanged status on cached or recently-imported scan items
 * without making any GitHub requests.
 */
export function reconcileScannedItemsWithTemplates(
  items: ScannedTemplateItem[],
  sourceId: string,
  existingTemplates: WebsiteTemplate[]
): ScannedTemplateItem[] {
  const sourceTemplates = existingTemplates.filter(
    (t) => !t.archivedAt && t.source?.sourceId === sourceId
  );

  return items.map((item) => {
    if (item.status === 'Invalid' || item.status === 'Missing in repo') {
      return item;
    }

    const existing = sourceTemplates.find((t) => t.source?.path === item.path);
    if (!existing) {
      return {
        ...item,
        status: 'New' as TemplateScanStatus,
        existingTemplateId: undefined,
        existingVersion: undefined,
      };
    }

    if (item.templateType === 'react' && item.manifest) {
      const existingGroupsJson = JSON.stringify(
        existing.groups || existing.manifest?.groups || []
      );
      const scannedGroupsJson = JSON.stringify(item.manifest.groups || []);
      const isSame =
        existing.source?.blobSha === item.blobSha &&
        existingGroupsJson === scannedGroupsJson;
      return {
        ...item,
        status: (isSame ? 'Unchanged' : 'Update available') as TemplateScanStatus,
        existingTemplateId: existing.id,
        existingVersion: existing.version,
      };
    }

    const isSame = existing.source?.blobSha === item.blobSha;
    return {
      ...item,
      status: (isSame ? 'Unchanged' : 'Update available') as TemplateScanStatus,
      existingTemplateId: existing.id,
      existingVersion: existing.version,
    };
  });
}

function buildScannedReactManifestItem(params: {
  manifestPath: string;
  rawText: string;
  blobSha: string;
  commitSha: string;
  sourceTemplates: WebsiteTemplate[];
}): ScannedTemplateItem {
  const { manifestPath, rawText, blobSha, commitSha, sourceTemplates } = params;
  const fileName = manifestPath.split('/').pop() || 'oh-template.json';
  const fetchedBytes = new Blob([rawText]).size;

  let parsed: any;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      path: manifestPath,
      fileName,
      name: 'React template: Invalid manifest',
      description: '',
      nicheTags: ['React'],
      sizeBytes: fetchedBytes,
      status: 'Invalid',
      validatorReason: 'Invalid JSON format in oh-template.json.',
      blobSha,
      commitSha,
      templateType: 'react',
    };
  }

  const validation = validateReactTemplateManifest(parsed);
  const warnings = validation.warnings || [];
  if (!validation.valid || !validation.manifest) {
    return {
      path: manifestPath,
      fileName,
      name: 'React template: Invalid manifest',
      description: '',
      nicheTags: ['React'],
      sizeBytes: fetchedBytes,
      status: 'Invalid',
      validatorReason: validation.errors.join('; '),
      errors: validation.errors,
      warnings: warnings.length > 0 ? warnings : undefined,
      blobSha,
      commitSha,
      templateType: 'react',
      previewHost: validation.previewHost,
      requiresDomainConfirmation: validation.requiresDomainConfirmation,
    };
  }

  const existing = sourceTemplates.find((t) => t.source?.path === manifestPath);
  const existingGroupsJson = JSON.stringify(
    existing?.groups || existing?.manifest?.groups || []
  );
  const scannedGroupsJson = JSON.stringify(validation.manifest.groups || []);
  let status: TemplateScanStatus = 'New';
  if (existing) {
    if (existing.source?.blobSha === blobSha && existingGroupsJson === scannedGroupsJson) {
      status = 'Unchanged';
    } else {
      status = 'Update available';
    }
  }

  return {
    path: manifestPath,
    fileName,
    name: `React template: ${validation.manifest.name}`,
    description: validation.manifest.description || '',
    nicheTags: validation.manifest.tags || ['React', 'Config-driven'],
    sizeBytes: fetchedBytes,
    status,
    warnings: warnings.length > 0 ? warnings : undefined,
    blobSha,
    commitSha,
    html: '',
    templateType: 'react',
    manifest: validation.manifest,
    previewUrl: validation.manifest.previewUrl,
    previewHost: validation.previewHost,
    requiresDomainConfirmation: validation.requiresDomainConfirmation,
    existingTemplateId: existing?.id,
    existingVersion: existing?.version,
  };
}

/**
 * Scans a GitHub repository for templates:
 * 1. React-first raw fetch (0 api.github.com calls): tries raw.githubusercontent.com for
 *    oh-template.json and public/site.config.json directly.
 * 2. Fallback for HTML folders / non-root repos: makes ONE call to
 *    GET api.github.com/repos/{owner}/{repo}/git/trees/{branch}?recursive=1
 *    (reading x-ratelimit-* headers) and fetches all matched files via raw.githubusercontent.com.
 */
export async function scanGitHubTemplateSource(
  source: TemplateSource,
  existingTemplates: WebsiteTemplate[],
  options?: GitHubApiCallOptions
): Promise<GitHubScanResult> {
  const cleanFolder = (source.folder || '').trim().replace(/^\/+|\/+$/g, '');
  const prefix = cleanFolder.length > 0 ? `${cleanFolder}/` : '';
  const sourceTemplates = existingTemplates.filter(
    (t) => !t.archivedAt && t.source?.sourceId === source.id
  );

  // Step 1: React-first raw fetch (0 api.github.com requests)
  // Include cache-busting query param + cache: 'no-store' to bypass Fastly CDN's 5-min branch cache
  const scanBust = Date.now();
  const rawManifestPath = prefix ? `${prefix}oh-template.json` : 'oh-template.json';
  const rawSiteConfigPath = prefix ? `${prefix}public/site.config.json` : 'public/site.config.json';
  const rawManifestUrl = buildRawGitHubUrl(source.owner, source.repo, source.branch, rawManifestPath, scanBust);
  const rawSiteConfigUrl = buildRawGitHubUrl(source.owner, source.repo, source.branch, rawSiteConfigPath, scanBust);

  try {
    const [manifestRes, siteConfigRes] = await Promise.all([
      allowedFetch(rawManifestUrl, { cache: 'no-store' }, 'github'),
      allowedFetch(rawSiteConfigUrl, { cache: 'no-store' }, 'github').catch(() => null),
    ]);

    if (manifestRes.ok) {
      const rawText = await manifestRes.text();
      if (siteConfigRes && siteConfigRes.ok) {
        // Consume optional site.config.json cleanly without failing if malformed
        await siteConfigRes.text().catch(() => '');
      }

      const blobSha = await computeGitBlobSha1Hex(rawText);
      const headSha = source.branch || 'main';
      const item = buildScannedReactManifestItem({
        manifestPath: rawManifestPath,
        rawText,
        blobSha,
        commitSha: headSha,
        sourceTemplates,
      });

      const scannedItems: ScannedTemplateItem[] = [item];
      for (const existing of sourceTemplates) {
        if (existing.source?.path && existing.source.path !== rawManifestPath) {
          scannedItems.push({
            path: existing.source.path,
            fileName: existing.source.path.split('/').pop() || existing.source.path,
            name: existing.name,
            description: existing.description,
            nicheTags: existing.nicheTags,
            sizeBytes: 0,
            status: 'Missing in repo',
            validatorReason: 'Template file is no longer present in current repo branch.',
            existingTemplateId: existing.id,
            existingVersion: existing.version,
            blobSha: existing.source.blobSha,
            commitSha: existing.source.commitSha,
          });
        }
      }

      const validCount = scannedItems.filter(
        (i) => i.status === 'New' || i.status === 'Update available' || i.status === 'Unchanged'
      ).length;

      return {
        headSha,
        scannedAt: new Date().toISOString(),
        items: scannedItems,
        totalFound: scannedItems.length,
        validCount,
        ignoredHtmlCount: 0,
        diagnostics: {
          branch: source.branch,
          folder: cleanFolder,
          totalTreeFiles: 0,
          hasPackageJson: true,
          hasOhTemplateJson: true,
          ohTemplateJsonPath: rawManifestPath,
          ignoredHtmlCount: 0,
          apiRequestCount: 0,
          rawMode: true,
          hint: '',
        },
      };
    }
  } catch {
    // Non-fatal: fall back to single-call git/trees scan
  }

  // Step 2: Single api.github.com tree call fallback for HTML templates or non-root layouts
  const treeUrl = `https://api.github.com/repos/${encodeURIComponent(source.owner)}/${encodeURIComponent(source.repo)}/git/trees/${encodeURIComponent(source.branch)}?recursive=1`;

  let response: Response;
  try {
    response = await allowedFetch(
      treeUrl,
      {
        cache: 'no-store',
        headers: {
          Accept: 'application/vnd.github.v3+json',
          'User-Agent': 'OpenHoursConsole/1.0',
        },
      },
      'github'
    );
  } catch (err: any) {
    throw new Error(`Network error connecting to GitHub: ${err?.message || 'Unable to reach api.github.com'}`);
  }

  const initialRateLimit = extractGitHubRateLimitFromResponse(response);
  if (initialRateLimit) {
    options?.onRateLimitUpdate?.(initialRateLimit);
  }

  // Handle Rate Limiting & Not Found
  if (response.status === 404) {
    throw new Error('Repository not found or not public');
  }

  if (response.status === 403 || response.status === 429) {
    const responseText = await response.text();
    const rateLimit = extractGitHubRateLimitFromResponse(response, responseText);
    if (rateLimit) {
      options?.onRateLimitUpdate?.(rateLimit);
    }
    if (
      rateLimit &&
      (rateLimit.remaining === 0 ||
        response.status === 429 ||
        responseText.toLowerCase().includes('rate limit'))
    ) {
      const technicalDetails = [
        `HTTP ${response.status} ${response.statusText || ''}`.trim(),
        `Endpoint: ${treeUrl}`,
        `x-ratelimit-remaining: ${response.headers.get('x-ratelimit-remaining') ?? '0'}`,
        `x-ratelimit-reset: ${response.headers.get('x-ratelimit-reset') ?? 'unknown'} (${formatGitHubResetTime(rateLimit.resetAt)})`,
        responseText ? `Response: ${responseText.slice(0, 300)}` : '',
      ]
        .filter(Boolean)
        .join(' | ');
      throw new GitHubRateLimitError(rateLimit, technicalDetails);
    }
    throw new Error('Repository not found or not public');
  }

  if (!response.ok) {
    throw new Error(`GitHub API error (${response.status}): ${response.statusText}`);
  }

  const treeData = await response.json();
  const headSha = treeData.sha || source.branch || 'HEAD';
  const treeEntries: Array<{
    path: string;
    mode: string;
    type: string;
    sha: string;
    size?: number;
  }> = Array.isArray(treeData.tree) ? treeData.tree : [];

  // Check if repo has package.json or vite.config (app entry file indicators)
  const hasAppConfig = treeEntries.some((e) => {
    const p = e.path.toLowerCase();
    return p === 'package.json' || p.startsWith('vite.config');
  });

  // Check if repo has oh-template.json at repo root (React template repo)
  const hasRootOhTemplateJson = treeEntries.some(
    (e) => e.type === 'blob' && e.path.toLowerCase() === 'oh-template.json'
  );

  // Track HTML helper/test pages ignored in React template repos
  let ignoredHtmlCount = 0;

  // Filter HTML files under folder (if prefix provided; otherwise all HTML in repo)
  let htmlEntries = treeEntries.filter((entry) => {
    if (entry.type !== 'blob') return false;
    const lowerPath = entry.path.toLowerCase();
    if (!lowerPath.endsWith('.html') && !lowerPath.endsWith('.htm')) return false;

    const isRootIndex = lowerPath === 'index.html' || lowerPath === 'index.htm';
    // When package.json, vite.config, or root oh-template.json exists, root-level index.html is an app entry file
    if ((hasAppConfig || hasRootOhTemplateJson) && isRootIndex) {
      return false;
    }

    if (hasRootOhTemplateJson) {
      // In a React template repo, ignore HTML files from public/, src/, or any folder other than configured folder
      if (prefix && entry.path.startsWith(prefix)) {
        return true;
      }
      ignoredHtmlCount += 1;
      return false;
    }

    if (prefix) {
      return entry.path.startsWith(prefix);
    }
    return true;
  });

  if (htmlEntries.length > MAX_TREE_HTML_FILES) {
    htmlEntries = htmlEntries.slice(0, MAX_TREE_HTML_FILES);
  }

  const scannedItems: ScannedTemplateItem[] = [];

  for (let i = 0; i < htmlEntries.length; i += RAW_FETCH_BATCH_SIZE) {
    const chunk = htmlEntries.slice(i, i + RAW_FETCH_BATCH_SIZE);

    const chunkResults = await Promise.all(
      chunk.map(async (entry) => {
        const fileName = entry.path.split('/').pop() || entry.path;
        const sizeBytes = entry.size || 0;
        const basePath = entry.path.replace(/\.html?$/i, '');

        // 1. Initial size check
        if (sizeBytes > MAX_HTML_FILE_BYTES) {
          return {
            path: entry.path,
            fileName,
            name: humanizeFileName(entry.path),
            description: '',
            nicheTags: [],
            sizeBytes,
            status: 'Invalid' as TemplateScanStatus,
            validatorReason: `File exceeds 300 KB size limit (${(sizeBytes / 1024).toFixed(1)} KB).`,
            blobSha: entry.sha,
            commitSha: headSha,
          };
        }

        // 2. Fetch raw HTML content pinned to headSha
        const rawUrl = buildRawGitHubUrl(source.owner, source.repo, headSha, entry.path);

        let html = '';
        try {
          const rawRes = await allowedFetch(rawUrl, {}, 'github');
          if (!rawRes.ok) {
            return {
              path: entry.path,
              fileName,
              name: humanizeFileName(entry.path),
              description: '',
              nicheTags: [],
              sizeBytes,
              status: 'Invalid' as TemplateScanStatus,
              validatorReason: `Failed to fetch file from raw.githubusercontent.com (HTTP ${rawRes.status}).`,
              blobSha: entry.sha,
              commitSha: headSha,
            };
          }

          html = await rawRes.text();
        } catch (fetchErr: any) {
          return {
            path: entry.path,
            fileName,
            name: humanizeFileName(entry.path),
            description: '',
            nicheTags: [],
            sizeBytes,
            status: 'Invalid' as TemplateScanStatus,
            validatorReason: `Fetch error: ${fetchErr?.message || 'Network failure'}`,
            blobSha: entry.sha,
            commitSha: headSha,
          };
        }

        // Check fetched size
        const fetchedBytes = new Blob([html]).size;
        if (fetchedBytes > MAX_HTML_FILE_BYTES) {
          return {
            path: entry.path,
            fileName,
            name: humanizeFileName(entry.path),
            description: '',
            nicheTags: [],
            sizeBytes: fetchedBytes,
            status: 'Invalid' as TemplateScanStatus,
            validatorReason: `File exceeds 300 KB size limit (${(fetchedBytes / 1024).toFixed(1)} KB).`,
            blobSha: entry.sha,
            commitSha: headSha,
          };
        }

        // 3. Security & template validation
        const validation = validateTemplateHtml(html);
        if (!validation.valid) {
          return {
            path: entry.path,
            fileName,
            name: humanizeFileName(entry.path),
            description: '',
            nicheTags: [],
            sizeBytes: fetchedBytes,
            status: 'Invalid' as TemplateScanStatus,
            validatorReason: validation.errors.join('; '),
            errors: validation.errors,
            blobSha: entry.sha,
            commitSha: headSha,
          };
        }

        // 4. Metadata resolution: Sidecar JSON -> HTML comment -> humanized filename
        let templateName = humanizeFileName(entry.path);
        let templateDescription = '';
        let templateTags: string[] = [];

        const jsonEntry = treeEntries.find(
          (t) => t.type === 'blob' && t.path.toLowerCase() === `${basePath.toLowerCase()}.json`
        );
        if (jsonEntry && (jsonEntry.size || 0) <= MAX_JSON_SIDECAR_BYTES) {
          try {
            const jsonUrl = buildRawGitHubUrl(source.owner, source.repo, headSha, jsonEntry.path);
            const jsonRes = await allowedFetch(jsonUrl, {}, 'github');
            if (jsonRes.ok) {
              const jsonText = await jsonRes.text();
              const parsedMeta = parseSidecarJson(jsonText);
              if (parsedMeta) {
                if (parsedMeta.name) templateName = parsedMeta.name;
                if (parsedMeta.description) templateDescription = parsedMeta.description;
                if (parsedMeta.tags && parsedMeta.tags.length > 0) templateTags = parsedMeta.tags;
              }
            }
          } catch {
            // Non-fatal fallback
          }
        }

        const commentMeta = parseTemplateCommentMeta(html);
        if (commentMeta.name && templateName === humanizeFileName(entry.path)) {
          templateName = commentMeta.name;
        }
        if (commentMeta.description && !templateDescription) {
          templateDescription = commentMeta.description;
        }
        if (commentMeta.tags && templateTags.length === 0) {
          templateTags = commentMeta.tags;
        }

        // 5. Optional PNG thumbnail (max 200 KB)
        let thumbnailDataUrl: string | undefined;
        const pngEntry = treeEntries.find(
          (t) => t.type === 'blob' && t.path.toLowerCase() === `${basePath.toLowerCase()}.png`
        );
        if (pngEntry && (pngEntry.size || 0) <= MAX_THUMBNAIL_BYTES) {
          try {
            const pngUrl = buildRawGitHubUrl(source.owner, source.repo, headSha, pngEntry.path);
            const pngRes = await allowedFetch(pngUrl, {}, 'github');
            if (pngRes.ok) {
              const buffer = await pngRes.arrayBuffer();
              const bytes = new Uint8Array(buffer);
              if (bytes.length <= MAX_THUMBNAIL_BYTES && isValidPngBytes(bytes)) {
                let binary = '';
                const len = bytes.byteLength;
                for (let b = 0; b < len; b++) {
                  binary += String.fromCharCode(bytes[b]);
                }
                const b64 = btoa(binary);
                thumbnailDataUrl = `data:image/png;base64,${b64}`;
              }
            }
          } catch {
            // Ignore thumbnail failures
          }
        }

        // 6. Determine status: New, Update available, or Unchanged
        const existing = sourceTemplates.find((t) => t.source?.path === entry.path);
        let status: TemplateScanStatus = 'New';
        if (existing) {
          if (existing.source?.blobSha === entry.sha) {
            status = 'Unchanged';
          } else {
            status = 'Update available';
          }
        }

        return {
          path: entry.path,
          fileName,
          name: templateName,
          description: templateDescription,
          nicheTags: templateTags,
          sizeBytes: fetchedBytes,
          status,
          blobSha: entry.sha,
          commitSha: headSha,
          html,
          thumbnailDataUrl,
          existingTemplateId: existing?.id,
          existingVersion: existing?.version,
        };
      })
    );

    scannedItems.push(...chunkResults);
  }

  // Scan for oh-template.json at repo root OR in folder prefix
  const manifestCandidates = treeEntries.filter((entry) => {
    if (entry.type !== 'blob') return false;
    const p = entry.path.toLowerCase();
    return p === 'oh-template.json' || (prefix && p === `${prefix.toLowerCase()}oh-template.json`);
  });

  for (const entry of manifestCandidates) {
    const rawUrl = buildRawGitHubUrl(source.owner, source.repo, headSha, entry.path);
    try {
      const res = await allowedFetch(rawUrl, {}, 'github');
      if (!res.ok) {
        scannedItems.push({
          path: entry.path,
          fileName: entry.path.split('/').pop() || 'oh-template.json',
          name: 'React template: Invalid manifest',
          description: '',
          nicheTags: ['React'],
          sizeBytes: 0,
          status: 'Invalid',
          validatorReason: `Failed to fetch oh-template.json (HTTP ${res.status})`,
          blobSha: entry.sha,
          commitSha: headSha,
          templateType: 'react',
        });
        continue;
      }
      const rawText = await res.text();
      scannedItems.push(
        buildScannedReactManifestItem({
          manifestPath: entry.path,
          rawText,
          blobSha: entry.sha,
          commitSha: headSha,
          sourceTemplates,
        })
      );
    } catch (err: any) {
      scannedItems.push({
        path: entry.path,
        fileName: entry.path.split('/').pop() || 'oh-template.json',
        name: 'React template: Invalid manifest',
        description: '',
        nicheTags: ['React'],
        sizeBytes: 0,
        status: 'Invalid',
        validatorReason: err?.message || 'Error fetching oh-template.json',
        blobSha: entry.sha,
        commitSha: headSha,
        templateType: 'react',
      });
    }
  }

  // 7. Check for "Missing in repo" templates
  const repoPaths = new Set([
    ...htmlEntries.map((e) => e.path),
    ...manifestCandidates.map((e) => e.path),
  ]);
  for (const existing of sourceTemplates) {
    if (existing.source?.path && !repoPaths.has(existing.source.path)) {
      scannedItems.push({
        path: existing.source.path,
        fileName: existing.source.path.split('/').pop() || existing.source.path,
        name: existing.name,
        description: existing.description,
        nicheTags: existing.nicheTags,
        sizeBytes: 0,
        status: 'Missing in repo',
        validatorReason: 'Template file is no longer present in current repo branch.',
        existingTemplateId: existing.id,
        existingVersion: existing.version,
        blobSha: existing.source.blobSha,
        commitSha: existing.source.commitSha,
      });
    }
  }

  const validCount = scannedItems.filter(
    (item) => item.status === 'New' || item.status === 'Update available' || item.status === 'Unchanged'
  ).length;

  // Calculate diagnostic details
  const totalTreeFiles = treeEntries.filter((e) => e.type === 'blob').length;
  const hasPackageJson = treeEntries.some((e) => e.path.toLowerCase() === 'package.json');
  const ohTemplateEntry = treeEntries.find((e) => e.path.toLowerCase().endsWith('oh-template.json'));
  const hasOhTemplateJson = !!ohTemplateEntry;
  const ohTemplateJsonPath = ohTemplateEntry?.path;

  let hint = '';
  if (!hasOhTemplateJson && !hasPackageJson) {
    hint = 'This repository has no oh-template.json or package.json. Run the config-driven conversion prompt in AI Studio first or connect a repository containing templates.';
  } else if (!hasOhTemplateJson && hasPackageJson) {
    hint = 'This repository has no oh-template.json. Run the config-driven conversion prompt in AI Studio first.';
  } else if (hasOhTemplateJson && manifestCandidates.length === 0) {
    hint = `Found oh-template.json at "${ohTemplateJsonPath}", but the scan folder was set to "${cleanFolder}". Clear the folder field or update it to match the manifest location.`;
  } else if (cleanFolder && htmlEntries.length === 0 && manifestCandidates.length === 0) {
    hint = `No templates found under folder "${cleanFolder}". Check that HTML templates exist in this folder, or leave the folder field empty for React templates (manifest at repo root).`;
  } else if (scannedItems.length === 0) {
    hint = `No templates matched in branch "${source.branch}". Verify your folder setting or add oh-template.json at the repository root.`;
  }

  const diagnostics: ScanDiagnostics = {
    branch: source.branch,
    folder: cleanFolder,
    totalTreeFiles,
    hasPackageJson,
    hasOhTemplateJson,
    ohTemplateJsonPath,
    ignoredHtmlCount,
    apiRequestCount: 1,
    rawMode: false,
    hint,
  };

  return {
    headSha,
    scannedAt: new Date().toISOString(),
    items: scannedItems,
    totalFound: scannedItems.length,
    validCount,
    ignoredHtmlCount,
    diagnostics,
  };
}

