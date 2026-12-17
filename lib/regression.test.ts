import { describe, expect, it } from "vitest";
import { parseWorkoutDescription } from "./parseWorkout";
import { plateBreakdown } from "./plates";
import { recommendation } from "./recommend";
import {
  exerciseTarget,
  isExerciseComplete,
  isExerciseDone,
  resolvedExercise,
  timerElapsed,
} from "./state";
import { normalizeSupersetFlags, supersetInfo, supersetLabel } from "./supersets";
import type { AppSettings, Exercise, LibraryExercise, Program } from "./types";
import { parseWorkoutCsv } from "./workoutFile";

function exercise(id: string, name: string, overrides: Partial<Exercise> = {}): Exercise {
  return {
    id,
    name,
    sets: "3",
    reps: "8",
    percent: null,
    lift: null,
    superset: false,
    ...overrides,
  };
}

function program(id: string, name: string, exercises: Exercise[]): Program {
  return { id, name, tags: [], exercises };
}

const library: LibraryExercise[] = [
  { id: "bench-press", name: "Bench Press", sets: "5", reps: "5", percent: null, lift: "bench" },
  { id: "barbell-row", name: "Barbell Row", sets: "4", reps: "8", percent: null, lift: null },
  { id: "back-squat", name: "Back Squat", sets: "3", reps: "5", percent: null, lift: "squat" },
  { id: "lat-pulldown", name: "Lat Pulldown", sets: "3", reps: "10", percent: null, lift: null },
];

describe("workout description parsing", () => {
  it("normalizes spoken numbers, library names, and percent-driven lift work", () => {
    const parsed = parseWorkoutDescription(
      "Upper day: five by five bench at eighty percent and three sets of ten barbell row",
      library,
    );

    expect(parsed.name).toBe("Upper Body");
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
        lift: null,
      }),
    ]);
  });

  it("turns body-part intent into bounded, de-duplicated suggestions", () => {
    const parsed = parseWorkoutDescription("destroy my legs with the barbell today", library);

    expect(parsed.name).toBe("Leg Day");
    expect(parsed.exercises.map((item) => item.name)).toEqual([
      "Back Squat",
      "Deadlift",
      "Romanian Deadlift",
      "Leg Press",
      "Walking Lunge",
      "Leg Curl",
    ]);
    expect(parsed.exercises.every((item) => item.suggested)).toBe(true);
  });
});

describe("workout file imports", () => {
  it("parses quoted CSV fields, lift aliases, percents, and superset flags", () => {
    const programs = parseWorkoutCsv(`Workout,Exercise,Sets,Reps,Percent,Lift,Notes,Superset
"Heavy Day","Back Squat",5,3,82.4%,squat,"keep bracing
across lines",yes
"Heavy Day","Bench Press",4,6,75,bench press,"paused ""first"" rep",true
"Pump Day","Lat Pulldown",3,12,,pull,,no`);

    expect(programs).toHaveLength(2);
    expect(programs[0]).toEqual(
      expect.objectContaining({
        id: "heavy-day-1",
        name: "Heavy Day",
        tags: ["Squat", "Bench"],
      }),
    );
    expect(programs[0].exercises).toEqual([
      expect.objectContaining({
        id: "heavy-day-1",
        name: "Back Squat",
        sets: "5",
        reps: "3",
        percent: 82,
        lift: "squat",
        notes: "keep bracing\nacross lines",
        superset: true,
      }),
      expect.objectContaining({
        id: "heavy-day-2",
        name: "Bench Press",
        sets: "4",
        reps: "6",
        percent: 75,
        lift: "bench",
        notes: 'paused "first" rep',
        superset: true,
      }),
    ]);
    expect(programs[1].tags).toEqual(["Free weights"]);
  });
});

describe("recommendations", () => {
  it("avoids recently completed workouts and rotates within the cycle pool", () => {
    const programs = [
      program("squat-a", "Squat A", [exercise("s1", "Back Squat")]),
      program("squat-b", "Squat B", [exercise("s2", "Leg Press")]),
      program("push-a", "Push A", [exercise("p1", "Bench Press")]),
      program("pull-a", "Pull A", [exercise("r1", "Barbell Row")]),
      program("upper-a", "Upper A", [exercise("u1", "Bench Press"), exercise("u2", "Barbell Row")]),
      program("full-a", "Full A", [
        exercise("f1", "Back Squat"),
        exercise("f2", "Bench Press"),
        exercise("f3", "Barbell Row"),
      ]),
    ];
    const date = new Date(2026, 0, 2, 12);
    const previousHour = date.getTime() - 60 * 60 * 1000;

    const picked = recommendation(
      programs,
      [{ id: "history-1", programId: "squat-a", programName: "Squat A", finishedAt: previousHour, durationMs: 0, completedCount: 1, totalCount: 1 }],
      date,
    );

    expect(picked.focus).toBe("legs");
    expect(picked.program?.id).toBe("squat-b");
    expect(picked.nextFocus).toBe("push");
    expect(picked.cycleDay).toBe(1);
  });
});

describe("supersets", () => {
  it("cleans orphan links and labels groups after Z", () => {
    const rows = Array.from({ length: 54 }, (_, index) => ({
      id: `row-${index + 1}`,
      superset: index % 2 === 0,
    }));

    const info = supersetInfo(rows);
    expect(info.groups[25]).toEqual(expect.objectContaining({ index: 26, letter: "Z" }));
    expect(info.groups[26]).toEqual(expect.objectContaining({ index: 27, letter: "AA" }));
    expect(supersetLabel(info, "row-53")).toBe("AA1");
    expect(supersetLabel(info, "row-54")).toBe("AA2");

    expect(normalizeSupersetFlags([{ id: "a", superset: true }])).toEqual([
      { id: "a", superset: false },
    ]);
  });
});

describe("plate and session helpers", () => {
  it("reports achievable plate loads and shortfalls for non-standard targets", () => {
    expect(plateBreakdown(232, 45, [45, 25, 10, 5])).toEqual({
      loads: [
        { plate: 45, count: 2 },
      ],
      loadedPerSide: 90,
      achieved: 225,
      short: 7,
    });
  });

  it("keeps target weights and completion status tied to performed work", () => {
    const settings: AppSettings = {
      maxes: { squat: 405, bench: null, deadlift: null, press: null },
      workingMax: true,
      barWeight: 45,
      plates: [45, 25, 10, 5],
    };
    const squat = exercise("squat", "Back Squat", { sets: "3-4", reps: "5", percent: 80, lift: "squat" });
    const skipped = { setsDone: 10, skipped: true, note: "" };
    const swapped = resolvedExercise(squat, {
      setsDone: 1,
      skipped: false,
      note: "",
      swap: { name: "Front Squat", sets: "4", reps: "4", percent: 70, lift: "squat" },
    });

    expect(exerciseTarget(settings, squat)).toBe(290);
    expect(timerElapsed({ running: true, accumulatedMs: 500, resumedAt: 1_000 }, 2_250)).toBe(1_750);
    expect(isExerciseComplete(squat, { setsDone: 3, skipped: false, note: "" })).toBe(true);
    expect(isExerciseDone(squat, skipped)).toBe(true);
    expect(isExerciseComplete(squat, skipped)).toBe(false);
    expect(swapped).toEqual(expect.objectContaining({ name: "Front Squat", sets: "4", reps: "4", percent: 70 }));
  });
});
