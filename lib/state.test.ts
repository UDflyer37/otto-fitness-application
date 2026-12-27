import { describe, expect, it } from "vitest";
import { importBackupData, normalizeHistory } from "./state";
import type { AppData, Program } from "./types";

const program: Program = {
  id: "lower",
  name: "Lower",
  tags: ["Squat"],
  exercises: [
    {
      id: "squat",
      name: "Back Squat",
      sets: "5",
      reps: "5",
      percent: 75,
      lift: "squat",
      superset: false,
    },
  ],
};

const current: AppData = {
  version: 2,
  settings: {
    maxes: { squat: null, bench: null, deadlift: null, press: null },
    workingMax: true,
    barWeight: 45,
    plates: [45, 35, 25, 10, 5],
  },
  programs: [],
  library: [],
  session: {
    programId: "active",
    startedAt: 1,
    timer: { running: true, accumulatedMs: 0, resumedAt: 1 },
    progress: {},
  },
  history: [
    {
      id: "existing",
      programId: "old",
      programName: "Existing",
      finishedAt: 1,
      durationMs: 1,
      completedCount: 1,
      totalCount: 1,
    },
  ],
};

describe("backup import", () => {
  it("restores exported workout history when importing a JSON backup", () => {
    const restored = importBackupData(current, {
      programs: [program],
      settings: { maxes: { squat: 405 } } as Partial<AppData["settings"]>,
      history: [
        {
          id: "history-1",
          programId: "lower",
          programName: "Squatober \u2014 T1",
          finishedAt: 1_797_000_000_000,
          durationMs: 3_600_000,
          completedCount: 5,
          totalCount: 6,
          skippedCount: 1,
        },
      ],
    });

    expect(restored.programs).toEqual([program]);
    expect(restored.session).toBeNull();
    expect(restored.settings.maxes.squat).toBe(405);
    expect(restored.settings.maxes.bench).toBeNull();
    expect(restored.history).toEqual([
      {
        id: "history-1",
        programId: "lower",
        programName: "Squatober (T1)",
        finishedAt: 1_797_000_000_000,
        durationMs: 3_600_000,
        completedCount: 5,
        totalCount: 6,
        skippedCount: 1,
      },
    ]);
  });

  it("keeps current history when an older program-only file has no history", () => {
    const restored = importBackupData(current, { programs: [program] });

    expect(restored.programs).toEqual([program]);
    expect(restored.history).toEqual(current.history);
  });

  it("drops malformed history entries instead of invalidating the whole save", () => {
    expect(
      normalizeHistory([
        { id: "bad", programName: "Bad" },
        {
          id: "good",
          programId: "lower",
          programName: "Lower",
          finishedAt: 2,
          durationMs: 3,
          completedCount: 4,
          totalCount: 5,
        },
      ]),
    ).toEqual([
      {
        id: "good",
        programId: "lower",
        programName: "Lower",
        finishedAt: 2,
        durationMs: 3,
        completedCount: 4,
        totalCount: 5,
      },
    ]);
  });
});
