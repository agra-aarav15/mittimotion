/**
 * Test fixtures for the mixer: deterministic fake AudioBuffers (no WebAudio in
 * Node) and a recording fake AudioContext whose full call log can be compared
 * byte for byte.
 *
 * Not a test file itself.
 */
import type { MediaAsset, Project, TrackAudio } from '@/core/types';
import { createClip, createDefaultProject } from '@/core/project';
import {
  type GraphBiquadNode,
  type GraphBufferSource,
  type GraphCompressorNode,
  type GraphGainNode,
  type GraphMergerNode,
  type GraphNode,
  type GraphParam,
  type GraphSplitterNode,
  type MixGraphContext,
} from '../graph';

export const RATE = 48_000;

/** A deterministic AudioBuffer stand-in (mono sine or filtered noise-free square). */
export class MockAudioBuffer {
  readonly sampleRate: number;
  readonly length: number;
  readonly duration: number;
  readonly numberOfChannels: number;
  private readonly data: Float32Array[];

  constructor(options: { duration: number; sampleRate?: number; channels?: number; kind?: 'sine' | 'silence' }) {
    this.sampleRate = options.sampleRate ?? RATE;
    this.numberOfChannels = options.channels ?? 1;
    this.length = Math.max(1, Math.ceil(options.duration * this.sampleRate));
    this.duration = this.length / this.sampleRate;
    this.data = [];
    for (let channel = 0; channel < this.numberOfChannels; channel += 1) {
      const samples = new Float32Array(this.length);
      if (options.kind !== 'silence') {
        for (let index = 0; index < this.length; index += 1) {
          samples[index] = Math.sin((2 * Math.PI * 80 * index) / this.sampleRate) * 0.8;
        }
      }
      this.data.push(samples);
    }
  }

  getChannelData(channel: number): Float32Array {
    return this.data[Math.min(channel, this.numberOfChannels - 1)]!;
  }

  asBuffer(): AudioBuffer {
    return this as unknown as AudioBuffer;
  }
}

// ---------------------------------------------------------------------------
// recording fake WebAudio context
// ---------------------------------------------------------------------------

export interface LoggedEvent {
  event: string;
  id: string;
  [key: string]: unknown;
}

interface NodeBase {
  id: string;
  kind: string;
  events: LoggedEvent[];
  channelCount: number;
  channelCountMode: ChannelCountMode;
  channelInterpretation: ChannelInterpretation;
}

class FakeNode implements NodeBase {
  readonly id: string;
  readonly kind: string;
  readonly events: LoggedEvent[];
  channelCount = 2;
  channelCountMode: ChannelCountMode = 'max';
  channelInterpretation: ChannelInterpretation = 'speakers';

  constructor(kind: string, events: LoggedEvent[], nextId: () => string) {
    this.kind = kind;
    this.id = `${kind}#${nextId()}`;
    this.events = events;
  }

  connect(destination: GraphNode, output?: number, input?: number): GraphNode {
    const to = (destination as unknown as NodeBase).id;
    this.events.push({ event: 'connect', id: this.id, to, output, input });
    return destination;
  }

  disconnect(): void {
    this.events.push({ event: 'disconnect', id: this.id });
  }
}

class FakeParam implements GraphParam {
  private current: number;
  readonly events: LoggedEvent[];
  readonly owner: string;
  readonly name: string;

  constructor(owner: string, name: string, value: number, events: LoggedEvent[]) {
    this.owner = owner;
    this.name = name;
    this.current = value;
    this.events = events;
  }

  get value(): number {
    return this.current;
  }

  set value(next: number) {
    this.current = next;
    this.events.push({ event: 'value', id: `${this.owner}.${this.name}`, value: next });
  }

  setValueAtTime(value: number, startTime: number): void {
    this.current = value;
    this.events.push({ event: 'setValueAtTime', id: `${this.owner}.${this.name}`, value, at: startTime });
  }

  linearRampToValueAtTime(value: number, endTime: number): void {
    this.current = value;
    this.events.push({ event: 'linearRamp', id: `${this.owner}.${this.name}`, value, at: endTime });
  }
}

class FakeGain extends FakeNode implements GraphGainNode {
  readonly gain: GraphParam;

  constructor(events: LoggedEvent[], nextId: () => string) {
    super('gain', events, nextId);
    this.gain = new FakeParam(this.id, 'gain', 1, events);
  }
}

class FakeBiquad extends FakeNode implements GraphBiquadNode {
  readonly frequency: GraphParam;
  readonly Q: GraphParam;
  readonly gain: GraphParam;
  private kindOfFilter: BiquadFilterType = 'peaking';

  constructor(events: LoggedEvent[], nextId: () => string) {
    super('biquad', events, nextId);
    this.frequency = new FakeParam(this.id, 'frequency', 350, events);
    this.Q = new FakeParam(this.id, 'Q', 1, events);
    this.gain = new FakeParam(this.id, 'gain', 0, events);
  }

  get type(): BiquadFilterType {
    return this.kindOfFilter;
  }

  set type(next: BiquadFilterType) {
    this.kindOfFilter = next;
    this.events.push({ event: 'type', id: this.id, value: next });
  }
}

class FakeCompressor extends FakeNode implements GraphCompressorNode {
  readonly threshold = new FakeParam(this.id, 'threshold', -24, this.events);
  readonly knee = new FakeParam(this.id, 'knee', 30, this.events);
  readonly ratio = new FakeParam(this.id, 'ratio', 12, this.events);
  readonly attack = new FakeParam(this.id, 'attack', 0.003, this.events);
  readonly release = new FakeParam(this.id, 'release', 0.25, this.events);
  reduction = 0;

  constructor(events: LoggedEvent[], nextId: () => string) {
    super('compressor', events, nextId);
  }
}

class FakeSplitter extends FakeNode implements GraphSplitterNode {}
class FakeMerger extends FakeNode implements GraphMergerNode {}

class FakeBufferSource extends FakeNode implements GraphBufferSource {
  buffer: AudioBuffer | null = null;
  readonly playbackRate = new FakeParam(this.id, 'playbackRate', 1, this.events);

  constructor(events: LoggedEvent[], nextId: () => string) {
    super('source', events, nextId);
  }

  start(when = 0, offset = 0, duration = 0): void {
    this.events.push({ event: 'start', id: this.id, when, offset, duration });
  }

  stop(when = 0): void {
    this.events.push({ event: 'stop', id: this.id, when });
  }
}

/**
 * A deterministic AudioContext stand-in. Every node construction, property
 * assignment and scheduled automation is appended to `events` in call order, so
 * two identical mixes produce identical logs — the byte-stability assertion.
 */
export class FakeMixContext implements MixGraphContext {
  readonly sampleRate: number;
  readonly events: LoggedEvent[] = [];
  readonly destination: NodeBase;
  private counter = 0;

  constructor(sampleRate = RATE) {
    this.sampleRate = sampleRate;
    this.destination = new FakeNode('destination', this.events, () => this.nextId());
    this.record('create', this.destination);
  }

  private nextId(): string {
    this.counter += 1;
    return String(this.counter);
  }

  private record(event: string, node: NodeBase): void {
    this.events.push({ event, id: node.id, kind: node.kind });
  }

  createGain(): GraphGainNode {
    const node = new FakeGain(this.events, () => this.nextId());
    this.record('create', node);
    return node;
  }

  createBiquadFilter(): GraphBiquadNode {
    const node = new FakeBiquad(this.events, () => this.nextId());
    this.record('create', node);
    return node;
  }

  createDynamicsCompressor(): GraphCompressorNode {
    const node = new FakeCompressor(this.events, () => this.nextId());
    this.record('create', node);
    return node;
  }

  createChannelSplitter(): GraphSplitterNode {
    const node = new FakeSplitter('splitter', this.events, () => this.nextId());
    this.record('create', node);
    return node;
  }

  createChannelMerger(): GraphMergerNode {
    const node = new FakeMerger('merger', this.events, () => this.nextId());
    this.record('create', node);
    return node;
  }

  createBufferSource(): GraphBufferSource {
    const node = new FakeBufferSource(this.events, () => this.nextId());
    this.record('create', node);
    return node;
  }

  /** Canonical, order-preserving serialisation of everything the graph did. */
  log(): string {
    return JSON.stringify(this.events);
  }

  eventsOf(event: string): LoggedEvent[] {
    return this.events.filter((entry) => entry.event === event);
  }

  nodesOfKind(kind: string): LoggedEvent[] {
    return this.events.filter((entry) => entry.event === 'create' && entry.kind === kind);
  }
}

// ---------------------------------------------------------------------------
// project fixtures
// ---------------------------------------------------------------------------

export const MUSIC_ASSET: MediaAsset = {
  id: 'media-music',
  kind: 'audio',
  name: 'Music bed',
  fileName: 'music.wav',
  duration: 30,
  hasAudio: true,
  importedAt: 1_700_000_000_000,
};

export const VOICE_ASSET: MediaAsset = {
  id: 'media-voice',
  kind: 'audio',
  name: 'Voiceover',
  fileName: 'voice.wav',
  duration: 30,
  hasAudio: true,
  importedAt: 1_700_000_000_000,
};

export interface AudioFixtureSpec {
  duration?: number;
  trackAudio?: Partial<TrackAudio>;
  /** voiceover-carrying audio clip: [start, duration] */
  voice?: [number, number];
  /** music clip: [start, duration] */
  music?: [number, number];
  musicVolume?: number;
  voiceLabel?: string;
  /** extra caption clip spanning [start, duration] with one cue */
  captionCue?: [number, number];
}

export interface AudioFixture {
  project: Project;
  buffers: Map<string, AudioBuffer>;
}

/** A deterministic project + decoded-buffer map for mixer tests. */
export function buildAudioFixture(spec: AudioFixtureSpec = {}): AudioFixture {
  const project = createDefaultProject('Mixer test');
  project.settings.sampleRate = RATE;
  project.media = [{ ...MUSIC_ASSET }, { ...VOICE_ASSET }];
  project.tracks = [
    { id: 'audio', kind: 'audio', name: 'Music', muted: false, hidden: false, locked: false, height: 56 },
    { id: 'voice', kind: 'audio', name: 'Voice', muted: false, hidden: false, locked: false, height: 56 },
    { id: 'caption', kind: 'caption', name: 'Captions', muted: false, hidden: false, locked: false, height: 44 },
  ];
  const onMusic = project.tracks[0]!;
  if (spec.trackAudio) onMusic.audio = spec.trackAudio;

  const clips = [] as Project['clips'];
  if (spec.voice) {
    clips.push(
      createClip({
        id: 'clip-voice',
        trackId: 'voice',
        kind: 'audio',
        mediaId: VOICE_ASSET.id,
        start: spec.voice[0],
        duration: spec.voice[1],
        label: spec.voiceLabel,
      }),
    );
  }
  if (spec.music) {
    clips.push(
      createClip({
        id: 'clip-music',
        trackId: 'audio',
        kind: 'audio',
        mediaId: MUSIC_ASSET.id,
        start: spec.music[0],
        duration: spec.music[1],
        volume: spec.musicVolume ?? 1,
      }),
    );
  }
  if (spec.captionCue) {
    clips.push(
      createClip({
        id: 'clip-caption',
        trackId: 'caption',
        kind: 'caption',
        start: spec.captionCue[0],
        duration: spec.captionCue[1],
        caption: {
          cues: [
            {
              start: spec.captionCue[0],
              end: spec.captionCue[0] + spec.captionCue[1],
              text: 'spoken line',
            },
          ],
          style: {
            preset: 'clean',
            fontSize: 64,
            color: '#fff',
            background: null,
            highlightColor: null,
            positionY: 0.86,
            uppercase: false,
          },
        },
      }),
    );
  }
  project.clips = clips;

  const total = spec.duration ?? 4;
  const buffers = new Map<string, AudioBuffer>([
    [MUSIC_ASSET.id, new MockAudioBuffer({ duration: total + 8, kind: 'sine' }).asBuffer()],
    [VOICE_ASSET.id, new MockAudioBuffer({ duration: total + 8, kind: 'sine' }).asBuffer()],
  ]);
  return { project, buffers };
}

/** Evaluate a piecewise-linear [time, value] curve. */
export function sampleCurve(curve: Array<[number, number]>, time: number): number {
  if (curve.length === 0) return NaN;
  if (time <= curve[0]![0]) return curve[0]![1];
  for (let index = 1; index < curve.length; index += 1) {
    const [previousTime, previousValue] = curve[index - 1]!;
    const [nextTime, nextValue] = curve[index]!;
    if (time <= nextTime) {
      if (nextTime === previousTime) return nextValue;
      const ratio = (time - previousTime) / (nextTime - previousTime);
      return previousValue + (nextValue - previousValue) * ratio;
    }
  }
  return curve[curve.length - 1]![1];
}
