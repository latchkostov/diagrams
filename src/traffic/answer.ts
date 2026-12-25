import { readLayout, type Reading } from "./layout";
import { questions, type Answers } from "./questions";
import { scanRows, toCurve } from "./rows";

/** Reads a file as the dialog does, with these answers to what it asks. `reading` counts only when it is asked, or changed. For tests. */
export async function answer(text: string, { reading: told, ...answers }: Answers & { reading?: Reading } = {}) {
  const layout = readLayout(text);
  const { asks } = questions(layout, {});
  const { columns, options, hint, timeFormat } = questions(layout, answers);
  if (!columns) throw new Error(`Still asked: ${asks.join(", ")}`);
  const rows = await scanRows(text, columns);
  const reading = hint?.reading ?? told;
  if (!reading) throw new Error("Still asked: reading");
  return { layout, asks, hint, timeFormat, rows, reading, curve: toCurve(rows, reading, options) };
}
