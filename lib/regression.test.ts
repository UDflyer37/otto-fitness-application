import { describe, expect, it } from "vitest";
import { parseCount, libraryFromPrograms } from "./library";
import { barTotal, oneRepMax, plateBreakdown } from "./plates";
import { parseWorkoutDescription } from "./parseWorkout";
import { CYCLE, recommendation } from "./recommend";
import { normalizeSupersetFlags, supersetInfo, supersetLabel } from "./supersets";
import type { HistoryEntry, LibraryExercise, Program } from "./types";
import { parseWorkoutCsv } from "./workoutFile";

const library: LibraryExercise[] = [
  { id: "back-squat", name: "Back Squat", sets: "5", reps: "5", percent: 80, lift: "squat" },
  { id: "bench", name: "Bench Press", sets: "4", reps: "6", percent: 75, lift: "bench" },
  { id: "press", name: "Overhead Press", sets: "3", reps: "8", percent: 70, lift: "press" },
  { id: "row", name: "Barbell Row", sets: "4", reps: "10", percent: null, lift: null },
];

function program(id: string, name: string, exerciseNames: string[]): Program {
  return {
    id,
    name,
    tags: [],
    exercises: exerciseNames.map((exerciseName, index) => ({
      id: `${id}-${index}`,
      name: exerciseName,
      sets: "3",
      reps: "8",
      percent: null,
      lift: null,
      superset: false,
    })),
  };
}

describe("workout description parsing", () => {
  it("normalizes spoken set, rep, and percent words into editable exercises", () => {
    const draft = parseWorkoutDescription(
      "push day: five by five bench press at eighty percent then three sets of ten overhead press",
      library,
    );

    expect(draft.name).toBe("Push Day");
    expect(draft.exercises).toMatchObject([
      { name: "Bench Press", sets: "5", reps: "5", percent: 80, lift: "bench" },
      { name: "Overhead Press", sets: "3", reps: "10", percent: 70, lift: "press" },
    ]);
  });

  it("turns body-part and equipment intent into specific suggested movements", () => {
    const draft = parseWorkoutDescription("destroy my legs with the smith machine", library);
    const names = draft.exercises.map((exercise) => exercise.name);

    expect(draft.name).toBe("Leg Day");
    expect(names).toContain("Smith Machine Squat");
    expect(names).toContain("Smith Machine Hip Thrust");
    expect(draft.exercises.every((exercise) => exercise.suggested)).toBe(true);
  });
});

describe("workout file import", () => {
  it("parses quoted CSV fields, rounded percentages, and grouped workout tags", () => {
    const programs = parseWorkoutCsv(
      [
        "workout,order,exercise,sets,reps,percent,lift,notes,superset",
        '"Heavy Day",1,"Back Squat",5,5,82.4%,squat,"brace, then drive",yes',
        '"Heavy Day",2,"Bench Press",4,6,75,bench,"paused',
        'reps",no',
      ].join("\n"),
    );

    expect(programs).toHaveLength(1);
    expect(programs[0]).toMatchObject({
      name: "Heavy Day",
      tags: ["Squat", "Bench"],
      exercises: [
        { name: "Back Squat", sets: "5", reps: "5", percent: 82, lift: "squat", superset: true },
        { name: "Bench Press", sets: "4", reps: "6", percent: 75, lift: "bench", notes: "paused\nreps" },
      ],
    });
  });

  it("rejects spreadsheets that omit the required workout or exercise columns", () => {
    expect(() => parseWorkoutCsv("day_name,movement_name\nA,B")).toThrow(
      'The template needs a "workout" column and an "exercise" column',
    );
  });
});

describe("recommendations", () => {
  it("avoids repeating a workout completed recently when alternatives exist", () => {
    const programs = [
      program("legs-a", "Legs A", ["Back Squat"]),
      program("legs-b", "Legs B", ["Romanian Deadlift"]),
      program("push-a", "Push A", ["Bench Press"]),
      program("push-b", "Push B", ["Overhead Press"]),
      program("pull-a", "Pull A", ["Barbell Row"]),
      program("pull-b", "Pull B", ["Lat Pulldown"]),
      program("upper-a", "Upper A", ["Bench Press", "Barbell Row"]),
      program("upper-b", "Upper B", ["Overhead Press", "Lat Pulldown"]),
      program("full-a", "Full A", ["Back Squat", "Bench Press", "Barbell Row"]),
      program("full-b", "Full B", ["Deadlift", "Overhead Press", "Lat Pulldown"]),
    ];
    const date = new Date(2027, 0, 2, 12);
    const baseline = recommendation(programs, [], date);
    const recent: HistoryEntry = {
      id: "history-1",
      programId: baseline.program?.id ?? "",
      programName: baseline.program?.name ?? "",
      finishedAt: date.getTime() - 60 * 60 * 1000,
      durationMs: 45 * 60 * 1000,
      completedCount: 5,
      totalCount: 5,
    };
    const avoided = recommendation(programs, [recent], date);

    expect(CYCLE).toContain(baseline.focus);
    expect(baseline.program).not.toBeNull();
    expect(avoided.program).not.toBeNull();
    expect(avoided.program?.id).not.toBe(baseline.program?.id);
  });
});

describe("supersets", () => {
  it("pairs legacy one-sided flags and labels groups past Z", () => {
    const rows = Array.from({ length: 27 }, (_, index) => [
      { id: `first-${index}`, superset: true },
      { id: `second-${index}` },
    ]).flat();

    const info = supersetInfo(rows);

    expect(info.groups).toHaveLength(27);
    expect(supersetLabel(info, "first-26")).toBe("AA1");
    expect(supersetLabel(info, "second-26")).toBe("AA2");
  });

  it("clears orphan flags when legacy pairing is disabled", () => {
    expect(normalizeSupersetFlags([{ id: "orphan", superset: true }], { pairUp: false })).toEqual([
      { id: "orphan", superset: false },
    ]);
  });
});

describe("plate and library utilities", () => {
  it("reports achievable plate loads and strength estimates", () => {
    expect(plateBreakdown(265, 45, [45, 35, 25, 10, 5, 2.5])).toEqual({
      loads: [
        { plate: 45, count: 2 },
        { plate: 10, count: 2 },
      ],
      loadedPerSide: 110,
      achieved: 265,
      short: 0,
    });
    expect(plateBreakdown(204, 45, [45, 25])).toMatchObject({ achieved: 185, short: 19 });
    expect(barTotal({ 45: 1, 25: 1, 2.5: 2 }, 45, [45, 25, 2.5])).toBe(195);
    expect(oneRepMax(225, 5)).toBe(263);
  });

  it("keeps the plainest reusable exercise prescription from programs", () => {
    const deduped = libraryFromPrograms([
      {
        ...program("wave", "Wave", ["Back Squat (T1)"]),
        exercises: [
          { id: "wave-0", name: "Back Squat (T1)", sets: "5/3/1", reps: "5/3/1", percent: 85, lift: "squat", superset: false },
        ],
      },
      {
        ...program("simple", "Simple", ["Back Squat"]),
        exercises: [
          { id: "simple-0", name: "Back Squat", sets: "5", reps: "5", percent: null, lift: "squat", superset: false },
        ],
      },
    ]);

    expect(deduped).toMatchObject([{ id: "back-squat", name: "Back Squat", sets: "5", reps: "5" }]);
    expect(parseCount("3-4 hard sets")).toBe(3);
    expect(parseCount("AMRAP", 8)).toBe(8);
  });
});
