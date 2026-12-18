import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";
import type { LibraryExercise } from "@/lib/types";

const API_URL = "http://localhost/api/describe-workout";

function request(body: unknown) {
  return new Request(API_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function json(response: Response) {
  return response.json() as Promise<Record<string, any>>;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("describe-workout route", () => {
  it("rejects malformed JSON before parsing workout text", async () => {
    const response = await POST(
      new Request(API_URL, { method: "POST", body: "{not valid json" }),
    );

    expect(response.status).toBe(400);
    await expect(json(response)).resolves.toEqual({ error: "Send JSON." });
  });

  it("rejects requests without a usable workout description", async () => {
    const response = await POST(request({ text: "   " }));

    expect(response.status).toBe(400);
    await expect(json(response)).resolves.toEqual({ error: "Describe the workout first." });
  });

  it("uses the deterministic parser when no AI key is configured", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    const library: LibraryExercise[] = [
      { id: "bench", name: "Bench Press", sets: "3", reps: "5", percent: 75, lift: "bench" },
    ];

    const response = await POST(
      request({ text: "bench press five by five at eighty percent", library }),
    );
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(fetch).not.toHaveBeenCalled();
    expect(body.source).toBe("local");
    expect(body.program.exercises[0]).toMatchObject({
      name: "Bench Press",
      sets: "5",
      reps: "5",
      percent: 80,
      lift: "bench",
    });
  });

  it("falls back to local parsing when the AI endpoint fails", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 503 })));

    const response = await POST(request({ text: "destroy my legs with machines" }));
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(body.source).toBe("local");
    expect(body.program.name).toBe("Leg Day");
    expect(body.program.exercises.map((exercise: { name: string }) => exercise.name)).toContain(
      "Leg Press",
    );
  });

  it("normalizes AI exercises through the same safe program shape", async () => {
    vi.stubEnv("OPENLLM_API_KEY", "test-key");
    vi.stubEnv("OPENLLM_ENDPOINT", "https://llm.example.test/");
    const fetch = vi.fn().mockResolvedValue(
      Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                name: "Friday heavy bench with accessories that should be clipped",
                exercises: [
                  { name: "bench press", sets: 4, reps: "", percent: 145, lift: "bench" },
                  { name: "Cable Fly", sets: { bad: true }, reps: 12, percent: 60, lift: "push" },
                  { name: "", sets: 1, reps: 1 },
                ],
              }),
            },
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetch);

    const library: LibraryExercise[] = [
      { id: "bench", name: "Bench Press", sets: "5", reps: "3", percent: 82, lift: "bench" },
    ];

    const response = await POST(request({ text: "bench and cable fly", library }));
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(body.source).toBe("ai");
    expect(fetch).toHaveBeenCalledWith(
      "https://llm.example.test/chat/completions",
      expect.objectContaining({ method: "POST" }),
    );
    expect(body.program.name).toHaveLength(48);
    expect(body.program.exercises).toEqual([
      expect.objectContaining({
        name: "Bench Press",
        sets: "4",
        reps: "3",
        percent: 82,
        lift: "bench",
      }),
      expect.objectContaining({
        name: "Cable Fly",
        sets: "3",
        reps: "12",
        percent: 60,
        lift: null,
      }),
    ]);
  });
});
