"use client";
// For a real mobile device, use an HTTPS deployment or a secure local-development setup. Camera access generally will not work when the page is opened over plain HTTP from another device.

import { useState } from "react";

import BarcodeScanner from "@/components/BarcodeScanner";

export default function ScannerTestPage() {
    const [barcode, setBarcode] = useState("");

    return (
        <main className="min-h-screen bg-background px-4 py-10 text-foreground">
            <div className="mx-auto w-full max-w-xl space-y-6">
                <header>
                    <h1 className="text-2xl font-bold">
                        Barcode Scanner Test
                    </h1>

                    <p className="mt-2 text-sm text-muted-foreground">
                        Test barcode scanning using your device camera.
                    </p>
                </header>

                <section className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-sm">
                    <div>
                        <label
                            htmlFor="product-barcode"
                            className="mb-2 block text-sm font-medium"
                        >
                            Product barcode
                        </label>

                        <input
                            id="product-barcode"
                            type="text"
                            value={barcode}
                            onChange={(event) => setBarcode(event.target.value)}
                            placeholder="Scan or enter a barcode"
                            className="w-full rounded-lg border border-border bg-background px-3 py-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                        />
                    </div>

                    <BarcodeScanner
                        onScan={(value) => setBarcode(value)}
                        buttonLabel="Open camera scanner"
                    />

                    <button
                        type="button"
                        onClick={() => setBarcode("")}
                        className="rounded-lg border border-border px-4 py-2 text-sm font-medium hover:bg-muted"
                    >
                        Clear barcode
                    </button>

                    {barcode && (
                        <div className="rounded-lg border border-border bg-muted p-3">
                            <p className="text-xs text-muted-foreground">
                                Current input value
                            </p>

                            <p className="mt-1 break-all font-mono font-semibold">
                                {barcode}
                            </p>
                        </div>
                    )}
                </section>
            </div>
        </main>
    );
}