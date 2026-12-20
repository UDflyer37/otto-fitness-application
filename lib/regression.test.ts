import { describe, expect, it } from "vitest";
import { exerciseTarget, isExerciseComplete, isExerciseDone, resolvedExercise } from "./state";
import { parseWorkoutDescription } from "./parseWorkout";
import { barTotal, oneRepMax, plateBreakdown, STANDARD_PLATES } from "./plates";
import { localDayNumber, recommendation } from "./recommend";
import { normalizeSupersetFlags, supersetInfo, supersetLabel } from "./supersets";
import { parseWorkoutCsv } from "./workoutFile";
import type { Exercise, LibraryExercise, Program } from "./types";

const library: LibraryExercise[] = [
  { id: "bench", name: "Bench Press", sets: "3", reps: "5", percent: 75, lift: "bench" },
  { id: "row", name: "Barbell Row", sets: "4", reps: "8", percent: null, lift: null },
  { id: "smith-squat", name: "Smith Machine Squat", sets: "3", reps: "8", percent: null, lift: "squat" },
  { id: "smith-hip-thrust", name: "Smith Machine Hip Thrust", sets: "3", reps: "10", percent: null, lift: null },
];

function program(id: string, name: string, exercises: Pick<Exercise, "name">[]): Program {
  return {
    id,
    name,
    tags: [],
    exercises: exercises.map((exercise, index) => ({
      id: `${id}-${index}`,
      name: exercise.name,
      sets: "3",
      reps: "8",
      percent: null,
      lift: null,
      superset: false,
    })),
  };
}

describe("workout description parsing", () => {
  it("normalizes spoken numbers and preserves explicit movement intent", () => {
    const draft = parseWorkoutDescription(
      "Push day: five by five bench at eighty percent, then three sets of twelve barbell rows",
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
      reps: "12",
    });
  });

  it("turns body-part and equipment intent into suggested movements", () => {
    const draft = parseWorkoutDescription("destroy my legs on the smith machine", library);

    expect(draft.name).toBe("Leg Day");
    expect(draft.exercises.map((exercise) => exercise.name)).toContain("Smith Machine Squat");
    expect(draft.exercises.map((exercise) => exercise.name)).toContain("Smith Machine Hip Thrust");
    expect(draft.exercises.every((exercise) => exercise.suggested)).toBe(true);
  });
});

describe("workout file import", () => {
  it("parses quoted CSV fields, rounded percentages, tags, and superset flags", () => {
    const csv = [
      "Workout,Exercise,Sets,Reps,Percent,Lift,Notes,Superset",
      '"Heavy, Day","Back Squat","5","5","82.4%","squat","pause, brace","yes"',
      '"Heavy, Day","Bench Press","3","8","70","bench","", "no"',
    ].join("\n");

    const programs = parseWorkoutCsv(csv);

    expect(programs).toHaveLength(1);
    expect(programs[0].name).toBe("Heavy, Day");
    expect(programs[0].tags).toEqual(["Squat", "Bench"]);
    expect(programs[0].exercises[0]).toMatchObject({
      id: "heavy-day-1",
      name: "Back Squat",
      percent: 82,
      lift: "squat",
      notes: "pause, brace",
      superset: true,
    });
    expect(programs[0].exercises[1]).toMatchObject({ id: "heavy-day-2", percent: 70, lift: "bench" });
  });

  it("rejects CSV files missing required grouping columns", () => {
    expect(() => parseWorkoutCsv("Name,Sets,Reps\nBack Squat,5,5")).toThrow(
      'The template needs a "workout" column and an "exercise" column',
    );
  });
});

describe("superset grouping", () => {
  it("pairs legacy single flags and labels groups after Z", () => {
    const rows = Array.from({ length: 27 }, (_, index) => [
      { id: `g${index + 1}a`, superset: true },
      { id: `g${index + 1}b`, superset: false },
    ]).flat();

    const info = supersetInfo(rows);

    expect(info.groups).toHaveLength(27);
    expect(supersetLabel(info, "g1a")).toBe("A1");
    expect(supersetLabel(info, "g1b")).toBe("A2");
    expect(supersetLabel(info, "g27a")).toBe("AA1");
    expect(supersetLabel(info, "g27b")).toBe("AA2");
  });

  it("cleans orphan superset flags when no partner is available", () => {
    expect(normalizeSupersetFlags([{ id: "single", superset: true }], { pairUp: false })).toEqual([
      { id: "single", superset: false },
    ]);
  });
});

describe("recommendations", () => {
  it("avoids recently completed workouts inside the current cycle", () => {
    const programs = [
      program("legs-a", "Legs A", [{ name: "Back Squat" }]),
      program("legs-b", "Legs B", [{ name: "Romanian Deadlift" }]),
      program("push-a", "Push A", [{ name: "Bench Press" }]),
      program("push-b", "Push B", [{ name: "Overhead Press" }]),
      program("pull-a", "Pull A", [{ name: "Barbell Row" }]),
      program("pull-b", "Pull B", [{ name: "Lat Pulldown" }]),
      program("upper-a", "Upper A", [{ name: "Bench Press" }, { name: "Barbell Row" }]),
      program("upper-b", "Upper B", [{ name: "Overhead Press" }, { name: "Pull-Up" }]),
      program("full-a", "Full A", [{ name: "Back Squat" }, { name: "Bench Press" }, { name: "Barbell Row" }]),
      program("full-b", "Full B", [{ name: "Deadlift" }, { name: "Overhead Press" }, { name: "Pull-Up" }]),
    ];
    const date = new Date(2026, 0, 15, 12);
    const first = recommendation(programs, [], date);

    expect(first.program).not.toBeNull();

    const second = recommendation(
      programs,
      [
        {
          id: "history-1",
          programId: first.program!.id,
          programName: first.program!.name,
          finishedAt: date.getTime() - 60 * 60 * 1000,
          durationMs: 45 * 60 * 1000,
          completedCount: 3,
          totalCount: 3,
        },
      ],
      date,
    );

    expect(second.focus).toBe(first.focus);
    expect(second.program?.id).not.toBe(first.program!.id);
  });

  it("computes local cycle days from the lifter's calendar date", () => {
    const early = localDayNumber(new Date(2026, 2, 8, 1));
    const late = localDayNumber(new Date(2026, 2, 8, 23));

    expect(late).toBe(early);
  });
});

describe("plate and session math", () => {
  it("reports achievable plate loads and strength estimates", () => {
    expect(plateBreakdown(250, 45, STANDARD_PLATES)).toEqual({
      loads: [
        { plate: 45, count: 2 },
        { plate: 10, count: 1 },
        { plate: 2.5, count: 1 },
      ],
      loadedPerSide: 102.5,
      achieved: 250,
      short: 0,
    });
    expect(barTotal({ 45: 2, 10: 1, 2.5: 1 }, 45, STANDARD_PLATES)).toBe(250);
    expect(oneRepMax(225, 5)).toBe(263);
  });

  it("uses working maxes for targets and keeps skipped work out of completion totals", () => {
    const exercise: Exercise = {
      id: "squat",
      name: "Back Squat",
      sets: "5",
      reps: "5",
      percent: 85,
      lift: "squat",
      superset: false,
      notes: "keep this note",
    };

    expect(
      exerciseTarget(
        {
          maxes: { squat: 405, bench: null, deadlift: null, press: null },
          workingMax: true,
          barWeight: 45,
          plates: STANDARD_PLATES,
        },
        exercise,
      ),
    ).toBe(310);
    expect(isExerciseComplete(exercise, { setsDone: 5, skipped: true, note: "" })).toBe(false);
    expect(isExerciseDone(exercise, { setsDone: 0, skipped: true, note: "" })).toBe(true);
    expect(
      resolvedExercise(exercise, {
        setsDone: 0,
        skipped: false,
        note: "",
        swap: { name: "Front Squat", sets: "3", reps: "6", percent: 75, lift: "squat", demo: "front-squat" },
      }),
    ).toMatchObject({
      name: "Front Squat",
      sets: "3",
      reps: "6",
      percent: 75,
      lift: "squat",
      notes: "keep this note",
      demo: "front-squat",
    });
  });
});
