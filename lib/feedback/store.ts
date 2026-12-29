import "server-only";

import { supabaseServiceRole } from "@/lib/db/supabaseServer";
import type { FeedbackInput, FeedbackKind } from "./rules";

/**
 * Feedback / complaints (0236): `customer_feedback` is WonderID's own vendor
 * record. Only the service role reads or writes it; only platform
 * administrators see it (Platform admin › Feedback / complaints).
 */

export type FeedbackRow = {
  id: string;
  number: number;
  kind: FeedbackKind;
  message: string;
  email: string | null;
  user_id: string | null;
  page: string | null;
  created_at: string;
  ticket: string | null;
  handed_over_at: string | null;
  handover_stopped_at: string | null;
  forgotten_at: string | null;
};

const COLUMNS = "id, number, kind, message, email, user_id, page, created_at, ticket, handed_over_at, handover_stopped_at, forgotten_at";

/** Saves one submission. Throws when the store fails, so the form never thanks for something unsaved. */
export async function saveFeedback(input: FeedbackInput, userId: string | null): Promise<FeedbackRow> {
  const { data, error } = await supabaseServiceRole()
    .from("customer_feedback")
    .insert({ kind: input.kind, message: input.message, email: input.email, page: input.page, user_id: userId })
    .select(COLUMNS)
    .single();
  if (error || !data) throw new Error(`feedback not saved: ${error?.code ?? "unknown"}`);
  return data as FeedbackRow;
}

/** For platform administrators only (the caller checks): the newest first. */
export async function listFeedback(limit = 100, offset = 0): Promise<{ total: number; rows: FeedbackRow[] }> {
  const { data, error, count } = await supabaseServiceRole()
    .from("customer_feedback")
    .select(COLUMNS, { count: "exact" })
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) throw new Error(`feedback unreadable: ${error.message}`);
  return { total: count ?? 0, rows: (data ?? []) as FeedbackRow[] };
}

/** One message by its console number. Platform administrators only (the caller checks). */
export async function getFeedbackByNumber(number: number): Promise<FeedbackRow | null> {
  const { data, error } = await supabaseServiceRole().from("customer_feedback").select(COLUMNS).eq("number", number).maybeSingle();
  if (error) throw new Error(`feedback unreadable: ${error.message}`);
  return (data as FeedbackRow | null) ?? null;
}

/** Messages still to hand over, oldest first. */
export async function feedbackDueForHandover(limit = 50): Promise<FeedbackRow[]> {
  const { data, error } = await supabaseServiceRole()
    .from("customer_feedback")
    .select(COLUMNS)
    .is("ticket", null)
    .is("handover_stopped_at", null)
    .is("forgotten_at", null)
    .order("created_at", { ascending: true })
    .limit(limit);
  if (error) throw new Error(`feedback unreadable: ${error.message}`);
  return (data ?? []) as FeedbackRow[];
}

/** Handed-over messages whose person deleted their account, still to be forgotten by the portal. */
export async function feedbackDueForForget(limit = 50): Promise<{ id: string }[]> {
  const { data, error } = await supabaseServiceRole()
    .from("customer_feedback")
    .select("id")
    .not("forgotten_at", "is", null)
    .is("forget_sent_at", null)
    .not("ticket", "is", null)
    .order("forgotten_at", { ascending: true })
    .limit(limit);
  if (error) throw new Error(`feedback unreadable: ${error.message}`);
  return (data ?? []) as { id: string }[];
}

export async function markHandedOver(id: string, ticket: string): Promise<void> {
  const { error } = await supabaseServiceRole().from("customer_feedback").update({ ticket, handed_over_at: new Date().toISOString() }).eq("id", id).is("ticket", null);
  if (error) throw new Error(`feedback not updated: ${error.code ?? "unknown"}`);
}

export async function markHandoverStopped(id: string): Promise<void> {
  const { error } = await supabaseServiceRole().from("customer_feedback").update({ handover_stopped_at: new Date().toISOString() }).eq("id", id).is("ticket", null);
  if (error) throw new Error(`feedback not updated: ${error.code ?? "unknown"}`);
}

export async function markForgetSent(id: string): Promise<void> {
  const { error } = await supabaseServiceRole().from("customer_feedback").update({ forget_sent_at: new Date().toISOString() }).eq("id", id);
  if (error) throw new Error(`feedback not updated: ${error.code ?? "unknown"}`);
}

/**
 * The person deleted their account: their messages lose the text and the
 * address (the row stays, so the portal can be told to forget its copy).
 * Throws when the store fails.
 */
export async function forgetFeedbackOfUser(userId: string): Promise<void> {
  const { error } = await supabaseServiceRole()
    .from("customer_feedback")
    .update({ message: "[removed]", email: null, page: null, forgotten_at: new Date().toISOString() })
    .eq("user_id", userId)
    .is("forgotten_at", null);
  if (error) throw new Error(`feedback not forgotten: ${error.code ?? "unknown"}`);
}
