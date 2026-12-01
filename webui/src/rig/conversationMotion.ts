// A glance settles before the shoulders catch up. Only a pause between phrases
// rearms the nod, so individual vowels don't pump the entire puppet.
export function createConversationState() {
  return { glance: 0, shoulders: 0, quietSeconds: 1, beatSeconds: 1, accent: 0 };
}

export function advanceConversation(state: ReturnType<typeof createConversationState>, dt: number,
  direction: number, speech: number) {
  state.glance += (direction - state.glance) * -Math.expm1(-dt / .16);
  state.shoulders += (state.glance - state.shoulders) * -Math.expm1(-dt / .29);
  state.beatSeconds += dt;
  if (speech < .08) state.quietSeconds += dt;
  if (speech >= .18) {
    if (state.quietSeconds >= .38 && state.beatSeconds >= .52) {
      state.beatSeconds = 0;
      state.accent = .6;
    }
    state.quietSeconds = 0;
  }
  if (state.beatSeconds < .12) state.accent = Math.max(state.accent, speech);
  const phase = Math.min(1, state.beatSeconds / .48);
  const nod = phase === 1 ? 0 : Math.sin(Math.PI * phase) ** 2 * state.accent;
  return { glance: state.glance, shoulders: state.shoulders, nod };
}
