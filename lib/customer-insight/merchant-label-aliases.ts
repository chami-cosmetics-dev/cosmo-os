/**
 * Insight filter options + query expansion for ContactMaster.assignedMerchant.
 *
 * Dropdown = company merchant-role users + fixed buckets
 * (DM-General, STAFF SALES, ERROR NUMBER, WHOLESALE).
 * Filter expands to all labels that can appear on contacts for that pick.
 */

import { getMerchantDisplayName } from "@/lib/customer-insight/auto-allocate";
import {
  merchantMatchKeysForUser,
  type ViewerIdentity,
} from "@/lib/customer-insight/ownership";
import {
  getPrimaryMerCode,
  merMatchKeysFromCouponCodes,
  normalizeMerCodeKey,
} from "@/lib/merchant-allocation";
import { isMerchantRoleName } from "@/lib/merchant-role";
import { prisma } from "@/lib/prisma";

export type AssignedMerchantAliasGroup = {
  /** Stable filter value sent by the UI. */
  value: string;
  /** Dropdown label. */
  label: string;
  /** All stored labels that belong to this group (incl. canonical). */
  aliases: string[];
};

/**
 * Fixed buckets (not merchant-role users):
 * - MER115 / DM_General (Vault ERP) ≡ DM - General
 * - STAFF SALES / ERROR NUMBER / WHOLESALE stay separate
 */
export const ASSIGNED_MERCHANT_ALIAS_GROUPS: AssignedMerchantAliasGroup[] = [
  {
    value: "DM - General",
    label: "DM - General (MER115 / DM_General)",
    aliases: [
      "DM - General",
      "DM-General",
      "DM General",
      "DM_General",
      "MER115",
    ],
  },
  {
    value: "STAFF SALES",
    label: "STAFF SALES",
    aliases: ["STAFF SALES"],
  },
  {
    value: "ERROR NUMBER",
    label: "Error number category",
    aliases: ["ERROR NUMBER", "Error number category", "Error Number"],
  },
  {
    value: "WHOLESALE",
    label: "WholeSale category",
    aliases: ["WHOLESALE", "WholeSale category", "WholeSale", "Wholesale"],
  },
  {
    value: "Sanda/semini",
    label: "Sanda/semini (MER103)",
    aliases: ["Sanda/semini", "Semini", "MER103"],
  },
  {
    value: "Kaushallya",
    label: "Kaushallya (MER56)",
    aliases: ["Kaushallya", "Kaushalya", "Ms Kaushallya sewwandhi", "MER56"],
  },
  {
    value: "Naduni",
    label: "Naduni (MER88)",
    aliases: ["Naduni", "Rukshika Naduni", "MER88"],
  },
];

/** Extra contact labels to OR with a merchant user (beyond knownName/name/MER). */
export const EXTRA_MERCHANT_CONTACT_ALIASES: Record<string, string[]> = {
  // Sandali contacts historically stored display names; filter value is MER91.
  MER91: ["sandali", "Sadali Navodya"],
};

function norm(value: string): string {
  return value.trim().toLowerCase();
}

function uniqueLabels(labels: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const label of labels) {
    const t = label.trim();
    if (!t) continue;
    const k = norm(t);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out;
}

function groupByAliasKey(): Map<string, AssignedMerchantAliasGroup> {
  const map = new Map<string, AssignedMerchantAliasGroup>();
  for (const group of ASSIGNED_MERCHANT_ALIAS_GROUPS) {
    for (const alias of group.aliases) {
      map.set(norm(alias), group);
    }
    map.set(norm(group.value), group);
  }
  return map;
}

const ALIAS_INDEX = groupByAliasKey();

export function findAssignedMerchantAliasGroup(
  label: string | null | undefined
): AssignedMerchantAliasGroup | null {
  const key = norm(label ?? "");
  if (!key) return null;
  return ALIAS_INDEX.get(key) ?? null;
}

export function isDmGeneralAssignedMerchant(
  label: string | null | undefined
): boolean {
  return findAssignedMerchantAliasGroup(label)?.value === "DM - General";
}

/** All stored assignedMerchant labels for the DM-General bucket. */
export function dmGeneralAssignedMerchantAliases(): string[] {
  const group = findAssignedMerchantAliasGroup("DM - General");
  return group ? uniqueLabels(group.aliases) : [];
}

/** Collapse legacy / duplicate merchant labels to one roster name. */
export function canonicalizeMerchantDisplayName(
  name: string | null | undefined
): string {
  const trimmed = (name ?? "").trim();
  if (!trimmed) return "";
  const group = findAssignedMerchantAliasGroup(trimmed);
  return group ? group.value : trimmed;
}

/** Static bucket expansion only (no user lookup). */
export function expandAssignedMerchantFilter(
  selected: string | null | undefined
): string[] {
  const trimmed = (selected ?? "").trim();
  if (!trimmed) return [];
  const group = findAssignedMerchantAliasGroup(trimmed);
  if (!group) return [trimmed];
  return uniqueLabels(group.aliases);
}

/**
 * Collapse a list of stored assignedMerchant labels to one entry per merchant.
 * Legacy duplicates ("Semini", "MER103") fold into the canonical bucket name.
 */
export function canonicalizeAssignedMerchantLabels(
  labels: Array<string | null | undefined>
): string[] {
  return uniqueLabels(
    labels.map((label) => canonicalizeMerchantDisplayName(label))
  );
}

export function canonicalizeAssignedMerchantOption(
  rawLabel: string
): { value: string; label: string } | null {
  const group = findAssignedMerchantAliasGroup(rawLabel);
  if (!group) return null;
  return { value: group.value, label: group.label };
}

export function insightMerchantOptionValue(user: {
  knownName?: string | null;
  name?: string | null;
  email?: string | null;
  couponCodes?: string[] | null;
}): string | null {
  const mer = getPrimaryMerCode(user.couponCodes ?? null);
  if (mer) return mer;
  return getMerchantDisplayName(user);
}

export function insightMerchantOptionLabel(user: {
  knownName?: string | null;
  name?: string | null;
  email?: string | null;
  couponCodes?: string[] | null;
}): string | null {
  const display = getMerchantDisplayName(user);
  if (!display) return null;
  const mer = getPrimaryMerCode(user.couponCodes ?? null);
  return mer ? `${display} (${mer})` : display;
}

export type MerchantFilterUser = {
  id: string;
  knownName: string | null;
  name: string | null;
  email: string | null;
  couponCodes: string[];
};

async function listCompanyMerchantFilterUsers(
  companyId: string
): Promise<MerchantFilterUser[]> {
  const roles = await prisma.role.findMany({ select: { id: true, name: true } });
  const merchantRoleIds = roles
    .filter((r) => isMerchantRoleName(r.name))
    .map((r) => r.id);
  if (merchantRoleIds.length === 0) return [];

  return prisma.user.findMany({
    where: {
      companyId,
      userRoles: { some: { roleId: { in: merchantRoleIds } } },
    },
    select: {
      id: true,
      knownName: true,
      name: true,
      email: true,
      couponCodes: true,
    },
    orderBy: [{ knownName: "asc" }, { name: "asc" }, { email: "asc" }],
  });
}

function userMatchesFilterValue(
  user: MerchantFilterUser,
  selected: string
): boolean {
  const selectedNorm = norm(selected);
  const mer = getPrimaryMerCode(user.couponCodes);
  if (mer && norm(mer) === selectedNorm) return true;
  const display = getMerchantDisplayName(user);
  if (display && norm(display) === selectedNorm) return true;
  return merchantMatchKeysForUser(user).some((k) => norm(k) === selectedNorm);
}

/**
 * Alias group a roster merchant belongs to (matched on MER code, display name,
 * or any legacy match key). Used to fold the user into the bucket instead of
 * listing them twice (e.g. "Semini (MER103)" + "Sanda/semini").
 */
function aliasGroupForMerchantUser(
  user: MerchantFilterUser
): AssignedMerchantAliasGroup | null {
  const candidates = [
    getPrimaryMerCode(user.couponCodes),
    getMerchantDisplayName(user),
    ...merchantMatchKeysForUser(user),
  ];
  for (const candidate of candidates) {
    const group = findAssignedMerchantAliasGroup(candidate);
    if (group) return group;
  }
  return null;
}

function labelsForMerchantUser(user: MerchantFilterUser): string[] {
  const mer = getPrimaryMerCode(user.couponCodes);
  const extras = mer ? EXTRA_MERCHANT_CONTACT_ALIASES[mer] ?? [] : [];
  return uniqueLabels([
    ...merchantMatchKeysForUser(user),
    ...merMatchKeysFromCouponCodes(user.couponCodes),
    ...extras,
  ]);
}

function assignedMerchantFilterLabelsFromUsers(
  users: MerchantFilterUser[],
  selected: string | null | undefined
): string[] {
  const trimmed = (selected ?? "").trim();
  if (!trimmed) return [];

  const group = findAssignedMerchantAliasGroup(trimmed);
  if (group) {
    // Bucket picks also cover the roster merchant folded into the group, so
    // contacts stored under that user's MER / display name still match.
    const memberLabels = users
      .filter((u) => aliasGroupForMerchantUser(u)?.value === group.value)
      .flatMap(labelsForMerchantUser);
    return uniqueLabels([...group.aliases, ...memberLabels]);
  }

  const hit = users.find((u) => userMatchesFilterValue(u, trimmed));
  if (hit) return labelsForMerchantUser(hit);

  const merKey = normalizeMerCodeKey(trimmed);
  if (merKey && EXTRA_MERCHANT_CONTACT_ALIASES[merKey]) {
    return uniqueLabels([
      trimmed,
      merKey,
      ...EXTRA_MERCHANT_CONTACT_ALIASES[merKey],
    ]);
  }

  return [trimmed];
}

function insightMerchantRosterOptionsFromUsers(
  users: MerchantFilterUser[],
  q?: string
): Array<{ value: string; label: string }> {
  const needle = q?.trim().toLowerCase();
  const out: Array<{ value: string; label: string }> = [];
  const seen = new Set<string>();

  const push = (value: string, label: string) => {
    const key = norm(value);
    if (!key || seen.has(key)) return;
    if (needle) {
      const hay = `${value} ${label}`.toLowerCase();
      if (!hay.includes(needle)) return;
    }
    seen.add(key);
    out.push({ value, label });
  };

  for (const group of ASSIGNED_MERCHANT_ALIAS_GROUPS) {
    push(group.value, group.label);
  }

  for (const user of users) {
    // Already listed as an alias group (same person, legacy duplicate labels).
    if (aliasGroupForMerchantUser(user)) continue;
    const value = insightMerchantOptionValue(user);
    const label = insightMerchantOptionLabel(user);
    if (!value || !label) continue;
    push(value, label);
  }

  out.sort((a, b) => a.label.localeCompare(b.label));
  return out;
}

/**
 * One in-memory pass: roster option → every stored assignedMerchant label.
 * Callers must not hit the DB once per merchant.
 */
export function buildAssignedMerchantAliasMapFromUsers(
  users: MerchantFilterUser[]
): Map<string, { value: string; label: string }> {
  const roster = insightMerchantRosterOptionsFromUsers(users);
  const aliasToRoster = new Map<string, { value: string; label: string }>();
  for (const opt of roster) {
    for (const alias of assignedMerchantFilterLabelsFromUsers(users, opt.value)) {
      const key = norm(alias);
      if (!key || aliasToRoster.has(key)) continue;
      aliasToRoster.set(key, { value: opt.value, label: opt.label });
    }
    const valueKey = norm(opt.value);
    if (valueKey && !aliasToRoster.has(valueKey)) {
      aliasToRoster.set(valueKey, { value: opt.value, label: opt.label });
    }
  }
  return aliasToRoster;
}

export async function fetchAssignedMerchantAliasMap(companyId: string) {
  const users = await listCompanyMerchantFilterUsers(companyId);
  return buildAssignedMerchantAliasMapFromUsers(users);
}

/**
 * Resolve all ContactMaster.assignedMerchant strings that should match a
 * dropdown selection (MER code, display name, or fixed bucket).
 */
export async function resolveAssignedMerchantFilterLabels(
  companyId: string,
  selected: string | null | undefined
): Promise<string[]> {
  const users = await listCompanyMerchantFilterUsers(companyId);
  return assignedMerchantFilterLabelsFromUsers(users, selected);
}

export async function findMerchantUserForFilterValue(
  companyId: string,
  selected: string | null | undefined
): Promise<{ id: string; value: string; label: string } | null> {
  const trimmed = (selected ?? "").trim();
  if (!trimmed) return null;
  const users = await listCompanyMerchantFilterUsers(companyId);
  const hit = users.find((u) => userMatchesFilterValue(u, trimmed));
  if (!hit) return null;
  const value = insightMerchantOptionValue(hit);
  const label = insightMerchantOptionLabel(hit);
  if (!value || !label) return null;
  return { id: hit.id, value, label };
}

/**
 * Build a non-admin ViewerIdentity for Insight "view as merchant" preview.
 * Pure helper — used by async resolver + unit tests.
 */
export function merchantPreviewViewerFromSelection(input: {
  selected: string;
  merchantUser?: {
    knownName?: string | null;
    name?: string | null;
    email?: string | null;
    couponCodes?: string[] | null;
  } | null;
  aliasLabels?: string[];
}): ViewerIdentity {
  const selected = input.selected.trim();
  if (input.merchantUser) {
    return {
      knownName: input.merchantUser.knownName ?? null,
      name: input.merchantUser.name ?? null,
      email: input.merchantUser.email ?? null,
      couponCodes: input.merchantUser.couponCodes ?? null,
      roleNames: ["merchant"],
      permissionKeys: [],
    };
  }
  const primary = input.aliasLabels?.[0]?.trim() || selected;
  const merKey = normalizeMerCodeKey(selected);
  return {
    knownName: primary,
    name: null,
    email: null,
    couponCodes: merKey ? [merKey] : null,
    roleNames: ["merchant"],
    permissionKeys: [],
  };
}

/**
 * Resolve dropdown value → merchant-session viewer (no admin short-circuit).
 * Fixed buckets (DM-General, STAFF SALES, WHOLESALE) use alias labels as knownName.
 */
export async function viewerIdentityForMerchantFilter(
  companyId: string,
  selected: string | null | undefined
): Promise<ViewerIdentity | null> {
  const trimmed = (selected ?? "").trim();
  if (!trimmed) return null;

  const users = await listCompanyMerchantFilterUsers(companyId);
  const hit = users.find((u) => userMatchesFilterValue(u, trimmed));
  if (hit) {
    return merchantPreviewViewerFromSelection({
      selected: trimmed,
      merchantUser: hit,
    });
  }

  const aliases = await resolveAssignedMerchantFilterLabels(companyId, trimmed);
  if (aliases.length === 0) return null;
  return merchantPreviewViewerFromSelection({
    selected: trimmed,
    aliasLabels: aliases,
  });
}

/**
 * Roster (same list as the Insight "Allocated to" dropdown) with the merchant-role user ids
 * behind each entry (none for fixed buckets such as DM-General / STAFF SALES / ERROR NUMBER / WHOLESALE),
 * plus the stored-label → roster map used to resolve ContactMaster.assignedMerchant.
 */
export async function listInsightMerchantRosterWithUsers(companyId: string): Promise<{
  entries: Array<{ value: string; label: string; userIds: string[] }>;
  aliasToRoster: Map<string, { value: string; label: string }>;
}> {
  const users = await listCompanyMerchantFilterUsers(companyId);
  const roster = insightMerchantRosterOptionsFromUsers(users);
  const entries = roster.map((option) => {
    const group = findAssignedMerchantAliasGroup(option.value);
    const userIds = users
      .filter((user) =>
        group
          ? aliasGroupForMerchantUser(user)?.value === group.value
          : !aliasGroupForMerchantUser(user) &&
            norm(insightMerchantOptionValue(user) ?? "") === norm(option.value)
      )
      .map((user) => user.id);
    return { value: option.value, label: option.label, userIds };
  });
  return { entries, aliasToRoster: buildAssignedMerchantAliasMapFromUsers(users) };
}

export async function listInsightMerchantRosterOptions(
  companyId: string,
  q?: string
): Promise<Array<{ value: string; label: string }>> {
  const users = await listCompanyMerchantFilterUsers(companyId);
  return insightMerchantRosterOptionsFromUsers(users, q);
}
