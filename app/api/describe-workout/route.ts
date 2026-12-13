import { NextResponse } from "next/server";
import { newExerciseId } from "@/lib/library";
import { parseWorkoutDescription } from "@/lib/parseWorkout";
import type { LibraryExercise, Lift } from "@/lib/types";

/**
 * Converts a workout description into a draft program with the deterministic
 * parser. Keep this route free of server-side paid model calls: it is public,
 * so proxying an API key here would let unauthenticated callers spend quota.
 */
export const dynamic = "force-dynamic";

type Incoming = {
  text?: unknown;
  library?: unknown;
};

const LIFTS: Lift[] = ["squat", "bench", "deadlift", "press"];
const MAX_TEXT = 1200;

/** Reads the library from the request without trusting its shape. */
function readLibrary(value: unknown): LibraryExercise[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .map((item) => ({
      id: typeof item.id === "string" ? item.id : newExerciseId("library"),
      name: typeof item.name === "string" ? item.name.slice(0, 60) : "",
      sets: typeof item.sets === "string" ? item.sets : "3",
      reps: typeof item.reps === "string" ? item.reps : "8",
      percent: typeof item.percent === "number" ? item.percent : null,
      lift: LIFTS.includes(item.lift as Lift) ? (item.lift as Lift) : null,
    }))
    .filter((item) => item.name);
}

export async function POST(request: Request) {
  let body: Incoming;
  try {
    body = (await request.json()) as Incoming;
  } catch {
    return NextResponse.json({ error: "Send JSON." }, { status: 400 });
  }

  const text = typeof body.text === "string" ? body.text.trim().slice(0, MAX_TEXT) : "";
  if (!text) {
    return NextResponse.json({ error: "Describe the workout first." }, { status: 400 });
  }

  const library = readLibrary(body.library);
  return NextResponse.json({ program: parseWorkoutDescription(text, library), source: "local" });
}
