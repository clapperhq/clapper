// The whole 3D scene lives in this worker on an OffscreenCanvas: shader compiles and frames never block the page.
import { createScene } from "./orb-scene.js";

let scene = null;
const queue = [];
const run = async ([fn, ...args]) => {
  const r = await scene[fn](...args);
  if (fn === "snap") postMessage({ blob: r, name: args[0] });
};
addEventListener("message", async ({ data }) => {
  if (data.init) {
    try {
      scene = await createScene(data.canvas, data.init);
      queue.splice(0).forEach(run);
      postMessage({ ready: true });
    } catch (e) { postMessage({ failed: String(e.message) }); }
  } else if (scene) run(data.call);
  else queue.push(data.call);
});
