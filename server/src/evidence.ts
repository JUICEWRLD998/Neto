import { CoordinatorError } from "./errors.js";

/** A photo is stored in the database, so it stays small. A phone photo is shrunk in the browser before it is sent. */
export const MAX_IMAGE_BYTES = 300_000;
export const MAX_ITEMS_PER_PARTY = 5;
const IMAGE_URL = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

export function parseNote(input: unknown): string {
  const note = typeof input === "string" ? input.trim() : "";
  if (note.length < 3 || note.length > 500) {
    throw new CoordinatorError(400, "NOTE_REQUIRED", "Write 3 to 500 characters describing the evidence");
  }
  return note;
}

/** Returns null when no image was sent. Refuses anything that is not a small png, jpeg or webp data URL. */
export function parseImage(input: unknown): { mime: string; base64: string } | null {
  if (input === undefined || input === null || input === "") return null;
  const match = typeof input === "string" ? IMAGE_URL.exec(input) : null;
  if (!match) {
    throw new CoordinatorError(400, "INVALID_IMAGE", "The photo must be a png, jpeg or webp image");
  }
  const bytes = Math.floor((match[2].length * 3) / 4);
  if (bytes > MAX_IMAGE_BYTES) {
    throw new CoordinatorError(400, "IMAGE_TOO_LARGE", `The photo is over ${Math.round(MAX_IMAGE_BYTES / 1000)} KB. Send a smaller one.`);
  }
  return { mime: match[1], base64: match[2] };
}
