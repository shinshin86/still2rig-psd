import { expressionParameterNames, isExpressionId } from '../../../src/expressionPresets.mjs';
import type { PsdMotionParameters } from '../psdMotionProfile';
import type { TrackingInput } from '../tracking/pose.mjs';
import { advanceConversation, advanceSpeechArticulation, createConversationState, createSpeechArticulation,
  neutralSpeechArticulation } from './conversationMotion';
import { createDetailState, sampleDetailMotion, type DetailState } from './detailMotion';
import { advanceExpressionReaction, advanceExpressionStance, createExpressionReaction, createExpressionStance,
  setExpressionStance, startExpressionReaction, type ExpressionReaction, type ExpressionStance } from './expressionReaction';
import { advanceIdleFluid, createIdleFluid } from './idleFluid';
import { advanceIrisSettle, createIrisSettle, type IrisSettle } from './irisSettle';
import { createLookTargetController, type LookTargetState } from './lookTarget.mjs';
import { mouthRestWeight, type MouthContour } from './mouthExpression.mjs';
import { advanceOrganicIdle, createOrganicIdle } from './organicIdle';
import { advanceActionLoop, createActionLoopState, setActionLoop, type ActionLoopState } from './actionLoop';

type Tracking = Partial<TrackingInput> | null;
type ConversationState = ReturnType<typeof createConversationState>;
type Reaction = ReturnType<typeof advanceExpressionReaction>;

const clamp = (value: number) => Math.max(-1, Math.min(1, value));

// Each extended avatar owns its followers. The original solver neither creates
// this state nor runs the extra input, mesh or deformation passes.
export class ExtendedAvatarMotion {
  readonly lookTarget = createLookTargetController();
  private conversation = createConversationState();
  private speechArticulation = createSpeechArticulation();
  private voiceTail = 0;
  private reaction = createExpressionReaction();
  private stance = createExpressionStance();
  private fluid = createIdleFluid();
  private organic = createOrganicIdle();
  private action = createActionLoopState();
  private iris = createIrisSettle();
  irisFrame?: ReturnType<typeof advanceIrisSettle>;
  private detail = createDetailState();
  secondary = { cloth: 0, hem: 0, ornament: 0, chest: 0 };

  resetConversation() {
    this.conversation = createConversationState();
    this.voiceTail = 0;
  }

  setExpression(id: string) {
    if (isExpressionId(id)) startExpressionReaction(this.reaction, id);
  }

  cancelExpressionReaction() {
    this.reaction = { ...this.reaction, elapsed: 1, carry: null };
  }

  advanceReaction(dt: number) {
    return advanceExpressionReaction(this.reaction, dt);
  }

  updateIris(params: PsdMotionParameters, dt: number, enabled: boolean, flexLash: boolean) {
    this.irisFrame = advanceIrisSettle(this.iris, dt, params.eyeOpenL, params.eyeOpenR, params.eyeX, params.eyeY, enabled, flexLash);
  }

  articulateSpeech(dt: number, speech: number | null) {
    if (speech !== null) return advanceSpeechArticulation(this.speechArticulation, dt, speech);
    if (this.speechArticulation.slow || this.speechArticulation.fast) this.speechArticulation = createSpeechArticulation();
    return neutralSpeechArticulation;
  }

  advanceOrganicIdle(dt: number) {
    return advanceOrganicIdle(this.organic, dt, 1, Math.random);
  }

  resetOrganicIdle() {
    this.organic = createOrganicIdle();
  }

  setAction(id: string | null, speed?: number) {
    return setActionLoop(this.action, id, speed);
  }

  advanceAction(dt: number, enabled: boolean, hasCustom: (id: string) => boolean) {
    return advanceActionLoop(this.action, dt, enabled, hasCustom);
  }

  balance(target: PsdMotionParameters, tracking: Tracking, trackingWeight: number) {
    const follow = target.detailMotion * target.weightShiftFollow;
    if (!follow || !trackingWeight || tracking?.body === undefined) return;
    const shift = tracking.body * trackingWeight;
    target.weightShift = clamp(target.weightShift + shift * follow * (1 - Math.abs(target.weightShift)));
  }

  gaze(target: PsdMotionParameters, authored: PsdMotionParameters, tracking: Tracking, idle: number, time: number) {
    const amount = target.detailMotion * target.detailGaze * idle;
    if (!amount) return;
    if (!authored.eyeX && tracking?.eyeX === undefined) target.eyeX += amount * .19 * Math.sin(time * .42 + .55);
    if (!authored.eyeY && tracking?.eyeY === undefined) target.eyeY += amount * .08 * Math.sin(time * .31 + 2.2);
  }

  lipWidth(target: PsdMotionParameters, authored: PsdMotionParameters, tracking: Tracking,
    trackingWeight: number, contours: Record<string, MouthContour>) {
    if (!target.conversationMotion) return false;
    // Signed camera width selects artwork only when no authored expression owns the mouth.
    target.mouthForm = authored.mouthForm;
    if (tracking?.mouthForm === undefined || !trackingWeight ||
        expressionParameterNames.some(name => Math.abs(authored[name as keyof PsdMotionParameters]) > .001)) return false;
    const form = tracking.mouthForm * trackingWeight;
    if (contours[form > 0 ? 'mouth_round' : 'mouth_laugh'] && contours.mouth_close && contours.mouth_open) {
      const t = Math.max(0, Math.min(1, (Math.abs(form) - .25) / .52));
      target[form > 0 ? 'mouthRound' : 'mouthLaugh'] = t * t * (3 - 2 * t);
    }
    return true;
  }

  pose(params: PsdMotionParameters, authored: PsdMotionParameters, tracking: Tracking, trackingWeight: number,
    voice: number | null, intensity: number, reaction: Reaction, dt: number, idleIntensity: number,
    tuning: { idleHeadScale: number; idleScale: number }, lively: number) {
    const strength = Math.min(1, intensity) * params.expressiveMotion;
    const looking = this.lookTarget.hasTarget();
    const room = (key: 'angleX' | 'angleY' | 'angleZ' | 'body' | 'eyeX' | 'eyeY' | 'brow', reserveManual = false) => {
      if (looking && (key === 'angleX' || key === 'angleY' || key === 'eyeX' || key === 'eyeY')) return 0;
      if ((reserveManual || key === 'eyeX' || key === 'eyeY' || key === 'brow') && authored[key] !== 0) return 0;
      return (1 - Math.abs(authored[key])) * (tracking?.[key] === undefined ? 1 : 1 - trackingWeight);
    };
    const add = (key: Parameters<typeof room>[0], amount: number) => {
      params[key] = clamp(params[key] + amount * room(key) * strength);
    };
    for (const key of ['angleX', 'angleY', 'angleZ', 'body', 'eyeX', 'eyeY'] as const) add(key, reaction[key]);

    setExpressionStance(this.stance, strength > 0 ? this.reaction.id : 'neutral', this.reaction.side);
    const stance = advanceExpressionStance(this.stance, dt);
    const moodDepth = Math.max(0, clamp(Math.max(params.foreheadShadow, params.eyeDim)));
    const fluid = advanceIdleFluid(this.fluid, dt, idleIntensity, params.expressiveMotion,
      1 + strength * (stance.tempo - 1), 1 + strength * (stance.swayScale - 1), tuning.idleHeadScale, tuning.idleScale, lively, moodDepth);
    for (const key of ['angleX', 'angleY', 'angleZ', 'eyeX', 'eyeY'] as const) {
      const bias = key === 'angleY' || key === 'angleZ' || key === 'eyeX' ? stance[key] : 0;
      params[key] = clamp(params[key] + (fluid[key] + bias * strength) * room(key, true));
    }
    const liftRoom = Math.min(room('body'), (1 - Math.abs(authored.angleY)) *
      (tracking?.angleY === undefined ? 1 : 1 - trackingWeight));
    const stanceLift = !authored.angleY && !authored.body ? stance.bodyLift : 0;
    const lift = (reaction.bodyLift + stanceLift) * liftRoom * strength;
    const armLift = reaction.armLift * (1 - Math.abs(authored.armY)) * (1 - Math.min(1, Math.abs(authored.armPos))) *
      room('body') * strength;
    if (voice !== null) this.voiceTail = .7;
    else this.voiceTail = Math.max(0, this.voiceTail - dt);
    if (!params.conversationMotion && !this.voiceTail) {
      return { nod: 0, lift, armLift, endBlink: false };
    }

    const direction = params.conversationMotion ? clamp(params.eyeX * .78 + params.angleX * .46) : 0;
    const speech = Math.max(voice ?? 0, params.conversationMotion ? (tracking?.mouthOpen ?? 0) * trackingWeight : 0);
    const response = advanceConversation(this.conversation, dt, direction, speech);
    add('angleZ', response.glance * .93 + response.tilt);
    // The shoulders can accent a spoken phrase without following every idle glance.
    add('body', response.shoulders * .18 * Math.min(1, response.nod));
    add('eyeX', response.gazeX);
    add('eyeY', response.gazeY);
    if (response.brow && this.reaction.id === 'neutral' &&
        !expressionParameterNames.some(name => Math.abs(authored[name as keyof PsdMotionParameters]) > .001)) {
      add('brow', response.brow);
    }
    return { nod: response.nod * strength * room('angleY'), lift: lift + response.lift * liftRoom * strength,
      armLift, endBlink: response.endBlink && strength > 0 };
  }

  mouthRest(tracking: Tracking, trackingWeight: number, voice: number | null) {
    return voice === null ? mouthRestWeight(tracking?.mouthOpen, trackingWeight)
      : mouthRestWeight(Math.max(voice, (tracking?.mouthOpen ?? 0) * trackingWeight), 1);
  }

  updateDetails(params: PsdMotionParameters & { breath: number }, dt: number, drive: number, breeze: number, movingChest: boolean, settling: number) {
    if (params.detailMotion <= .0001) {
      params.detailMotion = 0;
      this.detail.ready = false;
      return;
    }
    const body = params.body + .28 * params.weightShift;
    this.secondary = sampleDetailMotion(this.detail, dt, params.angleX + .45 * params.angleZ + .16 * body,
      .86 * body + .12 * params.angleX + .10 * params.angleZ, .65 * params.angleY + .28 * params.breath,
      drive, breeze, params.detailClothLag, settling);
    if (!movingChest) this.secondary.chest = 0;
  }

  snapshot() {
    return { conversationState: { ...this.conversation }, voiceTail: this.voiceTail,
      actionLoop: { ...this.action },
      speechArticulation: { ...this.speechArticulation },
      expressionReaction: structuredClone(this.reaction), irisSettle: structuredClone(this.iris), detailState: structuredClone(this.detail),
      expressionStance: structuredClone(this.stance), idleFluid: { ...this.fluid }, organicIdle: structuredClone(this.organic),
      lookTargetState: this.lookTarget.snapshot() };
  }

  restore(state: { conversationState?: ConversationState; voiceTail?: number; expressionReaction?: ExpressionReaction;
    actionLoop?: ActionLoopState;
    speechArticulation?: ReturnType<typeof createSpeechArticulation>;
    expressionStance?: ExpressionStance; idleFluid?: ReturnType<typeof createIdleFluid>;
    organicIdle?: ReturnType<typeof createOrganicIdle>;
    irisSettle?: IrisSettle; detailState?: DetailState; lookTargetState?: LookTargetState }) {
    this.lookTarget.restore(state.lookTargetState);
    this.conversation = { ...createConversationState(), ...state.conversationState };
    this.action = state.actionLoop ? { ...state.actionLoop } : createActionLoopState();
    this.speechArticulation = state.speechArticulation ? { ...state.speechArticulation } : createSpeechArticulation();
    this.voiceTail = state.voiceTail ?? 0;
    if (state.expressionReaction) this.reaction = structuredClone(state.expressionReaction);
    this.stance = state.expressionStance ? structuredClone(state.expressionStance) : createExpressionStance();
    this.fluid = state.idleFluid ? { ...state.idleFluid } : createIdleFluid();
    this.organic = state.organicIdle ? structuredClone(state.organicIdle) : createOrganicIdle();
    this.iris = state.irisSettle ? structuredClone(state.irisSettle) : createIrisSettle();
    this.detail = state.detailState?.hem ? structuredClone(state.detailState) : createDetailState();
  }
}
