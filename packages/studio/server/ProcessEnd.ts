import type { ChildProcess } from "node:child_process";

/**
 * Runs `done` once when a process ends. "close" waits until its output is closed too, and that never
 * comes while a program it left running in the background still holds the output: then the work is
 * finished `grace` ms after the process itself has exited.
 */
export function onEnded(proc: ChildProcess, done: (code: number | null) => void, grace = 5000) {
  let ended = false;
  const end = (code: number | null) => { if (!ended) { ended = true; done(code); } };
  proc.on("close", end);
  proc.on("exit", (code) => { setTimeout(() => end(code), grace).unref?.(); });
}
