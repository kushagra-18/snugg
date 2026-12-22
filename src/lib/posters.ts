import { api, backend, type Item } from "./api";
import { refresh, useStore } from "./store";

/**
 * Draws thumbnails for formats only the webview can decode: videos, HEIC and
 * AVIF photos. One at a time, and once per item per session.
 */
const tried = new Set<string>();
let working = false;

const wants = (item: Item) =>
  !item.thumb &&
  item.cloud !== "cloud-only" &&
  !item.trashed_at &&
  !tried.has(item.id) &&
  (item.mime.startsWith("video/") || /^image\/(heic|avif)/.test(item.mime));

function within<T>(ms: number, work: (done: (value: T) => void, fail: () => void) => void) {
  return new Promise<T>((done, fail) => {
    setTimeout(fail, ms);
    work(done, fail);
  });
}

async function draw(item: Item): Promise<number[]> {
  const source = backend.asset("file", item);
  let picture: HTMLVideoElement | HTMLImageElement;
  let [width, height] = [0, 0];
  if (item.mime.startsWith("video/")) {
    const video = document.createElement("video");
    picture = video;
    video.crossOrigin = "anonymous";
    video.muted = true;
    video.preload = "auto";
    await within<void>(15_000, (done, fail) => {
      video.onerror = fail;
      video.onloadedmetadata = () => (video.currentTime = Math.min(1, video.duration / 3));
      video.onseeked = () => done();
      video.src = source;
    });
    [width, height] = [video.videoWidth, video.videoHeight];
  } else {
    const image = new Image();
    picture = image;
    image.crossOrigin = "anonymous";
    await within<void>(15_000, (done, fail) => {
      image.onerror = fail;
      image.onload = () => done();
      image.src = source;
    });
    [width, height] = [image.naturalWidth, image.naturalHeight];
  }
  const scale = Math.min(1, 480 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  // WebKit reports a seek as finished before there is a frame to draw, so
  // keep looking until something opaque arrives.
  for (let tries = 0; ; tries++) {
    context.drawImage(picture, 0, 0, canvas.width, canvas.height);
    if (context.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data[3]) break;
    if (tries === 20) throw new Error("nothing was drawn");
    await new Promise((done) => setTimeout(done, 100));
  }
  picture.removeAttribute("src");
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  if (!blob) throw new Error("nothing was drawn");
  return [...new Uint8Array(await blob.arrayBuffer())];
}

export async function drawMissingPosters() {
  if (working) return;
  working = true;
  let drawn = 0;
  try {
    let item: Item | undefined;
    while (useStore.getState().phase === "open" && (item = useStore.getState().items.find(wants))) {
      tried.add(item.id);
      try {
        await api.setThumbnail(item.id, await draw(item));
        drawn++;
      } catch {
        // The drawn paper icon is a fine fallback.
      }
    }
  } finally {
    working = false;
  }
  if (drawn) await refresh();
}
