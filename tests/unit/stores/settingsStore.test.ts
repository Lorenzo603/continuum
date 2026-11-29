/**
 * Unit tests for src/stores/settingsStore.ts — fetch and optimistic update/rollback.
 * fetch is mocked; no network or database involved.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { useSettingsStore } from "@/stores/settingsStore";
import type { Settings } from "@/types";

function settingsFixture(prepopulate: boolean): Settings {
  return {
    id: "s1",
    userId: "u1",
    prepopulateCardContent: prepopulate,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  } as Response;
}

describe("useSettingsStore", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
    useSettingsStore.setState({ prepopulateCardContent: true, loaded: false });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe("fetchSettings", () => {
    it("populates state from the API and marks loaded=true", async () => {
      vi.mocked(fetch).mockResolvedValue(jsonResponse(200, settingsFixture(false)));

      await useSettingsStore.getState().fetchSettings();

      const state = useSettingsStore.getState();
      expect(state.prepopulateCardContent).toBe(false);
      expect(state.loaded).toBe(true);
    });

    it("does not throw on a non-ok response — swallows the error silently", async () => {
      vi.mocked(fetch).mockResolvedValue(jsonResponse(500, {}));

      await expect(useSettingsStore.getState().fetchSettings()).resolves.toBeUndefined();
      // State unchanged on failure
      expect(useSettingsStore.getState().loaded).toBe(false);
      expect(useSettingsStore.getState().prepopulateCardContent).toBe(true);
    });

    it("does not throw when fetch rejects entirely", async () => {
      vi.mocked(fetch).mockRejectedValue(new Error("Network error"));

      await expect(useSettingsStore.getState().fetchSettings()).resolves.toBeUndefined();
      expect(useSettingsStore.getState().loaded).toBe(false);
    });
  });

  describe("updateSettings", () => {
    it("optimistically updates state before the response arrives", async () => {
      useSettingsStore.setState({ prepopulateCardContent: true, loaded: true });
      let resolveResponse!: (v: Response) => void;
      vi.mocked(fetch).mockReturnValue(
        new Promise<Response>((res) => { resolveResponse = res; }),
      );

      const updatePromise = useSettingsStore.getState().updateSettings({ prepopulateCardContent: false });
      // The optimistic update is synchronous — immediately visible
      expect(useSettingsStore.getState().prepopulateCardContent).toBe(false);

      resolveResponse(jsonResponse(200, settingsFixture(false)));
      await updatePromise;
    });

    it("confirms the server value on success", async () => {
      useSettingsStore.setState({ prepopulateCardContent: true, loaded: true });
      vi.mocked(fetch).mockResolvedValue(jsonResponse(200, settingsFixture(false)));

      await useSettingsStore.getState().updateSettings({ prepopulateCardContent: false });

      expect(useSettingsStore.getState().prepopulateCardContent).toBe(false);
    });

    it("rolls back the optimistic update and re-throws on API failure", async () => {
      useSettingsStore.setState({ prepopulateCardContent: true, loaded: true });
      vi.mocked(fetch).mockResolvedValue(jsonResponse(500, {}));

      await expect(
        useSettingsStore.getState().updateSettings({ prepopulateCardContent: false }),
      ).rejects.toThrow("Failed to update settings");

      // Rolled back to the original value
      expect(useSettingsStore.getState().prepopulateCardContent).toBe(true);
    });

    it("sends the correct payload to PATCH /api/settings", async () => {
      vi.mocked(fetch).mockResolvedValue(jsonResponse(200, settingsFixture(false)));

      await useSettingsStore.getState().updateSettings({ prepopulateCardContent: false });

      const [url, opts] = vi.mocked(fetch).mock.calls[0];
      expect(url).toBe("/api/settings");
      expect(opts?.method).toBe("PATCH");
      expect(JSON.parse(opts?.body as string)).toEqual({ prepopulateCardContent: false });
    });
  });
});
