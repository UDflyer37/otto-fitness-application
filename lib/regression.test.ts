import { describe, expect, it } from "vitest";
import { libraryFromPrograms } from "./library";
import { parseWorkoutDescription } from "./parseWorkout";
import { plateBreakdown, barTotal, oneRepMax, STANDARD_PLATES } from "./plates";
import { DEFAULT_PROGRAMS } from "./programs";
import { CYCLE, localDayNumber, recommendation, type Focus } from "./recommend";
import { isExerciseComplete, isExerciseDone, resolvedExercise } from "./state";
import { normalizeSupersetFlags, supersetInfo, supersetLabel } from "./supersets";
import { parseWorkoutCsv } from "./workoutFile";
import type { Exercise, ExerciseProgress, Program } from "./types";

const library = libraryFromPrograms(DEFAULT_PROGRAMS);

function program(id: string, exerciseName: string): Program {
  return {
    id,
    name: id,
    tags: [],
    exercises: [
      {
        id: `${id}-exercise`,
        name: exerciseName,
        sets: "3",
        reps: "8",
        percent: null,
        lift: null,
        superset: false,
      },
    ],
  };
}

function dateForFocus(focus: Focus) {
  for (let day = 1; day <= 31; day += 1) {
    const date = new Date(2026, 0, day, 12);
    const cycleIndex = ((localDayNumber(date) % CYCLE.length) + CYCLE.length) % CYCLE.length;
    if (CYCLE[cycleIndex] === focus) return date;
  }
  throw new Error(`No date found for ${focus}`);
}

describe("workout description parser", () => {
  it("normalizes spoken numbers into sets, reps, percentages, and known lifts", () => {
    const draft = parseWorkoutDescription(
      "five by five back squat at eighty percent, then three sets of ten bench press",
      library,
    );

    expect(draft.name).toBe("My workout");
    expect(draft.exercises).toMatchObject([
      { name: "Back Squat", sets: "5", reps: "5", percent: 80, lift: "squat" },
      { name: "Bench Press", sets: "3", reps: "10", lift: "bench" },
    ]);
  });

  it("turns body-part and equipment intent into suggested movements", () => {
    const draft = parseWorkoutDescription("destroy my legs, let's hit the smith machine", library);

    expect(draft.name).toBe("Leg Day");
    expect(draft.exercises.slice(0, 3)).toMatchObject([
      { name: "Smith Machine Squat", suggested: true },
      { name: "Smith Machine Hip Thrust", suggested: true },
      { name: "Smith Machine Calf Raise", suggested: true },
    ]);
  });
});

describe("CSV workout import", () => {
  it("handles quoted fields, grouped workouts, lift tags, and superset flags", () => {
    const programs = parseWorkoutCsv(`workout,exercise,sets,reps,percent,lift,notes,superset
"Heavy Day","Back Squat",5,5,82.6,squat,"brace, then drive",yes
"Heavy Day","Bench Press",3,8,70,bench,"pause
on chest",no`);

    expect(programs).toHaveLength(1);
    expect(programs[0]).toMatchObject({
      name: "Heavy Day",
      tags: ["Squat", "Bench"],
      exercises: [
        {
          id: "heavy-day-1",
          name: "Back Squat",
          sets: "5",
          reps: "5",
          percent: 83,
          lift: "squat",
          notes: "brace, then drive",
          superset: true,
        },
        {
          id: "heavy-day-2",
          name: "Bench Press",
          percent: 70,
          lift: "bench",
          notes: "pause\non chest",
          superset: false,
        },
      ],
    });
  });

  it("rejects files without the required workout and exercise columns", () => {
    expect(() => parseWorkoutCsv("program,sets,reps\nA,3,8")).toThrow(
      /workout.*exercise/i,
    );
  });
});

describe("superset compatibility", () => {
  it("pairs legacy single flags with the following movement", () => {
    const rows = [
      { id: "a", superset: true },
      { id: "b", superset: false },
      { id: "c", superset: false },
    ];

    const info = supersetInfo(rows);

    expect(info.groups).toEqual([{ index: 1, letter: "A", ids: ["a", "b"] }]);
    expect(supersetLabel(info, "a")).toBe("A1");
    expect(supersetLabel(info, "b")).toBe("A2");
    expect(supersetLabel(info, "c")).toBeNull();
  });

  it("keeps labels stable after Z and clears unpaired explicit flags", () => {
    const rows = Array.from({ length: 27 }, (_, index) => [
      { id: `g${index + 1}a`, superset: true },
      { id: `g${index + 1}b`, superset: false },
    ]).flat();

    const info = supersetInfo(rows);
    expect(supersetLabel(info, "g27a")).toBe("AA1");
    expect(supersetLabel(info, "g27b")).toBe("AA2");

    expect(normalizeSupersetFlags([{ id: "orphan", superset: true }], { pairUp: false })).toEqual([
      { id: "orphan", superset: false },
    ]);
  });
});

describe("recommendations", () => {
  it("avoids replaying a workout from the recent history window", () => {
    const date = dateForFocus("legs");
    const programs = [
      program("legs-one", "Back Squat"),
      program("legs-two", "Romanian Deadlift"),
      program("push-one", "Bench Press"),
      program("pull-one", "Barbell Row"),
      program("upper-one", "Overhead Press"),
      program("full-one", "Back Squat and Bench Press"),
    ];
    const baseline = recommendation(programs, [], date).program;

    const withHistory = recommendation(
      programs,
      [
        {
          id: "history-1",
          programId: baseline?.id ?? "",
          programName: baseline?.name ?? "",
          finishedAt: date.getTime() - 60 * 60 * 1000,
          durationMs: 30 * 60 * 1000,
          completedCount: 1,
          totalCount: 1,
        },
      ],
      date,
    );

    expect(baseline?.id).toMatch(/^legs-/);
    expect(withHistory.program?.id).toMatch(/^legs-/);
    expect(withHistory.program?.id).not.toBe(baseline?.id);
  });
});

describe("plate and session math", () => {
  it("reports achievable plates, shortfall, bar totals, and Epley estimates", () => {
    expect(plateBreakdown(263, 45, STANDARD_PLATES)).toEqual({
      loads: [
        { plate: 45, count: 2 },
        { plate: 10, count: 1 },
        { plate: 5, count: 1 },
        { plate: 2.5, count: 1 },
      ],
      loadedPerSide: 107.5,
      achieved: 260,
      short: 3,
    });
    expect(barTotal({ 45: 2, 10: 1, 2.5: 1 }, 45, STANDARD_PLATES)).toBe(250);
    expect(oneRepMax(225, 5)).toBe(263);
  });

  it("treats skipped work as done for flow but not completed work", () => {
    const exercise: Exercise = {
      id: "squat",
      name: "Back Squat",
      sets: "3",
      reps: "5",
      percent: 80,
      lift: "squat",
      superset: false,
    };
    const skipped: ExerciseProgress = { setsDone: 3, skipped: true, note: "" };

    expect(isExerciseComplete(exercise, skipped)).toBe(false);
    expect(isExerciseDone(exercise, skipped)).toBe(true);
    expect(
      resolvedExercise(exercise, {
        setsDone: 0,
        skipped: false,
        note: "",
        swap: { name: "Front Squat", sets: "4", reps: "4", percent: 75, lift: "squat" },
      }),
    ).toMatchObject({ name: "Front Squat", sets: "4", reps: "4", percent: 75, lift: "squat" });
  });
});
