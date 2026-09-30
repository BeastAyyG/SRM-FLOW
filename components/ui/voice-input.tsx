"use client";

import { useState, useRef, useEffect, useSyncExternalStore } from "react";
import { Mic, Square, Globe, Volume2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { detectVoiceCategory, type SpeechLocale } from "@/lib/voice-category";

interface VoiceInputProps {
    onTranscript?: (text: string) => void;
    onCategoryDetect?: (category: string) => void;
    onRecordingComplete?: (text: string, language: SpeechLocale) => void;
}

/**
 * `recognition` is a browser global with no DOM lib type in this project's TypeScript
 * configuration, which is why the original file reached for `any` throughout.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SpeechRecognition = any;

const noSubscription = () => () => {};

/**
 * Browser speech support is fixed for the life of the page, so it is read as an external
 * store rather than copied into state — a `useState` written from an effect is what makes
 * the whole component re-render on mount for no reason. The server snapshot says "supported"
 * so the control hydrates with the markup the server sent, and an unsupported browser settles
 * to the honest note one render later.
 */
function useSpeechRecognitionSupport(): boolean {
    return useSyncExternalStore(
        noSubscription,
        () =>
            typeof window !== "undefined" &&
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition),
        () => true,
    );
}

export function VoiceInput({ onTranscript, onCategoryDetect, onRecordingComplete }: VoiceInputProps) {
    const [isListening, setIsListening] = useState(false);
    const [transcript, setTranscript] = useState("");
    const [language, setLanguage] = useState<SpeechLocale>("en-US");
    const [error, setError] = useState<string | null>(null);
    const supported = useSpeechRecognitionSupport();
    const recognitionRef = useRef<SpeechRecognition>(null);
    /** Finalised speech of the running session. Interim results are never trusted. */
    const finalRef = useRef("");
    /** The locale the running session actually listens in, which is not necessarily `language`. */
    const sessionLocaleRef = useRef<SpeechLocale>("en-US");

    useEffect(() => {
        if (typeof window === "undefined") return;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const SpeechRecognitionCtor = (window as any).webkitSpeechRecognition || (window as any).SpeechRecognition;

        if (!SpeechRecognitionCtor) return;

        recognitionRef.current = new SpeechRecognitionCtor();
        recognitionRef.current.continuous = true;
        recognitionRef.current.interimResults = true;

        return () => {
            // A recognition object keeps firing callbacks after unmount; without this the
            // unmounted component's onend would still try to deliver a transcript.
            recognitionRef.current?.abort?.();
            recognitionRef.current = null;
        };
    }, []);

    const stopListening = () => {
        // Only stop(): `onend` is the single place a session is delivered, so an auto-stop
        // (Chrome ends the session after a pause in speech) reports the transcript too.
        recognitionRef.current?.stop();
    };

    const startListening = () => {
        const recognition = recognitionRef.current;
        if (!recognition) return;

        setError(null);
        finalRef.current = "";
        setTranscript("");
        sessionLocaleRef.current = language;
        recognition.lang = language;

        recognition.onresult = (
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            event: any
        ) => {
            let pending = "";
            for (let i = event.resultIndex; i < event.results.length; i++) {
                const result = event.results[i];
                if (result.isFinal) {
                    // Append: this used to overwrite the session with only the newest chunk, so
                    // a two-sentence report reached the form as its last few words.
                    finalRef.current = `${finalRef.current} ${result[0].transcript}`.trim();
                    const category = detectVoiceCategory(finalRef.current, sessionLocaleRef.current);
                    if (category) onCategoryDetect?.(category);
                } else {
                    pending += result[0].transcript;
                }
            }
            const full = [finalRef.current, pending].filter(Boolean).join(" ");
            setTranscript(full);
            onTranscript?.(full);
        };

        // Without this handler an auto-stop left the button showing "Stop Recording" forever
        // and, worse, delivered nothing: the Hindi complaint was transcribed and then dropped.
        recognition.onend = () => {
            setIsListening(false);
            const text = finalRef.current.trim();
            if (!text) return;
            onRecordingComplete?.(text, sessionLocaleRef.current);
        };

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        recognition.onerror = (event: any) => {
            setError(event?.error === "not-allowed"
                ? "Microphone access was blocked. Allow it, or type the description."
                : `Voice capture failed: ${event?.error ?? "unknown error"}. Type the description instead.`);
        };

        recognition.start();
        setIsListening(true);
    };

    const toggleListening = () => {
        if (!recognitionRef.current) {
            setError("Voice recognition is not supported in this browser.");
            return;
        }
        if (isListening) stopListening();
        else startListening();
    };

    if (!supported) {
        return (
            <p className="text-xs text-[var(--text-muted)]">
                Voice input needs the browser&apos;s speech recognition. Type the description instead.
            </p>
        );
    }

    return (
        <div className="space-y-3">
            <div className="flex items-center gap-2 mb-2">
                <button
                    type="button"
                    // The recogniser reads `lang` only when a session starts, so switching
                    // mid-recording used to leave a session listening in English while the
                    // finished transcript was reported as Hindi — the description then skipped
                    // translation and arrived in the wrong script.
                    onClick={() => setLanguage(l => l === "en-US" ? "hi-IN" : "en-US")}
                    disabled={isListening}
                    title={isListening ? "Stop recording to change the language" : undefined}
                    className="text-xs flex items-center gap-1.5 px-2 py-1 rounded-full bg-[var(--bg-elevated)] border border-[var(--glass-border)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                    <Globe className="w-3 h-3" />
                    {language === "en-US" ? "English" : "Hindi (हिंदी)"}
                </button>
                {isListening && (
                    <span className="text-xs text-red-500 animate-pulse font-medium flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-red-500 block"></span>
                        Listening...
                    </span>
                )}
            </div>

            <div className="relative">
                <button
                    type="button"
                    onClick={toggleListening}
                    className={cn(
                        "w-full py-4 rounded-xl flex items-center justify-center gap-3 transition-[color,background-color,border-color,transform,opacity,box-shadow] relative overflow-hidden",
                        isListening
                            ? "bg-red-500/10 text-red-500 border border-red-500/50"
                            : "bg-[var(--brand)] text-white shadow-lg shadow-[var(--brand)]/20 hover:opacity-90"
                    )}
                >
                    {isListening ? (
                        <>
                            <Square className="w-5 h-5 fill-current" />
                            Stop Recording
                            <div className="absolute inset-0 border-2 border-red-500/30 rounded-xl animate-ping opacity-20"></div>
                        </>
                    ) : (
                        <>
                            <Mic className="w-5 h-5" />
                            Tap to Speak
                        </>
                    )}
                </button>
            </div>

            {error && (
                <p role="alert" className="text-xs text-red-500">
                    {error}
                </p>
            )}

            {transcript && isListening && (
                <div className="p-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--glass-border)] text-sm text-[var(--text-secondary)] animate-in fade-in slide-in-from-bottom-2">
                    <Volume2 className="w-3 h-3 text-[var(--brand)] mb-1" />
                    &quot;{transcript}&quot;
                </div>
            )}
        </div>
    );
}
