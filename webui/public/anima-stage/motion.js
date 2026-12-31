/* The renderer accepts a small subset of local motion3 curves. No sounds or model events are executed. */
export function clip(data) {
  const seconds = data?.Meta?.Duration;
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 120 || !Array.isArray(data.Curves) || data.Curves.length > 512) return;
  const tracks = [];
  let points = 0;
  for (const curve of data.Curves) {
    if (curve?.Target !== "Parameter" || typeof curve.Id !== "string") continue;
    const a = curve.Segments;
    if (!Array.isArray(a) || a.length < 5 || (points += a.length) > 100000 || !a.every(n => Number.isFinite(n) && Math.abs(n) <= 100000)) return;
    const parts = [];
    let t = a[0], value = a[1];
    for (let i = 2; i < a.length;) {
      const kind = a[i++], width = kind === 1 ? 6 : 2;
      if (![0, 1, 2, 3].includes(kind) || i + width > a.length) return;
      const end = a[i + width - 2], next = a[i + width - 1];
      if (end < t || end > seconds + .1) return;
      parts.push({ kind, t, value, end, next, controls: kind === 1 ? a.slice(i, i + 4) : null });
      t = end; value = next; i += width;
    }
    tracks.push({ id: curve.Id, parts });
  }
  if (tracks.length) return { seconds, tracks };
}

function bezier(a, b, c, d, u) {
  const v = 1 - u;
  return a * v ** 3 + 3 * v * u * (b * v + c * u) + d * u ** 3;
}

export function sample({ parts }, at) {
  let left = 0, right = parts.length;
  while (left < right) {
    const mid = (left + right) >> 1;
    if (at < parts[mid].end) right = mid;
    else left = mid + 1;
  }
  if (left === parts.length) return parts.at(-1).next;
  const { t, value, end, next, kind, controls } = parts[left];
  if (at <= t || kind === 2) return value;
  if (kind === 3) return next;
  if (kind === 0) return value + (next - value) * (at - t) / (end - t);
  // Non-uniform cubic handles encode both time and value.
  const [x, y, x2, y2] = controls;
  let low = 0, high = 1;
  for (let j = 0; j < 12; j++) {
    const middle = (low + high) / 2;
    if (bezier(t, x, x2, end, middle) < at) low = middle;
    else high = middle;
  }
  return bezier(value, y, y2, next, (low + high) / 2);
}

export function pose(p, pack, motions) {
  const index = new Map(p.ids.map((id, i) => [id, i]));
  const lids = pack.eyes.length ? pack.eyes : ["ParamEyeLOpen", "ParamEyeROpen"];
  const mouth = pack.lips.length ? pack.lips : ["ParamMouthOpenY"];
  function set(id, value, weight = 1) {
    const i = index.get(id);
    if (i === undefined) return;
    const desired = p.values[i] + (value - p.values[i]) * weight;
    p.values[i] = Math.max(p.minimumValues[i], Math.min(p.maximumValues[i], desired));
  }
  function apply(motion, s, fade = 1) {
    for (const track of motion.tracks) set(track.id, sample(track, s), fade);
  }
  return (s, state) => {
    p.values.set(p.defaultValues);
    const warm = ["bright", "warm"].includes(state.tint);
    const low = ["low", "cool"].includes(state.tint);
    if (!state.still) {
      set("ParamBreath", .48 - .42 * Math.cos(s * 1.5));
      set("ParamAngleZ", 2.6 * Math.sin(s * .84));
      set("ParamBodyAngleX", 1.4 * Math.sin(s * .66));
      if (motions.idle) apply(motions.idle, s % motions.idle.seconds);
      const blink = Math.max(0, 1 - Math.abs(s % 4.27 - 3.2) / .105);
      if (blink) for (const id of lids) set(id, 0, blink);
      const tilt = (state.x || 0), lift = (state.y || 0);
      if (tilt || lift) {
        set("ParamEyeBallX", tilt); set("ParamEyeBallY", lift);
        set("ParamAngleX", tilt * 24, .68); set("ParamAngleY", lift * 17, .62);
        set("ParamBodyAngleX", tilt * 6, .46);
      }
      if (state.tap) {
        const key = state.tap.key, age = s - state.tap.at, target = motions[key];
        if (target && age >= 0 && age < target.seconds) {
          apply(target, age, Math.min(1, age / .1, (target.seconds - age) / .22));
        } else if (!target && age >= 0 && age < .75) {
          const wave = Math.sin(Math.PI * age / .75);
          set("ParamAngleZ", key === "head" ? -9 : 7, wave);
          set("ParamBodyAngleY", 4, wave); set("ParamMouthForm", .52, wave);
        }
      }
    }
    if (warm || low) {
      set("ParamMouthForm", warm ? .52 : -.28, .62);
      for (const id of ["ParamBrowLY", "ParamBrowRY"]) set(id, warm ? .16 : -.23);
    }
    // SpeechSynthesis does not expose samples. Drive a bounded envelope only while this voice plays.
    const opening = state.playing && !state.still ? .17 + .63 * Math.abs(Math.sin(s * 13.6) * Math.cos(s * 4.4)) : 0;
    for (const id of mouth) set(id, opening);
  };
}

const cross = (x1, y1, x2, y2, x3, y3) => (x1 - x3) * (y2 - y3) - (x2 - x3) * (y1 - y3);
function contains(drawables, i, x, y) {
  if (drawables.opacities[i] <= .01) return false;
  const positions = drawables.vertexPositions[i], indices = drawables.indices[i];
  for (let j = 0; j < indices.length; j += 3) {
    const a = 2 * indices[j], b = 2 * indices[j + 1], c = 2 * indices[j + 2];
    const e = cross(x, y, positions[a], positions[a + 1], positions[b], positions[b + 1]);
    const f = cross(x, y, positions[b], positions[b + 1], positions[c], positions[c + 1]);
    const g = cross(x, y, positions[c], positions[c + 1], positions[a], positions[a + 1]);
    if (Math.abs(e + f + g) > 1e-10 && ((e >= 0 && f >= 0 && g >= 0) || (e <= 0 && f <= 0 && g <= 0))) return true;
  }
  return false;
}

export function hitAt(drawables, hits, x, y) {
  let matched = false;
  for (const { id, name } of hits) {
    const i = drawables.ids.indexOf(id);
    if (i < 0) continue;
    matched = true;
    if (contains(drawables, i, x, y)) return /head|face|头|脸|頭|顔/i.test(name) ? "head" : "body";
  }
  // Some models have no hit-area entries. Give a small response on the visible mesh only.
  if (!matched && drawables.ids.some((_, i) => contains(drawables, i, x, y))) return y > 0 ? "head" : "body";
}
