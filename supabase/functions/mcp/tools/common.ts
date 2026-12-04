import type { Role } from '../../../../src/types/index.ts';

export const INTERNAL_ROLES: Role[] = ['Admin', 'Account Manager', 'Developer', 'Ads Manager'];
export const ADMIN_AM_ROLES: Role[] = ['Admin', 'Account Manager'];
export const SALES_WRITE_ROLES: Role[] = ['Admin', 'Account Manager', 'Ads Manager'];
export const STUDIO_ROLES: Role[] = ['Admin', 'Account Manager', 'Developer'];
export const ALL_AUTHENTICATED_ROLES: Role[] = [
  'Admin',
  'Account Manager',
  'Developer',
  'Ads Manager',
  'Client',
  'Partner',
];

export function paginateList<T>(
  items: T[],
  limitInput?: number,
  offsetInput?: number
): {
  items: T[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
} {
  const limit = Math.min(Math.max(Number(limitInput || 50), 1), 200);
  const offset = Math.max(Number(offsetInput || 0), 0);
  const sliced = items.slice(offset, offset + limit);
  return {
    items: sliced,
    total: items.length,
    limit,
    offset,
    hasMore: offset + limit < items.length,
  };
}

export function makeId(prefix: string): string {
  const rand = crypto.getRandomValues(new Uint8Array(6));
  const hex = Array.from(rand)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${prefix}_${Date.now()}_${hex}`;
}

export function todayIsoDate(): string {
  return new Date().toISOString().split('T')[0];
}
