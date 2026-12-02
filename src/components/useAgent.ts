"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RecordingIndexSchema, RecordingSchema, RunEventSchema, StatusSchema, type Outcome, type RecordingIndex, type RunMeta, type Status, type Step } from "@/lib/agent/types";

export type Mode = "live" | "replay";

export interface RunState {
  source: Mode;
  /** Recording id, for replay. */
  recordingId: string | null;
  meta: RunMeta | null;
  steps: Step[];
  outcome: Outcome | null;
  recordedAt: string | null;
}

const EMPTY: RunState = { source: "replay", recordingId: null, meta: null, steps: [], outcome: null, recordedAt: null };
const REPLAY_STEP_MS = 1700;

/**
 * One state machine for both modes. A live run appends steps as they stream in;
 * a replay loads a recording and reveals its steps on a timer. Either way the UI
 * shows `steps.slice(0, revealed)` and the step at `cursor`.
 */
export function useAgent() {
  const [status, setStatus] = useState<Status | null>(null);
  const [recordings, setRecordings] = useState<RecordingIndex>([]);
  const [mode, setMode] = useState<Mode>("replay");
  const [run, setRun] = useState<RunState>(EMPTY);
  const [revealed, setRevealed] = useState(0);
  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const follow = useRef(true);

  useEffect(() => {
    fetch("/api/status")
      .then((r) => r.json())
      .then((data) => {
        const parsed = StatusSchema.parse(data);
        setStatus(parsed);
        if (parsed.live.available) setMode("live");
      })
      .catch(() => setError("Could not reach the server for its status."));
    fetch("/recordings/index.json")
      .then((r) => r.json())
      .then((data) => setRecordings(RecordingIndexSchema.parse(data)))
      .catch(() => setError("Could not load the recorded runs."));
  }, []);

  // Replay clock.
  useEffect(() => {
    if (!playing || run.source !== "replay") return;
    if (revealed >= run.steps.length) {
      const done = setTimeout(() => setPlaying(false), 0);
      return () => clearTimeout(done);
    }
    const timer = setTimeout(
      () => {
        setRevealed((n) => n + 1);
        setCursor(revealed);
      },
      revealed === 0 ? 350 : REPLAY_STEP_MS,
    );
    return () => clearTimeout(timer);
  }, [playing, revealed, run.source, run.steps.length]);

  const stop = useCallback(() => {
    abort.current?.abort();
    abort.current = null;
    setRunning(false);
  }, []);

  const loadRecording = useCallback(
    async (id: string) => {
      stop();
      setError(null);
      setPlaying(false);
      try {
        const response = await fetch(`/recordings/${encodeURIComponent(id)}/run.json`);
        if (!response.ok) throw new Error("not found");
        const recording = RecordingSchema.parse(await response.json());
        const steps = recording.steps.map((s) => ({ ...s, screenshot: s.screenshot ? `/recordings/${id}/${s.screenshot}` : undefined }));
        setRun({ source: "replay", recordingId: id, meta: recording.meta, steps, outcome: recording.outcome, recordedAt: recording.recordedAt });
        setRevealed(0);
        setCursor(0);
        setPlaying(true);
      } catch {
        setError("That recording could not be loaded.");
      }
    },
    [stop],
  );

  const startLive = useCallback(
    async (goal: string) => {
      stop();
      const controller = new AbortController();
      abort.current = controller;
      follow.current = true;
      setError(null);
      setPlaying(false);
      setRun({ ...EMPTY, source: "live" });
      setRevealed(0);
      setCursor(0);
      setRunning(true);
      try {
        const response = await fetch("/api/run", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ goal }),
          signal: controller.signal,
        });
        if (!response.ok || !response.body) {
          const data = (await response.json().catch(() => ({}))) as { error?: string };
          throw new Error(data.error ?? `The run could not start (status ${response.status}).`);
        }
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = "";
        let count = 0;
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += value;
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            if (!line) continue;
            const event = RunEventSchema.parse(JSON.parse(line));
            if (event.type === "start") setRun((r) => ({ ...r, meta: event.meta }));
            if (event.type === "end") setRun((r) => ({ ...r, outcome: event.outcome }));
            if (event.type === "step") {
              count += 1;
              const n = count;
              setRun((r) => ({ ...r, steps: [...r.steps, event.step] }));
              setRevealed(n);
              if (follow.current) setCursor(n - 1);
            }
          }
        }
      } catch (e) {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "The run failed.");
      } finally {
        if (abort.current === controller) {
          abort.current = null;
          setRunning(false);
        }
      }
    },
    [stop],
  );

  const select = useCallback((index: number) => {
    follow.current = false;
    setPlaying(false);
    setCursor(index);
  }, []);

  /** Replay scrubber: show everything up to and including `index`. */
  const seek = useCallback(
    (index: number) => {
      setPlaying(false);
      const clamped = Math.max(0, Math.min(run.steps.length - 1, index));
      setRevealed(run.steps.length ? clamped + 1 : 0);
      setCursor(clamped);
    },
    [run.steps.length],
  );

  const togglePlay = useCallback(() => {
    if (run.source !== "replay") return;
    if (!playing && revealed >= run.steps.length) {
      setRevealed(0);
      setCursor(0);
    }
    setPlaying((p) => !p);
  }, [playing, revealed, run.source, run.steps.length]);

  const finished = run.outcome !== null && !running && revealed >= run.steps.length;

  return { status, recordings, mode, setMode, run, revealed, cursor, playing, running, error, finished, loadRecording, startLive, stop, select, seek, togglePlay };
}

export type Agent = ReturnType<typeof useAgent>;
