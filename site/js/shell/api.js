// What the start screen asks of the Pi's own program (courses and Reset). Everything else a student does is
// kept in this browser.
import { here } from "/shared/edition.js";

async function json(res) {
  try { return await res.json(); } catch { return null; }
}

function problem(res, body, fallback) {
  const err = new Error(body?.message || fallback);
  err.status = res.status;
  err.code = body?.error || "unknown";
  return err;
}

async function getJSON(path) {
  let res;
  try {
    res = await fetch(path, { credentials: "omit", cache: "no-store" });
  } catch {
    throw new Error(`Circuit Pathways on ${here} isn't answering. Wait a moment and try again.`);
  }
  const body = await json(res);
  if (!res.ok) throw problem(res, body, "That isn't here.");
  return body;
}

async function send(method, path, body) {
  let res;
  try {
    res = await fetch(path, {
      method, credentials: "omit",
      headers: { "Content-Type": "application/json", "X-Circuit-Pathways": "1" },
      body: typeof body === "string" ? body : JSON.stringify(body ?? {}),
    });
  } catch {
    throw new Error(`Circuit Pathways on ${here} isn't answering. Wait a moment and try again.`);
  }
  const data = res.status === 204 ? null : await json(res);
  if (!res.ok) throw problem(res, data, "That didn't work. Try again.");
  return data;
}

export const info = () => getJSON("/api/info");
export const listCourses = async () => (await getJSON("/api/courses")).courses;
export const getCourse = (id) => getJSON(`/api/courses/${encodeURIComponent(id)}`);
/** Adds a course file (its text). Rejects with a message a teacher can act on. */
export const addCourseFile = async (text) => (await send("POST", "/api/courses", text)).course;
export const removeCourseFile = (id) => send("DELETE", `/api/courses/${encodeURIComponent(id)}`);
export const resetPi = (opts) => send("POST", "/api/reset", opts);
