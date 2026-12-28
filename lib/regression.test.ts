import { describe, expect, it } from "vitest";
import { libraryFromPrograms, parseCount } from "./library";
import { parseWorkoutDescription } from "./parseWorkout";
import { CYCLE, localDayNumber, recommendation, type Focus } from "./recommend";
import { isExerciseComplete, isExerciseDone, exerciseTarget, resolvedExercise, timerElapsed } from "./state";
import { normalizeSupersetFlags, supersetInfo, supersetLabel } from "./supersets";
import { parseWorkoutCsv } from "./workoutFile";
import type { AppSettings, Exercise, Program } from "./types";

const settings: AppSettings = {
  maxes: { squat: 405, bench: 225, deadlift: 495, press: 135 },
  workingMax: true,
  barWeight: 45,
  plates: [45, 35, 25, 10, 5],
};

function exercise(overrides: Partial<Exercise> = {}): Exercise {
  return {
    id: "exercise-1",
    name: "Bench Press",
    sets: "5",
    reps: "5",
    percent: 80,
    lift: "bench",
    superset: false,
    ...overrides,
  };
}

function program(id: string, name: string, exerciseNames: string[]): Program {
  return {
    id,
    name,
    tags: [],
    exercises: exerciseNames.map((name, index) =>
      exercise({
        id: `${id}-${index}`,
        name,
        lift: null,
        percent: null,
      }),
    ),
  };
}

function exercisesForFocus(focus: Focus, index: number) {
  const names: Record<Focus, string[][]> = {
    legs: [["Back Squat"], ["Romanian Deadlift"]],
    push: [["Bench Press"], ["Overhead Press"]],
    pull: [["Barbell Row"], ["Lat Pulldown"]],
    upper: [
      ["Bench Press", "Barbell Row"],
      ["Overhead Press", "Lat Pulldown"],
    ],
    full: [
      ["Back Squat", "Bench Press", "Barbell Row"],
      ["Romanian Deadlift", "Overhead Press", "Lat Pulldown"],
    ],
  };
  return names[focus][index % names[focus].length];
}

describe("workout description parsing", () => {
  it("normalizes spoken numbers, titles, and library movement names", () => {
    const library = [
      exercise({ id: "bench", name: "Bench Press", sets: "3", reps: "8", percent: null }),
      exercise({ id: "row", name: "Barbell Row", sets: "3", reps: "10", percent: null }),
    ];

    const draft = parseWorkoutDescription(
      "Upper day: three by eight bench at eighty percent, then 4 sets of 10 barbell row",
      library,
    );

    expect(draft.name).toBe("Upper Body");
    expect(draft.exercises).toMatchObject([
      { name: "Bench Press", sets: "3", reps: "8", percent: 80, lift: "bench" },
      { name: "Barbell Row", sets: "4", reps: "10" },
    ]);
  });
});

describe("workout file imports", () => {
  it("parses quoted CSV fields, tags the lift focus, and keeps superset intent", () => {
    const programs = parseWorkoutCsv(
      '\uFEFFworkout,exercise,sets,reps,percent,lift,notes,superset\r\n"Push, Pull","Bench Press",5,5,80%,bench,"quote ""heavy""\nand pause",yes\r\n"Push, Pull","Barbell Row",4,10,,,"strict",no',
    );

    expect(programs).toHaveLength(1);
    expect(programs[0]).toMatchObject({ name: "Push, Pull", tags: ["Bench"] });
    expect(programs[0].exercises).toMatchObject([
      {
        name: "Bench Press",
        sets: "5",
        reps: "5",
        percent: 80,
        lift: "bench",
        notes: 'quote "heavy"\nand pause',
        superset: true,
      },
      { name: "Barbell Row", sets: "4", reps: "10", percent: null, lift: null, notes: "strict" },
    ]);
  });
});

describe("recommendations", () => {
  it("avoids recently completed workouts while keeping the current cycle focus", () => {
    const date = new Date(2024, 0, 10, 12);
    const focus = CYCLE[localDayNumber(date) % CYCLE.length];
    const recent = program("recent", "Recently Finished", exercisesForFocus(focus, 0));
    const backup = program("backup", "Fresh Pick", exercisesForFocus(focus, 1));
    const spare = program("spare", "Another Fresh Pick", exercisesForFocus(focus, 0));

    const pick = recommendation(
      [recent, backup, spare],
      [
        {
          id: "history-1",
          programId: recent.id,
          programName: recent.name,
          finishedAt: date.getTime() - 60 * 60 * 1000,
          durationMs: 30 * 60 * 1000,
          completedCount: 1,
          totalCount: 1,
        },
      ],
      date,
    );

    expect(pick.focus).toBe(focus);
    expect(pick.program?.id).not.toBe(recent.id);
    expect([backup.id, spare.id]).toContain(pick.program?.id);
  });
});

describe("superset grouping", () => {
  it("pairs legacy one-sided flags and clears unpaired trailing flags", () => {
    const rows = [
      { id: "a", superset: true },
      { id: "b", superset: false },
      { id: "c", superset: false },
      { id: "d", superset: true },
    ];

    const info = supersetInfo(rows);
    expect(info.groups).toEqual([{ index: 1, letter: "A", ids: ["a", "b"] }]);
    expect(supersetLabel(info, "a")).toBe("A1");
    expect(supersetLabel(info, "b")).toBe("A2");
    expect(normalizeSupersetFlags(rows).map((row) => row.superset)).toEqual([true, true, false, false]);
  });
});

describe("session math and exercise state", () => {
  it("rounds percentage targets from the working max", () => {
    expect(exerciseTarget(settings, exercise())).toBe(160);
  });

  it("keeps skipped work out of completed totals while still moving the session forward", () => {
    const item = exercise({ sets: "3-5" });
    const skipped = { setsDone: 99, skipped: true, note: "" };

    expect(parseCount(item.sets)).toBe(3);
    expect(isExerciseComplete(item, skipped)).toBe(false);
    expect(isExerciseDone(item, skipped)).toBe(true);
  });

  it("uses swapped exercise details without losing the original notes", () => {
    const item = exercise({ notes: "pause every rep" });
    const swapped = resolvedExercise(item, {
      setsDone: 0,
      skipped: false,
      note: "",
      swap: {
        name: "Close-Grip Bench Press",
        sets: "4",
        reps: "8",
        percent: 70,
        lift: "bench",
        demo: "close-grip-bench",
      },
    });

    expect(swapped).toMatchObject({
      name: "Close-Grip Bench Press",
      sets: "4",
      reps: "8",
      percent: 70,
      lift: "bench",
      notes: "pause every rep",
      demo: "close-grip-bench",
    });
  });

  it("adds elapsed live timer time to stored accumulated time", () => {
    expect(timerElapsed({ running: true, accumulatedMs: 5_000, resumedAt: 10_000 }, 16_500)).toBe(
      11_500,
    );
  });
});

describe("exercise library normalization", () => {
  it("deduplicates program movements and prefers plain reusable prescriptions", () => {
    const library = libraryFromPrograms([
      {
        ...program("one", "Strength", ["Back Squat (T1)"]),
        exercises: [exercise({ id: "one-0", name: "Back Squat (T1)", sets: "1", reps: "3", percent: 90 })],
      },
      {
        ...program("two", "Volume", ["Back Squat"]),
        exercises: [exercise({ id: "two-0", name: "Back Squat", sets: "5", reps: "5", percent: null })],
      },
    ]);

    expect(library.filter((item) => item.name === "Back Squat")).toHaveLength(1);
    expect(library.find((item) => item.name === "Back Squat")).toMatchObject({
      sets: "5",
      reps: "5",
      percent: null,
    });
  });
});
