// Sending a check-in, shared by the LIFF page and the member page.

const TIMEOUT_MS = 20000; // a phone on a weak signal can hang far longer than anyone waits
const inTime = (p) => {
  let timer;
  return Promise.race([p, new Promise((_, no) => { timer = setTimeout(() => no(new Error("timeout")), TIMEOUT_MS); })]).finally(() => clearTimeout(timer));
};

/**
 * Get a fresh nonce (the page may have been open for a long time), then submit. `post(step, body)` -> {status, data}.
 * Returns the server's answer, or null when there was none: then we do NOT know whether the check-in was stored.
 */
export async function submitCheckin(post, current, coords) {
  try {
    const fresh = await inTime(post("start", {}));
    if (fresh.status !== 200) return fresh.data.error ? fresh.data : null;
    // Another duty is current now, or none: send the old nonce, and the server says (and records) why it is refused.
    const nonce = fresh.data.current?.dutyId === current.dutyId ? fresh.data.current.nonce : current.nonce;
    const { data } = await inTime(post("submit", {
      dutyId: current.dutyId, nonce, lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy, clientTs: Date.now(),
    }));
    return data.result || data.error ? data : null;
  } catch {
    return null;
  }
}
