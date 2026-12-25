import "server-only";

import type { PlatformBranding, PlatformTenant, Subscription, FeatureFlag } from "@/lib/shared/types/platform";

/* eslint-disable @typescript-eslint/no-explicit-any -- mapping raw Supabase rows */

export function toPlatformTenant(row: any): PlatformTenant {
  return {
    tenantId: row.tenant_id,
    environment: row.environment,
    parentTenantId: row.parent_tenant_id ?? null,
    notes: row.notes,
    createdAt: row.created_at,
    name: row.tenants?.name,
    slug: row.tenants?.slug,
    status: row.tenants?.status,
  };
}

export function toSubscription(row: any): Subscription {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    plan: row.plan,
    maxUsers: row.max_users,
    maxAgents: row.max_agents,
    maxIntegrations: row.max_integrations,
    maxRuntimeEventsPerMonth: Number(row.max_runtime_events_per_month),
    auditRetentionDays: row.audit_retention_days,
    status: row.status,
    startedAt: row.started_at,
    renewedAt: row.renewed_at,
    provider: row.provider ?? "manual",
    priceId: row.price_id ?? null,
    billingInterval: row.billing_interval ?? null,
    currency: row.currency ?? null,
    currentPeriodEnd: row.current_period_end ?? null,
    cancelAtPeriodEnd: !!row.cancel_at_period_end,
  };
}

export function toFeatureFlag(row: any): FeatureFlag {
  return {
    key: row.key,
    displayName: row.display_name,
    description: row.description,
    defaultEnabled: row.default_enabled,
  };
}

export function toPlatformBranding(row: any): PlatformBranding {
  return {
    productName: row.product_name ?? null,
    tagline: row.tagline ?? null,
    statement: row.statement ?? null,
    descriptor: row.descriptor ?? null,
    companyName: row.company_name ?? null,
    supportEmail: row.support_email ?? null,
    defaultEmailSender: row.default_email_sender ?? null,
    colorPrimary: row.color_primary ?? null,
    colorAccent: row.color_accent ?? null,
    colorSecondary: row.color_secondary ?? null,
    colorNavy: row.color_navy ?? null,
    logoUrl: row.logo_url ?? null,
    faviconUrl: row.favicon_url ?? null,
    supportUrl: row.support_url ?? null,
    docsUrl: row.docs_url ?? null,
    defaultTheme: row.default_theme,
    updatedAt: row.updated_at,
  };
}
