/* Small WebGL 1 renderer for Cubism Core meshes. Textures arrive as File objects from the parent. */
const vertex = `
attribute vec2 pos;
attribute vec2 uv;
uniform vec4 placement;
varying vec2 tex;
varying vec2 maskPos;
void main(){
  vec2 point = pos * placement.xy + placement.zw;
  gl_Position = vec4(point, 0.0, 1.0);
  tex = vec2(uv.x, 1.0-uv.y);
  maskPos = point * 0.5 + 0.5;
}`;
const fragment = `
precision mediump float;
uniform sampler2D source;
uniform sampler2D mask;
uniform float coverage;
uniform float opacity;
uniform vec3 multiply;
uniform vec3 screen;
varying vec2 tex;
varying vec2 maskPos;
void main(){
  vec4 pixel = texture2D(source, tex);
  pixel.rgb *= multiply;
  pixel.rgb += (pixel.a - pixel.rgb) * screen;
  if (coverage != 0.0) {
    float alpha = texture2D(mask, maskPos).a;
    pixel *= coverage > 0.0 ? alpha : 1.0 - alpha;
  }
  gl_FragColor = pixel * opacity;
}`;

function program(gl) {
  const result = gl.createProgram();
  for (const [kind, code] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(kind);
    gl.shaderSource(shader, code);
    gl.compileShader(shader);
    gl.attachShader(result, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(result);
  if (!gl.getProgramParameter(result, gl.LINK_STATUS)) {
    gl.deleteProgram(result);
    throw new Error("unsupported");
  }
  return result;
}

export async function renderer(canvas, core, model, files, signal) {
  const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: true, powerPreference: "low-power" });
  if (!gl || typeof createImageBitmap !== "function") throw new Error("unsupported");
  const d = model.drawables, info = model.canvasinfo, maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  const utils = core.Utils;
  if (!d.count || d.count > 4096 || !info || !(info.CanvasWidth > 0 && info.CanvasHeight > 0 && info.PixelsPerUnit > 0)) {
    throw new Error("invalid");
  }
  const pipeline = program(gl);
  const buffers = [], textures = [], fb = gl.createFramebuffer();
  function release() {
    buffers.forEach(b => gl.deleteBuffer(b));
    textures.forEach(t => gl.deleteTexture(t));
    gl.deleteFramebuffer(fb);
    gl.deleteProgram(pipeline);
  }
  signal.addEventListener("abort", release, { once: true });
  function buffer(kind, data) {
    const id = gl.createBuffer();
    buffers.push(id);
    gl.bindBuffer(kind, id);
    gl.bufferData(kind, data, data ? gl.STATIC_DRAW : gl.DYNAMIC_DRAW);
    return id;
  }
  function texture() {
    const id = gl.createTexture();
    textures.push(id);
    gl.bindTexture(gl.TEXTURE_2D, id);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return id;
  }
  gl.useProgram(pipeline);
  const attr = name => {
    const slot = gl.getAttribLocation(pipeline, name);
    gl.enableVertexAttribArray(slot);
    return slot;
  };
  const pos = attr("pos"), uv = attr("uv");
  const uniform = name => gl.getUniformLocation(pipeline, name);
  const placement = uniform("placement"), opacity = uniform("opacity"), cover = uniform("coverage");
  const multiply = uniform("multiply"), screen = uniform("screen");
  gl.uniform1i(uniform("source"), 0);
  gl.uniform1i(uniform("mask"), 1);
  const meshes = Array.from({ length: d.count }, (_, i) => {
    if (d.textureIndices[i] < 0 || d.textureIndices[i] >= files.length) throw new Error("invalid");
    return {
      vertices: buffer(gl.ARRAY_BUFFER, 0), uv: buffer(gl.ARRAY_BUFFER, d.vertexUvs[i]),
      elements: buffer(gl.ELEMENT_ARRAY_BUFFER, d.indices[i]),
      mask: Array.from(d.masks[i] ?? []).slice(0, d.maskCounts[i]),
    };
  });
  for (const file of files) {
    signal.throwIfAborted();
    const bitmap = await createImageBitmap(file, { premultiplyAlpha: "premultiply", imageOrientation: "none" });
    try {
      signal.throwIfAborted();
      if (bitmap.width > maxSize || bitmap.height > maxSize) throw new Error("unsupported");
      texture();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
      // Small phone and home views otherwise shimmer when sampling a full-size atlas.
      if (!(bitmap.width & (bitmap.width - 1)) && !(bitmap.height & (bitmap.height - 1))) {
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      }
      if (gl.getError() !== gl.NO_ERROR) throw new Error("unsupported");
    } finally { bitmap.close(); }
  }
  const clipping = texture(), matrix = new Float32Array(4);
  const sorted = meshes.map((_, i) => i);
  gl.enable(gl.BLEND);
  gl.clearColor(0, 0, 0, 0);
  function size() {
    const density = Math.min(devicePixelRatio || 1, 2, 2048 / Math.max(1, canvas.clientWidth, canvas.clientHeight));
    const w = canvas.width = Math.max(1, Math.round(canvas.clientWidth * density));
    const h = canvas.height = Math.max(1, Math.round(canvas.clientHeight * density));
    const compact = canvas.clientHeight <= 260 && canvas.clientWidth > canvas.clientHeight;
    const scale = Math.min(w / info.CanvasWidth, h / info.CanvasHeight * (compact ? 1.96 : .98));
    matrix[0] = info.PixelsPerUnit * scale * 2 / w;
    matrix[1] = info.PixelsPerUnit * scale * 2 / h;
    matrix[2] = (info.CanvasOriginX - info.CanvasWidth * .5) * scale * 2 / w;
    matrix[3] = .98 - info.CanvasOriginY * scale * 2 / h;
    gl.viewport(0, 0, w, h);
    gl.uniform4fv(placement, matrix);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, clipping);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, clipping, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error("unsupported");
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  function mesh(i, maskPass = false) {
    const data = meshes[i];
    if (!data || !d.indexCounts[i]) return;
    const flags = d.constantFlags[i];
    gl.bindBuffer(gl.ARRAY_BUFFER, data.vertices);
    gl.bufferData(gl.ARRAY_BUFFER, d.vertexPositions[i], gl.DYNAMIC_DRAW);
    gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, data.uv);
    gl.vertexAttribPointer(uv, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, data.elements);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, textures[d.textureIndices[i]]);
    gl.uniform1f(opacity, maskPass ? 1 : d.opacities[i]);
    gl.uniform1f(cover, !maskPass && data.mask.length ? (utils.hasIsInvertedMaskBit(flags) ? -1 : 1) : 0);
    const at = 4 * i;
    if (d.multiplyColors) gl.uniform3fv(multiply, d.multiplyColors.subarray(at, at + 3));
    else gl.uniform3f(multiply, 1, 1, 1);
    if (d.screenColors) gl.uniform3fv(screen, d.screenColors.subarray(at, at + 3));
    else gl.uniform3f(screen, 0, 0, 0);
    if (!maskPass && utils.hasBlendAdditiveBit(flags)) gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
    else if (!maskPass && utils.hasBlendMultiplicativeBit(flags)) gl.blendFuncSeparate(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawElements(gl.TRIANGLES, d.indexCounts[i], gl.UNSIGNED_SHORT, 0);
  }
  function draw() {
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, clipping);
    let last = "";
    sorted.sort((a, b) => d.renderOrders[a] - d.renderOrders[b]);
    for (const i of sorted) {
      if (!utils.hasIsVisibleBit(d.dynamicFlags[i]) || d.opacities[i] <= .001) continue;
      const ids = meshes[i].mask;
      if (ids.length && ids.join() !== last) {
        // Reuse a single framebuffer. Never sample its texture while it is the render target.
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, textures[0]);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.clear(gl.COLOR_BUFFER_BIT);
        for (const id of ids) mesh(id, true);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, clipping);
        last = ids.join();
      }
      mesh(i);
    }
    d.resetDynamicFlags();
  }
  size();
  return {
    draw, size, point: (x, y) => [(x - matrix[2]) / matrix[0], (y - matrix[3]) / matrix[1]],
  };
}
