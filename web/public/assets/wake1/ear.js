// A background thread that listens for one name. Sound comes in, "woke" goes out, nothing is kept or sent anywhere.
importScripts("engine.js", "spotter.js");
// "Hey Tudumm" the ways people say it, in the model's sound alphabet
const NAME = ["HH EY1 T UW1 D AH1 M @1", "HH EY1 T UW1 D AA1 M @2", "HH EY1 T AH0 D AH1 M @3", "HH EY1 T UW1 D AH0 M @4", "HH EY1 D UW1 D AH1 M @5"];
const THRESHOLD = 0.05, SCORE = 2;
let spotter, stream, rate = 16000, step = 0, sum = 0, count = 0, since = 0;

const file = async (name) => {
  const r = await fetch(name);
  if (!r.ok) throw new Error(name);
  return new Uint8Array(await r.arrayBuffer());
};
async function load() {
  const M = {};
  const names = ["encoder.bin", "decoder.bin", "joiner.bin", "tokens.txt"];
  const [files] = await Promise.all([Promise.all(names.map(file)), Module(Object.assign(M, { locateFile: () => "engine.wasm", print() {}, printErr() {} }))]);
  names.forEach((n, i) => M.FS.writeFile("/" + n, files[i]));
  spotter = createKws(M, {
    featConfig: { samplingRate: 16000, featureDim: 80 },
    modelConfig: { transducer: { encoder: "/encoder.bin", decoder: "/decoder.bin", joiner: "/joiner.bin" }, tokens: "/tokens.txt", provider: "cpu", numThreads: 1, debug: 0 },
    maxActivePaths: 4, numTrailingBlanks: 1, keywordsScore: SCORE, keywordsThreshold: THRESHOLD, keywords: NAME.join("\n"),
  });
}
/** Averages neighbouring samples down to 16,000 a second, which also takes out sounds too high for it. */
function resample(x) {
  if (rate === 16000) return x;
  const k = 16000 / rate, out = new Float32Array(Math.ceil(x.length * k) + 1);
  let n = 0;
  for (let i = 0; i < x.length; i++) {
    sum += x[i];
    count++;
    step += k;
    if (step >= 1) {
      step -= 1;
      out[n++] = sum / count;
      sum = count = 0;
    }
  }
  return out.subarray(0, n);
}
function fresh() {
  if (stream) stream.free();
  stream = spotter.createStream();
  stream.acceptWaveform(16000, new Float32Array(3200));
  since = 0;
}
const ready = load();
ready.then(() => postMessage("ready"), () => postMessage("failed"));
onmessage = async (e) => {
  try {
    await ready;
  } catch {
    return;
  }
  if (!(e.data instanceof Float32Array)) {
    rate = e.data.rate;
    step = sum = count = 0;
    return fresh();
  }
  if (!stream) return;
  const x = resample(e.data);
  stream.acceptWaveform(16000, x);
  since += x.length;
  while (spotter.isReady(stream)) {
    spotter.decode(stream);
    if (spotter.getResult(stream).keyword) {
      fresh();
      return postMessage("woke");
    }
  }
  // starts afresh every ten minutes so memory never grows
  if (since > 16000 * 600) fresh();
};
