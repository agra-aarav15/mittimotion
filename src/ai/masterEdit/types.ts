/**
 * Master Auto-Editor contract: film styles, pacing controls, and execution results.
 * Supports Filmora-grade full-video & clip editing across 4 master styles.
 */
import type { EditPlan } from '../../core/types';

export type MasterEditStyleId =
  | 'viral-beat-sync'
  | 'cinematic-documentary'
  | 'talking-head-jump'
  | 'hype-trailer';

export type MasterPacing = 'relaxed' | 'dynamic' | 'hyper';

export interface MasterStyleDescriptor {
  id: MasterEditStyleId;
  name: string;
  tagline: string;
  description: string;
  defaultPacing: MasterPacing;
  recommendedAspect: '9:16' | '16:9' | '1:1';
  features: string[];
}

export const MASTER_STYLES: Record<MasterEditStyleId, MasterStyleDescriptor> = {
  'viral-beat-sync': {
    id: 'viral-beat-sync',
    name: 'Viral Beat-Sync',
    tagline: 'Rhythm Cuts · Scale Pops · Kinetic Hook',
    description: 'High-energy cutting snapped to musical beats with 1.25x punch-in zooms on drops, rapid transitions, and dynamic captions.',
    defaultPacing: 'dynamic',
    recommendedAspect: '9:16',
    features: [
      'Acoustic beat-snapping on musical transients',
      'Dynamic punch-in zooms (1.25x scale pops on drops)',
      'Kinetic title hook in the first 2 seconds',
      'Karaoke-style word highlights',
      'High-velocity whip and zoom-in transitions',
    ],
  },
  'cinematic-documentary': {
    id: 'cinematic-documentary',
    name: 'Cinematic Documentary',
    tagline: 'J/L-Cuts · Push-In Keyframes · Audio Ducking',
    description: 'Masterful long-form storytelling: audio leads the cut by 0.35s, subtle push-in camera motion, music ducking under voice, and chapter title cards.',
    defaultPacing: 'relaxed',
    recommendedAspect: '16:9',
    features: [
      'Professional J-Cuts & L-Cuts (audio leads picture by 0.35s)',
      'Slow push-in / pull-out keyframed camera moves',
      'Intelligent background music ducking (-14dB under voice)',
      'Documentary chapter markers & lower-third nameplates',
      'Atmospheric crossfades and dip-to-blacks',
    ],
  },
  'talking-head-jump': {
    id: 'talking-head-jump',
    name: 'Talking-Head Jump-Cut',
    tagline: 'Dead-Air Removal · Multi-Angle Switcher',
    description: 'Cuts out all silence and pauses over 0.35s, alternating between Wide and Medium-Close punch-ins on key points with anti-pop audio smoothing.',
    defaultPacing: 'dynamic',
    recommendedAspect: '9:16',
    features: [
      'Automatic silence killer: cuts pauses >0.35s',
      'Simulated multi-cam: alternates 1.0x Wide and 1.2x Tight crops',
      'Anti-pop edge crossfades at speech boundaries',
      'Clean boxed subtitle cues',
      'Stat counter & quote callouts',
    ],
  },
  'hype-trailer': {
    id: 'hype-trailer',
    name: 'Hype Trailer Montage',
    tagline: 'Atmospheric Riser · Staccato Montage · Climax',
    description: 'Curved pacing that begins with moody atmospheric takes, accelerates into a rapid beat-matched montage on visual peaks, and lands on a freeze-frame punch.',
    defaultPacing: 'hyper',
    recommendedAspect: '9:16',
    features: [
      '4-phase pacing curve: Intro → Riser → Staccato Climax → Drop',
      'Sub-second cuts on peak motion energy moments',
      'High-contrast colour grade & flash transitions',
      'Dramatic silence drop before the punchline',
      'Freeze-zoom outro title card',
    ],
  },
};

export interface MasterEditOptions {
  styleId: MasterEditStyleId;
  pacing?: MasterPacing;
  targetDurationSec?: number;
  aspectRatio?: '9:16' | '16:9' | '1:1';
  enableJLCuts?: boolean;
  enableCameraPunchIn?: boolean;
  enableMusicDucking?: boolean;
  enableCaptions?: boolean;
  enableMotionGraphics?: boolean;
  /**
   * Optional headline script for captions when no speech transcript exists
   * (offline assembly). Lines are split into short cues laid across the cut.
   */
  captionScript?: string;
  hookText?: string;
  topicText?: string;
  authorName?: string;
  musicMediaId?: string;
  videoMediaIds?: string[];
  engineMode?: 'dual-engine' | 'local-grammar-only' | 'ai-copilot-only';
  onProgress?: (stage: MasterEditStage, percent: number, detail: string) => void;
}

export type MasterEditStage =
  | 'analyzing-audio'
  | 'mapping-scenes'
  | 'applying-film-grammar'
  | 'generating-plan'
  | 'complete';

export interface MasterEditResult {
  plan: EditPlan;
  styleId: MasterEditStyleId;
  summary: string;
  techniques: string[];
  engineUsed: 'dual-engine' | 'local-grammar' | 'ai-copilot';
  /** beat onsets that were available to snap cuts to (timeline seconds) */
  beats?: number[];
  stats: {
    totalCuts: number;
    durationSec: number;
    motionCount: number;
    captionsCount: number;
  };
}
