export class BragiLoopbackRecorder {
  constructor(engine) {
    this.engine = engine;
    this.recorder = null;
    this.isRecording = false;
    this.timer = null;
    this.recordedBuffer = null;
  }

  async recordAndLoop({ durationMs = 5000, onTick, onStateChange }) {
    if (this.isRecording) {
      this.stopRecording();
      return;
    }

    if (!this.engine.running || !this.engine.stream) {
      throw new Error("Ative o microfone antes de gravar o teste.");
    }

    this.engine.stopLoopbackPlayback();
    this.isRecording = true;
    if (onStateChange) onStateChange("recording");

    const chunks = [];
    const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? "audio/webm;codecs=opus"
      : "";
    const recorder = new MediaRecorder(this.engine.stream, mimeType ? { mimeType } : undefined);
    this.recorder = recorder;

    return new Promise((resolve, reject) => {
      const startAt = performance.now();
      this.timer = setInterval(() => {
        const leftMs = Math.max(0, durationMs - (performance.now() - startAt));
        if (onTick) onTick(leftMs);
        if (leftMs <= 0) {
          this.stopRecording();
        }
      }, 80);

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };

      recorder.onerror = (err) => {
        clearInterval(this.timer);
        this.isRecording = false;
        if (onStateChange) onStateChange("idle");
        reject(err);
      };

      recorder.onstop = async () => {
        clearInterval(this.timer);
        this.isRecording = false;
        try {
          const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
          const arrayBuf = await blob.arrayBuffer();
          const ctx = await this.engine.ensureContext();
          const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
          this.recordedBuffer = decoded;
          await this.engine.playLoopbackBuffer(decoded);
          if (onStateChange) onStateChange("playing");
          resolve(decoded);
        } catch (err) {
          if (onStateChange) onStateChange("idle");
          reject(err);
        }
      };

      recorder.start();
    });
  }

  stopRecording() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.recorder && this.recorder.state === "recording") {
      this.recorder.stop();
    }
  }

  stopPlayback() {
    this.stopRecording();
    this.engine.stopLoopbackPlayback();
  }
}
