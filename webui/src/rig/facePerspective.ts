interface FaceBounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function warpFacialSphere(out: Float32Array | number[], x: number, y: number,
  face: FaceBounds, yaw: number, pitch: number, strength: number) {
  if (strength <= 0 || (!yaw && !pitch)) {
    out[0] = x;
    out[1] = y;
    return;
  }
  const halfW = Math.max(1, (face.x1 - face.x0) / 2);
  const halfH = Math.max(1, (face.y1 - face.y0) / 2);
  const nx = (x - (face.x0 + face.x1) / 2) / halfW;
  const ny = (y - (face.y0 + face.y1) / 2) / halfH;
  const r2 = nx * nx + .85 * ny * ny;
  const dome = Math.exp(-.55 * r2);
  const envelope = Math.exp(-.35 * Math.max(0, r2 - .6));
  const u = Math.max(-1.25, Math.min(1.25, nx));
  // Positive yaw compresses the right (far) eye while advancing the dome.
  const perspective = -.5 * .085 * strength * yaw * u * u * halfW * envelope;
  const domeX = yaw * halfW * .055 * dome * strength;
  const domeY = -pitch * halfH * .042 * dome * strength;
  const pitchArc = pitch * halfH * .030 * (u * u - .35) * envelope * strength;
  out[0] = x + perspective + domeX;
  out[1] = y + domeY + pitchArc;
}
