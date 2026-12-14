import { describe, expect, it } from "vitest";

import { libraryFromPrograms } from "./library";
import { DEFAULT_PROGRAMS, importAnvilTables } from "./programs";
import { CYCLE, localDayNumber, programFocus, recommendation } from "./recommend";
import { barTotal, oneRepMax, plateBreakdown } from "./plates";
import { normalizeSupersetFlags, supersetInfo, supersetLabel } from "./supersets";
import { parseWorkoutDescription } from "./parseWorkout";
import { parseWorkoutCsv } from "./workoutFile";
import type { Focus } from "./recommend";
import type { HistoryEntry, Program } from "./types";

const library = libraryFromPrograms(DEFAULT_PROGRAMS);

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

function dateForFocus(focus: Focus) {
  const date = new Date(2026, 0, 1, 12);
  for (let offset = 0; offset < 14; offset += 1) {
    const candidate = new Date(date);
    candidate.setDate(date.getDate() + offset);
    const index = ((localDayNumber(candidate) % CYCLE.length) + CYCLE.length) % CYCLE.length;
    if (CYCLE[index] === focus) return candidate;
  }
  throw new Error(`Could not find a ${focus} day`);
}

describe("workout description parsing", () => {
  it("normalizes spoken numbers and keeps explicit movements from dragging in a template", () => {
    const draft = parseWorkoutDescription(
      "Tuesday squat day: five by five back squat at eighty percent, then 3 sets of 8 barbell row and 3x10 hammer curl at sixty percent",
      library,
    );

    expect(draft.name).toBe("Tuesday squat day");
    expect(draft.exercises.map((exercise) => exercise.name)).toEqual([
      "Back Squat",
      "Barbell Row",
      "Hammer Curl",
    ]);
    expect(draft.exercises[0]).toMatchObject({
      sets: "5",
      reps: "5",
      percent: 80,
      lift: "squat",
    });
    expect(draft.exercises[2]).toMatchObject({
      sets: "3",
      reps: "10",
      percent: 60,
    });
  });

  it("turns body-part and equipment intent into suggested movements", () => {
    const draft = parseWorkoutDescription("destroy my legs, let's hit the smith machine", library);

    expect(draft.name).toBe("Leg Day");
    expect(draft.exercises.slice(0, 3).map((exercise) => exercise.name)).toEqual([
      "Smith Machine Squat",
      "Smith Machine Hip Thrust",
      "Smith Machine Calf Raise",
    ]);
    expect(draft.exercises).toHaveLength(6);
    expect(draft.exercises.every((exercise) => exercise.suggested)).toBe(true);
  });
});

describe("workout file import", () => {
  it("parses quoted CSV fields, rounded percentages, tags, demos, and superset flags", () => {
    const csv = [
      "workout,exercise,sets,reps,percent,lift,notes,superset",
      '"Heavy Day","Back Squat","5","5","77.4%","squat","Pause, breathe',
      'then brace","yes"',
      '"Heavy Day","Bench Press","3","8","","bench","",',
    ].join("\n");

    const [parsed] = parseWorkoutCsv(csv);

    expect(parsed.name).toBe("Heavy Day");
    expect(parsed.tags).toEqual(["Squat", "Bench"]);
    expect(parsed.exercises[0]).toMatchObject({
      name: "Back Squat",
      percent: 77,
      lift: "squat",
      notes: "Pause, breathe\nthen brace",
      superset: true,
    });
    expect(parsed.exercises[0].demo).toBeTruthy();
    expect(parsed.exercises[1]).toMatchObject({
      name: "Bench Press",
      percent: null,
      lift: "bench",
      superset: false,
    });
  });

  it("rejects CSV files that omit required workout or exercise columns", () => {
    expect(() => parseWorkoutCsv("name,sets\nBack Squat,5")).toThrow(
      /workout.*exercise/i,
    );
  });

  it("keeps legacy Anvil table order, defaults, lifts, and supersets intact", () => {
    const parsed = importAnvilTables({
      workouts: [{ workout: "Bench Day", index: 2, bench: true }],
      workout_details: [
        { title: "Bench Day", order: 2, workout: "Row", superset_2: true },
        { title: "Bench Day", order: 1, workout: "Bench Press", sets: 5, reps: 5, bench: true },
      ],
    });

    expect(parsed).toHaveLength(1);
    expect(parsed[0].tags).toEqual(["Bench"]);
    expect(parsed[0].exercises.map((exercise) => exercise.name)).toEqual([
      "Bench Press",
      "Row",
    ]);
    expect(parsed[0].exercises[0]).toMatchObject({
      sets: "5",
      reps: "5",
      lift: "bench",
      superset: false,
    });
    expect(parsed[0].exercises[1]).toMatchObject({
      sets: "3",
      reps: "8",
      lift: null,
      superset: true,
    });
  });
});

describe("workout recommendation", () => {
  it("classifies leg press as lower body before press-like upper-body names", () => {
    expect(programFocus(program("legs", "Legs", ["Leg Press", "Leg Curl"]))).toBe("legs");
    expect(programFocus(program("upper", "Upper", ["Bench Press", "Barbell Row"]))).toBe(
      "upper",
    );
    expect(
      programFocus(program("full", "Full", ["Back Squat", "Bench Press", "Barbell Row"])),
    ).toBe("full");
  });

  it("avoids a recently completed matching workout when rotating the day plan", () => {
    const date = dateForFocus("legs");
    const programs = [
      program("leg-a", "Squat", ["Back Squat"]),
      program("leg-b", "Deadlift", ["Deadlift"]),
      program("push", "Push", ["Bench Press"]),
      program("pull", "Pull", ["Barbell Row"]),
      program("upper", "Upper", ["Bench Press", "Barbell Row"]),
      program("full", "Full", ["Back Squat", "Bench Press", "Barbell Row"]),
    ];
    const history: HistoryEntry[] = [
      {
        id: "recent",
        programId: "leg-a",
        programName: "Squat",
        finishedAt: date.getTime() - 60 * 60 * 1000,
        durationMs: 30 * 60 * 1000,
        completedCount: 1,
        totalCount: 1,
      },
    ];

    expect(recommendation(programs, history, date).program?.id).toBe("leg-b");
  });
});

describe("superset utilities", () => {
  it("pairs legacy single flags, removes orphaned flags, and labels groups past Z", () => {
    const rows = Array.from({ length: 54 }, (_, index) => ({
      id: `movement-${index + 1}`,
      superset: index % 2 === 0,
    }));
    const info = supersetInfo(rows);

    expect(info.groups).toHaveLength(27);
    expect(supersetLabel(info, "movement-53")).toBe("AA1");
    expect(supersetLabel(info, "movement-54")).toBe("AA2");

    expect(
      normalizeSupersetFlags([
        { id: "paired-a", superset: true },
        { id: "paired-b", superset: false },
        { id: "orphan", superset: true },
      ]),
    ).toEqual([
      { id: "paired-a", superset: true },
      { id: "paired-b", superset: true },
      { id: "orphan", superset: false },
    ]);
  });
});

describe("plate math", () => {
  it("reports achievable loads, shortfall, bar totals, and one-rep max estimates", () => {
    expect(plateBreakdown(277, 45, [45, 35, 25, 10, 5])).toEqual({
      loads: [
        { plate: 45, count: 2 },
        { plate: 25, count: 1 },
      ],
      loadedPerSide: 115,
      achieved: 275,
      short: 2,
    });
    expect(barTotal({ 45: 2, 10: 1, 2.5: 1 }, 45, [45, 35, 25, 10, 5, 2.5])).toBe(250);
    expect(oneRepMax(225, 5)).toBe(263);
    expect(oneRepMax(225, 1)).toBe(225);
  });
});
