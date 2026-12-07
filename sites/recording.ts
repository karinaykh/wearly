import {
  ADTS, MP3, MP4, OGG, WAVE, WEBM, BlobSource, BufferTarget, EncodedAudioPacketSource,
  EncodedPacketSink, Input, Mp3OutputFormat, Mp4OutputFormat, Output, WavOutputFormat, WebMOutputFormat,
} from "mediabunny";
import { ApiProblem } from "./problem.ts";

// Read actual audio packets and write one short track. Container duration tags can be absent or inaccurate.
export async function meterRecording(file: Blob) {
  const input = new Input({ source: new BlobSource(file), formats: [WEBM, MP4, OGG, MP3, WAVE, ADTS] });
  try {
    const track = await input.getPrimaryAudioTrack();
    const codec = await track?.getCodec();
    const config = await track?.getDecoderConfig();
    if (!track || !codec || !config || config.sampleRate < 8000 || config.sampleRate > 192000) throw Error();
    const pcm = codec.startsWith("pcm-");
    const format = pcm ? new WavOutputFormat() : codec === "aac" ? new Mp4OutputFormat()
      : codec === "mp3" ? new Mp3OutputFormat() : new WebMOutputFormat();
    if (!format.getSupportedAudioCodecs().includes(codec)) throw Error();
    const target = new BufferTarget();
    const output = new Output({ format, target });
    const source = new EncodedAudioPacketSource(codec);
    output.addAudioTrack(source);
    await output.start();
    let seconds = 0, packets = 0, pcmBytes = 0;
    for await (const packet of new EncodedPacketSink(track).packets()) {
      if (!Number.isFinite(packet.duration) || packet.duration < 0 || ++packets > 4096) throw Error();
      if (seconds + packet.duration > 35) break;
      await source.add(packet.clone({ timestamp: seconds }), { decoderConfig: config });
      pcmBytes += packet.byteLength;
      seconds += packet.duration;
    }
    source.close();
    if (seconds <= 0) throw Error();
    await output.finalize();
    if (!target.buffer) throw Error();
    // A second per compressed access unit exceeds even a maximum-duration Opus/MP3/AAC frame.
    // PCM cannot have more samples than bytes. Reserve conservatively even for variable-rate input.
    const maximumSeconds = Math.max(seconds, pcm ? pcmBytes / config.sampleRate : packets);
    const extension = pcm ? "wav" : codec === "aac" ? "m4a" : codec === "mp3" ? "mp3" : "webm";
    return { audio: new Blob([target.buffer], { type: format.mimeType }), filename: "speech." + extension, maximumSeconds };
  } catch {
    throw new ApiProblem(415, "unsupported_audio", "That recording format isn't supported.");
  } finally {
    input.dispose();
  }
}
