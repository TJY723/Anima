/** A private, encrypted line from a phone to the owner's own computer.
 *
 * There is no public certificate for a computer at home, so the pairing code carries the
 * one that Anima made. It is the only one trusted here. Nothing is sent before it was checked. */
import { X509Certificate } from "node:crypto";
import { request } from "node:http";
import { isIPv4 } from "node:net";
import { Readable } from "node:stream";
import { connect } from "node:tls";

/** Addresses at home change, so the certificate is for this name. The same one stands in nearby.py. */
const NAME = "anima.internal";

/** Addresses used at home or inside a private network such as Tailscale. Never a public host. */
export function homeAddress(host) {
  if (!isIPv4(host)) return false;
  const [a, b] = host.split(".").map(Number);
  return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b < 32) ||
    (a === 100 && b >= 64 && b < 128);
}

export function homeOrigin(origin) {
  try {
    const u = new URL(origin);
    return u.origin === origin && u.protocol === "https:" && !!u.port && homeAddress(u.hostname);
  } catch { return false; }
}

/** The computer may answer on several addresses (Wi-Fi, cable, Tailscale). At most four. */
export function homeOrigins(value) {
  const list = typeof value === "string" ? value.split(",") : [];
  return list.length > 0 && list.length <= 4 && list.every(homeOrigin) ? list : null;
}

/** The certificate of a pairing code, ready to be trusted. Null for anything that Anima would not have made. */
export function homeCertificate(value) {
  if (typeof value !== "string" || !/^[\w-]{200,1000}$/.test(value)) return null;
  try {
    const cert = new X509Certificate(Buffer.from(value, "base64url"));
    return cert.checkHost(NAME) && cert.verify(cert.publicKey) ? cert.toString() : null;
  } catch { return null; }
}

function reach(origin, ca, signal) {
  return new Promise((resolve, reject) => {
    const u = new URL(origin);
    // Checked like any public site, except that the owner's own certificate is the only one that counts.
    const socket = connect({
      host: u.hostname, port: Number(u.port), servername: NAME, ca, rejectUnauthorized: true, minVersion: "TLSv1.3",
    });
    const stop = error => { signal.removeEventListener("abort", quit); socket.destroy(); reject(error); };
    const quit = () => stop(new Error("offline"));
    if (signal.aborted) return quit();
    signal.addEventListener("abort", quit, { once: true });
    socket.once("error", () => stop(new Error(socket.authorizationError ? "stranger" : "offline")));
    socket.once("secureConnect", () => {
      signal.removeEventListener("abort", quit);
      resolve(socket);
    });
  });
}

/** The first address that answers with the right certificate. The others are closed unused. */
async function open(origins, ca, signal) {
  const rest = new AbortController();
  const both = AbortSignal.any([signal, rest.signal]);
  let taken = false;
  const tries = origins.map(origin => reach(origin, ca, both).then(socket => {
    if (taken) { socket.destroy(); throw new Error("offline"); }
    taken = true;
    return { socket, origin };
  }));
  try {
    return await Promise.any(tries);
  } catch (e) {
    throw new Error(e.errors?.some(x => x.message === "stranger") ? "stranger" : "offline");
  } finally { rest.abort(); }
}

/** Same shape as fetch, for the few JSON requests of this plugin. Redirects are never followed. */
export async function homeFetch(origins, cert, path, { headers, body, signal }) {
  const ca = homeCertificate(cert);
  if (!ca) throw new Error("invalid");
  const { socket, origin } = await open(origins, ca, signal);
  return new Promise((resolve, reject) => {
    const req = request({
      createConnection: () => socket, method: "POST", path, signal,
      headers: { ...headers, Host: new URL(origin).host, "Content-Length": Buffer.byteLength(body), Connection: "close" },
    }, res => {
      res.once("close", () => socket.destroy());
      resolve(new Response(Readable.toWeb(res), { status: res.statusCode, headers: { "content-type": res.headers["content-type"] ?? "" } }));
    });
    req.once("error", () => { socket.destroy(); reject(new Error("offline")); });
    req.end(body);
  });
}
