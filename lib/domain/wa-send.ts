/**
 * What to do when Meta refuses a template message (pure, unit-tested).
 *  retry          — temporary (rate limit, outage): try this recipient again later
 *  fail           — this recipient can't get it (not on WhatsApp, marketing limit …)
 *  pause_campaign — the campaign itself is wrong (template paused / mismatched variables)
 *  pause_all      — the whole account can't send (token, payment, account locked)
 */

export type SendDecision =
  | { kind: "retry"; delaySeconds: number; message: string; stopTick?: boolean }
  | { kind: "fail"; message: string }
  | { kind: "pause_campaign"; message: string }
  | { kind: "pause_all"; message: string };

export const MAX_SEND_ATTEMPTS = 5;

export function classifySendError(
  e: { status: number; code?: number; message: string },
  attempts: number,
): SendDecision {
  const c = e.code;
  const retry = (delaySeconds: number, message: string, stopTick = false): SendDecision =>
    attempts >= MAX_SEND_ATTEMPTS
      ? { kind: "fail", message: `${message} (gave up after ${attempts} tries)` }
      : { kind: "retry", delaySeconds, message, stopTick };

  // Account-wide problems.
  if (c === 190)
    return {
      kind: "pause_all",
      message: "The WhatsApp access token is no longer valid. Paste a new one in WhatsApp → Settings.",
    };
  if (c === 10 || c === 200 || c === 3)
    return {
      kind: "pause_all",
      message: "The WhatsApp token lost a permission. Check the system user in Meta Business settings.",
    };
  if (c === 131031)
    return { kind: "pause_all", message: "Meta has locked the WhatsApp account. Check WhatsApp Manager." };
  if (c === 131042)
    return {
      kind: "pause_all",
      message: "Meta reports a payment problem. Check the payment method in WhatsApp Manager.",
    };
  if (c === 368)
    return {
      kind: "pause_all",
      message: "Meta has temporarily blocked sending for a policy issue. Check WhatsApp Manager.",
    };
  if (c === 131048)
    return {
      kind: "pause_all",
      message: "Meta slowed sending because people blocked or reported messages. Wait, and review the content.",
    };

  // Rate limits and outages.
  if (c === 130429 || c === 80007 || c === 4 || c === 613 || e.status === 429)
    return retry(90, "Meta's sending rate limit was reached; continuing shortly.", true);
  if (c === 131056) return retry(60, "Too many messages to this person in a short time; retrying.");
  if (e.status === 0 || e.status >= 500 || c === 1 || c === 2 || c === 131000 || c === 131016)
    return retry(30 * Math.max(1, attempts), "WhatsApp was unavailable; retrying.", e.status === 0 || e.status >= 500);

  // The campaign itself is wrong: stop before every recipient fails the same way.
  if (c === 132000 || c === 132012 || c === 132018 || c === 132005)
    return { kind: "pause_campaign", message: `The message's variables don't fit the template: ${e.message}` };
  if (c === 132001)
    return {
      kind: "pause_campaign",
      message: "Meta can't find this template (name or language changed / deleted). Sync templates.",
    };
  if (c === 132015 || c === 132016)
    return {
      kind: "pause_campaign",
      message: "Meta paused or disabled this template because of low quality. Use another template.",
    };
  if (c === 132007) return { kind: "pause_campaign", message: "Meta says the template breaks its policies." };

  // This recipient only.
  if (c === 131026)
    return {
      kind: "fail",
      message: "Not delivered: the number may not be on WhatsApp, or hasn't accepted the latest terms.",
    };
  if (c === 131049)
    return { kind: "fail", message: "Held back by Meta: this person has had many marketing messages recently." };
  if (c === 131050) return { kind: "fail", message: "This person has stopped marketing messages from businesses." };
  if (c === 131021) return { kind: "fail", message: "Can't message the business's own number." };
  if (c === 100) return { kind: "fail", message: `Meta refused this recipient: ${e.message}` };
  return { kind: "fail", message: e.message || "WhatsApp refused the message." };
}

/** Meta's messaging limit tier → different people per 24 hours (null = no limit known). */
export function tierLimit(tier: string | null | undefined): number | null {
  if (!tier) return 250;
  if (/UNLIMITED/i.test(tier)) return null;
  const m = /TIER_(\d+)(K)?/i.exec(tier);
  if (!m) return 250;
  return Number(m[1]) * (m[2] ? 1000 : 1);
}
