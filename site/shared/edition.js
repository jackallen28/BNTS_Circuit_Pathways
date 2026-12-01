// What kind of Circuit Pathways this page came from, from /api/info. It is always a student's own Raspberry Pi
// (or, for a developer, a computer running `circuitpathways -dev`): the site, the courses, the compiler for
// uploading to boards, and Pi Link (PiPath running programs on this Pi's pins) are all on the Pi itself.

async function ask() {
  if (typeof location === "undefined" || typeof fetch === "undefined") return {}; // (the Node tests)
  try {
    const res = await fetch("/api/info", { credentials: "omit", cache: "no-store" });
    return await res.json();
  } catch {
    return {};
  }
}

export const info = await ask();
/** Pi Link is on: PiPath can run programs on a Raspberry Pi's pins. */
export const piLink = info.relay === "sse" || info.relay === "ws";

/** This is the Smart Bin beta app (locked down: the program adapts the help quietly and asks nothing). */
export const smartbin = info.smartbin === true;

/** Which build this is, for About boxes and bug reports. */
export const build = {
  edition: info.edition ?? "",
  name: info.name ?? "",
  commit: info.commit || (info.version && info.version !== "dev" ? info.version : ""),
};

/** "Raspberry Pi pi-07, build 5e86a54" (or "" if the Pi didn't say). */
export function buildLabel(b = build) {
  if (!b.edition && !b.commit) return "";
  return [b.edition && ["Raspberry Pi", b.name].filter(Boolean).join(" "), b.commit && `build ${b.commit}`].filter(Boolean).join(", ");
}
