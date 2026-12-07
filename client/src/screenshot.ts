const MAX_SCREENSHOT_LENGTH = 480_000;
const MAX_FILE_BYTES = 25 * 1024 * 1024;

export interface SharedScreenshot {
  image: string;
  sender: string;
}

export function isScreenshot(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_SCREENSHOT_LENGTH
    && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
}

export async function prepareScreenshot(file: File): Promise<string> {
  if (file.size > MAX_FILE_BYTES) throw new Error("Choose an image under 25 MB.");

  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw new Error("Empty image.");

    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Image conversion unavailable.");
    for (const maxSide of [1600, 1200, 800]) {
      const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL("image/jpeg", 0.86);
      if (isScreenshot(data)) return data;
    }
    throw new Error("Image encoding failed.");
  } catch {
    throw new Error("Couldn’t prepare that image. Try a JPEG or PNG screenshot.");
  } finally {
    URL.revokeObjectURL(url);
  }
}
