/**
 * Plan -> WebAudio graph. The one place a mix plan becomes real nodes.
 *
 * Both the live preview (AudioContext) and the offline export
 * (OfflineAudioContext) call {@link buildMixGraph} with the same plan, so the
 * two paths cannot drift: every gain, pan, filter and duck ramp is scheduled
 * here, once.
 *
 * Node order per track: input -> eq low/mid/high -> optional denoise (downward
 * expander) -> pan (splitter + equal-power crossfade + merger) -> track gain ->
 * master limiter -> destination.
 */
import type { MixClipPlan, MixPlan, MixTrackPlan } from './plan';
import { denoiseActive, denoiseCompressorSpec, eqBandActive, panGains, panLift, type EqBandSpec } from './compute';

/** Minimal WebAudio surface used by the graph builder (real contexts and fakes). */
export interface GraphNode {
  connect(destination: GraphNode, output?: number, input?: number): GraphNode;
  disconnect(destination?: GraphNode): void;
}

export interface GraphParam {
  value: number;
  setValueAtTime(value: number, startTime: number): void;
  linearRampToValueAtTime(value: number, endTime: number): void;
}

export interface GraphGainNode extends GraphNode {
  gain: GraphParam;
  channelCount: number;
  channelCountMode: ChannelCountMode;
  channelInterpretation: ChannelInterpretation;
}

export interface GraphBiquadNode extends GraphNode {
  type: BiquadFilterType;
  frequency: GraphParam;
  Q: GraphParam;
  gain: GraphParam;
  channelCount: number;
  channelCountMode: ChannelCountMode;
  channelInterpretation: ChannelInterpretation;
}

export interface GraphCompressorNode extends GraphNode {
  threshold: GraphParam;
  knee: GraphParam;
  ratio: GraphParam;
  attack: GraphParam;
  release: GraphParam;
  reduction: number;
}

export interface GraphSplitterNode extends GraphNode {
  channelCount: number;
  channelCountMode: ChannelCountMode;
  channelInterpretation: ChannelInterpretation;
}

export interface GraphMergerNode extends GraphNode {
  channelCount: number;
  channelCountMode: ChannelCountMode;
  channelInterpretation: ChannelInterpretation;
}

export interface GraphBufferSource extends GraphNode {
  buffer: AudioBuffer | null;
  playbackRate: GraphParam;
  start(when?: number, offset?: number, duration?: number): void;
  stop(when?: number): void;
}

export interface MixGraphContext {
  readonly sampleRate: number;
  readonly destination: unknown;
  createGain(): GraphGainNode;
  createBiquadFilter(): GraphBiquadNode;
  createDynamicsCompressor(): GraphCompressorNode;
  createChannelSplitter(numberOfOutputs?: number): GraphSplitterNode;
  createChannelMerger(numberOfOutputs?: number): GraphMergerNode;
  createBufferSource(): GraphBufferSource;
}

export interface MixGraphVoiceSpec {
  trackId: string;
  clip: MixClipPlan;
  buffer: AudioBuffer;
}

export interface BuildMixGraphOptions {
  context: MixGraphContext;
  plan: MixPlan;
  voices: MixGraphVoiceSpec[];
  /** AudioContext time that timeline `fromTime` maps to. 0 for offline renders. */
  origin: number;
  /** timeline time playback starts from (0 for a full offline render) */
  fromTime: number;
}

export interface BuildMixGraphResult {
  /** connected and started, for playback control / teardown */
  sources: GraphBufferSource[];
  /** the master bus (pre-limiter); the preview taps it for metering */
  master: GraphGainNode;
  /** per-track output gain nodes, keyed by track id */
  trackNodes: Map<string, GraphGainNode>;
}

const TRACK_CHANNELS = 2;

/**
 * Custom automation curves never fight each other: setValueAtTime is
 * authoritative at its instant and linearRampToValueAtTime interpolates from the
 * previous event. Both preview and offline render therefore evaluate the same
 * piecewise-linear envelope.
 */
function scheduleAutomation(param: GraphParam, points: Array<[number, number]>, origin: number): void {
  const first = points[0];
  if (!first) return;
  const start = origin + Math.max(0, first[0]);
  param.setValueAtTime(first[1], start);
  for (let index = 1; index < points.length; index += 1) {
    const [relativeTime, value] = points[index]!;
    param.linearRampToValueAtTime(value, origin + Math.max(0, relativeTime));
  }
}

/** Schedule a constant over the render; the node's initial value already is it, but
 *  pinning it at t=0 keeps the graph inspectable and identical across contexts. */
function pinConstant(param: GraphParam, value: number, origin: number): void {
  param.setValueAtTime(value, Math.max(0, origin));
}

/**
 * Source offset and duration for a voice. Preview seeks land mid-clip: only the
 * part of the segment from `fromTime` onwards may be scheduled, expressed in
 * source-buffer seconds through the playback rate.
 */
function sourceWindow(
  segment: { when: number; offset: number; duration: number; playbackRate: number },
  bufferDuration: number,
  fromTime: number,
): { offset: number; seconds: number } | null {
  const timelineStart = Math.max(segment.when, fromTime);
  const timelineRemaining = segment.when + segment.duration - timelineStart;
  if (timelineRemaining <= 0) return null;
  const rate = segment.playbackRate > 0 ? segment.playbackRate : 1;
  const fromSegmentStart = timelineStart - segment.when;
  const offset = Math.min(Math.max(0, segment.offset + fromSegmentStart * rate), Math.max(0, bufferDuration - 1e-6));
  const wanted = Math.min(timelineRemaining, segment.duration - fromSegmentStart) * rate;
  const seconds = Math.max(0, Math.min(wanted, bufferDuration - offset));
  if (seconds <= 0) return null;
  return { offset, seconds };
}

function startVoice(
  context: MixGraphContext,
  voice: MixGraphVoiceSpec,
  destination: GraphNode,
  origin: number,
  fromTime: number,
  sources: GraphBufferSource[],
): void {
  const segment = voice.clip.segment;
  const buffer = voice.buffer;
  if (buffer.duration <= 0) return;
  const window = sourceWindow(segment, buffer.duration, fromTime);
  if (!window) return;

  const when = origin + Math.max(0, segment.when - fromTime);
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = segment.playbackRate;
  const gain = context.createGain();
  gain.channelCount = TRACK_CHANNELS;
  gain.channelCountMode = 'explicit';
  gain.channelInterpretation = 'speakers';
  // Silent before the segment, then the clip's fade/volume envelope.
  scheduleAutomation(gain.gain, [[0, 0], ...segment.gainPoints], when);
  source.connect(gain).connect(destination);
  source.start(when, window.offset, window.seconds);
  sources.push(source);
}

/** EQ chain in signal order; neutral bands are not instantiated at all. */
function buildEq(context: MixGraphContext, bands: EqBandSpec[]): { head: GraphNode | null; tail: GraphNode | null } {
  let head: GraphNode | null = null;
  let tail: GraphNode | null = null;
  for (const band of bands) {
    if (!eqBandActive(band)) continue;
    const filter = context.createBiquadFilter();
    filter.type = band.type;
    filter.frequency.value = band.frequency;
    filter.Q.value = band.q;
    filter.gain.value = band.gainDb;
    filter.channelCount = TRACK_CHANNELS;
    filter.channelCountMode = 'explicit';
    filter.channelInterpretation = 'speakers';
    if (!head) head = filter;
    if (tail) tail.connect(filter);
    tail = filter;
  }
  return { head, tail };
}

function buildDenoise(context: MixGraphContext, track: MixTrackPlan): GraphNode | null {
  if (!denoiseActive(track.audio.denoise)) return null;
  const spec = denoiseCompressorSpec(track.audio.denoise);
  const compressor = context.createDynamicsCompressor();
  compressor.threshold.value = spec.thresholdDb;
  compressor.knee.value = spec.kneeDb;
  compressor.ratio.value = spec.ratio;
  compressor.attack.value = spec.attackSeconds;
  compressor.release.value = spec.releaseSeconds;
  return compressor;
}

function buildPan(context: MixGraphContext): { input: GraphNode; output: GraphNode; left: GraphGainNode; right: GraphGainNode } {
  const splitter = context.createChannelSplitter(TRACK_CHANNELS);
  const merger = context.createChannelMerger(TRACK_CHANNELS);
  const left = context.createGain();
  const right = context.createGain();
  left.channelCount = 1;
  left.channelCountMode = 'explicit';
  left.channelInterpretation = 'discrete';
  right.channelCount = 1;
  right.channelCountMode = 'explicit';
  right.channelInterpretation = 'discrete';
  splitter.connect(left, 0);
  splitter.connect(right, 1);
  left.connect(merger, 0, 0);
  right.connect(merger, 0, 1);
  return { input: splitter, output: merger, left, right };
}

/**
 * Build and connect the whole mix. Returns the started source nodes so the
 * preview can stop them on pause/seek.
 */
export function buildMixGraph(options: BuildMixGraphOptions): BuildMixGraphResult {
  const { context, plan, voices } = options;
  const origin = options.origin;
  const fromTime = options.fromTime;
  const sources: GraphBufferSource[] = [];
  const trackNodes = new Map<string, GraphGainNode>();

  const master = context.createGain();
  master.channelCount = TRACK_CHANNELS;
  master.channelCountMode = 'explicit';
  master.channelInterpretation = 'speakers';
  pinConstant(master.gain, 1, origin);

  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = plan.masterLimiter.thresholdDb;
  limiter.knee.value = plan.masterLimiter.kneeDb;
  limiter.ratio.value = plan.masterLimiter.ratio;
  limiter.attack.value = plan.masterLimiter.attackSeconds;
  limiter.release.value = plan.masterLimiter.releaseSeconds;

  master.connect(limiter).connect(context.destination as GraphNode);

  for (const track of plan.tracks) {
    const trackVoices = voices.filter((voice) => voice.trackId === track.trackId);
    if (trackVoices.length === 0) continue;

    const input = context.createGain();
    input.channelCount = TRACK_CHANNELS;
    input.channelCountMode = 'explicit';
    input.channelInterpretation = 'speakers';
    pinConstant(input.gain, 1, origin);

    let head: GraphNode = input;
    const eq = buildEq(context, track.audio.eq);
    if (eq.head) {
      head.connect(eq.head);
      // buildEq sets head and tail together, so tail is non-null whenever head is.
      head = eq.tail!;
    }

    const denoise = buildDenoise(context, track);
    if (denoise) {
      head.connect(denoise);
      head = denoise;
    }

    const pan = buildPan(context);
    head.connect(pan.input);
    const lift = panLift(track.audio.pan);
    const gains = panGains(track.audio.pan);
    const left = gains.left * lift;
    const right = gains.right * lift;
    pan.left.gain.value = left;
    pan.right.gain.value = right;
    pinConstant(pan.left.gain, left, origin);
    pinConstant(pan.right.gain, right, origin);

    const trackGain = context.createGain();
    trackGain.channelCount = TRACK_CHANNELS;
    trackGain.channelCountMode = 'explicit';
    trackGain.channelInterpretation = 'speakers';
    trackGain.gain.value = track.audio.volume;
    if (track.duckCurve.length > 0) {
      // Duck automation is authored against the timeline; shift it to the
      // context and fold in the (constant) track volume so one curve carries both.
      const points = track.duckCurve
        .filter((point, index) => index === 0 || point[0] >= fromTime)
        .map(([time, gain]): [number, number] => [time - fromTime, gain * track.audio.volume]);
      scheduleAutomation(trackGain.gain, points, origin);
    } else {
      pinConstant(trackGain.gain, track.audio.volume, origin);
    }

    pan.output.connect(trackGain);
    trackGain.connect(master);
    trackNodes.set(track.trackId, trackGain);

    for (const voice of trackVoices) startVoice(context, voice, input, origin, fromTime, sources);
  }

  return { sources, master, trackNodes };
}
