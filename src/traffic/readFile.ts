import { decodeText } from "./cells";
import { readLayout, type Layout, type Problem, TrafficError } from "./layout";

/** A day of one-second rows for twenty series is about 60 MB; a browser tab holds this much twice without trouble. */
export const MAX_FILE_BYTES = 100_000_000;

export interface OpenFile {
  name: string;
  text: string;
  layout: Layout;
}
export type Trouble = Problem | "tooBig" | "unreadable";

/** The file's text and what its columns are. Its content never goes into an error or the console. */
export async function readFile(file: File): Promise<OpenFile | Trouble> {
  if (file.size > MAX_FILE_BYTES) return "tooBig";
  try {
    const text = decodeText(new Uint8Array(await file.arrayBuffer()));
    return { name: file.name, text, layout: readLayout(text) };
  } catch (error) {
    return error instanceof TrafficError ? error.problem : "unreadable";
  }
}
