"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

import {
  Html5Qrcode,
  Html5QrcodeScannerState,
} from "html5-qrcode";

import {
  BARCODE_SCANNER_CONFIG,
  createScanGate,
} from "@/lib/barcode/scanner-config";

interface BarcodeScannerProps {
  onScan: (barcode: string) => void;
  onClose?: () => void;
  buttonLabel?: string;
  disabled?: boolean;
  className?: string;
}

function getCameraErrorMessage(error: unknown): string {
  const message =
    error instanceof Error ? error.message : String(error);

  if (
    !window.isSecureContext &&
    window.location.hostname !== "localhost"
  ) {
    return "Camera access requires HTTPS or localhost.";
  }

  if (
    message.includes("NotAllowedError") ||
    message.includes("Permission")
  ) {
    return "Camera permission was denied. Allow camera access in your browser settings and try again.";
  }

  if (
    message.includes("NotFoundError") ||
    message.includes("Requested device not found")
  ) {
    return "No camera was found on this device.";
  }

  if (
    message.includes("NotReadableError") ||
    message.includes("Could not start video source")
  ) {
    return "The camera is already in use or cannot be accessed. Close other apps using the camera and try again.";
  }

  if (message.includes("OverconstrainedError")) {
    return "The selected camera does not support the requested settings.";
  }

  if (message.includes("SecurityError")) {
    return "Camera access is blocked by browser security settings.";
  }

  return "Unable to start the camera. Check your camera connection and browser permissions.";
}

export default function BarcodeScanner({
  onScan,
  onClose,
  buttonLabel = "Scan barcode",
  disabled = false,
  className = '',
}: BarcodeScannerProps) {
  const generatedId = useId();
  const scannerElementId = `barcode-reader-${generatedId.replace(/:/g, "")}`;

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const startPromiseRef = useRef<Promise<unknown> | null>(null);
  const onScanRef = useRef(onScan);
  const hasScannedRef = useRef(false);

  const [isOpen, setIsOpen] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scannedValue, setScannedValue] = useState<string | null>(null);

  // Keep the latest callback without restarting the camera.
  onScanRef.current = onScan;

  const closeScanner = useCallback(() => {
    setIsOpen(false);
    setError(null);
    onClose?.();
  }, [onClose]);

  const stopScanner = useCallback(async () => {
    const scanner = scannerRef.current;

    if (!scanner) return;

    try {
      // Wait for an in-progress start operation before stopping.
      if (startPromiseRef.current) {
        await startPromiseRef.current;
      }
    } catch {
      // The start operation may have failed. Continue cleanup.
    }

    try {
      if (
        scanner.getState() === Html5QrcodeScannerState.SCANNING
      ) {
        await scanner.stop();
      }
    } catch {
      // Cleanup should continue even if the camera has stopped already.
    }

    try {
      scanner.clear();
    } catch {
      // The element may already have been cleared.
    }

    if (scannerRef.current === scanner) {
      scannerRef.current = null;
    }

    startPromiseRef.current = null;
    setIsScanning(false);
  }, []);

  useEffect(() => {
    if (!isOpen) return;

    let cancelled = false;

    async function startScanner() {
      setError(null);
      setScannedValue(null);
      setIsStarting(true);
      setIsScanning(false);
      hasScannedRef.current = false;

      try {
        const scanner = new Html5Qrcode(scannerElementId, {
          verbose: false,
        });

        scannerRef.current = scanner;

        const scanOnce = createScanGate((decodedText) => {
          if (cancelled) return;

          hasScannedRef.current = true;
          setScannedValue(decodedText);
          setIsOpen(false)
          setIsScanning(false);

          onScanRef.current(decodedText);

          void stopScanner();
          setIsOpen(false)
        });

        const startPromise = scanner.start(
          { facingMode: "environment" },
          BARCODE_SCANNER_CONFIG,
          (decodedText) => {
            scanOnce(decodedText);
          },
          () => {
            // No barcode found in this frame is normal.
            // Do not display an error for every unsuccessful frame.
          }
        );

        startPromiseRef.current = startPromise;

        await startPromise;

        if (cancelled) {
          await stopScanner();
          return;
        }

        setIsScanning(true);
      } catch (cameraError) {
        if (!cancelled) {
          setError(getCameraErrorMessage(cameraError));
        }

        await stopScanner();
      } finally {
        if (!cancelled) {
          setIsStarting(false);
        }
      }
    }

    void startScanner();

    return () => {
      cancelled = true;
      void stopScanner();
    };
  }, [isOpen, scannerElementId, stopScanner]);

  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        disabled={disabled || isOpen}
        className="inline-flex items-center justify-center rounded-lg border border-border bg-card px-4 py-2.5 text-sm font-medium text-foreground transition hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {buttonLabel}
      </button>

      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby={`${scannerElementId}-title`}
        >
          <section className="w-full max-w-lg overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-xl">
            <header className="flex items-center justify-between gap-4 border-b border-border px-4 py-3 sm:px-5">
              <div>
                <h2
                  id={`${scannerElementId}-title`}
                  className="font-semibold"
                >
                  Scan product barcode
                </h2>

                <p className="mt-1 text-xs text-muted-foreground">
                  Position the barcode inside the camera frame.
                </p>
              </div>

              <button
                type="button"
                onClick={closeScanner}
                aria-label="Close barcode scanner"
                className="rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                Close
              </button>
            </header>

            <div className="space-y-4 p-4 sm:p-5">
              <div className="overflow-hidden rounded-xl bg-black">
                <div
                  id={scannerElementId}
                  className="min-h-48 w-full"
                />
              </div>

              {isStarting && (
                <p
                  className="text-center text-sm text-muted-foreground"
                  role="status"
                >
                  Requesting camera access...
                </p>
              )}

              {isScanning && (
                <p
                  className="text-center text-sm text-muted-foreground"
                  role="status"
                >
                  Camera active. Point it at a barcode.
                </p>
              )}

              {error && (
                <div
                  className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
                  role="alert"
                >
                  {error}
                </div>
              )}

              {scannedValue && (
                <div className="rounded-lg border border-border bg-muted p-3">
                  <p className="text-xs text-muted-foreground">
                    Detected barcode
                  </p>
                  <p className="mt-1 break-all font-mono text-sm font-semibold">
                    {scannedValue}
                  </p>
                </div>
              )}

              <p className="text-center text-xs text-muted-foreground">
                Camera access is required. Use HTTPS or localhost.
              </p>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}