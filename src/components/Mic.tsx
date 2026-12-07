import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import { betaFetch } from "../lib/betaFetch";

type State = "idle" | "recording" | "working" | "denied";

/**
 * Tap to speak, tap again to stop. The recording goes to Gemini for transcription and the words are handed
 * back to the caller to put in an editable field: nothing is sent to the stylist until the person sends it.
 * Renders nothing in browsers that cannot record.
 */
export function Mic({
  onText,
  onError,
  label = "Speak your request",
}: {
  onText: (text: string) => void;
  onError?: (message: string) => void;
  label?: string;
}) {
  const [state, setState] = useState<State>("idle");
  const rec = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef<number | undefined>(undefined);

  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      rec.current?.stream.getTracks().forEach((t) => t.stop());
    },
    [],
  );

  if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) return null;

  async function start() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // iPhones record MP4; everything else records WebM. Ask for one the browser says it can make.
      const want = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((t) => MediaRecorder.isTypeSupported?.(t));
      const r = want ? new MediaRecorder(stream, { mimeType: want }) : new MediaRecorder(stream);
      chunks.current = [];
      r.ondataavailable = (e) => e.data.size > 0 && chunks.current.push(e.data);
      r.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const type = r.mimeType || chunks.current[0]?.type || "audio/webm";
        const blob = new Blob(chunks.current, { type });
        if (blob.size < 800) {
          onError?.("I didn't catch anything. Tap the mic, speak, then tap it again.");
          return setState("idle");
        }
        setState("working");
        try {
          const form = new FormData();
          form.append("audio", blob, type.includes("mp4") || type.includes("aac") ? "speech.m4a" : "speech.webm");
          const res = await betaFetch("/api/voice", { method: "POST", body: form });
          const body = (await res.json().catch(() => null)) as { text?: string; message?: string } | null;
          if (res.ok && body?.text?.trim()) onText(body.text.trim());
          else onError?.(res.ok ? "I couldn't make out any words. Try again." : body?.message || "I couldn't hear that. Try again.");
        } catch {
          onError?.("I couldn't reach the stylist. Check your connection and try again.");
        } finally {
          setState("idle");
        }
      };
      rec.current = r;
      r.start(500);
      setState("recording");
      // Never keep listening: stop on its own after 30 seconds.
      timer.current = window.setTimeout(() => r.state === "recording" && r.stop(), 30_000);
    } catch {
      onError?.("The microphone is blocked for this site. Allow it in your browser settings.");
      setState("denied");
      window.setTimeout(() => setState("idle"), 2500);
    }
  }

  function stop() {
    window.clearTimeout(timer.current);
    if (rec.current?.state === "recording") rec.current.stop();
  }

  return (
    <button
      type="button"
      className={`ico mic mic-${state}`}
      aria-label={state === "recording" ? "Stop recording" : state === "denied" ? "Microphone is blocked" : label}
      aria-pressed={state === "recording"}
      disabled={state === "working" || state === "denied"}
      // Keep the text field focused so the keyboard does not close and move the button mid-tap.
      onMouseDown={(e) => e.preventDefault()}
      onClick={state === "recording" ? stop : start}
    >
      <Icon name="mic" size={17} />
    </button>
  );
}
