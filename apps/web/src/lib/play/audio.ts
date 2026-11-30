/**
 * Play mode sounds with Web Audio: a Sound plays while its Playing property is true, with
 * Volume, PlaybackSpeed, Looped and TimePosition. A Sound inside a part (or attachment) is
 * 3D: it gets quieter with distance (RollOffMinDistance / RollOffMaxDistance) and pans
 * around the camera. Audio comes through the asset proxy (/api/asset/<id>); sounds that
 * can't be downloaded (signed out, private audio) stay silent with one warning each.
 */

export type SoundState = {
  assetId: string | null;
  playing: boolean;
  volume: number;
  speed: number;
  looped: boolean;
  timePosition: number;
  /** World position for a 3D sound. */
  position: [number, number, number] | null;
  rollOffMin: number;
  rollOffMax: number;
};

type Voice = {
  assetId: string;
  source: AudioBufferSourceNode | null;
  gain: GainNode;
  panner: PannerNode | null;
  /** AudioContext time the current source started, and the sound offset it started at. */
  startedAt: number;
  offset: number;
  speed: number;
  ended: boolean;
};

export type AudioCallbacks = {
  /** The asset's URL (null when assets can't be loaded). */
  url: (assetId: string) => string | null;
  loaded: (soundId: string, length: number) => void;
  ended: (soundId: string) => void;
  warn: (message: string) => void;
};

export class PlayAudio {
  private ctx: AudioContext | null = null;
  private buffers = new Map<string, Promise<AudioBuffer | null>>();
  private voices = new Map<string, Voice>();
  private warned = new Set<string>();
  private cb: AudioCallbacks;

  constructor(cb: AudioCallbacks) {
    this.cb = cb;
  }

  private context() {
    if (!this.ctx && typeof AudioContext !== "undefined") this.ctx = new AudioContext();
    if (this.ctx?.state === "suspended") void this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  /** Browsers start audio muted until a click or key press: call on any input. */
  resume() {
    this.context();
  }

  private buffer(assetId: string): Promise<AudioBuffer | null> {
    let p = this.buffers.get(assetId);
    if (!p) {
      const url = this.cb.url(assetId);
      const ctx = this.context();
      p =
        url && ctx
          ? fetch(url)
              .then((r) => {
                if (!r.ok) throw new Error(`HTTP ${r.status}`);
                return r.arrayBuffer();
              })
              .then((data) => ctx.decodeAudioData(data))
              .catch((e) => {
                this.warnOnce(
                  assetId,
                  `Sound rbxassetid://${assetId} couldn't load (${e instanceof Error ? e.message : e}). Private audio and signed-out sessions can't be downloaded.`,
                );
                return null;
              })
          : Promise.resolve(null).then(() => {
              this.warnOnce(
                assetId,
                `Sound rbxassetid://${assetId} isn't loaded: Roblox assets need you to be signed in.`,
              );
              return null;
            });
      this.buffers.set(assetId, p);
    }
    return p;
  }

  private warnOnce(assetId: string, message: string) {
    if (this.warned.has(assetId)) return;
    this.warned.add(assetId);
    this.cb.warn(message);
  }

  /** Where the listener (the camera) is and which way it faces. */
  listener(
    position: [number, number, number],
    forward: [number, number, number],
    up: [number, number, number],
  ) {
    const l = this.ctx?.listener;
    if (!l || !this.ctx) return;
    const t = this.ctx.currentTime;
    if (l.positionX) {
      l.positionX.setValueAtTime(position[0], t);
      l.positionY.setValueAtTime(position[1], t);
      l.positionZ.setValueAtTime(position[2], t);
      l.forwardX.setValueAtTime(forward[0], t);
      l.forwardY.setValueAtTime(forward[1], t);
      l.forwardZ.setValueAtTime(forward[2], t);
      l.upX.setValueAtTime(up[0], t);
      l.upY.setValueAtTime(up[1], t);
      l.upZ.setValueAtTime(up[2], t);
    } else {
      l.setPosition(...position);
      l.setOrientation(...forward, ...up);
    }
  }

  /** Brings one Sound in line with its properties. Returns its current TimePosition. */
  update(id: string, s: SoundState): number | null {
    let v = this.voices.get(id);
    if (!s.playing || !s.assetId) {
      if (v) this.stop(id);
      return null;
    }
    const ctx = this.context();
    if (!ctx) return null;
    if (v && v.assetId !== s.assetId) {
      this.stop(id);
      v = undefined;
    }
    if (!v) {
      const gain = ctx.createGain();
      let panner: PannerNode | null = null;
      if (s.position) {
        panner = ctx.createPanner();
        panner.panningModel = "HRTF";
        panner.distanceModel = "inverse";
        panner.connect(gain);
      }
      gain.connect(ctx.destination);
      v = {
        assetId: s.assetId,
        source: null,
        gain,
        panner,
        startedAt: ctx.currentTime,
        offset: s.timePosition,
        speed: s.speed,
        ended: false,
      };
      this.voices.set(id, v);
      const voice = v;
      void this.buffer(s.assetId).then((buffer) => {
        if (!buffer || this.voices.get(id) !== voice) return;
        this.cb.loaded(id, buffer.duration);
        this.start(voice, buffer, s, id);
      });
    }
    v.gain.gain.value = Math.max(0, s.volume);
    if (v.panner && s.position) {
      const t = ctx.currentTime;
      v.panner.positionX.setValueAtTime(s.position[0], t);
      v.panner.positionY.setValueAtTime(s.position[1], t);
      v.panner.positionZ.setValueAtTime(s.position[2], t);
      v.panner.refDistance = Math.max(0.01, s.rollOffMin);
      v.panner.maxDistance = Math.max(v.panner.refDistance, s.rollOffMax);
    }
    if (v.source) {
      if (v.speed !== s.speed) {
        v.offset = this.position(v);
        v.startedAt = ctx.currentTime;
        v.speed = s.speed;
        v.source.playbackRate.value = Math.max(0, s.speed);
      }
      v.source.loop = s.looped;
      return this.position(v);
    }
    return null;
  }

  private start(v: Voice, buffer: AudioBuffer, s: SoundState, id: string) {
    const ctx = this.ctx!;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = s.looped;
    source.playbackRate.value = Math.max(0, s.speed);
    source.connect(v.panner ?? v.gain);
    const offset = Math.min(Math.max(0, s.timePosition), Math.max(0, buffer.duration - 0.001));
    source.onended = () => {
      if (this.voices.get(id) !== v || v.source !== source) return;
      this.voices.delete(id);
      v.gain.disconnect();
      this.cb.ended(id);
    };
    source.start(0, offset);
    v.source = source;
    v.startedAt = ctx.currentTime;
    v.offset = offset;
    v.speed = s.speed;
  }

  private position(v: Voice) {
    const ctx = this.ctx;
    const buffer = v.source?.buffer;
    if (!ctx || !buffer) return v.offset;
    const t = v.offset + (ctx.currentTime - v.startedAt) * v.speed;
    return v.source?.loop ? t % buffer.duration : Math.min(t, buffer.duration);
  }

  stop(id: string) {
    const v = this.voices.get(id);
    if (!v) return;
    this.voices.delete(id);
    if (v.source) {
      v.source.onended = null;
      try {
        v.source.stop();
      } catch {
        // Already stopped.
      }
    }
    v.gain.disconnect();
  }

  /** Stops sounds that no longer exist or no longer play. */
  prune(alive: Set<string>) {
    for (const id of this.voices.keys()) if (!alive.has(id)) this.stop(id);
  }

  dispose() {
    for (const id of [...this.voices.keys()]) this.stop(id);
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}
