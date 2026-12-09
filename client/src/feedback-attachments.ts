import { prepareScreenshot } from "./screenshot";

export type FeedbackAttachment = { name: string; type: string; data: string };
export const MAX_FEEDBACK_ATTACHMENTS = 8;
export const MAX_FEEDBACK_ATTACHMENT_DATA = 4 * 1024 * 1024;

export async function prepareFeedbackAttachment(file: File): Promise<FeedbackAttachment> {
  const name = (file.name || "Pasted image").slice(0, 255);
  if (file.type.startsWith("image/")) {
    return { name, type: "image/jpeg", data: await prepareScreenshot(file) };
  }
  if (file.size > 2 * 1024 * 1024) throw new Error("Choose files under 2 MB each; images can be up to 25 MB.");
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve("data:application/octet-stream;base64," + String(reader.result).split(",")[1]);
    reader.onerror = () => reject(new Error(`Could not read ${name}.`));
    reader.readAsDataURL(file);
  });
  return { name, type: file.type.slice(0, 128) || "application/octet-stream", data };
}

export function isFeedbackAttachment(value: unknown): value is FeedbackAttachment {
  if (!value || typeof value !== "object") return false;
  const a = value as FeedbackAttachment;
  return typeof a.name === "string" && a.name.length <= 255 && typeof a.type === "string" && a.type.length <= 128
    && typeof a.data === "string" && a.data.length <= MAX_FEEDBACK_ATTACHMENT_DATA
    && (/^data:application\/octet-stream;base64,[A-Za-z0-9+/]*={0,2}$/.test(a.data)
      || (a.type === "image/jpeg" && a.data.length <= 480_000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(a.data)));
}

export function downloadFeedbackAttachment(attachment: FeedbackAttachment): void {
  const bytes = Uint8Array.from(atob(attachment.data.split(",")[1]!), c => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
  const link = document.createElement("a"); link.href = url; link.download = attachment.name;
  document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
