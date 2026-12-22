import { describe, expect, it } from "vitest";

import { parseWorkoutDescription } from "./parseWorkout";
import { barTotal, oneRepMax, plateBreakdown } from "./plates";
import { programFocus, recommendation } from "./recommend";
import { normalizeSupersetFlags, supersetInfo, supersetLabel } from "./supersets";
import type { HistoryEntry, LibraryExercise, Program } from "./types";
import { parseWorkoutCsv } from "./workoutFile";

const library: LibraryExercise[] = [
  { id: "bench", name: "Bench Press", sets: "5", reps: "5", percent: 75, lift: "bench" },
  { id: "row", name: "Cable Row", sets: "3", reps: "12", percent: null, lift: null },
  { id: "squat", name: "Back Squat", sets: "5", reps: "5", percent: 80, lift: "squat" },
  { id: "press", name: "Overhead Press", sets: "4", reps: "6", percent: 70, lift: "press" },
];

function program(id: string, exerciseNames: string[]): Program {
  return {
    id,
    name: id,
    tags: [],
    exercises: exerciseNames.map((name, index) => ({
      id: `${id}-${index}`,
      name,
      sets: "3",
      reps: "8",
      percent: null,
      lift: null,
      superset: false,
    })),
  };
}

describe("workout description parsing", () => {
  it("normalizes spoken numbers and preserves known library prescriptions", () => {
    const draft = parseWorkoutDescription(
      "Push day: five by five bench at eighty percent, then 3 sets of 12 cable rows",
      library,
    );

    expect(draft.name).toBe("Push Day");
    expect(draft.exercises).toMatchObject([
      { name: "Bench Press", sets: "5", reps: "5", percent: 80, lift: "bench" },
      { name: "Cable Row", sets: "3", reps: "12", percent: null, lift: null },
    ]);
  });

  it("turns equipment and body-part intent into deterministic suggestions", () => {
    const draft = parseWorkoutDescription("destroy my legs with the smith machine", library);

    expect(draft.name).toBe("Leg Day");
    expect(draft.exercises).toHaveLength(6);
    expect(draft.exercises[0]).toMatchObject({
      name: "Smith Machine Squat",
      sets: "3",
      reps: "8",
      percent: null,
      suggested: true,
    });
    expect(draft.exercises).toContainEqual(
      expect.objectContaining({
        name: "Back Squat",
        sets: "5",
        reps: "5",
        percent: 80,
        suggested: true,
      }),
    );
  });
});

describe("workout CSV import", () => {
  it("honors quoted commas, quoted newlines, percents, lifts, and superset flags", () => {
    const [imported] = parseWorkoutCsv(
      [
        "workout,order,exercise,sets,reps,percent,lift,notes,superset",
        'Upper,1,"Bench, Close Grip",4,6,82.4%,bench,"pause on chest',
        'then drive",yes',
        "Upper,2,Cable Row,3,12,,pull,,no",
      ].join("\n"),
    );

    expect(imported).toMatchObject({
      name: "Upper",
      tags: ["Bench"],
      exercises: [
        {
          name: "Bench, Close Grip",
          sets: "4",
          reps: "6",
          percent: 82,
          lift: "bench",
          notes: "pause on chest\nthen drive",
          superset: true,
        },
        { name: "Cable Row", sets: "3", reps: "12", percent: null, lift: null, superset: false },
      ],
    });
  });

  it("rejects files without the required workout and exercise headers", () => {
    expect(() => parseWorkoutCsv("session,sets,reps\nUpper,3,8")).toThrow(
      'The template needs a "workout" column and an "exercise" column',
    );
  });
});

describe("superset grouping", () => {
  it("pairs legacy one-sided superset flags and clears orphaned flags", () => {
    const rows = [
      { id: "bench", superset: true },
      { id: "row", superset: false },
      { id: "curl", superset: true },
    ];

    const info = supersetInfo(rows);
    expect(supersetLabel(info, "bench")).toBe("A1");
    expect(supersetLabel(info, "row")).toBe("A2");
    expect(supersetLabel(info, "curl")).toBeNull();
    expect(normalizeSupersetFlags(rows)).toEqual([
      { id: "bench", superset: true },
      { id: "row", superset: true },
      { id: "curl", superset: false },
    ]);
  });

  it("labels groups past Z without colliding", () => {
    const rows = Array.from({ length: 27 }, (_unused, index) => [
      { id: `a-${index}`, superset: true },
      { id: `b-${index}`, superset: false },
    ]).flat();

    const info = supersetInfo(rows);

    expect(info.groups).toHaveLength(27);
    expect(supersetLabel(info, "a-26")).toBe("AA1");
    expect(supersetLabel(info, "b-26")).toBe("AA2");
  });
});

describe("recommendations and plate math", () => {
  it("classifies mixed lower and upper sessions as full body", () => {
    expect(programFocus(program("mixed", ["Back Squat", "Bench Press"]))).toBe("full");
    expect(programFocus(program("lower", ["Back Squat", "Romanian Deadlift", "Leg Press"]))).toBe(
      "legs",
    );
  });

  it("avoids recommending a workout finished in the last 36 hours when alternatives exist", () => {
    const date = new Date(2026, 0, 2, 12);
    const programs = [
      program("legs", ["Back Squat"]),
      program("push", ["Bench Press"]),
      program("pull", ["Cable Row"]),
    ];
    const baseline = recommendation(programs, [], date).program;
    const history: HistoryEntry[] = baseline
      ? [
          {
            id: "history-1",
            programId: baseline.id,
            programName: baseline.name,
            finishedAt: date.getTime() - 60 * 60 * 1000,
            durationMs: 30 * 60 * 1000,
            completedCount: 3,
            totalCount: 3,
          },
        ]
      : [];

    expect(recommendation(programs, history, date).program?.id).not.toBe(baseline?.id);
  });

  it("reports achievable bar loads and one-rep max estimates", () => {
    expect(plateBreakdown(333, 45, [45, 25, 10])).toEqual({
      loads: [{ plate: 45, count: 3 }],
      loadedPerSide: 135,
      achieved: 315,
      short: 18,
    });
    expect(barTotal({ 45: 2, 25: 1 }, 45, [45, 25, 10])).toBe(275);
    expect(oneRepMax(225, 5)).toBe(263);
  });
});
