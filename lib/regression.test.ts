import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "../app/api/describe-workout/route";
import { parseWorkoutDescription } from "./parseWorkout";
import { barTotal, oneRepMax, plateBreakdown } from "./plates";
import { recommendation } from "./recommend";
import type { LibraryExercise, Program } from "./types";
import { parseWorkoutCsv } from "./workoutFile";

const ENV_KEYS = ["OPENLLM_API_KEY", "OPENLLM_ENDPOINT", "OPENLLM_MODEL", "OPENAI_API_KEY", "OPENAI_MODEL"];

afterEach(() => {
  vi.unstubAllGlobals();
  for (const key of ENV_KEYS) delete process.env[key];
});

function jsonRequest(body: unknown) {
  return new Request("http://localhost/api/describe-workout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function exercise(id: string, name: string): Program {
  return {
    id,
    name,
    tags: [],
    exercises: [
      {
        id: `${id}-exercise`,
        name,
        sets: "3",
        reps: "8",
        percent: null,
        lift: null,
        superset: false,
      },
    ],
  };
}

describe("describe-workout API", () => {
  it("rejects malformed or empty descriptions before any AI call", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const malformed = await POST(jsonRequest("{"));
    expect(malformed.status).toBe(400);
    await expect(malformed.json()).resolves.toEqual({ error: "Send JSON." });

    const empty = await POST(jsonRequest({ text: "   " }));
    expect(empty.status).toBe(400);
    await expect(empty.json()).resolves.toEqual({ error: "Describe the workout first." });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("falls back to the deterministic parser when no AI key is configured", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(jsonRequest({ text: "five by five back squat at eighty percent" }));
    const body = await response.json();

    expect(body.source).toBe("local");
    expect(body.program.exercises).toEqual([
      expect.objectContaining({
        name: "Back Squat",
        sets: "5",
        reps: "5",
        percent: 80,
        lift: "squat",
      }),
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("normalizes usable AI output and reuses trusted library fields", async () => {
    process.env.OPENLLM_API_KEY = "test-key";
    process.env.OPENLLM_ENDPOINT = "https://llm.example/v1/";
    const library: LibraryExercise[] = [
      { id: "bench", name: "Bench Press", sets: "5", reps: "5", percent: 80, lift: "bench" },
    ];
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                name: " Saturday Destroyer ",
                exercises: [
                  { name: "bench press", sets: 4, reps: "6", percent: 137, lift: "bench" },
                  { name: "Mystery Carry", sets: null, reps: null, percent: 75, lift: "nonsense" },
                  { name: "   ", sets: "3", reps: "8", percent: 70, lift: "squat" },
                ],
              }),
            },
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(jsonRequest({ text: "make me stronger", library }));
    const body = await response.json();

    expect(fetchMock).toHaveBeenCalledWith(
      "https://llm.example/v1/chat/completions",
      expect.objectContaining({ method: "POST" }),
    );
    expect(body.source).toBe("ai");
    expect(body.program).toEqual({
      name: "Saturday Destroyer",
      exercises: [
        expect.objectContaining({
          name: "Bench Press",
          sets: "4",
          reps: "6",
          percent: 80,
          lift: "bench",
        }),
        expect.objectContaining({
          name: "Mystery Carry",
          sets: "3",
          reps: "8",
          percent: 75,
          lift: null,
        }),
      ],
    });
  });

  it("uses local parsing when the AI provider fails", async () => {
    process.env.OPENAI_API_KEY = "test-key";
    const fetchMock = vi.fn().mockResolvedValue(new Response("nope", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(jsonRequest({ text: "three by ten bench press" }));
    const body = await response.json();

    expect(body.source).toBe("local");
    expect(body.program.exercises[0]).toEqual(
      expect.objectContaining({ name: "Bench Press", sets: "3", reps: "10", lift: "bench" }),
    );
  });
});

describe("workout parsing and imports", () => {
  it("understands spoken numbers and keeps explicit movements from pulling in templates", () => {
    const program = parseWorkoutDescription(
      "Program: Heavy Day\nfive by five back squat at eighty percent then three by eight bench press",
      [],
    );

    expect(program.name).toBe("Heavy Day");
    expect(program.exercises).toEqual([
      expect.objectContaining({ name: "Back Squat", sets: "5", reps: "5", percent: 80, lift: "squat" }),
      expect.objectContaining({ name: "Bench Press", sets: "3", reps: "8", percent: null, lift: "bench" }),
    ]);
  });

  it("turns body-part and equipment intent into specific suggested movements", () => {
    const program = parseWorkoutDescription("destroy my legs with the smith machine", []);
    const names = program.exercises.map((item) => item.name);

    expect(program.name).toBe("Leg Day");
    expect(names).toContain("Smith Machine Squat");
    expect(names).toContain("Smith Machine Hip Thrust");
    expect(names).not.toContain("Smith Machine Bench Press");
    expect(program.exercises.every((item) => item.suggested)).toBe(true);
  });

  it("imports quoted CSV cells, percentages, supersets, and quoted newlines", () => {
    const programs = parseWorkoutCsv(`Workout,Order,Exercise,Sets,Reps,Percent,Lift,Notes,Superset
"Friday, Heavy",1,"Bench Press",5,5,80%,bench,"pause ""long""",yes
"Friday, Heavy",2,"Barbell Row",4,10,,,"line one
line two",no`);

    expect(programs).toHaveLength(1);
    expect(programs[0]).toEqual(
      expect.objectContaining({
        name: "Friday, Heavy",
        tags: ["Bench"],
        exercises: [
          expect.objectContaining({
            name: "Bench Press",
            percent: 80,
            lift: "bench",
            notes: 'pause "long"',
            superset: true,
          }),
          expect.objectContaining({
            name: "Barbell Row",
            sets: "4",
            reps: "10",
            notes: "line one\nline two",
            superset: false,
          }),
        ],
      }),
    );
  });
});

describe("recommendations and plate math", () => {
  it("avoids recently completed workouts without changing the day's focus", () => {
    const programs = [
      exercise("legs-a", "Back Squat"),
      exercise("legs-b", "Romanian Deadlift"),
      exercise("push-a", "Bench Press"),
      exercise("push-b", "Overhead Press"),
      exercise("pull-a", "Barbell Row"),
      exercise("pull-b", "Lat Pulldown"),
      {
        ...exercise("upper-a", "Bench Press"),
        exercises: [exercise("upper-a-push", "Bench Press").exercises[0], exercise("upper-a-pull", "Barbell Row").exercises[0]],
      },
      {
        ...exercise("full-a", "Back Squat"),
        exercises: [
          exercise("full-a-legs", "Back Squat").exercises[0],
          exercise("full-a-push", "Bench Press").exercises[0],
          exercise("full-a-pull", "Barbell Row").exercises[0],
        ],
      },
    ];
    const date = new Date(2026, 0, 1, 12);
    const baseline = recommendation(programs, [], date);

    expect(baseline.program).not.toBeNull();
    const withHistory = recommendation(
      programs,
      [
        {
          id: "history",
          programId: baseline.program?.id ?? "",
          programName: baseline.program?.name ?? "",
          finishedAt: date.getTime() - 60_000,
          durationMs: 30 * 60_000,
          completedCount: 4,
          totalCount: 4,
        },
      ],
      date,
    );

    expect(withHistory.focus).toBe(baseline.focus);
    expect(withHistory.program?.id).not.toBe(baseline.program?.id);
  });

  it("reports achievable plate loads and totals from per-side counts", () => {
    expect(plateBreakdown(315, 45, [45, 25, 10, 5])).toEqual({
      loads: [{ plate: 45, count: 3 }],
      loadedPerSide: 135,
      achieved: 315,
      short: 0,
    });
    expect(plateBreakdown(302, 45, [45, 25, 10])).toEqual({
      loads: [
        { plate: 45, count: 2 },
        { plate: 25, count: 1 },
        { plate: 10, count: 1 },
      ],
      loadedPerSide: 125,
      achieved: 295,
      short: 7,
    });
    expect(barTotal({ 45: 2, 10: 1 }, 45, [45, 10])).toBe(245);
    expect(oneRepMax(225, 5)).toBe(263);
  });
});
