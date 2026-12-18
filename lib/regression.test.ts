import { describe, expect, it } from "vitest";
import { barTotal, oneRepMax, plateBreakdown, STANDARD_PLATES } from "./plates";
import { parseWorkoutDescription } from "./parseWorkout";
import { programFocus, recommendation } from "./recommend";
import { normalizeSupersetFlags, supersetInfo, supersetLabel } from "./supersets";
import type { HistoryEntry, LibraryExercise, Program } from "./types";
import { parseWorkoutCsv } from "./workoutFile";

const library: LibraryExercise[] = [
  { id: "bench", name: "Bench Press", sets: "5", reps: "3", percent: 75, lift: "bench" },
  { id: "row", name: "Barbell Row", sets: "4", reps: "8", percent: null, lift: null },
  { id: "leg-press", name: "Leg Press", sets: "3", reps: "10", percent: null, lift: null },
];

function program(id: string, name: string, exercises: string[]): Program {
  return {
    id,
    name,
    tags: [],
    exercises: exercises.map((exercise, index) => ({
      id: `${id}-${index}`,
      name: exercise,
      sets: "3",
      reps: "8",
      percent: null,
      lift: null,
      superset: false,
    })),
  };
}

describe("workout parser regressions", () => {
  it("normalizes spoken numbers and keeps library-backed movement names", () => {
    const parsed = parseWorkoutDescription(
      "Push day: bench press five by five at eighty percent, then three sets of ten barbell row",
      library,
    );

    expect(parsed.name).toBe("Push Day");
    expect(parsed.exercises).toEqual([
      expect.objectContaining({
        name: "Bench Press",
        sets: "5",
        reps: "5",
        percent: 80,
        lift: "bench",
      }),
      expect.objectContaining({
        name: "Barbell Row",
        sets: "3",
        reps: "10",
        percent: null,
      }),
    ]);
  });

  it("turns intent and available equipment into suggested movements", () => {
    const parsed = parseWorkoutDescription("destroy my legs with machines", library);

    expect(parsed.name).toBe("Leg Day");
    expect(parsed.exercises).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "Leg Press", suggested: true }),
        expect.objectContaining({ name: "Leg Curl", suggested: true }),
      ]),
    );
  });
});

describe("workout import regressions", () => {
  it("reads quoted CSV cells, notes, percentages, and superset flags", () => {
    const programs = parseWorkoutCsv(
      [
        "Workout,Exercise,Sets,Reps,Percent,Lift,Notes,Superset",
        '"Heavy, Day","Bench Press",5,5,80%,bench,"pause, one count",yes',
        '"Heavy, Day","Barbell Row",4,8,,,"line one',
        'line two",no',
      ].join("\n"),
    );

    expect(programs).toHaveLength(1);
    expect(programs[0]).toMatchObject({ name: "Heavy, Day", tags: ["Bench"] });
    expect(programs[0].exercises).toEqual([
      expect.objectContaining({
        name: "Bench Press",
        percent: 80,
        lift: "bench",
        notes: "pause, one count",
        superset: true,
      }),
      expect.objectContaining({
        name: "Barbell Row",
        notes: "line one\nline two",
        superset: false,
      }),
    ]);
  });

  it("requires workout and exercise columns before accepting a template", () => {
    expect(() => parseWorkoutCsv("Title,Movement\nDay 1,Bench Press")).toThrow(
      /workout.*exercise/i,
    );
  });
});

describe("recommendation regressions", () => {
  it("classifies Leg Press as lower body instead of a push day", () => {
    expect(programFocus(program("leg-press", "Leg Press Day", ["Leg Press"]))).toBe("legs");
  });

  it("avoids recently completed workouts when choosing the next cycle pick", () => {
    const date = new Date("1970-01-01T12:00:00Z");
    const history: HistoryEntry[] = [
      {
        id: "history-1",
        programId: "leg-a",
        programName: "Squat Day",
        finishedAt: date.getTime() - 60 * 60 * 1000,
        durationMs: 45 * 60 * 1000,
        completedCount: 4,
        totalCount: 4,
      },
    ];

    const result = recommendation(
      [
        program("leg-a", "Squat Day", ["Back Squat"]),
        program("leg-b", "Deadlift Day", ["Deadlift"]),
        program("push", "Push Day", ["Bench Press"]),
        program("pull", "Pull Day", ["Barbell Row"]),
        program("upper", "Upper Day", ["Bench Press", "Barbell Row"]),
        program("full", "Full Day", ["Back Squat", "Bench Press", "Barbell Row"]),
      ],
      history,
      date,
    );

    expect(result.focus).toBe("legs");
    expect(result.program?.id).toBe("leg-b");
  });
});

describe("superset regressions", () => {
  it("normalizes legacy first-exercise flags and labels groups after Z", () => {
    const rows = Array.from({ length: 27 }, (_value, index) => [
      { id: `a-${index}`, superset: true },
      { id: `b-${index}`, superset: false },
    ]).flat();

    const info = supersetInfo(rows);
    const normalized = normalizeSupersetFlags(rows);

    expect(info.groups).toHaveLength(27);
    expect(supersetLabel(info, "a-26")).toBe("AA1");
    expect(supersetLabel(info, "b-26")).toBe("AA2");
    expect(normalized[1].superset).toBe(true);
  });
});

describe("plate math regressions", () => {
  it("reports the loaded bar and shortfall for unreachable target weights", () => {
    expect(plateBreakdown(318, 45, STANDARD_PLATES)).toEqual({
      loads: [{ plate: 45, count: 3 }],
      loadedPerSide: 135,
      achieved: 315,
      short: 3,
    });
    expect(plateBreakdown(319, 45, [45, 25])).toMatchObject({
      loadedPerSide: 135,
      achieved: 315,
      short: 4,
    });
  });

  it("keeps manual totals and one-rep max estimates deterministic", () => {
    expect(barTotal({ 45: 2, 10: 1 }, 45, [45, 25, 10])).toBe(245);
    expect(oneRepMax(225, 5)).toBe(263);
    expect(oneRepMax(225, 1)).toBe(225);
  });
});
