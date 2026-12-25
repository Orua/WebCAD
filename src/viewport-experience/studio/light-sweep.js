import {cameraDifferences, readCameraState} from '../navigation/camera-state.js';
import {sweepDefaults} from './light-strip.js';

const wrap = degrees => ((degrees + 180) % 360 + 360) % 360 - 180;
const ranges = {
  azimuth: [-180, 180], environmentRotation: [-180, 180], elevation: [-80, 80],
  width: [.025, .5], strength: [.1, 4],
};

export function createLightSweep({viewport, modes, getContext, comparison, notify}) {
  let session;
  let raf;
  let settings = {...sweepDefaults};
  let direction = 1;
  let playing = false;

  function update() {
    if (!session) return;
    modes.setSweep(settings);
    notify?.(read());
  }

  function guard() {
    if (!session) return false;
    const context = getContext();
    if (context.documentInstanceId !== session.context.documentInstanceId || context.revision !== session.context.revision
      || cameraDifferences(session.camera, readCameraState(viewport)).some(key => key !== 'aspect')) {
      stop();
      return false;
    }
    return true;
  }

  function start() {
    if (session) return read();
    const context = getContext();
    if (!context?.documentInstanceId || !Number.isInteger(context.revision)) throw new Error('没有可检查的活动文档');
    viewport.setCamera(viewport.cameraPose());
    session = {context: {...context}, camera: readCameraState(viewport), controls: viewport.controls.enabled};
    viewport.controls.enabled = false;
    update();
    return read();
  }

  function set(patch) {
    const next = {...settings};
    for (const [key, value] of Object.entries(patch)) {
      if (!Object.hasOwn(ranges, key) || !Number.isFinite(value) || value < ranges[key][0] || value > ranges[key][1]) {
        throw new Error('扫光参数超出可用范围');
      }
      next[key] = value;
    }
    settings = next;
    update();
    return read();
  }

  function pause() {
    if (raf !== undefined) cancelAnimationFrame(raf);
    raf = undefined;
    playing = false;
    notify?.(read());
  }

  function play() {
    if (playing) return;
    start();
    playing = true;
    let previous;
    const tick = now => {
      if (!guard()) return;
      if (previous !== undefined) {
        settings.azimuth = wrap(settings.azimuth + direction * Math.min(100, now - previous) * .05);
        update();
      }
      previous = now;
      if (playing) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    notify?.(read());
  }

  function stop() {
    if (!session) return;
    pause();
    viewport.controls.enabled = session.controls;
    session = undefined;
    modes.setSweep(null);
    notify?.(read());
  }

  function reset() {
    pause();
    settings = {...sweepDefaults};
    direction = 1;
    update();
  }

  function read() {
    return {active: Boolean(session), playing, direction, ...settings};
  }

  return {
    start, stop, pause, play, reset, set, guard, read,
    reverse() { direction *= -1; notify?.(read()); },
    capture(slot) {
      if (!guard()) throw new Error('请先开启扫光');
      return comparison.capture(slot);
    },
    dispose: stop,
  };
}
