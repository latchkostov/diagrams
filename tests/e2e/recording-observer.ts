declare global {
  interface Window {
    __tabRecording(): { stream: MediaStream; state: RecordingState; encodedChunks: number; requestData(): void };
  }
}

/** Install before navigation. Keep the real capture and observe the native encoder from construction. */
export function observeRecording() {
  let captured: MediaStream;
  const get = navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getDisplayMedia = async (options) => {
    const stream = await get(options);
    captured = stream;
    return stream;
  };

  const NativeRecorder = MediaRecorder;
  window.MediaRecorder = class extends NativeRecorder {
    constructor(stream: MediaStream, options?: MediaRecorderOptions) {
      super(stream, options);
      // A listener added after the indicator can miss the first chunk on a busy worker.
      let encodedChunks = 0;
      this.addEventListener("dataavailable", (event) => {
        if (event.data.size) encodedChunks++;
      });
      window.__tabRecording = () => {
        if (this.stream !== captured) throw new Error("MediaRecorder is not recording the captured tab stream");
        return { stream: this.stream, state: this.state, encodedChunks, requestData: () => this.requestData() };
      };
    }
  };
}

/** A final chunk from an already stopped take cannot satisfy the pre-Stop check. */
export function activeEncodedChunks() {
  const { state, encodedChunks, requestData } = window.__tabRecording();
  if (state !== "recording") throw new Error(`Expected an active tab recording, got ${state}`);
  // A paused scene can stop producing frames before the next one-second chunk.
  // Request any buffered data. Only a nonempty dataavailable event counts.
  if (!encodedChunks) requestData();
  return encodedChunks;
}
