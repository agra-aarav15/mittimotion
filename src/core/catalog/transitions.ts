/**
 * Transition library: one entry per TransitionType in the core model.
 *
 * `duration` is the value a single click applies. Quick cuts sit near 0.3s,
 * moody opticals near 0.8s; anything above that starts to feel like a dip.
 */
import type { TransitionType } from '../types';
import type { CatalogFamily, TransitionDef } from './types';

export const TRANSITIONS: TransitionDef[] = [
  // ------------------------------------------------------------------- basics
  { id: 'cut', name: 'Hard Cut', family: 'basic', duration: 0.3, hint: 'instant, no overlap' },
  { id: 'fade', name: 'Soft Fade', family: 'basic', duration: 0.5, hint: 'opacity crossfade' },
  { id: 'dip', name: 'Dip to Black', family: 'basic', duration: 0.6, hint: 'through black' },
  { id: 'dip-white', name: 'Dip to White', family: 'basic', duration: 0.6, hint: 'through white' },
  { id: 'dissolve', name: 'Fine Dissolve', family: 'basic', duration: 0.6, hint: 'slow, even blend' },
  { id: 'blur-dissolve', name: 'Blur Dissolve', family: 'blur', duration: 0.55, hint: 'defocus into the next shot' },

  // -------------------------------------------------------------------- wipes
  { id: 'wipe-left', name: 'Wipe Left', family: 'basic', duration: 0.45, hint: 'edge travels left' },
  { id: 'wipe-right', name: 'Wipe Right', family: 'basic', duration: 0.45, hint: 'edge travels right' },
  { id: 'wipe-up', name: 'Wipe Up', family: 'basic', duration: 0.45, hint: 'edge travels up' },
  { id: 'wipe-down', name: 'Wipe Down', family: 'basic', duration: 0.45, hint: 'edge travels down' },

  // ------------------------------------------------------------------- slides
  { id: 'slide-up', name: 'Slide Up', family: 'motion', duration: 0.4, hint: 'frame moves up' },
  { id: 'slide-down', name: 'Slide Down', family: 'motion', duration: 0.4, hint: 'frame moves down' },
  { id: 'slide-left', name: 'Slide Left', family: 'motion', duration: 0.4, hint: 'frame moves left' },
  { id: 'slide-right', name: 'Slide Right', family: 'motion', duration: 0.4, hint: 'frame moves right' },
  { id: 'push-left', name: 'Push Left', family: 'motion', duration: 0.4, hint: 'next shot pushes the old one left' },
  { id: 'push-right', name: 'Push Right', family: 'motion', duration: 0.4, hint: 'next shot pushes the old one right' },

  // -------------------------------------------------------------------- zooms
  { id: 'zoom-in', name: 'Zoom In', family: 'motion', duration: 0.5, hint: 'scale into the cut' },
  { id: 'zoom-out', name: 'Zoom Out', family: 'motion', duration: 0.5, hint: 'pull back into the cut' },
  { id: 'zoom-punch', name: 'Zoom Punch', family: 'motion', duration: 0.35, hint: 'fast scale hit on the beat' },
  { id: 'spin', name: 'Spin', family: 'motion', duration: 0.6, hint: 'quarter turn with the action' },

  // -------------------------------------------------------------- shape moves
  { id: 'circle-open', name: 'Circle Open', family: 'motion', duration: 0.6, hint: 'iris out from the centre' },
  { id: 'circle-close', name: 'Circle Close', family: 'motion', duration: 0.6, hint: 'iris in to the centre' },
  { id: 'split-open', name: 'Split Open', family: 'motion', duration: 0.5, hint: 'centre split reveals the next shot' },
  { id: 'page-turn', name: 'Page Turn', family: 'motion', duration: 0.7, hint: 'corner lift and fold' },

  // ------------------------------------------------------------------- whips
  { id: 'whip-pan-left', name: 'Whip Left', family: 'motion', duration: 0.3, hint: 'fast pan smear to the left' },
  { id: 'whip-pan-right', name: 'Whip Right', family: 'motion', duration: 0.3, hint: 'fast pan smear to the right' },

  // ------------------------------------------------------------------- light
  { id: 'flash', name: 'Flash Frame', family: 'light', duration: 0.3, hint: 'one white-hot frame' },
  { id: 'glitch', name: 'Glitch Cut', family: 'glitch', duration: 0.35, hint: 'digital tear on the cut' },
  { id: 'light-leak', name: 'Light Leak', family: 'light', duration: 0.7, hint: 'warm leak washes across' },
  { id: 'film-burn', name: 'Film Burn', family: 'light', duration: 0.8, hint: 'gate flare burns through' },
];

/** Families in display order: every transition above belongs to one of these. */
export const TRANSITION_FAMILIES: ReadonlyArray<CatalogFamily> = [
  'basic',
  'motion',
  'light',
  'glitch',
  'blur',
];

export function findTransition(id: TransitionType | string): TransitionDef | undefined {
  return TRANSITIONS.find((transition) => transition.id === id);
}