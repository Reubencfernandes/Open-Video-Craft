/**
 * Preview colour: draws a video frame through the same stages as the export
 * (lutrgb, colorchannelmixer, lut3d trilinear, vignette) in a WebGL2 shader.
 * `split` shows the untouched frame left of that point, for before / after.
 */
import type { ColorStages, CubeLut } from "../../shared/editor-domain";

const vertexSource = `#version 300 es
in vec2 position;
out vec2 uv;
void main() {
  uv = vec2(position.x * 0.5 + 0.5, 0.5 - position.y * 0.5);
  gl_Position = vec4(position, 0.0, 1.0);
}`;

const fragmentSource = `#version 300 es
precision highp float;
precision highp sampler3D;
uniform sampler2D frame;
uniform sampler3D lut;
uniform bool useLut;
uniform vec3 lutMin;
uniform vec3 lutRange;
uniform float lutSize;
uniform float gain;
uniform float offset;
uniform mat3 mixer;
uniform float angle;
uniform vec2 size;
uniform float split;
in vec2 uv;
out vec4 color;
void main() {
  vec3 c = texture(frame, uv).rgb;
  if (split >= 0.0 && abs(uv.x - split) * size.x < 1.5) {
    color = vec4(1.0);
    return;
  }
  if (split >= 0.0 && uv.x < split) {
    color = vec4(c, 1.0);
    return;
  }
  c = clamp(c * gain + offset, 0.0, 1.0);
  c = clamp(mixer * c, 0.0, 1.0);
  if (useLut) {
    vec3 cell = clamp((c - lutMin) / lutRange, 0.0, 1.0);
    c = texture(lut, cell * (lutSize - 1.0) / lutSize + 0.5 / lutSize).rgb;
  }
  if (angle > 0.0) {
    float d = length((uv - 0.5) * size) / length(size * 0.5);
    float k = cos(angle * d);
    c *= d > 1.0 ? 0.0 : k * k * k * k;
  }
  color = vec4(c, 1.0);
}`;

export class ColorRenderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly program: WebGLProgram;
  private readonly frame: WebGLTexture;
  private readonly lutTexture: WebGLTexture;
  private lut: CubeLut | null = null;
  private readonly uniforms: Record<string, WebGLUniformLocation | null> = {};

  static create(canvas: HTMLCanvasElement): ColorRenderer | null {
    const gl = canvas.getContext("webgl2", { alpha: false, premultipliedAlpha: false, preserveDrawingBuffer: false });
    return gl ? new ColorRenderer(gl) : null;
  }

  private constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "Shader error");
      return shader;
    };
    const program = gl.createProgram()!;
    gl.attachShader(program, compile(gl.VERTEX_SHADER, vertexSource));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragmentSource));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "Link error");
    this.program = program;
    gl.useProgram(program);
    for (const name of ["frame", "lut", "useLut", "lutMin", "lutRange", "lutSize", "gain", "offset", "mixer", "angle", "size", "split"]) {
      this.uniforms[name] = gl.getUniformLocation(program, name);
    }
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, "position");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

    this.frame = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.frame);
    for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) {
      gl.texParameteri(gl.TEXTURE_2D, key, value);
    }
    this.lutTexture = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, this.lutTexture);
    for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE]]) {
      gl.texParameteri(gl.TEXTURE_3D, key, value);
    }
    gl.uniform1i(this.uniforms.frame, 0);
    gl.uniform1i(this.uniforms.lut, 1);
  }

  setLut(lut: CubeLut | null): void {
    if (lut === this.lut) return;
    this.lut = lut;
    if (!lut) return;
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, this.lutTexture);
    // Half floats filter linearly without an extension.
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB16F, lut.size, lut.size, lut.size, 0, gl.RGB, gl.FLOAT, lut.data);
  }

  /** Draws the current frame; false when the video has none yet. */
  draw(video: HTMLVideoElement, width: number, height: number, stages: ColorStages | null, split: number | null): boolean {
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || video.videoWidth <= 0) return false;
    const gl = this.gl;
    const canvas = gl.canvas as HTMLCanvasElement;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    gl.useProgram(this.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.frame);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
    } catch {
      return false;
    }
    const neutral = stages ?? { gain: 1, offset: 0, matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1], vignetteAngle: 0 };
    gl.uniform1f(this.uniforms.gain, neutral.gain);
    gl.uniform1f(this.uniforms.offset, neutral.offset);
    // Rows are output channels; WebGL wants columns, so transpose.
    const m = neutral.matrix;
    gl.uniformMatrix3fv(this.uniforms.mixer, false, [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]);
    gl.uniform1f(this.uniforms.angle, neutral.vignetteAngle);
    gl.uniform2f(this.uniforms.size, video.videoWidth, video.videoHeight);
    gl.uniform1f(this.uniforms.split, split ?? -1);
    const lut = stages ? this.lut : null;
    gl.uniform1i(this.uniforms.useLut, lut ? 1 : 0);
    if (lut) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_3D, this.lutTexture);
      gl.uniform3f(this.uniforms.lutMin, ...lut.domainMin);
      gl.uniform3f(this.uniforms.lutRange, lut.domainMax[0] - lut.domainMin[0], lut.domainMax[1] - lut.domainMin[1], lut.domainMax[2] - lut.domainMin[2]);
      gl.uniform1f(this.uniforms.lutSize, lut.size);
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return true;
  }
}
