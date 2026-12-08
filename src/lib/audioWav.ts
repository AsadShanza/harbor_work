/**
 * Client-side 24kHz mono 16-bit signed LE PCM -> RIFF/WAVE converter.
 * Safely passes through payloads that already include a RIFF/WAVE header.
 */

export function decodeBase64ToBytes(base64: string): Uint8Array {
  const cleaned = base64.replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function hasRiffWaveHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 44) return false;
  return (
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x41 && // A
    bytes[10] === 0x56 && // V
    bytes[11] === 0x45 // E
  );
}

export function pcmBase64ToWavBlob(
  base64Audio: string,
  sampleRate = 24000,
  numChannels = 1,
  bitsPerSample = 16
): Blob {
  const bytes = decodeBase64ToBytes(base64Audio);

  if (hasRiffWaveHeader(bytes)) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return new Blob([copy.buffer], { type: 'audio/wav' });
  }

  const dataSize = bytes.byteLength;
  const headerBuffer = new ArrayBuffer(44);
  const view = new DataView(headerBuffer);
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;

  // "RIFF" chunk descriptor
  view.setUint8(0, 0x52);
  view.setUint8(1, 0x49);
  view.setUint8(2, 0x46);
  view.setUint8(3, 0x46);
  view.setUint32(4, 36 + dataSize, true);
  // "WAVE" format
  view.setUint8(8, 0x57);
  view.setUint8(9, 0x41);
  view.setUint8(10, 0x56);
  view.setUint8(11, 0x45);
  // "fmt " subchunk
  view.setUint8(12, 0x66);
  view.setUint8(13, 0x6d);
  view.setUint8(14, 0x74);
  view.setUint8(15, 0x20);
  view.setUint32(16, 16, true); // PCM subchunk size
  view.setUint16(20, 1, true); // PCM audio format = 1
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  // "data" subchunk
  view.setUint8(36, 0x64);
  view.setUint8(37, 0x61);
  view.setUint8(38, 0x74);
  view.setUint8(39, 0x61);
  view.setUint32(40, dataSize, true);

  const combined = new Uint8Array(44 + dataSize);
  combined.set(new Uint8Array(headerBuffer), 0);
  combined.set(bytes, 44);
  return new Blob([combined.buffer], { type: 'audio/wav' });
}

export function estimatePcmDurationSec(
  base64Audio: string,
  sampleRate = 24000,
  numChannels = 1,
  bitsPerSample = 16
): number {
  const bytes = decodeBase64ToBytes(base64Audio);
  const payloadBytes = hasRiffWaveHeader(bytes)
    ? Math.max(0, bytes.byteLength - 44)
    : bytes.byteLength;
  const bytesPerSec = sampleRate * numChannels * (bitsPerSample / 8);
  if (bytesPerSec <= 0) return 0;
  return Math.round((payloadBytes / bytesPerSec) * 10) / 10;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const safeName =
    filename
      .replace(/[^a-zA-Z0-9._\-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'harbor_work_asset';
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
