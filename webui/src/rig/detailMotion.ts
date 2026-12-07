export type DetailPart = 'hair' | 'neck' | 'shirt' | 'sleeve' | 'skirt' | 'earring' | 'tie' | 'other';
export const detailLayers = {
  detailHair: ['front hair', 'back hair'],
  detailCloth: ['topwear', 'sleeve'],
  detailSkirt: ['bottomwear', 'skirt'],
  detailClothRoot: ['topwear', 'bottomwear', 'sleeve', 'skirt'],
  detailClothLag: ['topwear', 'bottomwear', 'sleeve', 'skirt', 'necktie', 'neckwear', 'neck ribbon'],
  detailHairLag: ['front hair', 'back hair'],
  hairPeriodSeconds: ['front hair', 'back hair'],
  hairAfterMotion: ['front hair', 'back hair'],
  detailChest: ['topwear'],
  detailShoulder: ['topwear', 'handwear', 'sleeve'],
  detailAccessory: ['earwear', 'hair ribbon', 'necktie', 'neckwear', 'neck ribbon'],
  detailGaze: ['irides'],
};
export function detailPart(name: string): DetailPart {
  if (detailLayers.detailHair.includes(name)) return 'hair';
  if (name === 'topwear') return 'shirt';
  if (name === 'handwear' || name === 'sleeve') return 'sleeve';
  if (name === 'bottomwear' || name === 'skirt') return 'skirt';
  if (name === 'earwear' || name === 'hair ribbon') return 'earring';
  if (detailLayers.detailAccessory.includes(name)) return 'tie';
  return name === 'neck' ? 'neck' : 'other';
}
type Follower = { position: number; velocity: number };
const follower = (): Follower => ({ position: 0, velocity: 0 });
export function createDetailState() {
  return { cloth: follower(), hem: follower(), ornament: follower(), chest: follower(), ready: false };
}
export type DetailState = ReturnType<typeof createDetailState>;

// Exact critically damped step for a constant target over dt. Displacement is
// relative to the attachment, so a steady pose settles even at low frame rates.
function follow(s: Follower, target: number, rate: number, dt: number, reset: boolean) {
  if (reset) { s.position = target; s.velocity = 0; return 0; }
  const offset = s.position - target, speed = s.velocity + rate * offset;
  const decay = Math.exp(-rate * dt);
  s.position = target + (offset + speed * dt) * decay;
  s.velocity = (s.velocity - rate * speed * dt) * decay;
  return Math.tanh((s.position - target) * 2);
}

// A suspended tip crosses the resting position after a turn. Integrate the
// damped oscillator analytically so a slower render loop cannot amplify it.
export function advanceDampedOscillator(s: Follower, target: number, dt: number, damping: number, frequency: number) {
  const offset = s.position - target, velocity = s.velocity;
  const decay = Math.exp(-damping * dt), cos = Math.cos(frequency * dt), sin = Math.sin(frequency * dt);
  const next = decay * (offset * cos + (velocity + damping * offset) * sin / frequency);
  s.velocity = decay * (velocity * cos - (damping * velocity + (frequency ** 2 + damping ** 2) * offset) * sin / frequency);
  s.position = target + next;
}

function swing(s: Follower, target: number, dt: number, reset: boolean, damping: number, frequency: number,
  attachment = target) {
  if (reset) { s.position = target; s.velocity = 0; return 0; }
  advanceDampedOscillator(s, target, dt, damping, frequency);
  return Math.tanh((s.position - attachment) * 2);
}
export function sampleDetailMotion(state: DetailState, dt: number, head: number, torso: number,
  lift: number, drive: number, breeze: number, clothLag: number, settling: number) {
  const reset = !state.ready || drive <= 0;
  state.ready = drive > 0;
  const rate = 18 - 10 * clothLag;
  const cloth = swing(state.cloth, torso, dt, reset, rate * .85 / settling, rate) + .10 * breeze;
  // The free edge follows the moving middle of the cloth. Both offsets are
  // measured from the torso, since its motion is already applied to the mesh.
  const middle = state.cloth.position + .07 * breeze;
  const hem = swing(state.hem, middle, dt, reset, rate * .55 / settling, rate * .78, torso);
  return {
    cloth: drive * cloth,
    hem: drive * hem,
    ornament: drive * swing(state.ornament, head, dt, reset, 5.4 / settling, 7.2),
    chest: drive * follow(state.chest, lift, 9 / settling, dt, reset),
  };
}
