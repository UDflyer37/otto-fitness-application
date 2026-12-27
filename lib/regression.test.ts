import { describe, expect, it } from "vitest";
import { parseWorkoutDescription } from "./parseWorkout";
import { barTotal, oneRepMax, plateBreakdown } from "./plates";
import { CYCLE, localDayNumber, programFocus, recommendation } from "./recommend";
import { normalizeSupersetFlags, supersetInfo, supersetLabel } from "./supersets";
import { parseWorkoutCsv } from "./workoutFile";
import type { LibraryExercise, Program } from "./types";

const library: LibraryExercise[] = [
  { id: "bench", name: "Bench Press", sets: "5", reps: "5", percent: 80, lift: "bench" },
  { id: "row", name: "Barbell Row", sets: "4", reps: "8", percent: null, lift: null },
  { id: "squat", name: "Back Squat", sets: "5", reps: "5", percent: 75, lift: "squat" },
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

function namesForFocus(focus: (typeof CYCLE)[number]) {
  if (focus === "legs") return ["Back Squat", "Leg Press"];
  if (focus === "push") return ["Bench Press", "Overhead Press"];
  if (focus === "pull") return ["Barbell Row", "Pull-Up"];
  if (focus === "upper") return ["Bench Press", "Barbell Row"];
  return ["Back Squat", "Bench Press", "Barbell Row"];
}

describe("workout description parsing", () => {
  it("normalizes spoken set, rep, and percent cues into editable exercises", () => {
    const parsed = parseWorkoutDescription(
      "Push day: five by five bench press at eighty percent then three sets of twelve barbell row",
      library,
    );

    expect(parsed.name).toBe("Push Day");
    expect(parsed.exercises).toMatchObject([
      { name: "Bench Press", sets: "5", reps: "5", percent: 80, lift: "bench" },
      { name: "Barbell Row", sets: "3", reps: "12", percent: null },
    ]);
  });

  it("turns body-part and equipment intent into suggested movements", () => {
    const parsed = parseWorkoutDescription("destroy my legs with the smith machine", library);

    expect(parsed.name).toBe("Leg Day");
    expect(parsed.exercises.map((exercise) => exercise.name)).toEqual([
      "Smith Machine Squat",
      "Smith Machine Hip Thrust",
      "Smith Machine Calf Raise",
      "Back Squat",
      "Romanian Deadlift",
      "Leg Press",
    ]);
    expect(parsed.exercises.every((exercise) => exercise.suggested)).toBe(true);
  });
});

describe("workout file import", () => {
  it("parses quoted CSV rows, lift aliases, percentages, notes, and supersets", () => {
    const programs = parseWorkoutCsv(
      [
        "workout,exercise,sets,reps,percent,lift,notes,superset",
        'Lower,"Back Squat",5,5,82.4,squat,"brace, then drive",yes',
        'Lower,"Romanian Deadlift",3,8,,dead,"hinge over midfoot",true',
        'Upper,"Bench Press",4,6,75%,bench press,"pause on chest",no',
      ].join("\n"),
    );

    expect(programs).toHaveLength(2);
    expect(programs[0]).toMatchObject({
      id: "lower-1",
      name: "Lower",
      tags: ["Squat", "Deadlift"],
    });
    expect(programs[0].exercises).toMatchObject([
      {
        id: "lower-1",
        name: "Back Squat",
        sets: "5",
        reps: "5",
        percent: 82,
        lift: "squat",
        notes: "brace, then drive",
        superset: true,
      },
      {
        id: "lower-2",
        name: "Romanian Deadlift",
        sets: "3",
        reps: "8",
        percent: null,
        lift: "deadlift",
        notes: "hinge over midfoot",
        superset: true,
      },
    ]);
    expect(programs[1].tags).toEqual(["Bench"]);
  });

  it("rejects files missing the required workout and exercise headers", () => {
    expect(() => parseWorkoutCsv("title,lift\nLower,Squat")).toThrow(
      'The template needs a "workout" column and an "exercise" column in the header row.',
    );
  });
});

describe("recommendations", () => {
  it("classifies leg press as lower-body work before press matching", () => {
    expect(programFocus(program("legs", "Leg Day", ["Leg Press", "Hack Squat"]))).toBe("legs");
    expect(programFocus(program("full", "Full Body", ["Back Squat", "Bench Press"]))).toBe("full");
  });

  it("avoids recently finished workouts when picking today's cycle slot", () => {
    const date = new Date("2026-06-15T12:00:00");
    const focus = CYCLE[localDayNumber(date) % CYCLE.length];
    const primary = program("primary", "Primary", namesForFocus(focus));
    const alternate = program("alternate", "Alternate", namesForFocus(focus));

    const result = recommendation(
      [primary, alternate],
      [{ id: "history-1", programId: primary.id, programName: primary.name, finishedAt: date.getTime() - 60_000, durationMs: 0, completedCount: 1, totalCount: 1 }],
      date,
    );

    expect(result.focus).toBe(focus);
    expect(result.program?.id).toBe("alternate");
  });
});

describe("superset helpers", () => {
  it("labels groups past Z and keeps every slot in workout order", () => {
    const rows = Array.from({ length: 27 }, (_, index) => [
      { id: `group-${index + 1}-a`, superset: true },
      { id: `group-${index + 1}-b`, superset: true },
      { id: `spacer-${index + 1}` },
    ]).flat();

    const info = supersetInfo(rows);

    expect(info.groups).toHaveLength(27);
    expect(supersetLabel(info, "group-1-a")).toBe("A1");
    expect(supersetLabel(info, "group-27-a")).toBe("AA1");
    expect(supersetLabel(info, "group-27-b")).toBe("AA2");
    expect(supersetLabel(info, "spacer-27")).toBeNull();
  });

  it("cleans orphan flags when legacy pair-up is disabled", () => {
    expect(
      normalizeSupersetFlags(
        [
          { id: "solo", superset: true },
          { id: "plain" },
        ],
        { pairUp: false },
      ),
    ).toEqual([
      { id: "solo", superset: false },
      { id: "plain", superset: false },
    ]);
  });
});

describe("plate math", () => {
  it("reports closest achievable loads when the target cannot be matched exactly", () => {
    expect(plateBreakdown(333, 45, [45, 25, 10, 2.5])).toEqual({
      loads: [
        { plate: 45, count: 3 },
        { plate: 2.5, count: 3 },
      ],
      loadedPerSide: 142.5,
      achieved: 330,
      short: 3,
    });
  });

  it("totals per-side plates and estimates one-rep maxes", () => {
    expect(barTotal({ 45: 2, 10: 1, 2.5: 1 }, 45, [45, 25, 10, 5, 2.5])).toBe(250);
    expect(oneRepMax(225, 5)).toBe(263);
    expect(oneRepMax(225, 1)).toBe(225);
  });
});
