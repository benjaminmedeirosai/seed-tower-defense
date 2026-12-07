import { useRef, useState } from "react";
import { prepareScreenshot, type SharedScreenshot } from "./screenshot";

export function ScreenshotShare({ send }: { send(image: string): Promise<boolean> }) {
  const input = useRef<HTMLInputElement>(null);
  const [image, setImage] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  return (
    <section className="screenshot-share" aria-label="Screenshot sharing">
      <input
        ref={input}
        type="file"
        accept="image/*"
        aria-label="Choose screenshot"
        hidden
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          setImage("");
          setMessage("");
          setBusy(true);
          try {
            setImage(await prepareScreenshot(file));
          } catch (error) {
            setMessage(error instanceof Error ? error.message : "Couldn’t open that screenshot.");
          } finally {
            setBusy(false);
          }
        }}
      />
      <button type="button" className="dictTab" disabled={busy} onClick={() => input.current?.click()}>
        {image ? "Choose another" : "Share screenshot"}
      </button>
      {image && (
        <>
          <img src={image} alt="Screenshot selected to share" />
          <button type="button" className="dictTab" disabled={busy} onClick={async () => {
            setBusy(true);
            setMessage("Sending screenshot…");
            const delivered = await send(image);
            setBusy(false);
            if (delivered) setImage("");
            setMessage(delivered ? "Screenshot received by the host." : "Couldn’t confirm delivery. Try again.");
          }}>Send to host</button>
        </>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}

export function ScreenshotPreview({ screenshot }: { screenshot?: SharedScreenshot }) {
  return (
    <section className="screenshot-share">
      <h3>Shared screenshot</h3>
      {screenshot ? (
        <figure>
          <figcaption>From {screenshot.sender}</figcaption>
          <img src={screenshot.image} alt={`Game screenshot shared by ${screenshot.sender}`} />
        </figure>
      ) : <p>No screenshot shared yet.</p>}
    </section>
  );
}
