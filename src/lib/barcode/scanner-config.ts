
import { Html5QrcodeSupportedFormats } from "html5-qrcode";

export const BARCODE_FORMATS = [
  Html5QrcodeSupportedFormats.EAN_13,
  Html5QrcodeSupportedFormats.EAN_8,
  Html5QrcodeSupportedFormats.UPC_A,
  Html5QrcodeSupportedFormats.UPC_E,
  Html5QrcodeSupportedFormats.CODE_128,
];

export const BARCODE_SCANNER_CONFIG = {
  fps: 10,
  qrbox: {
    width: 280,
    height: 120,
  },
  aspectRatio: 1.777778,
  formatsToSupport: BARCODE_FORMATS,
  disableFlip: false,
};

/**
 * Creates a callback that only accepts the first successful scan.
 * A new gate is created each time the scanner is opened.
 */
export function createScanGate(
  onScan: (decodedText: string) => void
): (decodedText: string) => void {
  let hasScanned = false;

  return (decodedText: string) => {
    if (hasScanned || !decodedText.trim()) {
      return;
    }

    hasScanned = true;
    onScan(decodedText);
  };
}
