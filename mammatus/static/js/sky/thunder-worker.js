// Thunder, worked out off the main thread (see synthThunder in audio.js): the samples go back as transferred
// buffers, so nothing is copied.
import { synthThunder } from "./audio.js";

self.onmessage = (e) => {
  const { id, flash, ear, heading, sampleRate } = e.data;
  let th = null;
  try { th = synthThunder(flash, ear, { heading, sampleRate }); } catch (err) { console.warn("Mammatus: thunder", err); }
  if (th) self.postMessage({ id, th }, [th.L.buffer, th.R.buffer]);
  else self.postMessage({ id, th: null });
};
