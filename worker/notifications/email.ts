import type { Env, JsonMap } from "./types";
const enum PROVIDER {
  cloudflare="cloudflare",
  reSend="reSend",

}
function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ] ?? char,
  );
}

export async function varifyEmail(env: Env, email: string){
const response = await fetch("https://api.cloudflare.com/client/v4/accounts/e6c5966e0421732bd7458037d5e70ff9/email/routing/addresses", {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.CLOUDFLARE_EMAIL}`,
      "Content-type": "application/json",
    },
    body: JSON.stringify({
      email:email
    }),
  });
  const body = (await response.json().catch(() => ({}))) as {
    id?: string;
    name?: string;
  };
  console.log('body :>> ', body);
}
export async function sendExpiryEmail(
  env: Env,
  recipient: string,
  product: JsonMap,
  batch: JsonMap,
  daysRemaining: number,
  notificationId: string,
  deliveryId: string,
): Promise<{
  sent: boolean;
  providerMessageId?: string;
  errorCode?: string;
  permanent?: boolean;
}> {
  if (!/^\S+@\S+\.\S+$/.test(recipient))
    return { sent: false, errorCode: "invalid-recipient", permanent: true };
  const expired = daysRemaining < 0;
  const productName = String(product.name ?? "Inventory item")
    .replace(/[\r\n]/g, " ")
    .slice(0, 120);
  const expiry = String(batch.expiryDate ?? "Unknown");
  const detailUrl = new URL(
    `/products/${encodeURIComponent(String(batch.productId))}`,
    env.APP_BASE_URL,
  ).toString();
  console.log('env.APP_BASE_URL :>> ', env.APP_BASE_URL);
  const token = env.PROVIDER === PROVIDER.cloudflare ? env.CLOUDFLARE_EMAIL : env.PROVIDER === PROVIDER.reSend ? env.RESEND_API_KEY : "";
  const apiPath = env.PROVIDER === PROVIDER.cloudflare ? "https://api.cloudflare.com/client/v4/accounts/e6c5966e0421732bd7458037d5e70ff9/email/sending/send": env.PROVIDER === PROVIDER.reSend ? "https://api.resend.com/emails" : "";
  const subject = expired
    ? `Expired stock batch requires review: ${productName}`
    : `Expiry reminder: ${productName} expires ${expiry}`;
  const html = `<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#172033"><h1 style="font-size:22px">Inventory Manager</h1><h2>${expired ? "Stock batch has expired" : "Stock batch expiry reminder"}</h2><p>Please review this inventory batch.</p><table style="border-collapse:collapse;width:100%"><tr><td style="padding:8px;border:1px solid #ddd">Product</td><td style="padding:8px;border:1px solid #ddd">${escapeHtml(productName)}</td></tr><tr><td style="padding:8px;border:1px solid #ddd">Batch</td><td style="padding:8px;border:1px solid #ddd">${escapeHtml(String(batch.batchNumber ?? "—"))}</td></tr><tr><td style="padding:8px;border:1px solid #ddd">Expiry date</td><td style="padding:8px;border:1px solid #ddd">${escapeHtml(expiry)}</td></tr><tr><td style="padding:8px;border:1px solid #ddd">Available quantity</td><td style="padding:8px;border:1px solid #ddd">${escapeHtml(String(batch.quantity ?? 0))}</td></tr><tr><td style="padding:8px;border:1px solid #ddd">Status</td><td style="padding:8px;border:1px solid #ddd">${expired ? `${Math.abs(daysRemaining)} day(s) past expiry` : daysRemaining === 0 ? "Expires today" : `${daysRemaining} day(s) remaining`}</td></tr></table><p style="margin:24px 0"><a href="${detailUrl}" style="background:#d97706;color:white;padding:12px 18px;border-radius:6px;text-decoration:none">Review batch</a></p><p style="font-size:12px;color:#667085">You received this email because expiry email notifications are enabled in Inventory Manager.</p></div>`;
  const response = await fetch(apiPath, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "Content-type": "application/json",
      "Idempotency-Key": deliveryId,
    },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: [recipient],
      subject,
      html,
      ...(env.PROVIDER === PROVIDER.reSend ? { tags: [{ name: "notification_id", value: notificationId.slice(0, 256) }]} : {}),
    }),
  });
  const body = (await response.json().catch(() => ({}))) as {
    id?: string;
    name?: string;
  };
  console.log('body :>> ', body);
  if (!response.ok) {
    return {
      sent: false,
      errorCode: `resend-${response.status}-${body.name ?? "error"}`,
      permanent:
        response.status >= 400 &&
        response.status < 500 &&
        response.status !== 429,
    };
  }
  return { sent: true, providerMessageId: body.id };
}
