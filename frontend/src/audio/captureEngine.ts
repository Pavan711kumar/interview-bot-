/**
 * Universal Incoming Meeting Audio Capture Engine.
 *
 * Uses the proven getDisplayMedia() + Web Audio API pipeline:
 * - Captures tab / window / system playback audio after explicit browser permission.
 * - Immediately discards video track transmission (we only keep an audio-only MediaStream for processing;
 *   note: browsers require stopping the underlying video track only when ending the share session, so we
 *   keep it attached solely to detect user clicking "Stop sharing" in the browser chrome and never read/send frames).
 * - Does NOT call getUserMedia() microphone capture in default incoming-audio-only mode.
 * - Does NOT route captured audio to audioContext.destination (prevents echo / feedback loops).
 */

import type { AudioTrackDiagnostics } from '../types';

export interface AudioChunkPayload {
  pcmBuffer: ArrayBuffer;
  rms: number;
  peak: number;
  sampleRate: number;
}

export interface CaptureCallbacks {
  onLevel?: (rms: number, peak: number, isSilent: boolean) => void;
  onAudioChunk?: (chunk: AudioChunkPayload) => void;
  onTrackEnded?: (reason: string) => void;
  onError?: (message: string) => void;
}

export interface BrowserSupportInfo {
  supported: boolean;
  isChromium: boolean;
  browserName: string;
  notes: string[];
}

export function detectBrowserSupport(): BrowserSupportInfo {
  const ua = navigator.userAgent;
  const hasDisplayMedia =
    typeof navigator !== 'undefined' &&
    !!navigator.mediaDevices &&
    typeof navigator.mediaDevices.getDisplayMedia === 'function';
  const isEdge = /Edg\//.test(ua);
  const isChrome = /Chrome\//.test(ua) && !isEdge;
  const isFirefox = /Firefox\//.test(ua);
  const isSafari = /Safari\//.test(ua) && !/Chrome\//.test(ua);
  const isChromium = isChrome || isEdge;
  const browserName = isEdge ? 'Microsoft Edge' : isChrome ? 'Google Chrome' : isFirefox ? 'Firefox' : isSafari ? 'Safari' : 'Unknown Browser';
  const notes: string[] = [];

  if (!hasDisplayMedia) {
    notes.push('This browser or context (requires HTTPS or localhost) does not expose getDisplayMedia().');
  }
  if (isChromium) {
    notes.push('Tab audio sharing and Windows system audio sharing are supported. Check "Also share tab/system audio" in the dialog.');
  } else if (isFirefox) {
    notes.push('Firefox has limited or no support for capturing tab/system audio via getDisplayMedia(). Chrome or Edge is strongly recommended.');
  } else if (isSafari) {
    notes.push('Safari does not generally expose system/tab audio in getDisplayMedia(). Use Chrome or Edge on desktop.');
  }

  return {
    supported: hasDisplayMedia,
    isChromium,
    browserName,
    notes,
  };
}

export class IncomingAudioCaptureEngine {
  private displayStream: MediaStream | null = null;
  private audioOnlyStream: MediaStream | null = null;
  private audioContext: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private analyserNode: AnalyserNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private levelTimer: number | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private recordedChunks: Blob[] = [];
  private callbacks: CaptureCallbacks = {};
  private lastSoundAt = 0;

  // Store audio-only tracks separately for diagnostics
  public getAudioStream(): MediaStream | null {
    return this.audioOnlyStream;
  }

  public getAnalyser(): AnalyserNode | null {
    return this.analyserNode;
  }

  public isConnected(): boolean {
    const track = this.audioOnlyStream?.getAudioTracks()[0];
    return !!track && track.readyState === 'live';
  }

  public getTrackDiagnostics(): AudioTrackDiagnostics | null {
    const audioTrack = this.audioOnlyStream?.getAudioTracks()[0];
    if (!audioTrack) return null;
    const settings = audioTrack.getSettings ? audioTrack.getSettings() : {};
    const videoSettings = this.displayStream?.getVideoTracks()[0]?.getSettings?.() || {};
    return {
      label: audioTrack.label || 'Captured audio track',
      id: audioTrack.id,
      readyState: audioTrack.readyState,
      enabled: audioTrack.enabled,
      muted: audioTrack.muted,
      sampleRate: settings.sampleRate,
      channelCount: settings.channelCount,
      echoCancellation: settings.echoCancellation,
      noiseSuppression: settings.noiseSuppression,
      autoGainControl: settings.autoGainControl,
      displaySurface: (videoSettings as { displaySurface?: string }).displaySurface,
    };
  }

  public async connect(callbacks: CaptureCallbacks = {}): Promise<AudioTrackDiagnostics> {
    this.callbacks = callbacks;
    await this.disconnect();

    if (!navigator.mediaDevices?.getDisplayMedia) {
      throw new Error(
        'Screen/audio sharing (getDisplayMedia) is unavailable in this browser. Open in Chrome or Edge over localhost or HTTPS.'
      );
    }

    let stream: MediaStream;
    try {
      const constraints: DisplayMediaStreamOptions & { systemAudio?: 'include' | 'exclude' } = {
        video: true,
        audio: true,
        systemAudio: 'include',
      };
      stream = await navigator.mediaDevices.getDisplayMedia(constraints);
    } catch (err) {
      const domErr = err as DOMException;
      if (domErr?.name === 'NotAllowedError') {
        throw new Error('Screen and audio sharing permission was cancelled or denied.');
      }
      if (domErr?.name === 'NotFoundError') {
        throw new Error('No shareable screen or audio source was found.');
      }
      throw new Error(`Unable to start audio capture: ${domErr?.message || String(err)}`);
    }

    const audioTracks = stream.getAudioTracks();
    if (!audioTracks.length) {
      // Immediately release video track when no audio track was shared
      stream.getTracks().forEach((t) => t.stop());
      throw new Error(
        'No audio track was included in the shared source. Re-click Connect Audio and make sure to enable "Share tab audio" or "Share system audio".'
      );
    }

    this.displayStream = stream;
    // Create an audio-only MediaStream for Web Audio & MediaRecorder (never transmit video)
    this.audioOnlyStream = new MediaStream(audioTracks);

    // Detect when user clicks browser's native "Stop sharing" button or track disconnects
    const primaryAudio = audioTracks[0];
    primaryAudio.onended = () => {
      this.callbacks.onTrackEnded?.('Shared audio track ended or browser stopped sharing.');
      void this.disconnect();
    };
    stream.getVideoTracks().forEach((vt) => {
      vt.onended = () => {
        this.callbacks.onTrackEnded?.('Screen sharing was stopped from the browser.');
        void this.disconnect();
      };
    });

    // Build Web Audio pipeline (DO NOT connect to destination!)
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    this.audioContext = ctx;

    const source = ctx.createMediaStreamSource(this.audioOnlyStream);
    this.sourceNode = source;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.78;
    source.connect(analyser);
    this.analyserNode = analyser;

    // Load AudioWorklet for low-latency 16kHz PCM16 streaming
    try {
      await ctx.audioWorklet.addModule('/audio-processor.worklet.js');
      const worklet = new AudioWorkletNode(ctx, 'pcm16-capture-processor', {
        processorOptions: { targetSampleRate: 16000 },
      });
      worklet.port.onmessage = (event: MessageEvent<AudioChunkPayload>) => {
        if (event.data?.pcmBuffer) {
          this.callbacks.onAudioChunk?.(event.data);
        }
      };
      source.connect(worklet);
      // Silent zero-gain sink keeps worklet graph active without outputting audio to speakers
      const silentSink = ctx.createGain();
      silentSink.gain.value = 0;
      worklet.connect(silentSink);
      silentSink.connect(ctx.destination);
      this.workletNode = worklet;
    } catch (err) {
      this.callbacks.onError?.(
        `AudioWorklet could not initialize (${err instanceof Error ? err.message : String(err)}). Level monitoring still works, but live STT streaming requires AudioWorklet.`
      );
    }

    // Periodic level & silence detection
    const timeData = new Float32Array(analyser.fftSize);
    this.lastSoundAt = Date.now();
    this.levelTimer = window.setInterval(() => {
      if (!this.analyserNode) return;
      this.analyserNode.getFloatTimeDomainData(timeData);
      let sumSq = 0;
      let peak = 0;
      for (let i = 0; i < timeData.length; i++) {
        const v = timeData[i];
        sumSq += v * v;
        const abs = Math.abs(v);
        if (abs > peak) peak = abs;
      }
      const rms = Math.sqrt(sumSq / timeData.length);
      if (rms > 0.008) {
        this.lastSoundAt = Date.now();
      }
      const isSilent = Date.now() - this.lastSoundAt > 2500;
      this.callbacks.onLevel?.(rms, peak, isSilent);
    }, 60);

    const diag = this.getTrackDiagnostics();
    if (!diag) {
      throw new Error('Failed to read audio track diagnostics.');
    }
    return diag;
  }

  public startLocalTestRecording(onStop?: (blob: Blob, url: string, mimeType: string) => void): void {
    if (!this.audioOnlyStream) {
      throw new Error('Connect an audio source before starting a test recording.');
    }
    if (typeof MediaRecorder === 'undefined') {
      throw new Error('MediaRecorder is not supported in this browser.');
    }
    this.recordedChunks = [];
    const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
    const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || '';
    const recorder = mimeType
      ? new MediaRecorder(this.audioOnlyStream, { mimeType })
      : new MediaRecorder(this.audioOnlyStream);

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        this.recordedChunks.push(ev.data);
      }
    };
    recorder.onstop = () => {
      const actualType = recorder.mimeType || mimeType || 'audio/webm';
      const blob = new Blob(this.recordedChunks, { type: actualType });
      const url = URL.createObjectURL(blob);
      onStop?.(blob, url, actualType);
    };
    recorder.start(250);
    this.mediaRecorder = recorder;
  }

  public stopLocalTestRecording(): void {
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
    }
    this.mediaRecorder = null;
  }

  public isRecording(): boolean {
    return !!this.mediaRecorder && this.mediaRecorder.state === 'recording';
  }

  public async disconnect(): Promise<void> {
    if (this.levelTimer !== null) {
      window.clearInterval(this.levelTimer);
      this.levelTimer = null;
    }
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      try {
        this.mediaRecorder.stop();
      } catch {
        // ignore
      }
    }
    this.mediaRecorder = null;

    if (this.workletNode) {
      try {
        this.workletNode.port.onmessage = null;
        this.workletNode.disconnect();
      } catch {
        // ignore
      }
      this.workletNode = null;
    }
    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // ignore
      }
      this.sourceNode = null;
    }
    this.analyserNode = null;

    if (this.audioContext) {
      try {
        await this.audioContext.close();
      } catch {
        // ignore
      }
      this.audioContext = null;
    }

    if (this.audioOnlyStream) {
      this.audioOnlyStream.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      this.audioOnlyStream = null;
    }

    if (this.displayStream) {
      this.displayStream.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      this.displayStream = null;
    }
  }
}
