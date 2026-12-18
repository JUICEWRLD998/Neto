import { useCallback, useEffect, useRef, useState } from "react";
import { ImagePlus, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { netoApi } from "@/lib/api";
import type { EvidenceItem, TokenRole } from "@/types";

interface EvidencePanelProps {
  loadId: string;
  /** Whose token reads the list. The operator desk passes "operator" and uses the stored admin key. */
  as: TokenRole | "operator";
  /** The dock or the carrier can add; everyone else only reads. */
  canAdd: "dock" | "carrier" | null;
  /** Changes when the server records new evidence, so the list reloads. */
  evidenceCount: number;
}

const MAX_SIDE = 1100;
const MAX_BYTES = 280_000;

/** Shrinks a phone photo in the browser so it fits the server's limit. Returns a jpeg data URL. */
async function shrinkPhoto(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.8, 0.65, 0.5, 0.35]) {
    const url = canvas.toDataURL("image/jpeg", quality);
    if (Math.floor((url.length * 3) / 4) <= MAX_BYTES) return url;
  }
  throw new Error("That photo is too large even after shrinking. Pick a smaller one.");
}

const partyLabel = { dock: "Dock", carrier: "Carrier" } as const;

/** Notes and small photos the dock and the carrier attach while a rejection is under review. */
export function EvidencePanel({ loadId, as, canAdd, evidenceCount }: EvidencePanelProps) {
  const [items, setItems] = useState<EvidenceItem[]>([]);
  const [note, setNote] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const reload = useCallback(async () => {
    setItems(await netoApi.listEvidence(loadId, as));
  }, [loadId, as]);

  useEffect(() => {
    void reload();
  }, [reload, evidenceCount]);

  const pickPhoto = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      setPhoto(await shrinkPhoto(file));
    } catch (err) {
      setPhoto(null);
      setError(err instanceof Error ? err.message : "Could not read that photo.");
    }
  };

  const submit = async () => {
    if (!canAdd) return;
    setBusy(true);
    setError(null);
    try {
      await netoApi.addEvidence(loadId, canAdd, note.trim(), photo ?? undefined);
      setNote("");
      setPhoto(null);
      if (fileInput.current) fileInput.current.value = "";
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add the evidence.");
    } finally {
      setBusy(false);
    }
  };

  if (items.length === 0 && !canAdd) return null;

  return (
    <div className="space-y-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-elevated)] p-3.5">
      <div className="text-[13px] font-medium text-[var(--text-primary)]">Evidence</div>

      {items.length === 0 ? (
        <p className="text-[13px] text-[var(--text-secondary)]">
          Nothing added yet. A note and a photo of the cargo help whoever decides.
        </p>
      ) : (
        <ul className="space-y-2.5">
          {items.map((item) => (
            <li key={item.id} className="space-y-1.5 text-[13px]">
              <div className="flex items-baseline justify-between gap-3">
                <span className="font-medium text-[var(--text-primary)]">{partyLabel[item.party]}</span>
                <span className="text-[12px] text-[var(--text-muted)]">{new Date(item.createdAt).toLocaleString()}</span>
              </div>
              <p className="whitespace-pre-wrap break-words text-[var(--text-secondary)]">{item.note}</p>
              {item.imageDataUrl && (
                <a href={item.imageDataUrl} target="_blank" rel="noreferrer">
                  <img
                    src={item.imageDataUrl}
                    alt={`Photo added by the ${item.party}`}
                    className="max-h-48 rounded-[8px] border border-[var(--border-default)] object-contain"
                  />
                </a>
              )}
            </li>
          ))}
        </ul>
      )}

      {canAdd && (
        <div className="space-y-2.5">
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={500}
            rows={3}
            placeholder={canAdd === "dock" ? "What was wrong with the cargo?" : "What happened at pickup and on the road?"}
            className="w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-2.5 text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
          />
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              onChange={(e) => void pickPhoto(e.target.files?.[0])}
            />
            <Button size="sm" variant="secondary" onClick={() => fileInput.current?.click()}>
              <ImagePlus className="h-3.5 w-3.5" />
              {photo ? "Change photo" : "Add a photo"}
            </Button>
            {photo && (
              <button
                type="button"
                className="inline-flex items-center gap-1 text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                onClick={() => {
                  setPhoto(null);
                  if (fileInput.current) fileInput.current.value = "";
                }}
              >
                <X className="h-3 w-3" />
                Remove photo
              </button>
            )}
            <Button size="sm" disabled={busy || note.trim().length < 3} onClick={() => void submit()}>
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Add evidence
            </Button>
          </div>
          {photo && <img src={photo} alt="Photo to send" className="max-h-32 rounded-[8px] border border-[var(--border-default)]" />}
          {error && <p className="text-[13px] text-[var(--status-danger-text)]">{error}</p>}
        </div>
      )}
    </div>
  );
}
