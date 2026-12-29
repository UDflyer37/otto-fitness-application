import { describe, expect, it } from "vitest";
import { parseWorkoutDescription } from "./parseWorkout";
import { barTotal, oneRepMax, plateBreakdown } from "./plates";
import { CYCLE, programFocus, recommendation } from "./recommend";
import { normalizeSupersetFlags, supersetInfo, supersetLabel } from "./supersets";
import type { LibraryExercise, Program } from "./types";
import { parseWorkoutCsv } from "./workoutFile";

const library: LibraryExercise[] = [
  { id: "bench", name: "Bench Press", sets: "5", reps: "5", percent: 75, lift: "bench" },
  { id: "row", name: "Barbell Row", sets: "4", reps: "8", percent: null, lift: null },
  { id: "curl", name: "Hammer Curl", sets: "3", reps: "10", percent: null, lift: null },
  { id: "squat", name: "Back Squat", sets: "5", reps: "5", percent: 80, lift: "squat" },
  { id: "rdl", name: "Romanian Deadlift", sets: "3", reps: "8", percent: null, lift: "deadlift" },
];

function program(id: string, names: string[]): Program {
  return {
    id,
    name: id,
    tags: [],
    exercises: names.map((name, index) => ({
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
  it("normalizes spoken numbers and keeps explicit movements ahead of suggestions", () => {
    const draft = parseWorkoutDescription(
      "Push day: five by five bench at eighty percent then 3 sets of 12 barbell row and some curls",
      library,
    );

    expect(draft.name).toBe("Push Day");
    expect(draft.exercises.map((exercise) => exercise.name)).toEqual([
      "Bench Press",
      "Barbell Row",
      "Hammer Curl",
    ]);
    expect(draft.exercises[0]).toMatchObject({
      sets: "5",
      reps: "5",
      percent: 80,
      lift: "bench",
    });
    expect(draft.exercises[1]).toMatchObject({ sets: "3", reps: "12" });
  });

  it("turns intent and equipment into bounded suggested movements", () => {
    const draft = parseWorkoutDescription("Destroy my legs on the smith machine today", library);

    expect(draft.name).toBe("Leg Day");
    expect(draft.exercises).toHaveLength(6);
    expect(draft.exercises[0]).toMatchObject({
      name: "Smith Machine Squat",
      suggested: true,
      lift: "squat",
    });
    expect(new Set(draft.exercises.map((exercise) => exercise.name)).size).toBe(
      draft.exercises.length,
    );
  });
});

describe("workout file import", () => {
  it("parses quoted CSV fields, lift tags, percentages, and superset flags", () => {
    const csv = [
      "workout,exercise,sets,reps,percent,lift,notes,superset",
      'Strength,"Back Squat",5,5,80%,squat,"brace, then drive",yes',
      "Strength,Bench Press,3,8,,bench,,no",
      "Pull,Barbell Row,4,10,not-a-number,dead,,1",
    ].join("\n");

    const programs = parseWorkoutCsv(csv);

    expect(programs).toHaveLength(2);
    expect(programs[0]).toMatchObject({
      id: "strength-1",
      name: "Strength",
      tags: ["Squat", "Bench"],
    });
    expect(programs[0].exercises[0]).toMatchObject({
      id: "strength-1",
      name: "Back Squat",
      percent: 80,
      lift: "squat",
      notes: "brace, then drive",
      superset: true,
    });
    expect(programs[1].exercises[0]).toMatchObject({
      name: "Barbell Row",
      percent: null,
      lift: "deadlift",
      superset: true,
    });
  });

  it("rejects files without required workout and exercise headers", () => {
    expect(() => parseWorkoutCsv("day,sets,reps\nLeg Day,3,8")).toThrow(
      'The template needs a "workout" column and an "exercise" column',
    );
  });
});

describe("recommendations", () => {
  it("classifies leg press as lower body before checking push patterns", () => {
    expect(programFocus(program("legs", ["Leg Press", "Calf Raise"]))).toBe("legs");
  });

  it("avoids recently completed workouts when another matching option exists", () => {
    const date = new Date(2024, 0, 1, 12);
    const dayNumber = Math.round(new Date(2024, 0, 1).getTime() / 86_400_000);
    expect(CYCLE[dayNumber % CYCLE.length]).toBe("upper");

    const result = recommendation(
      [
        program("legs-a", ["Back Squat"]),
        program("push-a", ["Bench Press"]),
        program("pull-a", ["Barbell Row"]),
        program("upper-a", ["Bench Press", "Barbell Row"]),
        program("upper-b", ["Overhead Press", "Pull-Up"]),
        program("full-a", ["Back Squat", "Bench Press", "Barbell Row"]),
      ],
      [
        {
          id: "history-1",
          programId: "upper-a",
          programName: "Upper A",
          finishedAt: date.getTime() - 2 * 3_600_000,
          durationMs: 45 * 60_000,
          completedCount: 4,
          totalCount: 4,
        },
      ],
      date,
    );

    expect(result).toMatchObject({ focus: "upper", cycleDay: 4 });
    expect(result.program).not.toBeNull();
    expect(result.program?.id).not.toBe("upper-a");
  });
});

describe("supersets", () => {
  it("normalizes legacy pair flags and labels groups past Z", () => {
    const rows = Array.from({ length: 27 }, (_, index) => [
      { id: `a-${index}`, superset: true },
      { id: `b-${index}`, superset: index !== 0 },
      { id: `solo-${index}`, superset: false },
    ]).flat();

    const info = supersetInfo(rows);

    expect(info.groups).toHaveLength(27);
    expect(supersetLabel(info, "a-0")).toBe("A1");
    expect(supersetLabel(info, "b-0")).toBe("A2");
    expect(supersetLabel(info, "a-26")).toBe("AA1");
    expect(supersetLabel(info, "solo-26")).toBeNull();
    expect(normalizeSupersetFlags([{ id: "orphan", superset: true }], { pairUp: false })).toEqual([
      { id: "orphan", superset: false },
    ]);
  });
});

describe("plate math", () => {
  it("reports achievable loads, shortfall, bar totals, and Epley maxes", () => {
    expect(plateBreakdown(233, 45, [45, 25, 10, 5])).toEqual({
      loads: [{ plate: 45, count: 2 }],
      loadedPerSide: 90,
      achieved: 225,
      short: 8,
    });
    expect(barTotal({ 45: 2, 10: 1 }, 45, [45, 25, 10, 5])).toBe(245);
    expect(oneRepMax(225, 5)).toBe(263);
  });
});
