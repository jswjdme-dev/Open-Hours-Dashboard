import {
  ManifestField,
  ManifestFieldType,
  ManifestGroup,
  ManifestListField,
  ReactTemplateManifest,
  WebsiteTemplateSection,
  WebsiteTemplateVariantGroup,
} from '../types/index.ts';
import { validatePreviewUrl } from './customWebsiteValidation.ts';

export const ALLOWED_FIELD_TYPES: readonly ManifestFieldType[] = [
  'text',
  'textarea',
  'email',
  'url',
  'tel',
  'number',
  'color',
  'select',
  'boolean',
  'image',
  'list',
] as const;

export const MAX_FIELDS_LIMIT = 200;
export const MAX_LISTS_LIMIT = 20;
export const MAX_GROUPS_LIMIT = 30;
export const MAX_PAYLOAD_BYTES = 6 * 1024 * 1024; // 6 MB
export const HANDSHAKE_TIMEOUT_MS = 8000;
export const HANDSHAKE_TIMEOUT_MESSAGE =
  'No response: the template did not answer. Check the preview URL and that the template includes the OH message listener.';

export interface ManifestValidationOptions {
  confirmedExternalDomain?: boolean;
}

export interface ManifestValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  manifest?: ReactTemplateManifest;
  requiresDomainConfirmation?: boolean;
  previewHost?: string;
}

/**
 * Validates a React template manifest (oh-template.json) strictly according to schema:
 * - schemaVersion: 1
 * - Field types from allowed list
 * - Max 200 fields total
 * - Max 20 lists total
 * - Max string lengths
 * - previewUrl https only
 * - Lists exact failing fields for all validation errors
 */
export function validateReactTemplateManifest(
  data: unknown,
  options?: ManifestValidationOptions
): ManifestValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { valid: false, errors: ['Manifest must be a valid JSON object.'], warnings: [] };
  }

  const raw = data as Record<string, any>;

  // 1. schemaVersion
  if (raw.schemaVersion !== 1) {
    errors.push('Field "schemaVersion": schemaVersion must be exactly 1.');
  }

  // 2. name
  if (typeof raw.name !== 'string' || !raw.name.trim()) {
    errors.push('Field "name": Template name is required.');
  } else if (raw.name.trim().length > 100) {
    errors.push('Field "name": Template name cannot exceed 100 characters.');
  }

  // 3. description
  if (raw.description !== undefined) {
    if (typeof raw.description !== 'string') {
      errors.push('Field "description": Template description must be a string.');
    } else if (raw.description.length > 500) {
      errors.push('Field "description": Template description cannot exceed 500 characters.');
    }
  }

  // 4. previewUrl
  let previewHost: string | undefined = undefined;
  let requiresDomainConfirmation = false;
  if (!raw.previewUrl || typeof raw.previewUrl !== 'string') {
    errors.push('Field "previewUrl": previewUrl is required (must start with https://).');
  } else {
    const urlValidation = validatePreviewUrl(raw.previewUrl);
    if (!urlValidation.valid) {
      errors.push(`Field "previewUrl": ${urlValidation.error || 'Must be a valid HTTPS URL.'}`);
    } else {
      try {
        previewHost = new URL(raw.previewUrl).hostname;
      } catch {}
      if (!urlValidation.isAllowedDomain) {
        requiresDomainConfirmation = true;
      }
    }
  }

  // 5. fields
  if (!Array.isArray(raw.fields)) {
    errors.push('Field "fields": fields must be an array.');
  }

  const fieldsList: ManifestField[] = Array.isArray(raw.fields) ? raw.fields : [];
  const listsList: ManifestListField[] = Array.isArray(raw.lists) ? raw.lists : [];

  // Count total fields (top-level fields + fields in lists)
  let totalFieldCount = fieldsList.length;
  listsList.forEach((l) => {
    if (Array.isArray(l.itemFields)) {
      totalFieldCount += l.itemFields.length;
    }
  });

  if (totalFieldCount > MAX_FIELDS_LIMIT) {
    errors.push(`Field "fields": Total field count (${totalFieldCount}) exceeds maximum limit of ${MAX_FIELDS_LIMIT}.`);
  }

  // Validate top-level fields
  fieldsList.forEach((field, idx) => {
    if (!field || typeof field !== 'object') {
      errors.push(`Field "fields[${idx}]": Field at index ${idx} is not an object.`);
      return;
    }
    const key = typeof field.key === 'string' ? field.key.trim() : '';
    if (!key) {
      errors.push(`Field "fields[${idx}].key": Field at index ${idx} is missing a key.`);
    } else if (key.length > 100) {
      errors.push(`Field "fields[${key}].key": Field key cannot exceed 100 characters.`);
    }

    const label = typeof field.label === 'string' ? field.label.trim() : '';
    if (!label) {
      errors.push(`Field "fields[${key || idx}].label": Field is missing a label.`);
    } else if (label.length > 100) {
      errors.push(`Field "fields[${key || idx}].label": Field label cannot exceed 100 characters.`);
    }

    if (!ALLOWED_FIELD_TYPES.includes(field.type)) {
      errors.push(
        `Field "fields[${key || idx}].type": Field has invalid type "${field.type}". Allowed types: ${ALLOWED_FIELD_TYPES.join(', ')}.`
      );
    }

    if (field.type === 'select') {
      if (!Array.isArray(field.options) || field.options.length === 0) {
        warnings.push(
          `Field "${key || `fields[${idx}]`}": Select field is missing options. Falling back to text input.`
        );
      } else {
        // Accept options as string[] and normalize
        field.options = field.options.map((opt: any) =>
          typeof opt === 'string'
            ? opt
            : typeof opt === 'object' && opt !== null
            ? String(opt.value ?? opt.label ?? '')
            : String(opt)
        );
        if (field.options.length > 50) {
          errors.push(`Field "fields[${key}].options": Select field cannot have more than 50 options.`);
        }
      }
    }
  });

  // Validate lists
  if (raw.lists !== undefined) {
    if (!Array.isArray(raw.lists)) {
      errors.push('Field "lists": lists must be an array.');
    } else if (raw.lists.length > MAX_LISTS_LIMIT) {
      errors.push(`Field "lists": Cannot define more than ${MAX_LISTS_LIMIT} lists in a template manifest.`);
    } else {
      raw.lists.forEach((lst: any, lIdx: number) => {
        if (!lst || typeof lst !== 'object') {
          errors.push(`Field "lists[${lIdx}]": List at index ${lIdx} is not an object.`);
          return;
        }
        const lKey = typeof lst.key === 'string' ? lst.key.trim() : '';
        if (!lKey) {
          errors.push(`Field "lists[${lIdx}].key": List at index ${lIdx} is missing a key.`);
        }
        const lLabel = typeof lst.label === 'string' ? lst.label.trim() : '';
        if (!lLabel) {
          errors.push(`Field "lists[${lKey || lIdx}].label": List is missing a label.`);
        }
        if (!Array.isArray(lst.itemFields) || lst.itemFields.length === 0) {
          errors.push(`Field "lists[${lKey}].itemFields": List must have a non-empty itemFields array.`);
        } else {
          // Check for string-array list: itemFields has a single entry with key ""
          const isStringArray =
            lst.itemFields.length === 1 &&
            typeof lst.itemFields[0].key === 'string' &&
            lst.itemFields[0].key.trim() === '';

          if (isStringArray) {
            const subField = lst.itemFields[0];
            if (subField.type && !ALLOWED_FIELD_TYPES.includes(subField.type)) {
              errors.push(
                `Field "lists[${lKey}].itemFields[0].type": Item field has invalid type "${subField.type}". Allowed types: ${ALLOWED_FIELD_TYPES.join(', ')}.`
              );
            }
          } else {
            lst.itemFields.forEach((subField: any, subIdx: number) => {
              const subKey = typeof subField.key === 'string' ? subField.key.trim() : '';
              if (!subKey) {
                errors.push(`Field "lists[${lKey}].itemFields[${subIdx}].key": Item field at index ${subIdx} is missing a key.`);
              }
              if (!ALLOWED_FIELD_TYPES.includes(subField.type)) {
                errors.push(
                  `Field "lists[${lKey}].itemFields[${subKey || subIdx}].type": Item field has invalid type "${subField.type}". Allowed types: ${ALLOWED_FIELD_TYPES.join(', ')}.`
                );
              }
            });
          }
        }
      });
    }
  }

  // Validate groups if present (up to 30 groups)
  let normalizedGroups: ManifestGroup[] | undefined = undefined;
  if (raw.groups !== undefined) {
    if (!Array.isArray(raw.groups)) {
      errors.push('Field "groups": groups must be an array.');
    } else if (raw.groups.length > MAX_GROUPS_LIMIT) {
      errors.push(`Field "groups": Cannot define more than ${MAX_GROUPS_LIMIT} groups in a template manifest.`);
    } else {
      const seenGroupIds = new Set<string>();
      const parsedGroups: ManifestGroup[] = [];
      raw.groups.forEach((grp: any, gIdx: number) => {
        if (!grp || typeof grp !== 'object' || Array.isArray(grp)) {
          errors.push(`Field "groups[${gIdx}]": Group at index ${gIdx} is not an object.`);
          return;
        }
        const gid = typeof grp.id === 'string' ? grp.id.trim() : '';
        if (!gid) {
          errors.push(`Field "groups[${gIdx}].id": Group at index ${gIdx} is missing an id.`);
        } else if (seenGroupIds.has(gid)) {
          warnings.push(`Group "${gid}": Duplicate group id found; using the first definition.`);
          return;
        } else {
          seenGroupIds.add(gid);
        }

        const gLabel = typeof grp.label === 'string' ? grp.label.trim() : '';
        if (!gLabel) {
          errors.push(`Field "groups[${gid || gIdx}].label": Group is missing a label.`);
        }

        if (grp.description !== undefined && typeof grp.description !== 'string') {
          errors.push(`Field "groups[${gid || gIdx}].description": Group description must be a string.`);
        }

        if (grp.order !== undefined && (typeof grp.order !== 'number' || !Number.isFinite(grp.order))) {
          errors.push(`Field "groups[${gid || gIdx}].order": Group order must be a finite number.`);
        }

        if (gid && gLabel) {
          parsedGroups.push({
            id: gid,
            label: gLabel,
            description: typeof grp.description === 'string' ? grp.description.trim() : undefined,
            order: typeof grp.order === 'number' && Number.isFinite(grp.order) ? grp.order : gIdx,
          });
        }
      });
      if (parsedGroups.length > 0) {
        normalizedGroups = parsedGroups;
      }
    }
  }

  // Validate sections if present
  if (raw.sections !== undefined) {
    if (!Array.isArray(raw.sections)) {
      errors.push('Field "sections": sections must be an array.');
    } else {
      raw.sections.forEach((sec: any, sIdx: number) => {
        if (!sec || typeof sec.id !== 'string' || !sec.id.trim()) {
          errors.push(`Field "sections[${sIdx}].id": Section at index ${sIdx} is missing a valid id.`);
        }
      });
    }
  }

  // Validate variants if present
  if (raw.variants !== undefined) {
    if (!Array.isArray(raw.variants)) {
      errors.push('Field "variants": variants must be an array.');
    } else {
      raw.variants.forEach((v: any, vIdx: number) => {
        if (!v || typeof v.group !== 'string' || !v.group.trim()) {
          errors.push(`Field "variants[${vIdx}].group": Variant group at index ${vIdx} is missing a group name.`);
        }
        if (!Array.isArray(v.options)) {
          errors.push(`Field "variants[${v?.group || vIdx}].options": Variant group options must be an array.`);
        }
      });
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors, warnings, requiresDomainConfirmation, previewHost };
  }

  const normalizedFields: ManifestField[] = fieldsList.map((f: any) => ({
    ...f,
    key: typeof f.key === 'string' ? f.key.trim() : f.key,
    label: typeof f.label === 'string' ? f.label.trim() : f.label,
    group: typeof f.group === 'string' ? f.group.trim() : f.group,
    help: typeof f.help === 'string' ? f.help.trim() : undefined,
    description: typeof f.description === 'string' ? f.description.trim() : undefined,
  }));

  const normalizedLists: ManifestListField[] = listsList.map((l: any) => ({
    ...l,
    key: typeof l.key === 'string' ? l.key.trim() : l.key,
    label: typeof l.label === 'string' ? l.label.trim() : l.label,
    group: typeof l.group === 'string' ? l.group.trim() : undefined,
    help: typeof l.help === 'string' ? l.help.trim() : undefined,
    description: typeof l.description === 'string' ? l.description.trim() : undefined,
    itemLabelField: typeof l.itemLabelField === 'string' && l.itemLabelField.trim() ? l.itemLabelField.trim() : undefined,
    itemFields: Array.isArray(l.itemFields)
      ? l.itemFields.map((sf: any) => ({
          ...sf,
          key: typeof sf.key === 'string' ? sf.key.trim() : sf.key,
          label: typeof sf.label === 'string' ? sf.label.trim() : sf.label,
          help: typeof sf.help === 'string' ? sf.help.trim() : undefined,
          description: typeof sf.description === 'string' ? sf.description.trim() : undefined,
        }))
      : [],
  }));

  const manifest: ReactTemplateManifest = {
    schemaVersion: 1,
    name: raw.name.trim(),
    description: raw.description ? raw.description.trim() : undefined,
    previewUrl: raw.previewUrl.trim(),
    groups: normalizedGroups,
    fields: normalizedFields,
    lists: normalizedLists.length > 0 ? normalizedLists : undefined,
    sections: Array.isArray(raw.sections) ? raw.sections : undefined,
    variants: Array.isArray(raw.variants) ? raw.variants : undefined,
    tags: Array.isArray(raw.tags) ? raw.tags : undefined,
    defaultConfig: raw.defaultConfig && typeof raw.defaultConfig === 'object' ? raw.defaultConfig : undefined,
  };

  return { valid: true, errors: [], warnings, manifest, requiresDomainConfirmation, previewHost };
}

/**
 * Returns true if a list field defines a string-array list (single itemField with key "").
 */
export function isStringArrayList(list: ManifestListField): boolean {
  return (
    Array.isArray(list.itemFields) &&
    list.itemFields.length === 1 &&
    typeof list.itemFields[0].key === 'string' &&
    list.itemFields[0].key.trim() === ''
  );
}

/**
 * Calculates payload size in bytes when serialized to JSON.
 */
export function calculateConfigPayloadSize(config: Record<string, any>): number {
  try {
    const jsonStr = JSON.stringify(config);
    return new Blob([jsonStr]).size;
  } catch {
    return 0;
  }
}

/**
 * Returns true if payload is within the 6 MB postMessage limit.
 */
export function isPayloadWithinLimit(config: Record<string, any>): boolean {
  return calculateConfigPayloadSize(config) <= MAX_PAYLOAD_BYTES;
}

/**
 * Validates a postMessage handshake event from an iframe.
 * Strictly verifies that the message sender is the expected iframe window
 * and has type 'OH_READY' with version 1.
 */
export function validateHandshakeMessage(
  event: { data: any; source: any },
  expectedContentWindow: any
): boolean {
  if (!expectedContentWindow) return false;
  if (event.source !== expectedContentWindow) return false;
  if (!event.data || typeof event.data !== 'object') return false;
  return (
    event.data.type === 'OH_READY' &&
    (event.data.version === 1 || event.data.version === undefined)
  );
}

export interface ParsedAppliedMessage {
  valid: boolean;
  appliedCount: number;
  appliedKeys: string[];
  rejectedKeys: string[];
}

/**
 * Validates and normalizes an OH_APPLIED reply message from the template iframe.
 */
export function parseAppliedMessage(
  event: { data: any; source: any },
  expectedContentWindow: any
): ParsedAppliedMessage {
  if (!expectedContentWindow || event.source !== expectedContentWindow) {
    return { valid: false, appliedCount: 0, appliedKeys: [], rejectedKeys: [] };
  }
  if (!event.data || typeof event.data !== 'object') {
    return { valid: false, appliedCount: 0, appliedKeys: [], rejectedKeys: [] };
  }
  const d = event.data as Record<string, any>;
  if (d.type !== 'OH_APPLIED' || (d.version !== 1 && d.version !== undefined)) {
    return { valid: false, appliedCount: 0, appliedKeys: [], rejectedKeys: [] };
  }

  const rawAppliedKeys = Array.isArray(d.appliedKeys)
    ? d.appliedKeys
    : Array.isArray(d.applied)
    ? d.applied
    : Array.isArray(d.keys)
    ? d.keys
    : [];
  const appliedKeys = rawAppliedKeys.map((k: any) => String(k));

  const appliedCount =
    typeof d.appliedCount === 'number' && Number.isFinite(d.appliedCount)
      ? d.appliedCount
      : typeof d.count === 'number' && Number.isFinite(d.count)
      ? d.count
      : typeof d.applied === 'number' && Number.isFinite(d.applied)
      ? d.applied
      : appliedKeys.length;

  const rawRejected = Array.isArray(d.rejectedKeys)
    ? d.rejectedKeys
    : Array.isArray(d.rejected)
    ? d.rejected
    : [];
  const rejectedKeys = rawRejected
    .map((item: any) => {
      if (typeof item === 'string') return item;
      if (item && typeof item === 'object') {
        const key = item.key ?? item.path ?? item.field ?? '';
        const reason = item.reason ?? item.error ?? '';
        if (key && reason) return `${key} (${reason})`;
        return String(key || reason || JSON.stringify(item));
      }
      return String(item ?? '');
    })
    .filter((s: string) => s.length > 0);

  return {
    valid: true,
    appliedCount,
    appliedKeys,
    rejectedKeys,
  };
}

/**
 * Splits a dot/bracket config path (e.g. "services.0.title", "services[0].title", "tags.0")
 * into typed segments where non-negative integer segments after root become array indexes.
 */
export function parsePathSegments(path: string): Array<string | number> {
  if (!path) return [];
  const normalized = path.replace(/\[(\d+)\]/g, '.$1');
  const rawParts = normalized.split('.').filter((p) => p.length > 0);
  return rawParts.map((seg, idx) => {
    if (idx > 0 && /^(0|[1-9]\d*)$/.test(seg)) {
      return Number(seg);
    }
    return seg;
  });
}

/**
 * Helper to get a value from a nested or flat object using a dot-path or array-index path.
 */
export function getNestedValue(obj: Record<string, any> | undefined, path: string): any {
  if (!obj || !path) return undefined;
  if (Object.prototype.hasOwnProperty.call(obj, path) && obj[path] !== undefined) {
    return obj[path];
  }

  const segments = parsePathSegments(path);
  let curr: any = obj;
  for (const seg of segments) {
    if (curr === null || curr === undefined || typeof curr !== 'object') {
      return undefined;
    }
    curr = curr[seg as any];
  }
  return curr;
}

/**
 * Checks if a nested path explicitly exists in an object (even if its value is "", false, 0, or []).
 */
export function hasNestedPath(obj: Record<string, any> | undefined, path: string): boolean {
  if (!obj || !path) return false;
  if (Object.prototype.hasOwnProperty.call(obj, path) && obj[path] !== undefined) {
    return true;
  }
  const segments = parsePathSegments(path);
  let curr: any = obj;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (curr === null || curr === undefined || typeof curr !== 'object') {
      return false;
    }
    if (typeof seg === 'number') {
      if (!Array.isArray(curr) || seg < 0 || seg >= curr.length || curr[seg] === undefined) {
        return false;
      }
      curr = curr[seg];
    } else {
      if (Array.isArray(curr) || !Object.prototype.hasOwnProperty.call(curr, seg)) {
        return false;
      }
      curr = curr[seg];
    }
  }
  return curr !== undefined;
}

/**
 * Helper to set a value in a nested object/array using a dot-path or array-index path.
 */
export function setNestedValue(obj: Record<string, any>, path: string, value: any): Record<string, any> {
  const segments = parsePathSegments(path);
  if (segments.length === 0) return { ...obj };

  const result: Record<string, any> = { ...obj };
  let curr: any = result;

  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i];
    const nextSeg = segments[i + 1];
    const nextNeedsArray = typeof nextSeg === 'number';
    const existing = curr[seg];

    if (nextNeedsArray) {
      curr[seg] = Array.isArray(existing) ? [...existing] : [];
    } else {
      curr[seg] = isPlainObject(existing) ? { ...existing } : {};
    }
    curr = curr[seg];
  }

  curr[segments[segments.length - 1]] = value;
  return result;
}

function isPlainObject(val: unknown): val is Record<string, any> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function deepMergeConfig(target: any, source: any): any {
  if (Array.isArray(target) && Array.isArray(source)) {
    const maxLen = Math.max(target.length, source.length);
    const outArr: any[] = [];
    for (let i = 0; i < maxLen; i++) {
      const sVal = source[i];
      const tVal = target[i];
      if (sVal === undefined) {
        outArr[i] = tVal;
      } else if ((isPlainObject(tVal) && isPlainObject(sVal)) || (Array.isArray(tVal) && Array.isArray(sVal))) {
        outArr[i] = deepMergeConfig(tVal, sVal);
      } else {
        outArr[i] = sVal;
      }
    }
    return outArr;
  }
  if (isPlainObject(target) && isPlainObject(source)) {
    const out: Record<string, any> = { ...target };
    for (const [k, v] of Object.entries(source)) {
      if ((isPlainObject(v) && isPlainObject(out[k])) || (Array.isArray(v) && Array.isArray(out[k]))) {
        out[k] = deepMergeConfig(out[k], v);
      } else {
        out[k] = v;
      }
    }
    return out;
  }
  return source;
}

/**
 * Recursively converts any object (including legacy objects with flat dot-keys and array indexes)
 * into a strictly nested object with zero flat dot-keys and proper arrays.
 */
export function normalizeToNestedConfig(obj: Record<string, any> | undefined): Record<string, any> {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return {};
  }

  let out: Record<string, any> = {};

  for (const [key, rawVal] of Object.entries(obj)) {
    if (rawVal === undefined) continue;

    let normalizedVal = rawVal;
    if (Array.isArray(rawVal)) {
      normalizedVal = rawVal.map((item) =>
        isPlainObject(item) ? normalizeToNestedConfig(item) : item
      );
    } else if (isPlainObject(rawVal)) {
      normalizedVal = normalizeToNestedConfig(rawVal);
    }

    if (key.includes('.') || /\[\d+\]/.test(key)) {
      const nestedChunk = setNestedValue({}, key, normalizedVal);
      out = deepMergeConfig(out, nestedChunk);
    } else if (
      (isPlainObject(normalizedVal) && isPlainObject(out[key])) ||
      (Array.isArray(normalizedVal) && Array.isArray(out[key]))
    ) {
      out[key] = deepMergeConfig(out[key], normalizedVal);
    } else {
      out[key] = normalizedVal;
    }
  }

  return out;
}

/**
 * Counts leaf keys / configured fields in a nested outbound config object.
 */
export function countOutboundConfigKeys(obj: any): number {
  if (obj === undefined || obj === null) return 0;
  if (Array.isArray(obj)) {
    if (obj.length === 0) return 1;
    return obj.reduce((acc: number, item: any) => acc + countOutboundConfigKeys(item), 0);
  }
  if (isPlainObject(obj)) {
    const entries = Object.entries(obj);
    if (entries.length === 0) return 0;
    return entries.reduce((acc: number, [, val]) => acc + countOutboundConfigKeys(val), 0);
  }
  return 1;
}

function areValuesEqual(a: any, b: any): boolean {
  if (a === b) return true;
  if (a === null || b === null || a === undefined || b === undefined) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((item, idx) => areValuesEqual(item, b[idx]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    return keysA.every((k) => Object.prototype.hasOwnProperty.call(b, k) && areValuesEqual(a[k], b[k]));
  }
  return false;
}

function coerceManifestFieldValue(field: ManifestField, val: any): any {
  switch (field.type) {
    case 'boolean':
      return Boolean(val);
    case 'number': {
      if (val === '' || val === null || val === undefined) return '';
      if (typeof val === 'number') return Number.isFinite(val) ? val : '';
      const num = Number(val);
      return Number.isFinite(num) ? num : '';
    }
    case 'text':
    case 'textarea':
    case 'email':
    case 'url':
    case 'tel':
    case 'color':
    case 'select':
    case 'image':
    default:
      return val === undefined || val === null ? '' : String(val);
  }
}

function isImplicitEmptyFieldValue(field: ManifestField, val: any): boolean {
  switch (field.type) {
    case 'boolean':
      return val === false || val === undefined;
    case 'number':
      return val === 0 || val === '' || val === undefined;
    case 'color':
      return val === '#111111' || val === '' || val === undefined;
    default:
      return val === '' || val === undefined;
  }
}

/**
 * Returns the manifest default for a field if defined in field.defaultValue or manifest.defaultConfig.
 */
export function getManifestFieldDefault(
  field: ManifestField,
  manifest?: ReactTemplateManifest
): any {
  if (field.defaultValue !== undefined) return field.defaultValue;
  if (manifest?.defaultConfig) {
    const normDefaults = normalizeToNestedConfig(manifest.defaultConfig);
    const val = getNestedValue(normDefaults, field.key);
    if (val !== undefined) return val;
  }
  return undefined;
}

/**
 * Collects manifest field and list keys that are explicitly present in a saved config object.
 * Used when reopening a saved project so edited values AND deliberately cleared "" fields remain tracked.
 */
export function extractExplicitConfigPaths(
  savedConfig: Record<string, any> | undefined,
  manifest?: ReactTemplateManifest
): Set<string> {
  const paths = new Set<string>();
  if (!savedConfig || !manifest) return paths;

  const norm = normalizeToNestedConfig(savedConfig);
  manifest.fields.forEach((field) => {
    if (hasNestedPath(norm, field.key)) {
      paths.add(field.key);
    }
  });

  if (manifest.lists) {
    manifest.lists.forEach((lst) => {
      if (hasNestedPath(norm, lst.key)) {
        paths.add(lst.key);
      }
    });
  }

  return paths;
}

/**
 * Builds the exact config object sent to a React template iframe (OH_CONFIG) and persisted in reactConfig:
 * - Strictly nested object following manifest keys (never flat dot-keys).
 * - Object lists become arrays of objects; string-array lists become string[].
 * - Images stay data URLs or https strings; booleans and numbers preserve their type.
 * - Untouched fields equal to manifest default are omitted.
 * - Deliberately cleared fields (empty string when touched) ARE sent as "".
 */
export function buildReactOutboundConfig(
  manifest: ReactTemplateManifest | undefined,
  formConfig: Record<string, any> | undefined,
  touchedKeys?: Set<string>
): Record<string, any> {
  const normalizedInput = normalizeToNestedConfig(formConfig);
  if (!manifest) {
    return normalizedInput;
  }

  let outbound: Record<string, any> = {};
  const normDefaultConfig = normalizeToNestedConfig(manifest.defaultConfig);
  const manifestFieldKeys = new Set<string>();
  const manifestListKeys = new Set<string>();

  manifest.fields.forEach((field) => {
    manifestFieldKeys.add(field.key);
    const rawVal = getNestedValue(normalizedInput, field.key);
    const isTouched = touchedKeys ? touchedKeys.has(field.key) : false;
    const manifestDefault = getManifestFieldDefault(field, manifest);

    if (isTouched) {
      outbound = setNestedValue(outbound, field.key, coerceManifestFieldValue(field, rawVal));
      return;
    }

    // Untouched field: omit if undefined or equal to manifest default
    if (rawVal === undefined) {
      return;
    }

    const coercedVal = coerceManifestFieldValue(field, rawVal);
    if (manifestDefault !== undefined) {
      const coercedDefault = coerceManifestFieldValue(field, manifestDefault);
      if (areValuesEqual(coercedVal, coercedDefault)) {
        return;
      }
      outbound = setNestedValue(outbound, field.key, coercedVal);
      return;
    }

    // No explicit manifest default: omit implicit empty/zero/false/#111111 defaults when untouched
    if (isImplicitEmptyFieldValue(field, coercedVal)) {
      return;
    }

    outbound = setNestedValue(outbound, field.key, coercedVal);
  });

  if (manifest.lists) {
    manifest.lists.forEach((lst) => {
      manifestListKeys.add(lst.key);
      const rawList = getNestedValue(normalizedInput, lst.key);
      const isTouched = touchedKeys ? touchedKeys.has(lst.key) : false;
      const defaultFromCfg = getNestedValue(normDefaultConfig, lst.key);
      const effectiveDefault = Array.isArray(defaultFromCfg) ? defaultFromCfg : [];

      const formatList = (listVal: any): any[] => {
        const arr = Array.isArray(listVal) ? listVal : [];
        if (isStringArrayList(lst)) {
          return arr.map((item) => (typeof item === 'string' ? item : String(item ?? '')));
        }
        return arr.map((item) => {
          const normItem = isPlainObject(item) ? normalizeToNestedConfig(item) : {};
          let formattedItem: Record<string, any> = { ...normItem };
          lst.itemFields.forEach((subField) => {
            const subVal = getNestedValue(normItem, subField.key);
            if (subVal !== undefined) {
              formattedItem = setNestedValue(
                formattedItem,
                subField.key,
                coerceManifestFieldValue(subField, subVal)
              );
            }
          });
          return formattedItem;
        });
      };

      if (!isTouched) {
        if (rawList === undefined) return;
        const formatted = formatList(rawList);
        if (areValuesEqual(formatted, effectiveDefault)) return;
        outbound = setNestedValue(outbound, lst.key, formatted);
        return;
      }

      outbound = setNestedValue(outbound, lst.key, formatList(rawList));
    });
  }

  // Preserve layout variant selections if present and non-default
  if (isPlainObject(normalizedInput.layout)) {
    Object.entries(normalizedInput.layout).forEach(([varKey, varVal]) => {
      const fullKey = `layout.${varKey}`;
      if (!manifestFieldKeys.has(fullKey) && !manifestListKeys.has(fullKey) && varVal !== undefined) {
        const defaultVar = getNestedValue(normDefaultConfig, fullKey);
        if (touchedKeys?.has(fullKey) || !areValuesEqual(varVal, defaultVar)) {
          outbound = setNestedValue(outbound, fullKey, varVal);
        }
      }
    });
  }

  // Preserve any extra non-manifest keys present in normalizedInput (e.g. saved legacy keys)
  const preserveExtraKeys = (inputObj: Record<string, any>, prefix = '') => {
    Object.entries(inputObj).forEach(([k, val]) => {
      if (val === undefined) return;
      const fullKey = prefix ? `${prefix}.${k}` : k;
      if (fullKey === 'layout' || manifestFieldKeys.has(fullKey) || manifestListKeys.has(fullKey)) {
        return;
      }
      if (isPlainObject(val)) {
        preserveExtraKeys(val, fullKey);
      } else if (!hasNestedPath(outbound, fullKey)) {
        // Only copy extra key if it doesn't belong to an untouched manifest field/list
        const isSubOfManifestField = Array.from(manifestFieldKeys).some(
          (mk) => mk === fullKey || mk.startsWith(`${fullKey}.`)
        );
        const isSubOfManifestList = Array.from(manifestListKeys).some(
          (lk) => lk === fullKey || fullKey.startsWith(`${lk}.`)
        );
        if (!isSubOfManifestField && !isSubOfManifestList) {
          outbound = setNestedValue(outbound, fullKey, val);
        }
      }
    });
  };
  preserveExtraKeys(normalizedInput);

  return outbound;
}

/**
 * Extracts default configuration object from a manifest.
 * Can optionally take a client record to prefill matching fields.
 */
export function extractDefaultConfig(
  manifest: ReactTemplateManifest,
  clientRecord?: any
): Record<string, any> {
  let config: Record<string, any> = manifest.defaultConfig
    ? normalizeToNestedConfig(manifest.defaultConfig)
    : {};

  // Fill field defaults
  manifest.fields.forEach((field) => {
    const existingVal = getNestedValue(config, field.key);
    if (existingVal === undefined) {
      let defaultVal = field.defaultValue;
      if (defaultVal === undefined) {
        switch (field.type) {
          case 'boolean':
            defaultVal = false;
            break;
          case 'number':
            defaultVal = 0;
            break;
          case 'color':
            defaultVal = '#111111';
            break;
          case 'select':
            defaultVal = field.options && field.options.length > 0 ? field.options[0] : '';
            break;
          default:
            defaultVal = '';
        }
      }
      config = setNestedValue(config, field.key, defaultVal);
    }
  });

  // Fill list defaults
  if (manifest.lists) {
    manifest.lists.forEach((list) => {
      const existingList = getNestedValue(config, list.key);
      if (!Array.isArray(existingList)) {
        config = setNestedValue(config, list.key, []);
      }
    });
  }

  // Pre-fill from client record if provided
  if (clientRecord) {
    config = applyClientRecordToConfig(config, clientRecord);
  }

  return config;
}

/**
 * Copies values from client record into matching config fields.
 */
export function applyClientRecordToConfig(
  currentConfig: Record<string, any>,
  client: any
): Record<string, any> {
  let config = normalizeToNestedConfig(currentConfig);

  const mappings: Record<string, any> = {
    'details.businessName': client.businessName,
    'details.phone': client.phone,
    'details.email': client.email || client.portalUserEmail,
    'details.address': client.city ? `${client.city}, ${client.country || 'Ireland'}` : client.country,
    'assets.logo': client.logoDataUrl,
  };

  Object.entries(mappings).forEach(([key, val]) => {
    if (val !== undefined && val !== null && val !== '') {
      config = setNestedValue(config, key, val);
    }
  });

  return config;
}

/**
 * Replaces dots, underscores/hyphens, and camelCase boundaries with spaces, then capitalizes each word.
 * Used as a fallback label when old templates lack top-level "groups" metadata.
 */
export function formatFallbackGroupLabel(prefixOrId: string): string {
  const raw = (prefixOrId || '').trim();
  if (!raw) return 'General';
  const spaced = raw
    .replace(/[._-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
  if (!spaced) return 'General';
  return spaced
    .split(' ')
    .map((word) => (word.length > 0 ? word.charAt(0).toUpperCase() + word.slice(1) : ''))
    .join(' ');
}

/**
 * Extracts a legacy dot-prefix key from a manifest field key when manifest.groups is absent.
 */
export function extractFallbackGroupKey(key: string): string {
  const k = (key || '').trim();
  if (!k) return 'general';
  const lower = k.toLowerCase();
  const knownPrefixes = [
    'details.hero',
    'details.work',
    'details.footer',
    'details.about',
    'details.services',
    'details.pricing',
    'details.contact',
    'details.faq',
    'details.team',
    'contact',
    'brand',
    'assets',
    'layout',
  ];
  for (const p of knownPrefixes) {
    if (lower.startsWith(p + '.') || lower === p) {
      return k.slice(0, p.length);
    }
  }
  const parts = k.split('.');
  if (parts.length > 2 && parts[0].toLowerCase() === 'details') {
    return `${parts[0]}.${parts[1]}`;
  }
  if (parts.length > 1) {
    return parts[0];
  }
  return 'general';
}

export interface ResolvedManifestSection {
  id: string;
  label: string;
  description?: string;
  order: number;
  fields: ManifestField[];
  lists: ManifestListField[];
}

/**
 * Resolves ordered manifest sections using top-level manifest.groups when defined,
 * or human-readable fallback group labels derived from group/key prefixes for legacy manifests.
 */
export function resolveManifestSections(
  manifest: ReactTemplateManifest | undefined,
  options?: { excludeColorFields?: boolean }
): ResolvedManifestSection[] {
  if (!manifest) return [];
  const excludeColors = options?.excludeColorFields ?? true;

  const groupMetaById = new Map<string, { id: string; label: string; description?: string; order: number }>();
  if (Array.isArray(manifest.groups)) {
    manifest.groups.forEach((grp, idx) => {
      if (grp && grp.id && !groupMetaById.has(grp.id)) {
        groupMetaById.set(grp.id, {
          id: grp.id,
          label: grp.label || formatFallbackGroupLabel(grp.id),
          description: grp.description,
          order: typeof grp.order === 'number' && Number.isFinite(grp.order) ? grp.order : idx,
        });
      }
    });
  }

  const sectionMap = new Map<string, ResolvedManifestSection>();
  let fallbackCounter = 1000;

  const ensureSection = (groupId: string): ResolvedManifestSection => {
    const existing = sectionMap.get(groupId);
    if (existing) return existing;

    const declared = groupMetaById.get(groupId);
    const created: ResolvedManifestSection = declared
      ? {
          id: declared.id,
          label: declared.label,
          description: declared.description,
          order: declared.order,
          fields: [],
          lists: [],
        }
      : {
          id: groupId,
          label: groupId === 'lists' ? 'Lists' : formatFallbackGroupLabel(groupId),
          order: fallbackCounter++,
          fields: [],
          lists: [],
        };
    sectionMap.set(groupId, created);
    return created;
  };

  (manifest.fields || []).forEach((field) => {
    if (excludeColors && field.type === 'color') return;
    const declaredGroupId = typeof field.group === 'string' && field.group.trim() ? field.group.trim() : '';
    const targetId = declaredGroupId || extractFallbackGroupKey(field.key);
    ensureSection(targetId).fields.push(field);
  });

  (manifest.lists || []).forEach((lst) => {
    const declaredGroupId = typeof lst.group === 'string' && lst.group.trim() ? lst.group.trim() : '';
    const targetId = declaredGroupId || (groupMetaById.size > 0 ? 'lists' : 'lists');
    ensureSection(targetId).lists.push(lst);
  });

  return Array.from(sectionMap.values())
    .filter((sec) => sec.fields.length > 0 || sec.lists.length > 0)
    .sort((a, b) => a.order - b.order);
}

export function isValidHexColor(value: string): boolean {
  return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test((value || '').trim());
}

export function expandHexForPicker(hex: string, fallback = '#111111'): string {
  const clean = (hex || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(clean)) return clean;
  if (/^#[0-9a-fA-F]{3}$/.test(clean)) {
    const r = clean[1];
    const g = clean[2];
    const b = clean[3];
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return fallback;
}

export function validateImageUrlOrPath(value: string): string | null {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return null;
  if (raw.startsWith('/')) {
    if (raw.startsWith('//')) {
      return 'Site image paths must start with a single "/" (for example, /images/hero.jpg).';
    }
    return null;
  }
  if (raw.toLowerCase().startsWith('https://')) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'https:' && Boolean(parsed.hostname)) {
        return null;
      }
    } catch {
      return 'Enter a valid https:// image URL or a path starting with /.';
    }
  }
  return 'Image link must be an https:// URL or a site path starting with /.';
}

export function resolveImagePreviewSrc(value: string, templatePreviewUrl?: string): string | null {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw || validateImageUrlOrPath(raw) !== null) return null;
  if (raw.startsWith('/')) {
    if (templatePreviewUrl) {
      try {
        const origin = new URL(templatePreviewUrl).origin;
        if (origin && origin !== 'null') {
          return new URL(raw, origin).toString();
        }
      } catch {
        // Fallback to raw path below
      }
    }
    return raw;
  }
  return raw;
}

/**
 * Finds the paired alt-text field for an image field inside a field list (top-level or list itemFields).
 */
export function findPairedAltField(
  imageField: ManifestField,
  allFields: ManifestField[]
): ManifestField | null {
  if (!imageField || imageField.type !== 'image' || !Array.isArray(allFields)) return null;

  const textCandidates = allFields.filter(
    (f) => f.key !== imageField.key && (f.type === 'text' || f.type === 'textarea')
  );
  if (textCandidates.length === 0) return null;

  const explicitKey = (imageField as any).altFieldKey || (imageField as any).altKey;
  if (typeof explicitKey === 'string' && explicitKey.trim()) {
    const exactExplicit = textCandidates.find((f) => f.key === explicitKey.trim());
    if (exactExplicit) return exactExplicit;
  }

  const key = imageField.key;
  const lastDot = key.lastIndexOf('.');
  const prefix = lastDot >= 0 ? key.slice(0, lastDot + 1) : '';
  const leaf = lastDot >= 0 ? key.slice(lastDot + 1) : key;
  const stem = leaf.replace(/(Url|Src|Image|Photo)$/i, '');

  const candidateKeys = [
    `${key}Alt`,
    `${key}AltText`,
    `${key}_alt`,
    `${key}.alt`,
    `${prefix}${stem}Alt`,
    `${prefix}${stem}AltText`,
    `${prefix}${leaf}Alt`,
    `${prefix}alt`,
    `${prefix}altText`,
    `${prefix}imageAlt`,
  ];

  const byLowerKey = new Map<string, ManifestField>();
  textCandidates.forEach((f) => byLowerKey.set(f.key.toLowerCase(), f));

  for (const cand of candidateKeys) {
    const match = byLowerKey.get(cand.toLowerCase());
    if (match) return match;
  }

  // Fallback: if this parent object has only 1 image field and 1 *alt* text field, pair them
  const sameParentImages = allFields.filter((f) => {
    if (f.type !== 'image') return false;
    const fDot = f.key.lastIndexOf('.');
    const fPrefix = fDot >= 0 ? f.key.slice(0, fDot + 1) : '';
    return fPrefix === prefix;
  });
  const sameParentAltFields = textCandidates.filter((f) => {
    const fDot = f.key.lastIndexOf('.');
    const fPrefix = fDot >= 0 ? f.key.slice(0, fDot + 1) : '';
    if (fPrefix !== prefix) return false;
    const fLeaf = fDot >= 0 ? f.key.slice(fDot + 1) : f.key;
    return /alt/i.test(fLeaf);
  });

  if (sameParentImages.length === 1 && sameParentAltFields.length === 1) {
    return sameParentAltFields[0];
  }

  return null;
}

export function isManifestFieldFilled(field: ManifestField, value: any): boolean {
  if (value === undefined || value === null) return false;
  switch (field.type) {
    case 'boolean':
      return typeof value === 'boolean';
    case 'number':
      if (typeof value === 'number') return !Number.isNaN(value);
      return String(value).trim().length > 0;
    default:
      return String(value).trim().length > 0;
  }
}

/**
 * Non-blocking soft format warning for email, url, and tel manifest fields.
 * Returns null when empty or valid; never blocks saving.
 */
export function getTextFormatSoftWarning(
  type: ManifestFieldType,
  value: unknown
): string | null {
  const raw = typeof value === 'string' ? value.trim() : value === undefined || value === null ? '' : String(value).trim();
  if (!raw) return null;

  if (type === 'email') {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) {
      return 'Check email format (for example, name@example.com).';
    }
    return null;
  }

  if (type === 'url') {
    if (!/^https?:\/\//i.test(raw)) {
      return 'URL should start with https:// or http:// (for example, https://example.com).';
    }
    try {
      const parsed = new URL(raw);
      if (!parsed.hostname) {
        return 'Check URL format (for example, https://example.com).';
      }
      return null;
    } catch {
      return 'Check URL format (for example, https://example.com).';
    }
  }

  if (type === 'tel') {
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 5 || !/^[+()\d\s.-]+$/.test(raw)) {
      return 'Check phone number format (for example, +353 1 234 5678).';
    }
    return null;
  }

  return null;
}

export interface GroupedValidationError {
  field: string;
  messages: string[];
}

function normalizeErrorFieldGroup(rawField: string): string {
  const clean = rawField.trim();
  if (!clean) return 'General';

  // e.g. fields[details.quote.email].type -> details.quote.email
  const fieldsBracket = clean.match(/^fields\[([^\]]+)\](?:\.[A-Za-z0-9_]+)?$/);
  if (fieldsBracket) {
    return fieldsBracket[1];
  }

  // e.g. lists[details.ticker.items].itemFields[0].type -> details.ticker.items
  const listsBracket = clean.match(/^lists\[([^\]]+)\](?:\..+)?$/);
  if (listsBracket) {
    return listsBracket[1];
  }

  // e.g. groups[hero].label -> groups[hero]
  const groupsBracket = clean.match(/^groups\[([^\]]+)\](?:\.[A-Za-z0-9_]+)?$/);
  if (groupsBracket) {
    return `groups.${groupsBracket[1]}`;
  }

  return clean;
}

/**
 * Groups manifest/template validation error strings by field name for readable display.
 */
export function groupValidationErrorsByField(errors: string[]): GroupedValidationError[] {
  const cleanErrors = (errors || []).map((e) => (typeof e === 'string' ? e.trim() : '')).filter(Boolean);
  if (cleanErrors.length === 0) return [];

  const map = new Map<string, string[]>();

  cleanErrors.forEach((err) => {
    const fieldPrefixMatch = err.match(/^Field\s+"([^"]+)":\s*(.+)$/);
    let fieldKey = 'General';
    let message = err;

    if (fieldPrefixMatch) {
      fieldKey = normalizeErrorFieldGroup(fieldPrefixMatch[1]);
      message = fieldPrefixMatch[2].trim();
    }

    const existing = map.get(fieldKey) || [];
    if (!existing.includes(message)) {
      existing.push(message);
    }
    map.set(fieldKey, existing);
  });

  return Array.from(map.entries()).map(([field, messages]) => ({
    field,
    messages,
  }));
}


