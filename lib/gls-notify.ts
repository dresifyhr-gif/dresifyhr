import "server-only";

import { sendAdminTelegramText } from "@/lib/notifications";
import { buildAutoReturnedText, sendAutoReturnedPush } from "@/lib/push";

// Obavijest o automatskim povratima (push + Telegram), ista bez obzira tko je pokrenuo GLS
// provjeru: cron, gumb u adminu ili pin-import. Nakon prijelaza narudžba više nije u
// provjeri pa kasniji cron to ne bi javio. Best-effort — nikad ne baca.
export async function notifyAutoReturned(list: { name: string; items: string; notRestocked: string }[]) {
  if (list.length === 0) return;
  try {
    await sendAutoReturnedPush(list);
  } catch (e) {
    console.error("[gls] push o auto povratu nije uspio:", e);
  }
  try {
    await sendAdminTelegramText(`↩ Stiglo natrag, označeno "Vraćeno": ${buildAutoReturnedText(list)}`);
  } catch (e) {
    console.error("[gls] Telegram o auto povratu nije uspio:", e);
  }
}
