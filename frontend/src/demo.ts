/**
 * Static demo site (GitHub Pages has no Python backend).
 * VITE_DEMO=record: requests go to the real API and Playwright stores the responses.
 * VITE_DEMO=replay: the same requests are answered from that recording.
 * Regular builds do not include this module.
 */
import { download as saveText } from "./api/client";

const API = "/api/v1/";
type Recorded = { status: number; type: string; file: string };
type RecorderWindow = Window & {
  demoLoad: (key: string) => Promise<{ status: number; type: string; body: string } | null>;
  demoSave: (key: string, status: number, type: string, body: string) => Promise<void>;
};

async function sha256(value: string | ArrayBuffer): Promise<string> {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Key order and unset fields must not matter: both sides send the same request. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).filter(([, item]) => item != null).sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, item]) => [key, canonical(item)]),
  );
}

export async function requestKey(url: string, init: RequestInit = {}): Promise<string> {
  const head = `${init.method ?? "GET"} ${url}`;
  if (init.body instanceof FormData) {
    const fields = await Promise.all([...init.body.entries()].map(async ([name, value]) =>
      [name, typeof value === "string" ? value : await sha256(await value.arrayBuffer())]));
    return `${head} ${await sha256(JSON.stringify(fields))}`;
  }
  if (typeof init.body === "string")
    return `${head} ${await sha256(JSON.stringify(canonical(JSON.parse(init.body))))}`;
  return head;
}

function notRecorded(): Response {
  const error = {
    code: "demo_not_recorded",
    message: "Это демонстрация без сервера: ответ есть только для готовых примеров. В генераторе это один или два элемента с исходными настройками. Для своих данных и параметров запустите проект локально.",
    details: null,
  };
  return new Response(JSON.stringify({ error }), { status: 503, headers: { "Content-Type": "application/json" } });
}

const toBase64 = async (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

export async function installDemo(mode: string): Promise<void> {
  const network = window.fetch.bind(window);
  let answer: (url: string, init?: RequestInit) => Promise<Response>;
  if (mode === "record") {
    const recorder = window as unknown as RecorderWindow;
    answer = async (url, init) => {
      const key = await requestKey(url, init);
      // Every click on an example must lead to the same stored spectrum, as it will in the replay.
      const saved = init?.method === "POST" ? await recorder.demoLoad(key) : null;
      if (saved)
        return new Response(Uint8Array.from(atob(saved.body), (char) => char.charCodeAt(0)),
          { status: saved.status, headers: { "Content-Type": saved.type } });
      const response = await network(url, init);
      const type = response.headers.get("Content-Type") ?? "application/octet-stream";
      // A refusal (4xx) is an answer of the model too; a server failure is not.
      if (response.status < 500) await recorder.demoSave(key, response.status, type, await toBase64(await response.clone().blob()));
      return response;
    };
  } else {
    const folder = `${import.meta.env.BASE_URL}demo/`;
    const index = await (await network(`${folder}index.json`)).json() as Record<string, Recorded>;
    answer = async (url, init) => {
      const key = await requestKey(url, init);
      const saved = index[key];
      if (!saved) {
        console.warn("demo: not recorded", key);
        return notRecorded();
      }
      const file = await network(folder + saved.file);
      if (!file.ok) return file;
      return new Response(await file.arrayBuffer(), { status: saved.status, headers: { "Content-Type": saved.type } });
    };
  }
  window.fetch = (input, init) =>
    typeof input === "string" && input.startsWith(API) ? answer(input, init) : network(input, init);

  // Download links point at the API too.
  document.addEventListener("click", (event) => {
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>(`a[href^="${API}"]`) : null;
    if (!link) return;
    event.preventDefault();
    const href = link.getAttribute("href")!;
    const type = new URLSearchParams(href.split("?")[1]).get("format") ?? "csv";
    void window.fetch(href).then(async (response) => {
      if (response.ok) saveText(link.getAttribute("download") || `spectralab.${type}`, await response.text(), response.headers.get("Content-Type") ?? "");
    });
  });
}
