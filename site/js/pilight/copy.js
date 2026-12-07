// The showcase's words, from /pilight/copy.json (one place to edit them).

let table = new Map();

/** Loads the words once. */
export async function loadCopy() {
  const res = await fetch("/pilight/copy.json", { credentials: "omit" });
  if (!res.ok) throw new Error("the showcase's words (copy.json) didn't load");
  const data = await res.json();
  table = new Map(data.sections.flatMap((s) => s.entries.map((e) => [e.id, e.text])));
}

/** The words for an id (the id itself if it's missing, so a gap is easy to spot). */
export const t = (id) => table.get(id) ?? `[${id}]`;

/** Words with {n}, {line} and so on filled in. */
export const tf = (id, vars = {}) => t(id).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
