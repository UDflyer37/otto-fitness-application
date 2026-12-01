import { describe, expect, it } from "vitest";
import { parseWorkoutDescription } from "./parseWorkout";
import { barTotal, oneRepMax, plateBreakdown, STANDARD_PLATES } from "./plates";
import { importAnvilTables } from "./programs";
import { programFocus, recommendation } from "./recommend";
import { supersetInfo, supersetLabel } from "./supersets";
import { looksLikeCsv, parseWorkoutCsv } from "./workoutFile";
import type { HistoryEntry, LibraryExercise, Program } from "./types";

const library: LibraryExercise[] = [
  { id: "bench", name: "Bench Press", sets: "5", reps: "5", percent: 75, lift: "bench" },
  { id: "row", name: "Barbell Row", sets: "4", reps: "8", percent: null, lift: null },
  { id: "squat", name: "Back Squat", sets: "5", reps: "5", percent: 80, lift: "squat" },
  { id: "curl", name: "Hammer Curl", sets: "3", reps: "12", percent: null, lift: null },
  { id: "leg-curl", name: "Leg Curl", sets: "3", reps: "10", percent: null, lift: null },
];

function program(id: string, name: string, movements: string[]): Program {
  return {
    id,
    name,
    tags: [],
    exercises: movements.map((movement, index) => ({
      id: `${id}-${index}`,
      name: movement,
      sets: "3",
      reps: "8",
      percent: null,
      lift: null,
      superset: false,
    })),
  };
}

describe("workout description parsing", () => {
  it("normalizes spoken numbers and preserves explicit movement prescriptions", () => {
    const draft = parseWorkoutDescription(
      "push day: five by five bench press at eighty percent then three sets of ten rows",
      library,
    );

    expect(draft.name).toBe("Push Day");
    expect(draft.exercises).toHaveLength(2);
    expect(draft.exercises[0]).toMatchObject({
      name: "Bench Press",
      sets: "5",
      reps: "5",
      percent: 80,
      lift: "bench",
    });
    expect(draft.exercises[1]).toMatchObject({
      name: "Barbell Row",
      sets: "3",
      reps: "10",
      percent: null,
    });
  });

  it("turns body-part and equipment intent into bounded suggested movements", () => {
    const draft = parseWorkoutDescription("destroy my legs with the smith machine", library);

    expect(draft.name).toBe("Leg Day");
    expect(draft.exercises).toHaveLength(6);
    expect(draft.exercises.map((exercise) => exercise.name)).toEqual(
      expect.arrayContaining(["Smith Machine Squat", "Smith Machine Hip Thrust", "Back Squat"]),
    );
    expect(draft.exercises.every((exercise) => exercise.suggested)).toBe(true);
  });
});

describe("file import parsing", () => {
  it("reads quoted CSV fields, lift aliases, percentages, and superset flags", () => {
    const csv = [
      "workout,exercise,sets,reps,percent,lift,notes,superset",
      '"Upper, Heavy","Bench Press",5,5,85,"bench press","pause, controlled",yes',
      '"Upper, Heavy","Barbell Row",4,8,,,"line one',
      'line two",true',
    ].join("\n");

    expect(looksLikeCsv(csv)).toBe(true);

    const [parsed] = parseWorkoutCsv(csv);
    expect(parsed.name).toBe("Upper, Heavy");
    expect(parsed.tags).toEqual(["Bench"]);
    expect(parsed.exercises).toHaveLength(2);
    expect(parsed.exercises[0]).toMatchObject({
      name: "Bench Press",
      sets: "5",
      reps: "5",
      percent: 85,
      lift: "bench",
      notes: "pause, controlled",
      superset: true,
    });
    expect(parsed.exercises[1]).toMatchObject({
      name: "Barbell Row",
      notes: "line one\nline two",
      superset: true,
    });
  });

  it("rejects CSV files without the required workout and exercise columns", () => {
    expect(() => parseWorkoutCsv("day,sets,reps\nHeavy,5,5")).toThrow(
      /workout.*exercise/i,
    );
  });

  it("imports legacy Anvil exports in workout order with normalized defaults", () => {
    const imported = importAnvilTables({
      workouts: [
        { workout: "B Day", index: 2 },
        { workout: "A Day", index: 1 },
      ],
      workout_details: [
        { title: "A Day", order: 2, workout: "Bench Press", reps: 5, percent: 82.4, bench: true },
        { title: "A Day", order: 1, workout: "Back Squat", sets: "", reps: "", squat: true },
      ],
    });

    expect(imported.map((item) => item.name)).toEqual(["A Day"]);
    expect(imported[0].exercises.map((exercise) => exercise.name)).toEqual([
      "Back Squat",
      "Bench Press",
    ]);
    expect(imported[0].exercises[0]).toMatchObject({
      sets: "3",
      reps: "8",
      lift: "squat",
    });
    expect(imported[0].exercises[1]).toMatchObject({
      percent: 82.4,
      lift: "bench",
    });
  });
});

describe("recommendations", () => {
  const programs = [
    program("legs-a", "Legs A", ["Back Squat", "Leg Curl"]),
    program("legs-b", "Legs B", ["Romanian Deadlift", "Walking Lunge"]),
    program("push-a", "Push A", ["Bench Press", "Triceps Pushdown"]),
    program("push-b", "Push B", ["Overhead Press", "Dip"]),
    program("pull-a", "Pull A", ["Barbell Row", "Hammer Curl"]),
    program("pull-b", "Pull B", ["Lat Pulldown", "Face Pull"]),
    program("upper-a", "Upper A", ["Bench Press", "Barbell Row"]),
    program("upper-b", "Upper B", ["Overhead Press", "Pull-Up"]),
    program("full-a", "Full A", ["Back Squat", "Bench Press", "Barbell Row"]),
    program("full-b", "Full B", ["Deadlift", "Overhead Press", "Pull-Up"]),
  ];

  it("classifies mixed lower and upper sessions as full body", () => {
    expect(programFocus(program("leg-press", "Leg Press", ["Leg Press"]))).toBe("legs");
    expect(programFocus(program("upper", "Upper", ["Bench Press", "Barbell Row"]))).toBe(
      "upper",
    );
    expect(programFocus(program("full", "Full", ["Back Squat", "Bench Press"]))).toBe("full");
  });

  it("does not recommend the just-completed workout when another fit is available", () => {
    const date = new Date(2026, 0, 15, 12);
    const first = recommendation(programs, [], date);
    expect(first.program).not.toBeNull();

    const history: HistoryEntry[] = [
      {
        id: "done",
        programId: first.program!.id,
        programName: first.program!.name,
        finishedAt: date.getTime() - 1_000,
        durationMs: 30 * 60_000,
        completedCount: 4,
        totalCount: 4,
      },
    ];

    const next = recommendation(programs, history, date);
    expect(next.focus).toBe(first.focus);
    expect(next.program?.id).not.toBe(first.program!.id);
  });
});

describe("plate and superset helpers", () => {
  it("calculates achievable plate loads and strength estimates", () => {
    expect(plateBreakdown(222.5, 45, STANDARD_PLATES)).toEqual({
      loads: [
        { plate: 45, count: 1 },
        { plate: 35, count: 1 },
        { plate: 5, count: 1 },
        { plate: 2.5, count: 1 },
      ],
      loadedPerSide: 87.5,
      achieved: 220,
      short: 2.5,
    });
    expect(barTotal({ 45: 2, 10: 1 }, 45, STANDARD_PLATES)).toBe(245);
    expect(oneRepMax(225, 5)).toBe(263);
  });

  it("pairs legacy superset flags and labels groups after Z", () => {
    const rows = Array.from({ length: 54 }, (_, index) => ({
      id: `move-${index + 1}`,
      superset: index % 2 === 0,
    }));

    const info = supersetInfo(rows);

    expect(info.groups).toHaveLength(27);
    expect(info.groups[0]).toMatchObject({ letter: "A", ids: ["move-1", "move-2"] });
    expect(info.groups[26]).toMatchObject({ letter: "AA", ids: ["move-53", "move-54"] });
    expect(supersetLabel(info, "move-54")).toBe("AA2");
  });
});
