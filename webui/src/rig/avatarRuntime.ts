import { createAnime25RigAvatar, createOriginalAnime25RigAvatar, type Anime25RigAvatar } from './anime25Renderer';
import type { Anime25RigResult } from './anime25Rig';

export type AvatarRuntimeKind = 'original' | 'extended';

export function createAvatarRuntime(
  kind: AvatarRuntimeKind,
  canvas: HTMLCanvasElement,
  rig: Anime25RigResult,
): Anime25RigAvatar {
  return kind === 'original'
    ? createOriginalAnime25RigAvatar(canvas, rig)
    : createAnime25RigAvatar(canvas, rig);
}
