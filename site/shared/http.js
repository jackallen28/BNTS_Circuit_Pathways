// A POST to our own server, with the header it requires (and JSON in, JSON out).
export async function postJSON(path, body, extraHeaders = {}) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Circuit-Pathways": "1", ...extraHeaders },
    body: JSON.stringify(body),
    credentials: "omit",
  });
  let data = null;
  try { data = await res.json(); } catch { /* no body */ }
  if (!res.ok) {
    const err = new Error(data?.message || "Something went wrong. Try again.");
    err.status = res.status;
    err.code = data?.error || "unknown";
    throw err;
  }
  return data;
}
